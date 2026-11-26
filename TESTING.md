# Testing

Run:

```powershell
npm test
```

The test command creates a temporary fictional demo database, starts the app from a different working directory on a random local port, and validates without modifying `data/edham.db`:

- All eight role logins, protected APIs, scoped access, role changes, and last-Super-Administrator protection.
- Dashboard analytics date validation and sensitive-field visibility.
- Cash checkout amount validation, atomic stock deduction, change calculation, and receipt/PDF generation.
- M-Pesa pending behavior without verified provider callback integration.
- CSV, Excel, and PDF report exports.
- Product image content validation.
- Product and opening-stock persistence after logout and a safe seed invocation.
- Public landing-page and animated SVG availability.


The automated suite does not replace manual review of production backups, browser behavior on target devices, real provider callbacks, or regulatory requirements.
