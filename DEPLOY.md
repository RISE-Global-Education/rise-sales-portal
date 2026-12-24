# Deploying to Vercel

## 1. Create a PRIVATE Blob store
Vercel dashboard -> Storage -> Create -> Blob -> choose **Private** (the mode can't be changed later).
Connect it to the project; Vercel adds `BLOB_READ_WRITE_TOKEN` automatically.

## 2. Environment variables (Project -> Settings -> Environment Variables)
| Name | Value |
|---|---|
| `YASH_PASSWORD` | Yash's portal password (everyone else's password is their own e-mail). Logins = `USERS` in `lib/config.js` |
| `SESSION_SECRET` | optional: signs the login cookies (derived from `CRON_SECRET` when unset). Changing it signs everyone out |
| `CRON_SECRET` | any long random string (required; Vercel sends it to the cron endpoints) |
| `HUBSPOT_TOKEN` | HubSpot private app token (rotate the one used in development) |
| `GRANOLA_API_KEY` | Granola API key (rotate the one in the Apps Script) |
| `HS_CLOSED_WON_STAGE` | `4028500709` |
| `REPORT_TZ` | `Asia/Kolkata` |
| `REFRESH_STALE_MS` | `600000` (so the 15-minute refresh isn't skipped) |
| `REPORTS_ENABLED` | `true` when ready to email (leave `false` until then) |
| `DAILY_TO`, `WEEKLY_TO` | comma-separated recipients |
| `SMTP_USER`, `SMTP_PASS` | sending address + Gmail App Password |
| `AIRTABLE_PERSONAL_ACCESS_TOKEN` | Airtable token with read access to the **Student Pipeline** base (proof of payment for the Closed Won Check / Commission Calculator) |

## 3. Deploy
```
npm i -g vercel
vercel          # first deploy, then: vercel --prod
```

## 4. First data load
Open `https://<your-app>/api/cron/refresh` with the header `Authorization: Bearer <CRON_SECRET>`
(e.g. `curl -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/refresh`).
The first run pulls everything (~4-5 min); if it returns `"complete": false`, call it again — it resumes.

## Schedules (vercel.json, UTC)
| Job | Cron | India time |
|---|---|---|
| refresh data | `0 * * * *` | every hour, on the hour |
| daily email | `30 4 * * *` | 10:00 daily |
| weekly email | `0 5 * * 0` | 10:30 Sunday |

The refresh runs every hour (Vercel Pro allows more often, e.g. `*/15 * * * *`). On the free Hobby plan, change it back to `0 4 * * *` (one run per day).
Also add the environment variable `REFRESH_STALE_MS=600000` so each 15-minute run actually refetches
(by default a data part refreshed in the last 2 hours is skipped).

## Limits to know
- `maxDuration` is 300s for cron functions. If the deploy complains it exceeds your plan, lower it
  (e.g. 60) - the refresh is resumable, just call `/api/cron/refresh` more than once.
- Local run still works: `node server.js` (uses ./data instead of Blob).

## Slack (optional)
Set `SLACK_WEBHOOK_URL` (a Slack Incoming Webhook for the channel) in Vercel → Environment Variables, then redeploy.
The daily report is then also posted to that channel, once a day, right after the e-mail (its own once-a-day record, retried until it posts).
The weekly report is posted there too; set `SLACK_WEEKLY=false` to stop that.

## Commission (Closed Won Check, Commission Calculator, Discrepancies)
- A Closed Won deal is **verified** when it has proof of conversation (a Granola note owned by the deal's rep, with a transcript,
  where the client is an attendee/invitee, or matched to the rep's HubSpot meeting with the client) **and** proof of payment
  (Airtable Student Pipeline → Research Scholar Application with Follow Up Status = Client, matched on student or parent e-mail).
- Counsellor vs Direct = Airtable "Counselor Source" ("Direct" or empty = Direct). Commission month = Airtable "Client Date".
- Rules per rep: `COMMISSION` in `lib/config.js`.
- Discrepancies are stored in the Airtable base **Commission Discrepancies** (`appMn20DaFCQaMPig`, table `Discrepancies`).
  Reps raise them on the portal. Managers resolve them **only in Airtable** by changing **Status**
  (Open / Accepted / Rejected); the portal has no accept / reject.
- Every raised discrepancy is e-mailed to `DISPUTE_NOTIFY_TO` (comma-separated; default yash@riseresearch.com) via the same SMTP as the reports.
  A mail failure is logged and does not undo the raise. The portal re-reads the table within ~20 seconds. Override with `DISPUTES_BASE` / `DISPUTES_TABLE`.
- Optional overrides: `AIRTABLE_BASE`, `AIRTABLE_CLIENTS_TABLE`, `AIRTABLE_CLIENTS_VIEW` (use a view instead of the Follow Up Status filter), `AIRTABLE_COUNSELORS_TABLE`.
- Tests: `npm test`.

## Logins and discrepancy conversations
- The whole portal needs a login. Users (e-mail = login ID) are listed in `USERS` in `lib/config.js`; add a line to add someone.
  Each person's password is their own e-mail address; Yash's is `YASH_PASSWORD` (changing it signs him out). There is no
  password change on the portal. `REQUIRE_LOGIN` / `PORTAL_PASSWORD` are no longer used.
- Discrepancies: anyone signed in can raise one (with up to 3 screenshots/PDFs, 3 MB in total). Whoever can resolve it, the deal's rep and the person who
  raised it can comment (also with attachments). Everyone signed in can SEE every discrepancy. Who can Accept / Reject is decided by rank (`RANKS` in `lib/config.js`): Yash and Shreyans resolve any discrepancy, their own included; Arth resolves only the reps' (not his own, not Yash's / Shreyans's); reps resolve none, not even their own. An accepted deal moves from Unverified to Verified Wins.
  (`DISPUTE_RESOLVERS` / `DISPUTE_VIEWERS` are no longer used.) Comments are in the Airtable table `Comments` (same base).
- E-mails: raised -> `DISPUTE_NOTIFY_TO` (default Yash); each comment -> the other people in the conversation; resolved -> the rep and the raiser.

## Performance Marketing tab (new)
- Spend, clicks, leads: **entered in the portal** (tab "Enter spend", only `PM_EDITORS`: Sanjay and Arth), stored under the key `pm-spend`. The Excel/Google Sheet is no longer needed. One-time move of the old history: put the workbook import in the store as `pm-sheet` (`python scripts/import-tracker.py "<path>"` locally; on Vercel upload the same JSON as `pm-sheet.json`). The first save in the portal copies those rows into `pm-spend` (history kept); after that `pm-sheet` is never read.
- HubSpot side (leads, qualified leads, Closed Won, open deals): `POST /api/cron/pm-refresh`, daily at 09:00 IST (03:30 UTC, `vercel.json`). Same `CRON_SECRET` as the other cron jobs. The first run reads ~6,000 contacts (about a minute). Locally `node server.js` refreshes it every 6 hours.
- The page is `/api/pm` (everyone signed in can read). Spend entry is `/api/pm-spend` (editors only; every add, edit and delete is kept in a change log). The Change Tracker is `/api/pm-changes` (store key `pm-changes`): everyone signed in can read, only `PM_EDITORS` can add, edit or void; entries are never deleted, edits keep the old version, voiding needs a reason. `PM_EDITORS` (default arth@, sanjay@) is the editor list.
- Settings (all optional): `PM_FROM` (tracking start, default 2026-10-06), `PM_QUALIFIED_STATUSES` (comma separated HubSpot lead statuses that count as qualified), `PM_STAGE_APPLICATION_FILLED` / `PM_STAGE_ACCEPTANCE_SENT` (stage ids), `PM_EXPECTED_LOW` / `PM_EXPECTED_FULL` (default 2500 for India and Pakistan, 3250 elsewhere).

### Performance Marketing: meetings, reports, health, alerts (second part)
- **Meetings** (booked, taken, cost per meeting) are read from the Sales Portal's own saved snapshot, so both always agree. They are known per platform, not per campaign.
- **HubSpot snapshot v2** (`pm-hubspot`): also holds contact name, e-mail, city, owner, and every deal created since `PM_FROM` with the day it first reached Application Filled / Acceptance Sent / Closed Won. A deal takes its **contact's** original source (revenue follows the original lead source). The daily refresh now takes about a minute; run `POST /api/cron/pm-refresh` once after deploying so the new fields exist.
- Editor lists, all via `/api/pm-admin` (store keys): `pm-tags` (pay-later leads), `pm-adjustments` (refunds, reversals, outstanding), `pm-overrides` (win attributed by hand), `pm-actuals` (Ads Manager totals), `pm-discrepancies`. Nothing is deleted; wrong rows are voided with a reason. Anyone signed in can read and raise a discrepancy; only `PM_EDITORS` change the rest.
- **Exports**: `/api/pm-export?kind=monthly|campaigns|deals|leads` (CSV; `leads` has names and e-mails, editors only).
- **Alerts and weekly summary**: `/api/cron/pm-alerts` daily at 04:00 UTC (tracker not updated >2 days, a campaign spending 3 days with no leads, weekly ROAS under target, Closed Won with no source, tracker vs Ads Manager) and `/api/cron/pm-alerts?kind=weekly` Mondays 04:15 UTC. The same alert is not repeated for `PM_ALERT_REPEAT_DAYS` (3). Mail goes out only when SMTP is set and `REPORTS_ENABLED` is not `false`; `?dry=1` only reports what would be sent. Recipients: `PM_ALERT_FOUNDERS` (yash@, shreyans@), `PM_ALERT_MARKETING` (sanjay@), `PM_ALERT_SALES` (arth@).
- New settings: `PM_ROAS_TARGET` (weekly ROAS alert; **0 = off until a target is agreed**), `PM_ADS_TOLERANCE_PCT` (5).
- **Time Band Analysis** (`/api/pm-time`, everyone signed in): needs the time each lead came in, which the HubSpot snapshot now stores (`t`) together with each deal's contact (`cid`). Until the next HubSpot refresh after deploying, the tab says it needs one refresh. No band is dropped for having few leads; each band’s rate is pulled towards the overall rate so small samples cannot win.
- **Which deals count for ROAS and in which month (changed, matches the marketing team's ROAS dashboard):** a Closed Won deal counts in the month its **lead was created**, whenever it closed (fallback: deal created day, then close day). Platform credit follows `lib/pm-attribution.js`: Paid Social / Meta campaign links = Meta; Paid Search, leads from the Rise Website form, and Google searches with a hidden keyword = Google; a deal from a paid source counts only if its campaign spent money in the tracker (auto-tagged Google clicks count); a few deals are assigned or excluded by hand in that file. Revenue, Closed Won, CAC, ROAS, the campaign table, the Closed Won list, the lead cohorts and exports all use it. Refunds still use the date they were entered; the Data Health check against the Sales Portal still compares by close date. The snapshot now also stores each deal's own source fields and latest source (`dsrc`, `dc1`, `dc2`, `lsrc`, `l1`, `l2`): until the first daily refresh after deploy, the "hidden keyword" Google group is missing from the cloud copy.

- **Expected ROAS dating:** deals at Acceptance Sent are also counted in the month their **lead was created** (not "as of now"), with the stricter open-deal rules from the marketing dashboard (Rise Website counts as Google only if the deal or contact latest source is Paid Search; anything with Organic Search / Referral latest source is left out; paid campaign must have spent). The snapshot stores the contact's latest source (`ls`, deal field `cls`); until the first daily refresh after deploy the cloud copy lacks it.
- **Expected ROAS formula (matches the marketing dashboard):** (closed-won revenue + expected revenue of open Acceptance Sent deals) ÷ spend, per lead-created month. Deal values stay $2,500 (India/Pakistan) / $3,250 (others); Application Filled deals are not included.
- **Expected deal value is now a flat $2,500 for every country** (as in the marketing dashboard); set PM_EXPECTED_FULL to bring back a higher value for non-India/Pakistan deals.
- **Campaign table:** paid deals/leads with no campaign name (Google hidden keyword, Rise Website form) now show as one "(no campaign name)" row per platform, so the table total equals the Overview.
- **Leads, qualified and meetings follow the same Google rule (changed):** a contact from the Rise Website form (partner exactly "Rise Website") now counts as a Google lead, so HubSpot leads and qualified leads for Google match the deals (ROAS) and the Sales Portal's meeting source. The paid total of meetings booked / taken counts paid platforms only (Meta, Google, OpenAI, ...), not Organic / HOSA / NSHSS / counsellor leads.
- **Lead export (Leads download):** now lists exactly the paid leads the HubSpot leads tile counts (same rule, one shared function `contactPaid` in `lib/pm.js`), with a new column "Counted as" (Paid Social, Paid Search, Rise Website form) and "HubSpot source" / "Partner", and the owner name filled in.
- **Enter spend also updates the Google Sheet "Daily Lead Tracker" (one way, portal → Sheet):** every add, edit and delete is written to the platform's tab (Meta / Google / Open Ai): an existing row of that day + campaign is updated, an empty day row is filled, or a new row is inserted under the day (formats and formulas copied). Only campaign, budget, spend, impressions, reach, clicks and leads are written; "(auto)" formulas and hand-filled columns are never touched; delete blanks those cells but keeps the date row. If the Sheet write fails the spend is still saved in the portal and the screen says so; saving again retries. Off until set up: create a Google service account (Sheets API enabled), share the Sheet with its `client_email` as Editor, and set `GOOGLE_SERVICE_ACCOUNT_JSON` (the key file's content) locally and on Vercel. Optional: `PM_TRACKER_SHEET_ID`, `PM_SHEET_SYNC=off`.
- **Google Sheet sync without a service account key (for when the company blocks key creation):** paste `apps-script/tracker-webhook.gs` into the Sheet (Extensions > Apps Script), set the script property `PORTAL_SECRET`, deploy as a Web app (execute as me, access Anyone) and set `PM_SHEET_WEBHOOK_URL` and `PM_SHEET_WEBHOOK_SECRET` (same text) in `.env` and on Vercel. The portal makes the same decisions as before; the script only reads and writes cells. Needs only Editor access to the Sheet. If both a webhook and a service account key are set, the webhook is used.
- **Discrepancy e-mail (Data Health → raise):** goes to marketing (`PM_ALERT_MARKETING`, default sanjay@), sales (`PM_ALERT_SALES`, default arth@) and the founders (`PM_ALERT_FOUNDERS`, default yash@ and shreyans@), each address once.
- **Campaign flag "mostly unqualified":** a campaign is flagged when more than `PM_UNQUALIFIED_MAX_PCT` (default 50) percent of its HubSpot leads have Lead Status exactly UNQUALIFIED, and it has at least `PM_UNQUALIFIED_MIN_LEADS` (default 10) leads. Shown in the Campaigns tables (red "mostly unqualified" tag, an Unqualified column, a "Flagged" filter) and e-mailed in the daily alerts to marketing and sales (last 30 days, repeated every `PM_ALERT_REPEAT_DAYS` while it stays true). New, Attempted to contact and No longer interested leads are not counted as unqualified.
- **Google Sheet -> portal check (the other direction of the spend sync):** Enter spend has a "Google Sheet" panel. **Check the Sheet** compares every row of the tracker Sheet with the portal's spend entries and changes nothing. **Import changes** brings in rows that are new in the Sheet and rows Sanjay changed in the Sheet (only when the portal still has the last synced numbers). Rows changed in both places, rows never compared before that differ, a campaign twice on one day, and text in a number cell are only listed. Nothing is ever deleted (a row removed on one side is just shown), and imported rows are not written back to the Sheet; they appear in the change log as "Google Sheet sync". State is kept in the store key `pm-sheet-sync`. A cron `/api/cron/pm-sheet-sync` runs daily at 04:30 UTC: it only looks, unless `PM_SHEET_IMPORT=auto` is set, in which case it also imports. Needs the same Sheet link as the portal -> Sheet sync (`PM_SHEET_WEBHOOK_URL` or the service account key).
