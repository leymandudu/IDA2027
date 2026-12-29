# IWOLAND 2027 Registration App

The IWOLAND 2027 app is a static registration and reconciliation system deployed with GitHub Pages and Google Apps Script.

## Structure

- `index.html` — public registration form, member portal, cancellation/reinstatement, and payment proof upload.
- `admin.html` — protected reconciliation dashboard for status, amount, proof, bulk updates, exports, audit activity, and reminders.
- `google-apps-script.gs` — backend API for Sheets, Drive, MailApp, triggers, authentication, validation, and audit operations.
- `appsscript.json` — Apps Script manifest and OAuth scopes.
- `0CD40DF7-659E-45CE-8D1E-F8F1B3980222.png` — convention header artwork.

## Main Features

- Household registration with category, dates, meal preferences, allergies, and souvenirs.
- Shirt size and quantity selection.
- Zelle payment instructions and optional transaction reference.
- Server-side registration sequencing and duplicate request protection.
- Secure per-registration portal token.
- Member lookup, editing, cancellation, reinstatement, and payment proof upload.
- PDF/JPG/PNG signature and size validation.
- Drive storage for payment confirmations.
- Google Sheets reconciliation and audit records.
- HTML payment-upload and Fully Paid confirmation emails.
- Partial Paid, Pending, Rejected, and Pending Verification payment reminders.
- Automatic reminders stop for Fully Paid and Cancelled registrations.
- Admin metrics, filtering, CSV export, proof links, bulk updates, resend confirmation, and audit history.
- Printable and downloadable registration confirmations.
- In-app confirmation dialogs and notifications.

### Incremental Payment Updates

When a paid registration adds souvenirs or changes the amount due, the portal calculates:

`additional amount due = new total due - cumulative amount already paid`

Payment receipts are appended to the same registration and `paidAmount` becomes cumulative. For example, a `$580` registration paid in full that later adds a `$100` souvenir shows `$100` due and records `$680` cumulative paid after the receipt is verified.

## External Resources

| Resource | Purpose |
|---|---|
| Google Sheet | Registration, payment, and reconciliation data |
| Google Drive payment folder | Active payment proof storage |
| Google Drive cancelled folder | Cancelled registration proof storage |
| Apps Script Web App | API and administrative operations |
| GitHub Pages | Static public and admin pages |

The resource IDs are configuration constants in `google-apps-script.gs`:

- `SHEET_ID`
- `PAYMENT_PROOF_FOLDER_ID`
- `CANCELLED_PROOF_FOLDER_ID`
- `NOTIFY_ADMIN_EMAIL`

## Apps Script Setup

1. Open the Apps Script project associated with the registration sheet.
2. Replace `Code.gs` with `google-apps-script.gs`.
3. Enable **Project Settings → Show “appsscript.json” manifest file**.
4. Use the included `appsscript.json` manifest.
5. Set these Script Properties:
   - `ADMIN_EMAIL`: the admin email.
   - `ADMIN_PORTAL_TOKEN`: a high-entropy password of at least 20 characters.
6. Share the Sheet and both Drive folders with the account selected under **Execute as: Me**.
7. Run `setupAdminLogin` once to verify the admin configuration.
8. Run `setupDailyPaymentReminders` once and approve all prompts, including Drive, Sheets, Mail, and trigger permissions.
9. Redeploy the project as a **new Web App version**.
10. Set **Execute as: Me** and **Who has access: Anyone**.

After deployment, copy the exact Web App `/exec` URL into:

- `API_URL` in `index.html`
- `API_URL` in `admin.html`

Do not use an `/dev` URL for production.

## Admin Authentication

The admin page requires the configured admin email and `ADMIN_PORTAL_TOKEN`. Password values should be kept in Apps Script Script Properties and not committed to GitHub or placed in HTML.

The dashboard supports:

- Signing in and loading registrations
- Filtering and searching
- Individual and bulk status changes
- Paid amount updates
- CSV export
- Manual stage reminders
- Daily reminder trigger setup
- Confirmation email resend
- Audit activity review

## Payment Statuses

- `Pending`
- `Pending Verification`
- `Partially Paid`
- `Fully Paid`
- `Rejected`

Only `Fully Paid` and `Cancelled` registrations are excluded from stage reminders.

## Email Notifications

The app sends HTML/plain-text messages for:

- Registration received
- Payment proof received
- Payment verification pending
- Rejected confirmation
- Partial payment reminder
- Payment reminder
- Fully Paid confirmation with itinerary and souvenir details
- Cancellation
- Reinstatement
- Manual or scheduled stage reminders

Email delivery failures are recorded in the Audit sheet where the relevant handler supports audit logging.

## GitHub Pages Deployment

This repository publishes the static site from `gh-pages`.

Typical process:

```bash
git switch main
git add index.html admin.html README.md
git commit -m "Update site"
git push origin main

git switch gh-pages
git restore --source origin/main -- index.html admin.html
git add index.html admin.html
git commit -m "Publish site"
git push origin gh-pages
git switch main
```

Alternatively, configure GitHub Pages to publish directly from `main` if the repository settings and generated files are compatible.

## Security and Operations

- Use HTTPS for GitHub Pages and the Apps Script Web App.
- Keep Sheet, Drive proof folders, and admin credentials private.
- Use a high-entropy admin token and rotate it after staff changes.
- Review `ADMIN_EMAIL` and `NOTIFY_ADMIN_EMAIL` before launch.
- Do not store passwords or portal tokens in committed source.
- Audit all admin status changes.
- Test a complete submission, proof upload, Fully Paid update, and confirmation email before launch.
- Back up the Google Sheet and export audit records before major deployments.
- Redeploy Apps Script as a new version after every backend source change.
- Set the `ADMIN_PORTAL_TOKEN` and `ADMIN_EMAIL` Script Properties before public use.

## Production Go-Live Checklist

- [ ] Apps Script is deployed with the final source and manifest.
- [ ] All required OAuth permissions have been approved.
- [ ] Script Properties contain the final admin email and token.
- [ ] Sheet and Drive folder IDs are correct.
- [ ] Sheet and folders are shared only with required accounts.
- [ ] Test registration, duplicate retry, member lookup, proof upload, bulk update, reminder, and email flows.
- [ ] Fully Paid updates stop stage reminders.
- [ ] Cancelled registrations no longer receive reminders.
- [ ] Audit records include status and confirmation-email results.
- [ ] Browser cache and GitHub Pages deployment use the latest static files.
- [ ] Backup and rollback procedures are documented and ready.

## Production Readiness Status

The repository implementation is suitable for controlled production launch after all checklist items are verified and the final Apps Script is redeployed. A public launch should not proceed until the live deployment passes registration, proof upload, reconciliation, reminder, email, and authorization tests.

Before sharing the public URL, verify:

- The Apps Script deployment is authorized and returns a successful health response.
- The admin login works with Script Properties.
- Daily trigger setup is visible in Apps Script.
- Fully Paid and Cancelled records receive no stage reminder.
- A test registration, proof upload, individual update, bulk update, resend email, and reminder action complete successfully.
- Sheet and Drive permissions are restricted to the executing account and authorized administrators.

## Local Development

Static HTML can be opened directly for layout review. Live registration and admin operations require the deployed Apps Script Web App URL.
