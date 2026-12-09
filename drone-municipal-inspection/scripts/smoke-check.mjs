import { spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const artifactDir = join(projectRoot, ".cache", "smoke");
const profileDir = join(artifactDir, "chrome-profile");
const testDataDir = join(artifactDir, "test-data");
const chromePath =
  process.env.KXZA_CHROME ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const appPort = 4174;
const debugPort = 9333;
const baseUrl = `http://127.0.0.1:${appPort}`;

await mkdir(artifactDir, { recursive: true });
await rm(profileDir, { recursive: true, force: true });
await rm(testDataDir, { recursive: true, force: true });

const serverProcess = spawn(process.execPath, [join(projectRoot, "server.mjs")], {
  env: {
    ...process.env,
    KXZA_PORT: String(appPort),
    KXZA_HOST: "127.0.0.1",
    KXZA_DATA_DIR: testDataDir,
  },
  stdio: "ignore",
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForUrl(url, attempts = 40) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return response;
    } catch {
      // Process is still starting.
    }
    await sleep(200);
  }
  throw new Error(`Endpoint did not become available: ${url}`);
}

function decodeCaptchaCode(imageDataUri) {
  const svg = Buffer.from(imageDataUri.split(",")[1], "base64").toString("utf8");
  return [...svg.matchAll(/<text[^>]*>([^<])<\/text>/g)]
    .map((match) => match[1])
    .join("");
}

async function getCaptcha() {
  const response = await fetch(`${baseUrl}/api/auth/captcha`);
  const payload = await response.json();
  if (!response.ok || payload.code !== 0) {
    throw new Error(payload.message || "Captcha request failed");
  }
  return {
    ...payload.data,
    code: decodeCaptchaCode(payload.data.imageDataUri),
  };
}

async function postJson(path, body, cookie = "") {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  return { response, payload };
}

await waitForUrl(`${baseUrl}/api/health`);

const apiChecks = {};
{
  const captcha = await getCaptcha();
  const login = await postJson("/api/auth/login", {
    username: "manager01",
    password: "Manager01",
    role: "leader",
    captchaId: captcha.captchaId,
    captchaCode: captcha.code,
  });
  if (login.payload.code !== 0) throw new Error("Seeded leader API login failed.");
  const cookie = login.response.headers.get("set-cookie")?.split(";")[0] || "";
  const meResponse = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: cookie },
  });
  const mePayload = await meResponse.json();
  if (mePayload.code !== 0 || mePayload.data.role !== "leader") {
    throw new Error("API session validation failed.");
  }
  apiChecks.seededLogin = "passed";
}

{
  const captcha = await getCaptcha();
  const register = await postJson("/api/auth/register", {
    username: "fieldqa01",
    name: "测试飞手",
    department: "现场执行组",
    password: "Test123",
    role: "field",
    captchaId: captcha.captchaId,
    captchaCode: captcha.code,
  });
  if (register.payload.code !== 0) {
    throw new Error(register.payload.message || "Registration API failed.");
  }
  const cookie = register.response.headers.get("set-cookie")?.split(";")[0] || "";
  const profileResponse = await fetch(`${baseUrl}/api/account/profile`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({
      name: "测试飞手更新",
      department: "市政设施部门",
    }),
  });
  const profilePayload = await profileResponse.json();
  if (profilePayload.code !== 0 || profilePayload.data.name !== "测试飞手更新") {
    throw new Error("Account profile update failed.");
  }
  const passwordResponse = await fetch(`${baseUrl}/api/account/password`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
    },
    body: JSON.stringify({
      currentPassword: "Test123",
      newPassword: "Test456",
    }),
  });
  const passwordPayload = await passwordResponse.json();
  if (passwordPayload.code !== 0) throw new Error("Password update failed.");
  apiChecks.registration = "passed";
  apiChecks.profile = "passed";
  apiChecks.passwordChange = "passed";
}

const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    baseUrl,
  ],
  { stdio: "ignore" },
);

let socket;
let commandId = 0;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++commandId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await command("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Evaluation failed");
  }
  return result.result?.value;
}

async function screenshot(name) {
  const result = await command("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await writeFile(join(artifactDir, name), Buffer.from(result.data, "base64"));
}

async function browserLogin(role, username, password, page) {
  const result = await evaluate(`
    (async () => {
      const captchaResponse = await fetch("/api/auth/captcha");
      const captchaPayload = await captchaResponse.json();
      const captcha = captchaPayload.data;
      const svg = atob(captcha.imageDataUri.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)]
        .map((match) => match[1])
        .join("");
      const loginResponse = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: ${JSON.stringify(username)},
          password: ${JSON.stringify(password)},
          role: ${JSON.stringify(role)},
          captchaId: captcha.captchaId,
          captchaCode: code
        })
      });
      const loginPayload = await loginResponse.json();
      if (loginPayload.code !== 0) throw new Error(loginPayload.message);
      sessionStorage.setItem("kxza.session", JSON.stringify(loginPayload.data));
      history.replaceState(null, "", "/#${page}");
      return loginPayload.data.user.role;
    })()
  `);
  if (result !== role) {
    throw new Error(`Browser login role mismatch: ${role}`);
  }
  await command("Page.reload");
  await sleep(1200);
}

try {
  await waitForUrl(`http://127.0.0.1:${debugPort}/json/version`);
  const pages = await (
    await fetch(`http://127.0.0.1:${debugPort}/json/list`)
  ).json();
  const pageInfo = pages.find((item) => item.type === "page");
  if (!pageInfo) throw new Error("No inspectable Chrome page found.");

  socket = new WebSocket(pageInfo.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  socket.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (!payload.id) return;
    const handler = pending.get(payload.id);
    if (!handler) return;
    pending.delete(payload.id);
    if (payload.error) handler.reject(new Error(payload.error.message));
    else handler.resolve(payload.result);
  };

  await command("Page.enable");
  await command("Runtime.enable");
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sleep(900);

  const loginChecks = await evaluate(`({
    title: document.title,
    roles: [...document.querySelectorAll("[data-login-role]")].map((item) => item.textContent.trim()),
    authModes: [...document.querySelectorAll("[data-auth-mode]")].map((item) => item.textContent.trim()),
    roleCardsAligned: (() => {
      const tops = [...document.querySelectorAll(".role-choice")].map((item) => item.getBoundingClientRect().top);
      return Math.max(...tops) - Math.min(...tops) < 1;
    })(),
    captchaLoaded: Boolean(document.querySelector("#captcha-image")?.src.startsWith("data:image/svg+xml")),
    captchaId: document.querySelector("#captcha-image")?.dataset.captchaId || "",
    passwordPlaceholder: document.querySelector("#password")?.placeholder || "",
    hasLoginDescription: Boolean(document.querySelector(".login-form-head p")),
    rightHeadingSize: getComputedStyle(document.querySelector(".login-form-head h2")).fontSize,
    rightLabelSize: getComputedStyle(document.querySelector(".form-field > label")).fontSize,
    rightInputSize: getComputedStyle(document.querySelector("#username")).fontSize
  })`);
  if (loginChecks.roles.length !== 3) throw new Error("Expected 3 login identities.");
  if (!loginChecks.roleCardsAligned) throw new Error("Identity cards are not horizontally aligned.");
  if (!loginChecks.authModes.includes("登录") || !loginChecks.authModes.includes("注册")) {
    throw new Error("Login and registration tabs are missing.");
  }
  if (!loginChecks.captchaLoaded || !loginChecks.captchaId) {
    throw new Error("Server captcha image was not rendered.");
  }
  if (
    loginChecks.rightHeadingSize !== "54px" ||
    loginChecks.rightLabelSize !== "20px" ||
    loginChecks.rightInputSize !== "21px"
  ) {
    throw new Error(`Right-panel font scale is incorrect: ${JSON.stringify(loginChecks)}`);
  }
  if (loginChecks.hasLoginDescription) {
    throw new Error("Login description should be removed.");
  }
  await screenshot("01-login.png");

  await evaluate(`document.querySelector('[data-auth-mode="register"]').click()`);
  await sleep(500);
  const registerUiChecks = await evaluate(`({
    title: document.title,
    roleCount: document.querySelectorAll("[data-login-role]").length,
    hasName: Boolean(document.querySelector("#name")),
    hasConfirmPassword: Boolean(document.querySelector("#confirm-password")),
    departmentElement: document.querySelector("#department")?.tagName || "",
    submitText: document.querySelector("#auth-form button[type='submit']")?.textContent || ""
  })`);
  if (
    registerUiChecks.roleCount !== 2 ||
    !registerUiChecks.hasName ||
    !registerUiChecks.hasConfirmPassword ||
    registerUiChecks.departmentElement !== "SELECT" ||
    !registerUiChecks.submitText.includes("注 册")
  ) {
    throw new Error("Registration interface is incomplete.");
  }
  await screenshot("01b-register.png");

  await evaluate(`
    (async () => {
      const image = document.querySelector("#captcha-image");
      const svg = atob(image.src.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)]
        .map((match) => match[1])
        .join("");
      document.querySelector("#name").value = "界面测试飞手";
      document.querySelector("#department").value = "现场执行组";
      document.querySelector("#username").value = "fieldqa02";
      document.querySelector("#password").value = "Field02";
      document.querySelector("#confirm-password").value = "Field02";
      document.querySelector("#captcha-input").value = code;
      document.querySelector("#auth-form").requestSubmit();
    })()
  `);
  await sleep(1200);
  const registerSubmitChecks = await evaluate(`({
    hash: location.hash,
    title: document.title,
    role: JSON.parse(sessionStorage.getItem("kxza.session") || "{}").user?.role || ""
  })`);
  if (
    registerSubmitChecks.hash !== "#field-tasks" ||
    registerSubmitChecks.role !== "field"
  ) {
    throw new Error(`Registration UI submission failed: ${JSON.stringify(registerSubmitChecks)}`);
  }
  await evaluate(`
    fetch("/api/auth/logout", { method: "POST" })
      .then(() => sessionStorage.removeItem("kxza.session"))
  `);
  await command("Page.navigate", { url: `${baseUrl}/` });
  await sleep(900);

  await evaluate(`
    (() => {
      const image = document.querySelector("#captcha-image");
      const svg = atob(image.src.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)]
        .map((match) => match[1])
        .join("");
      const wrongCode = (code[0] === "A" ? "B" : "A") + code.slice(1);
      document.querySelector("#password").value = "Manager01";
      document.querySelector("#captcha-input").value = wrongCode;
      document.querySelector("#auth-form").requestSubmit();
    })()
  `);
  await sleep(500);
  const captchaError = await evaluate(
    `document.querySelector(".form-error")?.textContent || ""`,
  );
  if (!captchaError.includes("图形验证码")) {
    throw new Error("Captcha validation did not return the expected error.");
  }

  await evaluate(`
    (async () => {
      const image = document.querySelector("#captcha-image");
      const svg = atob(image.src.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)]
        .map((match) => match[1])
        .join("");
      document.querySelector("#password").value = "Manager01";
      document.querySelector("#captcha-input").value = code;
      document.querySelector("#auth-form").requestSubmit();
    })()
  `);
  await sleep(900);
  const actualLogin = await evaluate(`({
    hash: location.hash,
    title: document.title,
    navCount: document.querySelectorAll(".nav-link").length
  })`);
  if (actualLogin.hash !== "#leader-dashboard" || actualLogin.navCount !== 3) {
    throw new Error("Real server-captcha login did not reach leader dashboard.");
  }

  const leaderChecks = await evaluate(`({
    title: document.title,
    nav: [...document.querySelectorAll(".nav-link")].map((item) => item.textContent.trim()),
    hasMap: Boolean(document.querySelector(".map-card")),
    hasRoute: document.body.innerText.includes("航线设计工作台"),
    hasMergedPerformance: document.body.innerText.includes("闭环成效概览"),
    headingSize: getComputedStyle(document.querySelector(".page-head h1")).fontSize,
    navFontSize: getComputedStyle(document.querySelector(".nav-link")).fontSize,
    horizontalLayout: (() => {
      const nav = document.querySelector(".sidebar").getBoundingClientRect();
      const main = document.querySelector(".main-shell").getBoundingClientRect();
      return nav.width > 1200 && nav.height <= 80 && main.top >= nav.bottom - 1;
    })()
  })`);
  if (leaderChecks.hasMap || leaderChecks.hasRoute || !leaderChecks.hasMergedPerformance) {
    throw new Error("Leader workspace unexpectedly contains map or route design.");
  }
  if (
    leaderChecks.headingSize !== "36px" ||
    leaderChecks.navFontSize !== "18px" ||
    !leaderChecks.horizontalLayout
  ) {
    throw new Error(`Leader typography scale is incorrect: ${JSON.stringify(leaderChecks)}`);
  }
  await screenshot("02-leader-dashboard.png");

  await evaluate(`location.hash = "leader-risks"`);
  await sleep(350);
  const riskUiInitial = await evaluate(`({
    hasSearchButton: [...document.querySelectorAll("#risk-filter-form button")].some((item) => item.textContent.trim() === "查询"),
    statusAllBlue: [...document.querySelectorAll("#risk-table-body .status-pill")].every((item) => item.classList.contains("status-blue")),
    rowCount: document.querySelectorAll("#risk-table-body tr").length
  })`);
  if (!riskUiInitial.hasSearchButton || !riskUiInitial.statusAllBlue) {
    throw new Error(`Risk page controls are incorrect: ${JSON.stringify(riskUiInitial)}`);
  }
  await screenshot("05-leader-risks.png");
  await evaluate(`
    document.querySelector("#risk-priority-filter").value = "S0";
    document.querySelector("#risk-filter-form").requestSubmit();
  `);
  await sleep(150);
  const riskFilteredRows = await evaluate(`({
    count: document.querySelectorAll("#risk-table-body tr").length,
    levels: [...document.querySelectorAll("#risk-table-body .priority")].map((item) => item.textContent.trim())
  })`);
  if (riskFilteredRows.count < 1 || riskFilteredRows.levels.some((item) => item !== "S0")) {
    throw new Error(`Risk search did not filter S0 records: ${JSON.stringify(riskFilteredRows)}`);
  }
  await evaluate(`document.querySelector('[data-action="view-risk"]').click()`);
  await sleep(200);
  const riskModalChecks = await evaluate(`({
    hasEvidenceImage: Boolean(document.querySelector(".leader-detail-modal .evidence-preview")),
    hasDetectionBox: Boolean(document.querySelector(".leader-detail-modal .detect-box")),
    hasTimeline: Boolean(document.querySelector(".leader-detail-modal .timeline"))
  })`);
  if (!Object.values(riskModalChecks).every(Boolean)) {
    throw new Error(`Risk detail evidence modal is incomplete: ${JSON.stringify(riskModalChecks)}`);
  }
  await screenshot("06-risk-detail.png");
  await evaluate(`document.querySelector(".leader-detail-modal [data-modal-close]").click()`);

  await evaluate(`location.hash = "leader-approvals"`);
  await sleep(350);
  await evaluate(`document.querySelector(".approval-card-clickable").click()`);
  await sleep(200);
  const approvalModalChecks = await evaluate(`({
    compareImages: document.querySelectorAll(".leader-detail-modal .approval-compare .compare-image").length,
    detailRows: document.querySelectorAll(".leader-detail-modal .detail-row").length,
    hasComment: Boolean(document.querySelector(".leader-detail-modal #approval-comment"))
  })`);
  if (approvalModalChecks.compareImages !== 2 || approvalModalChecks.detailRows < 4 || !approvalModalChecks.hasComment) {
    throw new Error(`Approval detail modal is incomplete: ${JSON.stringify(approvalModalChecks)}`);
  }
  await screenshot("07-approval-detail.png");
  await evaluate(`document.querySelector(".leader-detail-modal [data-modal-close]").click()`);

  await browserLogin("operations", "operator01", "Operator01", "ops-dashboard");
  const opsChecks = await evaluate(`({
    title: document.title,
    hasRoi: document.body.innerText.includes("ROI"),
    hasReview: document.body.innerText.includes("事件复核"),
    hasRouteEditor: Boolean(document.querySelector(".route-workbench")),
    headingSize: getComputedStyle(document.querySelector(".page-head h1")).fontSize,
    navFontSize: getComputedStyle(document.querySelector(".nav-link")).fontSize
  })`);
  if (
    !opsChecks.hasRoi ||
    !opsChecks.hasReview ||
    opsChecks.hasRouteEditor ||
    opsChecks.headingSize !== "36px" ||
    opsChecks.navFontSize !== "18px"
  ) {
    throw new Error(`Operations workspace page boundary is incorrect: ${JSON.stringify(opsChecks)}`);
  }
  await screenshot("03-operations-dashboard.png");

  await evaluate(`location.hash = "ops-events"`);
  await sleep(350);
  await evaluate(`
    (() => {
      const input = document.querySelector("#map-file-input");
      const geojson = JSON.stringify({
        type: "FeatureCollection",
        features: [{
          type: "Feature",
          properties: { name: "测试 ROI" },
          geometry: {
            type: "Polygon",
            coordinates: [[[121.4730,31.2298],[121.4734,31.2298],[121.4734,31.2301],[121.4730,31.2301],[121.4730,31.2298]]]
          }
        }]
      });
      const file = new File([geojson], "test-roi.geojson", { type: "application/geo+json" });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()
  `);
  await sleep(300);
  const mapImportPreview = await evaluate(`({
    hasCard: Boolean(document.querySelector("#map-import-card")),
    previewSuccess: Boolean(document.querySelector(".map-preview-success")),
    parsedFeatures: document.querySelector(".map-preview-success")?.textContent.includes("1 个 GeoJSON 要素") || false,
    initialLayerCount: document.querySelectorAll(".map-layer-row").length
  })`);
  if (!mapImportPreview.hasCard || !mapImportPreview.previewSuccess || !mapImportPreview.parsedFeatures) {
    throw new Error(`Map import preview failed: ${JSON.stringify(mapImportPreview)}`);
  }
  await evaluate(`document.querySelector('[data-action="confirm-map-import"]').click()`);
  await sleep(500);
  const mapImported = await evaluate(`({
    layerCount: document.querySelectorAll(".map-layer-row").length,
    pendingCount: [...document.querySelectorAll(".map-layer-row .status-pill")].filter((item) => item.textContent.includes("待发布")).length
  })`);
  if (mapImported.layerCount !== 2 || mapImported.pendingCount !== 1) {
    throw new Error(`Map import creation failed: ${JSON.stringify(mapImported)}`);
  }
  await evaluate(`document.querySelector('[data-action="publish-map-layer"]').click()`);
  await sleep(300);
  const mapPublished = await evaluate(`({
    pendingCount: [...document.querySelectorAll(".map-layer-row .status-pill")].filter((item) => item.textContent.includes("待发布")).length,
    publishedCount: [...document.querySelectorAll(".map-layer-row .status-pill")].filter((item) => item.textContent.includes("已发布")).length
  })`);
  if (mapPublished.pendingCount !== 0 || mapPublished.publishedCount !== 2) {
    throw new Error(`Map layer publish failed: ${JSON.stringify(mapPublished)}`);
  }
  await screenshot("08-map-import.png");

  await evaluate(`location.hash = "ops-verification"`);
  await sleep(350);
  const verificationUiChecks = await evaluate(`({
    title: document.title,
    ruleCount: document.querySelectorAll(".verification-rule").length,
    hasPhotoRule: document.body.innerText.includes("业务运营可直接验收关闭"),
    hasManagementRule: document.body.innerText.includes("S0 事件不能由业务运营单独关闭"),
    hasUavRecheckOption: document.body.innerText.includes("转无人机复检"),
    hasDefaultAutomaticRecheck: document.body.innerText.includes("自动生成同点位复检任务")
  })`);
  if (
    verificationUiChecks.ruleCount !== 4 ||
    !verificationUiChecks.hasPhotoRule ||
    !verificationUiChecks.hasManagementRule ||
    !verificationUiChecks.hasUavRecheckOption ||
    verificationUiChecks.hasDefaultAutomaticRecheck
  ) {
    throw new Error(`Risk-based verification UI is incorrect: ${JSON.stringify(verificationUiChecks)}`);
  }
  await evaluate(`document.querySelector('[data-action="submit-management-verification"]').click()`);
  await sleep(300);
  const managementVerificationToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!managementVerificationToast.includes("提交管理领导")) {
    throw new Error("Management confirmation action did not return the expected result.");
  }
  await screenshot("09-verification.png");

  await browserLogin("field", "field01", "Field01", "field-route");
  const fieldChecks = await evaluate(`({
    title: document.title,
    hasWorkbench: Boolean(document.querySelector(".route-workbench")),
    waypointCount: document.querySelector("#waypoint-count")?.textContent || "",
    hasRoiList: document.body.innerText.includes("ROI 列表"),
    headingSize: getComputedStyle(document.querySelector(".page-head h1")).fontSize,
    navFontSize: getComputedStyle(document.querySelector(".nav-link")).fontSize
  })`);
  if (
    !fieldChecks.hasWorkbench ||
    !fieldChecks.hasRoiList ||
    fieldChecks.headingSize !== "36px" ||
    fieldChecks.navFontSize !== "18px"
  ) {
    throw new Error(`Field route workbench was not rendered: ${JSON.stringify(fieldChecks)}`);
  }
  await evaluate(`document.querySelector('[data-action="save-route"]').click()`);
  await sleep(500);
  const routeSaveToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!routeSaveToast.includes("航线草稿")) {
    throw new Error("Route draft was not saved through the backend API.");
  }
  await evaluate(`document.querySelector('[data-action="validate-route"]').click()`);
  await sleep(500);
  const routeValidationToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!routeValidationToast.includes("基础校验未通过")) {
    throw new Error("Route draft should require real map coordinates before validation.");
  }
  await screenshot("04-field-route.png");

  const routeChecks = ["leader-dashboard", "leader-risks", "leader-approvals"];
  const pageSets = {
    operations: [
      "ops-roi",
      "ops-tasks",
      "ops-events",
      "ops-review",
      "ops-workorders",
      "ops-verification",
    ],
    field: ["field-tasks", "field-flight", "field-records", "field-rectify"],
  };
  for (const [role, pagesToCheck] of Object.entries(pageSets)) {
    if (role === "operations") {
      await browserLogin("operations", "operator01", "Operator01", "ops-dashboard");
    } else {
      await browserLogin("field", "field01", "Field01", "field-tasks");
    }
    for (const page of pagesToCheck) {
      await evaluate(`location.hash = ${JSON.stringify(page)}`);
      await sleep(280);
      const pageState = await evaluate(`({
        hash: location.hash,
        title: document.title,
        hasContent: Boolean(document.querySelector(".content")),
        bodyLength: document.body.innerText.length
      })`);
      if (
        pageState.hash !== `#${page}` ||
        !pageState.hasContent ||
        pageState.bodyLength < 80
      ) {
        throw new Error(`Page smoke check failed: ${role}/${page}`);
      }
      if (page === "field-rectify") {
        const fieldEvidenceLogic = await evaluate(`({
          hasAppCamera: document.body.innerText.includes("必须使用 App 相机现场拍摄"),
          hasPhotoVerification: document.body.innerText.includes("业务运营现场照片初验"),
          hasAutomaticUavRecheck: document.body.innerText.includes("自动生成同点位复检任务")
        })`);
        if (
          !fieldEvidenceLogic.hasAppCamera ||
          !fieldEvidenceLogic.hasPhotoVerification ||
          fieldEvidenceLogic.hasAutomaticUavRecheck
        ) {
          throw new Error(`Field rectification logic is outdated: ${JSON.stringify(fieldEvidenceLogic)}`);
        }
      }
      routeChecks.push(`${role}/${page}`);
    }
  }

  console.log(
    JSON.stringify(
      {
        api: apiChecks,
        login: loginChecks,
        registerUi: registerUiChecks,
        registerSubmit: registerSubmitChecks,
        captchaValidation: captchaError,
        actualLogin,
        leader: leaderChecks,
        riskUi: { ...riskUiInitial, filtered: riskFilteredRows, modal: riskModalChecks },
        approvalModal: approvalModalChecks,
        operations: opsChecks,
        mapImport: { ...mapImportPreview, imported: mapImported, published: mapPublished },
        verification: verificationUiChecks,
        field: fieldChecks,
        allPagesChecked: routeChecks.length,
        screenshots: artifactDir,
      },
      null,
      2,
    ),
  );
} finally {
  socket?.close();
  chrome.kill();
  serverProcess.kill();
  await sleep(300);
  await rm(testDataDir, { recursive: true, force: true });
}
