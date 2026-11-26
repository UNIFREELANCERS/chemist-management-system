const { AsyncLocalStorage } = require("node:async_hooks");
const path = require("node:path");
const Database = require("better-sqlite3");
const { Pool } = require("@neondatabase/serverless");

const transactionContext = new AsyncLocalStorage();
const ID_TABLES = new Set([
  "branches", "users", "permissions", "audit_logs", "categories", "suppliers",
  "products", "product_batches", "stock_movements", "purchase_orders",
  "purchase_order_items", "customers", "sales", "sale_items", "payments",
  "refunds", "patients", "prescriptions", "prescription_items",
  "laboratory_tests", "laboratory_orders", "laboratory_order_items",
  "laboratory_samples", "laboratory_results", "laboratory_result_reviews",
  "expenses", "notifications", "contact_inquiries"
]);

function toPostgres(sql) {
  const ignoreConflict = /\bINSERT\s+OR\s+IGNORE\b/i.test(sql);
  let translated = sql
    .replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, "INSERT INTO")
    .replace(/\bcreated_at\s*>=\s*date\('now','start of month'\)/gi, "created_at::date >= date_trunc('month', CURRENT_DATE)::date")
    .replace(/date\('now','\+30 day'\)/gi, "((CURRENT_DATE + INTERVAL '30 days')::date)::text")
    .replace(/date\('now','start of month'\)/gi, "date_trunc('month', CURRENT_DATE)::date")
    .replace(/date\('now'\)/gi, "CURRENT_DATE::text")
    .replace(/\bdate\(([a-zA-Z_][\w.]*)\)/gi, "$1::date")
    .replace(/\bpermissions\s*\(\s*key\s*,/gi, 'permissions ("key",')
    .replace(/\bpermissions\s+WHERE\s+key\s*=/gi, 'permissions WHERE "key" =')
    .replace(/\bSELECT\s+key\s+FROM\s+permissions\b/gi, 'SELECT "key" FROM permissions')
    .replace(/\bORDER BY\s+module\s*,\s*key\b/gi, 'ORDER BY module, "key"');

  let placeholder = 0;
  let quoted = null;
  let escaped = false;
  translated = translated.replace(/[\s\S]/g, character => {
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quoted) quoted = null;
      return character;
    }
    if (character === "'" || character === '"') {
      quoted = character;
      return character;
    }
    return character === "?" ? `$${++placeholder}` : character;
  });

  if (ignoreConflict && !/\bON\s+CONFLICT\b/i.test(translated)) {
    translated += " ON CONFLICT DO NOTHING";
  }
  if (/^\s*INSERT\b/i.test(translated) && !/\bRETURNING\b/i.test(translated)) {
    const match = translated.match(/^\s*INSERT\s+INTO\s+([a-zA-Z_][\w]*)/i);
    if (match && ID_TABLES.has(match[1].toLowerCase())) translated += " RETURNING id";
  }
  return translated;
}

function normalizeRows(result) {
  const numericFields = new Set(
    result.fields.filter(field => field.dataTypeID === 20 || field.dataTypeID === 1700).map(field => field.name)
  );
  return result.rows.map(row => {
    for (const field of numericFields) {
      if (row[field] !== null && row[field] !== undefined) row[field] = Number(row[field]);
    }
    return row;
  });
}

class DatabaseAdapter {
  constructor() {
    this.connectionString = process.env.EDHAM_DATABASE_URL || process.env.DATABASE_URL;
    this.isPostgres = Boolean(this.connectionString && !process.env.EDHAM_DB_PATH);
    this.transactionStorage = transactionContext;
    if (this.isPostgres) {
      const hostname = new URL(this.connectionString).hostname;
      if (!hostname.endsWith(".neon.tech")) {
        throw new Error("DATABASE_URL must point to a Neon PostgreSQL database");
      }
      this.pool = new Pool({ connectionString: this.connectionString, max: 5 });
      this.sqlite = null;
    } else {
      if (process.env.NODE_ENV === "production") {
        throw new Error("DATABASE_URL is required in production");
      }
      const databasePath = process.env.EDHAM_DB_PATH
        ? path.resolve(process.env.EDHAM_DB_PATH)
        : path.join(__dirname, "..", "data", "edham.db");
      require("node:fs").mkdirSync(path.dirname(databasePath), { recursive: true });
      this.sqlite = new Database(databasePath);
      this.sqlite.pragma("foreign_keys = ON");
      this.pool = null;
      this.sqliteLock = Promise.resolve();
    }
  }

  prepare(sql) {
    return {
      all: (...params) => this.query(sql, params, "all"),
      get: (...params) => this.query(sql, params, "get"),
      run: (...params) => this.query(sql, params, "run")
    };
  }

  async query(sql, params = [], mode = "all") {
    if (!this.isPostgres) {
      if (transactionContext.getStore() !== this.sqlite) {
        while (true) {
          const lock = this.sqliteLock;
          await lock;
          if (lock === this.sqliteLock) break;
        }
      }
      const statement = this.sqlite.prepare(sql);
      if (mode === "all") return statement.all(...params);
      if (mode === "get") return statement.get(...params);
      return statement.run(...params);
    }

    const client = transactionContext.getStore() || this.pool;
    const result = await client.query(toPostgres(sql), params);
    const rows = normalizeRows(result);
    if (mode === "all") return rows;
    if (mode === "get") return rows[0];
    return { changes: result.rowCount, lastInsertRowid: rows[0]?.id };
  }

  transaction(callback) {
    return async () => {
      if (!this.isPostgres) {
        const previous = this.sqliteLock;
        let release;
        this.sqliteLock = new Promise(resolve => { release = resolve; });
        await previous;
        try {
          this.sqlite.exec("BEGIN");
          const result = await transactionContext.run(this.sqlite, callback);
          this.sqlite.exec("COMMIT");
          return result;
        } catch (error) {
          this.sqlite.exec("ROLLBACK");
          throw error;
        } finally {
          release();
        }
      }

      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const result = await transactionContext.run(client, callback);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    };
  }

  async close() {
    if (this.isPostgres) await this.pool.end();
    else this.sqlite.close();
  }
}

module.exports = { DatabaseAdapter, toPostgres };
