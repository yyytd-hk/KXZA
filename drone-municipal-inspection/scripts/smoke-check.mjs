import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const artifactDir = join(projectRoot, ".cache", "smoke");
const runId = Date.now();
const profileDir = join(artifactDir, `chrome-profile-${runId}`);
const testDataDir = join(artifactDir, `test-data-${runId}`);
const chromeCandidates = [
  process.env.KXZA_CHROME,
  process.env.ProgramFiles &&
    join(process.env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles(x86)"] &&
    join(process.env["ProgramFiles(x86)"], "Google", "Chrome", "Application", "chrome.exe"),
  process.env.LOCALAPPDATA &&
    join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles(x86)"] &&
    join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean);
const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  throw new Error(
    "Chrome executable was not found. Set KXZA_CHROME to a local Chrome path.",
  );
}
const appPort = 4800 + Math.floor(Math.random() * 400);
const debugPort = 9400 + Math.floor(Math.random() * 400);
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
    KXZA_SEED_DEMO: "true",
    KXZA_STAFF_REGISTRATION_CODE: "BrowserSmokeStaff01",
  },
  stdio: "ignore",
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForUrl(url, attempts = 40) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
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
    fieldPosition: "pilot",
    registrationCode: "BrowserSmokeStaff01",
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
  if (
    profilePayload.code !== 0 ||
    profilePayload.data.name !== "测试飞手更新" ||
    profilePayload.data.department !== "现场执行组" ||
    profilePayload.data.fieldPosition !== "pilot"
  ) {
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

console.log("Checking classified login and role workspaces in the browser...");
const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ],
  { stdio: "ignore" },
);

let socket;
let commandId = 0;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++commandId;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Browser command timed out: ${method}`));
    }, 15000);
    pending.set(id, {
      resolve(value) { clearTimeout(timeout); resolve(value); },
      reject(error) { clearTimeout(timeout); reject(error); },
    });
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
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Evaluation failed");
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

const layoutChecks = [];
async function checkLoginLayout(mode) {
  for (const [width, height] of [[1024, 768], [1280, 800], [1440, 900], [1920, 1080], [768, 1024], [390, 844], [320, 740]]) {
    await command("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    const layout = await evaluate(`(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const card = box(".login-form-wrap"), panel = box(".login-form-panel"), brand = box(".login-brand-panel");
      const controls = [...document.querySelectorAll("#auth-form .input-shell, #auth-form button, .auth-mode-btn, .role-choice")];
      return {
        width: innerWidth, panelWidth: panel.width, brandWidth: brand.width, cardWidth: card.width,
        panelPercent: panel.width / innerWidth * 100,
        fits: document.documentElement.scrollWidth <= innerWidth && card.left >= 0 && card.right <= innerWidth,
        minControlHeight: Math.min(...controls.map((element) => element.getBoundingClientRect().height)),
        labelsValid: [...document.querySelectorAll("#auth-form label")].every((label) => Boolean(document.getElementById(label.htmlFor))),
        passwordMasked: document.querySelector("#password").type === "password",
        brandHidden: getComputedStyle(document.querySelector(".login-brand-panel")).display === "none"
      };
    })()`);
    if (!layout.fits || layout.minControlHeight < 44 || !layout.labelsValid || !layout.passwordMasked) throw new Error(`Login usability check failed: ${JSON.stringify(layout)}`);
    if (width >= 1024 && (layout.panelPercent < 30 || layout.panelPercent > 40 || layout.brandWidth <= layout.panelWidth || layout.cardWidth > 441)) throw new Error(`Desktop login proportions failed: ${JSON.stringify(layout)}`);
    if (width < 1024 && (!layout.brandHidden || layout.cardWidth > 421)) throw new Error(`Mobile login layout failed: ${JSON.stringify(layout)}`);
    layoutChecks.push({mode, ...layout});
    await screenshot(`layout-${mode}-${width}.png`);
  }
  await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
}

async function waitForExpression(expression, attempts = 200) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      if (await evaluate(expression)) return;
    } catch (error) {
      if (error.message.includes("Browser command timed out")) throw new Error("While waiting for " + expression, { cause: error });
      // The page may still be navigating.
    }
    await sleep(100);
  }
  const state = await evaluate(`({url: location.href, title: document.title, text: document.body.innerText.slice(0, 1000)})`);
  throw new Error(`Browser condition did not become ready: ${expression}; page: ${JSON.stringify(state)}`);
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

async function checkCitizenBrowser() {
  console.log("Checking citizen registration and photo upload...");
  await evaluate(`fetch("/api/auth/logout", {method:"POST"}).then(() => sessionStorage.removeItem("kxza.session"))`);
  await command("Page.navigate", { url: baseUrl });
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  await command("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('[data-auth-mode="register"]').click(); document.querySelector('[data-login-role="citizen"]').click()`);
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  await evaluate(`
    {
    const form = document.querySelector("#auth-form");
    form.elements.username.value = "browsercitizen";
    form.elements.password.value = "Citizen01";
    form.querySelector("#confirm-password").value = "Citizen01";
    const svg = atob(document.querySelector("#captcha-image").src.split(",")[1]);
    document.querySelector("#captcha-input").value = [...svg.matchAll(/<text[^>]*>([^<]+)<\\/text>/g)].map(match => match[1]).join("");
    form.requestSubmit();
    }
  `);
  await waitForExpression(`location.hash === "#citizen-new" && Boolean(document.querySelector("[data-new-report] form"))`);
  const citizenMobileState = await evaluate(`({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
    hasCamera: Boolean(document.querySelector('input[capture="environment"]')),
    appShell: Boolean(document.querySelector(".app-shell.role-citizen")),
    centeredReportPage: document.querySelector("#citizen-feature")?.classList.contains("citizen-feature-new-report") || false,
    headingAlign: getComputedStyle(document.querySelector(".citizen-feature-new-report .citizen-heading")).textAlign,
    toastBelowHeader: (() => {
      const toast = document.querySelector("#toast-root .toast");
      if (!toast) return true;
      const top = toast.getBoundingClientRect().top;
      const headerBottom = Math.max(
        document.querySelector(".app-shell .sidebar")?.getBoundingClientRect().bottom || 0,
        document.querySelector(".app-shell .topbar")?.getBoundingClientRect().bottom || 0
      );
      return top >= headerBottom - 1;
    })(),
    newReportControlsFit: [...document.querySelectorAll(".citizen-feature-new-report [data-new-report] form :is(input, select, textarea, button)")]
      .every((control) => {
        const box = control.getBoundingClientRect();
        const feature = document.querySelector("#citizen-feature").getBoundingClientRect();
        return box.left >= feature.left - 1 &&
          box.right <= feature.right + 1 &&
          control.scrollWidth <= control.clientWidth + 1;
      }),
    featureWidth: document.querySelector("#citizen-feature")?.getBoundingClientRect().width || 0,
    overflowing: [...document.querySelectorAll("body *")]
      .filter((item) => item.getBoundingClientRect().right > innerWidth + 1)
      .slice(0, 8)
      .map((item) => ({ tag: item.tagName, className: item.className, right: item.getBoundingClientRect().right }))
  })`);
  const citizenMobileFits = citizenMobileState.scrollWidth <= citizenMobileState.innerWidth &&
    citizenMobileState.hasCamera &&
    citizenMobileState.centeredReportPage &&
    citizenMobileState.headingAlign === "center" &&
    citizenMobileState.toastBelowHeader &&
    citizenMobileState.newReportControlsFit;
  if (!citizenMobileFits) {
    throw new Error(`Citizen workspace overflows the mobile viewport or lacks camera input: ${JSON.stringify(citizenMobileState)}`);
  }
  await evaluate(`
    {
    const form = document.querySelector("[data-new-report] form");
    form.elements.category.value = "公共设施";
    form.elements.description.value = "测试的公共设施问题";
    form.elements.location.value = "测试路东侧";
    const file = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSmcAAAAASUVORK5CYII="), char => char.charCodeAt(0));
    const input = form.querySelector("input[type=file][multiple]");
    const selection = new DataTransfer();
    selection.items.add(new File([file], "photo.png", { type: "image/png" }));
    input.files = selection.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  `);
  await waitForExpression(`Boolean(document.querySelector("[data-previews] img"))`);
  await screenshot("15-citizen-mobile-report.png");
  await evaluate(`document.querySelector("[data-new-report] form").requestSubmit()`);
  await waitForExpression(`document.querySelector("[data-new-report] [role=status]")?.textContent.includes("上报已提交")`);
  console.log("Checking operations review and citizen feedback...");
  await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await browserLogin("operations", "operator01", "Operator01", "ops-citizen-reports");
  await waitForExpression(`Boolean(document.querySelector("[data-report-id]"))`);
  await evaluate(`document.querySelector("[data-report-id]").click()`);
  await waitForExpression(`Boolean(document.querySelector("[data-review]"))`);
  const reviewActions = await evaluate(`({
    actions: [...document.querySelectorAll('[data-review] select[name="action"] option')].map((item) => item.value),
    hasDepartment: Boolean(document.querySelector('[data-review] select[name="department"]')),
    departmentRequired: document.querySelector('[data-review] select[name="department"]')?.required || false
  })`);
  if (
    reviewActions.actions.includes("complete") ||
    !reviewActions.hasDepartment ||
    !reviewActions.departmentRequired
  ) {
    throw new Error(`Citizen review actions are incorrect: ${JSON.stringify(reviewActions)}`);
  }
  await evaluate(`
    (() => {
      const form = document.querySelector("[data-review]");
      form.elements.action.value = "accept";
      form.elements.action.dispatchEvent(new Event("change", { bubbles: true }));
      form.elements.department.value = "市政设施部门";
      form.elements.message.value = "";
      form.requestSubmit();
    })()
  `);
  await waitForExpression(
    `document.querySelector(".citizen-timeline")?.textContent.includes("感谢反馈，感谢您对市政巡检运营组的工作支持。") && document.body.innerText.includes("已分配责任部门：市政设施部门")`,
  );
  await waitForExpression(`Boolean(document.querySelector("[data-create-order]"))`);
  const reportId = await evaluate(`document.querySelector(".citizen-id")?.textContent.trim() || ""`);
  await evaluate(`
    (() => {
      const form = document.querySelector("[data-create-order]");
      form.elements.title.value = "浏览器群众上报整改";
      form.elements.department.value = "市政设施部门";
      form.elements.priority.value = "S2";
      form.requestSubmit();
    })()
  `);
  await waitForExpression(`document.body.innerText.includes("已分派至整改工单")`);
  const workOrderId = await evaluate(`(document.body.innerText.match(/WO-\\d{8}-\\d{3,}/) || [""])[0]`);
  if (!/^CR-\d{8}-\d{3,}$/.test(reportId) || !/^WO-\d{8}-\d{3,}$/.test(workOrderId)) {
    throw new Error(`Citizen report or work-order ID format is invalid: ${JSON.stringify({
      reportId,
      workOrderId,
    })}`);
  }
  await screenshot("16-operations-citizen-report.png");

  await browserLogin("field", "rectifier01", "Rectify01", "field-tasks");
  await evaluate(`
    (async () => {
      const requestJson = async (url, options = {}) => {
        const response = await fetch(url, options);
        const payload = await response.json();
        if (!response.ok || payload.code !== 0) throw new Error(payload.message || "请求失败");
      };
      await requestJson(${JSON.stringify(`/api/work-orders/${workOrderId}/accept`)}, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      });
      const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jSmcAAAAASUVORK5CYII="), (char) => char.charCodeAt(0));
      const evidence = new FormData();
      evidence.append("file", new File([bytes], "browser-after.png", { type: "image/png" }));
      evidence.append("workOrderId", ${JSON.stringify(workOrderId)});
      evidence.append("longitude", "121.4737");
      evidence.append("latitude", "31.23042");
      evidence.append("captureSource", "APP_CAMERA");
      const evidenceResponse = await fetch("/api/files/evidence", { method: "POST", body: evidence });
      const evidencePayload = await evidenceResponse.json();
      if (!evidenceResponse.ok || evidencePayload.code !== 0) throw new Error(evidencePayload.message || "证据上传失败");
      await requestJson(${JSON.stringify(`/api/work-orders/${workOrderId}/rectification`)}, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          note: "浏览器整改完成",
          evidenceFileIds: [evidencePayload.data.fileId],
          captureSource: "APP_CAMERA"
        })
      });
      return true;
    })()
  `);
  await browserLogin("operations", "operator01", "Operator01", "ops-citizen-reports");
  await evaluate(`
    (async () => {
      const response = await fetch(${JSON.stringify(`/api/work-orders/${workOrderId}/verify-evidence`)}, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "PASS",
          method: "PHOTO",
          comment: "已修复测试设施"
        })
      });
      const payload = await response.json();
      if (!response.ok || payload.code !== 0) throw new Error(payload.message || "整改验收失败");
      return true;
    })()
  `);
  await browserLogin("citizen", "browsercitizen", "Citizen01", "citizen-reports");
  await waitForExpression(`Boolean(document.querySelector(".app-shell.role-citizen [data-action=open-notifications] #notification-count:not(.hidden)"))`);
  await command("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await waitForExpression(`Boolean(document.querySelector(".citizen-record"))`);
  const wideReportCards = await evaluate(`(() => {
    const cards = [...document.querySelectorAll(".citizen-record")];
    return {
      count: cards.length,
      maxButtonFont: Math.max(...cards.map((card) => parseFloat(getComputedStyle(card.querySelector(".citizen-record-action")).fontSize))),
      allContained: cards.every((card) => {
        const cardBox = card.getBoundingClientRect();
        const button = card.querySelector(".citizen-record-action");
        const buttonBox = button.getBoundingClientRect();
        return buttonBox.left >= cardBox.left - 1 &&
          buttonBox.right <= cardBox.right + 1 &&
          card.scrollWidth <= card.clientWidth + 1 &&
          button.scrollWidth <= button.clientWidth + 1;
      })
    };
  })()`);
  if (!wideReportCards.count || !wideReportCards.allContained || wideReportCards.maxButtonFont > 14) {
    throw new Error(`Wide citizen report cards overflow: ${JSON.stringify(wideReportCards)}`);
  }
  await screenshot("16a-citizen-report-list-1600.png");
  await command("Emulation.setDeviceMetricsOverride", { width: 1024, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  const mediumReportCards = await evaluate(`[...document.querySelectorAll(".citizen-record")].every((card) => {
    const cardBox = card.getBoundingClientRect();
    const buttonBox = card.querySelector(".citizen-record-action").getBoundingClientRect();
    return buttonBox.left >= cardBox.left - 1 &&
      buttonBox.right <= cardBox.right + 1 &&
      card.scrollWidth <= card.clientWidth + 1;
  })`);
  if (!mediumReportCards) throw new Error("Citizen report cards overflow at 1024px.");
  await screenshot("16b-citizen-report-list-1024.png");
  await command("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector(".app-shell.role-citizen [data-action=open-notifications]").click()`);
  await waitForExpression(`Boolean(document.querySelector("[data-action=open-citizen-report]"))`);
  await evaluate(`document.querySelector("[data-action=open-citizen-report]").click()`);
  await waitForExpression(`document.querySelector(".citizen-timeline")?.textContent.includes("已修复测试设施") && document.body.innerText.includes("已办结") && !document.querySelector(".modal-backdrop")`);
  const citizenLayout = await evaluate(`({
    appShell: Boolean(document.querySelector(".app-shell.role-citizen")),
    topNavigation: Boolean(document.querySelector(".app-shell.role-citizen .sidebar .side-nav")),
    topbar: Boolean(document.querySelector(".app-shell.role-citizen .topbar")),
    navLabels: [...document.querySelectorAll(".app-shell.role-citizen .nav-link")].map((item) => item.textContent.trim()),
    hasRewardRoute: Boolean(document.querySelector('[data-route="citizen-rewards"]')),
    hasRewardText: document.body.innerText.includes("积分与兑换"),
    timelineCount: document.querySelectorAll(".citizen-timeline li").length,
    timelineHeadDisplay: getComputedStyle(document.querySelector(".citizen-timeline-head")).display,
    timelineFits: [...document.querySelectorAll(".citizen-timeline li")].every((item) => {
      const box = item.getBoundingClientRect();
      const time = item.querySelector("time")?.getBoundingClientRect();
      return !time || (time.left >= box.left - 1 && time.right <= box.right + 1);
    })
  })`);
  if (
    !citizenLayout.appShell ||
    !citizenLayout.topNavigation ||
    !citizenLayout.topbar ||
    citizenLayout.navLabels.length !== 2 ||
    citizenLayout.hasRewardRoute ||
    citizenLayout.hasRewardText ||
    citizenLayout.timelineCount < 4 ||
    citizenLayout.timelineHeadDisplay !== "grid" ||
    !citizenLayout.timelineFits
  ) {
    throw new Error(`Citizen workspace layout is inconsistent: ${JSON.stringify(citizenLayout)}`);
  }
  await screenshot("17-citizen-desktop.png");
  return citizenMobileFits;
}

try {
  await waitForUrl(`http://127.0.0.1:${debugPort}/json/version`);
  const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: "PUT",
    signal: AbortSignal.timeout(10000),
  });
  if (!targetResponse.ok) throw new Error("Could not open the browser test page.");
  const pageInfo = await targetResponse.json();

  socket = new WebSocket(pageInfo.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  socket.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (payload.method === "Runtime.exceptionThrown") console.error("Browser exception:", JSON.stringify(payload.params));
    if (!payload.id) return;
    const handler = pending.get(payload.id);
    if (!handler) return;
    pending.delete(payload.id);
    if (payload.error) handler.reject(new Error(payload.error.message));
    else handler.resolve(payload.result);
  };

  await command("Page.enable");
  await command("Runtime.enable");
  await command("Page.navigate", { url: baseUrl });
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await waitForExpression(
    `Boolean(document.querySelector("#auth-form")) || Boolean(document.querySelector(".startup-error-card"))`,
  );
  const startupFailure = await evaluate(
    `document.querySelector(".startup-error-card")?.innerText || ""`,
  );
  if (startupFailure) {
    throw new Error(`Frontend startup failed: ${startupFailure}`);
  }
  if (process.argv.includes("--citizen-only")) {
    console.log(JSON.stringify({ mobileFits: await checkCitizenBrowser(), reportFlow: true }));
  } else {



  const loginChecks = await evaluate(`({
    title: document.title,
    roles: [...document.querySelectorAll("[data-login-role]")].map((item) => item.textContent.trim()),
    authModes: [...document.querySelectorAll("[data-auth-mode]")].map((item) => item.textContent.trim()),
    roleCardsAligned: (() => {
      const tops = [...document.querySelectorAll(".role-choice")].map((item) => item.getBoundingClientRect().top);
      return tops.length === 4 && Math.abs(tops[0] - tops[1]) < 1 &&
        Math.abs(tops[2] - tops[3]) < 1 && tops[2] > tops[0];
    })(),
    captchaLoaded: Boolean(document.querySelector("#captcha-image")?.src.startsWith("data:image/svg+xml")),
    captchaId: document.querySelector("#captcha-image")?.dataset.captchaId || "",
    passwordPlaceholder: document.querySelector("#password")?.placeholder || "",
    passwordToggleHasIcon: Boolean(document.querySelector('[data-password-toggle="password"] svg')),
    passwordToggleText: document.querySelector('[data-password-toggle="password"]')?.textContent.trim() || "",
    passwordHiddenIconVisible: getComputedStyle(document.querySelector('[data-password-toggle="password"] .password-icon-hidden')).display !== "none",
    passwordVisibleIconHidden: getComputedStyle(document.querySelector('[data-password-toggle="password"] .password-icon-visible')).display === "none",
    demoCredentials: document.querySelector(".demo-credentials")?.textContent || "",
    hasLoginDescription: Boolean(document.querySelector(".login-form-head p")),
    rightHeadingSize: getComputedStyle(document.querySelector(".login-form-head h2")).fontSize,
    rightLabelSize: getComputedStyle(document.querySelector(".form-field > label")).fontSize,
    rightInputSize: getComputedStyle(document.querySelector("#username")).fontSize
  })`);
  if (loginChecks.roles.length !== 4) throw new Error("Expected 4 login identities.");
  if (!loginChecks.roleCardsAligned) throw new Error("Identity cards are not horizontally aligned.");
  if (!loginChecks.authModes.includes("登录") || !loginChecks.authModes.includes("注册")) {
    throw new Error("Login and registration tabs are missing.");
  }
  if (!loginChecks.captchaLoaded || !loginChecks.captchaId) {
    throw new Error("Server captcha image was not rendered.");
  }
  if (!loginChecks.passwordToggleHasIcon || loginChecks.passwordToggleText ||
      !loginChecks.passwordHiddenIconVisible || !loginChecks.passwordVisibleIconHidden) {
    throw new Error("Password visibility control should use an eye icon without text.");
  }
  if (!loginChecks.demoCredentials.includes("citizen01 / Citizen01")) {
    throw new Error("Citizen demo account is missing from login credentials.");
  }
  if (
    loginChecks.rightHeadingSize !== "28px" ||
    loginChecks.rightLabelSize !== "14px" ||
    loginChecks.rightInputSize !== "16px"
  ) {
    throw new Error(`Right-panel font scale is incorrect: ${JSON.stringify(loginChecks)}`);
  }
  if (loginChecks.hasLoginDescription) {
    throw new Error("Login description should be removed.");
  }
  await screenshot("01-login.png");
  await checkLoginLayout("login");
  await evaluate(`document.querySelector("#username").focus()`);
  await command("Input.dispatchKeyEvent", {type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9});
  await command("Input.dispatchKeyEvent", {type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9});
  if (!(await evaluate(`document.activeElement.id === "password"`))) throw new Error("Keyboard tab order is incorrect.");
  await evaluate(`document.querySelector('[data-password-toggle="password"]').click()`);
  if (!(await evaluate(`
    document.querySelector("#password").type === "text" &&
    document.querySelector('[data-password-toggle="password"]').dataset.visible === "true" &&
    getComputedStyle(document.querySelector('[data-password-toggle="password"] .password-icon-visible')).display !== "none" &&
    getComputedStyle(document.querySelector('[data-password-toggle="password"] .password-icon-hidden')).display === "none"
  `))) {
    throw new Error("Password visibility control failed.");
  }
  await evaluate(`document.querySelector('[data-password-toggle="password"]').click()`);

  const identityChecks = [];
  for (const [key, expectedRole, expectedHome, expectedNav, expectedPosition] of [
    ["leader", "leader", "#leader-dashboard", 3, null],
    ["ops", "operations", "#ops-dashboard", 6, null],
    ["field", "field", "#field-tasks", 3, "pilot"],
    ["rectifier", "field", "#field-tasks", 3, "rectifier"],
  ]) {
    await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
    await evaluate(`document.querySelector('[data-login-role="${expectedRole}"]').click()`);
    await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
    const account = {leader:["manager01","Manager01"], ops:["operator01","Operator01"], field:["field01","Field01"], rectifier:["rectifier01","Rectify01"]}[key];
    await evaluate(`
      document.querySelector("#username").value = ${JSON.stringify(account[0])};
      document.querySelector("#password").value = ${JSON.stringify(account[1])};
      const image = document.querySelector("#captcha-image");
      const svg = atob(image.src.split(",")[1]);
      document.querySelector("#captcha-input").value = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)].map((match) => match[1]).join("");
      document.querySelector("#auth-form").requestSubmit();
    `);
    await waitForExpression(`location.hash === ${JSON.stringify(expectedHome)} && Boolean(document.querySelector(".content"))`);
    const result = await evaluate(`({
      home: location.hash,
      role: JSON.parse(sessionStorage.getItem("kxza.session")).user.role,
      fieldPosition: JSON.parse(sessionStorage.getItem("kxza.session")).user.fieldPosition,
      navCount: document.querySelectorAll(".nav-link").length,
      hasWorkspaceGuide: Boolean(document.querySelector(".workspace-guide")),
      hasWorkspaceLabel: document.body.innerText.includes("工作区")
    })`);
    if (result.role !== expectedRole || result.home !== expectedHome || result.navCount !== expectedNav || result.fieldPosition !== expectedPosition || result.hasWorkspaceGuide || result.hasWorkspaceLabel) {
      throw new Error(`Classified login workspace routing failed: ${JSON.stringify(result)}`);
    }
    identityChecks.push(result);
    if (expectedPosition === "rectifier") {
      await evaluate(`location.hash = "field-route"`);
      await waitForExpression(`location.hash === "#field-tasks" && !document.querySelector(".route-workbench")`);
    }
    await evaluate(`fetch("/api/auth/logout", {method:"POST"}).then(() => sessionStorage.removeItem("kxza.session"))`);
    await command("Page.navigate", { url: baseUrl });
    await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  }

  await browserLogin("citizen", "citizen01", "Citizen01", "citizen-new");
  await waitForExpression(`Boolean(document.querySelector("[data-new-report] form"))`);
  const demoCitizenWorkspace = await evaluate(`({
    hash: location.hash,
    title: document.title,
    hasNewReport: Boolean(document.querySelector("[data-new-report] form"))
  })`);
  if (demoCitizenWorkspace.hash !== "#citizen-new" || !demoCitizenWorkspace.hasNewReport) {
    throw new Error(`Citizen demo login failed: ${JSON.stringify(demoCitizenWorkspace)}`);
  }
  await evaluate(`fetch("/api/auth/logout", {method:"POST"}).then(() => sessionStorage.removeItem("kxza.session"))`);
  await command("Page.navigate", { url: baseUrl });
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);



  await evaluate(`document.querySelector('[data-auth-mode="register"]').click()`);
  await sleep(500);
  const registerUiChecks = await evaluate(`({
    title: document.title,
    roleCount: document.querySelectorAll("[data-login-role]").length,
    hasName: Boolean(document.querySelector("#name")),
    hasConfirmPassword: Boolean(document.querySelector("#confirm-password")),
    hasFieldPosition: Boolean(document.querySelector("#field-position")),
    fieldPositionValue: document.querySelector("#field-position")?.value ?? "missing",
    fieldPositionPlaceholder: document.querySelector("#field-position option[value='']")?.textContent.trim() || "",
    hasDepartment: Boolean(document.querySelector("#department")),
    hasRegistrationCode: Boolean(document.querySelector("#registration-code")),
    confirmPasswordToggleHasIcon: Boolean(document.querySelector('[data-password-toggle="confirm-password"] svg')),
    submitText: document.querySelector("#auth-form button[type='submit']")?.textContent || ""
  })`);
  if (
    registerUiChecks.roleCount !== 4 ||
    !registerUiChecks.hasName ||
    !registerUiChecks.hasConfirmPassword ||
    !registerUiChecks.hasFieldPosition ||
    registerUiChecks.fieldPositionValue !== "" ||
    registerUiChecks.fieldPositionPlaceholder !== "请选择身份" ||
    registerUiChecks.hasDepartment ||
    !registerUiChecks.hasRegistrationCode ||
    !registerUiChecks.confirmPasswordToggleHasIcon ||
    !registerUiChecks.submitText.includes("注 册")
  ) {
    throw new Error("Registration interface is incomplete.");
  }
  await screenshot("01a-field-register-default.png");

  await evaluate(`document.querySelector('[data-login-role="citizen"]').click()`);
  await sleep(250);
  const citizenRegisterUi = await evaluate(`({
    hasName: Boolean(document.querySelector("#name")),
    hasDepartment: Boolean(document.querySelector("#department")),
    hasFieldPosition: Boolean(document.querySelector("#field-position")),
    hasRegistrationCode: Boolean(document.querySelector("#registration-code")),
    hasConfirmPassword: Boolean(document.querySelector("#confirm-password"))
  })`);
  if (
    citizenRegisterUi.hasName ||
    citizenRegisterUi.hasDepartment ||
    citizenRegisterUi.hasFieldPosition ||
    citizenRegisterUi.hasRegistrationCode ||
    !citizenRegisterUi.hasConfirmPassword
  ) {
    throw new Error(`Citizen registration fields are incorrect: ${JSON.stringify(citizenRegisterUi)}`);
  }
  await screenshot("01c-citizen-register.png");

  await evaluate(`document.querySelector('[data-login-role="field"]').click()`);
  await sleep(250);
  await evaluate(`
    (() => {
      const select = document.querySelector("#field-position");
      select.value = "rectifier";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()
  `);
  await sleep(250);
  const rectifierRegisterUi = await evaluate(`({
    departmentElement: document.querySelector("#department")?.tagName || "",
    options: [...document.querySelectorAll("#department option")].map((item) => item.value).filter(Boolean)
  })`);
  if (
    rectifierRegisterUi.departmentElement !== "SELECT" ||
    rectifierRegisterUi.options.length !== 6 ||
    rectifierRegisterUi.options.includes("现场执行组") ||
    rectifierRegisterUi.options.includes("市政巡检运营组")
  ) {
    throw new Error(
      `Rectifier department options are incorrect: ${JSON.stringify(rectifierRegisterUi)}`,
    );
  }
  await screenshot("01b-register.png");
  await checkLoginLayout("register");

  await evaluate(`
    (async () => {
      const image = document.querySelector("#captcha-image");
      const svg = atob(image.src.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<])<\\/text>/g)]
        .map((match) => match[1])
        .join("");
      document.querySelector("#name").value = "界面整改员";
      document.querySelector("#registration-code").value = "BrowserSmokeStaff01";
      document.querySelector("#department").value = "市政设施部门";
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
    role: JSON.parse(sessionStorage.getItem("kxza.session") || "{}").user?.role || "",
    fieldPosition: JSON.parse(sessionStorage.getItem("kxza.session") || "{}").user?.fieldPosition || "",
    navCount: document.querySelectorAll(".nav-link").length,
    navLabels: [...document.querySelectorAll(".nav-link")].map((item) => item.textContent.trim())
  })`);
  if (
    registerSubmitChecks.hash !== "#field-tasks" ||
    registerSubmitChecks.role !== "field" ||
    registerSubmitChecks.fieldPosition !== "rectifier" ||
    registerSubmitChecks.navCount !== 3 ||
    !registerSubmitChecks.navLabels.some((item) => item.includes("我的整改"))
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

  await evaluate(`document.querySelector('[data-action="open-audit-logs"]').click()`);
  await sleep(450);
  const auditWindowChecks = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
    hasSearch: Boolean(document.querySelector("#audit-search")),
    hasBackup: Boolean(document.querySelector('[data-action="create-backup"]')),
    logCount: document.querySelectorAll(".audit-log-item").length
  })`);
  if (
    !auditWindowChecks.title.includes("审计日志") ||
    !auditWindowChecks.hasSearch ||
    !auditWindowChecks.hasBackup ||
    auditWindowChecks.logCount < 1
  ) {
    throw new Error(`Audit window is incomplete: ${JSON.stringify(auditWindowChecks)}`);
  }
  await evaluate(`
    (() => {
      const input = document.querySelector("#audit-search");
      input.value = "auth.login";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()
  `);
  const auditSearchMatches = await evaluate(
    `[...document.querySelectorAll(".audit-log-item")].filter((item) => !item.classList.contains("hidden")).length`,
  );
  if (auditSearchMatches < 1) {
    throw new Error("Audit search did not find auth.login records.");
  }
  await evaluate(`document.querySelector('[data-action="create-backup"]').click()`);
  await sleep(500);
  const backupToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!backupToast.includes("数据库备份已生成")) {
    throw new Error("Database backup action did not complete.");
  }
  await screenshot("02b-leader-audit.png");
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);

  await evaluate(`document.querySelector('[data-action="open-notifications"]').click()`);
  await sleep(350);
  const notificationWindowChecks = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
    hasList: Boolean(document.querySelector("#modal-root .notification-list"))
  })`);
  if (
    !notificationWindowChecks.title.includes("通知中心") ||
    !notificationWindowChecks.hasList
  ) {
    throw new Error(
      `Notification window is incomplete: ${JSON.stringify(notificationWindowChecks)}`,
    );
  }
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);

  await evaluate(`document.querySelector('[data-action="export-report"]').click()`);
  await sleep(250);
  const exportWindowChecks = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
    hasEventName: Boolean(document.querySelector('#export-form input[name="eventName"]')),
    hasFixedFolder: Boolean(document.querySelector('#export-form input[name="folder"]')),
    hasManualFileName: Boolean(document.querySelector('#export-form input[name="fileName"]')),
    hasExcelPreview: document.querySelector("#export-file-name")?.textContent.endsWith(".xls") || false,
    rootText: document.querySelector("#modal-root .page-note")?.textContent || ""
  })`);
  if (
    !exportWindowChecks.title.includes("导出治理日报") ||
    !exportWindowChecks.hasEventName ||
    exportWindowChecks.hasFixedFolder ||
    exportWindowChecks.hasManualFileName ||
    !exportWindowChecks.hasExcelPreview ||
    !exportWindowChecks.rootText.includes("系统文件保存窗口")
  ) {
    const exportDiagnostics = await evaluate(`({
      buttonExists: Boolean(document.querySelector('[data-action="export-report"]')),
      modalText: document.querySelector("#modal-root")?.innerText || "",
      toastText: [...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")
    })`);
    throw new Error(
      `Export settings window is incomplete: ${JSON.stringify({
        ...exportWindowChecks,
        ...exportDiagnostics,
      })}`,
    );
  }
  await screenshot("02c-export-settings.png");
  await evaluate(`
    (() => {
      Object.defineProperty(window, "showSaveFilePicker", {
        configurable: true,
        value: async (options) => ({
          name: options.suggestedName,
          createWritable: async () => ({
            write: async (blob) => { window.__savedExportBlob = blob; },
            close: async () => {},
          }),
        }),
      });
      return true;
    })()
  `);
  await evaluate(`
    (() => {
      const form = document.querySelector("#export-form");
      form.elements.eventName.value = "治理日报测试";
      form.elements.eventName.dispatchEvent(new Event("input", { bubbles: true }));
      form.requestSubmit();
    })()
  `);
  await waitForExpression(
    `[...document.querySelectorAll(".toast")].some((item) => item.textContent.includes("Excel 已保存") && item.textContent.includes("治理日报测试.xls"))`,
  );
  const exportReportToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!exportReportToast.includes("治理日报测试.xls")) {
    throw new Error("Leader report export did not complete.");
  }
  const leaderExcelCheck = await evaluate(`(async () => ({
    size: window.__savedExportBlob?.size || 0,
    type: window.__savedExportBlob?.type || "",
    text: window.__savedExportBlob ? await window.__savedExportBlob.text() : ""
  }))()`);
  if (
    leaderExcelCheck.size < 500 ||
    !leaderExcelCheck.type.includes("application/vnd.ms-excel") ||
    !leaderExcelCheck.text.includes("<Workbook")
  ) {
    throw new Error(`Leader Excel payload is invalid: ${JSON.stringify({
      size: leaderExcelCheck.size,
      type: leaderExcelCheck.type,
    })}`);
  }
  await evaluate(`document.querySelector("#toast-root").replaceChildren()`);
  await evaluate(`document.querySelector('[data-action="export-report"]').click()`);
  await waitForExpression(`Boolean(document.querySelector("#export-form"))`);
  await evaluate(`
    (() => {
      window.__savedExportBlob = null;
      Object.defineProperty(window, "showSaveFilePicker", {
        configurable: true,
        value: async () => {
          throw new DOMException("用户取消", "AbortError");
        },
      });
      const form = document.querySelector("#export-form");
      form.elements.eventName.value = "取消导出测试";
      form.requestSubmit();
      return true;
    })()
  `);
  await waitForExpression(`[...document.querySelectorAll(".toast")].some((item) => item.textContent.includes("已取消导出"))`);
  const cancelledExportChecks = await evaluate(`({
    hasFilePayload: Boolean(window.__savedExportBlob),
    hasError: [...document.querySelectorAll(".toast.error")].some((item) => item.textContent.includes("导出失败")),
    modalStillOpen: Boolean(document.querySelector("#export-form"))
  })`);
  if (cancelledExportChecks.hasFilePayload || cancelledExportChecks.hasError || !cancelledExportChecks.modalStillOpen) {
    throw new Error(`Cancelled export created an invalid state: ${JSON.stringify(cancelledExportChecks)}`);
  }
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);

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
  await sleep(350);
  const riskModalChecks = await evaluate(`({
    hasEvidencePanel: Boolean(document.querySelector(".leader-detail-modal .risk-evidence-panel")),
    hasEvidenceState: Boolean(document.querySelector(".leader-detail-modal .evidence-empty, .leader-detail-modal .evidence-file-grid")),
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
  await sleep(350);
  const approvalModalChecks = await evaluate(`({
    evidencePanels: document.querySelectorAll(".leader-detail-modal .approval-evidence-panel").length,
    detailRows: document.querySelectorAll(".leader-detail-modal .detail-row").length,
    hasComment: Boolean(document.querySelector(".leader-detail-modal #approval-comment"))
  })`);
  if (approvalModalChecks.evidencePanels !== 2 || approvalModalChecks.detailRows < 4 || !approvalModalChecks.hasComment) {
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
  const mapDashboardChecks = await evaluate(`(() => {
    const taskCard = document.querySelector(".ops-dashboard-grid > .card");
    const mapCard = document.querySelector(".ops-dashboard-grid .map-card");
    const pins = [...document.querySelectorAll(".map-event-pin")];
    return {
      taskWidth: taskCard?.getBoundingClientRect().width || 0,
      mapWidth: mapCard?.getBoundingClientRect().width || 0,
      pinCount: pins.length,
      pinColors: [...new Set(pins.map((pin) => [...pin.classList].find((name) => /^s[0-3]$/.test(name))))]
    };
  })()`);
  if (
    mapDashboardChecks.mapWidth <= mapDashboardChecks.taskWidth ||
    mapDashboardChecks.pinCount < 4 ||
    mapDashboardChecks.pinColors.length !== 4
  ) {
    throw new Error(`Dashboard map layout or marker colors are invalid: ${JSON.stringify(mapDashboardChecks)}`);
  }
  await evaluate(`document.querySelector(".map-event-pin").click()`);
  await waitForExpression(`Boolean(document.querySelector("#modal-root .modal"))`);
  const mapDetailChecks = await evaluate(`(() => {
    const modal = document.querySelector("#modal-root .modal");
    return {
      visible: Boolean(modal),
      text: modal?.innerText || "",
      centered: (() => {
        const rect = modal?.getBoundingClientRect();
        return Boolean(rect && Math.abs((rect.left + rect.right) / 2 - innerWidth / 2) < 3);
      })()
    };
  })()`);
  if (
    !mapDetailChecks.visible ||
    !mapDetailChecks.centered ||
    !mapDetailChecks.text.includes("最初预警时间")
  ) {
    throw new Error(`Map event detail is missing: ${JSON.stringify(mapDetailChecks)}`);
  }
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
  await evaluate(`document.querySelector('[data-action="open-dispatched-task"]').click()`);
  await waitForExpression(`Boolean(document.querySelector("#modal-root [data-action='urge-dispatched-task']"))`);
  const listDetailChecks = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent.trim() || "",
    text: document.querySelector("#modal-root .modal")?.innerText || "",
    eventId: document.querySelector("#modal-root [data-action='urge-dispatched-task']")?.dataset.eventId || ""
  })`);
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
  await evaluate(`
    (() => {
      const pin = document.querySelector('[data-map-event="${listDetailChecks.eventId}"]');
      pin?.click();
      return Boolean(pin);
    })()
  `);
  await waitForExpression(`Boolean(document.querySelector("#modal-root [data-action='urge-dispatched-task']"))`);
  const sameMapDetail = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent.trim() || "",
    text: document.querySelector("#modal-root .modal")?.innerText || "",
    eventId: document.querySelector("#modal-root [data-action='urge-dispatched-task']")?.dataset.eventId || ""
  })`);
  if (
    !listDetailChecks.text.includes("最初预警时间") ||
    listDetailChecks.title !== sameMapDetail.title ||
    listDetailChecks.eventId !== sameMapDetail.eventId
  ) {
    throw new Error(`Task list and map detail are inconsistent: ${JSON.stringify({
      listDetailChecks,
      sameMapDetail,
    })}`);
  }
  await evaluate(`document.querySelector("#modal-root [data-action='urge-dispatched-task']").click()`);
  await waitForExpression(`[...document.querySelectorAll(".toast")].some((item) => item.textContent.includes("催促已发送"))`);
  await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
  await screenshot("03-operations-dashboard.png");

  const navHoverState = await evaluate(`
    (() => {
      const item = [...document.querySelectorAll("[data-nav-item].has-children")]
        .find((node) => node.textContent.includes("巡检任务"));
      item?.querySelector("[data-nav-menu-toggle]")?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      return {
        exists: Boolean(item),
        open: item?.classList.contains("menu-open") || false,
        optionCount: item?.querySelectorAll(".nav-dropdown [data-route]").length || 0
      };
    })()
  `);
  if (!navHoverState.exists || !navHoverState.open || navHoverState.optionCount < 3) {
    throw new Error(`Hover navigation dropdown failed: ${JSON.stringify(navHoverState)}`);
  }
  await sleep(220);
  await screenshot("03a-navigation-dropdown.png");
  await evaluate(`
    (() => {
      const item = [...document.querySelectorAll("[data-nav-item].has-children")]
        .find((node) => node.textContent.includes("巡检任务"));
      item?.querySelector('.nav-dropdown [data-route="ops-events"]')?.click();
    })()
  `);
  await waitForExpression(`location.hash === "#ops-events" && [...document.querySelectorAll(".nav-link.active")].some((item) => item.textContent.includes("巡检任务"))`);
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
  await sleep(2200);
  const verificationUiChecks = await evaluate(`({
    title: document.title,
    hasTaskPicker: Boolean(document.querySelector("[data-verification-select]")),
    optionCount: document.querySelectorAll("[data-verification-select] option").length,
    hasOriginalEvidence: document.body.innerText.includes("原始问题证据"),
    hasRectificationEvidence: document.body.innerText.includes("部门整改后证据"),
    hasUavRecheckOption: document.body.innerText.includes("转无人机复检"),
    hasConfirmation: document.body.innerText.includes("确认整改到位并通过验收"),
    detailText: document.querySelector("#verification-detail")?.innerText || ""
  })`);
  if (
    !verificationUiChecks.hasTaskPicker ||
    verificationUiChecks.optionCount < 1 ||
    !verificationUiChecks.hasOriginalEvidence ||
    !verificationUiChecks.hasRectificationEvidence ||
    !verificationUiChecks.hasUavRecheckOption ||
    !verificationUiChecks.hasConfirmation
  ) {
    throw new Error(`Dynamic verification UI is incorrect: ${JSON.stringify(verificationUiChecks)}`);
  }
  await evaluate(`document.querySelector('[data-action="submit-management-verification"]').click()`);
  await sleep(600);
  const managementVerificationToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!managementVerificationToast.includes("验收通过")) {
    throw new Error("Management confirmation action did not return the expected result.");
  }
  await screenshot("09-verification.png");

  await browserLogin("field", "field01", "Field01", "field-tasks");
  const pilotNavHover = await evaluate(`
    (() => {
      const item = [...document.querySelectorAll("[data-nav-item].has-children")]
        .find((node) => node.textContent.includes("航线与执行"));
      item?.querySelector("[data-nav-menu-toggle]")?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
      return {
        open: item?.classList.contains("menu-open") || false,
        labels: [...(item?.querySelectorAll(".nav-dropdown-item span") || [])].map((node) => node.textContent.trim())
      };
    })()
  `);
  if (!pilotNavHover.open || !pilotNavHover.labels.includes("航线设计") || !pilotNavHover.labels.includes("飞行执行")) {
    throw new Error(`Pilot hover navigation failed: ${JSON.stringify(pilotNavHover)}`);
  }
  const selectedRouteTask = await evaluate(`(() => {
    const card = [...document.querySelectorAll("[data-task-id]")]
      .find((item) => item.innerText.includes("暴雨预警排水口核验"));
    const button = card?.querySelector('[data-route="field-route"]');
    button?.click();
    return { id: card?.dataset.taskId || "", clicked: Boolean(button) };
  })()`);
  if (!selectedRouteTask.clicked || selectedRouteTask.id !== "TASK-1207-002") {
    throw new Error(`Could not open the selected task route: ${JSON.stringify(selectedRouteTask)}`);
  }
  await waitForExpression(`location.hash === "#field-route" && document.querySelector(".mission-summary h3")?.textContent.includes("暴雨预警排水口核验")`);
  const fieldChecks = await evaluate(`({
    title: document.title,
    hasWorkbench: Boolean(document.querySelector(".route-workbench")),
    footerVisible: (() => { const footer = document.querySelector(".route-footer"); const rect = footer?.getBoundingClientRect(); return Boolean(rect && rect.top < innerHeight && rect.bottom <= innerHeight + 1); })(),
    waypointCount: document.querySelector("#waypoint-count")?.textContent || "",
    hasRoiList: document.body.innerText.includes("ROI 列表"),
    roiFocused: document.querySelector(".route-focus-map")?.dataset.roiFocus === "true",
    roiShapeCount: document.querySelectorAll(".route-roi-shape").length,
    hasGeometryWarning: Boolean(document.querySelector(".route-map-notice")),
    hasValidationRules: document.querySelector(".route-validation-rules")?.innerText.includes("2–120") || false,
    taskPackage: document.querySelector(".mission-summary h3")?.textContent || "",
    roiListText: document.querySelector(".roi-route-list")?.innerText || "",
    headingSize: getComputedStyle(document.querySelector(".page-head h1")).fontSize,
    navFontSize: getComputedStyle(document.querySelector(".nav-link")).fontSize
  })`);
  if (
    !fieldChecks.hasWorkbench ||
    !fieldChecks.footerVisible ||
    !fieldChecks.hasRoiList ||
    !fieldChecks.roiFocused ||
    fieldChecks.roiShapeCount < 1 ||
    fieldChecks.hasGeometryWarning ||
    !fieldChecks.hasValidationRules ||
    !fieldChecks.taskPackage.includes("暴雨预警排水口核验") ||
    !fieldChecks.roiListText.includes("ROI-DRAIN-03") ||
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
  if (!routeSaveToast.includes("航线草稿") || !routeSaveToast.includes("基础校验通过")) {
    throw new Error("Route draft was not saved through the backend API.");
  }
  await evaluate(`document.querySelector('[data-action="validate-route"]').click()`);
  await sleep(500);
  const routeValidationToast = await evaluate(
    `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
  );
  if (!routeValidationToast.includes("基础校验通过")) {
    throw new Error(`Route draft basic validation did not pass: ${routeValidationToast}`);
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
    field: ["field-tasks", "field-flight", "field-records"],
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
      if (page === "ops-review") {
        await evaluate(`document.querySelector('[data-action="open-event"]').click()`);
        await waitForExpression(`Boolean(document.querySelector(".event-review-modal"))`);
        const eventModalFonts = await evaluate(`({
          title: parseFloat(getComputedStyle(document.querySelector(".event-review-modal .event-review-title")).fontSize),
          detail: parseFloat(getComputedStyle(document.querySelector(".event-review-modal .detail-row")).fontSize),
          note: parseFloat(getComputedStyle(document.querySelector(".event-review-modal .page-note")).fontSize)
        })`);
        if (eventModalFonts.title < 19 || eventModalFonts.detail < 15 || eventModalFonts.note < 14) {
          throw new Error(`Event review modal typography is too small: ${JSON.stringify(eventModalFonts)}`);
        }
        await screenshot("09a-event-review-modal.png");
        await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
      }
      if (page === "ops-workorders") {
        const differenceBoxRemoved = await evaluate(
          `!document.body.innerText.includes("与巡检任务的区别") && !document.querySelector("#modal-root .page-note")`,
        );
        if (!differenceBoxRemoved) {
          throw new Error("Work-order distinction box should be removed.");
        }
      }
      if (page === "ops-tasks") {
        await evaluate(`document.querySelector('[data-action="view-task"]').click()`);
        await sleep(300);
        const taskDetailWindow = await evaluate(
          `document.querySelector("#modal-root .modal-head h3")?.textContent || ""`,
        );
        if (!taskDetailWindow.includes("巡检任务详情")) {
          throw new Error("Task detail window did not open.");
        }
        const taskHandoff = await evaluate(`document.querySelector("#modal-root .handoff-strip")?.innerText || ""`);
        if (!taskHandoff.includes("当前负责人") || !taskHandoff.includes("待办动作") || !taskHandoff.includes("下一接收人")) throw new Error("Task handoff is missing.");
        await screenshot("10-task-detail.png");
        await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);

        await evaluate(`document.querySelector('[data-action="create-task"]').click()`);
        await sleep(250);
        await evaluate(`
          (() => {
            const form = document.querySelector("#task-form");
            form.elements.title.value = "浏览器接单测试任务";
            form.elements.priority.value = "S2";
            form.elements.type.value = "人工补录";
            form.elements.region.value = "接单测试片区";
            const deadline = new Date();
            deadline.setDate(deadline.getDate() + 1);
            form.elements.deadlineDate.value = deadline.toISOString().slice(0, 10);
            form.elements.deadlineHour.value = "12";
            form.querySelectorAll('input[name="roiIds"]').forEach((input, index) => {
              input.checked = index === 0;
            });
            form.elements.requirement.value = "验证运营统一下发与飞手接单流程";
            form.requestSubmit();
          })()
        `);
        await sleep(900);
        const dispatchButtonReady = await evaluate(`
          (() => {
            const row = [...document.querySelectorAll("#app tr")]
              .find((item) => item.innerText.includes("浏览器接单测试任务"));
            const button = row?.querySelector('[data-action="send-task"]');
            if (!button || button.disabled) return false;
            button.click();
            return true;
          })()
        `);
        if (!dispatchButtonReady) {
          throw new Error("Created inspection task could not be dispatched.");
        }
        await sleep(700);
        const dispatchedState = await evaluate(`
          [...document.querySelectorAll("#app tr")]
            .find((item) => item.innerText.includes("浏览器接单测试任务"))?.innerText || ""
        `);
        if (!dispatchedState.includes("待接单")) {
          throw new Error("Dispatched task did not enter the field task pool.");
        }
      }
      if (page === "ops-workorders") {
        await evaluate(`document.querySelector('[data-action="dispatch-workorder"]').click()`);
        await sleep(250);
        const dispatchWindowTitle = await evaluate(
          `document.querySelector("#modal-root .modal-head h3")?.textContent || ""`,
        );
        if (!dispatchWindowTitle.includes("新建整改派单")) {
          throw new Error("Work order dispatch window did not open.");
        }
        await screenshot("11-dispatch-workorder.png");
        await evaluate(`
          (() => {
            const form = document.querySelector("#work-order-form");
            form.elements.title.value = "浏览器测试整改派单";
            form.elements.department.value = "市政设施部门";
            form.elements.owner.value = "测试整改员";
            const deadline = new Date();
            deadline.setDate(deadline.getDate() + 1);
            form.elements.deadlineDate.value = deadline.toISOString().slice(0, 10);
            form.elements.deadlineHour.value = "18";
            form.requestSubmit();
          })()
        `);
        await sleep(900);
        const workOrderCreated = await evaluate(
          `!document.querySelector("#work-order-form") && document.body.innerText.includes("浏览器测试整改派单")`,
        );
        if (!workOrderCreated) {
          throw new Error("Work order dispatch form did not create a persisted work order.");
        }
        await evaluate(`document.querySelector('[data-action="view-workorder"][data-id="WO-1207-004"]').click()`);
        await sleep(350);
        const workOrderWindow = await evaluate(`({
          title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
          hasEvidenceSection: Boolean(document.querySelector("#modal-root .evidence-empty, #modal-root .evidence-file-grid")),
          emptySections: document.querySelectorAll("#modal-root .evidence-empty").length
          ,handoff: document.querySelector("#modal-root .handoff-strip")?.innerText || ""
        })`);
        if (
          !workOrderWindow.title.includes("工单详情与证据") ||
          !workOrderWindow.hasEvidenceSection ||
          !workOrderWindow.handoff.includes("当前负责人") ||
          workOrderWindow.emptySections < 2
        ) {
          throw new Error(`Work order detail window is incomplete: ${JSON.stringify(workOrderWindow)}`);
        }
        await screenshot("11b-workorder-empty.png");
        await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
      }
      if (page === "field-tasks") {
        const claimableButtonExists = await evaluate(`
          (() => {
            const card = [...document.querySelectorAll(".task-card")]
              .find((item) => item.innerText.includes("浏览器接单测试任务"));
            return Boolean(card?.querySelector('[data-action="claim-task"]'));
          })()
        `);
        if (!claimableButtonExists) {
          throw new Error("Field user did not see the claim action for the task pool.");
        }
        await evaluate(`
          [...document.querySelectorAll(".task-card")]
            .find((item) => item.innerText.includes("浏览器接单测试任务"))
            ?.querySelector('[data-action="claim-task"]')
            ?.click()
        `);
        await sleep(700);
        const claimToast = await evaluate(
          `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
        );
        if (!claimToast.includes("任务已接单")) {
          throw new Error("Field task claim did not complete.");
        }
        await evaluate(`document.querySelector('[data-action="open-notifications"]').click()`);
        await sleep(350);
        const unreadBefore = await evaluate(
          `document.querySelectorAll("#modal-root .notification-item.unread").length`,
        );
        if (unreadBefore < 1) {
          throw new Error("Field notification center did not show the new work order notice.");
        }
        await screenshot("12-notification-center.png");
        await evaluate(`document.querySelector('[data-action="read-notification"]').click()`);
        await sleep(600);
        const unreadAfter = await evaluate(
          `document.querySelectorAll("#modal-root .notification-item.unread").length`,
        );
        if (unreadAfter >= unreadBefore) {
          throw new Error("Notification was not marked as read.");
        }
        await evaluate(`document.querySelector("#modal-root [data-modal-close]").click()`);
      }
      if (page === "field-records") {
        await evaluate(`document.querySelector('[data-action="export-flight-record"]').click()`);
        await sleep(250);
        const recordExportWindow = await evaluate(`({
          title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
          hasEventName: Boolean(document.querySelector('#export-form input[name="eventName"]')),
          hasFixedFolder: Boolean(document.querySelector('#export-form input[name="folder"]')),
          hasExcelPreview: document.querySelector("#export-file-name")?.textContent.endsWith(".xls") || false
        })`);
        if (
          !recordExportWindow.title.includes("导出执行记录") ||
          !recordExportWindow.hasEventName ||
          recordExportWindow.hasFixedFolder ||
          !recordExportWindow.hasExcelPreview
        ) {
          throw new Error(
            `Record export window is incomplete: ${JSON.stringify(recordExportWindow)}`,
          );
        }
        await evaluate(`
          (() => {
            Object.defineProperty(window, "showSaveFilePicker", {
              configurable: true,
              value: async (options) => ({
                name: options.suggestedName,
                createWritable: async () => ({
                  write: async (blob) => { window.__savedRecordExportBlob = blob; },
                  close: async () => {},
                }),
              }),
            });
            return true;
          })()
        `);
        await evaluate(`
          (() => {
            const form = document.querySelector("#export-form");
            form.elements.eventName.value = "执行记录测试";
            form.elements.eventName.dispatchEvent(new Event("input", { bubbles: true }));
            form.requestSubmit();
          })()
        `);
        await waitForExpression(
          `[...document.querySelectorAll(".toast")].some((item) => item.textContent.includes("Excel 已保存") && item.textContent.includes("执行记录测试.xls"))`,
        );
        const exportRecordToast = await evaluate(
          `[...document.querySelectorAll(".toast")].map((item) => item.textContent).join(" ")`,
        );
        if (!exportRecordToast.includes("执行记录测试.xls")) {
          throw new Error("Flight record export did not complete.");
        }
        const recordExcelCheck = await evaluate(`(async () => ({
          size: window.__savedRecordExportBlob?.size || 0,
          type: window.__savedRecordExportBlob?.type || "",
          text: window.__savedRecordExportBlob ? await window.__savedRecordExportBlob.text() : ""
        }))()`);
        if (
          recordExcelCheck.size < 500 ||
          !recordExcelCheck.type.includes("application/vnd.ms-excel") ||
          !recordExcelCheck.text.includes("架次编号")
        ) {
          throw new Error(`Flight Excel payload is invalid: ${JSON.stringify({
            size: recordExcelCheck.size,
            type: recordExcelCheck.type,
          })}`);
        }
      }
      routeChecks.push(`${role}/${page}`);
    }
  }

  await browserLogin("field", "rectifier01", "Rectify01", "field-tasks");
  const rectifierWorkspaceChecks = await evaluate(`({
    navCount: document.querySelectorAll(".nav-link").length,
    navLabels: [...document.querySelectorAll(".nav-link")].map((item) => item.textContent.trim()),
    roleBadge: document.querySelector(".role-badge")?.textContent.trim() || "",
    hasRoutePage: document.body.innerText.includes("航线设计工作台"),
    taskText: document.body.innerText
  })`);
  if (
    rectifierWorkspaceChecks.navCount !== 3 ||
    !rectifierWorkspaceChecks.navLabels.some((item) => item.includes("我的整改")) ||
    !rectifierWorkspaceChecks.navLabels.some((item) => item.includes("处置记录")) ||
    !rectifierWorkspaceChecks.roleBadge.includes("部门整改人员") ||
    rectifierWorkspaceChecks.hasRoutePage ||
    !rectifierWorkspaceChecks.taskText.includes("复位东南角井盖")
  ) {
    throw new Error(
      `Rectifier workspace boundary is incorrect: ${JSON.stringify(rectifierWorkspaceChecks)}`,
    );
  }
  await evaluate(`document.querySelector('[data-route="field-rectify"]').click()`);
  await waitForExpression(`location.hash === "#field-rectify" && Boolean(document.querySelector("[data-rectification-task-select]"))`);
  const rectificationSelectionGate = await evaluate(`({
    selectedValue: document.querySelector("[data-rectification-task-select]")?.value || "",
    hasEmptyInstruction: document.body.innerText.includes("尚未选择整改任务"),
    hasUploadButton: Boolean(document.querySelector('[data-action="open-rectification"]'))
  })`);
  if (
    rectificationSelectionGate.selectedValue ||
    !rectificationSelectionGate.hasEmptyInstruction ||
    rectificationSelectionGate.hasUploadButton
  ) {
    throw new Error(`Rectification task selection gate is invalid: ${JSON.stringify(rectificationSelectionGate)}`);
  }
  await screenshot("14a-rectification-task-selection.png");
  await evaluate(`document.querySelector('[data-route="field-tasks"]').click()`);
  await waitForExpression(`location.hash === "#field-tasks" && Boolean(document.querySelector('.task-card[data-task-id="WO-1207-004"]'))`);

  await evaluate(`
    (async () => {
      const svg = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">',
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">',
        '<stop stop-color="#b8d8e6"/><stop offset="1" stop-color="#d9eadf"/>',
        '</linearGradient></defs>',
        '<rect width="640" height="360" fill="url(#g)"/>',
        '<text x="320" y="170" text-anchor="middle" font-size="28" fill="#0b4f86">部门整改现场证据</text>',
        '</svg>',
      ].join("");
      const form = new FormData();
      form.append("file", new Blob([svg], { type: "image/svg+xml" }), "department-evidence.svg");
      form.append("workOrderId", "WO-1207-004");
      form.append("capturedAt", new Date().toISOString());
      form.append("captureSource", "APP_CAMERA");
      const uploadResponse = await fetch("/api/files/evidence", {
        method: "POST",
        body: form,
      });
      const uploadPayload = await uploadResponse.json();
      if (!uploadResponse.ok || uploadPayload.code !== 0) {
        throw new Error(uploadPayload.message || "Department evidence upload failed");
      }
      const rectificationResponse = await fetch(
        "/api/work-orders/WO-1207-004/rectification",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            note: "部门整改人员已修复井盖并完成现场检查",
            evidenceFileIds: [uploadPayload.data.fileId],
            captureSource: "APP_CAMERA"
          })
        }
      );
      const rectificationPayload = await rectificationResponse.json();
      if (!rectificationResponse.ok || rectificationPayload.code !== 0) {
        throw new Error(rectificationPayload.message || "Rectification submission failed");
      }
    })()
  `);
  await evaluate(`
    (() => {
      const card = [...document.querySelectorAll(".task-card")]
        .find((item) => item.dataset.taskId === "WO-1207-004");
      card?.querySelector('[data-route="field-rectify"]')?.click();
    })()
  `);
  await sleep(500);
  const rectifierPageChecks = await evaluate(`({
    hash: location.hash,
    title: document.title,
    hasWorkOrder: document.body.innerText.includes("WO-1207-004"),
    hasTaskSelect: Boolean(document.querySelector("[data-rectification-task-select]")),
    selectedTask: document.querySelector("[data-rectification-task-select]")?.value || "",
    submitDisabled: document.querySelector('[data-action="open-rectification"]')?.disabled,
    submitOutsideCard: document.querySelector('[data-action="open-rectification"]')?.closest(".card") === null,
    nextOwner: document.querySelector(".handoff-strip")?.innerText || "",
    hasAppCamera: document.body.innerText.includes("必须使用 App 相机现场拍摄"),
    hasPhotoVerification: document.body.innerText.includes("业务运营现场照片初验"),
    hasAutomaticUavRecheck: document.body.innerText.includes("自动生成同点位复检任务")
  })`);
  if (
    rectifierPageChecks.hash !== "#field-rectify" ||
    !rectifierPageChecks.title.includes("整改反馈") ||
    !rectifierPageChecks.hasWorkOrder ||
    !rectifierPageChecks.hasTaskSelect ||
    rectifierPageChecks.selectedTask !== "WO-1207-004" ||
    !rectifierPageChecks.submitDisabled ||
    !rectifierPageChecks.submitOutsideCard ||
    !rectifierPageChecks.nextOwner.includes("业务运营") ||
    !rectifierPageChecks.hasAppCamera ||
    !rectifierPageChecks.hasPhotoVerification ||
    rectifierPageChecks.hasAutomaticUavRecheck
  ) {
    throw new Error(`Rectifier page is incorrect: ${JSON.stringify(rectifierPageChecks)}`);
  }
  await screenshot("14-rectifier-workspace.png");

  await browserLogin("leader", "manager01", "Manager01", "leader-approvals");
  const approvalOpened = await evaluate(`
    (() => {
      const button = [...document.querySelectorAll('[data-action="open-approval"]')]
        .find((item) =>
          (item.closest(".approval-card") || item.closest("tr"))?.innerText.includes(
            "S0 事件验收关闭确认",
          ),
        );
      if (!button) return false;
      button.click();
      return true;
    })()
  `);
  if (!approvalOpened) {
    throw new Error("New S0 management approval was not rendered.");
  }
  await sleep(450);
  const approvalEvidenceWindow = await evaluate(`({
    title: document.querySelector("#modal-root .modal-head h3")?.textContent || "",
    panelCount: document.querySelectorAll("#modal-root .approval-evidence-panel").length,
    hasEvidenceState: Boolean(document.querySelector("#modal-root .evidence-empty, #modal-root .evidence-file-grid")),
    imageCount: document.querySelectorAll("#modal-root .approval-evidence-panel img").length
  })`);
  if (
    !approvalEvidenceWindow.title.includes("重大事项审批详情") ||
    approvalEvidenceWindow.panelCount !== 2 ||
    !approvalEvidenceWindow.hasEvidenceState ||
    approvalEvidenceWindow.imageCount < 1
  ) {
    throw new Error(
      `Approval evidence window is incomplete: ${JSON.stringify(approvalEvidenceWindow)}`,
    );
  }
  await screenshot("13-approval-evidence.png");
  const citizenMobileFits = await checkCitizenBrowser();

  console.log(
    JSON.stringify(
      {
        api: apiChecks,
        login: loginChecks,
        responsiveLayouts: layoutChecks,
        identities: identityChecks,
        registerUi: registerUiChecks,
        registerSubmit: registerSubmitChecks,
        citizenFlow: { mobileFits: citizenMobileFits, reportFlow: true },
        captchaValidation: captchaError,
        actualLogin,
        leader: leaderChecks,
        riskUi: { ...riskUiInitial, filtered: riskFilteredRows, modal: riskModalChecks },
        approvalModal: approvalModalChecks,
        operations: opsChecks,
        mapImport: { ...mapImportPreview, imported: mapImported, published: mapPublished },
        verification: verificationUiChecks,
        field: fieldChecks,
        exports: "Excel payload and system save interaction validated",
        allPagesChecked: routeChecks.length,
        screenshots: artifactDir,
      },
      null,
      2,
    ),
  );
  await writeFile(join(artifactDir, "login-layout-metrics.json"), JSON.stringify(layoutChecks, null, 2));
  }
} finally {
  socket?.close();
  chrome.kill();
  serverProcess.kill();
  await sleep(300);
  await rm(testDataDir, { recursive: true, force: true });
}
