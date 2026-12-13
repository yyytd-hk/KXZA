import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const runId = `backend-${Date.now()}`;
const dataDirectory = resolve(projectDirectory, ".cache", runId);
const port = 4300 + Math.floor(Math.random() * 300);
const baseUrl = `http://127.0.0.1:${port}`;

await mkdir(dataDirectory, { recursive: true });

function startServer() {
  return spawn(process.execPath, ["server.mjs"], {
    cwd: projectDirectory,
    env: {
      ...process.env,
      KXZA_PORT: String(port),
      KXZA_DATA_DIR: dataDirectory,
      KXZA_SEED_DEMO: "true",
      KXZA_STAFF_REGISTRATION_CODE: "BackendSmokeStaff01",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
}

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error("Backend smoke server did not become ready.");
}

async function stopServer(child) {
  if (!child || child.exitCode != null) return;
  child.kill();
  await Promise.race([
    once(child, "exit"),
    new Promise((resolveDelay) => setTimeout(resolveDelay, 3000)),
  ]);
}

let cookie = "";

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set("Cookie", cookie);
  const isForm = options.body instanceof FormData;
  if (options.body && !isForm && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.code !== 0) {
    const error = new Error(payload.message || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  return payload.data;
}

async function downloadRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set("Cookie", cookie);
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const error = new Error(payload.message || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  const disposition = response.headers.get("Content-Disposition") || "";
  const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers.get("Content-Type") || "",
    fileName: encodedName ? decodeURIComponent(encodedName) : "",
  };
}

function decodeCaptcha(imageDataUri) {
  const encoded = String(imageDataUri).split(",", 2)[1];
  const svg = Buffer.from(encoded, "base64").toString("utf8");
  return [...svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)]
    .map((match) => match[1])
    .join("");
}

async function login(role, username, password) {
  cookie = "";
  const captcha = await request("/api/auth/captcha", { cache: "no-store" });
  const captchaCode = decodeCaptcha(captcha.imageDataUri);
  assert.equal(captchaCode.length, 4, "Captcha should contain four characters.");
  const result = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      role,
      captchaId: captcha.captchaId,
      captchaCode,
    }),
  });
  assert.equal(result.user.role, role);
  return result.user;
}

async function registerAccount({
  role,
  username,
  password,
  name,
  department,
  fieldPosition = null,
  registrationCode = role === "citizen" ? undefined : "BackendSmokeStaff01",
}) {
  cookie = "";
  const captcha = await request("/api/auth/captcha", { cache: "no-store" });
  const captchaCode = decodeCaptcha(captcha.imageDataUri);
  return request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({
      username,
      password,
      name,
      department,
      role,
      fieldPosition,
      registrationCode,
      captchaId: captcha.captchaId,
      captchaCode,
    }),
  });
}

async function logout() {
  await request("/api/auth/logout", { method: "POST" });
  cookie = "";
}

async function checkCitizenFlow() {
  const post = (path, body, method = "POST") => request(path, { method, body: JSON.stringify(body) });
  const base = "/api/citizen";
  const png = new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSmcAAAAASUVORK5CYII=", "base64")], { type: "image/png" });
  const submit = (key, photo = png) => {
    const form = new FormData();
    form.append("requestKey", key);
    form.append("category", "公共设施");
    form.append("description", "行人道旁设施损坏");
    form.append("location", "测试路口");
    form.append("photos", photo, "fixture.png");
    return request(base + "/reports", { method: "POST", body: form });
  };
  const rejectStatus = (promise, status, pattern) =>
    assert.rejects(promise, (error) => error.status === status && (!pattern || pattern.test(error.message)));

  await rejectStatus(registerAccount({
    role: "operations", username: "uninvitedops", password: "Citizen01",
    name: "未获授权的注册", registrationCode: "",
  }), 403, /注册码/);
  const registeredCitizen = await registerAccount({
    role: "citizen",
    username: "citizenqa01",
    password: "Citizen01",
  });
  assert.equal(registeredCitizen.user.name, "群众 citizenqa01");
  assert.equal(registeredCitizen.user.department, "群众");
  await login("citizen", "citizenqa01", "Citizen01");
  const firstCookie = cookie;
  await rejectStatus(request("/api/operations/dashboard"), 403);
  await rejectStatus(submit("invalid-photo-key", new Blob(["fake"], { type: "image/png" })), 400);
  const initial = await submit("first-report-key-1");
  const second = await submit("second-report-key-2");
  assert.match(initial.id, /^CR-\d{8}-\d{3,}$/);
  assert.match(second.id, /^CR-\d{8}-\d{3,}$/);
  assert.equal((await submit("first-report-key-1")).id, initial.id);
  const firstPath = base + "/reports/" + initial.id;
  const secondPath = base + "/reports/" + second.id;
  const photoUrl = (await request(firstPath)).photos[0].url;
  assert.equal((await fetch(baseUrl + photoUrl, { headers: { Cookie: cookie } })).status, 200);
  await rejectStatus(post(firstPath + "/review", { action: "accept" }), 403);

  await registerAccount({ role: "citizen", username: "citizenqa02", password: "Citizen02", name: "其他群众" });
  const secondCookie = cookie;
  await rejectStatus(request(firstPath), 404);
  await rejectStatus(request(photoUrl), 404);
  assert.equal((await request(base + "/reports")).reports.length, 0);

  await login("operations", "operator01", "Operator01");
  const operatorCookie = cookie;
  assert.equal((await request(base + "/queue")).pending, 2);
  assert.equal((await request(base + "/reports?status=")).reports.length, 2);
  assert.equal((await request(base + "/reports?status=pending")).reports.length, 2);
  assert.equal((await fetch(baseUrl + photoUrl, { headers: { Cookie: cookie } })).status, 200);
  await post(base + "/settings", { reportReward: 12 }, "PATCH");
  const reward = await post(base + "/rewards", { name: "测试周边", pickup: "测试服务台", cost: 8, stock: 1, active: true });
  const redeem = (requestKey) => post(base + "/redemptions", { rewardId: reward.id, requestKey });
  await post(firstPath + "/review", { action: "note", internalNote: "仅运营可见的测试备注" });
  await post(firstPath + "/review", { action: "supplement", message: "请补充具体位置" });
  cookie = firstCookie;
  assert.ok((await request("/api/notifications?status=unread")).some((item) => item.resourceId === initial.id));
  const supplement = new FormData();
  supplement.append("requestKey", "supplement-key-001");
  supplement.append("message", "测试路口东侧");
  assert.equal((await request(firstPath + "/supplement", { method: "POST", body: supplement })).status, "pending");
  assert.equal((await request(firstPath + "/supplement", { method: "POST", body: supplement })).status, "pending");
  await rejectStatus(redeem("insufficient-points-key"), 409, /积分余额不足/);

  cookie = operatorCookie;
  await rejectStatus(post(firstPath + "/review", { action: "accept" }), 400, /责任部门/);
  await post(firstPath + "/review", { action: "accept", department: "市政设施部门" });
  const acceptedFirst = await request(firstPath);
  assert.equal(acceptedFirst.assignedDepartment, "市政设施部门");
  assert.equal(
    acceptedFirst.history.at(-1).message,
    "感谢反馈，感谢您对市政巡检运营组的工作支持。",
  );
  await rejectStatus(post(firstPath + "/review", { action: "complete", message: "不应允许直接办结" }), 400);
  await post(secondPath + "/review", { action: "accept", department: "排水防涝部门" });
  assert.equal((await request(secondPath)).assignedDepartment, "排水防涝部门");
  const linked = await post(secondPath + "/review", {
    action: "createWorkOrder", department: "市政设施部门", priority: "S1", title: "群众上报测试整改",
  });
  assert.match(linked.workOrderId, /^WO-\d{8}-\d{3,}$/);
  const workPath = "/api/work-orders/" + linked.workOrderId;
  const linkedDetail = await request(workPath);
  assert.equal(linkedDetail.sourceReport?.id, second.id);
  assert.ok(linkedDetail.sourceReport.photos.length > 0);
  const sourcePhoto = await fetch(`${baseUrl}${linkedDetail.sourceReport.photos[0].url}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(sourcePhoto.status, 200);
  assert.ok((await sourcePhoto.arrayBuffer()).byteLength > 0);
  await rejectStatus(post(workPath + "/close", {}), 409);
  await rejectStatus(post(workPath + "/verify-evidence", { decision: "PASS" }), 409);
  await login("field", "rectifier01", "Rectify01");
  await post(workPath + "/accept", {});
  const evidence = new FormData();
  evidence.append("file", png, "after.png");
  evidence.append("workOrderId", linked.workOrderId);
  evidence.append("longitude", "121.4737");
  evidence.append("latitude", "31.23042");
  evidence.append("captureSource", "APP_CAMERA");
  const file = await request("/api/files/evidence", { method: "POST", body: evidence });
  await post(workPath + "/rectification", { note: "整改完成", evidenceFileIds: [file.fileId], captureSource: "APP_CAMERA" });
  cookie = operatorCookie;
  await post(workPath + "/verify-evidence", { decision: "PASS", comment: "整改完成，感谢您的反馈" });

  cookie = firstCookie;
  const finished = await request(firstPath);
  assert.equal(finished.status, "processing");
  assert.equal(finished.internalNote, undefined);
  const synced = await request(secondPath);
  assert.equal(synced.status, "completed");
  assert.equal(synced.history.at(-1).message, "整改完成，感谢您的反馈");
  const completionNotifications = (await request("/api/notifications"))
    .filter((item) => item.resourceId === second.id && item.title === "群众上报已办结");
  assert.equal(completionNotifications.length, 1);
  cookie = operatorCookie;
  await rejectStatus(post(workPath + "/verify-evidence", { decision: "PASS", comment: "重复验收" }), 409);
  cookie = firstCookie;
  assert.equal(
    (await request("/api/notifications"))
      .filter((item) => item.resourceId === second.id && item.title === "群众上报已办结")
      .length,
    1,
  );
  const wallet = await request(base + "/wallet");
  assert.equal(wallet.balance, 12);
  assert.equal(wallet.entries.filter((entry) => entry.kind === "report").length, 1);
  const [order, retry] = await Promise.all([redeem("same-redemption-key-1"), redeem("same-redemption-key-1")]);
  assert.equal(order.id, retry.id);
  assert.equal((await request(base + "/wallet")).balance, 4);
  await rejectStatus(redeem("out-of-stock-key-01"), 409, /库存不足/);
  await rejectStatus(post(base + "/redemptions/" + order.id, { action: "cancel" }, "PATCH"), 403);
  cookie = secondCookie;
  assert.equal((await request(base + "/redemptions")).length, 0);

  cookie = operatorCookie;
  await post(base + "/redemptions/" + order.id, { action: "cancel" }, "PATCH");
  await rejectStatus(post(base + "/redemptions/" + order.id, { action: "cancel" }, "PATCH"), 409);
  cookie = firstCookie;
  assert.equal((await request(base + "/wallet")).balance, 12);
  const next = await redeem("successful-redemption-02");
  cookie = operatorCookie;
  await post(base + "/redemptions/" + next.id, { action: "collect" }, "PATCH");
  cookie = firstCookie;
  assert.equal((await request(base + "/redemptions")).find((item) => item.id === next.id).status, "collected");
  return "上报、补充、运营办结、关联工单验收、通知、隔离、积分幂等、兑换和退款通过";
}

const server = startServer();
let serverLogs = "";
server.stdout.on("data", (chunk) => {
  serverLogs += chunk.toString();
});
server.stderr.on("data", (chunk) => {
  serverLogs += chunk.toString();
});

try {
  await waitForServer();
  const health = await request("/api/health");
  assert.equal(health.mode, "sqlite-database");
  assert.equal(health.users, 5);
  assert.equal(health.aircraftIntegration, "pending");

  await login("citizen", "citizen01", "Citizen01");
  const demoCitizen = await request("/api/auth/me");
  assert.equal(demoCitizen.role, "citizen");
  assert.equal(demoCitizen.department, "群众");

  const registeredLeader = await registerAccount({
    role: "leader",
    username: "leaderqa01",
    password: "Leader01",
    name: "注册领导",
    department: "城管部门",
  });
  assert.equal(registeredLeader.user.role, "leader");
  assert.equal(registeredLeader.user.department, "城市运行管理中心");
  assert.equal(registeredLeader.user.fieldPosition, null);
  await logout();

  const registeredOperator = await registerAccount({
    role: "operations",
    username: "operatorqa01",
    password: "Operator99",
    name: "注册运营",
    department: "城管部门",
  });
  assert.equal(registeredOperator.user.department, "市政巡检运营组");
  await logout();

  let invalidRectifierCode = "";
  try {
    await registerAccount({
      role: "field",
      fieldPosition: "rectifier",
      username: "rectifierqa01",
      password: "Rectify99",
      name: "错误部门整改",
      department: "现场执行组",
    });
  } catch (error) {
    invalidRectifierCode = error.code;
  }
  assert.equal(invalidRectifierCode, "INVALID_RECTIFIER_DEPARTMENT");

  await login("leader", "manager01", "Manager01");
  const leaderDashboard = await request("/api/leader/dashboard");
  assert.ok(leaderDashboard.stats.length === 4);
  assert.ok(leaderDashboard.risks.length >= 5);
  const leaderExport = await downloadRequest("/api/exports/leader-daily", {
    method: "POST",
    body: JSON.stringify({ eventName: "暴雨排水专项" }),
  });
  assert.match(leaderExport.fileName, /^\d{4}-\d{2}-\d{2}-暴雨排水专项\.xls$/);
  assert.match(leaderExport.contentType, /application\/vnd\.ms-excel/);
  assert.ok(leaderExport.buffer.length > 500);
  assert.match(leaderExport.buffer.toString("utf8"), /<Workbook[\s\S]*Microsoft YaHei/);
  const auditLogs = await request("/api/audit-logs?limit=20");
  assert.ok(Array.isArray(auditLogs));

  await logout();
  await login("operations", "operator01", "Operator01");
  let forbiddenStatus = 0;
  try {
    await request("/api/leader/dashboard");
  } catch (error) {
    forbiddenStatus = error.status;
  }
  assert.equal(forbiddenStatus, 403);
  const dashboard = await request("/api/operations/dashboard");
  assert.ok(dashboard.tasks.length >= 5);
  const createdRoi = await request("/api/rois", {
    method: "POST",
    body: JSON.stringify({
      name: "接口圈选测试 ROI",
      type: "面状 ROI",
      category: "排水与积水",
      priority: "S1",
      region: "测试片区",
      requirement: "检查积水与排水口状态",
      rule: "测试触发",
      geometry: { type: "Polygon", coordinates: [[[10, 10], [20, 10], [20, 20], [10, 10]]] },
    }),
  });
  assert.equal(createdRoi.geometry.type, "Polygon");

  const task = await request("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "后端联调测试任务",
      priority: "S1",
      type: "人工任务",
      source: "后端冒烟测试",
      region: "测试片区",
      rois: 1,
      roiIds: [createdRoi.id],
      status: "待下发",
      statusTone: "gray",
      deadline: "今日 18:00 前",
      deadlineAt: "2030-12-12T18:00:00+08:00",
      deadlineTone: "warning",
      requirement: "使用测试 ROI 完成流程联调",
      owner: "待分配",
    }),
  });
  assert.equal(task.title, "后端联调测试任务");
  assert.match(task.id, /^TASK-\d{8}-\d{3,}$/);
  assert.equal(task.deadlineAt, "2030-12-12T18:00:00+08:00");
  assert.deepEqual(task.roiIds, [createdRoi.id]);
  const taskDetail = await request(`/api/tasks/${encodeURIComponent(task.id)}`);
  assert.equal(taskDetail.id, task.id);
  const dispatchedTask = await request(
    `/api/tasks/${encodeURIComponent(task.id)}/dispatch`,
    {
      method: "POST",
      body: JSON.stringify({ owner: "现场执行组" }),
    },
  );
  assert.equal(dispatchedTask.owner, "现场执行组");
  assert.equal(dispatchedTask.status, "待接单");

  const workOrder = await request("/api/work-orders", {
    method: "POST",
    body: JSON.stringify({
      eventId: "EVT-1207-012",
      title: "后端联调测试整改工单",
      priority: "S2",
      department: "市政设施部门",
      owner: "测试整改员",
      status: "待接单",
      column: "todo",
      deadline: "24 小时内",
      deadlineAt: "2030-12-12T18:00:00+08:00",
      deadlineTone: "safe",
    }),
  });
  assert.equal(workOrder.status, "待接单");
  assert.equal(workOrder.deadlineAt, "2030-12-12T18:00:00+08:00");
  assert.match(workOrder.id, /^WO-\d{8}-\d{3,}$/);
  const workOrderProbe = await request("/api/work-orders", {
    method: "POST",
    body: JSON.stringify({
      title: "工单编号连续性测试",
      priority: "S3",
      department: "市容环卫部门",
      owner: "待分配",
      status: "待接单",
      column: "todo",
      deadline: "待排期",
      deadlineTone: "safe",
    }),
  });
  assert.match(workOrderProbe.id, /^WO-\d{8}-\d{3,}$/);
  assert.equal(
    Number(workOrderProbe.id.slice(-3)) - Number(workOrder.id.slice(-3)),
    1,
  );

  const mapForm = new FormData();
  mapForm.append(
    "file",
    new Blob(
      [
        JSON.stringify({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { name: "测试设施" },
              geometry: { type: "Point", coordinates: [121.4737, 31.23042] },
            },
          ],
        }),
      ],
      { type: "application/geo+json" },
    ),
    "backend-smoke.geojson",
  );
  mapForm.append("name", "测试 GeoJSON 图层");
  mapForm.append("type", "设施资产图层");
  mapForm.append("coordinateSystem", "WGS84");
  mapForm.append("importMode", "新图层");
  mapForm.append("featureSummary", "1 个测试要素");
  const importedLayer = await request("/api/map-layers/import", {
    method: "POST",
    body: mapForm,
  });
  assert.equal(importedLayer.status, "PENDING_PUBLISH");
  const publishedLayer = await request(
    `/api/map-layers/${encodeURIComponent(importedLayer.id)}/publish`,
    { method: "POST", body: "{}" },
  );
  assert.equal(publishedLayer.status, "PUBLISHED");

  const invalidCsvForm = new FormData();
  invalidCsvForm.append(
    "file",
    new Blob(["category,value\n排水,1"], { type: "text/csv" }),
    "invalid.csv",
  );
  invalidCsvForm.append("name", "无效 CSV");
  invalidCsvForm.append("type", "设施资产图层");
  invalidCsvForm.append("coordinateSystem", "WGS84");
  invalidCsvForm.append("importMode", "新图层");
  let invalidCsvCode = "";
  try {
    await request("/api/map-layers/import", {
      method: "POST",
      body: invalidCsvForm,
    });
  } catch (error) {
    invalidCsvCode = error.code;
  }
  assert.equal(invalidCsvCode, "INVALID_CSV_HEADER");

  await logout();
  await login("field", "field01", "Field01");
  const fieldTasks = await request("/api/field/my-tasks");
  const claimableTask = fieldTasks.find((item) => item.id === task.id);
  assert.equal(claimableTask.action, "接单");
  const claimedTask = await request(
    `/api/tasks/${encodeURIComponent(task.id)}/claim`,
    {
      method: "POST",
      body: "{}",
    },
  );
  assert.equal(claimedTask.owner, "王飞手");
  assert.equal(claimedTask.status, "待飞手规划");
  const fieldNotifications = await request("/api/notifications");
  assert.equal(
    fieldNotifications.some((item) => item.type === "work_order_created"),
    false,
    "Pilot should not receive department rectification notifications.",
  );
  const sortieExport = await downloadRequest("/api/exports/sorties", {
    method: "POST",
    body: JSON.stringify({ eventName: "学苑片区巡检" }),
  });
  assert.match(sortieExport.fileName, /^\d{4}-\d{2}-\d{2}-学苑片区巡检\.xls$/);
  assert.match(sortieExport.buffer.toString("utf8"), /架次编号/);

  const route = await request("/api/route-plans", {
    method: "POST",
    body: JSON.stringify({
      taskId: task.id,
      waypoints: [
        {
          sequence: 1,
          longitude: 121.4737,
          latitude: 31.23042,
          altitudeM: 25,
          action: "TAKE_PHOTO",
        },
        {
          sequence: 2,
          longitude: 121.4741,
          latitude: 31.23055,
          altitudeM: 25,
          action: "RETURN_HOME",
        },
      ],
      parameters: { altitude: 25, speed: 4.5, hover: 3 },
      coordinateSystem: "WGS84",
    }),
  });
  assert.equal(route.status, "draft");
  const validation = await request(`/api/route-plans/${encodeURIComponent(route.id)}/validate`, {
    method: "POST",
    body: "{}",
  });
  assert.equal(validation.level, "BASIC");
  assert.equal(validation.valid, true);

  let freezeStatus = 0;
  try {
    await request(`/api/route-plans/${encodeURIComponent(route.id)}/freeze`, {
      method: "POST",
      body: "{}",
    });
  } catch (error) {
    freezeStatus = error.status;
  }
  assert.equal(freezeStatus, 409);

  let telemetryCode = "";
  try {
    await request("/api/sorties/SORTIE-DEMO/telemetry");
  } catch (error) {
    telemetryCode = error.code;
  }
  assert.equal(telemetryCode, "TELEMETRY_NOT_READY");

  await logout();
  await assert.rejects(
    login("leader", "rectifier01", "Rectify01"),
    (error) => error.code === "INVALID_CREDENTIALS",
  );
  await login("field", "rectifier01", "Rectify01");
  await assert.rejects(request("/api/leader/dashboard"), (error) => error.status === 403);
  const rectifierOrders = await request("/api/work-orders");
  assert.ok(rectifierOrders.length >= 1);
  assert.ok(rectifierOrders.every((item) => item.department === "市政设施部门"));
  const rectifierTasks = await request("/api/field/my-tasks");
  assert.ok(rectifierTasks.some((item) => item.id === "WO-1207-004"));
  const rectifierNotifications = await request("/api/notifications");
  assert.ok(
    rectifierNotifications.some((item) => item.type === "work_order_created"),
    "Responsible department rectifier should receive its department work order.",
  );
  let rectifierSortieStatus = 0;
  try {
    await request("/api/sorties");
  } catch (error) {
    rectifierSortieStatus = error.status;
  }
  assert.equal(rectifierSortieStatus, 403);

  const evidenceForm = new FormData();
  const evidenceBlob = new Blob([Buffer.from("backend smoke evidence")], {
    type: "image/jpeg",
  });
  evidenceForm.append("file", evidenceBlob, "rectification-proof.jpg");
  evidenceForm.append("workOrderId", "WO-1207-004");
  evidenceForm.append("capturedAt", new Date().toISOString());
  evidenceForm.append("longitude", "121.4737");
  evidenceForm.append("latitude", "31.23042");
  evidenceForm.append("captureSource", "APP_CAMERA");
  const uploaded = await request("/api/files/evidence", {
    method: "POST",
    body: evidenceForm,
  });
  assert.match(uploaded.sha256, /^[a-f0-9]{64}$/);
  assert.equal(uploaded.captureSource, "APP_CAMERA");
  const downloadedEvidence = await fetch(`${baseUrl}${uploaded.url}`, {
    headers: { Cookie: cookie },
  });
  assert.equal(downloadedEvidence.status, 200);
  assert.equal(await downloadedEvidence.text(), "backend smoke evidence");
  const evidenceList = await request("/api/evidence?workOrderId=WO-1207-004");
  assert.ok(evidenceList.some((item) => item.id === uploaded.fileId));

  const rectification = await request("/api/work-orders/WO-1207-004/rectification", {
    method: "POST",
    body: JSON.stringify({
      note: "测试整改说明：现场问题已处理",
      evidenceFileIds: [uploaded.fileId],
      captureSource: "APP_CAMERA",
    }),
  });
  assert.equal(rectification.status, "待业务运营验收");
  await logout();
  await login("operations", "operator01", "Operator01");
  const verification = await request("/api/work-orders/WO-1207-004/verify-evidence", {
    method: "POST",
    body: JSON.stringify({
      decision: "PASS",
      method: "PHOTO",
      comment: "测试 S0 现场证据初验通过",
    }),
  });
  assert.equal(verification.requiresManagementConfirmation, true);
  assert.ok(verification.approval?.id);
  const operationsNotifications = await request("/api/notifications");
  assert.ok(
    operationsNotifications.some((item) => item.type === "rectification_submitted"),
    "Rectification should notify business operations.",
  );

  await logout();
  await login("leader", "manager01", "Manager01");
  const leaderNotifications = await request("/api/notifications");
  assert.ok(
    leaderNotifications.some((item) => item.type === "management_confirmation"),
    "S0 verification should notify management.",
  );
  const approvals = await request("/api/leader/approvals?status=pending");
  const createdApproval = approvals.find((item) => item.id === verification.approval.id);
  assert.ok(createdApproval, "S0 verification should create a management approval.");
  await request(`/api/leader/approvals/${encodeURIComponent(createdApproval.id)}/approve`, {
    method: "POST",
    body: JSON.stringify({ comment: "后端冒烟测试批准" }),
  });
  const workOrders = await request("/api/work-orders");
  const closedOrder = workOrders.find((item) => item.id === "WO-1207-004");
  assert.equal(closedOrder.column, "closed");
  const finalAuditLogs = await request("/api/audit-logs?limit=100");
  assert.ok(finalAuditLogs.length >= 5);
  const backup = await request("/api/system/backup", {
    method: "POST",
    body: "{}",
  });
  assert.match(backup.fileName, /^kxza-backup-.*\.db$/);
  assert.ok(backup.size > 0);

  const leaderCookie = cookie;
  const citizenFlow = await checkCitizenFlow();
  cookie = leaderCookie;

  await stopServer(server);
  const restartedServer = startServer();
  server.stdout.destroy();
  server.stderr.destroy();
  restartedServer.stdout.on("data", () => {});
  restartedServer.stderr.on("data", (chunk) => {
    serverLogs += chunk.toString();
  });
  await waitForServer();
  const persistedUser = await request("/api/auth/me");
  assert.equal(persistedUser.username, "manager01");
  await stopServer(restartedServer);

  console.log(
    JSON.stringify(
      {
        passed: true,
        citizenFlow,
        health,
        taskId: task.id,
        routeId: route.id,
        routeValidation: validation,
        importedLayerId: importedLayer.id,
        evidenceFileId: uploaded.fileId,
        closeApprovalId: createdApproval.id,
        auditLogCount: finalAuditLogs.length,
        sessionPersistedAfterRestart: true,
        databaseDirectory: dataDirectory,
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error);
  if (serverLogs) console.error(serverLogs);
  await stopServer(server);
  process.exitCode = 1;
}
