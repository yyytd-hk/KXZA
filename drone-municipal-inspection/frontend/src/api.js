import {
  APPROVALS,
  EVENTS,
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  LEADER_STATS,
  OPS_STATS,
  PERFORMANCE,
  PRIORITY_META,
  RISKS,
  ROI_ITEMS,
  TASKS,
  WORK_ORDERS,
} from "./data.js";

export const API_ENDPOINTS = {
  captcha: "/api/auth/captcha",
  login: "/api/auth/login",
  register: "/api/auth/register",
  logout: "/api/auth/logout",
  me: "/api/auth/me",
  changePassword: "/api/account/password",
  profile: "/api/account/profile",
  leaderDashboard: "/api/leader/dashboard",
  leaderRisks: "/api/leader/risks",
  leaderApprovals: "/api/leader/approvals",
  leaderPerformance: "/api/leader/performance",
  rois: "/api/rois",
  rules: "/api/inspection-rules",
  tasks: "/api/tasks",
  events: "/api/events",
  workOrders: "/api/work-orders",
  verifications: "/api/verification-tasks",
  fieldTasks: "/api/field/my-tasks",
  routePlans: "/api/route-plans",
  sorties: "/api/sorties",
  uploadEvidence: "/api/files/evidence",
  mapLayers: "/api/map-layers",
  mapLayerImport: "/api/map-layers/import",
};

const USE_DOMAIN_MOCK = true;
const API_BASE_URL = "";

export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d]{6,}$/;

export function validatePassword(password) {
  return PASSWORD_PATTERN.test(password);
}

export function getPasswordRuleText() {
  return "不少于 6 位，必须同时包含英文字母和数字，且只允许英文字母和数字";
}

function delay(ms = 180) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok || payload.code !== 0) {
    throw new Error(payload.message || `请求失败：${response.status}`);
  }

  return payload.data ?? null;
}

export const api = {
  mode: USE_DOMAIN_MOCK ? "auth-http-domain-mock" : "http",

  async getCaptcha() {
    return request(API_ENDPOINTS.captcha, { cache: "no-store" });
  },

  async login({ username, password, role, captchaId, captchaCode }) {
    return request(API_ENDPOINTS.login, {
      method: "POST",
      body: JSON.stringify({ username, password, role, captchaId, captchaCode }),
    });
  },

  async register({ username, name, department, password, role, captchaId, captchaCode }) {
    return request(API_ENDPOINTS.register, {
      method: "POST",
      body: JSON.stringify({
        username,
        name,
        department,
        password,
        role,
        captchaId,
        captchaCode,
      }),
    });
  },

  async logout() {
    return request(API_ENDPOINTS.logout, { method: "POST" });
  },

  async me() {
    return request(API_ENDPOINTS.me);
  },

  async changePassword({ username, currentPassword, newPassword }) {
    return request(API_ENDPOINTS.changePassword, {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  },

  async getProfile() {
    return request(API_ENDPOINTS.profile);
  },

  async updateProfile({ name, department }) {
    return request(API_ENDPOINTS.profile, {
      method: "PATCH",
      body: JSON.stringify({ name, department }),
    });
  },

  async getLeaderDashboard() {
    return {
      stats: LEADER_STATS,
      risks: RISKS,
      prioritySummary: [
        { code: "S0", count: 2, note: "立即响应" },
        { code: "S1", count: 4, note: "原则上当日处置" },
        { code: "S2", count: 7, note: "24 小时内安排" },
        { code: "S3", count: 12, note: "按计划安排" },
      ],
      performance: PERFORMANCE,
    };
  },

  async getRisks() {
    return [...RISKS].sort((a, b) => a.priority.localeCompare(b.priority));
  },

  async getApprovals() {
    return APPROVALS;
  },

  async getPerformance() {
    return PERFORMANCE;
  },

  async getOperationsDashboard() {
    return {
      stats: OPS_STATS,
      tasks: TASKS,
      events: EVENTS,
      workOrders: WORK_ORDERS,
    };
  },

  async getRois() {
    return ROI_ITEMS;
  },

  async getTasks() {
    return [...TASKS].sort((a, b) => a.priority.localeCompare(b.priority));
  },

  async createTask(payload) {
    await delay();
    const task = {
      id: `TASK-${Date.now().toString().slice(-8)}`,
      status: "待飞手规划",
      statusTone: "blue",
      owner: "待分配",
      ...payload,
    };
    TASKS.unshift(task);
    return task;
  },

  async getEvents() {
    return EVENTS;
  },

  async reviewEvent(eventId, decision, note = "") {
    await delay();
    const event = EVENTS.find((item) => item.id === eventId);
    if (!event) {
      throw new Error("事件不存在");
    }
    event.status = decision === "confirm" ? "已确认" : "已驳回";
    event.reviewNote = note;
    return event;
  },

  async getWorkOrders() {
    return WORK_ORDERS;
  },

  async getFieldTasks() {
    return FLIGHT_TASKS;
  },

  async getFlightRecords() {
    return FLIGHT_RECORDS;
  },

  async saveRoutePlan({ taskId, version, waypoints, parameters }) {
    await delay(240);
    return {
      id: `ROUTE-${Date.now().toString().slice(-8)}`,
      taskId,
      version,
      waypoints,
      parameters,
      status: "draft",
      savedAt: new Date().toISOString(),
    };
  },

  async submitRectification({ workOrderId, note, photos }) {
    await delay(240);
    return {
      workOrderId,
      note,
      photoCount: photos.length,
      captureSource: "APP_CAMERA",
      status: "PENDING_OPERATIONS_REVIEW",
      submittedAt: new Date().toISOString(),
    };
  },

  async reviewRectificationEvidence({ workOrderId, decision, method, comment }) {
    await delay(240);
    return {
      workOrderId,
      decision,
      method,
      comment,
      requiresManagementConfirmation: method === "PHOTO" && decision === "PASS",
      reviewedAt: new Date().toISOString(),
    };
  },

  async importMapLayer(payload) {
    await delay(320);
    return {
      id: `MAP-${Date.now().toString().slice(-8)}`,
      ...payload,
      status: "PENDING_PUBLISH",
      importedAt: new Date().toISOString(),
    };
  },

  async publishMapLayer(layerId) {
    await delay(220);
    return {
      id: layerId,
      status: "PUBLISHED",
      publishedAt: new Date().toISOString(),
    };
  },

  getPriorityMeta(code) {
    return PRIORITY_META[code];
  },
};
