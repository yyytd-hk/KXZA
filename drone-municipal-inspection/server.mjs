import { createReadStream, existsSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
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

const projectRoot = fileURLToPath(new URL("./frontend/", import.meta.url));
const dataDirectory = process.env.KXZA_DATA_DIR
  ? resolve(process.env.KXZA_DATA_DIR)
  : fileURLToPath(new URL("./data/", import.meta.url));
const usersFile = join(dataDirectory, "users.json");
const host = process.env.KXZA_HOST || "127.0.0.1";
const port = Number(process.env.KXZA_PORT || 4173);
const scrypt = promisify(scryptCallback);

const sessions = new Map();
const captchas = new Map();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const CAPTCHA_TTL_MS = 2 * 60 * 1000;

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
const SELF_REGISTER_ROLES = new Set(["operations", "field"]);
const ALLOWED_DEPARTMENTS = new Set([
  "城市运行管理中心",
  "市政巡检运营组",
  "现场执行组",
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
    roleLabel: {
      leader: "管理领导",
      operations: "业务运营",
      field: "现场执行",
    }[user.role],
    createdAt: user.createdAt,
  };
}

async function persistUsers(users) {
  await writeFile(usersFile, `${JSON.stringify(users, null, 2)}\n`, "utf8");
}

async function loadUsers() {
  await mkdir(dataDirectory, { recursive: true });
  if (existsSync(usersFile)) {
    return JSON.parse(await readFile(usersFile, "utf8"));
  }

  const seedDefinitions = [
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

  const now = new Date().toISOString();
  const users = [];
  for (const definition of seedDefinitions) {
    const password = await hashPassword(definition.password);
    users.push({
      id: randomUUID(),
      username: definition.username,
      name: definition.name,
      department: definition.department,
      role: definition.role,
      passwordHash: password.hash,
      salt: password.salt,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  }

  await persistUsers(users);
  return users;
}

let users = await loadUsers();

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
    message: statusCode >= 500 ? "服务暂时不可用" : error.message,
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
  const sessionId = randomBytes(32).toString("hex");
  sessions.set(sessionId, {
    userId: user.id,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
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
  const session = sessions.get(sessionId);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  const user = users.find((item) => item.id === session.userId && item.status === "active");
  return user ? { user, sessionId } : null;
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

function findUserByUsername(username) {
  return users.find((item) => item.username.toLowerCase() === String(username).toLowerCase());
}

async function handleApi(request, response) {
  const url = new URL(request.url, `http://${host}:${port}`);
  const method = request.method || "GET";

  if (method === "GET" && url.pathname === "/api/health") {
    success(response, {
      status: "ok",
      mode: "local-auth",
      time: new Date().toISOString(),
      users: users.filter((item) => item.status === "active").length,
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/auth/captcha") {
    success(response, issueCaptcha());
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/login") {
    const body = await readJsonBody(request);
    verifyCaptcha(body.captchaId, body.captchaCode);
    if (!body.username || !body.password) {
      throw new HttpError(400, "请输入账号和密码", "LOGIN_FIELDS_REQUIRED");
    }
    const user = findUserByUsername(body.username);
    if (!user || user.role !== body.role || !(await verifyPassword(body.password, user))) {
      throw new HttpError(401, "账号、密码或身份不匹配", "INVALID_CREDENTIALS");
    }
    const sessionId = createSession(user);
    success(response, { user: publicUser(user) }, 200, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/register") {
    const body = await readJsonBody(request);
    verifyCaptcha(body.captchaId, body.captchaCode);
    if (!SELF_REGISTER_ROLES.has(body.role)) {
      throw new HttpError(
        403,
        "管理领导账号不能自主注册，请联系系统管理员",
        "ROLE_REGISTRATION_FORBIDDEN",
      );
    }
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
    const name = String(body.name || "").trim();
    const department = String(body.department || "").trim();
    if (name.length < 2 || name.length > 30) {
      throw new HttpError(400, "姓名长度应为 2-30 个字符", "INVALID_NAME");
    }
    if (!ALLOWED_DEPARTMENTS.has(department)) {
      throw new HttpError(400, "请选择有效的所属部门", "INVALID_DEPARTMENT");
    }

    const password = await hashPassword(body.password);
    const now = new Date().toISOString();
    const user = {
      id: randomUUID(),
      username: body.username,
      name,
      department,
      role: body.role,
      passwordHash: password.hash,
      salt: password.salt,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };
    users.push(user);
    await persistUsers(users);
    const sessionId = createSession(user);
    success(response, { user: publicUser(user) }, 201, {
      "Set-Cookie": sessionCookie(sessionId),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/auth/logout") {
    const sessionId = parseCookies(request).kxza_session;
    if (sessionId) sessions.delete(sessionId);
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
    const department = String(body.department || "").trim();
    if (name.length < 2 || name.length > 30) {
      throw new HttpError(400, "姓名长度应为 2-30 个字符", "INVALID_NAME");
    }
    if (!ALLOWED_DEPARTMENTS.has(department)) {
      throw new HttpError(400, "请选择有效的所属部门", "INVALID_DEPARTMENT");
    }
    user.name = name;
    user.department = department;
    user.updatedAt = new Date().toISOString();
    await persistUsers(users);
    success(response, publicUser(user));
    return;
  }

  if (method === "PUT" && url.pathname === "/api/account/password") {
    const { user } = requireCurrentUser(request);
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
    await persistUsers(users);
    success(response, { success: true });
    return;
  }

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
  console.log("空巡城安前端与本地认证服务已启动");
  console.log(`访问地址：http://${host}:${port}`);
  console.log("认证模式：D 盘本地用户库 + HttpOnly Cookie Session");
  console.log("业务数据模式：前端 Mock");
  console.log("按 Ctrl+C 停止服务");
  console.log("");
});
