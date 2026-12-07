import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("./frontend/", import.meta.url));
const host = process.env.KXZA_HOST || "127.0.0.1";
const port = Number(process.env.KXZA_PORT || 4173);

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

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "http://127.0.0.1:4173",
    "Access-Control-Allow-Credentials": "true",
  });
  response.end(JSON.stringify(payload));
}

function handleApi(request, response) {
  if (request.url === "/api/health") {
    sendJson(response, 200, {
      status: "ok",
      mode: "frontend-mock",
      time: new Date().toISOString(),
      message: "业务 API 尚未连接，前端当前使用本地 Mock 数据。",
    });
    return;
  }

  sendJson(response, 501, {
    code: "API_NOT_IMPLEMENTED",
    message: "前端接口契约已预留，请按 docs/api-contract.md 实现后端服务。",
    path: request.url,
  });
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

const server = createServer((request, response) => {
  if (request.url?.startsWith("/api/")) {
    handleApi(request, response);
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
  });
  createReadStream(filePath).pipe(response);
});

server.listen(port, host, () => {
  console.log("");
  console.log("空巡城安前端已启动");
  console.log(`访问地址：http://${host}:${port}`);
  console.log("当前数据模式：本地 Mock");
  console.log("按 Ctrl+C 停止服务");
  console.log("");
});
