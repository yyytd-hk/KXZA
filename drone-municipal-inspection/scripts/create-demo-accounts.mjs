import { randomBytes, randomUUID, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { DATABASE_FILE, db } from "../backend/database.mjs";

const scrypt = promisify(scryptCallback);

const demoAccounts = [
  {
    username: "manager01",
    password: "Manager01",
    name: "林主任",
    department: "城市运行管理中心",
    role: "leader",
    fieldPosition: null,
  },
  {
    username: "operator01",
    password: "Operator01",
    name: "周运营",
    department: "市政巡检运营组",
    role: "operations",
    fieldPosition: null,
  },
  {
    username: "field01",
    password: "Field01",
    name: "王飞手",
    department: "现场执行组",
    role: "field",
    fieldPosition: "pilot",
  },
  {
    username: "rectifier01",
    password: "Rectify01",
    name: "赵整改",
    department: "市政设施部门",
    role: "field",
    fieldPosition: "rectifier",
  },
  {
    username: "citizen01",
    password: "Citizen01",
    name: "陈群众",
    department: "群众",
    role: "citizen",
    fieldPosition: null,
  },
];

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derivedKey = await scrypt(password, salt, 64);
  return {
    salt,
    hash: derivedKey.toString("hex"),
  };
}

const insert = db.prepare(`
  INSERT INTO users (
    id, username, name, department, role, field_position, password_hash, salt,
    status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
`);
const update = db.prepare(`
  UPDATE users SET
    name = ?, department = ?, role = ?, field_position = ?, password_hash = ?,
    salt = ?, status = 'active', updated_at = ?
  WHERE username = ?
`);

for (const account of demoAccounts) {
  const now = new Date().toISOString();
  const password = await hashPassword(account.password);
  const existing = db
    .prepare("SELECT id FROM users WHERE username = ? COLLATE NOCASE")
    .get(account.username);
  if (existing) {
    update.run(
      account.name,
      account.department,
      account.role,
      account.fieldPosition,
      password.hash,
      password.salt,
      now,
      account.username,
    );
  } else {
    insert.run(
      randomUUID(),
      account.username,
      account.name,
      account.department,
      account.role,
      account.fieldPosition,
      password.hash,
      password.salt,
      now,
      now,
    );
  }
}

const demoUsernames = demoAccounts.map((account) => account.username);
db.prepare(`
  DELETE FROM sessions WHERE user_id IN (
    SELECT id FROM users WHERE username IN (${demoUsernames.map(() => "?").join(", ")})
  )
`).run(...demoUsernames);

console.log("SQLite 演示账号已初始化：");
for (const account of demoAccounts) {
  console.log(
    `${account.role.padEnd(10)} ${account.username.padEnd(12)} ${account.password}`,
  );
}
console.log(`数据库文件：${DATABASE_FILE}`);
