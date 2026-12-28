// Deploy as a Web app: Execute as Me, access Anyone.
const SHEET_ID = "1zj_24SrYIOF1ChSMWK6RIrHhvr2D7G7sZC22plvlUSE";
const REGISTRATION_SHEET_NAME = "Registrations";
const AUDIT_SHEET_NAME = "Audit";
const NOTIFY_ADMIN_EMAIL = "info.iwoland@gmail.com";

const HEADERS = [
  "regId","requestId","submittedAt","memberName","email","phone","category","regFee",
  "adults","children","days","cap","gele","shirt","shirtSize","shirtSizes",
  "shirtSelections","souvTotal","mealPref","allergies","payChoice","payNow","payLater",
  "zelleRef","amountDueNow","amountPayableLater","paymentStatus","portalTokenHash",
  "paymentProofUrl","paymentProofName","paidAmount","paymentStatusDetail","auditLog"
];

const AUDIT_HEADERS = ["timestamp","regId","actor","action","changes","details"];
const EDITABLE_MEMBER_FIELDS = ["memberName","phone","adults","children","days","mealPref","allergies"];
const PAYMENT_STATUSES = ["Pending","Pending Verification","Partially Paid","Fully Paid","Rejected"];
const ALLOWED_PROOF_TYPES = ["application/pdf","image/jpeg","image/png"];
const SERVER_CATEGORY_FEES = { "Regular Member": 300, "Executive": 500, "Hosting Committee": 500 };
const SERVER_PRICES = { cap: 30, gele: 50, shirt: 50 };

function doGet(e) {
  e = e || { parameter: {} };
  const callback = e.parameter.callback;
  const payloadText = e.parameter.payload;

  if (!payloadText) {
    const result = { status: "success", service: "IDA2027 Registration Backend", timestamp: new Date().toISOString() };
    return callback ? javascript(callback, result) : json(result);
  }

  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch (error) {
    const result = { status: "error", message: "Invalid JSON payload." };
    return callback ? javascript(callback, result) : json(result);
  }

  const result = routePayload(payload);
  return callback ? javascript(callback, result) : json(result);
}

function routePayload(payload) {
  if (!payload.action) return parseJsonResult(doPost({ postData: { contents: JSON.stringify(payload) } }));
  if (payload.action === "memberLookup") return memberLookup(payload);
  if (payload.action === "memberUpdate") return memberUpdate(payload);
  if (payload.action === "paymentUpload") return paymentUpload(payload);
  if (payload.action === "adminList") return adminList(payload);
  if (payload.action === "adminUpdate") return adminUpdate(payload);
  return { status: "error", message: "Unknown action." };
}

function parseJsonResult(output) {
  return JSON.parse(output.getContent());
}

function javascript(callback, data) {
  const safeCallback = /^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(callback) ? callback : "callback";
  return ContentService.createTextOutput(safeCallback + "(" + JSON.stringify(data) + ");")
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function doPost(e) {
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
    if (!SERVER_CATEGORY_FEES[payload.category]) throw new Error("Invalid membership category.");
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
    payload.regFee = SERVER_CATEGORY_FEES[payload.category];
    payload.souvTotal = Number(payload.cap) * SERVER_PRICES.cap +
      Number(payload.gele) * SERVER_PRICES.gele + Number(payload.shirt) * SERVER_PRICES.shirt;
    payload.payNow = payload.payChoice === "now" ? payload.regFee + payload.souvTotal : payload.regFee;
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
      if (header === "portalTokenHash") return hashValue(portalToken);
      if (header === "paymentStatusDetail") return payload.zelleRef ? "Pending Verification" : "Pending";
      if (header === "paidAmount") return payload.paidAmount || 0;
      if (header === "auditLog") return "submitted";
      if (payload[header] == null) return "";
      return typeof payload[header] === "object" ? JSON.stringify(payload[header]) : payload[header];
    });

    sheet.appendRow(row);
    appendAudit(regId, "member", "submission", "", "Registration created");
    let emailStatus = "not_sent";
    try {
      const subject = "IWOLAND 2027 Registration " + regId;
      const body = [
        "Registration ID: " + regId,
        "Name: " + payload.memberName,
        "Email: " + payload.email,
        "Amount Due Now: $" + payload.payNow,
        "Payment Status: " + paymentStatus
      ].join("\n");
      if (payload.email) MailApp.sendEmail(payload.email, subject, body);
      if (NOTIFY_ADMIN_EMAIL) MailApp.sendEmail(NOTIFY_ADMIN_EMAIL, subject, body);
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

function ensureHeaders(sheet, headers) {
  const current = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0] : [];
  headers.forEach((header, index) => {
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

function appendAudit(regId, actor, action, changes, details) {
  const spreadsheet = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureAuditSheet(spreadsheet);
  sheet.appendRow([new Date().toISOString(), regId, actor, action, changes || "", details || ""]);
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
  if (!payload.regId || !payload.email || !payload.portalToken) throw new Error("Registration ID, email, and portal key are required.");
  const sheet = getOrCreateSheet();
  const regCol = getHeaderColumn(sheet, "regId");
  const emailCol = getHeaderColumn(sheet, "email");
  const hashCol = getHeaderColumn(sheet, "portalTokenHash");
  for (let row = 2; row <= sheet.getLastRow(); row++) {
    if (String(sheet.getRange(row, regCol).getDisplayValue()).trim() === String(payload.regId).trim() &&
        String(sheet.getRange(row, emailCol).getDisplayValue()).trim().toLowerCase() === String(payload.email).trim().toLowerCase() &&
        String(sheet.getRange(row, hashCol).getDisplayValue()).trim() === hashValue(payload.portalToken)) return { sheet: sheet, row: row };
  }
  throw new Error("Submission not found or portal key is invalid.");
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
    const changes = [];
    EDITABLE_MEMBER_FIELDS.forEach(field => {
      if (!Object.prototype.hasOwnProperty.call(payload, field)) return;
      const column = getHeaderColumn(auth.sheet, field);
      const before = String(auth.sheet.getRange(auth.row, column).getDisplayValue());
      const after = payload[field] == null ? "" : String(payload[field]);
      if (before !== after) {
        auth.sheet.getRange(auth.row, column).setValue(after);
        changes.push(field + ": " + before + " -> " + after);
      }
    });
    appendAudit(payload.regId, "member", "update", changes.join("; "), "Member self-update");
    return { status: "success", changes: changes };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function paymentUpload(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const auth = getAuthorizedMemberRow(payload);
    if (!payload.fileName || !payload.mimeType || !payload.dataBase64) throw new Error("A payment proof file is required.");
    if (!ALLOWED_PROOF_TYPES.includes(payload.mimeType)) throw new Error("Only PDF, JPG, and PNG files are allowed.");
    const data = Utilities.base64Decode(payload.dataBase64);
    if (data.length > 5 * 1024 * 1024) throw new Error("Payment proof must be 5 MB or smaller.");

    let folder = DriveApp.getFoldersByName("IDA2027 Payment Proofs");
    const proofFolder = folder.hasNext() ? folder.next() : DriveApp.createFolder("IDA2027 Payment Proofs");
    const file = proofFolder.createFile(Utilities.newBlob(data, payload.mimeType, payload.fileName));
    const url = file.getUrl();

    const proofNameCol = getHeaderColumn(auth.sheet, "paymentProofName");
    const proofUrlCol = getHeaderColumn(auth.sheet, "paymentProofUrl");
    const statusCol = getHeaderColumn(auth.sheet, "paymentStatusDetail");
    const paidCol = getHeaderColumn(auth.sheet, "paidAmount");
    auth.sheet.getRange(auth.row, proofNameCol).setValue(payload.fileName);
    auth.sheet.getRange(auth.row, proofUrlCol).setValue(url);
    auth.sheet.getRange(auth.row, statusCol).setValue("Pending Verification");
    if (payload.paidAmount !== undefined && payload.paidAmount !== null && payload.paidAmount !== "") {
      auth.sheet.getRange(auth.row, paidCol).setValue(Number(payload.paidAmount));
    }
    appendAudit(payload.regId, "member", "payment-upload", "paymentStatusDetail: Pending Verification", payload.fileName);
    return { status: "success", fileUrl: url };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function adminAuthorized(payload) {
  const token = PropertiesService.getScriptProperties().getProperty("ADMIN_PORTAL_TOKEN");
  if (!token) throw new Error("Admin portal is not configured.");
  if (!payload.adminToken || payload.adminToken !== token) throw new Error("Invalid admin portal key.");
}

function adminList(payload) {
  try {
    adminAuthorized(payload);
    const sheet = getOrCreateSheet();
    if (sheet.getLastRow() < 2) return { status: "success", registrations: [] };
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
    const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getDisplayValues();
    const registrations = values.map(row => {
      const item = {};
      headers.forEach((header, index) => item[header] = row[index]);
      delete item.portalTokenHash;
      return item;
    });
    return { status: "success", registrations: registrations };
  } catch (error) {
    return { status: "error", message: error.message };
  }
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
      if (String(sheet.getRange(i, regCol).getDisplayValue()).trim() === String(payload.regId).trim()) { row = i; break; }
    }
    if (!row) throw new Error("Registration not found.");
    sheet.getRange(row, getHeaderColumn(sheet, "paymentStatusDetail")).setValue(payload.paymentStatusDetail);
    sheet.getRange(row, getHeaderColumn(sheet, "paymentStatus")).setValue(payload.paymentStatusDetail);
    if (payload.paidAmount !== undefined && payload.paidAmount !== null) {
      sheet.getRange(row, getHeaderColumn(sheet, "paidAmount")).setValue(Number(payload.paidAmount));
    }
    appendAudit(payload.regId, "admin", "payment-status", "paymentStatusDetail: " + payload.paymentStatusDetail,
      "Paid amount: " + (payload.paidAmount == null ? "" : payload.paidAmount));
    return { status: "success" };
  } catch (error) {
    return { status: "error", message: error.message };
  } finally {
    lock.releaseLock();
  }
}

function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
