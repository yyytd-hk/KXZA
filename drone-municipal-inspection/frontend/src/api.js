import {
  APPROVALS,
  DEMO_USERS,
  EVENTS,
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  LEADER_STATS,
  OPS_STATS,
  PERFORMANCE,
  PRIORITY_META,
  RISKS,
  ROI_ITEMS,
  ROLE_META,
  TASKS,
  WORK_ORDERS,
} from "./data.js";

export const API_ENDPOINTS = {
  captcha: "/api/auth/captcha",
  login: "/api/auth/login",
  logout: "/api/auth/logout",
  me: "/api/auth/me",
  changePassword: "/api/account/password",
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
};

const USE_MOCK = true;
const API_BASE_URL = "http://127.0.0.1:3000";
const PASSWORD_PREFIX = "kxza.password.";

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

function getStoredPassword(user) {
  const stored = window.localStorage.getItem(`${PASSWORD_PREFIX}${user.username}`);
  return stored || user.password;
}

function storePassword(username, password) {
  window.localStorage.setItem(`${PASSWORD_PREFIX}${username}`, password);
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

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.message || `请求失败：${response.status}`);
  }

  return response.status === 204 ? null : response.json();
}

export const api = {
  mode: USE_MOCK ? "mock" : "http",

  async login({ username, password, role }) {
    await delay(260);
    if (USE_MOCK) {
      const user = Object.values(DEMO_USERS).find(
        (item) => item.username === username.trim() && item.role === role,
      );
      if (!user) {
        throw new Error("账号与所选身份不匹配，请检查后重试");
      }
      if (getStoredPassword(user) !== password) {
        throw new Error("账号或密码错误");
      }

      return {
        token: `mock-${role}-${Date.now()}`,
        user: {
          username: user.username,
          name: user.name,
          department: user.department,
          role: user.role,
          roleLabel: ROLE_META[user.role].label,
        },
      };
    }

    return request(API_ENDPOINTS.login, {
      method: "POST",
      body: JSON.stringify({ username, password, role }),
    });
  },

  async logout() {
    if (USE_MOCK) {
      await delay(80);
      return null;
    }
    return request(API_ENDPOINTS.logout, { method: "POST" });
  },

  async me() {
    if (USE_MOCK) {
      return null;
    }
    return request(API_ENDPOINTS.me);
  },

  async changePassword({ username, currentPassword, newPassword }) {
    await delay(220);
    const user = Object.values(DEMO_USERS).find((item) => item.username === username);
    if (!user) {
      throw new Error("账号不存在");
    }
    if (getStoredPassword(user) !== currentPassword) {
      throw new Error("当前密码不正确");
    }
    if (!validatePassword(newPassword)) {
      throw new Error(`新密码不符合规则：${getPasswordRuleText()}`);
    }
    if (USE_MOCK) {
      storePassword(username, newPassword);
      return { success: true };
    }
    return request(API_ENDPOINTS.changePassword, {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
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
      status: "待验收",
      submittedAt: new Date().toISOString(),
    };
  },

  getPriorityMeta(code) {
    return PRIORITY_META[code];
  },
};
