const test = require("node:test");
const assert = require("node:assert/strict");
const { toPostgres } = require("../lib/database");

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
