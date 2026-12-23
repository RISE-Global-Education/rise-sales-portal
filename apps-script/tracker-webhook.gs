/**
 * RISE Sales Portal -> Daily Lead Tracker (Performance Marketing sheet).
 * A thin helper: the portal decides what to write, this script only reads and writes cells in THIS spreadsheet.
 *
 * Setup (needs Editor access to the sheet):
 *  1. In the sheet: Extensions > Apps Script. Delete the sample code and paste this whole file.
 *  2. Project Settings (gear) > Script properties > Add property: name PORTAL_SECRET, value = a long random text (the same text goes to the portal as PM_SHEET_WEBHOOK_SECRET).
 *  3. Deploy > New deployment > type Web app. Execute as: Me. Who has access: Anyone. Deploy, allow the permissions, copy the Web app URL (PM_SHEET_WEBHOOK_URL).
 *  4. After any later edit of this script: Deploy > Manage deployments > edit > Version: New version > Deploy (the URL stays the same).
 */
function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var secret = PropertiesService.getScriptProperties().getProperty('PORTAL_SECRET');
    if (!secret || req.secret !== secret) return out({ ok: false, error: 'wrong secret' });
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.action === 'tabs') {
      return out({ ok: true, tabs: ss.getSheets().map(function (s) { return { sheetId: s.getSheetId(), title: s.getName() }; }) });
    }
    var sh = ss.getSheetByName(req.title);
    if (!sh) return out({ ok: false, error: 'no tab named ' + req.title });
    if (req.action === 'read') {
      var rows = Math.min(1000, sh.getMaxRows()), cols = Math.min(26, sh.getMaxColumns());
      var tz = ss.getSpreadsheetTimeZone();
      var values = sh.getRange(1, 1, rows, cols).getValues().map(function (r) {
        return r.map(function (v) { return v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v; });
      });
      return out({ ok: true, values: values });
    }
    if (req.action === 'put') {            // cells: { "<column index from 0>": value }
      Object.keys(req.cells).forEach(function (c) { sh.getRange(req.row + 1, Number(c) + 1).setValue(req.cells[c]); });
      return out({ ok: true });
    }
    if (req.action === 'insert') {         // new row under row index "after" (0-based), same formats and formulas as that row
      sh.insertRowAfter(req.after + 1);
      sh.getRange(req.after + 1, 1, 1, req.width).copyTo(sh.getRange(req.after + 2, 1, 1, req.width));
      return out({ ok: true });
    }
    return out({ ok: false, error: 'unknown action' });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
