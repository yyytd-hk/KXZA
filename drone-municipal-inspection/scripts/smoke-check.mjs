import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const artifactDir = join(projectRoot, ".cache", "smoke");
const profileDir = join(artifactDir, "chrome-profile");
const chromePath =
  process.env.KXZA_CHROME ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const debugPort = 9333;

await mkdir(artifactDir, { recursive: true });

const chrome = spawn(
  chromePath,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    "http://127.0.0.1:4173",
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForJson(path) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}${path}`);
      if (response.ok) return response.json();
    } catch {
      // Chrome is still starting.
    }
    await sleep(200);
  }
  throw new Error("Chrome DevTools endpoint did not become available.");
}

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

async function setRoleSession(role, page) {
  const users = {
    leader: {
      token: "smoke-leader",
      user: {
        username: "leader",
        name: "林主任",
        department: "城市运行管理中心",
        role: "leader",
        roleLabel: "管理领导",
      },
    },
    operations: {
      token: "smoke-ops",
      user: {
        username: "ops",
        name: "周运营",
        department: "市政巡检运营组",
        role: "operations",
        roleLabel: "业务运营",
      },
    },
    field: {
      token: "smoke-field",
      user: {
        username: "field",
        name: "王飞手",
        department: "现场执行组",
        role: "field",
        roleLabel: "现场执行",
      },
    },
  };
  const session = JSON.stringify(users[role]);
  await evaluate(
    `sessionStorage.setItem("kxza.session", ${JSON.stringify(session)}); location.hash=${JSON.stringify(page)}; location.reload();`,
  );
  await sleep(900);
}

try {
  await waitForJson("/json/version");
  const pages = await waitForJson("/json/list");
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
    captchaWidth: document.querySelector("#captcha-canvas")?.width || 0,
    passwordPlaceholder: document.querySelector("#password")?.placeholder || ""
  })`);
  if (loginChecks.roles.length !== 3) throw new Error("Expected 3 login identities.");
  if (!loginChecks.captchaWidth) throw new Error("Captcha canvas was not rendered.");
  await screenshot("01-login.png");

  await evaluate(`
    document.querySelector("#password").value = "Leader1";
    document.querySelector("#captcha-input").value = "";
    document.querySelector("#login-form").requestSubmit();
  `);
  await sleep(250);
  const captchaError = await evaluate(
    `document.querySelector(".form-error")?.textContent || ""`,
  );
  if (!captchaError.includes("图形验证码")) {
    throw new Error("Captcha validation did not return the expected error.");
  }

  await command("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      Object.defineProperty(window.crypto, "getRandomValues", {
        configurable: true,
        value(array) {
          array.fill(0);
          return array;
        }
      });
    `,
  });
  await command("Page.reload");
  await sleep(700);
  await evaluate(`
    document.querySelector("#password").value = "Leader1";
    document.querySelector("#captcha-input").value = "2222";
    document.querySelector("#login-form").requestSubmit();
  `);
  await sleep(650);
  const actualLogin = await evaluate(`({
    hash: location.hash,
    title: document.title,
    navCount: document.querySelectorAll(".nav-link").length
  })`);
  if (actualLogin.hash !== "#leader-dashboard" || actualLogin.navCount !== 4) {
    throw new Error("Deterministic captcha login did not reach leader dashboard.");
  }

  const leaderChecks = await evaluate(`({
    title: document.title,
    nav: [...document.querySelectorAll(".nav-link")].map((item) => item.textContent.trim()),
    hasMap: Boolean(document.querySelector(".map-card")),
    hasRoute: document.body.innerText.includes("航线设计工作台")
  })`);
  if (leaderChecks.hasMap || leaderChecks.hasRoute) {
    throw new Error("Leader workspace unexpectedly contains map or route design.");
  }
  await screenshot("02-leader-dashboard.png");

  await setRoleSession("operations", "ops-dashboard");
  const opsChecks = await evaluate(`({
    title: document.title,
    hasRoi: document.body.innerText.includes("ROI"),
    hasReview: document.body.innerText.includes("事件复核"),
    hasRouteEditor: Boolean(document.querySelector(".route-workbench"))
  })`);
  if (!opsChecks.hasRoi || !opsChecks.hasReview || opsChecks.hasRouteEditor) {
    throw new Error("Operations workspace page boundary is incorrect.");
  }
  await screenshot("03-operations-dashboard.png");

  await setRoleSession("field", "field-route");
  const fieldChecks = await evaluate(`({
    title: document.title,
    hasWorkbench: Boolean(document.querySelector(".route-workbench")),
    waypointCount: document.querySelector("#waypoint-count")?.textContent || "",
    hasRoiList: document.body.innerText.includes("ROI 列表")
  })`);
  if (!fieldChecks.hasWorkbench || !fieldChecks.hasRoiList) {
    throw new Error("Field route workbench was not rendered.");
  }
  await screenshot("04-field-route.png");

  const routeChecks = [];
  const pageSets = {
    leader: ["leader-risks", "leader-approvals", "leader-performance"],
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
    for (const page of pagesToCheck) {
      await setRoleSession(role, page);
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
      routeChecks.push(`${role}/${page}`);
    }
  }

  console.log(
    JSON.stringify(
      {
        login: loginChecks,
        captchaValidation: captchaError,
        actualLogin,
        leader: leaderChecks,
        operations: opsChecks,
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
}
