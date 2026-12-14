const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
function openStore(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') fs.chmodSync(file, 0o600);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
      email TEXT NOT NULL UNIQUE COLLATE NOCASE, passwordHash TEXT NOT NULL CHECK(length(passwordHash)=60 AND substr(passwordHash,1,4) IN ('$2a$','$2b$','$2y$')),
      createdAt TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 120),
      done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)), createdAt TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS goals_by_user ON goals(userId, createdAt DESC);`);
  const userByEmail = db.prepare('SELECT * FROM users WHERE email=?');
  const userById = db.prepare('SELECT * FROM users WHERE id=?');
  const insertUser = db.prepare('INSERT INTO users(id,name,email,passwordHash,createdAt) VALUES(?,?,?,?,?) ON CONFLICT(email) DO NOTHING');
  const deleteUser = db.prepare('DELETE FROM users WHERE id=?');
  const listGoals = db.prepare('SELECT id,text,done,createdAt FROM goals WHERE userId=? ORDER BY createdAt DESC,rowid DESC');
  const insertGoal = db.prepare('INSERT INTO goals(id,userId,text,done,createdAt) VALUES(?,?,?,?,?)');
  const updateGoal = db.prepare('UPDATE goals SET done=? WHERE id=? AND userId=? RETURNING id,text,done,createdAt');
  const deleteGoal = db.prepare('DELETE FROM goals WHERE id=? AND userId=?');
  return {
    userByEmail: email => userByEmail.get(email), userById: id => userById.get(id),
    addUser: u => insertUser.run(u.id,u.name,u.email,u.passwordHash,u.createdAt).changes === 1,
    deleteUser: id => deleteUser.run(id).changes === 1,
    listGoals: id => listGoals.all(id),
    addGoal: g => insertGoal.run(g.id,g.userId,g.text,Number(g.done),g.createdAt),
    updateGoal: (id,owner,done) => updateGoal.get(Number(done),id,owner),
    deleteGoal: (id,owner) => deleteGoal.run(id,owner).changes === 1,
    close: () => db.close(),
  };
}
module.exports = { openStore };
