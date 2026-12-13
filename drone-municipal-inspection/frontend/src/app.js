import { navigationPages, activeNavigation, handoffMarkup, taskHandoff, workOrderHandoff } from "./workspace.js";
import { api, getPasswordRuleText, request, validatePassword } from "./api.js";
import { mountCitizenFeature } from "./citizen.js";
import {
  APPROVALS,
  DEPARTMENT_OPTIONS,
  EVENTS,
  FIELD_POSITION_META,
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  LEADER_STATS,
  OPS_STATS,
  PERFORMANCE,
  RECTIFICATION_RECORDS,
  RISKS,
  ROI_ITEMS,
  ROLE_META,
  TASKS,
  WORK_ORDERS,
} from "./data.js";
import { renderLeaderPage } from "./pages-leader.js";
import {
  publishImportedMapLayer,
  registerImportedMapLayer,
  replaceMapLayers,
  mountOperationsPage,
  renderOperationsPage,
} from "./pages-operations.js";
import {
  clearRoutePoints,
  getRouteDraft,
  mountFieldPage,
  renderRouteValidation,
  renderFieldPage,
} from "./pages-field.js";
import {
  escapeHtml,
  openModal,
  positionToastRoot,
  priorityBadge,
  riskRows,
  slaText,
  statusPill,
  toast,
} from "./ui.js";

const app = document.querySelector("#app");
const SESSION_KEY = "kxza.session";

let session = loadSession();
let selectedRole = "leader";
let selectedRegisterRole = "field";
let selectedFieldPosition = "";
let authMode = "login";
let citizenPending = 0;
let citizenReportToOpen = null;
let closeNotifications = null;
let captchaId = "";
let pendingMapFile = null;
let pendingMapPreview = null;
let activeRoutePlanId = null;
let unreadNotifications = 0;
let backendHealth = null;
let activeRectificationWorkOrderId = "";
let activeRouteTaskId = "";

const RESPONSIBILITY_DEPARTMENTS = DEPARTMENT_OPTIONS.filter((department) =>
  [
    "城管部门",
    "市政设施部门",
    "排水防涝部门",
    "交通设施部门",
    "市容环卫部门",
    "社区 / 园区管理单位",
  ].includes(department),
);

function getWorkspaceMeta(user) {
  const base = ROLE_META[user.role];
  if (user.role !== "field") return base;
  const position = FIELD_POSITION_META[user.fieldPosition || "pilot"];
  return {
    ...base,
    title: position.label,
    label: position.label,
    description: position.description,
    home: position.home,
    nav: position.nav,
  };
}

function loadSession() {
  try {
    const value = window.sessionStorage.getItem(SESSION_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function saveSession(nextSession) {
  session = nextSession;
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
}

function clearSession() {
  session = null;
  window.sessionStorage.removeItem(SESSION_KEY);
}

function getCurrentPage() {
  return window.location.hash.replace(/^#\/?/, "") || null;
}

function navigate(pageId) {
  if (!pageId) return;
  if (getCurrentPage() === pageId) {
    render();
    return;
  }
  window.location.hash = pageId;
}

function getRoleForPage(pageId) {
  if (pageId?.startsWith("leader-")) return "leader";
  if (pageId?.startsWith("ops-")) return "operations";
  if (pageId?.startsWith("field-")) return "field";
  if (pageId?.startsWith("citizen-")) return "citizen";
  return null;
}

function getPageTitle(roleMeta, pageId) {
  return navigationPages(roleMeta).find((item) => item.id === pageId)?.label || "工作台";
}

function closeWorkspaceMenus(except = null) {
  document.querySelectorAll("[data-nav-item].menu-open").forEach((item) => {
    if (item === except) return;
    item.classList.remove("menu-open");
    item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
    item.querySelector(".nav-dropdown")?.classList.remove("open");
  });
}

function openWorkspaceMenu(item) {
  if (!item) return;
  closeWorkspaceMenus(item);
  const trigger = item.querySelector("[data-nav-menu-toggle]");
  const dropdown = item.querySelector(".nav-dropdown");
  if (!trigger || !dropdown) return;
  const rect = trigger.getBoundingClientRect();
  const menuWidth = 240;
  dropdown.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12))}px`;
  dropdown.style.top = `${Math.round(rect.bottom + 8)}px`;
  item.classList.add("menu-open");
  trigger.setAttribute("aria-expanded", "true");
  dropdown.classList.add("open");
}

async function refreshCaptcha() {
  const image = document.querySelector("#captcha-image");
  const refreshButton = document.querySelector("#captcha-refresh");
  if (!image || !refreshButton) return;

  refreshButton.disabled = true;
  image.classList.add("loading");
  try {
    const result = await api.getCaptcha();
    captchaId = result.captchaId;
    image.src = result.imageDataUri;
    image.dataset.captchaId = result.captchaId;
  } catch (error) {
    image.replaceWith(
      Object.assign(document.createElement("span"), {
        className: "captcha-error",
        textContent: "验证码加载失败，请点击刷新",
      }),
    );
    toast(error.message, "error");
  } finally {
    image.classList.remove("loading");
    refreshButton.disabled = false;
  }
}

function passwordToggleMarkup(inputId, label) {
  return `
    <button class="password-toggle" type="button" data-password-toggle="${inputId}" data-visible="false" aria-label="显示${label}" title="显示${label}" aria-pressed="false">
      <svg class="password-toggle-icon password-icon-visible" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"></path>
        <circle cx="12" cy="12" r="3.2"></circle>
      </svg>
      <svg class="password-toggle-icon password-icon-hidden" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"></path>
        <circle cx="12" cy="12" r="3.2"></circle>
        <path d="M4 4l16 16"></path>
      </svg>
    </button>
  `;
}

function renderLogin(errorMessage = "") {
  const availableRoleKeys = ["leader", "operations", "field", "citizen"];
  const activeRoleKey = authMode === "login" ? selectedRole : selectedRegisterRole;
  const role = ROLE_META[activeRoleKey];
  const registrationDepartment = (() => {
    if (selectedRegisterRole === "citizen") return null;
    if (selectedRegisterRole === "leader") {
      return { fixed: "城市运行管理中心", options: [] };
    }
    if (selectedRegisterRole === "operations") {
      return { fixed: "市政巡检运营组", options: [] };
    }
    if (selectedFieldPosition === "pilot") {
      return { fixed: "现场执行组", options: [] };
    }
    if (selectedFieldPosition === "rectifier") {
      return { fixed: "", options: RESPONSIBILITY_DEPARTMENTS };
    }
    return null;
  })();
  document.title = "登录｜空巡城安";
  app.innerHTML = `
    <main class="login-page">
      <section class="login-brand-panel">
        <div class="brand-lockup">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div class="brand-lockup-copy">
            <strong>空巡城安</strong>
            <span>无人机市政巡检与闭环处置平台</span>
          </div>
        </div>
        <div class="login-hero">
          <div class="login-eyebrow">Low-altitude city governance</div>
          <h1>让每一次低空巡检<span>形成治理闭环</span></h1>
          <p>从高风险 ROI 任务到飞手航线设计、事件复核、工单整改与现场证据验收，用明确的优先级和时限组织城市治理。</p>
        </div>
        <div class="login-flow" aria-label="业务流程">
          <span class="login-flow-item"><b>01</b>ROI 任务</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>02</b>飞手规划</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>03</b>事件复核</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>04</b>整改验收</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>05</b>闭环交付</span>
        </div>
      </section>

      <section class="login-form-panel ${authMode === "register" ? "register-mode" : ""}">
        <div class="login-form-wrap">
          <header class="login-form-head">
            <h2>${authMode === "login" ? "登录空巡城安" : "创建平台账户"}</h2>
            ${authMode === "register" ? "<p>群众可自助注册；工作人员需要注册码。</p>" : ""}
          </header>

          <div class="auth-mode-switch" role="tablist" aria-label="登录或注册">
            <button class="auth-mode-btn ${authMode === "login" ? "active" : ""}" type="button" data-auth-mode="login">登录</button>
            <button class="auth-mode-btn ${authMode === "register" ? "active" : ""}" type="button" data-auth-mode="register">注册</button>
          </div>

          <div class="role-selector" role="radiogroup" aria-label="${authMode === "login" ? "选择登录身份" : "选择注册身份"}">
            ${availableRoleKeys
              .map((roleKey) => ROLE_META[roleKey])
              .map(
                (item) => `
                  <button class="role-choice ${item.key === activeRoleKey ? "active" : ""}" type="button" data-login-role="${item.key}" role="radio" aria-checked="${item.key === activeRoleKey}">
                    <span class="role-choice-icon">${item.short}</span>
                    <strong>${item.label}</strong>
                    <span>${item.description}</span>
                  </button>
                `,
              )
              .join("")}
          </div>

          <form id="auth-form" class="login-form" novalidate>
            ${errorMessage ? `<div class="form-error" role="alert">${escapeHtml(errorMessage)}</div>` : ""}
            ${
              authMode === "register"
                ? `
                  ${
                    selectedRegisterRole !== "citizen"
                      ? `
                        <div class="form-field">
                          <label for="name">姓名</label>
                          <div class="input-shell">
                            <span class="input-icon">名</span>
                            <input id="name" name="name" autocomplete="name" placeholder="请输入真实姓名" />
                          </div>
                        </div>
                      `
                      : ""
                  }
                  ${
                    selectedRegisterRole === "field"
                      ? `
                        <div class="form-field">
                          <label for="field-position">现场岗位</label>
                          <div class="input-shell">
                            <span class="input-icon">岗</span>
                            <select id="field-position" name="fieldPosition" required>
                              <option value="" disabled ${selectedFieldPosition === "" ? "selected" : ""}>请选择身份</option>
                              <option value="pilot" ${selectedFieldPosition === "pilot" ? "selected" : ""}>飞手</option>
                              <option value="rectifier" ${selectedFieldPosition === "rectifier" ? "selected" : ""}>部门整改人员</option>
                            </select>
                          </div>
                        </div>
                      `
                      : ""
                  }
                  ${selectedRegisterRole !== "citizen" ? `
                    <div class="form-field">
                      <label for="registration-code">工作人员注册码</label>
                      <div class="input-shell">
                        <input id="registration-code" name="registrationCode" type="password" autocomplete="off" required />
                      </div>
                    </div>
                  ` : ""}
                  ${
                    registrationDepartment
                      ? `
                        <div class="form-field">
                          <label for="department">所属部门</label>
                          <div class="input-shell">
                            <span class="input-icon">部</span>
                            ${
                              registrationDepartment.fixed
                                ? `<input id="department" name="department" value="${escapeHtml(registrationDepartment.fixed)}" readonly />`
                                : `
                                  <select id="department" name="department" required>
                                    <option value="">请选择责任部门</option>
                                    ${registrationDepartment.options
                                      .map(
                                        (department) =>
                                          `<option value="${escapeHtml(department)}">${escapeHtml(department)}</option>`,
                                      )
                                      .join("")}
                                  </select>
                                `
                            }
                          </div>
                        </div>
                      `
                      : ""
                  }
                `
                : ""
            }
            <div class="form-field">
              <label for="username">账号</label>
              <div class="input-shell">
                <span class="input-icon">●</span>
                <input id="username" name="username" autocomplete="username" placeholder="${authMode === "login" ? "请输入账号" : "4-24 位字母、数字或下划线"}" value="${authMode === "login" ? escapeHtml(role.username) : ""}" />
              </div>
            </div>
            <div class="form-field">
              <label for="password">密码</label>
              <div class="input-shell">
                <span class="input-icon">◇</span>
                <input id="password" name="password" type="password" autocomplete="current-password" placeholder="英文字母 + 数字，不少于 6 位" />
                ${passwordToggleMarkup("password", "密码")}
              </div>
            </div>
            ${
              authMode === "register"
                ? `
                  <div class="form-field">
                    <label for="confirm-password">确认密码</label>
                    <div class="input-shell">
                      <span class="input-icon">◇</span>
                      <input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" placeholder="请再次输入密码" />
                      ${passwordToggleMarkup("confirm-password", "确认密码")}
                    </div>
                  </div>
                `
                : ""
            }
            <div class="form-field">
              <label for="captcha-input">图形验证码</label>
              <div class="captcha-row">
                <div class="input-shell">
                  <span class="input-icon">◎</span>
                  <input id="captcha-input" name="captcha" autocomplete="off" maxlength="4" placeholder="输入右侧字符" />
                </div>
                <button class="captcha-box" id="captcha-refresh" type="button" aria-label="刷新图形验证码">
                  <img id="captcha-image" alt="图形验证码" />
                </button>
              </div>
            </div>
            <button class="primary-btn login-submit" type="submit">${authMode === "login" ? "登 录" : "注 册 并 登 录"}</button>
          </form>

          ${
            authMode === "login" && backendHealth?.demoAccounts
              ? `
                <div class="demo-credentials">
                  <strong>演示账号：</strong>
                  管理领导 <b>manager01 / Manager01</b> · 业务运营 <b>operator01 / Operator01</b><br />
                  现场执行（飞手）<b>field01 / Field01</b> · 部门整改 <b>rectifier01 / Rectify01</b>
                  · 群众 <b>citizen01 / Citizen01</b>
                </div>
              `
              : authMode === "register" ? `
                <div class="demo-credentials">
                  <strong>注册说明：</strong>
                  账号 4-24 位，以英文字母开头；密码规则与服务端一致；注册成功后自动登录。
                </div>
              ` : ""
          }
        </div>
      </section>
    </main>
  `;

  void refreshCaptcha();
  bindLoginEvents();
}

function bindLoginEvents() {
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      authMode = button.dataset.authMode;
      renderLogin();
    });
  });

  document.querySelectorAll("[data-login-role]").forEach((button) => {
    button.addEventListener("click", () => {
      if (authMode === "login") selectedRole = button.dataset.loginRole;
      else selectedRegisterRole = button.dataset.loginRole;
      renderLogin();
    });
  });

  document.querySelector("#field-position")?.addEventListener("change", (event) => {
    selectedFieldPosition = event.currentTarget.value;
    renderLogin();
  });

  document.querySelector("#captcha-refresh").addEventListener("click", () => void refreshCaptcha());
  document.querySelectorAll("[data-password-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.querySelector(`#${button.dataset.passwordToggle}`);
      if (!input) return;
      const visible = button.dataset.visible !== "true";
      input.type = visible ? "text" : "password";
      button.dataset.visible = String(visible);
      button.setAttribute("aria-pressed", String(visible));
      const action = visible ? "隐藏" : "显示";
      const label = button.dataset.passwordToggle === "confirm-password" ? "确认密码" : "密码";
      button.setAttribute("aria-label", `${action}${label}`);
      button.setAttribute("title", `${action}${label}`);
    });
  });

  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { username: usernameInput, password: passwordInput, captcha: captchaInput } = form.elements;
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    const captcha = captchaInput.value.trim().toUpperCase();
    const submit = form.querySelector('button[type="submit"]');

    if (!username) {
      renderLogin("请输入账号。");
      return;
    }
    if (!validatePassword(password)) {
      renderLogin(`密码不符合规则：${getPasswordRuleText()}`);
      document.querySelector("#username").value = username;
      return;
    }
    if (!captcha) {
      renderLogin("请输入图形验证码。");
      document.querySelector("#username").value = username;
      return;
    }

    submit.disabled = true;
    submit.textContent = authMode === "login" ? "登 录 中" : "注 册 中";
    try {
      let result;
      if (authMode === "login") {
        result = await api.login({
          username,
          password,
          role: selectedRole,
          captchaId,
          captchaCode: captcha,
        });
      } else {
        const name = form.elements.name?.value.trim() || "";
        const department = form.elements.department?.value.trim() || "";
        const fieldPosition =
          selectedRegisterRole === "field"
            ? form.elements.fieldPosition?.value || ""
            : null;
        const confirmPassword = form.elements.confirmPassword.value;
        if (selectedRegisterRole !== "citizen" && name.length < 2) {
          throw new Error("请输入至少 2 个字符的姓名");
        }
        if (selectedRegisterRole === "field" && !fieldPosition) {
          throw new Error("请选择现场岗位");
        }
        if (selectedRegisterRole === "field" && fieldPosition === "rectifier" && !department) {
          throw new Error("请选择责任部门");
        }
        if (password !== confirmPassword) throw new Error("两次输入的密码不一致");
        result = await api.register({
          username,
          name,
          department,
          password,
          role: selectedRegisterRole,
          fieldPosition,
          registrationCode: form.elements.registrationCode?.value,
          captchaId,
          captchaCode: captcha,
        });
      }
      saveSession(result);
      toast(`欢迎，${result.user.name}`, "success");
      navigate(getWorkspaceMeta(result.user).home);
    } catch (error) {
      renderLogin(error.message);
      document.querySelector("#username").value = username;
    }
  });
}

function renderStartupLoading() {
  document.title = "正在同步启动｜空巡城安";
  app.innerHTML = `
    <main class="startup-page">
      <section class="startup-card">
        <div class="brand-lockup startup-brand">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div class="brand-lockup-copy">
            <strong>空巡城安</strong>
            <span>无人机市政巡检与闭环处置平台</span>
          </div>
        </div>
        <div class="startup-spinner" aria-hidden="true"></div>
        <h1>正在同步启动前端与后端</h1>
        <p>正在检查 SQLite 数据库、登录服务和业务接口，请稍候。</p>
        <div class="startup-steps">
          <span>启动本地服务</span>
          <span>连接 SQLite</span>
          <span>检查三类身份接口</span>
        </div>
      </section>
    </main>
  `;
}

function renderBackendFailure(message) {
  document.title = "后端连接失败｜空巡城安";
  app.innerHTML = `
    <main class="startup-page">
      <section class="startup-card startup-error-card">
        <div class="startup-error-mark">!</div>
        <h1>后端尚未同步就绪</h1>
        <p>${escapeHtml(message || "无法连接本地后端服务")}</p>
        <div class="startup-path-note">
          请关闭旧服务窗口，双击源码目录中的
          <code>空巡城安_一键启动.lnk</code>
        </div>
        <button class="primary-btn" type="button" data-action="retry-backend">重新检查并加载</button>
      </section>
    </main>
  `;
}

function renderAppShell(pageId) {
  const role = session.user.role;
  const roleMeta = getWorkspaceMeta(session.user);
  const allowedPage =
    getRoleForPage(pageId) === role && navigationPages(roleMeta).some((item) => item.id === pageId)
      ? pageId
      : roleMeta.home;

  if (allowedPage !== pageId) {
    window.location.hash = allowedPage;
    return;
  }

  const pageTitle = getPageTitle(roleMeta, allowedPage);
  document.title = `${pageTitle}｜空巡城安`;

  app.innerHTML = `
    <div class="app-shell role-${role}">
      <header class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div>
            <strong>空巡城安</strong>
            <span>LOW-ALTITUDE GOVERNANCE</span>
          </div>
        </div>
        <nav class="side-nav" aria-label="${escapeHtml(roleMeta.label)}导航">
          ${roleMeta.nav
            .map((item) => {
              const isActive = item === activeNavigation(roleMeta, allowedPage);
              const queueBadge = item.id === "ops-citizen-reports"
                ? `<b class="citizen-queue-count" aria-label="待受理数量">${citizenPending}</b>`
                : "";
              if (!item.children?.length) {
                return `
                  <button class="nav-link ${isActive ? "active" : ""}" data-route="${item.id}" ${isActive ? 'aria-current="page"' : ""}>
                    <span class="nav-icon">${item.icon}</span>
                    <span>${item.label}</span>
                    ${queueBadge}
                  </button>
                `;
              }
              return `
                <div class="nav-item has-children" data-nav-item>
                  <button class="nav-link ${isActive ? "active" : ""}" type="button" data-nav-menu-toggle aria-haspopup="menu" aria-expanded="false">
                    <span class="nav-icon">${item.icon}</span>
                    <span>${item.label}</span>
                    <span class="nav-caret" aria-hidden="true">⌄</span>
                  </button>
                  <div class="nav-dropdown" role="menu" aria-label="${escapeHtml(item.label)}子功能">
                    ${item.children.map((child) => `
                      <button class="nav-dropdown-item ${child.id === allowedPage ? "active" : ""}" type="button" role="menuitem" data-route="${child.id}" ${child.id === allowedPage ? 'aria-current="page"' : ""}>
                        <span>${escapeHtml(child.label)}</span>
                        ${child.id === allowedPage ? '<b aria-hidden="true">✓</b>' : ""}
                      </button>
                    `).join("")}
                  </div>
                </div>
              `;
            })
            .join("")}
        </nav>
        <div class="sidebar-foot">
          <strong>当前权限边界</strong>
          ${
            role === "leader"
              ? "重点督办 · 重大审批 · 成效查看"
              : role === "operations"
                ? "巡检任务 · 事件复核 · 整改工单"
                : role === "citizen"
                  ? "拍照上报 · 进度查询 · 通知反馈"
                : session.user.fieldPosition === "rectifier"
                  ? "本部门工单 · 现场取证 · 验收结果"
                  : "巡检接单 · 航线规划 · 证据采集"
          }
        </div>
      </header>

      <div class="main-shell">
        <header class="topbar">
          <div class="topbar-left">
            <div class="breadcrumb"><span>空巡城安</span><span>/</span><span>${escapeHtml(roleMeta.label)}</span><span>/</span><b>${escapeHtml(pageTitle)}</b></div>
            <span class="role-badge">${escapeHtml(roleMeta.label)}</span>
          </div>
          <div class="topbar-right">
            ${
              role === "citizen"
                ? '<span class="role-service-note">群众服务 · 上报与进度</span>'
                : `<div class="urgency-legend" aria-label="优先级图例">
                    <span class="legend-item s0"><i class="legend-dot"></i>S0 立即</span>
                    <span class="legend-item s1"><i class="legend-dot"></i>S1 当日</span>
                    <span class="legend-item s2"><i class="legend-dot"></i>S2 计划</span>
                    <span class="legend-item s3"><i class="legend-dot"></i>S3 常态</span>
                  </div>`
            }
            <button class="notification-trigger" type="button" data-action="open-notifications">
              <span>通</span>
              <b id="notification-count" class="${unreadNotifications ? "" : "hidden"}">${unreadNotifications}</b>
              通知
            </button>
            <div class="user-menu">
              <button class="user-trigger" type="button" data-action="toggle-user-menu">
                <span class="avatar">${escapeHtml(session.user.name.slice(0, 1))}</span>
                <span class="user-copy"><strong>${escapeHtml(session.user.name)}</strong><span>${escapeHtml(session.user.department)}</span></span>
              </button>
              <div class="user-dropdown hidden" id="user-dropdown">
                ${role === "leader" ? '<button class="dropdown-item" data-action="open-audit-logs">审计日志</button>' : ""}
                <button class="dropdown-item" data-action="edit-profile">个人资料</button>
                <button class="dropdown-item" data-action="change-password">修改密码</button>
                <button class="dropdown-item danger" data-action="logout">退出登录</button>
              </div>
            </div>
          </div>
        </header>
        <main class="content">${renderPage(role, allowedPage)}</main>
      </div>
    </div>
  `;

  positionToastRoot();
  window.requestAnimationFrame(positionToastRoot);
  mountFieldPage(allowedPage, { toast });
  mountOperationsPage(allowedPage, { notify: toast });
  mountCitizenPage(allowedPage);
}

function mountCitizenPage(page) {
  if (!document.querySelector("#citizen-feature")) return;
  const reportId = page.endsWith("-reports") ? citizenReportToOpen : null;
  if (reportId) citizenReportToOpen = null;
  mountCitizenFeature(page, {
    toast, reportId, getLocation: readCurrentLocation,
    refresh: () => void refreshCitizenIndicators(),
  });
}

async function refreshCitizenIndicators() {
  const user = session?.user;
  if (!user || !["operations", "citizen"].includes(user.role)) return;
  try {
    const [unread, queue] = await Promise.all([
      api.getNotifications("unread"),
      user.role === "operations" ? request("/api/citizen/queue") : null,
    ]);
    if (session?.user.id !== user.id) return;
    unreadNotifications = unread.length;
    const count = document.querySelector("#notification-count");
    if (count) {
      count.textContent = unreadNotifications;
      count.classList.toggle("hidden", !unreadNotifications);
    }
    if (queue) {
      citizenPending = queue.pending;
      const badge = document.querySelector(".citizen-queue-count");
      if (badge) badge.textContent = citizenPending;
    }
  } catch {
    // Existing screens remain usable if the indicators cannot refresh.
  }
}

function renderPage(role, pageId) {
  if (pageId.startsWith("ops-citizen-")) return '<section id="citizen-feature" class="citizen-feature"></section>';
  if (pageId.startsWith("citizen-")) return '<section id="citizen-feature" class="citizen-feature"></section>';
  if (role === "leader") return renderLeaderPage(pageId);
  if (role === "operations") return renderOperationsPage(pageId);
  if (pageId === "field-route" && !activeRouteTaskId) {
    activeRouteTaskId = FLIGHT_TASKS[0]?.id || "";
  }
  return renderFieldPage(pageId, {
    rectificationWorkOrderId: activeRectificationWorkOrderId,
    fieldPosition: session.user.fieldPosition || "pilot",
    routeTaskId: activeRouteTaskId,
  });
}

function replaceArray(target, nextItems) {
  if (!Array.isArray(nextItems)) return;
  target.splice(0, target.length, ...nextItems);
}

async function hydrateDomainData(user) {
  const role = user.role;
  if (role === "citizen" || (role === "operations" && getCurrentPage()?.startsWith("ops-citizen-"))) {
    await refreshCitizenIndicators();
    return;
  }
  if (role === "leader") {
    const [dashboard, approvals, unread] = await Promise.all([
      api.getLeaderDashboard(),
      api.getApprovals(),
      api.getNotifications("unread"),
    ]);
    replaceArray(LEADER_STATS, dashboard.stats);
    replaceArray(RISKS, dashboard.risks);
    replaceArray(APPROVALS, approvals);
    if (dashboard.performance) {
      Object.assign(PERFORMANCE, dashboard.performance);
    }
    unreadNotifications = unread.length;
    return;
  }

  if (role === "operations") {
    const [dashboard, rois, layers, unread] = await Promise.all([
      api.getOperationsDashboard(),
      api.getRois(),
      api.getMapLayers(),
      api.getNotifications("unread"),
    ]);
    replaceArray(OPS_STATS, dashboard.stats);
    replaceArray(TASKS, dashboard.tasks);
    replaceArray(EVENTS, dashboard.events);
    replaceArray(WORK_ORDERS, dashboard.workOrders);
    replaceArray(ROI_ITEMS, rois);
    replaceMapLayers(layers);
    unreadNotifications = unread.length;
    return;
  }

  if (user.fieldPosition === "rectifier") {
    const [tasks, orders, records, unread] = await Promise.all([
      api.getFieldTasks(),
      api.getWorkOrders(),
      api.getRectificationRecords(),
      api.getNotifications("unread"),
    ]);
    replaceArray(FLIGHT_TASKS, tasks);
    replaceArray(WORK_ORDERS, orders);
    replaceArray(RECTIFICATION_RECORDS, records);
    unreadNotifications = unread.length;
    return;
  }

  const [tasks, records, rois, unread] = await Promise.all([
    api.getFieldTasks(),
    api.getFlightRecords(),
    api.getRois(),
    api.getNotifications("unread"),
  ]);
  replaceArray(FLIGHT_TASKS, tasks);
  replaceArray(FLIGHT_RECORDS, records);
  replaceArray(ROI_ITEMS, rois);
  unreadNotifications = unread.length;
}

async function render() {
  if (!session) {
    renderLogin();
    return;
  }
  try {
    await hydrateDomainData(session.user);
  } catch (error) {
    renderBackendFailure(`业务数据加载失败：${error.message}`);
    return;
  }
  renderAppShell(getCurrentPage() || getWorkspaceMeta(session.user).home);
  if (session.user.role === "operations") void refreshCitizenIndicators();
}

function openPasswordModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>修改登录密码</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="password-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>当前密码
              <input name="currentPassword" type="password" autocomplete="current-password" required />
            </label>
            <label>新密码
              <input name="newPassword" type="password" autocomplete="new-password" required />
            </label>
            <label>确认新密码
              <input name="confirmPassword" type="password" autocomplete="new-password" required />
            </label>
            <div class="form-help">${getPasswordRuleText()}。</div>
            <div class="form-error hidden" id="password-error"></div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">确认修改</button>
        </div>
      </form>
    `,
    {
      onMount(root, close) {
        const form = root.querySelector("#password-form");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const error = root.querySelector("#password-error");
          const newPassword = form.elements.newPassword.value;
          const confirmPassword = form.elements.confirmPassword.value;
          if (!validatePassword(newPassword)) {
            error.textContent = getPasswordRuleText();
            error.classList.remove("hidden");
            return;
          }
          if (newPassword !== confirmPassword) {
            error.textContent = "两次输入的新密码不一致";
            error.classList.remove("hidden");
            return;
          }
          try {
            await api.changePassword({
              username: session.user.username,
              currentPassword: form.elements.currentPassword.value,
              newPassword,
            });
            toast("密码修改成功，下次登录请使用新密码", "success");
            close();
          } catch (requestError) {
            error.textContent = requestError.message;
            error.classList.remove("hidden");
          }
        });
      },
    },
  );
}

function openProfileModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>个人资料</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="profile-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>登录账号
              <input value="${escapeHtml(session.user.username)}" disabled />
            </label>
            <label>姓名
              <input name="name" value="${escapeHtml(session.user.name)}" required />
            </label>
            <label>所属部门
              ${
                session.user.role === "field" &&
                session.user.fieldPosition === "rectifier"
                  ? `<select name="department" required>
                      ${RESPONSIBILITY_DEPARTMENTS.map(
                        (department) =>
                          `<option ${department === session.user.department ? "selected" : ""}>${escapeHtml(department)}</option>`,
                      ).join("")}
                    </select>`
                  : `<input name="department" value="${escapeHtml(session.user.department)}" readonly />`
              }
            </label>
            <label>身份
              <input value="${escapeHtml(
                session.user.role === "field"
                  ? `${session.user.roleLabel} · ${session.user.fieldPositionLabel || "飞手"}`
                  : session.user.roleLabel,
              )}" disabled />
            </label>
            <div class="form-error hidden" id="profile-error"></div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">保存资料</button>
        </div>
      </form>
    `,
    {
      onMount(root, close) {
        const form = root.querySelector("#profile-form");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const error = root.querySelector("#profile-error");
          try {
            const user = await api.updateProfile({
              name: form.elements.name.value.trim(),
              department: form.elements.department.value.trim(),
            });
            saveSession({ ...session, user });
            close();
            toast("个人资料已更新", "success");
            render();
          } catch (requestError) {
            error.textContent = requestError.message;
            error.classList.remove("hidden");
          }
        });
      },
    },
  );
}

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN");
}

function formatWarningTime(event) {
  const parsed = new Date(event?.time);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleString("zh-CN", { hour12: false });
  }
  const source = new Date(event?.createdAt || "2026-12-12T00:00:00+08:00");
  const date = `${source.getFullYear()}.${String(source.getMonth() + 1).padStart(2, "0")}.${String(source.getDate()).padStart(2, "0")}`;
  return /^\d{2}:\d{2}$/.test(event?.time || "")
    ? `${date} ${event.time}`
    : "时间待确认";
}

function dateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nextHourParts(now = new Date()) {
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return { date: dateInputValue(next), hour: String(next.getHours()).padStart(2, "0") };
}

function deadlinePickerMarkup() {
  const initial = nextHourParts();
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const value = String(hour).padStart(2, "0");
    return `<option value="${value}" ${value === initial.hour ? "selected" : ""}>${value}:00</option>`;
  }).join("");
  return `
    <div class="form-grid two">
      <label>截止日期<input name="deadlineDate" type="date" min="${dateInputValue(new Date())}" value="${initial.date}" required /></label>
      <label>截止小时<select name="deadlineHour" required>${hours}</select></label>
    </div>
  `;
}

function readDeadline(form) {
  const date = form.elements.deadlineDate.value;
  const hour = form.elements.deadlineHour.value;
  if (!date || !/^\d{2}$/.test(hour)) throw new Error("请选择截止日期和小时");
  const deadlineAt = `${date}T${hour}:00:00+08:00`;
  if (!Number.isFinite(Date.parse(deadlineAt)) || Date.parse(deadlineAt) <= Date.now()) {
    throw new Error("截止时间必须晚于当前时间");
  }
  return {
    deadlineAt,
    deadline: `${date.replaceAll("-", ".")} ${hour}:00 前`,
  };
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function evidenceCollectionMarkup(items, emptyText = "尚无已上传证据") {
  if (!items.length) {
    return `<div class="evidence-empty">${escapeHtml(emptyText)}</div>`;
  }
  return `
    <div class="evidence-file-grid">
      ${items
        .map((item) => {
          const media = item.mimeType.startsWith("image/")
            ? `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.fileName)}" />`
            : item.mimeType.startsWith("video/")
              ? `<video src="${escapeHtml(item.url)}" controls preload="metadata"></video>`
              : `<div class="evidence-file-generic">${escapeHtml(item.fileName.split(".").pop()?.toUpperCase() || "FILE")}</div>`;
          return `
            <article class="evidence-file-card">
              <div class="evidence-file-media">${media}</div>
              <div class="evidence-file-copy">
                <strong>${escapeHtml(item.fileName)}</strong>
                <span>${escapeHtml(item.captureSource || "APP_CAMERA")} · ${formatBytes(item.size)}</span>
                <span>拍摄：${escapeHtml(formatDateTime(item.capturedAt))}</span>
                <a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">打开原始文件</a>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

async function openTaskDetailModal(taskId) {
  const task = await api.getTask(taskId);
  openModal(
    `
      <div class="modal-head">
        <h3>巡检任务详情</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(task.priority, true)}
            ${statusPill(task.status, task.statusTone)}
          </div>
          <h3>${escapeHtml(task.title)}</h3>
          <p>${escapeHtml(task.id)} · ${escapeHtml(task.region)}</p>
        </div>
        ${handoffMarkup(taskHandoff(task))}
        <div class="detail-list">
          <div class="detail-row"><span>任务类型</span><b>${escapeHtml(task.type)}</b></div>
          <div class="detail-row"><span>触发来源</span><b>${escapeHtml(task.source)}</b></div>
          <div class="detail-row"><span>ROI 数量</span><b>${task.rois} 个</b></div>
          <div class="detail-row"><span>负责人</span><b>${escapeHtml(task.owner)}</b></div>
          <div class="detail-row"><span>截止时间</span><b>${escapeHtml(task.deadline)} ${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}</b></div>
          <div class="detail-row"><span>拍摄要求</span><b>${escapeHtml(task.requirement)}</b></div>
          <div class="detail-row"><span>创建时间</span><b>${escapeHtml(formatDateTime(task.createdAt))}</b></div>
          <div class="detail-row"><span>最后更新</span><b>${escapeHtml(formatDateTime(task.updatedAt))}</b></div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
      </div>
    `,
    { width: "760px", modalClass: "leader-detail-modal" },
  );
}

function openWorkOrderCreateModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>新建整改派单</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="work-order-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>关联事件
              <select name="eventId">
                <option value="">不关联已有事件</option>
                ${EVENTS.map(
                  (item) =>
                    `<option value="${escapeHtml(item.id)}">${escapeHtml(item.id)} · ${escapeHtml(item.title)}</option>`,
                ).join("")}
              </select>
            </label>
            <label>工单名称<input name="title" required placeholder="例如：清理消防通道临时设施" /></label>
            <div class="form-grid two">
              <label>风险等级
                <select name="priority">
                  <option value="S0">S0 高风险紧急</option>
                  <option value="S1">S1 较高优先级</option>
                  <option value="S2">S2 计划性维护</option>
                  <option value="S3">S3 常态化治理</option>
                </select>
              </label>
              <label>责任部门
                <select name="department">
                  ${RESPONSIBILITY_DEPARTMENTS.map(
                    (name) =>
                      `<option ${name === "市政设施部门" ? "selected" : ""}>${escapeHtml(name)}</option>`,
                  ).join("")}
                </select>
              </label>
            </div>
            <label>负责人<input name="owner" placeholder="例如：李队员" required /></label>
            ${deadlinePickerMarkup()}
            <label>补充说明<textarea name="note" placeholder="填写处置要求、现场注意事项或验收要求"></textarea></label>
            <div class="page-note">派单后进入“待接单”，整改证据仍需通过 App 现场拍摄并提交业务运营验收。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">创建并派发</button>
        </div>
      </form>
    `,
    {
      width: "680px",
      onMount(root, close) {
        root.querySelector("#work-order-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          try {
            const deadline = readDeadline(form);
            await api.createWorkOrder({
              eventId: form.elements.eventId.value || null,
              title: form.elements.title.value.trim(),
              priority: form.elements.priority.value,
              department: form.elements.department.value,
              owner: form.elements.owner.value.trim(),
              status: "待接单",
              column: "todo",
              deadline: deadline.deadline,
              deadlineAt: deadline.deadlineAt,
              deadlineTone: form.elements.priority.value === "S0" ? "danger" : "warning",
              note: form.elements.note.value.trim(),
            });
            close();
            toast("整改工单已创建并派发", "success");
            await render();
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
    },
  );
}

async function openWorkOrderDetailModal(workOrderId) {
  const workOrder = await api.getWorkOrder(workOrderId);
  const [originalEvidence, rectificationEvidence] = await Promise.all([
    workOrder.eventId
      ? api.getEvidence({ eventId: workOrder.eventId })
      : Promise.resolve([]),
    api.getEvidence({ workOrderId }),
  ]);
  openModal(
    `
      <div class="modal-head">
        <h3>工单详情与证据</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(workOrder.priority, true)}
            ${statusPill(workOrder.status, "blue")}
          </div>
          <h3>${escapeHtml(workOrder.title)}</h3>
          <p>${escapeHtml(workOrder.id)} · ${escapeHtml(workOrder.department)} · ${escapeHtml(workOrder.owner)}</p>
        </div>
        ${handoffMarkup(workOrderHandoff(workOrder))}
        <div class="detail-list">
          <div class="detail-row detail-row-deadline"><span>处置期限</span><b>${slaText(workOrder.deadline, workOrder.deadlineTone, workOrder.deadlineAt)}</b></div>
          <div class="detail-row"><span>整改说明</span><b>${escapeHtml(workOrder.note || "尚未提交")}</b></div>
          <div class="detail-row"><span>验收决定</span><b>${escapeHtml(workOrder.reviewDecision || "待验收")}</b></div>
          <div class="detail-row"><span>验收意见</span><b>${escapeHtml(workOrder.reviewComment || "—")}</b></div>
          <div class="detail-row"><span>提交时间</span><b>${escapeHtml(formatDateTime(workOrder.submittedAt))}</b></div>
        </div>
        ${
          workOrder.sourceReport
            ? `
              <div class="modal-subhead">群众上报原始问题</div>
              <div class="detail-list">
                <div class="detail-row"><span>上报编号</span><b>${escapeHtml(workOrder.sourceReport.id)}</b></div>
                <div class="detail-row"><span>问题类别</span><b>${escapeHtml(workOrder.sourceReport.category)}</b></div>
                <div class="detail-row"><span>问题位置</span><b>${escapeHtml(workOrder.sourceReport.location)}</b></div>
                <div class="detail-row"><span>问题描述</span><b>${escapeHtml(workOrder.sourceReport.description)}</b></div>
                <div class="detail-row"><span>上报人</span><b>${escapeHtml(workOrder.sourceReport.author || "群众")}</b></div>
                <div class="detail-row"><span>上报时间</span><b>${escapeHtml(formatDateTime(workOrder.sourceReport.createdAt))}</b></div>
              </div>
              ${evidenceCollectionMarkup(workOrder.sourceReport.photos, "该群众上报没有图片")}
            `
            : ""
        }
        ${
          workOrder.eventId
            ? `
              <div class="modal-subhead">无人机 / 事件原始证据</div>
              <div class="evidence-owner-note">由现场执行或无人机事件证据链接入；业务运营只核验，不替代现场取证。</div>
              ${evidenceCollectionMarkup(originalEvidence, "原始航拍/事件图片尚未关联到该工单")}
            `
            : ""
        }
        <div class="modal-subhead">部门整改证据</div>
        <div class="evidence-owner-note">由责任部门在整改完成后使用 App 现场相机上传。</div>
        ${evidenceCollectionMarkup(rectificationEvidence, "责任部门尚未提交整改照片或视频")}
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
      </div>
    `,
    { width: "980px", modalClass: "leader-detail-modal" },
  );
}

async function openNotificationsModal() {
  const items = await api.getNotifications();
  unreadNotifications = items.filter((item) => item.status === "unread").length;
  closeNotifications = openModal(
    `
      <div class="modal-head">
        <h3>通知中心</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body notification-list">
        ${
          items.length
            ? items
                .map(
                  (item) => `
                    <article class="notification-item ${item.status === "unread" ? "unread" : ""}" data-notification-id="${escapeHtml(item.id)}">
                      <div class="notification-copy">
                        <strong>${escapeHtml(item.title)}</strong>
                        <p>${escapeHtml(item.message)}</p>
                        <span>${escapeHtml(formatDateTime(item.createdAt))}</span>
                      </div>
                      <div class="notification-actions">
                      ${
                        item.resourceType === "citizen_report"
                          ? `<button class="link-btn" data-action="open-citizen-report" data-report="${escapeHtml(item.resourceId)}" data-id="${escapeHtml(item.id)}">查看上报</button>`
                          : ""
                      }
                      ${
                        item.status === "unread"
                          ? `<button class="link-btn" data-action="read-notification" data-id="${escapeHtml(item.id)}">标为已读</button>`
                          : statusPill("已读", "green")
                      }
                      </div>
                    </article>
                  `,
                )
                .join("")
            : '<div class="empty-state">当前没有通知</div>'
        }
      </div>
      <div class="modal-foot"><button class="ghost-btn" type="button" data-modal-close>关闭</button></div>
    `,
    { width: "760px" },
  );
}

async function openAuditLogsModal() {
  const logs = await api.getAuditLogs(200);
  openModal(
    `
      <div class="modal-head">
        <h3>系统审计日志与数据库备份</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="audit-toolbar">
          <div class="search-box"><span>⌕</span><input id="audit-search" placeholder="搜索人员、动作或对象编号" /></div>
          <button class="primary-btn" data-action="create-backup">立即备份数据库</button>
        </div>
        <div class="audit-log-list">
          ${
            logs.length
              ? logs
                  .map(
                    (item) => `
                      <article class="audit-log-item" data-audit-search="${escapeHtml(
                        `${item.userName || ""} ${item.action} ${item.resourceId || ""} ${item.role || ""}`,
                      )}">
                        <div>
                          <strong>${escapeHtml(item.action)}</strong>
                          <p>${escapeHtml(item.userName || "系统")} · ${escapeHtml(item.role || "—")} · ${escapeHtml(item.resourceType)} ${escapeHtml(item.resourceId || "")}</p>
                        </div>
                        <span>${escapeHtml(formatDateTime(item.createdAt))}</span>
                      </article>
                    `,
                  )
                  .join("")
              : '<div class="empty-state">暂无审计记录</div>'
          }
        </div>
      </div>
      <div class="modal-foot"><button class="ghost-btn" type="button" data-modal-close>关闭</button></div>
    `,
    {
      width: "980px",
      modalClass: "leader-detail-modal",
      onMount(root) {
        root.querySelector("#audit-search")?.addEventListener("input", (event) => {
          const keyword = event.currentTarget.value.trim().toLowerCase();
          root.querySelectorAll(".audit-log-item").forEach((item) => {
            item.classList.toggle(
              "hidden",
              keyword && !item.dataset.auditSearch.toLowerCase().includes(keyword),
            );
          });
        });
      },
    },
  );
}

function exportDateLabel() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeExportEventName(value, fallback) {
  return String(value || "")
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80) || fallback;
}

function startBrowserDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function setExportError(root, message = "") {
  const line = root.querySelector("#export-error");
  if (!line) return;
  line.hidden = !message;
  line.textContent = message;
}

function openExportModal(kind) {
  const isLeaderReport = kind === "leader-daily";
  const title = isLeaderReport ? "导出治理日报" : "导出执行记录";
  const defaultEventName = isLeaderReport ? "治理日报" : "执行记录";
  const defaultFileName = `${exportDateLabel()}-${defaultEventName}.xls`;

  openModal(
    `
      <div class="modal-head">
        <h3>${title}</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="export-form">
        <div class="modal-body">
          <div class="form-grid">
            <div class="page-note">
              文件将以 Excel 工作簿格式生成。点击保存后会打开系统文件保存窗口，可自行选择任意本地位置。
              若当前浏览器不支持系统保存窗口，将使用浏览器下载并由浏览器询问或按默认下载目录保存。
            </div>
            <label>事件名称
              <input name="eventName" value="${escapeHtml(defaultEventName)}" maxlength="80" placeholder="例如：暴雨排水口复核" required />
            </label>
            <div class="export-file-preview">将保存为 <strong id="export-file-name">${escapeHtml(defaultFileName)}</strong></div>
            <div class="form-help">字体：微软雅黑；标题 16 磅加粗，表头 11 磅加粗，正文 11 磅。</div>
            <p class="form-error" id="export-error" role="alert" hidden></p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">选择位置并保存</button>
        </div>
      </form>
    `,
    {
      width: "680px",
      onMount(root, close) {
        const form = root.querySelector("#export-form");
        const eventInput = form.elements.eventName;
        const preview = form.querySelector("#export-file-name");
        const syncPreview = () => {
          const eventName = normalizeExportEventName(eventInput.value, defaultEventName);
          preview.textContent = `${exportDateLabel()}-${eventName}.xls`;
        };
        eventInput.addEventListener("input", syncPreview);
        root.querySelector("#export-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const submitButton = form.querySelector('[type="submit"]');
          const eventName = normalizeExportEventName(eventInput.value, defaultEventName);
          eventInput.value = eventName;
          syncPreview();
          setExportError(root);
          let fileHandle = null;
          if (typeof window.showSaveFilePicker === "function") {
            try {
              fileHandle = await window.showSaveFilePicker({
                suggestedName: `${exportDateLabel()}-${eventName}.xls`,
                types: [{
                  description: "Excel 工作簿",
                  accept: { "application/vnd.ms-excel": [".xls"] },
                }],
              });
            } catch (error) {
              if (error?.name === "AbortError") {
                toast("已取消导出，未生成文件", "info");
                return;
              }
              setExportError(root, `无法打开保存窗口：${error.message}`);
              return;
            }
          }
          submitButton.disabled = true;
          submitButton.textContent = "正在生成 Excel…";
          try {
            const exported = isLeaderReport
              ? await api.exportLeaderDaily({ eventName })
              : await api.exportSorties({ eventName });
            if (fileHandle) {
              const writable = await fileHandle.createWritable();
              await writable.write(exported.blob);
              await writable.close();
              close();
              toast(`Excel 已保存：${fileHandle.name || exported.fileName}`, "success");
            } else {
              startBrowserDownload(exported.blob, exported.fileName);
              close();
              toast(`Excel 下载已开始：${exported.fileName}`, "success");
            }
          } catch (error) {
            setExportError(root, `导出失败：${error.message}`);
          } finally {
            submitButton.disabled = false;
            submitButton.textContent = "选择位置并保存";
          }
        });
      },
    },
  );
}

async function openRiskModal(id) {
  const data = RISKS.find((item) => item.id === id);
  if (!data) {
    toast("未找到该风险事项", "error");
    return;
  }
  const evidence = await api.getEvidence({ eventId: id });
  openModal(
    `
      <div class="modal-head">
        <h3>风险事项详情与图片证明</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(data.priority, true)}
            ${statusPill(data.status, "blue")}
          </div>
          <h3>${escapeHtml(data.title)}</h3>
          <p>${escapeHtml(data.id)} · ${escapeHtml(data.category)} · ${escapeHtml(data.region)}</p>
        </div>
        <div class="risk-detail-grid">
          <div class="risk-evidence-panel">
            ${evidenceCollectionMarkup(evidence, "该风险事项尚未上传原始航拍图片")}
            <div class="evidence-caption">图片、外部告警与识别结果共同构成事件证据链</div>
          </div>
          <div class="risk-detail-side">
            <div class="detail-list">
              <div class="detail-row"><span>责任部门</span><b>${escapeHtml(data.department)}</b></div>
              <div class="detail-row"><span>当前状态</span><b>${statusPill(data.status, "blue")}</b></div>
              <div class="detail-row"><span>剩余时限</span><b>${escapeHtml(data.deadline)}</b></div>
              <div class="detail-row"><span>首次发现</span><b>${escapeHtml(data.time)}</b></div>
              <div class="detail-row"><span>坐标精度</span><b>GNSS 提示位置，需人工复核</b></div>
            </div>
            <div class="modal-subhead">处置时间线</div>
            <div class="timeline">
              <div class="timeline-item"><b>${escapeHtml(data.time)} 首次发现</b>航拍图片与业务规则触发疑似事件</div>
              <div class="timeline-item"><b>人工复核完成</b>业务运营确认事件并保留原始图片</div>
              <div class="timeline-item"><b>当前环节</b>${escapeHtml(data.status)} · 责任部门 ${escapeHtml(data.department)}</div>
            </div>
          </div>
        </div>
        <div class="page-note">管理领导可执行催办、升级和跨部门协调，但不会直接修改航线、ROI 或飞手参数。</div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
        <button class="primary-btn" type="button" data-action="escalate-risk" data-id="${escapeHtml(id)}">发起催办</button>
      </div>
    `,
    { width: "980px", modalClass: "leader-detail-modal" },
  );
}

async function openApprovalModal(id) {
  const data = APPROVALS.find((item) => item.id === id);
  if (!data) {
    toast("未找到该审批事项", "error");
    return;
  }
  let workOrder = null;
  let originalEvidence = [];
  let rectificationEvidence = [];
  if (data.workOrderId) {
    workOrder = await api.getWorkOrder(data.workOrderId);
    [originalEvidence, rectificationEvidence] = await Promise.all([
      workOrder.eventId
        ? api.getEvidence({ eventId: workOrder.eventId })
        : Promise.resolve([]),
      api.getEvidence({ workOrderId: data.workOrderId }),
    ]);
  }

  openModal(
    `
      <div class="modal-head">
        <h3>重大事项审批详情</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(data.priority, true)}
            ${statusPill(data.type, "blue")}
          </div>
          <h3>${escapeHtml(data.title)}</h3>
          <p>${escapeHtml(data.id)} · ${escapeHtml(data.requester)} · ${escapeHtml(formatDateTime(data.time))}</p>
        </div>
        <div class="compare-grid approval-compare">
          <section class="compare-card">
            <div class="compare-head"><span>整改前 / 第一次采集</span><span class="status-pill status-orange">原始证据</span></div>
            <div class="approval-evidence-panel">${evidenceCollectionMarkup(
              originalEvidence,
              "原始航拍证据尚未上传到本系统",
            )}</div>
          </section>
          <section class="compare-card">
            <div class="compare-head"><span>整改后 / 第二次采集</span><span class="status-pill status-green">待审批</span></div>
            <div class="approval-evidence-panel">${evidenceCollectionMarkup(
              rectificationEvidence,
              "该审批尚未关联整改证据",
            )}</div>
          </section>
        </div>
        <div class="approval-detail-grid">
          <div class="detail-list">
            <div class="detail-row"><span>审批类型</span><b>${escapeHtml(data.type)}</b></div>
            <div class="detail-row"><span>申请说明</span><b>${escapeHtml(data.desc)}</b></div>
            <div class="detail-row"><span>申请人员</span><b>${escapeHtml(data.requester)}</b></div>
            <div class="detail-row"><span>发起时间</span><b>${escapeHtml(formatDateTime(data.time))}</b></div>
            <div class="detail-row"><span>关联证据</span><b>${originalEvidence.length + rectificationEvidence.length} 个文件 · ${escapeHtml(data.workOrderId || "未关联工单")}</b></div>
          </div>
          <div>
            <div class="modal-subhead">审批时间线</div>
            <div class="timeline">
              <div class="timeline-item"><b>业务运营提交审批</b>附问题图片、整改图片和处置说明</div>
              <div class="timeline-item"><b>系统完整性检查</b>前后视角可比较，证据链完整</div>
              <div class="timeline-item"><b>等待管理领导决策</b>可选择批准或退回补充材料</div>
            </div>
          </div>
        </div>
        <label class="approval-comment">审批意见
          <textarea id="approval-comment" placeholder="填写批准或退回说明"></textarea>
        </label>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>取消</button>
        <button class="danger-btn" type="button" data-action="reject-approval" data-id="${escapeHtml(id)}">退回补充</button>
        <button class="primary-btn" type="button" data-action="approve" data-id="${escapeHtml(id)}">批准通过</button>
      </div>
    `,
    { width: "1040px", modalClass: "leader-detail-modal" },
  );
}

function openRoiCreateModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>新增巡检 ROI</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="roi-create-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>ROI 名称<input name="name" maxlength="80" required placeholder="例如：西门排水口" /></label>
            <div class="form-grid two">
              <label>所属区域<input name="region" maxlength="80" required placeholder="例如：西门片区" /></label>
              <label>风险等级
                <select name="priority">
                  <option value="S0">S0 高风险紧急</option>
                  <option value="S1">S1 较高优先级</option>
                  <option value="S2">S2 计划性维护</option>
                  <option value="S3">S3 常态化治理</option>
                </select>
              </label>
            </div>
            <div class="form-grid two">
              <label>ROI 类型
                <select name="type"><option>面状 ROI</option><option>点状 ROI</option><option>线状 ROI</option></select>
              </label>
              <label>问题类别<input name="category" maxlength="50" placeholder="例如：排水与积水" /></label>
            </div>
            <label>巡检要求<textarea name="requirement" maxlength="500" required placeholder="检查内容、拍摄对象和判定要求"></textarea></label>
            <label>规则说明<input name="rule" maxlength="200" placeholder="例如：暴雨预警触发 / 每周巡检" /></label>
            <fieldset class="roi-draw-field">
              <legend>ROI 范围</legend>
              <p class="citizen-muted">在地图上依次点击至少 3 个点完成圈选，或导入 GeoJSON 面数据。</p>
              <label class="secondary-btn file-button">导入 GeoJSON<input id="roi-file" type="file" accept=".geojson,.json,application/geo+json,application/json" /></label>
              <div class="roi-draw-map" id="roi-draw-map">
                <div class="map-grid-surface"></div>
                <svg class="roi-draw-overlay" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
              </div>
              <span class="roi-draw-status" data-roi-draw-status>尚未圈选</span>
            </fieldset>
            <p class="form-error" data-roi-error hidden></p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">保存 ROI</button>
        </div>
      </form>
    `,
    {
      width: "760px",
      onMount(root, close) {
        const map = root.querySelector("#roi-draw-map");
        const overlay = root.querySelector(".roi-draw-overlay");
        const status = root.querySelector("[data-roi-draw-status]");
        let points = [];
        let geometry = null;
        const paint = () => {
          overlay.innerHTML = points.length
            ? `<polygon points="${points.map(([x, y]) => `${x},${y}`).join(" ")}"></polygon>${points
                .map(([x, y], index) => `<circle cx="${x}" cy="${y}" r="1.8"><title>点 ${index + 1}</title></circle>`)
                .join("")}`
            : "";
          status.textContent = points.length
            ? `已圈选 ${points.length} 个点`
            : geometry
              ? "已导入面数据"
              : "尚未圈选";
        };
        map.addEventListener("click", (event) => {
          const rect = map.getBoundingClientRect();
          points.push([
            Number((((event.clientX - rect.left) / rect.width) * 100).toFixed(2)),
            Number((((event.clientY - rect.top) / rect.height) * 100).toFixed(2)),
          ]);
          geometry = null;
          paint();
        });
        root.querySelector("#roi-file").addEventListener("change", async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          try {
            const payload = JSON.parse(await file.text());
            const candidate = payload.type === "FeatureCollection"
              ? payload.features?.find((item) => ["Polygon", "MultiPolygon"].includes(item.geometry?.type))?.geometry
              : payload.type === "Feature"
                ? payload.geometry
                : payload;
            if (!candidate || !["Polygon", "MultiPolygon"].includes(candidate.type)) {
              throw new Error("文件未包含 Polygon 或 MultiPolygon 面数据");
            }
            geometry = candidate;
            points = [];
            root.querySelector("[data-roi-error]").hidden = true;
            paint();
          } catch (error) {
            root.querySelector("[data-roi-error]").hidden = false;
            root.querySelector("[data-roi-error]").textContent = error.message;
          }
        });
        root.querySelector("#roi-create-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const error = root.querySelector("[data-roi-error]");
          error.hidden = true;
          if (!geometry && points.length < 3) {
            error.hidden = false;
            error.textContent = "请至少圈选 3 个点，或导入 ROI 面数据";
            return;
          }
          const selectedGeometry = geometry || {
            type: "Polygon",
            coordinates: [[...points, points[0]].map(([x, y]) => [x, y])],
          };
          try {
            await api.createRoi({
              name: form.elements.name.value.trim(),
              type: form.elements.type.value,
              category: form.elements.category.value.trim() || "综合巡检",
              priority: form.elements.priority.value,
              region: form.elements.region.value.trim(),
              requirement: form.elements.requirement.value.trim(),
              rule: form.elements.rule.value.trim() || "按巡检规则执行",
              geometry: selectedGeometry,
            });
            close();
            toast("ROI 已创建并保存范围", "success");
            await render();
          } catch (submitError) {
            error.hidden = false;
            error.textContent = submitError.message;
          }
        });
      },
    },
  );
}

function openOpsStatModal(index) {
  const stat = OPS_STATS[index];
  if (!stat) return;
  const configs = [
    {
      title: "待规划巡检任务",
      items: TASKS.filter((task) =>
        ["待下发", "待审批", "待飞手规划"].includes(task.status),
      ),
      empty: "暂无待规划巡检任务。",
      render: (task) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(task.priority)}<strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(task.id)} · ${escapeHtml(task.region)} · ${task.rois} 个 ROI</span></div>
        <div>${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}<span>${escapeHtml(task.owner)}</span></div>
      </article>`,
    },
    {
      title: "待复核事件",
      items: EVENTS.filter((event) => event.status.includes("复核") || event.status.includes("复检")),
      empty: "暂无待复核事件。",
      render: (event) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(event.priority)}<strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.id)} · ${escapeHtml(event.region)}</span></div>
        <div>${statusPill(event.status, "orange")}<span>${escapeHtml(event.source)}</span></div>
      </article>`,
    },
    {
      title: "待派单问题",
      items: EVENTS.filter((event) => ["待部门整改", "待派单", "待复核确认"].includes(event.status)),
      empty: "暂无待派单问题。",
      render: (event) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(event.priority)}<strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.category)} · ${escapeHtml(event.region)}</span></div>
        <div>${statusPill(event.status, "orange")}<span>${escapeHtml(event.department || "责任部门待确认")}</span></div>
      </article>`,
    },
    {
      title: "待整改验收",
      items: WORK_ORDERS.filter((order) => order.column === "review"),
      empty: "暂无待整改验收工单。",
      render: (order) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(order.priority)}<strong>${escapeHtml(order.title)}</strong><span>${escapeHtml(order.id)} · ${escapeHtml(order.department)}</span></div>
        <div>${slaText(order.deadline, order.deadlineTone, order.deadlineAt)}<span>${escapeHtml(order.owner)}</span></div>
      </article>`,
    },
  ];
  const config = configs[index];
  if (!config) return;
  openModal(
    `
      <div class="modal-head"><h3>${escapeHtml(config.title)}</h3><button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button></div>
      <div class="modal-body">
        <div class="ops-stat-modal-summary">${escapeHtml(stat.label)} · ${escapeHtml(String(stat.value))} ${escapeHtml(stat.unit || "")}</div>
        ${config.items.length ? config.items.map(config.render).join("") : `<div class="empty-state">${escapeHtml(config.empty)}</div>`}
      </div>
      <div class="modal-foot"><button class="secondary-btn" type="button" data-modal-close>关闭</button></div>
    `,
    { width: "760px" },
  );
}

function eventForTask(taskId) {
  return EVENTS.find((event) => event.taskId === taskId) || null;
}

function focusDashboardEvent(eventId) {
  const pin = document.querySelector(`[data-map-event="${CSS.escape(eventId)}"]`);
  document.querySelectorAll(".map-event-pin.active").forEach((item) => item.classList.remove("active"));
  const mapCard = document.querySelector(".ops-dashboard-grid .map-card");
  if (!pin || !mapCard) return;
  pin.classList.add("active");
  mapCard.classList.add("map-focus-active");
  mapCard.style.setProperty("--map-focus-x", pin.style.left || "50%");
  mapCard.style.setProperty("--map-focus-y", pin.style.top || "50%");
}

function openDispatchedTaskDetail(taskId, eventId = "") {
  const explicitEvent = EVENTS.find((item) => item.id === eventId);
  const resolvedTaskId = taskId || explicitEvent?.taskId || "";
  const task = TASKS.find((item) => item.id === resolvedTaskId);
  const event =
    explicitEvent ||
    eventForTask(resolvedTaskId) ||
    EVENTS.find((item) => item.title === task?.title);
  if (!task && !event) {
    toast("未找到对应的已派任务或预警事件", "error");
    return;
  }
  if (event?.id) focusDashboardEvent(event.id);
  const title = task?.title || event?.title || "已派任务详情";
  const id = task?.id || event?.id || "";
  const priority = task?.priority || event?.priority || "S3";
  const status = task?.status || event?.status || "状态待确认";
  const region = task?.region || event?.region || "区域待确认";
  const owner = task?.owner || event?.department || "待分配";
  openModal(
    `
      <div class="modal-head"><h3>${escapeHtml(title)}</h3><button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button></div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">${priorityBadge(priority, true)}${statusPill(status, "blue")}</div>
          <p>${escapeHtml(id)} · ${escapeHtml(region)}</p>
        </div>
        <div class="detail-list">
          <div class="detail-row"><span>当前负责人</span><b>${escapeHtml(owner)}</b></div>
          <div class="detail-row"><span>任务区域</span><b>${escapeHtml(region)}</b></div>
          ${task?.deadline ? `<div class="detail-row detail-row-deadline"><span>处置期限</span><b>${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}</b></div>` : ""}
          ${event?.time ? `<div class="detail-row"><span>最初预警时间</span><b>${escapeHtml(formatWarningTime(event))}</b></div>` : ""}
          ${task?.requirement ? `<div class="detail-row"><span>执行要求</span><b>${escapeHtml(task.requirement)}</b></div>` : ""}
        </div>
      </div>
      <div class="modal-foot">
        <button class="secondary-btn" type="button" data-modal-close>关闭</button>
        ${event?.id ? `<button class="primary-btn" type="button" data-action="urge-dispatched-task" data-event-id="${escapeHtml(event.id)}" data-task-id="${escapeHtml(task?.id || "")}">催促</button>` : '<button class="primary-btn" type="button" disabled>暂无可催促对象</button>'}
      </div>
    `,
    { width: "720px" },
  );
}

function openTaskModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>创建 ROI 巡检任务</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="task-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>任务名称<input name="title" placeholder="例如：暴雨预警排水口核验" required /></label>
            <div class="form-grid two">
              <label>风险等级
                <select name="priority">
                  <option value="S0">S0 高风险紧急</option>
                  <option value="S1">S1 较高优先级</option>
                  <option value="S2">S2 计划性维护</option>
                  <option value="S3">S3 常态化治理</option>
                </select>
              </label>
              <label>任务来源
                <select name="type">
                  <option>周期任务</option>
                  <option>告警触发</option>
                  <option>外部告警</option>
                  <option>人工补录</option>
                </select>
              </label>
            </div>
            <label>巡检区域<input name="region" placeholder="例如：东门片区" required /></label>
            <fieldset class="roi-select-grid">
              <legend>选择任务 ROI <span data-roi-selection-count>已选 ${ROI_ITEMS.length} 个</span></legend>
              ${ROI_ITEMS.map(
                (roi) => `
                  <label>
                    <input type="checkbox" name="roiIds" value="${escapeHtml(roi.id)}" checked />
                    <span><strong>${escapeHtml(roi.name)}</strong><small>${escapeHtml(roi.id)} · ${escapeHtml(roi.region)}</small></span>
                  </label>
                `,
              ).join("")}
            </fieldset>
            ${deadlinePickerMarkup()}
            <label>拍摄要求<textarea name="requirement" placeholder="只描述业务目标和证据要求，不填写航点"></textarea></label>
            <div class="page-note">任务创建后先进入“待下发”；在任务列表中下发到现场执行组后，由飞手接单并独立设计航线。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">创建待下发任务</button>
        </div>
      </form>
    `,
    {
      width: "620px",
      onMount(root, close) {
        const syncRoiCount = () => {
          const count = root.querySelectorAll('input[name="roiIds"]:checked').length;
          root.querySelector("[data-roi-selection-count]").textContent = `已选 ${count} 个`;
        };
        root.querySelectorAll('input[name="roiIds"]').forEach((input) => {
          input.addEventListener("change", syncRoiCount);
        });
        root.querySelector("#task-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const roiIds = [...form.querySelectorAll('input[name="roiIds"]:checked')].map((input) => input.value);
          if (!roiIds.length) {
            toast("请至少选择一个任务 ROI", "error");
            return;
          }
          try {
            const deadline = readDeadline(form);
            await api.createTask({
              title: form.elements.title.value.trim(),
              priority: form.elements.priority.value,
              type: form.elements.type.value,
              source: `${form.elements.type.value} · 业务运营创建`,
              region: form.elements.region.value.trim(),
              rois: roiIds.length,
              roiIds,
              status: "待下发",
              statusTone: "gray",
              deadline: deadline.deadline,
              deadlineAt: deadline.deadlineAt,
              deadlineTone: form.elements.priority.value === "S0" ? "danger" : "warning",
              requirement: form.elements.requirement.value.trim() || "按 ROI 业务要求完成证据采集",
              owner: "待分配",
            });
            close();
            toast("任务已创建，等待下发到现场执行组", "success");
            render();
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
    },
  );
}

async function openEventModal(eventId) {
  const event = EVENTS.find((item) => item.id === eventId);
  const evidence = await api.getEvidence({ eventId });
  openModal(
    `
      <div class="modal-head">
        <h3>事件复核详情</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="event-side-top">
            ${priorityBadge(event?.priority || "S1")}
            ${statusPill(event?.status || "待复核", "orange")}
          </div>
          <h3 class="event-review-title">${escapeHtml(event?.title || "疑似事件")}</h3>
          <div class="detail-list">
            <div class="detail-row"><span>来源</span><b>${escapeHtml(event?.source || "视觉识别")}</b></div>
            <div class="detail-row"><span>置信度</span><b>${escapeHtml(event?.confidence || "88%")}</b></div>
            <div class="detail-row"><span>坐标</span><b>${escapeHtml(event?.coordinates || "待定位")}</b></div>
            <div class="detail-row"><span>处理建议</span><b>人工确认后再生成工单</b></div>
          </div>
          <div class="modal-subhead">事件原始证据</div>
          ${evidenceCollectionMarkup(evidence, "该事件尚无已上传的原始照片或视频")}
          <div class="page-note">模型输出只代表“疑似事件”，确认、升级或驳回均需保留人工操作记录。</div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
        <button class="danger-btn" type="button" data-action="reject-event" data-id="${escapeHtml(eventId)}">驳回误报</button>
        <button class="primary-btn" type="button" data-action="confirm-event" data-id="${escapeHtml(eventId)}">确认并派单</button>
      </div>
    `,
    { width: "820px", modalClass: "event-review-modal" },
  );
}

function openRectificationModal() {
  const workOrder = WORK_ORDERS.find((item) => item.id === activeRectificationWorkOrderId);
  if (!workOrder) {
    toast("请先选择需要整改的任务", "info");
    return;
  }
  if (!["todo", "doing"].includes(workOrder.column)) {
    toast("当前工单已提交或已关闭，请查看处理进度。", "info");
    return;
  }
  if (workOrder?.id) {
    activeRectificationWorkOrderId = workOrder.id;
  }
  const workOrderId = workOrder?.id || activeRectificationWorkOrderId;
  openModal(
    `
      <div class="modal-head">
        <h3>提交整改反馈</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="rectification-form">
        <div class="modal-body">
          <div class="form-grid">
            <div class="event-side-top">${priorityBadge(workOrder?.priority || "S0")}<span class="sla sla-danger">${escapeHtml(workOrder?.deadline || "待处理")}</span></div>
            <label>整改说明<textarea name="note" required placeholder="说明已清理的车辆、杂物或临时设施，以及现场恢复情况"></textarea></label>
            <label>现场整改证据
              <input name="photos" type="file" accept="image/*,video/*" capture="environment" multiple required />
            </label>
            <div class="evidence-check-list compact">
              <div class="check-item"><i class="check-icon">✓</i>提交时自动附加拍摄时间、GPS 和工单编号</div>
              <div class="check-item"><i class="check-icon">✓</i>建议包含全景照片、问题点近景和连续视频</div>
              <div class="check-item"><i class="check-icon">✓</i>S0 事件由管理领导最终确认，业务运营不能单独关闭</div>
            </div>
            <div class="page-note">提交后进入“待业务运营验收”。不会默认启动无人机复检；只有证据不足、争议或复发时才转无人机复核。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">提交整改证据</button>
        </div>
      </form>
    `,
    {
      onMount(root, close) {
        root.querySelector("#rectification-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const capturedLocation = await readCurrentLocation();
          await api.submitRectification({
            workOrderId,
            note: form.elements.note.value.trim(),
            files: [...form.elements.photos.files],
            capturedLocation,
          });
          close();
          toast("整改证据已提交，等待业务运营验收", "success");
          await render();
        });
      },
    },
  );
}

async function readCurrentLocation() {
  if (!navigator.geolocation) return null;
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(null), 2500);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        window.clearTimeout(timeout);
        resolve({
          longitude: position.coords.longitude,
          latitude: position.coords.latitude,
          accuracy: position.coords.accuracy,
        });
      },
      () => {
        window.clearTimeout(timeout);
        resolve(null);
      },
      {
        enableHighAccuracy: true,
        timeout: 2200,
        maximumAge: 0,
      },
    );
  });
}

async function reviewEvent(id, decision) {
  try {
    await api.reviewEvent(id, decision);
    document.querySelector("#modal-root").innerHTML = "";
    toast(decision === "confirm" ? "事件已确认，可生成整改工单" : "事件已驳回并归档为误报", "success");
    render();
  } catch (error) {
    toast(error.message, "error");
  }
}

function applyRiskFilters() {
  const form = document.querySelector("#risk-filter-form");
  if (!form) return;

  const keyword = document.querySelector("#risk-search-input")?.value.trim().toLowerCase() || "";
  const priority = document.querySelector("#risk-priority-filter")?.value || "";
  const department = document.querySelector("#risk-department-filter")?.value || "";
  const filtered = RISKS.filter((risk) => {
    const searchable = [risk.id, risk.title, risk.region, risk.category, risk.department]
      .join(" ")
      .toLowerCase();
    return (
      (!keyword || searchable.includes(keyword)) &&
      (!priority || risk.priority === priority) &&
      (!department || risk.department === department)
    );
  });

  const body = document.querySelector("#risk-table-body");
  if (body) {
    body.innerHTML = filtered.length
      ? riskRows(filtered)
      : '<tr><td colspan="7"><div class="empty-state">没有符合当前筛选条件的风险事项</div></td></tr>';
  }
  const count = document.querySelector("#risk-result-count");
  if (count) count.textContent = `共 ${filtered.length} 条，处置状态统一使用蓝色标识`;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function collectGeoJsonPositions(value, positions = []) {
  if (!Array.isArray(value)) return positions;
  if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
    positions.push([value[0], value[1]]);
    return positions;
  }
  value.forEach((item) => collectGeoJsonPositions(item, positions));
  return positions;
}

function updateMapImportPreview(markup) {
  const preview = document.querySelector("#map-import-preview");
  if (preview) preview.innerHTML = markup;
}

async function previewMapFile(file = pendingMapFile) {
  if (!file) {
    toast("请先选择地图文件", "error");
    return;
  }

  pendingMapFile = file;
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const nameInput = document.querySelector("#map-layer-name");
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = file.name.replace(/\.[^.]+$/, "");
  }

  updateMapImportPreview('<div class="map-import-loading">正在解析文件...</div>');

  try {
    if (extension === "geojson" || extension === "json") {
      const payload = JSON.parse(await file.text());
      const features =
        payload.type === "FeatureCollection"
          ? payload.features || []
          : payload.type === "Feature"
            ? [payload]
            : [];
      const positionLists = features.flatMap((feature) =>
        collectGeoJsonPositions(feature.geometry?.coordinates || []),
      );
      const bounds = positionLists.length
        ? [
            Math.min(...positionLists.map((item) => item[0])),
            Math.min(...positionLists.map((item) => item[1])),
            Math.max(...positionLists.map((item) => item[0])),
            Math.max(...positionLists.map((item) => item[1])),
          ]
        : null;
      pendingMapPreview = {
        featureSummary: `${features.length} 个 GeoJSON 要素`,
        details: bounds
          ? `范围：${bounds[0].toFixed(5)}, ${bounds[1].toFixed(5)} → ${bounds[2].toFixed(5)}, ${bounds[3].toFixed(5)}`
          : "未发现坐标范围",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>GeoJSON 解析成功</strong>
          <span>${escapeHtml(pendingMapPreview.featureSummary)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
          <span>文件：${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
        </div>
      `);
      return;
    }

    if (extension === "csv") {
      const rows = (await file.text())
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      pendingMapPreview = {
        featureSummary: `${Math.max(0, rows.length - 1)} 条坐标记录`,
        details: rows[0] ? `表头：${rows[0].replaceAll(",", " / ")}` : "未发现表头",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>CSV 解析成功</strong>
          <span>${escapeHtml(pendingMapPreview.featureSummary)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
          <span>导入后需要确认经纬度列和坐标系。</span>
        </div>
      `);
      return;
    }

    if (["png", "jpg", "jpeg"].includes(extension)) {
      const previewUrl = URL.createObjectURL(file);
      pendingMapPreview = {
        featureSummary: "栅格影像",
        details: "PNG/JPG 需要至少两个地面控制点后才能作为地理底图。",
      };
      updateMapImportPreview(`
        <div class="map-image-preview"><img src="${previewUrl}" alt="地图文件预览" /></div>
        <div class="map-preview-success">
          <strong>${escapeHtml(file.name)}</strong>
          <span>${formatFileSize(file.size)} · 需要地面控制点标定</span>
        </div>
      `);
      return;
    }

    if (extension === "tif" || extension === "tiff") {
      pendingMapPreview = {
        featureSummary: "GeoTIFF 正射影像",
        details: "正式接入后由后端读取地理参考、影像范围和缩略图。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>GeoTIFF 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    if (extension === "zip") {
      pendingMapPreview = {
        featureSummary: "地图 ZIP 压缩包",
        details: "后端将检查完整 SHP 文件集，或影像主文件与同名世界文件。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>SHP ZIP 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    if (extension === "kml") {
      pendingMapPreview = {
        featureSummary: "KML 矢量图层",
        details: "正式接入后由后端解析地标、线状和面状要素。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>KML 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    throw new Error("不支持的文件格式");
  } catch (error) {
    pendingMapPreview = null;
    updateMapImportPreview(`
      <div class="map-preview-error">
        <strong>文件预览失败</strong>
        <span>${escapeHtml(error.message)}</span>
      </div>
    `);
  }
}

async function confirmMapImport() {
  if (!pendingMapFile || !pendingMapPreview) {
    toast("请先选择并成功预览地图文件", "error");
    return;
  }

  const name = document.querySelector("#map-layer-name")?.value.trim();
  if (!name) {
    toast("请填写地图名称", "error");
    return;
  }

  const layer = await api.importMapLayer({
    name,
    fileName: pendingMapFile.name,
    fileSize: pendingMapFile.size,
    type: document.querySelector("#map-layer-type")?.value || "事件底图",
    coordinateSystem:
      document.querySelector("#map-coordinate-system")?.value || "WGS84",
    importMode: document.querySelector("#map-import-mode")?.value || "新图层",
    featureSummary: pendingMapPreview.featureSummary,
  }, pendingMapFile);

  registerImportedMapLayer(layer);
  updateMapImportPreview(`
    <div class="map-preview-success">
      <strong>地图已导入，等待发布</strong>
      <span>${escapeHtml(layer.name)}</span>
      <span>${escapeHtml(layer.type)} · ${escapeHtml(layer.coordinateSystem)}</span>
      <span>请在下方“当前地图图层”中完成发布。</span>
    </div>
  `);
  toast("地图图层已导入，当前状态为待发布", "success");
  pendingMapFile = null;
  pendingMapPreview = null;
}

async function publishMapLayer(layerId) {
  const result = await api.publishMapLayer(layerId);
  const layer = publishImportedMapLayer(layerId);
  if (!layer || result.status !== "PUBLISHED") {
    toast("图层发布失败", "error");
    return;
  }
  toast(`图层“${layer.name}”已发布到事件地图`, "success");
}

function bindGlobalActions() {
  document.addEventListener("click", async (event) => {
    try {
    const navMenuToggle = event.target.closest("[data-nav-menu-toggle]");
    if (navMenuToggle) {
      const item = navMenuToggle.closest("[data-nav-item]");
      openWorkspaceMenu(item);
      return;
    }
    if (!event.target.closest("[data-nav-item].has-children")) {
      closeWorkspaceMenus();
    }
    const mapEventButton = event.target.closest("[data-map-event]");
    if (mapEventButton) {
      openDispatchedTaskDetail("", mapEventButton.dataset.mapEvent);
      return;
    }
    if (!event.target.closest("[data-map-popover]")) {
      document.querySelectorAll("[data-map-popover]").forEach((item) => {
        item.hidden = true;
      });
    }
    const routeButton = event.target.closest("[data-route]");
    if (routeButton) {
      if (routeButton.dataset.route === "field-rectify") {
        const taskCard = routeButton.closest("[data-task-id]");
        if (taskCard?.dataset.taskId) {
          activeRectificationWorkOrderId = taskCard.dataset.taskId;
        } else {
          activeRectificationWorkOrderId = "";
        }
      }
      if (routeButton.dataset.route === "field-route") {
        const taskId =
          routeButton.dataset.taskId ||
          routeButton.closest("[data-task-id]")?.dataset.taskId;
        if (taskId && taskId !== activeRouteTaskId) {
          activeRouteTaskId = taskId;
          activeRoutePlanId = null;
        }
      }
      closeWorkspaceMenus();
      navigate(routeButton.dataset.route);
      return;
    }

    if (event.target.closest('[data-action="toggle-user-menu"]')) {
      document.querySelector("#user-dropdown")?.classList.toggle("hidden");
      return;
    }

    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.action;

    if (action === "retry-backend") {
      window.location.reload();
      return;
    }

    if (action === "open-ops-stat") {
      openOpsStatModal(Number(actionButton.dataset.statIndex));
      return;
    }

    if (action === "open-dispatched-task") {
      openDispatchedTaskDetail(actionButton.dataset.id);
      return;
    }

    if (action === "urge-dispatched-task") {
      actionButton.disabled = true;
      try {
        await api.urgeRisk(actionButton.dataset.eventId, "业务运营催促责任部门尽快处理");
        actionButton.textContent = "已催促";
        toast("催促已发送，并记录操作日志", "success");
      } catch (error) {
        actionButton.disabled = false;
        toast(error.message || "催促失败，请稍后重试", "error");
      }
      return;
    }

    if (action === "logout") {
      await api.logout().catch(() => {});
      clearSession();
      citizenReportToOpen = null;
      toast("已安全退出", "info");
      window.location.hash = "";
      renderLogin();
      return;
    }

    if (action === "open-citizen-report") {
      await api.markNotificationRead(actionButton.dataset.id);
      citizenReportToOpen = actionButton.dataset.report;
      closeNotifications?.();
      navigate(session.user.role === "citizen" ? "citizen-reports" : "ops-citizen-reports");
      return;
    }

    if (action === "change-password") {
      openPasswordModal();
      return;
    }

    if (action === "edit-profile") {
      openProfileModal();
      return;
    }

    if (action === "select-map-file") {
      document.querySelector("#map-file-input")?.click();
      return;
    }

    if (action === "preview-map-file") {
      await previewMapFile();
      return;
    }

    if (action === "confirm-map-import") {
      await confirmMapImport();
      return;
    }

    if (action === "publish-map-layer") {
      await publishMapLayer(actionButton.dataset.id);
      return;
    }

    if (action === "open-notifications") {
      await openNotificationsModal();
      return;
    }

    if (action === "read-notification") {
      await api.markNotificationRead(actionButton.dataset.id);
      unreadNotifications = Math.max(0, unreadNotifications - 1);
      await render();
      await openNotificationsModal();
      return;
    }

    if (action === "open-audit-logs") {
      document.querySelector("#user-dropdown")?.classList.add("hidden");
      await openAuditLogsModal();
      return;
    }

    if (action === "create-backup") {
      const backup = await api.createBackup();
      toast(`数据库备份已生成：${backup.path}`, "success");
      return;
    }

    if (action === "export-report") {
      openExportModal("leader-daily");
      return;
    }

    if (action === "export-flight-record") {
      openExportModal("sortie-records");
      return;
    }

    if (action === "escalate-risk") {
      await api.urgeRisk(actionButton.dataset.id, "管理领导发起催办");
      document.querySelector("#modal-root").innerHTML = "";
      toast("催办已发送至责任部门，并记录审计日志", "success");
      await render();
      return;
    }

    if (action === "reset-risk-filters") {
      document.querySelector("#risk-filter-form")?.reset();
      applyRiskFilters();
      return;
    }

    if (action === "view-risk") {
      await openRiskModal(actionButton.dataset.id);
      return;
    }

    if (action === "open-approval") {
      await openApprovalModal(actionButton.dataset.id);
      return;
    }

    if (action === "approve") {
      const comment =
        document.querySelector("#approval-comment")?.value.trim() ||
        "管理领导批准通过";
      await api.reviewApproval(actionButton.dataset.id, "approve", comment);
      document.querySelector("#modal-root").innerHTML = "";
      toast("审批已通过，记录已写入审计日志", "success");
      await render();
      return;
    }

    if (action === "reject-approval") {
      const comment =
        document.querySelector("#approval-comment")?.value.trim() ||
        "请业务运营补充材料后重新提交";
      await api.reviewApproval(actionButton.dataset.id, "reject", comment);
      document.querySelector("#modal-root").innerHTML = "";
      toast("事项已退回业务运营补充材料", "info");
      await render();
      return;
    }

    if (action === "create-task") {
      openTaskModal();
      return;
    }

    if (action === "view-task") {
      await openTaskDetailModal(actionButton.dataset.id);
      return;
    }

    if (action === "send-task") {
      await api.dispatchTask(actionButton.dataset.id, "现场执行组");
      toast("ROI 任务已下发至现场执行人员", "success");
      await render();
      return;
    }

    if (action === "claim-task") {
      await api.claimTask(actionButton.dataset.id);
      toast("任务已接单并归入你的个人任务", "success");
      await render();
      return;
    }

    if (action === "new-roi") {
      openRoiCreateModal();
      return;
    }

    if (action === "edit-roi") {
      toast("ROI 编辑功能将在下一步接入", "info");
      return;
    }

    if (action === "open-event") {
      await openEventModal(actionButton.dataset.id);
      return;
    }

    if (action === "confirm-event") {
      reviewEvent(actionButton.dataset.id, "confirm");
      return;
    }

    if (action === "reject-event") {
      reviewEvent(actionButton.dataset.id, "reject");
      return;
    }

    if (action === "manual-review") {
      toast("已转入人工现场核查，并保留原事件链", "info");
      return;
    }

    if (action === "dispatch-workorder") {
      openWorkOrderCreateModal();
      return;
    }

    if (action === "view-workorder") {
      await openWorkOrderDetailModal(actionButton.dataset.id);
      return;
    }

    if (action === "return-evidence") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "RETURN",
        method: "PHOTO",
        comment: "要求补充全景照片或连续视频",
      });
      toast("已退回责任部门补充现场照片或连续视频", "info");
      await render();
      return;
    }

    if (action === "manual-onsite-review") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "ONSITE_REVIEW",
        method: "ONSITE",
        comment: "转现场监督人员独立复核",
      });
      toast("已转现场监督复核，将由人工独立确认整改结果", "success");
      await render();
      return;
    }

    if (action === "request-uav-recheck" || action === "request-verification") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "UAV_RECHECK",
        method: "UAV",
        comment: "证据不足或存在争议，转同点位无人机复核",
      });
      toast("已转无人机复检，等待飞手确认同点位复检航线", "success");
      await render();
      return;
    }

    if (action === "submit-management-verification") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "PASS",
        method: "PHOTO",
        comment: "现场照片与连续视频初验合理，提交 S0 管理确认",
      });
      toast("整改证据验收通过；S0 工单已提交管理领导最终确认", "success");
      await render();
      return;
    }

    if (action === "pass-verification") {
      toast("验收通过，事件已关闭并生成整改证据包", "success");
      return;
    }

    if (action === "clear-route") {
      clearRoutePoints();
      toast("航点已清空，可在地图上重新添加", "info");
      return;
    }

    if (action === "validate-route") {
      if (!activeRoutePlanId) {
        toast("请先保存航线草稿，再执行基础坐标校验", "info");
        return;
      }
      const validation = await api.validateRoutePlan(activeRoutePlanId);
      renderRouteValidation(validation);
      toast(
        validation.valid
          ? "基础校验通过；正式空间与飞机性能校验仍待相关数据接入"
          : `基础校验未通过：${validation.issues.join("；")}`,
        validation.valid ? "info" : "error",
      );
      return;
    }

    if (action === "save-route") {
      const draft = getRouteDraft();
      if (!draft.waypoints.length) {
        toast("航线没有航点，无法保存", "error");
        return;
      }
      const route = await api.saveRoutePlan({
        taskId: activeRouteTaskId || FLIGHT_TASKS[0]?.id,
        version: "V3",
        waypoints: draft.waypoints,
        parameters: draft.parameters,
      });
      activeRoutePlanId = route.id;
      const validation = await api.validateRoutePlan(route.id);
      renderRouteValidation(validation);
      toast(
        validation.valid
          ? `航线草稿 ${route.id} 已保存，基础校验通过`
          : `航线草稿 ${route.id} 已保存，但校验未通过：${validation.issues.join("；")}`,
        validation.valid ? "success" : "error",
      );
      return;
    }

    if (action === "route-layer") {
      document.querySelectorAll('[data-action="route-layer"]').forEach((item) => item.classList.remove("active"));
      actionButton.classList.add("active");
      return;
    }

    if (action === "start-flight" || action === "fake-upload") {
      toast(
        action === "start-flight"
          ? "飞机尚在开发中，当前不会发送真实起飞指令"
          : "请使用整改反馈中的 App 现场取证入口",
        "info",
      );
      return;
    }

    if (action === "open-rectification" || action === "capture-rectification-evidence") {
      openRectificationModal();
    }
    } catch (error) {
      toast(error.message || "操作失败，请稍后重试", "error");
    }
  });

  document.addEventListener("submit", (event) => {
    if (event.target.id === "risk-filter-form") {
      event.preventDefault();
      applyRiskFilters();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeWorkspaceMenus();
    const button = event.target.closest('[role="button"][data-action]');
    if (button && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      button.click();
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-rectification-task-select]")) {
      activeRectificationWorkOrderId = event.target.value;
      void render();
      return;
    }
    if (event.target.id === "map-file-input" && event.target.files?.[0]) {
      void previewMapFile(event.target.files[0]);
    }
  });

  document.addEventListener("dragover", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (dropZone) {
      event.preventDefault();
      dropZone.classList.add("dragging");
    }
  });

  document.addEventListener("dragleave", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (dropZone) dropZone.classList.remove("dragging");
  });

  document.addEventListener("drop", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (!dropZone) return;
    event.preventDefault();
    dropZone.classList.remove("dragging");
    const file = event.dataTransfer?.files?.[0];
    if (file) void previewMapFile(file);
  });

  document.addEventListener("pointerover", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) openWorkspaceMenu(item);
  });

  document.addEventListener("pointerout", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) {
      item.classList.remove("menu-open");
      item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
      item.querySelector(".nav-dropdown")?.classList.remove("open");
    }
  });

  document.addEventListener("focusin", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item) openWorkspaceMenu(item);
  });

  document.addEventListener("focusout", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) {
      item.classList.remove("menu-open");
      item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
      item.querySelector(".nav-dropdown")?.classList.remove("open");
    }
  });

  window.addEventListener("scroll", () => closeWorkspaceMenus(), true);
  window.addEventListener("resize", () => closeWorkspaceMenus());

  document.addEventListener("click", (event) => {
    const menu = document.querySelector("#user-dropdown");
    if (!menu || menu.classList.contains("hidden")) return;
    if (!event.target.closest(".user-menu")) {
      menu.classList.add("hidden");
    }
  });
}

window.addEventListener("hashchange", () => void render());
window.addEventListener("focus", () => void refreshCitizenIndicators());
window.setInterval(() => {
  if (!document.hidden) void refreshCitizenIndicators();
}, 45000);

async function bootstrap() {
  bindGlobalActions();
  renderStartupLoading();

  try {
    const [health] = await Promise.all([
      api.health(),
      new Promise((resolve) => window.setTimeout(resolve, 450)),
    ]);
    backendHealth = health;
  } catch (error) {
    renderBackendFailure(error.message);
    return;
  }

  if (!session) {
    renderLogin();
    return;
  }

  try {
    const currentUser = await api.me();
    saveSession({ ...session, user: currentUser });
    if (!getCurrentPage()) {
      window.location.hash = getWorkspaceMeta(currentUser).home;
    } else {
      render();
    }
  } catch {
    clearSession();
    renderLogin("登录状态已失效，请重新登录。");
  }
}

void bootstrap();
