const bcrypt = require("bcryptjs");
const { Pool } = require("@neondatabase/serverless");
const { permissionKeys, matrix } = require("../lib/permission-data");

async function main() {
  const { DATABASE_URL, INITIAL_ADMIN_NAME, INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD } = process.env;
  if (!DATABASE_URL || !INITIAL_ADMIN_NAME || !INITIAL_ADMIN_EMAIL || !INITIAL_ADMIN_PASSWORD) {
    throw new Error("DATABASE_URL and all INITIAL_ADMIN_* variables are required");
  }
  if (!new URL(DATABASE_URL).hostname.endsWith(".neon.tech")) {
    throw new Error("Refusing to bootstrap an administrator outside Neon");
  }
  if (INITIAL_ADMIN_PASSWORD.length < 16) {
    throw new Error("INITIAL_ADMIN_PASSWORD must be at least 16 characters");
  }
  const email = INITIAL_ADMIN_EMAIL.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("INITIAL_ADMIN_EMAIL must be a valid email address");
  }

  const pool = new Pool({ connectionString: DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(481902, 1)");
    const existing = await client.query("SELECT COUNT(*)::int AS count FROM users");
    if (existing.rows[0].count !== 0) {
      throw new Error("Neon already contains users; refusing to create or replace an administrator");
    }

    await client.query(
      'INSERT INTO permissions("key",module,description) SELECT * FROM unnest($1::text[],$2::text[],$3::text[]) ON CONFLICT("key") DO NOTHING',
      [permissionKeys.map(row => row[0]), permissionKeys.map(row => row[1]), permissionKeys.map(row => row[2])]
    );
    const roleRows = Object.entries(matrix).flatMap(([role, keys]) => keys.map(key => [role, key]));
    await client.query(
      "INSERT INTO role_permissions(role,permission_key) SELECT * FROM unnest($1::text[],$2::text[]) ON CONFLICT DO NOTHING",
      [roleRows.map(row => row[0]), roleRows.map(row => row[1])]
    );

    const branch = await client.query(
      "INSERT INTO branches(name,address) VALUES ($1,$2) RETURNING id",
      ["Edham Chemist and Laboratory - Main Branch", "Nairobi, Kenya"]
    );
    await client.query(
      "INSERT INTO users(name,email,password_hash,role,branch_id) VALUES ($1,$2,$3,$4,$5)",
      [
        INITIAL_ADMIN_NAME.trim(),
        email,
        await bcrypt.hash(INITIAL_ADMIN_PASSWORD, 12),
        "Super Administrator",
        branch.rows[0].id
      ]
    );
    await client.query(
      "INSERT INTO business_settings(key,value) VALUES ($1,$2),($3,$4),($5,$6) ON CONFLICT(key) DO NOTHING",
      ["business_name", "Edham Chemist and Laboratory", "currency", "KES", "timezone", "Africa/Nairobi"]
    );
    await client.query("COMMIT");
    console.log(`Created the initial Super Administrator for ${email}. Remove INITIAL_ADMIN_* variables from Vercel after this succeeds.`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error(`Neon administrator bootstrap failed: ${error.message}`);
  process.exitCode = 1;
});
