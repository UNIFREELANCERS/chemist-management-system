const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseAdapter, toPostgres } = require("../lib/database");

test("isolated demo database URL takes precedence over the default Neon URL", async () => {
  const original = {
    database: process.env.DATABASE_URL,
    demoDatabase: process.env.EDHAM_DATABASE_URL,
    localPath: process.env.EDHAM_DB_PATH,
    nodeEnv: process.env.NODE_ENV
  };
  try {
    process.env.DATABASE_URL = "postgresql://production:secret@main.neon.tech/app";
    process.env.EDHAM_DATABASE_URL = "postgresql://demo:secret@demo.neon.tech/app";
    delete process.env.EDHAM_DB_PATH;
    delete process.env.NODE_ENV;
    const database = new DatabaseAdapter();
    assert.equal(database.connectionString, process.env.EDHAM_DATABASE_URL);
    await database.close();
  } finally {
    if (original.database === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = original.database;
    if (original.demoDatabase === undefined) delete process.env.EDHAM_DATABASE_URL;
    else process.env.EDHAM_DATABASE_URL = original.demoDatabase;
    if (original.localPath === undefined) delete process.env.EDHAM_DB_PATH;
    else process.env.EDHAM_DB_PATH = original.localPath;
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
  }
});

test("translates SQLite parameters without changing quoted question marks", () => {
  const sql = toPostgres("SELECT '?' AS symbol FROM products WHERE name=? AND sku=?");
  assert.equal(sql, "SELECT '?' AS symbol FROM products WHERE name=$1 AND sku=$2");
});

test("translates SQLite date expressions for PostgreSQL text date columns", () => {
  assert.equal(
    toPostgres("SELECT * FROM product_batches WHERE expiry_date >= date('now') AND expiry_date <= date('now','+30 day')"),
    "SELECT * FROM product_batches WHERE expiry_date >= CURRENT_DATE::text AND expiry_date <= ((CURRENT_DATE + INTERVAL '30 days')::date)::text"
  );
  assert.equal(
    toPostgres("SELECT * FROM sales WHERE date(created_at) BETWEEN ? AND ?"),
    "SELECT * FROM sales WHERE created_at::date BETWEEN $1 AND $2"
  );
});

test("adds PostgreSQL conflict and generated-id handling", () => {
  assert.equal(
    toPostgres("INSERT OR IGNORE INTO role_permissions(role,permission_key) VALUES (?,?)"),
    "INSERT INTO role_permissions(role,permission_key) VALUES ($1,$2) ON CONFLICT DO NOTHING"
  );
  assert.equal(
    toPostgres("INSERT INTO products(name) VALUES (?)"),
    "INSERT INTO products(name) VALUES ($1) RETURNING id"
  );
});
