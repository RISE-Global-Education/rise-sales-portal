"""Imports the downloaded Rise Research Daily Lead Tracker workbook into the portal store (key 'pm-sheet').

    python scripts/import-tracker.py "D:/Rise Research Daily Lead Tracker.xlsx"

Local use only: it writes ./data/pm-sheet.json (the local store). It only READS the workbook and never changes it.
The raw cells of every tab are saved as they are; lib/pm-sheet.js finds the columns and cleans the rows.
(Reading the live Google Sheet instead is a later step that needs a Google service account.)
"""
import datetime, json, os, sys
import openpyxl

src = sys.argv[1] if len(sys.argv) > 1 else "D:/Rise Research Daily Lead Tracker.xlsx"
wb = openpyxl.load_workbook(src, data_only=True)

def cell(v):
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime("%Y-%m-%d")
    return v

tabs = {ws.title: [[cell(c.value) for c in row] for row in ws.iter_rows()] for ws in wb.worksheets}
out = {"updatedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "source": "workbook: " + os.path.basename(src), "tabs": tabs}
path = os.path.join(os.path.dirname(__file__), "..", "data", "pm-sheet.json")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w", encoding="utf-8") as f:
    json.dump(out, f)
print("saved", os.path.normpath(path), "-", {k: len(v) for k, v in tabs.items()})
