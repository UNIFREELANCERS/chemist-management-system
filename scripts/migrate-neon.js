const fs = require("node:fs");
const path = require("node:path");
const { neon } = require("@neondatabase/serverless");

const migrationName = "001_initial_postgres";
const migrationPath = path.join(__dirname, "..", "migrations", `${migrationName}.sql`);

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");

  const hostname = new URL(connectionString).hostname;
  if (!hostname.endsWith(".neon.tech")) {
    throw new Error("Refusing to run the Neon migration against a non-Neon database");
  }

  const sql = neon(connectionString);
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;

  const [applied] = await sql`
    SELECT migration_name
    FROM schema_migrations
    WHERE migration_name = ${migrationName}
  `;
  if (applied) {
    console.log(`Migration ${migrationName} is already applied.`);
    return;
  }

  const migration = fs.readFileSync(migrationPath, "utf8");
  const statements = migration.split(";").map(statement => statement.trim()).filter(Boolean);
  for (const statement of statements) await sql.query(statement, []);

  await sql`
    INSERT INTO schema_migrations (migration_name)
    VALUES (${migrationName})
  `;
  console.log(`Applied ${migrationName} (${statements.length} statements).`);
}

main().catch(error => {
  console.error(`Neon migration failed: ${error.message}`);
  process.exitCode = 1;
});
