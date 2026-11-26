# Edham Chemist and Laboratory Management System

## Run locally

Requirements: Node.js 20 or later.

```powershell
npm install
npm run seed
npm start
```

Open http://localhost:3000.

## Demo accounts

These credentials are for local development and the isolated public demo deployment only. The Production database does not contain these accounts, and Production does not display their credentials.

| Role | Email | Password |
|---|---|---|
| Super Administrator | superadmin@edham.demo | Super@2026! |
| Pharmacy Administrator | pharmacyadmin@edham.demo | Pharmacy@2026! |
| Pharmacist | pharmacist@edham.demo | Pharmacist@2026! |
| Cashier | cashier@edham.demo | Cashier@2026! |
| Laboratory Technician | labtech@edham.demo | LabTech@2026! |
| Laboratory Administrator | labadmin@edham.demo | LabAdmin@2026! |
| Inventory / Stock Manager | inventory@edham.demo | Inventory@2026! |
| Accountant | accountant@edham.demo | Accountant@2026! |

`npm run seed` initializes demo data only when no database has been initialized; it preserves existing records. To intentionally replace the database with a fresh demo dataset, run `npm run seed:reset`. **This deletes existing database records**, so back up `data/edham.db` first. Normal app startup never runs the seed.

## Permissions

Permissions are stored centrally in `permissions`, defaulted through `role_permissions`, and delegated through `role_permission_assignments`. The API uses server-side permission middleware for every protected operation.

Examples:

- `dashboard.view`
- `users.view`, `users.create`, `users.update`, `users.deactivate`
- `roles.view`, `roles.assign`
- `products.view`, `products.create`, `products.update`
- `inventory.view`, `inventory.receive`, `inventory.adjust`, `inventory.transfer`
- `sales.view`, `sales.create`, `sales.refund`
- `prescriptions.view`, `prescriptions.verify`, `prescriptions.dispense`
- `laboratory.orders.view`, `laboratory.samples.update`, `laboratory.results.enter`
- `laboratory.results.submit`, `laboratory.results.verify`, `laboratory.results.release`
- `suppliers.view`, `purchases.manage`
- `finance.view`, `finance.expenses.manage`
- `reports.pharmacy`, `reports.laboratory`, `reports.financial`
- `settings.manage`, `audit_logs.view`, `backups.manage`

Only Super Administrators may change delegated role permissions. Super Administrator permissions cannot be reduced through the role endpoint, and the system prevents deactivation of the final active Super Administrator.

## Staff management

- Create users through `POST /api/users`.
- Update role, status, branch or password through `PUT /api/users/:id`.
- View accounts through `GET /api/users`.
- View role permissions through `GET /api/roles/permissions`.
- Change a role permission set through `PUT /api/roles/:role/permissions`.

## Database and backup

Local development uses SQLite at `data/edham.db`. On Vercel, the application uses Neon PostgreSQL and stores sessions in Neon. Stop the local server before copying or restoring the SQLite database.

- Backup: copy `data/edham.db` to an access-controlled dated location.
- Restore: stop the server, replace `data/edham.db`, and restart.
- Production database recovery uses Neon's point-in-time restore; the local SQLite backup endpoints are not available against Neon.

## Vercel and Neon setup

The Vercel project is linked to the GitHub repository, with Neon and a private Vercel Blob store provisioned. Vercel deployments use Neon for application records and sessions, and private Blob storage for product and staff images. Local development continues to use SQLite.

Run the idempotent schema migration and verify the production connection from the linked project:

```powershell
npx vercel env run --environment production -- node scripts/migrate-neon.js
npx vercel env run --environment production -- node scripts/check-neon.js
```

The migration creates tables and indexes only; it does not copy local SQLite records. Do not upload the local database, which may contain patient information. Production Neon does not include demo accounts or demo records.

The public role-based demo uses a separate Neon branch named `edham-public-demo`, with fictional sample data generated from `seed.js`. The app uses `EDHAM_DATABASE_URL` in preference to `DATABASE_URL` when present. To make the live Production URL a demo, set `EDHAM_DATABASE_URL` to this isolated branch's connection string and `DEMO_MODE=true` in Vercel Production, then seed the branch:

```powershell
npx vercel env run --environment production -- node scripts/seed-neon-demo.js
```

The script refuses to run unless `DEMO_MODE=true` and the target database has no users or products. It generates a temporary database from the fictional seed; it never copies `data/edham.db`. The production URL will then serve only the isolated demo branch. Do not enter real business or patient data on that demo deployment.

Before deploying, configure a strong `SESSION_SECRET` in the Vercel project's Production environment. Then create the first administrator without putting credentials in source control:

1. Temporarily add `INITIAL_ADMIN_NAME`, `INITIAL_ADMIN_EMAIL`, and `INITIAL_ADMIN_PASSWORD` to the Vercel Production environment. Use a unique password of at least 16 characters.
2. Run `npx vercel env run --environment production -- node scripts/bootstrap-neon-admin.js`.
3. Remove all three `INITIAL_ADMIN_*` variables after the script succeeds.

The bootstrap script refuses to run if Neon already has users. It creates only the initial administrator, permission records, and a main branch; it does not transfer or seed patient, sales, inventory, or other local data. Keep the Super Administrator password private and do not add it to the login page.

## Tests

```powershell
npm test
```

The test command uses a temporary database and leaves `data/edham.db` untouched.

## External integrations

M-Pesa Daraja, SMS and email require real provider credentials. No live payment is simulated or claimed.

## Phase 3 features

- The public home page is separate from the staff sign-in and displays configured business details and active laboratory tests.
- Dashboard charts query the database and support date ranges.
- Reports can be previewed and exported as CSV, Excel (`.xlsx`), or PDF. Export endpoints check the user's report permission and audit the export.
- Inventory supports batch receiving, stock movement history, CSV product import, and private JPG/PNG/WebP product images (2 MB maximum).
- New products can optionally be created with opening stock, a batch number, and expiry date so they become available to POS immediately. Products created without stock remain in inventory but cannot be sold until stock is received.
- Staff profile photographs use the same private image handling.
- Cash POS checkout requires sufficient cash received and records change. M-Pesa, card, bank transfer, and account transactions remain pending until an authorised reconciliation; M-Pesa cannot be marked successful until verified Daraja callback handling is configured.
- Completed sales have print and PDF receipts.
- Public contact messages are validated and rate-limited.

The original healthcare motion graphic is `public/assets/videos/edham-healthcare-poster.svg` (2,694 bytes). FFmpeg was unavailable, so this is an animated SVG/CSS fallback, not an MP4 video.

See [IMPLEMENTATION_REPORT.md](./IMPLEMENTATION_REPORT.md) for verified scope and current limitations.
