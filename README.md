# AI Job Agent

Daily job-application automation: role-specific resume PDF + personalized email, validated, approved by you, sent via Gmail, tracked in a dashboard.

## Setup
1. `cp .env.example .env`, then set `ADMIN_TOKEN`, `ENC_KEY`, Google OAuth keys, `REPORT_TO`.
2. Edit `config/profile.json`: fill `email`, `phone`, experience `period`, and add real `projects` and `skills` (the agent never uses anything not listed here).
3. `npm install && npm test && npm start`
4. Google Cloud Console: enable Gmail API, create OAuth client (Web), redirect `http://YOUR_HOST:3000/auth/callback`. Set the consent screen to "In production" (in Testing mode the refresh token expires in 7 days).
5. Open `http://YOUR_HOST:3000`, enter ADMIN_TOKEN, click **connect** Gmail, add recipients, **Draft**, review, **Approve**, **Send**.

## Daily flow (cron, Asia/Kolkata)
09:00 check replies, draft follow-ups, draft new applications (limit `DAILY_LIMIT`); in `MODE=auto` it also sends recipients flagged auto=1. 21:00 daily report email.

## Safety (enforced in `src/guard.js`, re-checked right before send)
Approved recipients only, no duplicates (30 days), resume must exist, no MCA/master text, no skills outside `profile.json`, daily cap, 2-5 min gap between sends, replied recipients auto-blocked, one follow-up max, audit log.

## Deploy
`docker run`-style: Node 20+, `npm start` behind nginx + HTTPS (use pm2/systemd). Back up `data/`.

## Job discovery (no scraping)
`src/discover.js` runs at 08:30 IST: Remotive, Arbeitnow, Adzuna (set `ADZUNA_APP_ID/KEY`, free at developer.adzuna.com) plus LinkedIn/Indeed/Glassdoor **job-alert emails** from your Gmail (create alerts on each site for your roles and locations). Jobs are scored (skills, title, experience, seniority); low scores skipped. If the posting contains a recruiter email it becomes a recipient and goes through draft, validate and send. Otherwise it appears under "Jobs to apply manually". `AUTO_HARVESTED=1` + `MODE=auto` makes harvested-email applications fully automatic.
