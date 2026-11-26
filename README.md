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

All passwords are environment-specific demo credentials. They contain no real patient data.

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

SQLite data is stored at `data/edham.db`. Stop the server before copying or restoring it.

- Backup: copy `data/edham.db` to an access-controlled dated location.
- Restore: stop the server, replace `data/edham.db`, and restart.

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
