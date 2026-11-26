const session = require("express-session");

class PostgresSessionStore extends session.Store {
  constructor(database) {
    super();
    this.database = database;
  }

  get(sessionId, callback) {
    this.database.prepare(
      "SELECT sess FROM app_sessions WHERE sid=? AND expire > CURRENT_TIMESTAMP"
    ).get(sessionId).then(row => callback(null, row?.sess)).catch(callback);
  }

  set(sessionId, value, callback = () => {}) {
    const expires = value.cookie?.expires
      ? new Date(value.cookie.expires)
      : new Date(Date.now() + 8 * 60 * 60 * 1000);
    this.database.prepare(
      "INSERT INTO app_sessions(sid,sess,expire) VALUES (?,?,?) " +
      "ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expire=excluded.expire"
    ).run(sessionId, value, expires).then(() => callback()).catch(callback);
  }

  touch(sessionId, value, callback = () => {}) {
    const expires = value.cookie?.expires
      ? new Date(value.cookie.expires)
      : new Date(Date.now() + 8 * 60 * 60 * 1000);
    this.database.prepare(
      "UPDATE app_sessions SET expire=? WHERE sid=?"
    ).run(expires, sessionId).then(() => callback()).catch(callback);
  }

  destroy(sessionId, callback = () => {}) {
    this.database.prepare("DELETE FROM app_sessions WHERE sid=?")
      .run(sessionId).then(() => callback()).catch(callback);
  }
}

module.exports = PostgresSessionStore;
