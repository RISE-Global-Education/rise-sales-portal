/**
 * RISE Sales Portal -> Daily Lead Tracker (Performance Marketing sheet).
 * A thin helper: the portal decides what to write, this script only reads and writes cells in THIS spreadsheet.
 *
 * Setup (needs Editor access to the sheet):
 *  1. In the sheet: Extensions > Apps Script. Delete the sample code and paste this whole file.
 *  2. Project Settings (gear) > Script properties > Add property: name PORTAL_SECRET, value = a long random text (the same text goes to the portal as PM_SHEET_WEBHOOK_SECRET).
 *  3. Deploy > New deployment > type Web app. Execute as: Me. Who has access: Anyone. Deploy, allow the permissions, copy the Web app URL (PM_SHEET_WEBHOOK_URL).
 *  4. After any later edit of this script: Deploy > Manage deployments > edit (pencil) > Version: New version > Deploy (the URL stays the same).
 */
var MAX_ROWS = 5000, MAX_COLS = 26;

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var req = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('PORTAL_SECRET');
    if (!secret || req.secret !== secret) return out({ ok: false, error: 'wrong secret' });
    lock.waitLock(15000);                 // one request at a time, so two people saving together cannot mix up rows
    var ss = SpreadsheetApp.getActiveSpreadsheet(), tz = ss.getSpreadsheetTimeZone();
    if (req.action === 'tabs') {
      return out({ ok: true, tabs: ss.getSheets().map(function (s) { return { sheetId: s.getSheetId(), title: s.getName() }; }) });
    }
    var sh = ss.getSheetByName(req.title);
    if (!sh) return out({ ok: false, error: 'no tab named ' + req.title });
    if (req.action === 'read') {
      var rows = Math.min(MAX_ROWS, sh.getLastRow()), cols = Math.min(MAX_COLS, sh.getLastColumn());
      var values = sh.getRange(1, 1, rows, cols).getValues().map(function (r) { return r.map(function (v) { return day(v, tz); }); });
      return out({ ok: true, values: values });
    }
    // writes first confirm the row is still the day the portal looked at (somebody may have added or removed a row in between)
    if (req.check && String(day(sh.getRange(req.row !== undefined ? req.row + 1 : req.after + 1, req.check.col + 1).getValue(), tz)) !== String(req.check.value)) {
      return out({ ok: false, error: 'the sheet changed while saving, please save again' });
    }
    if (req.action === 'put') {            // cells: { "<column index from 0>": value }
      Object.keys(req.cells).forEach(function (c) { sh.getRange(req.row + 1, Number(c) + 1).setValue(req.cells[c]); });
      SpreadsheetApp.flush();
      return out({ ok: true });
    }
    if (req.action === 'insert') {         // new row under row index "after" (0-based), same formats and formulas as that row
      sh.insertRowAfter(req.after + 1);
      sh.getRange(req.after + 1, 1, 1, req.width).copyTo(sh.getRange(req.after + 2, 1, 1, req.width));
      SpreadsheetApp.flush();
      return out({ ok: true });
    }
    return out({ ok: false, error: 'unknown action' });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}
function day(v, tz) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v; }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
