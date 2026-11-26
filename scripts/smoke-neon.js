const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const crypto = require("node:crypto");
const app = require("../server");

async function main() {
  const server = app.listen(0, "127.0.0.1");
  const database = app.locals.database;
  const email = `neon-smoke-${crypto.randomUUID()}@example.invalid`;
  const password = crypto.randomUUID();
  let userId;
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true, database: "neon" });
    const publicSite = await fetch(`${baseUrl}/api/public/site`);
    assert.equal(publicSite.status, 200);
    const siteData = await publicSite.json();
    assert.ok(siteData.settings);
    assert.ok(Array.isArray(siteData.tests));

    const user = await database.prepare(
      "INSERT INTO users(name,email,password_hash,role,active) VALUES (?,?,?,?,1)"
    ).run("Neon Smoke Test", email, await bcrypt.hash(password, 4), "Super Administrator");
    userId = user.lastInsertRowid;
    const headers = { "content-type": "application/json", "x-forwarded-proto": "https" };
    const authenticated = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, password })
    });
    assert.equal(authenticated.status, 200);
    const cookie = authenticated.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie, "login should issue a session cookie");

    for (const endpoint of ["/api/products", "/api/dashboard", "/api/analytics", "/api/report/sales"]) {
      const response = await fetch(`${baseUrl}${endpoint}`, {
        headers: { cookie, "x-forwarded-proto": "https" }
      });
      assert.equal(response.status, 200, endpoint);
      await response.arrayBuffer();
    }

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { cookie, "x-forwarded-proto": "https" }
    });
    assert.equal(logout.status, 200);
    console.log("Neon-backed health, authentication, sessions, dashboard, analytics, products, and reports passed.");
  } finally {
    if (userId) {
      await database.prepare("DELETE FROM app_sessions WHERE sess->'user'->>'email'=?").run(email);
      await database.prepare("DELETE FROM audit_logs WHERE user_id=?").run(userId);
      await database.prepare("DELETE FROM users WHERE id=?").run(userId);
    }
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await database.close();
  }
}

main().catch(error => {
  console.error(`Neon app smoke test failed: ${error.message}`);
  process.exitCode = 1;
});
