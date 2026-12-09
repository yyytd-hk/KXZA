import { PRIORITY_META } from "./data.js";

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
  operationsDashboard: "/api/operations/dashboard",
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
  recognitionJobs: "/api/recognition-jobs",
  auditLogs: "/api/audit-logs",
  departments: "/api/departments",
  devices: "/api/devices",
  notifications: "/api/notifications",
  evidence: "/api/evidence",
  createWorkOrder: "/api/work-orders",
  systemBackup: "/api/system/backup",
  exportLeaderDaily: "/api/exports/leader-daily.csv",
  exportSorties: "/api/exports/sorties.csv",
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

async function request(path, options = {}) {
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

async function download(path) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    headers: { Accept: "text/csv,application/octet-stream" },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || `下载失败：${response.status}`);
  }
  const disposition = response.headers.get("content-disposition") || "";
  const encodedName = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  return {
    blob: await response.blob(),
    fileName: encodedName ? decodeURIComponent(encodedName) : "空巡城安导出文件",
  };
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

  async exportLeaderDaily() {
    return download(API_ENDPOINTS.exportLeaderDaily);
  },

  async exportSorties() {
    return download(API_ENDPOINTS.exportSorties);
  },

  getPriorityMeta(code) {
    return PRIORITY_META[code];
  },
};
