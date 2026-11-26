const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { DatabaseAdapter } = require("../lib/database");
const { permissionKeys, matrix } = require("../lib/permission-data");

const tableOrder = [
  "branches", "business_settings", "users", "audit_logs", "categories", "suppliers",
  "products", "product_batches", "stock_movements", "purchase_orders", "purchase_order_items",
  "customers", "sales", "sale_items", "payments", "refunds", "patients", "prescriptions",
  "prescription_items", "laboratory_tests", "laboratory_orders", "laboratory_order_items",
  "laboratory_samples", "laboratory_results", "laboratory_result_reviews", "expenses", "notifications"
];

function quoteIdentifier(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

async function main() {
  const connectionString = process.env.EDHAM_DATABASE_URL || process.env.DATABASE_URL;
  if (process.env.DEMO_MODE !== "true") {
    throw new Error("Refusing to seed unless DEMO_MODE=true is configured for the isolated demo branch");
  }
  if (!connectionString || !new URL(connectionString).hostname.endsWith(".neon.tech")) {
    throw new Error("A Neon EDHAM_DATABASE_URL or DATABASE_URL is required");
  }

  const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "edham-neon-demo-"));
  const fixturePath = path.join(temporaryDirectory, "fixture.db");
  let sqlite;
  let database;
  try {
    const seed = spawnSync(process.execPath, [
      path.join(__dirname, "..", "seed.js"),
      "--reset"
    ], {
      cwd: path.join(__dirname, ".."),
      env: { ...process.env, EDHAM_DB_PATH: fixturePath },
      encoding: "utf8"
    });
    if (seed.status !== 0) {
      throw new Error(`Could not create the fictional demo fixture: ${seed.stderr || seed.stdout}`);
    }

    sqlite = new Database(fixturePath, { readonly: true });
    database = new DatabaseAdapter();
    const existingUsers = (await database.prepare("SELECT COUNT(*) AS count FROM users").get()).count;
    const existingProducts = (await database.prepare("SELECT COUNT(*) AS count FROM products").get()).count;
    if (existingUsers || existingProducts) {
      throw new Error("Demo branch already has users or products; refusing to overwrite its data");
    }

    const populate = database.transaction(async () => {
      await database.prepare(
        'INSERT INTO permissions("key",module,description) SELECT * FROM unnest(?::text[],?::text[],?::text[]) ON CONFLICT("key") DO NOTHING'
      ).run(
        permissionKeys.map(row => row[0]),
        permissionKeys.map(row => row[1]),
        permissionKeys.map(row => row[2])
      );

      const roleRows = Object.entries(matrix).flatMap(([role, keys]) => keys.map(key => [role, key]));
      await database.prepare(
        "INSERT INTO role_permissions(role,permission_key) SELECT * FROM unnest(?::text[],?::text[]) ON CONFLICT DO NOTHING"
      ).run(roleRows.map(row => row[0]), roleRows.map(row => row[1]));

      for (const table of tableOrder) {
        const rows = sqlite.prepare(`SELECT * FROM ${quoteIdentifier(table)}`).all();
        if (!rows.length) continue;
        const columns = Object.keys(rows[0]);
        const insert = database.prepare(
          `INSERT INTO ${quoteIdentifier(table)} (${columns.map(quoteIdentifier).join(",")}) VALUES (${columns.map(() => "?").join(",")})`
        );
        for (const row of rows) await insert.run(...columns.map(column => row[column]));
      }

      for (const table of tableOrder.filter(name => ![
        "business_settings", "role_permissions", "role_permission_assignments"
      ].includes(name))) {
        await database.prepare(
          `SELECT setval(pg_get_serial_sequence(?, 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM ${quoteIdentifier(table)}`
        ).get(table);
      }
    });
    await populate();
    console.log("Seeded the isolated Neon demo branch with fictional data and eight role accounts.");
  } finally {
    if (sqlite) sqlite.close();
    if (database) await database.close();
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(`Neon demo seed failed: ${error.message}`);
  process.exitCode = 1;
});
