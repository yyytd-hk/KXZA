import { PRIORITY_META } from "./data.js";

export const API_ENDPOINTS = {
  health: "/api/health",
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
  operationsDashboard: "/api/operations/dashboard",
  rois: "/api/rois",
  rules: "/api/inspection-rules",
  tasks: "/api/tasks",
  events: "/api/events",
  workOrders: "/api/work-orders",
  verifications: "/api/verification-tasks",
  fieldTasks: "/api/field/my-tasks",
  rectificationRecords: "/api/field/rectification-records",
  routePlans: "/api/route-plans",
  sorties: "/api/sorties",
  uploadEvidence: "/api/files/evidence",
  mapLayers: "/api/map-layers",
  mapLayerImport: "/api/map-layers/import",
  recognitionJobs: "/api/recognition-jobs",
  auditLogs: "/api/audit-logs",
  departments: "/api/departments",
  devices: "/api/devices",
  notifications: "/api/notifications",
  evidence: "/api/evidence",
  createWorkOrder: "/api/work-orders",
  systemBackup: "/api/system/backup",
  exportLeaderDaily: "/api/exports/leader-daily",
  exportSorties: "/api/exports/sorties",
};

const USE_DOMAIN_MOCK = false;
const API_BASE_URL = "";

export const PASSWORD_PATTERN = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z\d]{6,}$/;

export function validatePassword(password) {
  return PASSWORD_PATTERN.test(password);
}

export function getPasswordRuleText() {
  return "不少于 6 位，必须同时包含英文字母和数字，且只允许英文字母和数字";
}

export async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const isFormData = options.body instanceof FormData;
  if (options.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Accept", "application/json");
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers,
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok || payload.code !== 0) {
    throw new Error(payload.message || `请求失败：${response.status}`);
  }

  return payload.data ?? null;
}

function responseFileName(response, fallback) {
  const disposition = response.headers.get("Content-Disposition") || "";
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (!encoded) return fallback;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return fallback;
  }
}

async function requestDownload(path, options = {}, fallbackName = "导出.xls") {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  headers.set("Accept", "application/vnd.ms-excel, application/json");
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || `导出失败：${response.status}`);
  }
  const contentType = response.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || "导出失败：服务器未返回文件");
  }
  return {
    blob: await response.blob(),
    fileName: responseFileName(response, fallbackName),
  };
}

export const api = {
  mode: USE_DOMAIN_MOCK ? "auth-http-domain-mock" : "http",

  async health() {
    const health = await request(API_ENDPOINTS.health, { cache: "no-store" });
    if (health.mode !== "sqlite-database") {
      throw new Error("检测到旧版或非 SQLite 后端，请通过一键启动窗口重新启动");
    }
    return health;
  },

  async getCaptcha() {
    return request(API_ENDPOINTS.captcha, { cache: "no-store" });
  },

  async login({ username, password, role, captchaId, captchaCode }) {
    return request(API_ENDPOINTS.login, {
      method: "POST",
      body: JSON.stringify({ username, password, role, captchaId, captchaCode }),
    });
  },

  async register({
    username,
    name,
    department,
    password,
    role,
    fieldPosition,
    captchaId,
    captchaCode,
    registrationCode,
  }) {
    return request(API_ENDPOINTS.register, {
      method: "POST",
      body: JSON.stringify({
        username,
        name,
        department,
        password,
        role,
        fieldPosition,
        captchaId,
        captchaCode,
        registrationCode,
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
    return request(API_ENDPOINTS.leaderDashboard);
  },

  async getRisks() {
    return request(API_ENDPOINTS.leaderRisks);
  },

  async getApprovals() {
    return request(API_ENDPOINTS.leaderApprovals);
  },

  async getPerformance() {
    return request(API_ENDPOINTS.leaderPerformance);
  },

  async getOperationsDashboard() {
    return request(API_ENDPOINTS.operationsDashboard);
  },

  async getRois() {
    return request(API_ENDPOINTS.rois);
  },

  async createRoi(payload) {
    return request(API_ENDPOINTS.rois, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async getTasks() {
    return request(API_ENDPOINTS.tasks);
  },

  async getTask(taskId) {
    return request(`${API_ENDPOINTS.tasks}/${encodeURIComponent(taskId)}`);
  },

  async createTask(payload) {
    return request(API_ENDPOINTS.tasks, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async dispatchTask(taskId, owner = "现场执行组") {
    return request(`${API_ENDPOINTS.tasks}/${encodeURIComponent(taskId)}/dispatch`, {
      method: "POST",
      body: JSON.stringify({ owner }),
    });
  },

  async claimTask(taskId) {
    return request(`${API_ENDPOINTS.tasks}/${encodeURIComponent(taskId)}/claim`, {
      method: "POST",
      body: "{}",
    });
  },

  async getEvents() {
    return request(API_ENDPOINTS.events);
  },

  async reviewEvent(eventId, decision, note = "") {
    return request(`${API_ENDPOINTS.events}/${encodeURIComponent(eventId)}/review`, {
      method: "POST",
      body: JSON.stringify({ decision, note }),
    });
  },

  async getWorkOrders() {
    return request(API_ENDPOINTS.workOrders);
  },

  async createWorkOrder(payload) {
    return request(API_ENDPOINTS.createWorkOrder, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async getWorkOrder(workOrderId) {
    return request(`${API_ENDPOINTS.workOrders}/${encodeURIComponent(workOrderId)}`);
  },

  async getEvidence({ workOrderId = "", eventId = "" } = {}) {
    const query = new URLSearchParams();
    if (workOrderId) query.set("workOrderId", workOrderId);
    if (eventId) query.set("eventId", eventId);
    return request(`${API_ENDPOINTS.evidence}?${query.toString()}`);
  },

  async getFieldTasks() {
    return request(API_ENDPOINTS.fieldTasks);
  },

  async getRectificationRecords() {
    return request(API_ENDPOINTS.rectificationRecords);
  },

  async getFlightRecords() {
    return request(API_ENDPOINTS.sorties);
  },

  async saveRoutePlan({ taskId, version, waypoints, parameters }) {
    return request(API_ENDPOINTS.routePlans, {
      method: "POST",
      body: JSON.stringify({
        taskId,
        version,
        waypoints,
        parameters,
        coordinateSystem: "WGS84",
      }),
    });
  },

  async validateRoutePlan(routePlanId) {
    return request(
      `${API_ENDPOINTS.routePlans}/${encodeURIComponent(routePlanId)}/validate`,
      {
        method: "POST",
        body: "{}",
      },
    );
  },

  async submitRectification({ workOrderId, note, files = [], capturedLocation = null }) {
    const evidenceFileIds = [];
    for (const file of files) {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("workOrderId", workOrderId);
      form.append("capturedAt", new Date().toISOString());
      if (Number.isFinite(capturedLocation?.longitude)) {
        form.append("longitude", String(capturedLocation.longitude));
      }
      if (Number.isFinite(capturedLocation?.latitude)) {
        form.append("latitude", String(capturedLocation.latitude));
      }
      form.append("captureSource", "APP_CAMERA");
      const uploaded = await request(API_ENDPOINTS.uploadEvidence, {
        method: "POST",
        body: form,
      });
      evidenceFileIds.push(uploaded.fileId);
    }
    return request(
      `${API_ENDPOINTS.workOrders}/${encodeURIComponent(workOrderId)}/rectification`,
      {
        method: "POST",
        body: JSON.stringify({
          workOrderId,
          note,
          evidenceFileIds,
          captureSource: "APP_CAMERA",
        }),
      },
    );
  },

  async reviewRectificationEvidence({ workOrderId, decision, method, comment }) {
    return request(
      `${API_ENDPOINTS.workOrders}/${encodeURIComponent(workOrderId)}/verify-evidence`,
      {
        method: "POST",
        body: JSON.stringify({ decision, method, comment }),
      },
    );
  },

  async importMapLayer(payload, file = null) {
    if (file) {
      const form = new FormData();
      form.append("file", file, file.name);
      for (const [key, value] of Object.entries(payload)) {
        if (value != null) form.append(key, String(value));
      }
      return request(API_ENDPOINTS.mapLayerImport, {
        method: "POST",
        body: form,
      });
    }
    return request(API_ENDPOINTS.mapLayerImport, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async publishMapLayer(layerId) {
    return request(
      `${API_ENDPOINTS.mapLayers}/${encodeURIComponent(layerId)}/publish`,
      {
        method: "POST",
        body: "{}",
      },
    );
  },

  async getMapLayers() {
    return request(API_ENDPOINTS.mapLayers);
  },

  async urgeRisk(riskId, comment = "") {
    return request(`${API_ENDPOINTS.leaderRisks}/${encodeURIComponent(riskId)}/urge`, {
      method: "POST",
      body: JSON.stringify({ comment }),
    });
  },

  async reviewApproval(approvalId, action, comment = "") {
    return request(
      `${API_ENDPOINTS.leaderApprovals}/${encodeURIComponent(approvalId)}/${action}`,
      {
        method: "POST",
        body: JSON.stringify({ comment }),
      },
    );
  },

  async getDepartments() {
    return request(API_ENDPOINTS.departments);
  },

  async getNotifications(status = "") {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    return request(`${API_ENDPOINTS.notifications}${query}`);
  },

  async markNotificationRead(notificationId) {
    return request(
      `${API_ENDPOINTS.notifications}/${encodeURIComponent(notificationId)}/read`,
      {
        method: "POST",
        body: "{}",
      },
    );
  },

  async getAuditLogs(limit = 100) {
    return request(`${API_ENDPOINTS.auditLogs}?limit=${encodeURIComponent(limit)}`);
  },

  async createBackup() {
    return request(API_ENDPOINTS.systemBackup, {
      method: "POST",
      body: "{}",
    });
  },

  async exportLeaderDaily(options = {}) {
    return requestDownload(API_ENDPOINTS.exportLeaderDaily, {
      method: "POST",
      body: JSON.stringify(options),
    }, "治理日报.xls");
  },

  async exportSorties(options = {}) {
    return requestDownload(API_ENDPOINTS.exportSorties, {
      method: "POST",
      body: JSON.stringify(options),
    }, "执行记录.xls");
  },

  getPriorityMeta(code) {
    return PRIORITY_META[code];
  },
};
