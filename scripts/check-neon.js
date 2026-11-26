const { DatabaseAdapter } = require("../lib/database");
const PostgresSessionStore = require("../lib/postgres-session-store");
const { put: putBlob, get: getBlob, del: deleteBlob } = require("@vercel/blob");
const crypto = require("node:crypto");

function callStore(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (error, value) => error ? reject(error) : resolve(value));
  });
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  if (!new URL(connectionString).hostname.endsWith(".neon.tech")) {
    throw new Error("Refusing to check a non-Neon database");
  }
  if (!process.env.BLOB_READ_WRITE_TOKEN
      && !(process.env.VERCEL_OIDC_TOKEN && process.env.BLOB_STORE_ID)) {
    throw new Error("Private Blob storage credentials are not configured");
  }

  const database = new DatabaseAdapter();
  try {
    if (!database.isPostgres) throw new Error("The runtime did not select the Neon adapter");
    const result = await database.prepare(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = current_schema()
        AND table_name = ANY(?)
    `).all(["users", "products", "sales", "patients", "app_sessions", "schema_migrations"]);
    const found = new Set(result.map(row => row.table_name));
    const required = ["users", "products", "sales", "patients", "app_sessions", "schema_migrations"];
    const missing = required.filter(table => !found.has(table));
    if (missing.length) throw new Error(`Neon schema is incomplete; missing: ${missing.join(", ")}`);
    await database.prepare("SELECT 1 AS ok").get();
    await database.transaction(async()=>{
      await database.prepare("CREATE TEMP TABLE neon_adapter_check (id SERIAL PRIMARY KEY, value TEXT)").run();
      const inserted = await database.prepare("INSERT INTO neon_adapter_check(value) VALUES (?) RETURNING id").run("transaction-ok");
      const row = await database.prepare("SELECT value FROM neon_adapter_check WHERE id=?").get(inserted.lastInsertRowid);
      if (row?.value !== "transaction-ok") throw new Error("Neon transaction round trip failed");
      await database.prepare("DROP TABLE neon_adapter_check").run();
    })();

    const store = new PostgresSessionStore(database);
    const sessionId = `neon-check-${crypto.randomUUID()}`;
    const sessionValue = { cookie: { expires: new Date(Date.now() + 60_000) }, probe: "ok" };
    try {
      await callStore(store, "set", sessionId, sessionValue);
      const restored = await callStore(store, "get", sessionId);
      if (restored?.probe !== "ok") throw new Error("Neon session store round trip failed");
    } finally {
      await callStore(store, "destroy", sessionId);
    }

    const blob = await putBlob(`system-checks/${crypto.randomUUID()}.txt`, "private-storage-check", {
      access: "private",
      contentType: "text/plain"
    });
    try {
      const restored = await getBlob(blob.url, { access: "private" });
      if (!restored?.stream || await new Response(restored.stream).text() !== "private-storage-check") {
        throw new Error("Private Blob storage round trip failed");
      }
    } finally {
      await deleteBlob(blob.url);
    }
    console.log("Neon, query adapter, transactions, sessions, schema, and private Blob storage verified.");
  } finally {
    await database.close();
  }
}

main().catch(error => {
  console.error(`Neon check failed: ${error.message}`);
  process.exitCode = 1;
});
