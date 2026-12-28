// Deploy this file as a Google Apps Script web app:
// - Create/open the destination Google Sheet.
// - Extensions > Apps Script, paste this code.
// - Set SHEET_ID and, optionally, NOTIFY_ADMIN_EMAIL below.
// - Deploy > New deployment > Web app.
// - Execute as "Me"; access "Anyone".

const SHEET_ID = "1zj_24SrYIOF1ChSMWK6RIrHhvr2D7G7sZC22plvlUSE";
const REGISTRATION_SHEET_NAME = "Registrations";
const NOTIFY_ADMIN_EMAIL = "info.iwoland@gmail.com";

const HEADERS = [
  "regId",
  "requestId",
  "submittedAt",
  "memberName",
  "email",
  "phone",
  "category",
  "regFee",
  "adults",
  "children",
  "days",
  "cap",
  "gele",
  "shirt",
  "shirtSize",
  "shirtSizes",
  "shirtSelections",
  "souvTotal",
  "mealPref",
  "allergies",
  "payChoice",
  "payNow",
  "payLater",
  "zelleRef",
  "amountDueNow",
  "amountPayableLater",
  "paymentStatus"
];

function doGet(e) {
  e = e || { parameter: {} };
  const payloadText = e.parameter && e.parameter.payload;
  const callback = e.parameter && e.parameter.callback;

  if (!payloadText) {
    if (callback) {
      return javascript(callback, {
        status: "success",
        service: "IDA2027 Registration Backend",
        timestamp: new Date().toISOString()
      });
    }
    return json({
      status: "success",
      service: "IDA2027 Registration Backend",
      timestamp: new Date().toISOString()
    });
  }

  let payload;
  try {
    payload = JSON.parse(payloadText);
  } catch (error) {
    const result = { status: "error", message: "Invalid JSON payload." };
    return callback ? javascript(callback, result) : json(result);
  }

  const resultOutput = doPost({ postData: { contents: JSON.stringify(payload) } });
  const result = JSON.parse(resultOutput.getContent());
  return callback ? javascript(callback, result) : json(result);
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
    for (const key of required) {
      if (!payload[key]) throw new Error("Missing required field: " + key);
    }

    const sheet = getOrCreateSheet();
    const existingRequestRow = findRequestRow(sheet, payload.requestId);
    if (existingRequestRow) {
      return json({
        status: "success",
        regId: sheet.getRange(existingRequestRow, 1).getDisplayValue(),
        duplicate: true
      });
    }

    const nextSequence = getNextRegistrationSequence(sheet);
    const regId = "IDA2027-" + String(nextSequence).padStart(4, "0");
    const row = HEADERS.map(header => header === "regId" ? regId :
      header === "paymentStatus" ? (payload.zelleRef ? "Submitted - Pending Verification" : "Pending Payment") :
      payload[header] == null ? "" :
      (typeof payload[header] === "object" ? JSON.stringify(payload[header]) : payload[header]));

    sheet.appendRow(row);
    const spreadsheetUrl = sheet.getParent().getUrl();

    let emailStatus = "not_sent";
    try {
      const subject = "IWOLAND 2027 Registration " + regId;
      const body = [
        "Registration ID: " + regId,
        "Name: " + payload.memberName,
        "Email: " + payload.email,
        "Amount Due Now: $" + payload.payNow,
        "Payment Status: " + (payload.zelleRef ? "Submitted - Pending Verification" : "Pending Payment"),
        "Spreadsheet: " + spreadsheetUrl
      ].join("\n");
      if (payload.email) MailApp.sendEmail(payload.email, subject, body);
      if (NOTIFY_ADMIN_EMAIL) MailApp.sendEmail(NOTIFY_ADMIN_EMAIL, subject, body);
      emailStatus = "sent";
    } catch (emailError) {
      emailStatus = "failed: " + emailError.message;
      console.error(emailStatus);
    }

    return json({ status: "success", regId: regId, emailStatus: emailStatus });
  } catch (error) {
    return json({ status: "error", message: error.message });
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet() {
  const spreadsheet = SHEET_ID
    ? SpreadsheetApp.openById(SHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(REGISTRATION_SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(REGISTRATION_SHEET_NAME);

  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
  } else {
    const firstRow = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
    if (firstRow.join("") === "") sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  }
  sheet.setFrozenRows(1);
  return sheet;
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
  const requestIdColumn = HEADERS.indexOf("requestId") + 1;
  const values = sheet.getRange(2, requestIdColumn, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    if (values[i][0] === String(requestId)) return i + 2;
  }
  return null;
}

function json(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
