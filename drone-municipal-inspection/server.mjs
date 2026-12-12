import { createReadStream, existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import {
  randomBytes,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { handleCitizenApi } from "./backend/citizen-api.mjs";
import {
  handleBusinessApi,
  writeAudit,
} from "./backend/business-api.mjs";
import {
  DATA_DIRECTORY,
  DATABASE_FILE,
  EXPORT_DIRECTORY,
  db,
} from "./backend/database.mjs";

const projectRoot = fileURLToPath(new URL("./frontend/", import.meta.url));
const dataDirectory = DATA_DIRECTORY;
const usersFile = join(dataDirectory, "users.json");
const host = process.env.KXZA_HOST || "127.0.0.1";
const port = Number(process.env.KXZA_PORT || 4173);
const scrypt = promisify(scryptCallback);

const captchas = new Map();
const loginFailures = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const LOGIN_FAILURE_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 5;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

class HttpError extends Error {
  constructor(statusCode, message, code = "REQUEST_ERROR") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d]{6,}$/;
const USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{3,23}$/;
const REGISTER_ROLES = new Set(["leader", "operations", "field", "citizen"]);
const staffRegistrationCode = process.env.KXZA_STAFF_REGISTRATION_CODE || "";
const seedDemoAccounts = process.env.KXZA_SEED_DEMO !== "false";
const FIXED_DEPARTMENTS = {
  leader: "城市运行管理中心",
  operations: "市政巡检运营组",
  pilot: "现场执行组",
};
const RESPONSIBILITY_DEPARTMENTS = new Set([
  "城管部门",
  "市政设施部门",
  "排水防涝部门",
  "交通设施部门",
  "市容环卫部门",
  "社区 / 园区管理单位",
]);

function validatePassword(password) {
  return typeof password === "string" && PASSWORD_PATTERN.test(password);
}

function validateUsername(username) {
  return typeof username === "string" && USERNAME_PATTERN.test(username);
}

function resolveAccountAssignment(role, fieldPosition, requestedDepartment = "") {
  if (!REGISTER_ROLES.has(role)) {
    throw new HttpError(400, "请选择有效的注册身份", "INVALID_ROLE");
  }
  if (role === "citizen") return { department: "群众", fieldPosition: null };
  if (role === "leader") {
    return {
      department: FIXED_DEPARTMENTS.leader,
      fieldPosition: null,
    };
  }
  if (role === "operations") {
    return {
      department: FIXED_DEPARTMENTS.operations,
      fieldPosition: null,
    };
  }
  if (fieldPosition === "pilot") {
    return {
      department: FIXED_DEPARTMENTS.pilot,
      fieldPosition: "pilot",
    };
  }
  if (fieldPosition === "rectifier") {
    const department = String(requestedDepartment || "").trim();
    if (!RESPONSIBILITY_DEPARTMENTS.has(department)) {
      throw new HttpError(
        400,
        "部门整改人员只能选择责任部门",
        "INVALID_RECTIFIER_DEPARTMENT",
      );
    }
    return {
      department,
      fieldPosition: "rectifier",
    };
  }
  throw new HttpError(400, "现场执行必须选择飞手或部门整改人员", "INVALID_FIELD_POSITION");
}

function fieldPositionLabel(fieldPosition) {
  return {
    pilot: "飞手",
    rectifier: "部门整改人员",
  }[fieldPosition] || null;
}

async function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const derivedKey = await scrypt(password, salt, 64);
  return {
    salt,
    hash: derivedKey.toString("hex"),
  };
}

async function verifyPassword(password, user) {
  const derivedKey = await scrypt(password, user.salt, 64);
  const expected = Buffer.from(user.passwordHash, "hex");
  return expected.length === derivedKey.length && timingSafeEqual(expected, derivedKey);
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    department: user.department,
    role: user.role,
    fieldPosition: user.fieldPosition || null,
    fieldPositionLabel: fieldPositionLabel(user.fieldPosition),
    roleLabel: {
      leader: "管理领导",
      operations: "业务运营",
      field: "现场执行",
      citizen: "群众",
    }[user.role],
    createdAt: user.createdAt,
  };
}

function mapDatabaseUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    department: row.department,
    role: row.role,
    fieldPosition: row.field_position || null,
    passwordHash: row.password_hash,
    salt: row.salt,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function findUserById(userId) {
  return mapDatabaseUser(db.prepare("SELECT * FROM users WHERE id = ?").get(userId));
}

function activeUserCount() {
  return Number(
    db.prepare("SELECT COUNT(*) AS count FROM users WHERE status = 'active'").get().count,
  );
}

async function migrateOrSeedUsers() {
  const existingCount = Number(db.prepare("SELECT COUNT(*) AS count FROM users").get().count);
  if (existingCount === 0 && existsSync(usersFile)) {
    const legacyUsers = JSON.parse(await readFile(usersFile, "utf8"));
    const insert = db.prepare(`
      INSERT OR IGNORE INTO users (
        id, username, name, department, role, field_position, password_hash,
        salt, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const user of legacyUsers) {
      const fieldPosition =
        user.role === "field"
          ? user.fieldPosition ||
            (RESPONSIBILITY_DEPARTMENTS.has(user.department) ? "rectifier" : "pilot")
          : null;
      insert.run(
        user.id,
        user.username,
        user.name,
        user.department,
        user.role,
        fieldPosition,
        user.passwordHash,
        user.salt,
        user.status || "active",
        user.createdAt || new Date().toISOString(),
        user.updatedAt || new Date().toISOString(),
      );
    }
  }

  const seedDefinitions = [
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

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT INTO users (
      id, username, name, department, role, field_position, password_hash,
      salt, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `);
  const accountsToInsert = seedDemoAccounts
    ? seedDefinitions.filter((definition) => !findUserByUsername(definition.username))
    : [];
  for (const definition of accountsToInsert) {
    const password = await hashPassword(definition.password);
    insert.run(
      randomUUID(),
      definition.username,
      definition.name,
      definition.department,
      definition.role,
      definition.fieldPosition,
      password.hash,
      password.salt,
      now,
      now,
    );
  }
}

await migrateOrSeedUsers();

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  response.end(JSON.stringify(payload));
}

function success(response, data = null, statusCode = 200, extraHeaders = {}) {
  sendJson(response, statusCode, { code: 0, message: "ok", data }, extraHeaders);
}

function failure(response, error) {
  const statusCode = error.statusCode || 500;
  sendJson(response, statusCode, {
    code: error.code || "INTERNAL_ERROR",
    message: statusCode === 500 ? "服务暂时不可用" : error.message,
  });
}

async function readJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > 1024 * 1024) {
      throw new HttpError(413, "请求体过大", "PAYLOAD_TOO_LARGE");
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "请求格式错误", "INVALID_JSON");
  }
}

function parseCookies(request) {
  const cookieHeader = request.headers.cookie || "";
  return Object.fromEntries(
    cookieHeader
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const index = item.indexOf("=");
        return index >= 0
          ? [decodeURIComponent(item.slice(0, index)), decodeURIComponent(item.slice(index + 1))]
          : [item, ""];
      }),
  );
}

function createSession(user) {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  const sessionId = randomBytes(32).toString("hex");
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO sessions (id, user_id, expires_at, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(sessionId, user.id, Date.now() + SESSION_TTL_MS, now, now);
  return sessionId;
}

function sessionCookie(sessionId) {
  return `kxza_session=${sessionId}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000,
  )}`;
}

function expiredSessionCookie() {
  return "kxza_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0";
}

function getCurrentUser(request) {
  const sessionId = parseCookies(request).kxza_session;
  if (!sessionId) return null;
  const session = db
    .prepare("SELECT id, user_id, expires_at FROM sessions WHERE id = ?")
    .get(sessionId);
  if (!session) return null;
  if (Number(session.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    return null;
  }
  const user = findUserById(session.user_id);
  db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    sessionId,
  );
  return user?.status === "active" ? { user, sessionId } : null;
}

function requireCurrentUser(request) {
  const current = getCurrentUser(request);
  if (!current) {
    throw new HttpError(401, "登录状态已过期，请重新登录", "UNAUTHORIZED");
  }
  return current;
}

function randomCaptchaCode(length = 4) {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  return Array.from(randomBytes(length), (value) => alphabet[value % alphabet.length]).join("");
}

function captchaSvg(code) {
  const colors = ["#0f4f96", "#1769e0", "#1476af", "#256b89"];
  const noise = Array.from({ length: 7 }, (_, index) => {
    const y1 = 7 + ((index * 13) % 37);
    const y2 = 5 + ((index * 17 + 9) % 39);
    return `<path d="M0 ${y1} C35 ${y1 - 7}, 63 ${y1 + 10}, 96 ${y2} S132 ${y1 - 4}, 160 ${y2}" stroke="rgba(54,121,185,.24)" stroke-width="1" fill="none"/>`;
  }).join("");
  const dots = Array.from(
    { length: 28 },
    (_, index) =>
      `<circle cx="${3 + ((index * 19) % 154)}" cy="${3 + ((index * 11) % 42)}" r="${
        index % 3 === 0 ? 1.3 : 0.8
      }" fill="rgba(43,112,173,.25)"/>`,
  ).join("");
  const chars = [...code]
    .map(
      (character, index) =>
        `<text x="${17 + index * 34}" y="${32 + (index % 2 ? -2 : 2)}" transform="rotate(${
          index % 2 ? 7 : -6
        } ${17 + index * 34} 28)" font-family="Arial,Microsoft YaHei,sans-serif" font-size="25" font-weight="800" fill="${
          colors[index % colors.length]
        }">${character}</text>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="150" height="48" viewBox="0 0 150 48">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#e8f7ff"/><stop offset=".55" stop-color="#f9fcff"/><stop offset="1" stop-color="#dff2ff"/></linearGradient></defs>
    <rect width="150" height="48" rx="10" fill="url(#bg)"/>
    ${noise}
    ${dots}
    ${chars}
  </svg>`;
}

function issueCaptcha() {
  const captchaId = randomUUID();
  const code = randomCaptchaCode();
  captchas.set(captchaId, {
    code,
    expiresAt: Date.now() + CAPTCHA_TTL_MS,
  });
  return {
    captchaId,
    imageDataUri: `data:image/svg+xml;base64,${Buffer.from(captchaSvg(code), "utf8").toString(
      "base64",
    )}`,
    expiresIn: Math.floor(CAPTCHA_TTL_MS / 1000),
  };
}

function verifyCaptcha(captchaId, captchaCode) {
  const record = captchas.get(captchaId);
  captchas.delete(captchaId);
  if (!record || record.expiresAt <= Date.now()) {
    throw new HttpError(400, "图形验证码已过期，请刷新后重试", "CAPTCHA_EXPIRED");
  }
  if (String(captchaCode || "").trim().toUpperCase() !== record.code) {
    throw new HttpError(400, "图形验证码错误，请重新输入", "CAPTCHA_INVALID");
  }
}

function loginAttemptKey(request, username) {
  const ip =
    String(request.headers["x-forwarded-for"] || request.socket?.remoteAddress || "")
      .split(",")[0]
      .trim() || "local";
  return `${ip}:${String(username || "").toLowerCase()}`;
}

function assertLoginAllowed(request, username) {
  const key = loginAttemptKey(request, username);
  const record = loginFailures.get(key);
  if (!record) return;
  if (record.resetAt <= Date.now()) {
    loginFailures.delete(key);
    return;
  }
  if (record.count >= LOGIN_FAILURE_LIMIT) {
    throw new HttpError(
      429,
      "登录失败次数过多，请 5 分钟后重试",
      "LOGIN_RATE_LIMITED",
    );
  }
}

function recordLoginFailure(request, username) {
  const key = loginAttemptKey(request, username);
  const existing = loginFailures.get(key);
  if (!existing || existing.resetAt <= Date.now()) {
    loginFailures.set(key, {
      count: 1,
      resetAt: Date.now() + LOGIN_FAILURE_WINDOW_MS,
    });
    return;
  }
  existing.count += 1;
}

function clearLoginFailures(request, username) {
  loginFailures.delete(loginAttemptKey(request, username));
}

function findUserByUsername(username) {
  return mapDatabaseUser(
    db
      .prepare("SELECT * FROM users WHERE username = ? COLLATE NOCASE")
      .get(String(username || "")),
  );
}

async function handleApi(request, response) {
  const url = new URL(request.url, `http://${host}:${port}`);
  const method = request.method || "GET";

  if (method === "GET" && url.pathname === "/api/health") {
    success(response, {
      status: "ok",
      mode: "sqlite-database",
      time: new Date().toISOString(),
      users: activeUserCount(),
      demoAccounts: seedDemoAccounts,
      databaseFile: DATABASE_FILE,
      exportDirectory: EXPORT_DIRECTORY,
      aircraftIntegration: "pending",
      mapIntegration: "pending",
      aiIntegration: "training",
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/captcha") {
    success(response, issueCaptcha());
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/login") {
    const body = await readJsonBody(request);
    assertLoginAllowed(request, body.username);
    verifyCaptcha(body.captchaId, body.captchaCode);
    if (!body.username || !body.password) {
      throw new HttpError(400, "请输入账号和密码", "LOGIN_FIELDS_REQUIRED");
    }
    const user = findUserByUsername(body.username);
    if (!user || user.role !== body.role || !(await verifyPassword(body.password, user))) {
      recordLoginFailure(request, body.username);
      throw new HttpError(401, "账号、密码或身份不匹配", "INVALID_CREDENTIALS");
    }
    clearLoginFailures(request, body.username);
    const sessionId = createSession(user);
    writeAudit(request, { user }, "auth.login", "session", sessionId);
    success(response, { user: publicUser(user) }, 200, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/register") {
    const body = await readJsonBody(request);
    verifyCaptcha(body.captchaId, body.captchaCode);
    if (!validateUsername(body.username)) {
      throw new HttpError(
        400,
        "账号必须以英文字母开头，仅允许英文字母、数字和下划线，长度为 4-24 位",
        "INVALID_USERNAME",
      );
    }
    if (!validatePassword(body.password)) {
      throw new HttpError(
        400,
        "密码不少于 6 位，必须同时包含英文字母和数字，且只允许英文字母和数字",
        "INVALID_PASSWORD",
      );
    }
    if (findUserByUsername(body.username)) {
      throw new HttpError(409, "该账号已存在", "USERNAME_EXISTS");
    }
    const name =
      body.role === "citizen"
        ? String(body.name || `群众 ${body.username}`).trim()
        : String(body.name || "").trim();
    if (
      (body.role !== "citizen" && name.length < 2) ||
      name.length > 30
    ) {
      throw new HttpError(400, "姓名长度应为 2-30 个字符", "INVALID_NAME");
    }
    const assignment = resolveAccountAssignment(
      body.role,
      body.fieldPosition,
      body.department,
    );
    if (body.role !== "citizen") {
      const submittedCode = Buffer.from(String(body.registrationCode || ""));
      const configuredCode = Buffer.from(staffRegistrationCode);
      if (!configuredCode.length || submittedCode.length !== configuredCode.length ||
          !timingSafeEqual(submittedCode, configuredCode)) {
        throw new HttpError(403, "工作人员注册需要部署方提供的注册码", "STAFF_REGISTRATION_RESTRICTED");
      }
    }

    const password = await hashPassword(body.password);
    const now = new Date().toISOString();
    const user = {
      id: randomUUID(),
      username: body.username,
      name,
      department: assignment.department,
      role: body.role,
      fieldPosition: assignment.fieldPosition,
      passwordHash: password.hash,
      salt: password.salt,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    db.prepare(`
      INSERT INTO users (
        id, username, name, department, role, field_position, password_hash,
        salt, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
    `).run(
      user.id,
      user.username,
      user.name,
      user.department,
      user.role,
      user.fieldPosition,
      user.passwordHash,
      user.salt,
      now,
      now,
    );
    const sessionId = createSession(user);
    writeAudit(request, { user }, "auth.register", "user", user.id);
    success(response, { user: publicUser(user) }, 201, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/logout") {
    const sessionId = parseCookies(request).kxza_session;
    const currentUser = getCurrentUser(request);
    if (sessionId) {
      db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
    }
    if (currentUser) {
      writeAudit(request, currentUser, "auth.logout", "session", sessionId);
    }
    success(response, null, 200, { "Set-Cookie": expiredSessionCookie() });
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/me") {
    const { user } = requireCurrentUser(request);
    success(response, publicUser(user));
    return;
  }

  if (method === "GET" && url.pathname === "/api/account/profile") {
    const { user } = requireCurrentUser(request);
    success(response, publicUser(user));
    return;
  }

  if (method === "PATCH" && url.pathname === "/api/account/profile") {
    const { user } = requireCurrentUser(request);
    const body = await readJsonBody(request);
    const name = String(body.name || "").trim();
    if (name.length < 2 || name.length > 30) {
      throw new HttpError(400, "姓名长度应为 2-30 个字符", "INVALID_NAME");
    }
    const assignment = resolveAccountAssignment(
      user.role,
      user.fieldPosition,
      body.department || user.department,
    );
    user.name = name;
    user.department = assignment.department;
    user.fieldPosition = assignment.fieldPosition;
    user.updatedAt = new Date().toISOString();
    db.prepare(`
      UPDATE users SET name = ?, department = ?, field_position = ?, updated_at = ?
      WHERE id = ?
    `).run(name, user.department, user.fieldPosition, user.updatedAt, user.id);
    writeAudit(request, { user }, "account.profile.update", "user", user.id, {
      name,
      department: user.department,
      fieldPosition: user.fieldPosition,
    });
    success(response, publicUser(user));
    return;
  }

  if (method === "PUT" && url.pathname === "/api/account/password") {
    const { user, sessionId } = requireCurrentUser(request);
    const body = await readJsonBody(request);
    if (!(await verifyPassword(body.currentPassword, user))) {
      throw new HttpError(400, "当前密码不正确", "CURRENT_PASSWORD_INVALID");
    }
    if (!validatePassword(body.newPassword)) {
      throw new HttpError(
        400,
        "密码不少于 6 位，必须同时包含英文字母和数字，且只允许英文字母和数字",
        "INVALID_PASSWORD",
      );
    }
    const password = await hashPassword(body.newPassword);
    user.passwordHash = password.hash;
    user.salt = password.salt;
    user.updatedAt = new Date().toISOString();
    db.prepare(`
      UPDATE users SET password_hash = ?, salt = ?, updated_at = ? WHERE id = ?
    `).run(password.hash, password.salt, user.updatedAt, user.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND id <> ?").run(
      user.id,
      sessionId,
    );
    writeAudit(request, { user }, "account.password.update", "user", user.id);
    success(response, { success: true });
    return;
  }

  const currentUser = getCurrentUser(request);
  if (await handleCitizenApi({ request, response, url, method, user: currentUser?.user, success, readJsonBody })) return;
  if (currentUser?.user.role === "citizen" &&
      !/^\/api\/notifications(?:\/[^/]+\/read)?$/.test(url.pathname)) {
    throw new HttpError(403, "群众账号无权访问该业务接口", "ROLE_FORBIDDEN");
  }
  const businessHandled = await handleBusinessApi({
    request,
    response,
    url,
    method,
    currentUser,
    success,
    readJsonBody,
  });
  if (businessHandled) return;

  throw new HttpError(
    501,
    "该业务接口尚未实现，请按 docs/api-contract.md 完成后端服务",
    "API_NOT_IMPLEMENTED",
  );
}

function resolveStaticPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, `http://${host}:${port}`).pathname);
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidate = normalize(join(projectRoot, relativePath));
  const resolvedRoot = resolve(projectRoot);
  const resolvedCandidate = resolve(candidate);

  if (!resolvedCandidate.startsWith(resolvedRoot)) {
    return null;
  }

  if (existsSync(resolvedCandidate) && statSync(resolvedCandidate).isFile()) {
    return resolvedCandidate;
  }

  if (!extname(pathname)) {
    return join(projectRoot, "index.html");
  }

  return null;
}

const server = createServer(async (request, response) => {
  try {
    if (request.url?.startsWith("/api/")) {
      await handleApi(request, response);
      return;
    }

    const filePath = resolveStaticPath(request.url || "/");
    if (!filePath) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("404 Not Found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self' data:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://webapi.amap.com https://*.amap.com",
      "Referrer-Policy": "no-referrer",
    });
    createReadStream(filePath).pipe(response);
  } catch (error) {
    if (request.url?.startsWith("/api/")) {
      failure(response, error);
      return;
    }
    response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("500 Internal Server Error");
  }
});

server.listen(port, host, () => {
  console.log("");
  console.log("空巡城安前端与后端服务已启动");
  console.log(`访问地址：http://${host}:${port}`);
  console.log(`数据库：${DATABASE_FILE}`);
  console.log("认证模式：SQLite 用户库 + HttpOnly Cookie Session");
  console.log("业务数据模式：SQLite 正式接口");
  console.log("待接入：真实地图、飞机遥测与 YOLO 模型");
  console.log("按 Ctrl+C 停止服务");
  console.log("");
});
