// Deploy as a Web app: Execute as Me, access Anyone.
const SHEET_ID = "1zj_24SrYIOF1ChSMWK6RIrHhvr2D7G7sZC22plvlUSE";
const REGISTRATION_SHEET_NAME = "Registrations";
const AUDIT_SHEET_NAME = "Audit";
const NOTIFY_ADMIN_EMAIL = "info.iwoland@gmail.com";
const PAYMENT_PROOF_FOLDER_ID = "1jmpIqEJhWWMaa1DDET7Z6l3QYOMhrTlZ";
const CANCELLED_PROOF_FOLDER_ID = "1nXnFV_IK7aCTIptcpM1Ylj9Zn5e_B4Lm";

const HEADERS = [
  "regId","requestId","submittedAt","memberName","email","phone","category","regFee",
  "adults","children","days","cap","capSize","capSelections","gele","shirt","shirtSize","shirtSizes",
  "shirtSelections","souvTotal","donation","mealPref","allergies","payChoice","payNow","payLater",
  "zelleRef","amountDueNow","amountPayableLater","paymentStatus","portalTokenHash",
  "paymentProofUrl","paymentProofName","paidAmount","paymentStatusDetail","auditLog","registrationStatus",
  "totalDue","outstandingAmount","paymentHistory",
  "foodFri","foodSat","foodSun","daycareCount","daycareDetails",
  "daycarePhone","daycareConsent"
];

const AUDIT_HEADERS = ["timestamp","regId","actor","action","changes","details"];
const EDITABLE_MEMBER_FIELDS = [
  "memberName","email","phone","category","adults","children","days","cap","capSize","capSelections","gele","shirt",
  "shirtSize","shirtSizes","shirtSelections","donation","mealPref","allergies","payChoice","zelleRef",
  "foodFri","foodSat","foodSun","daycareCount","daycareDetails",
  "daycarePhone","daycareConsent"
];
const PAYMENT_STATUSES = ["Pending","Pending Verification","Partially Paid","Fully Paid","Rejected"];
const ALLOWED_PROOF_TYPES = ["application/pdf","image/jpeg","image/png"];
const SERVER_CATEGORY_FEES = { "Regular Member": 300, "Executive/Hosting Committee": 500, "Executive": 500, "Hosting Committee": 500 };
const SERVER_PRICES = { cap: 30, gele: 50, shirt: 50 };

function validatePaymentProofBytes(bytes, mimeType) {
  if (!bytes || bytes.length > 10 * 1024 * 1024) throw new Error("Payment proof must be 10 MB or smaller.");
  const signature = Array.prototype.slice.call(bytes, 0, 8).map(value => Number(value) & 255);
  if (mimeType === "application/pdf") {
    if (String.fromCharCode.apply(null, signature).indexOf("%PDF-") !== 0) throw new Error("The PDF file signature is invalid.");
  } else if (mimeType === "image/jpeg") {
    if (!(signature[0] === 255 && signature[1] === 216)) throw new Error("The JPG file signature is invalid.");
  } else if (mimeType === "image/png") {
    const png = [137,80,78,71,13,10,26,10];
    if (!png.every((value, index) => signature[index] === value)) throw new Error("The PNG file signature is invalid.");
  } else {
    throw new Error("Only PDF, JPG, and PNG files are allowed.");
  }
}

function normalizeProofMimeType(mimeType, fileName) {
  const normalized = String(mimeType || "").trim().toLowerCase();
  if (normalized === "image/jpg" || normalized === "image/pjpeg") return "image/jpeg";
  if (!normalized || normalized === "application/octet-stream") {
    const extension = String(fileName || "").toLowerCase().split(".").pop();
    if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
    if (extension === "png") return "image/png";
    if (extension === "pdf") return "application/pdf";
  }
  return normalized;
}

function validatePaidAmount(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) {
    throw new Error("Invalid paid amount.");
  }
  return Math.round(amount * 100) / 100;
}

function getPaymentProofFolder() {
  try {
    return DriveApp.getFolderById(PAYMENT_PROOF_FOLDER_ID);
  } catch (error) {
    throw new Error(
      "The payment proof Drive folder cannot be accessed. Reauthorize the Apps Script " +
      "with Drive permission, confirm that the folder ID is correct, and share the folder " +
      "with the account that deploys this web app."
    );
  }
}

function testPaymentProofFolderAccess() {
  const folder = getPaymentProofFolder();
  console.log("Payment proof folder accessible: " + folder.getName());
  console.log("Payment proof folder URL: " + folder.getUrl());
  return folder.getName();
}

function doGet(e) {
  e = e || { parameter: {} };
  if (e.parameter.page === "paymentUpload") return paymentUploadPage(e.parameter);
  return json({ status: "success", service: "IDA2027 Registration Backend", timestamp: new Date().toISOString() });
}

function routePayload(payload) {
  if (!payload.action) return parseJsonResult(doPost({ postData: { contents: JSON.stringify(payload) } }));
  if (payload.action === "resetToken") return resetPortalToken(payload);
  if (payload.action === "memberLookup") return memberLookup(payload);
  if (payload.action === "memberUpdate") return memberUpdate(payload);
  if (payload.action === "memberDelete") return memberDelete(payload);
  if (payload.action === "paymentUpload") return paymentUpload(payload);
  if (payload.action === "paymentUploadChunk") return paymentUploadChunk(payload);
  if (payload.action === "paymentUploadFinalize") return paymentUploadFinalize(payload);
  if (payload.action === "adminList") return adminList(payload);
  if (payload.action === "adminUpdate") return adminUpdate(payload);
  if (payload.action === "adminBulkUpdate") return adminBulkUpdate(payload);
  if (payload.action === "adminResendConfirmation") return adminResendConfirmation(payload);
  if (payload.action === "adminSendReminders") return adminSendReminders(payload);
  if (payload.action === "adminTriggerStatus") {
    try {
      adminAuthorized(payload);
      return getDailyReminderStatus();
    } catch (error) {
      return { status: "error", message: error.message };
    }
  }
  if (payload.action === "adminSetupTriggers") {
    try {
      adminAuthorized(payload);
      setupDailyPaymentReminders();
      return { status: "success" };
    } catch (error) {
      return { status: "error", message: error.message };
    }
  }
  if (payload.action === "health") return { status: "success", service: "IDA2027 Registration Backend", timestamp: new Date().toISOString(), sheetReady: !!SHEET_ID };
  return { status: "error", message: "Unknown action." };
}

function paymentUploadPage(parameters) {
  parameters = parameters || {};
  const prefilledRegId = escapeHtml(parameters.regId || "");
  const prefilledEmail = escapeHtml(parameters.email || "");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IDA2027 Payment Confirmation Upload</title>
<style>body{font-family:Arial,sans-serif;background:#f1f5f9;margin:0;padding:24px;color:#0f172a}.card{max-width:620px;margin:auto;background:#fff;border-radius:12px;padding:24px}.field{margin-bottom:14px}label{display:block;font-weight:bold;margin-bottom:6px}input{box-sizing:border-box;width:100%;padding:10px;border:1px solid #94a3b8;border-radius:8px}button{padding:10px 14px;border:0;border-radius:8px;background:#14532d;color:white;font-weight:bold}.hint{color:#475569;font-size:.9rem}</style>
</head><body><div class="card"><h1>Payment Confirmation Upload</h1>
<p class="hint">Upload a PDF, JPG, or PNG file no larger than 10 MB.</p>
<form id="uploadForm">
<div class="field"><label for="regId">Registration ID</label><input id="regId" value="${prefilledRegId}" required></div>
<div class="field"><label for="email">Email</label><input id="email" type="email" value="${prefilledEmail}" required></div>
<div class="field"><label for="portalToken">Secure portal token</label><input id="portalToken" type="password" required></div>
<div class="field"><label for="proofFile">Payment confirmation</label><input id="proofFile" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required></div>
<div class="field"><label for="paidAmount">Amount paid (optional)</label><input id="paidAmount" type="number" min="0" step="0.01"></div>
<button id="submitButton" type="submit">Upload confirmation</button></form>
<p id="message" role="status"></p></div>
<script>
var form = document.getElementById("uploadForm");
var button = document.getElementById("submitButton");
var message = document.getElementById("message");
function field(id) { return document.getElementById(id).value.trim(); }
function finish(text, ok) {
  message.textContent = text;
  message.style.color = ok ? "#14532d" : "#b91c1c";
  button.disabled = ok;
}
form.addEventListener("submit", function (event) {
  event.preventDefault();
  var file = document.getElementById("proofFile").files[0];
  if (!file) return finish("Please choose a file.", false);
  var normalizedProofMimeType = file.type === "image/jpg" || file.type === "image/pjpeg"
    ? "image/jpeg"
    : file.type;
  if (!normalizedProofMimeType || normalizedProofMimeType === "application/octet-stream") {
    var proofExtension = file.name.toLowerCase().split(".").pop();
    normalizedProofMimeType = proofExtension === "jpg" || proofExtension === "jpeg"
      ? "image/jpeg"
      : proofExtension === "png" ? "image/png"
      : proofExtension === "pdf" ? "application/pdf"
      : "";
  }
  if (["application/pdf", "image/jpeg", "image/png"].indexOf(normalizedProofMimeType) === -1) {
    return finish("Only PDF, JPG, and PNG files are allowed.", false);
  }
  if (file.size > 10 * 1024 * 1024) return finish("The file must be 10 MB or smaller.", false);
  button.disabled = true;
  message.style.color = "#475569";
  message.textContent = "Uploading, please wait...";
  var reader = new FileReader();
  reader.onerror = function () { finish("Could not read the file.", false); };
  reader.onload = function () {
    google.script.run
      .withSuccessHandler(function (result) {
        if (result && result.status === "success") {
          finish("Uploaded. Status: Pending Verification.", true);
        } else {
          finish("Upload failed: " + ((result && result.message) || "Unknown storage error."), false);
        }
      })
      .withFailureHandler(function (error) {
        finish("Upload failed: " + (error && error.message ? error.message : String(error)), false);
      })
      .paymentUpload({
        regId: field("regId"),
        email: field("email"),
        portalToken: field("portalToken"),
        paidAmount: field("paidAmount"),
        fileName: file.name,
        mimeType: normalizedProofMimeType,
        dataBase64: reader.result.split(",")[1]
      });
  };
  reader.readAsDataURL(file);
});
</script></body></html>`;
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function parseJsonResult(output) {
  return JSON.parse(output.getContent());
}

function doPost(e) {
  if (e.parameter && e.parameter.action === "paymentHtmlUpload") return paymentHtmlUploadPost(e);

  // Route any action sent via POST (paymentUpload, paymentUploadChunk, paymentUploadFinalize, etc.)
  let body = null;
  try { body = JSON.parse(e.postData.contents); } catch (err) {}
  if (body && body.action) return json(routePayload(body));

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const payload = JSON.parse(e.postData.contents);
    const required = ["memberName", "email", "phone", "category", "submittedAt"];
    required.forEach(key => {
      if (payload[key] === undefined || payload[key] === null || String(payload[key]).trim() === "") {
        throw new Error("Missing required field: " + key);
      }
    });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(payload.email).trim())) throw new Error("Invalid email address.");
    if (String(payload.memberName).trim().length > 120) throw new Error("Member name is too long.");
    if (String(payload.phone).trim().length > 40) throw new Error("Phone number is too long.");
    if (!payload.requestId || String(payload.requestId).length > 100) throw new Error("Invalid request ID.");
    if (!SERVER_CATEGORY_FEES[payload.category]) throw new Error("Invalid membership category.");
    const donation = Number(payload.donation || 0);
    if (!Number.isFinite(donation) || donation < 0) throw new Error("Invalid donation amount.");
    const adults = Number(payload.adults);
    const children = Number(payload.children);
    if (!Number.isFinite(adults) || adults < 1 || adults > 20 ||
        !Number.isFinite(children) || children < 0 || children > 20) {
      throw new Error("Invalid household size.");
    }
    ["cap", "gele", "shirt"].forEach(key => {
      const quantity = Number(payload[key]);
      if (!Number.isFinite(quantity) || quantity < 0 || quantity > 50) throw new Error("Invalid souvenir quantity.");
    });
    cleanOptionFields(payload);
    requireDaycareInfo(payload);
    requireFoodSelections(payload);
    if (Number(payload.daycareCount || 0) > children) throw new Error("Day care number is higher than the number of children.");
    payload.regFee = SERVER_CATEGORY_FEES[payload.category];
    payload.souvTotal = Number(payload.cap) * SERVER_PRICES.cap +
      Number(payload.gele) * SERVER_PRICES.gele + Number(payload.shirt) * SERVER_PRICES.shirt;
    payload.donation = Math.max(0, Number(payload.donation) || 0);
    payload.payNow = payload.payChoice === "now"
      ? payload.regFee + payload.souvTotal + payload.donation
      : payload.regFee + payload.donation;
    payload.payLater = payload.payChoice === "later" ? payload.souvTotal : 0;
    payload.amountDueNow = payload.payNow;
    payload.amountPayableLater = payload.payLater;

    const sheet = getOrCreateSheet();
    const existingRequestRow = findRequestRow(sheet, payload.requestId);
    if (existingRequestRow) {
      return json({
        status: "success",
        regId: sheet.getRange(existingRequestRow, 1).getDisplayValue(),
        portalToken: "",
        duplicate: true
      });
    }

    const regId = "IDA2027-" + String(getNextRegistrationSequence(sheet)).padStart(4, "0");
    const portalToken = Utilities.getUuid().replace(/-/g, "").slice(0, 24);
    const paymentStatus = payload.zelleRef ? "Submitted - Pending Verification" : "Pending";
    const row = HEADERS.map(header => {
      if (header === "regId") return regId;
      if (header === "paymentStatus") return paymentStatus;
      if (header === "registrationStatus") return "Active";
      if (header === "portalTokenHash") return hashValue(portalToken);
      if (header === "paymentStatusDetail") return payload.zelleRef ? "Pending Verification" : "Pending";
      if (header === "paidAmount") return 0;
      if (header === "totalDue") return payload.payNow + payload.payLater;
      if (header === "outstandingAmount") return payload.payNow;
      if (header === "paymentHistory") return "[]";
      if (header === "auditLog") return "submitted";
      if (payload[header] == null) return "";
      return typeof payload[header] === "object" ? JSON.stringify(payload[header]) : payload[header];
    });

    sheet.appendRow(row.map(safeCell));
    appendAudit(regId, "member", "submission", "", "Registration created");
    let emailStatus = "not_sent";
    try {
      const record = Object.assign({}, payload, { regId: regId });
      const uploadUrl = ScriptApp.getService().getUrl() + "?page=paymentUpload&regId=" + encodeURIComponent(regId) +
        "&email=" + encodeURIComponent(payload.email);
      sendMessage(payload.email, "Registration received - " + regId, {
        title: "Thank you for registering!",
        name: payload.memberName,
        paragraphs: [
          "We are delighted that you are joining us for the " + EVENT_NAME + " in Indianapolis, a weekend of reunion, culture and celebration with fellow Iwoland sons and daughters.",
          "We have received your registration. It will be confirmed once your payment is verified."
        ],
        rows: registrationRows(record).concat([
          ["Amount due now", "$" + payload.payNow],
          ["Due later", payload.payLater ? "$" + payload.payLater : ""],
          ["Payment status", paymentStatus],
          ["Secure portal token (keep private)", portalToken]
        ]),
        steps: [
          "Send $" + payload.payNow + " by Zelle to " + ZELLE_PAYMENT_EMAIL + " and include " + regId + " in the memo. If you have already paid, skip to step 2.",
          "Upload your payment confirmation using the button below. You will need your Registration ID, email and secure portal token.",
          "Keep this email. Your portal token is needed to view, change or cancel your registration."
        ],
        link: { label: "Upload payment confirmation", url: uploadUrl }
      });
      // The team's copy never includes the member's portal token.
      if (NOTIFY_ADMIN_EMAIL) sendMessage(NOTIFY_ADMIN_EMAIL, "NEW registration - " + regId, {
        title: "New registration received",
        name: "Team",
        paragraphs: [payload.memberName + " has just registered."],
        rows: [["Name", payload.memberName], ["Email", payload.email], ["Phone", payload.phone],
          ["Amount due now", "$" + payload.payNow], ["Payment status", paymentStatus]].concat(registrationRows(record)),
        showEvent: false,
        closing: "This is an automatic notice from the registration portal."
      });
      emailStatus = "sent";
    } catch (emailError) {
      emailStatus = "failed: " + emailError.message;
      console.error(emailStatus);
    }
    return json({ status: "success", regId: regId, portalToken: portalToken, emailStatus: emailStatus });
  } catch (error) {
    return json({ status: "error", message: error.message });
  } finally {
    lock.releaseLock();
  }
}

function paymentHtmlUploadPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const payload = {
      regId: e.parameter.regId,
      email: e.parameter.email,
      portalToken: e.parameter.portalToken,
      paidAmount: e.parameter.paidAmount
    };
    const auth = getAuthorizedMemberRow(payload);
    const file = e.files && e.files.proofFile;
    if (!file) throw new Error("A payment confirmation file is required.");
    const proofMimeType = normalizeProofMimeType(file.getContentType());
    if (!ALLOWED_PROOF_TYPES.includes(proofMimeType)) throw new Error("Only PDF, JPG, and PNG files are allowed.");
    validatePaymentProofBytes(file.getBytes(), proofMimeType);

    const proofFolder = getPaymentProofFolder();
    const storedFile = proofFolder.createFile(Utilities.newBlob(file.getBytes(), proofMimeType, payload.regId + "-payment-proof-" + Utilities.getUuid()));

    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentProofName")).setValue(safeCell(file.getName()));
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentProofUrl")).setValue(storedFile.getUrl());
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatusDetail")).setValue("Pending Verification");
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatus")).setValue("Pending Verification");
    recordPaymentProofUpload(auth, payload, file.getName(), storedFile.getUrl());
    appendAudit(payload.regId, "member", "payment-upload", "paymentStatusDetail: Pending Verification", file.getName());
    sendPaymentUploadNotifications(auth.sheet, auth.row, file.getName(), payload.paidAmount);
    return HtmlService.createHtmlOutput("<h2>Payment confirmation uploaded.</h2><p>Status: Pending Verification.</p>");
  } catch (error) {
    return HtmlService.createHtmlOutput("<h2>Upload failed</h2><p>" + escapeHtml(error.message) + "</p>");
  } finally {
    lock.releaseLock();
  }
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"]/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
  })[char]);
}

// ===== Participant messages =====
const EVENT_NAME = "4th Biennial Iwoland Descendants Convention";
const EVENT_DATES = "July 16 - 18, 2027";
const EVENT_VENUE = "Garnet Waterfront, 2930 Waterfront Pkwy W Dr, Indianapolis, IN 46214";
const EVENT_SCHEDULE = [
  ["Friday, July 16", "Arrival"],
  ["Saturday, July 17", "Main event and party"],
  ["Sunday, July 18", "Departure"]
];
const ZELLE_PAYMENT_EMAIL = "info.iwoland@gmail.com";
const PAYMENT_DEADLINE = "May 31, 2027";
const REFUND_RULE = "No refunds are available after May 31, 2027.";
const HELP_TEXT = "Need help? Contact Adeleye Adewuyi, Alabi Jamiu or Muhammad Shehu Roji on WhatsApp.";
const DAYCARE_PROVIDER = "Graceland Kids Center";

// One layout for every message: greeting, message, details, next steps, event information.
function composeMessage(message) {
  const rows = (message.rows || []).filter(row => row[1] !== "" && row[1] !== null && row[1] !== undefined);
  const steps = message.steps || [];
  const showEvent = message.showEvent !== false;
  const closing = message.closing || "We look forward to celebrating with you in Indianapolis!";
  const signature = ["Warm regards,", "IDA 2027 Convention Team",
    "Iwoland Descendants Association, Inc.", NOTIFY_ADMIN_EMAIL];

  const text = ["Dear " + message.name + ","].concat("", message.paragraphs.join("\n\n"));
  if (rows.length) text.push("", "YOUR DETAILS", rows.map(row => row[0] + ": " + row[1]).join("\n"));
  if (steps.length) text.push("", "WHAT TO DO NEXT", steps.map((step, i) => (i + 1) + ". " + step).join("\n"));
  if (message.link) text.push("", message.link.label + ":", message.link.url);
  if (showEvent) {
    text.push("", "THE CONVENTION", EVENT_NAME, "Dates: " + EVENT_DATES, "Venue: " + EVENT_VENUE,
      EVENT_SCHEDULE.map(day => day[0] + ": " + day[1]).join("\n"));
  }
  // Participant messages carry the deadline, refund rule and help contacts.
  const notice = message.name === "Team" ? "" :
    "Payment deadline: " + PAYMENT_DEADLINE + ". " + REFUND_RULE + " " + HELP_TEXT;
  if (notice) text.push("", notice);
  text.push("", closing, "", signature.join("\n"));

  const table = items => "<table style=\"width:100%;border-collapse:collapse;margin:8px 0 16px\">" +
    items.map(row => "<tr><td style=\"padding:9px 10px;border-bottom:1px solid #e2e8f0;color:#64748b;width:40%;vertical-align:top\">" +
      escapeHtml(row[0]) + "</td><td style=\"padding:9px 10px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#0f172a\">" +
      escapeHtml(row[1]) + "</td></tr>").join("") + "</table>";
  const heading = label => "<h2 style=\"font-size:16px;color:#14532d;margin:24px 0 6px\">" + label + "</h2>";

  const html = [
    "<div style=\"padding:24px 12px;background:#f1f5f9;font-family:Arial,sans-serif;color:#334155;line-height:1.6\">",
    "<div style=\"max-width:640px;margin:auto;background:#fff;border-radius:16px;overflow:hidden\">",
    "<div style=\"padding:26px;background:#14532d;color:#fff\">",
    "<div style=\"font-size:13px\">" + escapeHtml(EVENT_NAME) + " &bull; " + escapeHtml(EVENT_DATES) + "</div>",
    "<h1 style=\"margin:8px 0 0;font-size:24px\">" + escapeHtml(message.title) + "</h1></div>",
    "<div style=\"padding:26px\"><p>Dear <strong>" + escapeHtml(message.name) + "</strong>,</p>",
    message.paragraphs.map(p => "<p>" + escapeHtml(p) + "</p>").join(""),
    rows.length ? heading("Your details") + table(rows) : "",
    steps.length ? heading("What to do next") + "<ol style=\"padding-left:20px\">" +
      steps.map(step => "<li>" + escapeHtml(step) + "</li>").join("") + "</ol>" : "",
    message.link ? "<p><a href=\"" + escapeHtml(message.link.url) + "\" style=\"display:inline-block;padding:12px 18px;border-radius:8px;background:#14532d;color:#fff;text-decoration:none;font-weight:bold\">" +
      escapeHtml(message.link.label) + "</a></p>" : "",
    showEvent ? heading("The convention") + table([["Dates", EVENT_DATES], ["Venue", EVENT_VENUE]].concat(EVENT_SCHEDULE)) : "",
    notice ? "<p style=\"padding:12px;background:#f0fdf4;border-radius:8px\">" + escapeHtml(notice) + "</p>" : "",
    "<p>" + escapeHtml(closing) + "</p>",
    "<p style=\"font-size:13px;color:#64748b\">" + signature.map(escapeHtml).join("<br>") + "</p>",
    "</div></div></div>"
  ].join("");
  return { text: text.join("\n"), html: html };
}

function sendMessage(to, subject, message) {
  const content = composeMessage(message);
  MailApp.sendEmail(to, "IWOLAND 2027: " + subject, content.text,
    { htmlBody: content.html, name: "IWOLAND 2027 Registration", replyTo: NOTIFY_ADMIN_EMAIL });
}

function registrationRows(r) {
  const daycare = Number(r.daycareCount)
    ? "Requested for " + r.daycareCount + " (" + (r.daycareDetails || "no details") + ")" +
      "; parent phone: " + (r.daycarePhone || "not given") + "; provider: " + DAYCARE_PROVIDER : "Not requested";
  return [
    ["Registration ID", r.regId],
    ["Category", r.category],
    ["Household", (r.adults || 0) + " adult(s), " + (r.children || 0) + " child(ren)"],
    ["Days attending", r.days || "Not specified"],
    ["Friday food", r.foodFri || "No selection"],
    ["Saturday food", r.foodSat || "No selection"],
    ["Sunday food", r.foodSun || "No selection"],
    ["Meal preference", r.mealPref || "Not specified"],
    ["Allergies", r.allergies || "None"],
    ["Saturday day care", daycare],
    ["Souvenirs", "Caps: " + (r.cap || 0) + "; Gele: " + (r.gele || 0) + "; Shirts: " + formatShirtSelections(r.shirtSelections || r.shirtSize)]
  ];
}

function remainingBalance(r) {
  const due = Number(r.totalDue) || Number(r.amountDueNow) || 0;
  return Math.max(0, Math.round((due - (Number(r.paidAmount) || 0)) * 100) / 100);
}

function sendPaymentUploadNotifications(sheet, row, fileName, paidAmount) {
  const registration = rowObject(sheet, row);
  const amount = "$" + (paidAmount || registration.paidAmount || 0);
  const proofLink = registration.paymentProofUrl || "";
  try {
    recordContact(registration.regId);
    if (registration.email) sendMessage(registration.email, "Payment confirmation received - " + registration.regId, {
      title: "We received your payment confirmation",
      name: registration.memberName,
      paragraphs: ["Thank you. Our team will verify your payment and email you once your registration is updated. You do not need to upload it again."],
      rows: [["Registration ID", registration.regId], ["Amount reported", amount], ["File", fileName], ["Status", "Pending Verification"]]
    });
  } catch (emailError) {
    console.error("Registrant upload email failed: " + emailError.message);
  }
  try {
    if (NOTIFY_ADMIN_EMAIL && NOTIFY_ADMIN_EMAIL.toLowerCase() !== String(registration.email || "").toLowerCase()) {
      sendMessage(NOTIFY_ADMIN_EMAIL, "NEW payment proof to verify - " + registration.regId, {
        title: "Payment proof to verify",
        name: "Team",
        paragraphs: [registration.memberName + " has uploaded a payment confirmation."],
        rows: [["Registration ID", registration.regId], ["Name", registration.memberName], ["Email", registration.email],
          ["Amount reported", amount], ["File", fileName]],
        link: proofLink ? { label: "View payment proof", url: proofLink } : null,
        showEvent: false,
        closing: "This is an automatic notice from the registration portal."
      });
    }
  } catch (emailError) {
    console.error("Admin upload email failed: " + emailError.message);
  }
}

function formatShirtSelections(value) {
  if (value === undefined || value === null || String(value).trim() === "") return "None";
  let selections = value;
  if (typeof selections === "string") {
    const text = selections.trim();
    try {
      selections = JSON.parse(text);
    } catch (error) {
      if (/^[A-Za-z0-9+]+:\d+(,\s*[A-Za-z0-9+]+:\d+)*$/.test(text)) {
        selections = text.split(",").map(part => {
          const match = /^([A-Za-z0-9+]+):(\d+)$/.exec(part.trim());
          return match ? { size: match[1], quantity: Number(match[2]) } : null;
        }).filter(Boolean);
      } else {
        return text;
      }
    }
  }
  if (!Array.isArray(selections)) {
    if (typeof selections === "object") {
      selections = Object.keys(selections).map(size => ({
        size: size,
        quantity: Number(selections[size]) || 0
      }));
    } else {
      return String(selections);
    }
  }
  const formatted = selections
    .map(item => {
      if (!item || typeof item !== "object") return null;
      const size = item.size || item.name || item.label;
      const quantity = Number(item.quantity);
      if (!size || !Number.isFinite(quantity) || quantity <= 0) return null;
      return size + " \u00d7 " + quantity;
    })
    .filter(Boolean);
  return formatted.length ? formatted.join(", ") : "None";
}

function sendConfirmedRegistrationEmail(sheet, row) {
  const registration = rowObject(sheet, row);
  if (!registration.email) return;
  sendMessage(registration.email, "Your registration is confirmed - " + registration.regId, {
    title: "You're confirmed!",
    name: registration.memberName,
    paragraphs: [
      "Your payment has been verified and your place at the " + EVENT_NAME + " is confirmed. Thank you for helping to make this gathering special.",
      "Please check the details below and reply to this email if anything needs correcting."
    ],
    rows: registrationRows(registration).concat([["Amount paid", "$" + (registration.paidAmount || 0)]]),
    steps: ["Save this email and your Registration ID.", "Plan your travel around the days you are attending."]
  });
}

function getOrCreateSheet() {
  const spreadsheet = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(REGISTRATION_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(REGISTRATION_SHEET_NAME);

  if (sheet.getLastRow() === 0) sheet.appendRow(HEADERS);
  ensureHeaders(sheet, HEADERS);
  sheet.setFrozenRows(1);
  ensureAuditSheet(spreadsheet);
  return sheet;
}

// Keeps typed text from being read by Sheets as a formula.
function cleanOptionFields(payload) {
  ["foodFri","foodSat","foodSun","daycareDetails","daycarePhone","daycareConsent"].forEach(key => {
    if (payload[key] !== undefined) payload[key] = String(payload[key]).replace(/^[=+\-@\s]+/, "").slice(0, 500);
  });
  if (payload.daycareCount !== undefined) {
    const count = Number(payload.daycareCount);
    if (!Number.isInteger(count) || count < 0 || count > 20) throw new Error("Invalid day care number.");
  }
}

function requireDaycareInfo(payload) {
  if (!Number(payload.daycareCount)) return;
  if (!String(payload.daycareDetails || "").trim()) throw new Error("The name and age of each child is required for day care.");
  if (String(payload.daycarePhone || "").replace(/\D/g, "").length < 10) throw new Error("A parent or guardian phone number is required for day care.");
  if (payload.daycareConsent !== "Yes") throw new Error("Parent or guardian consent is required for day care.");
}

function requireFoodSelections(payload) {
  const days = String(payload.days || "");
  [
    ["Fri", "Friday"],
    ["Sat", "Saturday"],
    ["Sun", "Sunday"]
  ].forEach(([key, label]) => {
    if (days.includes("All Days") || days.includes(key)) {
      if (!String(payload["food" + key] || "").trim()) {
        throw new Error("A food selection is required for " + label + ".");
      }
    }
  });
}

function ensureHeaders(sheet, headers) {
  // New columns are added at the end, so existing rows stay lined up.
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  const current = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0] : [];
  headers.forEach((header) => {
    if (!current.includes(header)) sheet.getRange(1, sheet.getLastColumn() + 1).setValue(header);
  });
  if (sheet.getLastColumn() < headers.length) sheet.insertColumnsAfter(sheet.getLastColumn(), headers.length - sheet.getLastColumn());
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}

function ensureAuditSheet(spreadsheet) {
  let sheet = spreadsheet.getSheetByName(AUDIT_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(AUDIT_SHEET_NAME);
  if (sheet.getLastRow() === 0) sheet.appendRow(AUDIT_HEADERS);
  sheet.setFrozenRows(1);
  return sheet;
}

// Text starting with = + - @ is stored as plain text, never run as a formula.
function safeCell(value) {
  return typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

function appendAudit(regId, actor, action, changes, details) {
  const spreadsheet = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureAuditSheet(spreadsheet);
  sheet.appendRow([new Date().toISOString(), regId, actor, action, changes || "", details || ""].map(safeCell));
}

function getNextRegistrationSequence(sheet) {
  if (sheet.getLastRow() < 2) return 1;
  const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  let highest = 0;
  ids.forEach(([id]) => {
    const match = /^IDA2027-(\d+)$/.exec(String(id).trim());
    if (match) highest = Math.max(highest, Number(match[1]));
  });
  return highest + 1;
}

function findRequestRow(sheet, requestId) {
  if (!requestId || sheet.getLastRow() < 2) return null;
  const requestIdColumn = getHeaderColumn(sheet, "requestId");
  const values = sheet.getRange(2, requestIdColumn, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < values.length; i++) if (values[i][0] === String(requestId)) return i + 2;
  return null;
}

function getHeaderColumn(sheet, header) {
  const values = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const index = values.indexOf(header);
  if (index < 0) throw new Error("Missing Sheet column: " + header);
  return index + 1;
}

function hashValue(value) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value));
  return bytes.map(byte => ("0" + (byte & 0xff).toString(16)).slice(-2)).join("");
}

function getAuthorizedMemberRow(payload) {
  const authorizationEmail = payload.authEmail || payload.email;
  if (!payload.regId || !authorizationEmail) throw new Error("Registration ID and email are required.");
  if (!payload.portalToken) throw new Error("The secure portal token is required.");
  const sheet = getOrCreateSheet();
  const regCol = getHeaderColumn(sheet, "regId");
  const emailCol = getHeaderColumn(sheet, "email");
  const tokenCol = getHeaderColumn(sheet, "portalTokenHash");
  const suppliedTokenHash = hashValue(String(payload.portalToken).trim());
  const cache = CacheService.getScriptCache();
  const throttleKey = "memberfail:" + hashValue(String(payload.regId).trim().toLowerCase());
  const failures = Number(cache.get(throttleKey) || "0");
  if (failures >= 10) throw new Error("Too many failed portal attempts. Try again later.");
  for (let row = 2; row <= sheet.getLastRow(); row++) {
    if (String(sheet.getRange(row, regCol).getDisplayValue()).trim() === String(payload.regId).trim() &&
        String(sheet.getRange(row, emailCol).getDisplayValue()).trim().toLowerCase() === String(authorizationEmail).trim().toLowerCase()) {
      if (String(sheet.getRange(row, tokenCol).getDisplayValue()).trim() !== suppliedTokenHash) {
        cache.put(throttleKey, String(failures + 1), 900);
        throw new Error("Invalid portal token.");
      }
      cache.remove(throttleKey);
      return { sheet: sheet, row: row };
    }
  }
  throw new Error("Submission not found.");
}

// Emails a new portal token to the address on file. The old token stops working.
function resetPortalToken(payload) {
  // Same reply whether or not the details match, so records cannot be probed.
  const reply = { status: "success", message: "If those details match a registration, a new token has been emailed. Check your inbox and spam folder." };
  const regId = String(payload.regId || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  if (!regId || !email) return { status: "error", message: "Enter the Registration ID and email." };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cache = CacheService.getScriptCache();
    const key = "tokenreset:" + hashValue(regId.toLowerCase() + "|" + email);
    if (cache.get(key)) return reply;
    const sheet = getOrCreateSheet();
    for (let row = 2; row <= sheet.getLastRow(); row++) {
      const registration = rowObject(sheet, row);
      if (String(registration.regId).trim().toLowerCase() !== regId.toLowerCase() ||
          String(registration.email).trim().toLowerCase() !== email) continue;
      const token = Utilities.getUuid().replace(/-/g, "").slice(0, 24);
      // Send first: if the email fails, the old token keeps working.
      sendMessage(registration.email, "Your new portal token - " + registration.regId, {
        title: "Your new secure portal token",
        name: registration.memberName,
        paragraphs: ["A new portal token was requested for your registration. Your old token no longer works.",
          "If you did not ask for this, please reply to this email."],
        rows: [["Registration ID", registration.regId], ["Secure portal token (keep private)", token]],
        showEvent: false
      });
      sheet.getRange(row, getHeaderColumn(sheet, "portalTokenHash")).setValue(hashValue(token));
      cache.remove("memberfail:" + hashValue(regId.toLowerCase()));
      cache.put(key, "sent", 900);
      appendAudit(registration.regId, "member", "token-reset", "", "New portal token emailed");
      break;
    }
    return reply;
  } catch (error) {
    console.error("Token reset failed: " + error.message);
    return { status: "error", message: "The token could not be sent. Please email " + NOTIFY_ADMIN_EMAIL + "." };
  } finally {
    lock.releaseLock();
  }
}

function memberDelete(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const auth = getAuthorizedMemberRow(payload);
    const statusColumn = getHeaderColumn(auth.sheet, "registrationStatus");
    const previousStatus = String(auth.sheet.getRange(auth.row, statusColumn).getDisplayValue()).trim() || "Active";
    if (previousStatus === "Cancelled") {
      return { status: "success", regId: payload.regId, alreadyCancelled: true };
    }
    auth.sheet.getRange(auth.row, statusColumn).setValue("Cancelled");
    movePaymentProof(auth, CANCELLED_PROOF_FOLDER_ID);
    appendAudit(payload.regId, "member", "delete", "registrationStatus: Cancelled",
      "Member requested cancellation");
    const registration = rowObject(auth.sheet, auth.row);
    if (registration.email) {
      sendMessage(registration.email, "Registration cancelled - " + payload.regId, {
        title: "Your registration has been cancelled",
        name: registration.memberName,
        paragraphs: [
          "As requested, registration " + payload.regId + " has been cancelled. We are sorry you will not be joining us.",
          "If your plans change, you can reinstate it on the registration website with your Registration ID, email and secure portal token. If you did not request this, please reply to this email right away."
        ],
        showEvent: false,
        closing: "We hope to see you."
      });
    }
    return { status: "success", regId: payload.regId };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function movePaymentProof(auth, destinationFolderId) {
  const proofUrlColumn = getHeaderColumn(auth.sheet, "paymentProofUrl");
  const proofUrl = String(auth.sheet.getRange(auth.row, proofUrlColumn).getDisplayValue()).trim();
  if (!proofUrl) return;
  let fileId = null;
  const fileMatch = proofUrl.match(/\/(?:d|file\/d)\/([A-Za-z0-9_-]+)/);
  const idMatch = proofUrl.match(/[?&]id=([A-Za-z0-9_-]+)/);
  if (fileMatch) fileId = fileMatch[1];
  else if (idMatch) fileId = idMatch[1];
  if (!fileId) return;
  try {
    const file = DriveApp.getFileById(fileId);
    const destinationFolder = DriveApp.getFolderById(destinationFolderId);
    let alreadyInDestination = false;
    const matchingFiles = destinationFolder.getFilesByName(file.getName());
    while (matchingFiles.hasNext()) {
      if (matchingFiles.next().getId() === file.getId()) alreadyInDestination = true;
    }
    const parents = file.getParents();
    while (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getId() !== destinationFolderId) parent.removeFile(file);
    }
    if (!alreadyInDestination) destinationFolder.addFile(file);
  } catch (error) {
    appendAudit(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "regId")).getDisplayValue(),
      "system", "proof-move-error", "", error.message);
  }
}

function rowObject(sheet, row) {
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const values = sheet.getRange(row, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const result = {};
  headers.forEach((header, index) => result[header] = values[index]);
  return result;
}

function memberLookup(payload) {
  try {
    const auth = getAuthorizedMemberRow(payload);
    const row = rowObject(auth.sheet, auth.row);
    ["portalTokenHash"].forEach(key => delete row[key]);
    return { status: "success", registration: row };
  } catch (error) {
    return { status: "error", message: error.message };
  }
}

function memberUpdate(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const auth = getAuthorizedMemberRow(payload);
    if (payload.registrationStatus !== undefined &&
        !["Active", "Cancelled"].includes(payload.registrationStatus)) {
      throw new Error("Invalid registration status.");
    }
    const statusColumn = getHeaderColumn(auth.sheet, "registrationStatus");
    const previousStatus = String(auth.sheet.getRange(auth.row, statusColumn).getDisplayValue()).trim() || "Active";

    if (payload.category && !SERVER_CATEGORY_FEES[payload.category]) throw new Error("Invalid membership category.");
    if (Object.prototype.hasOwnProperty.call(payload, "donation")) {
      const donation = Number(payload.donation);
      if (!Number.isFinite(donation) || donation < 0) throw new Error("Invalid donation amount.");
    }
    ["cap","gele","shirt"].forEach(field => {
      if (!Object.prototype.hasOwnProperty.call(payload, field)) return;
      const quantity = Number(payload[field]);
      if (!Number.isFinite(quantity) || quantity < 0 || quantity > 50) throw new Error("Invalid souvenir quantity.");
    });
    if (Object.prototype.hasOwnProperty.call(payload, "payChoice") &&
        !["now","later"].includes(payload.payChoice)) {
      throw new Error("Invalid souvenir payment choice.");
    }

    cleanOptionFields(payload);
    requireDaycareInfo(payload);
    requireFoodSelections(payload);
    let derived = null;
    if (payload.category || ["cap","gele","shirt","donation","payChoice"].some(field => Object.prototype.hasOwnProperty.call(payload, field))) {
      const category = payload.category || auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "category")).getDisplayValue();
      if (!SERVER_CATEGORY_FEES[category]) throw new Error("Invalid membership category.");
      const getQty = field => Object.prototype.hasOwnProperty.call(payload, field)
        ? Number(payload[field])
        : Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, field)).getDisplayValue()) || 0;
      const fee = SERVER_CATEGORY_FEES[category];
      const souvenirTotal = getQty("cap") * SERVER_PRICES.cap +
        getQty("gele") * SERVER_PRICES.gele + getQty("shirt") * SERVER_PRICES.shirt;
      const payChoice = Object.prototype.hasOwnProperty.call(payload, "payChoice")
        ? payload.payChoice
        : auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "payChoice")).getDisplayValue();
      const donation = Object.prototype.hasOwnProperty.call(payload, "donation")
        ? Math.max(0, Number(payload.donation) || 0)
        : (Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "donation")).getDisplayValue()) || 0);
      derived = {
        category: category,
        fee: fee,
        souvenirTotal: souvenirTotal,
        payChoice: payChoice,
        donation: donation,
        payNow: payChoice === "now" ? fee + souvenirTotal + donation : fee + donation,
        payLater: payChoice === "later" ? souvenirTotal : 0
      };
    }

    const changes = [];
    let statusChange = null;
    if (payload.registrationStatus !== undefined && previousStatus !== payload.registrationStatus) {
      statusChange = "registrationStatus: " + previousStatus + " -> " + payload.registrationStatus;
    }
    if (derived) {
      const oldPaidAmount = Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paidAmount")).getDisplayValue()) || 0;
      let oldTotalDue = Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "totalDue")).getDisplayValue()) || 0;
      if (!oldTotalDue) {
        oldTotalDue =
          (Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "amountDueNow")).getDisplayValue()) || 0) +
          (Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "amountPayableLater")).getDisplayValue()) || 0);
      }
      const newTotalDue = derived.payNow + derived.payLater;
      const incrementalDue = Math.max(0, Math.round((newTotalDue - oldPaidAmount) * 100) / 100);
      const outstandingAfterEdit = incrementalDue;

      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "category")).setValue(derived.category);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "regFee")).setValue(derived.fee);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "souvTotal")).setValue(derived.souvenirTotal);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "donation")).setValue(derived.donation);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "payChoice")).setValue(derived.payChoice);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "payNow")).setValue(derived.payNow);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "payLater")).setValue(derived.payLater);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "amountDueNow")).setValue(outstandingAfterEdit);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "amountPayableLater")).setValue(derived.payLater);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "totalDue")).setValue(newTotalDue);
      auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "outstandingAmount")).setValue(outstandingAfterEdit);

      if (outstandingAfterEdit > 0) {
        const nextStatus = oldPaidAmount > 0 ? "Partially Paid" : "Pending";
        auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatusDetail")).setValue(nextStatus);
        auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatus")).setValue(nextStatus);
      } else if (oldPaidAmount >= newTotalDue) {
        auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatusDetail")).setValue("Fully Paid");
        auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatus")).setValue("Fully Paid");
      }
    }
    if (payload.registrationStatus !== undefined) {
      auth.sheet.getRange(auth.row, statusColumn).setValue(payload.registrationStatus);
      if (previousStatus !== payload.registrationStatus) {
        if (payload.registrationStatus === "Cancelled") movePaymentProof(auth, CANCELLED_PROOF_FOLDER_ID);
        if (payload.registrationStatus === "Active") {
          movePaymentProof(auth, PAYMENT_PROOF_FOLDER_ID);
          const registration = rowObject(auth.sheet, auth.row);
          if (registration.email) {
            sendMessage(registration.email, "Welcome back - " + payload.regId, {
              title: "Your registration is active again",
              name: registration.memberName,
              paragraphs: ["Wonderful news: registration " + payload.regId + " has been reinstated. We are happy to have you back."],
              rows: [["Registration ID", payload.regId], ["Payment status", registration.paymentStatusDetail]]
            });
          }
        }
      }
    }

    EDITABLE_MEMBER_FIELDS.forEach(field => {
      if (!Object.prototype.hasOwnProperty.call(payload, field)) return;
      const column = getHeaderColumn(auth.sheet, field);
      const before = String(auth.sheet.getRange(auth.row, column).getDisplayValue());
      const after = payload[field] == null ? "" :
        (typeof payload[field] === "object" ? JSON.stringify(payload[field]) : String(payload[field]));
      if (before !== after) {
        auth.sheet.getRange(auth.row, column).setValue(safeCell(typeof payload[field] === "object" ? after : payload[field]));
        changes.push(field + ": " + before + " -> " + after);
      }
    });
    const auditChanges = [statusChange, changes.join("; ")].filter(Boolean).join("; ");
    appendAudit(payload.regId, "member", "update", auditChanges, "Member self-update");
    return {
      status: "success",
      changes: changes,
      amountDueNow: derived
        ? Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "outstandingAmount")).getDisplayValue()) || 0
        : null,
      outstandingAmount: derived
        ? Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "outstandingAmount")).getDisplayValue()) || 0
        : null,
      totalDue: derived
        ? Number(auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "totalDue")).getDisplayValue()) || 0
        : null
    };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function recordPaymentProofUpload(auth, payload, fileName, proofUrl) {
  const paidIncrement = validatePaidAmount(payload.paidAmount);
  if (paidIncrement === null) return null;

  const paidCol = getHeaderColumn(auth.sheet, "paidAmount");
  const existingPaid = Number(auth.sheet.getRange(auth.row, paidCol).getDisplayValue()) || 0;
  const cumulativePaid = Math.round((existingPaid + paidIncrement) * 100) / 100;
  auth.sheet.getRange(auth.row, paidCol).setValue(cumulativePaid);

  const totalDueCol = getHeaderColumn(auth.sheet, "totalDue");
  const outstandingCol = getHeaderColumn(auth.sheet, "outstandingAmount");
  const totalDue = Number(auth.sheet.getRange(auth.row, totalDueCol).getDisplayValue()) || 0;
  const outstandingBefore = Math.max(0,
    Number(auth.sheet.getRange(auth.row, outstandingCol).getDisplayValue()) || 0);
  if (paidIncrement > outstandingBefore + 0.01) {
    throw new Error("Payment amount exceeds the outstanding balance of $" + outstandingBefore + ".");
  }
  const outstanding = Math.max(0, Math.round((outstandingBefore - paidIncrement) * 100) / 100);
  auth.sheet.getRange(auth.row, outstandingCol).setValue(outstanding);

  const historyCol = getHeaderColumn(auth.sheet, "paymentHistory");
  let history = [];
  const existingHistory = auth.sheet.getRange(auth.row, historyCol).getDisplayValue();
  try {
    if (existingHistory) history = JSON.parse(existingHistory);
  } catch (error) {
    history = [];
  }
  if (!Array.isArray(history)) history = [];
  history.push({
    timestamp: new Date().toISOString(),
    amount: paidIncrement,
    cumulativePaid: cumulativePaid,
    fileName: fileName,
    proofUrl: proofUrl,
    status: "Pending Verification"
  });
  auth.sheet.getRange(auth.row, historyCol).setValue(JSON.stringify(history));
  return { paidIncrement: paidIncrement, cumulativePaid: cumulativePaid, outstanding: outstanding };
}

function paymentUpload(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const auth = getAuthorizedMemberRow(payload);
    if (!payload.fileName || !payload.mimeType || !payload.dataBase64) throw new Error("A payment proof file is required.");
    payload.mimeType = normalizeProofMimeType(payload.mimeType, payload.fileName);
    if (!ALLOWED_PROOF_TYPES.includes(payload.mimeType)) throw new Error("Only PDF, JPG, and PNG files are allowed.");
    const data = Utilities.base64Decode(payload.dataBase64);
    validatePaymentProofBytes(data, payload.mimeType);
    const paidAmount = validatePaidAmount(payload.paidAmount);

    const proofFolder = getPaymentProofFolder();
    const file = proofFolder.createFile(Utilities.newBlob(data, payload.mimeType, payload.regId + "-payment-proof-" + Utilities.getUuid()));
    const url = file.getUrl();

    const proofNameCol = getHeaderColumn(auth.sheet, "paymentProofName");
    const proofUrlCol = getHeaderColumn(auth.sheet, "paymentProofUrl");
    const statusDetailCol = getHeaderColumn(auth.sheet, "paymentStatusDetail");
    const statusCol = getHeaderColumn(auth.sheet, "paymentStatus");
    const paidCol = getHeaderColumn(auth.sheet, "paidAmount");

    auth.sheet.getRange(auth.row, proofNameCol).setValue(safeCell(payload.fileName));
    auth.sheet.getRange(auth.row, proofUrlCol).setValue(url);
    auth.sheet.getRange(auth.row, statusDetailCol).setValue("Pending Verification");
    auth.sheet.getRange(auth.row, statusCol).setValue("Pending Verification");
    recordPaymentProofUpload(auth, payload, payload.fileName, url);
    appendAudit(payload.regId, "member", "payment-upload", "paymentStatusDetail: Pending Verification", payload.fileName);
    sendPaymentUploadNotifications(auth.sheet, auth.row, payload.fileName, payload.paidAmount);
    return { status: "success", fileUrl: url };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

const UPLOAD_CHUNK_BYTES = 16 * 1024;

function paymentUploadChunk(payload) {
  try {
    getAuthorizedMemberRow(payload);
    if (!payload.uploadId || payload.index === undefined || payload.chunkBase64 == null) {
      throw new Error("Invalid upload chunk.");
    }
    if (!/^[A-Za-z0-9_-]{8,80}$/.test(payload.uploadId)) throw new Error("Invalid upload key.");
    const index = Number(payload.index);
    if (!Number.isInteger(index) || index < 0 || index > 63) throw new Error("Invalid upload chunk index.");
    const cache = CacheService.getScriptCache();
    cache.put("proof:" + hashValue(payload.uploadId + "|" + payload.regId) + ":" + index, payload.chunkBase64, 600);
    cache.put("proofmeta:" + hashValue(payload.uploadId + "|" + payload.regId),
      JSON.stringify({ fileName: payload.fileName || "", mimeType: payload.mimeType || "", totalChunks: Number(payload.totalChunks) || 0 }),
      600);
    return { status: "success", index: index };
  } catch (error) {
    return { status: "error", message: error.message };
  }
}

function paymentUploadFinalize(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const auth = getAuthorizedMemberRow(payload);
    const uploadHash = hashValue(payload.uploadId + "|" + payload.regId);
    const cache = CacheService.getScriptCache();
    const meta = JSON.parse(cache.get("proofmeta:" + uploadHash) || "{}");
    payload.mimeType = normalizeProofMimeType(payload.mimeType || meta.mimeType, payload.fileName || meta.fileName);
    if (!ALLOWED_PROOF_TYPES.includes(payload.mimeType)) throw new Error("Only PDF, JPG, and PNG files are allowed.");
    const totalChunks = Number(payload.totalChunks);
    if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 64) throw new Error("Invalid upload.");
    const bytes = [];
    for (let i = 0; i < totalChunks; i++) {
      const chunk = cache.get("proof:" + uploadHash + ":" + i);
      if (chunk == null) throw new Error("Upload is incomplete.");
      Array.prototype.push.apply(bytes, Utilities.base64Decode(chunk));
    }
    validatePaymentProofBytes(bytes, payload.mimeType || meta.mimeType);
    const paidAmount = validatePaidAmount(payload.paidAmount);

    const proofFolder = getPaymentProofFolder();
    const fileName = payload.fileName || meta.fileName || "payment-proof";
    const file = proofFolder.createFile(Utilities.newBlob(bytes, payload.mimeType || meta.mimeType, payload.regId + "-payment-proof-" + Utilities.getUuid()));

    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentProofName")).setValue(safeCell(fileName));
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentProofUrl")).setValue(file.getUrl());
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatusDetail")).setValue("Pending Verification");
    auth.sheet.getRange(auth.row, getHeaderColumn(auth.sheet, "paymentStatus")).setValue("Pending Verification");
    recordPaymentProofUpload(auth, payload, fileName, file.getUrl());
    appendAudit(payload.regId, "member", "payment-upload", "paymentStatusDetail: Pending Verification", fileName);
    sendPaymentUploadNotifications(auth.sheet, auth.row, fileName, payload.paidAmount);
    for (let i = 0; i < totalChunks; i++) cache.remove("proof:" + uploadHash + ":" + i);
    cache.remove("proofmeta:" + uploadHash);
    return { status: "success", fileUrl: file.getUrl() };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function adminAuthorized(payload) {
  const token = PropertiesService.getScriptProperties().getProperty("ADMIN_PORTAL_TOKEN");
  if (!token) throw new Error("Admin portal is not configured.");
  const configuredEmail = PropertiesService.getScriptProperties().getProperty("ADMIN_EMAIL") || NOTIFY_ADMIN_EMAIL;
  const suppliedEmail = payload.adminEmail || "";
  const suppliedPassword = payload.adminPassword || "";
  const cache = CacheService.getScriptCache();
  const throttleKey = "adminfail:" + hashValue(suppliedEmail.trim().toLowerCase());
  const failures = Number(cache.get(throttleKey) || "0");
  if (failures >= 5) throw new Error("Too many failed login attempts. Try again later.");
  if (!suppliedEmail || !suppliedPassword) throw new Error("Admin email and password are required.");
  if (suppliedEmail.trim().toLowerCase() !== String(configuredEmail).trim().toLowerCase()) {
    cache.put(throttleKey, String(failures + 1), 900);
    throw new Error("Invalid admin email or password.");
  }
  if (suppliedPassword !== token) {
    cache.put(throttleKey, String(failures + 1), 900);
    throw new Error("Invalid admin email or password.");
  }
  cache.remove(throttleKey);
}

function setupAdminLogin() {
  const properties = PropertiesService.getScriptProperties();
  properties.setProperty("ADMIN_EMAIL", NOTIFY_ADMIN_EMAIL);
  let password = properties.getProperty("ADMIN_PORTAL_TOKEN");
  if (!password) {
    throw new Error("Set ADMIN_PORTAL_TOKEN manually in Apps Script Project Settings.");
  }
  if (password.length < 20) throw new Error("ADMIN_PORTAL_TOKEN must contain at least 20 characters.");
  console.log("Admin login configured for " + NOTIFY_ADMIN_EMAIL + ". The password was not emailed.");
}

function formatAuditChanges(value) {
  if (value === undefined || value === null || String(value).trim() === "") return "-";
  let text = String(value).trim();
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed.map(item => {
        if (item && typeof item === "object") return Object.keys(item).map(key => key + ": " + item[key]).join(", ");
        return String(item);
      }).join("; ");
    }
    if (parsed && typeof parsed === "object") {
      return Object.keys(parsed).map(key => key + ": " + parsed[key]).join(", ");
    }
  } catch (error) {}
  text = text.replace(/^\{|\}$/g, "").replace(/^[\[]|[\]]$/g, "");
  text = text.replace(/"/g, "").replace(/,/g, ", ").replace(/;/g, "; ");
  text = text.replace(/([{])|([}])/g, "");
  return text.trim() || "-";
}

function getAuditRows() {
  const spreadsheet = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureAuditSheet(spreadsheet);
  if (sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, AUDIT_HEADERS.length).getDisplayValues();
  return values.slice(-100).reverse().map(row => ({
    timestamp: row[0],
    regId: row[1],
    actor: row[2],
    action: row[3],
    changes: formatAuditChanges(row[4]),
    details: row[5]
  }));
}

function adminList(payload) {
  try {
    adminAuthorized(payload);
    const sheet = getOrCreateSheet();
    if (sheet.getLastRow() < 2) return { status: "success", registrations: [], auditRows: getAuditRows() };
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getDisplayValues();
    const registrations = values.map(row => {
      const item = {};
      headers.forEach((header, index) => item[header] = row[index]);
      delete item.portalTokenHash;
      return item;
    });
    return { status: "success", registrations: registrations, auditRows: getAuditRows() };
  } catch (error) {
    return { status: "error", message: error.message };
  }
}

// Saves an admin's change, keeps the balance correct, and emails the participant if the status changed.
function applyAdminStatus(sheet, row, regId, newStatus, paidAmount, reason, auditAction) {
  const cell = header => sheet.getRange(row, getHeaderColumn(sheet, header));
  const number = header => Number(cell(header).getDisplayValue()) || 0;
  const previousStatus = cell("paymentStatusDetail").getDisplayValue().trim();
  const storedPaid = number("paidAmount");
  let paid = paidAmount === null ? storedPaid : paidAmount;

  // Uploaded amounts are unverified until an admin decides on them.
  let history = [];
  try { history = JSON.parse(cell("paymentHistory").getDisplayValue() || "[]"); } catch (error) { history = []; }
  if (!Array.isArray(history)) history = [];
  const pending = history.filter(item => item && item.status === "Pending Verification");
  const decision = newStatus === "Rejected" ? "Rejected"
    : (newStatus === "Fully Paid" || newStatus === "Partially Paid") ? "Verified" : "";
  // On rejection, remove the unverified amount unless the admin typed a different figure.
  if (decision === "Rejected" && paid === storedPaid) {
    const unverified = pending.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
    paid = Math.max(0, Math.round((storedPaid - unverified) * 100) / 100);
  }
  if (decision && pending.length) {
    pending.forEach(item => item.status = decision);
    cell("paymentHistory").setValue(JSON.stringify(history));
  }

  const totalDue = number("totalDue") || number("payNow") + number("payLater");
  const outstanding = newStatus === "Fully Paid" ? 0 : Math.max(0, Math.round((totalDue - paid) * 100) / 100);

  cell("paymentStatusDetail").setValue(newStatus);
  cell("paymentStatus").setValue(newStatus);
  cell("paidAmount").setValue(paid);
  cell("outstandingAmount").setValue(outstanding);
  cell("amountDueNow").setValue(outstanding);

  const note = newStatus === "Rejected" ? String(reason || "").trim().slice(0, 500) : "";
  appendAudit(regId, "admin", auditAction, "Payment status: " + previousStatus + " -> " + newStatus,
    "Paid amount: $" + paid + "; balance: $" + outstanding + (note ? "; reason: " + note : ""));

  if (previousStatus === newStatus) return "";
  const registration = rowObject(sheet, row);
  if (!registration.email || registration.registrationStatus === "Cancelled") return "";
  let emailStatus = "sent";
  try {
    if (newStatus === "Fully Paid") sendConfirmedRegistrationEmail(sheet, row);
    else sendStageEmail(registration, newStatus, note);
    recordContact(regId);
  } catch (emailError) {
    emailStatus = "failed: " + emailError.message;
  }
  appendAudit(regId, "system", "status-email", "Status: " + emailStatus, newStatus);
  return emailStatus;
}

// Remembers when a participant was last emailed, so reminders stay weekly.
function recordContact(regId) {
  PropertiesService.getScriptProperties().setProperty("lastEmail_" + regId, String(Date.now()));
}

function reminderIsDue(registration) {
  const saved = Number(PropertiesService.getScriptProperties().getProperty("lastEmail_" + registration.regId));
  const last = saved || Date.parse(registration.submittedAt) || 0;
  // 6.5 days, so a daily run at about 9 AM still sends on day seven.
  return Date.now() - last >= 6.5 * 24 * 60 * 60 * 1000;
}

function sendStageEmail(registration, status, reason) {
  const balance = remainingBalance(registration);
  const uploadStep = "Upload your confirmation on the registration website, using your Registration ID, email and secure portal token.";
  const payStep = "Send your payment by Zelle to " + ZELLE_PAYMENT_EMAIL + " and include " + registration.regId + " in the memo.";
  let title = "";
  let paragraphs = [];
  let steps = [];
  if (status === "Pending") {
    title = "A friendly payment reminder";
    paragraphs = ["The convention is a celebration we would love to share with you. We have not yet recorded a verified payment for your registration.",
      "If you have already paid, thank you. Please upload your confirmation so we can verify it."];
    steps = [payStep, uploadStep];
  } else if (status === "Rejected") {
    title = "Your payment confirmation needs attention";
    paragraphs = ["We could not accept the last payment confirmation you sent. This is usually easy to fix."];
    if (reason) paragraphs.push("Reason: " + reason);
    steps = ["Check that the file clearly shows the date, amount and Zelle reference.", uploadStep, "Reply to this email if you need help."];
  } else if (status === "Pending Verification") {
    title = "Your payment is being reviewed";
    paragraphs = ["Thank you. Your payment is under review, and you do not need to do anything now. We will email you once it is verified."];
  } else if (status === "Partially Paid") {
    title = "Your remaining balance";
    paragraphs = ["Thank you for your payment so far. Your registration is partially paid."];
    steps = [payStep, uploadStep];
  } else {
    return "";
  }
  sendMessage(registration.email, title + " - " + registration.regId, {
    title: title,
    name: registration.memberName,
    paragraphs: paragraphs,
    rows: [["Registration ID", registration.regId], ["Payment status", status],
      ["Amount recorded", Number(registration.paidAmount) ? "$" + registration.paidAmount : ""],
      ["Balance (including any pay-later items)", status !== "Pending Verification" && balance ? "$" + balance : ""]],
    steps: steps
  });
  return title;
}

function adminUpdate(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    adminAuthorized(payload);
    if (!PAYMENT_STATUSES.includes(payload.paymentStatusDetail)) throw new Error("Invalid payment status.");
    const sheet = getOrCreateSheet();
    let row = null;
    const regCol = getHeaderColumn(sheet, "regId");
    for (let i = 2; i <= sheet.getLastRow(); i++) {
      if (String(sheet.getRange(i, regCol).getDisplayValue()).trim() === String(payload.regId).trim()) {
        row = i;
        break;
      }
    }
    if (!row) throw new Error("Registration not found.");
    const paidAmount = validatePaidAmount(payload.paidAmount);
    if (payload.paymentStatusDetail === "Fully Paid" && (paidAmount === null || paidAmount <= 0)) {
      throw new Error("A positive paid amount is required for Fully Paid registrations.");
    }
    const emailStatus = applyAdminStatus(sheet, row, payload.regId, payload.paymentStatusDetail,
      paidAmount, payload.reason, "payment-status");
    return { status: "success", emailStatus: emailStatus,
      confirmationEmailStatus: payload.paymentStatusDetail === "Fully Paid" ? emailStatus : "" };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function adminBulkUpdate(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    adminAuthorized(payload);
    if (!PAYMENT_STATUSES.includes(payload.paymentStatusDetail)) throw new Error("Invalid payment status.");
    if (!Array.isArray(payload.regIds) || payload.regIds.length < 1 || payload.regIds.length > 100) {
      throw new Error("Select between 1 and 100 registrations.");
    }
    const sheet = getOrCreateSheet();
    const regCol = getHeaderColumn(sheet, "regId");
    const paidAmounts = payload.paidAmounts && typeof payload.paidAmounts === "object" ? payload.paidAmounts : {};
    const matchedRows = [];
    payload.regIds.forEach(regId => {
      let matchedRow = null;
      for (let row = 2; row <= sheet.getLastRow(); row++) {
        if (String(sheet.getRange(row, regCol).getDisplayValue()).trim() === String(regId).trim()) {
          matchedRow = row;
          break;
        }
      }
      if (!matchedRow) throw new Error("Registration not found: " + regId);
      if (payload.paymentStatusDetail === "Fully Paid") {
        if (!Object.prototype.hasOwnProperty.call(paidAmounts, regId)) {
          throw new Error("A paid amount is required for each Fully Paid registration.");
        }
        const paidAmount = validatePaidAmount(paidAmounts[regId]);
        if (paidAmount === null || paidAmount <= 0) {
          throw new Error("A positive paid amount is required for each Fully Paid registration.");
        }
      }
      matchedRows.push({ regId: String(regId), row: matchedRow });
    });
    let updated = 0;
    let emailsFailed = 0;
    matchedRows.forEach(item => {
      const paidAmount = payload.paymentStatusDetail === "Fully Paid"
        ? validatePaidAmount(paidAmounts[item.regId])
        : null;
      const emailStatus = applyAdminStatus(sheet, item.row, item.regId, payload.paymentStatusDetail,
        paidAmount, payload.reason, "payment-status-bulk");
      if (emailStatus.indexOf("failed") === 0) emailsFailed++;
      updated++;
    });
    return { status: "success", updated: updated, emailsFailed: emailsFailed };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function adminResendConfirmation(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    adminAuthorized(payload);
    if (!payload.regId) throw new Error("Registration ID is required.");
    const sheet = getOrCreateSheet();
    const regCol = getHeaderColumn(sheet, "regId");
    let row = null;
    for (let i = 2; i <= sheet.getLastRow(); i++) {
      if (String(sheet.getRange(i, regCol).getDisplayValue()).trim() === String(payload.regId).trim()) {
        row = i;
        break;
      }
    }
    if (!row) throw new Error("Registration not found.");
    if (sheet.getRange(row, getHeaderColumn(sheet, "paymentStatusDetail")).getDisplayValue().trim() !== "Fully Paid") {
      throw new Error("Resend is available only for Fully Paid registrations.");
    }
    sendConfirmedRegistrationEmail(sheet, row);
    appendAudit(payload.regId, "admin", "confirmation-email-resend", "Status: sent", "Confirmation itinerary resent");
    return { status: "success" };
  } catch (error) {
    appendAudit(payload.regId || "", "admin", "confirmation-email-resend", "Status: failed", error.message);
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function adminSendReminders(payload) {
  try {
    adminAuthorized(payload);
    return { status: "success", sent: sendPaymentStageReminders(20) };
  } catch (error) {
    return { status: "error", message: error.message };
  }
}

function sendPaymentStageReminders(limit) {
  const sheet = getOrCreateSheet();
  if (sheet.getLastRow() < 2) return 0;
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getDisplayValues();
  let sent = 0;
  for (const row of values) {
    if (sent >= (limit || 20)) break;
    const registration = {};
    headers.forEach((header, index) => registration[header] = row[index]);
    if (!registration.email || registration.registrationStatus === "Cancelled") continue;
    const status = registration.paymentStatusDetail || registration.paymentStatus || "Pending";
    if (status === "Fully Paid") continue;
    if (!reminderIsDue(registration)) continue;
    const title = sendStageEmail(registration, status, "");
    if (!title) continue;
    recordContact(registration.regId);
    appendAudit(registration.regId, "system", "stage-reminder",
      "Payment status: " + status, title);
    sent++;
  }
  return sent;
}

function setupGoLiveTriggers() {
  try {
    const triggers = ScriptApp.getProjectTriggers();
    if (!triggers.some(trigger => trigger.getHandlerFunction() === "sendScheduledPaymentReminders")) {
      ScriptApp.newTrigger("sendScheduledPaymentReminders").timeBased().everyDays(1).atHour(9).create();
    }
    return true;
  } catch (error) {
    throw new Error(
      "Daily reminder authorization failed: " + (error && error.message ? error.message : String(error)) +
      ". In Apps Script, show appsscript.json, add " +
      "https://www.googleapis.com/auth/script.scriptapp, save, run setupDailyPaymentReminders once, " +
      "approve Google permissions, and redeploy a new Web App version."
    );
  }
}

function getDailyReminderStatus() {
  try {
    const triggers = ScriptApp.getProjectTriggers();
    const trigger = triggers.find(item =>
      item.getHandlerFunction() === "sendScheduledPaymentReminders");
    return {
      status: "success",
      enabled: !!trigger,
      triggerCount: triggers.length
    };
  } catch (error) {
    return {
      status: "error",
      message: "Script trigger permission missing: " +
        (error && error.message ? error.message : String(error))
    };
  }
}

function setupDailyPaymentReminders() {
  return setupGoLiveTriggers();
}

function sendScheduledPaymentReminders() {
  sendPaymentStageReminders(50);
}

function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}