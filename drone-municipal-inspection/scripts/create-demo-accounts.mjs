import { randomBytes, randomUUID, scrypt as scryptCallback } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const dataDirectory = process.env.KXZA_DATA_DIR
  ? process.env.KXZA_DATA_DIR
  : join(projectRoot, "data");
const usersFile = join(dataDirectory, "users.json");
const scrypt = promisify(scryptCallback);

const demoAccounts = [
  {
    username: "manager01",
    password: "Manager01",
    name: "林主任",
    department: "城市运行管理中心",
    role: "leader",
  },
  {
    username: "operator01",
    password: "Operator01",
    name: "周运营",
    department: "市政巡检运营组",
    role: "operations",
  },
  {
    username: "field01",
    password: "Field01",
    name: "王飞手",
    department: "现场执行组",
    role: "field",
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

await mkdir(dataDirectory, { recursive: true });
let existingUsers = [];
try {
  existingUsers = JSON.parse(await readFile(usersFile, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const demoUsernames = new Set([
  "leader",
  "ops",
  "field",
  ...demoAccounts.map((account) => account.username),
]);
const preservedUsers = existingUsers.filter((user) => !demoUsernames.has(user.username));
const now = new Date().toISOString();

for (const account of demoAccounts) {
  const password = await hashPassword(account.password);
  preservedUsers.push({
    id: randomUUID(),
    username: account.username,
    name: account.name,
    department: account.department,
    role: account.role,
    passwordHash: password.hash,
    salt: password.salt,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
}

await writeFile(usersFile, `${JSON.stringify(preservedUsers, null, 2)}\n`, "utf8");

console.log("Demo accounts created:");
for (const account of demoAccounts) {
  console.log(
    `${account.role.padEnd(10)} ${account.username.padEnd(12)} ${account.password}`,
  );
}
console.log(`User database: ${usersFile}`);
