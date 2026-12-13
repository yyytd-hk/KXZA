import { mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { migrateCitizen } from "./citizen-schema.mjs";
import {
  APPROVALS,
  DEPARTMENT_OPTIONS,
  EVENTS,
  FLIGHT_RECORDS,
  RISKS,
  ROI_ITEMS,
  TASKS,
  WORK_ORDERS,
} from "../frontend/src/data.js";

const projectDirectory = fileURLToPath(new URL("../", import.meta.url));
export const DATA_DIRECTORY = process.env.KXZA_DATA_DIR
  ? resolve(process.env.KXZA_DATA_DIR)
  : join(projectDirectory, "data");
export const UPLOAD_DIRECTORY = join(DATA_DIRECTORY, "uploads");
export const EVIDENCE_DIRECTORY = join(UPLOAD_DIRECTORY, "evidence");
export const MAP_LAYER_DIRECTORY = join(UPLOAD_DIRECTORY, "map-layers");
export const BACKUP_DIRECTORY = join(DATA_DIRECTORY, "backups");
export const EXPORT_DIRECTORY = join(DATA_DIRECTORY, "exports");
export const DATABASE_FILE = process.env.KXZA_DATABASE_FILE
  ? resolve(process.env.KXZA_DATABASE_FILE)
  : join(DATA_DIRECTORY, "kxza.db");

mkdirSync(dirname(DATABASE_FILE), { recursive: true });
mkdirSync(EVIDENCE_DIRECTORY, { recursive: true });
mkdirSync(MAP_LAYER_DIRECTORY, { recursive: true });
mkdirSync(BACKUP_DIRECTORY, { recursive: true });
mkdirSync(EXPORT_DIRECTORY, { recursive: true });

export const db = new DatabaseSync(DATABASE_FILE);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS id_counters (
    scope TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL DEFAULT 'municipal',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('leader', 'operations', 'field', 'citizen')),
    field_position TEXT CHECK (field_position IN ('pilot', 'rectifier') OR field_position IS NULL),
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    user_name TEXT,
    role TEXT,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    details_json TEXT NOT NULL DEFAULT '{}',
    ip_address TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS audit_resource_idx
    ON audit_logs(resource_type, resource_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS rois (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    region TEXT NOT NULL,
    requirement TEXT NOT NULL,
    rule TEXT NOT NULL,
    geometry_json TEXT,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inspection_rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    priority TEXT NOT NULL,
    frequency TEXT NOT NULL,
    response_deadline TEXT NOT NULL,
    capture_requirement TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    priority TEXT NOT NULL,
    source TEXT NOT NULL,
    region TEXT NOT NULL,
    roi_count INTEGER NOT NULL DEFAULT 0,
    roi_ids_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    status_tone TEXT NOT NULL,
    deadline TEXT NOT NULL,
    deadline_at TEXT,
    deadline_tone TEXT NOT NULL,
    requirement TEXT NOT NULL,
    owner TEXT NOT NULL,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS tasks_priority_idx ON tasks(priority, created_at DESC);

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    title TEXT NOT NULL,
    priority TEXT NOT NULL,
    category TEXT NOT NULL,
    source TEXT NOT NULL,
    region TEXT NOT NULL,
    confidence TEXT,
    status TEXT NOT NULL,
    event_time TEXT,
    coordinates TEXT,
    review_note TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS events_priority_idx ON events(priority, created_at DESC);

  CREATE TABLE IF NOT EXISTS risks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    priority TEXT NOT NULL,
    category TEXT NOT NULL,
    region TEXT NOT NULL,
    department TEXT NOT NULL,
    status TEXT NOT NULL,
    status_tone TEXT NOT NULL,
    deadline TEXT NOT NULL,
    deadline_tone TEXT NOT NULL,
    time TEXT NOT NULL,
    urged_count INTEGER NOT NULL DEFAULT 0,
    last_urged_at TEXT,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS work_orders (
    id TEXT PRIMARY KEY,
    event_id TEXT,
    title TEXT NOT NULL,
    priority TEXT NOT NULL,
    department TEXT NOT NULL,
    owner TEXT NOT NULL,
    status TEXT NOT NULL,
    board_column TEXT NOT NULL,
    deadline TEXT NOT NULL,
    deadline_at TEXT,
    deadline_tone TEXT NOT NULL,
    note TEXT,
    capture_source TEXT,
    submitted_at TEXT,
    reviewed_by TEXT,
    reviewed_at TEXT,
    review_decision TEXT,
    review_method TEXT,
    review_comment TEXT,
    closed_at TEXT,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS work_orders_column_idx
    ON work_orders(board_column, priority, updated_at DESC);

  CREATE TABLE IF NOT EXISTS approvals (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    priority TEXT NOT NULL,
    description TEXT NOT NULL,
    requester TEXT NOT NULL,
    requested_time TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    decision_comment TEXT,
    decided_by TEXT,
    decided_at TEXT,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS map_layers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    file_name TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    coordinate_system TEXT NOT NULL,
    import_mode TEXT NOT NULL,
    feature_summary TEXT,
    bounds_json TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    imported_by TEXT,
    imported_at TEXT NOT NULL,
    published_by TEXT,
    published_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS route_plans (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    waypoints_json TEXT NOT NULL,
    parameters_json TEXT NOT NULL DEFAULT '{}',
    coordinate_system TEXT NOT NULL DEFAULT 'WGS84',
    status TEXT NOT NULL DEFAULT 'draft',
    validation_json TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    frozen_at TEXT,
    UNIQUE(task_id, version)
  );

  CREATE TABLE IF NOT EXISTS sorties (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    task_title TEXT NOT NULL,
    flight_date TEXT NOT NULL,
    route_version TEXT NOT NULL,
    pilot TEXT NOT NULL,
    result TEXT NOT NULL,
    photos_completed INTEGER NOT NULL DEFAULT 0,
    photos_planned INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    data_scope TEXT NOT NULL DEFAULT 'demo',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS evidence_files (
    id TEXT PRIMARY KEY,
    work_order_id TEXT,
    event_id TEXT,
    file_name TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    captured_at TEXT,
    longitude REAL,
    latitude REAL,
    capture_source TEXT NOT NULL DEFAULT 'APP_CAMERA',
    uploaded_by TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS evidence_work_order_idx
    ON evidence_files(work_order_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS verification_tasks (
    id TEXT PRIMARY KEY,
    work_order_id TEXT NOT NULL,
    event_id TEXT,
    verification_reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    roi_snapshot_json TEXT NOT NULL DEFAULT '{}',
    original_pose_json TEXT NOT NULL DEFAULT '{}',
    requested_by TEXT NOT NULL,
    requested_at TEXT NOT NULL,
    accepted_by TEXT,
    accepted_at TEXT,
    decision TEXT,
    comment TEXT
  );

  CREATE TABLE IF NOT EXISTS recognition_jobs (
    id TEXT PRIMARY KEY,
    evidence_file_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    model_name TEXT,
    model_version TEXT,
    result_json TEXT,
    error_message TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    audience_role TEXT,
    audience_user_id TEXT,
    audience_department TEXT,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    resource_type TEXT,
    resource_id TEXT,
    status TEXT NOT NULL DEFAULT 'unread',
    created_at TEXT NOT NULL,
    read_at TEXT
  );

  CREATE INDEX IF NOT EXISTS notifications_audience_idx
    ON notifications(audience_role, audience_user_id, status, created_at DESC);

  CREATE TABLE IF NOT EXISTS dashboard_snapshots (
    key TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

const userColumns = db.prepare("PRAGMA table_info(users)").all();
if (!userColumns.some((column) => column.name === "field_position")) {
  db.exec("ALTER TABLE users ADD COLUMN field_position TEXT");
}
const taskColumns = db.prepare("PRAGMA table_info(tasks)").all();
if (!taskColumns.some((column) => column.name === "deadline_at")) {
  db.exec("ALTER TABLE tasks ADD COLUMN deadline_at TEXT");
}
const workOrderColumns = db.prepare("PRAGMA table_info(work_orders)").all();
if (!workOrderColumns.some((column) => column.name === "deadline_at")) {
  db.exec("ALTER TABLE work_orders ADD COLUMN deadline_at TEXT");
}
migrateCitizen(db);
const notificationColumns = db.prepare("PRAGMA table_info(notifications)").all();
if (!notificationColumns.some((column) => column.name === "audience_department")) {
  db.exec("ALTER TABLE notifications ADD COLUMN audience_department TEXT");
}
db.exec(`
  CREATE INDEX IF NOT EXISTS notifications_department_idx
  ON notifications(audience_role, audience_department, status, created_at DESC);
`);

function nowIso() {
  return new Date().toISOString();
}

function insertSeedDepartments() {
  const statement = db.prepare(`
    INSERT OR IGNORE INTO departments (id, name, category, status, created_at, updated_at)
    VALUES (?, ?, ?, 'active', ?, ?)
  `);
  const now = nowIso();
  for (const [index, name] of DEPARTMENT_OPTIONS.entries()) {
    statement.run(`DEP-${String(index + 1).padStart(2, "0")}`, name, "municipal", now, now);
  }
}

function insertSeedBusinessData() {
  const now = nowIso();

  const roiStatement = db.prepare(`
    INSERT OR IGNORE INTO rois (
      id, name, type, category, priority, region, requirement, rule,
      geometry_json, data_scope, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', 'active', ?, ?)
  `);
  for (const roi of ROI_ITEMS) {
    const geometryJson = roi.geometry ? JSON.stringify(roi.geometry) : null;
    roiStatement.run(
      roi.id,
      roi.name,
      roi.type,
      roi.category,
      roi.priority,
      roi.region,
      roi.requirement,
      roi.rule,
      geometryJson,
      now,
      now,
    );
    if (geometryJson) {
      db.prepare(`
        UPDATE rois SET geometry_json = ?, updated_at = ?
        WHERE id = ? AND (geometry_json IS NULL OR geometry_json = '')
      `).run(geometryJson, now, roi.id);
    }
  }

  const ruleStatement = db.prepare(`
    INSERT OR IGNORE INTO inspection_rules (
      id, name, priority, frequency, response_deadline, capture_requirement,
      status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
  `);
  const rules = [
    ["RULE-S0", "高风险紧急巡检", "S0", "事件触发或每日重点时段", "立即响应", "俯视或侧俯视，每个 ROI 至少 2 张照片"],
    ["RULE-S1", "较高优先级巡检", "S1", "原则上当日处置", "当日闭环", "包含问题主体和周边环境"],
    ["RULE-S2", "计划性维护巡检", "S2", "24 小时内安排", "24 小时", "确保问题点完整入镜"],
    ["RULE-S3", "常态化治理巡检", "S3", "按计划安排", "计划周期", "记录现场整体状态"],
  ];
  for (const rule of rules) {
    ruleStatement.run(...rule, now, now);
  }

  const taskStatement = db.prepare(`
    INSERT OR IGNORE INTO tasks (
      id, title, type, priority, source, region, roi_count, roi_ids_json,
      status, status_tone, deadline, deadline_at, deadline_tone, requirement, owner,
      data_scope, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', NULL, ?, ?)
  `);
  for (const task of TASKS) {
    taskStatement.run(
      task.id,
      task.title,
      task.type,
      task.priority,
      task.source,
      task.region,
      Number(task.rois || 0),
      JSON.stringify(Array.isArray(task.roiIds) ? task.roiIds : []),
      task.status,
      task.statusTone,
      task.deadline,
      task.deadlineAt || null,
      task.deadlineTone,
      task.requirement,
      task.owner,
      now,
      now,
    );
  }

  const eventStatement = db.prepare(`
    INSERT OR IGNORE INTO events (
      id, task_id, title, priority, category, source, region, confidence,
      status, event_time, coordinates, data_scope, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?)
  `);
  for (const event of EVENTS) {
    eventStatement.run(
      event.id,
      event.taskId || null,
      event.title,
      event.priority,
      event.category,
      event.source,
      event.region,
      event.confidence,
      event.status,
      event.time,
      event.coordinates,
      now,
      now,
    );
    if (event.taskId) {
      db.prepare(`
        UPDATE events SET task_id = COALESCE(task_id, ?), updated_at = ?
        WHERE id = ?
      `).run(event.taskId, now, event.id);
    }
  }

  const riskStatement = db.prepare(`
    INSERT OR IGNORE INTO risks (
      id, title, priority, category, region, department, status, status_tone,
      deadline, deadline_tone, time, data_scope, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?)
  `);
  for (const risk of RISKS) {
    riskStatement.run(
      risk.id,
      risk.title,
      risk.priority,
      risk.category,
      risk.region,
      risk.department,
      risk.status,
      risk.statusTone,
      risk.deadline,
      risk.deadlineTone,
      risk.time,
      now,
      now,
    );
  }

  const workOrderStatement = db.prepare(`
    INSERT OR IGNORE INTO work_orders (
      id, event_id, title, priority, department, owner, status, board_column,
      deadline, deadline_at, deadline_tone, data_scope, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?)
  `);
  for (const order of WORK_ORDERS) {
    workOrderStatement.run(
      order.id,
      order.eventId,
      order.title,
      order.priority,
      order.department,
      order.owner,
      order.status,
      order.column,
      order.deadline,
      order.deadlineAt || null,
      order.deadlineTone,
      now,
      now,
    );
  }

  const approvalStatement = db.prepare(`
    INSERT OR IGNORE INTO approvals (
      id, title, priority, description, requester, requested_time, type,
      status, data_scope, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'demo', ?, ?)
  `);
  for (const approval of APPROVALS) {
    approvalStatement.run(
      approval.id,
      approval.title,
      approval.priority,
      approval.desc,
      approval.requester,
      approval.time,
      approval.type,
      now,
      now,
    );
  }

  db.prepare(`
    INSERT OR IGNORE INTO map_layers (
      id, name, type, coordinate_system, import_mode, feature_summary,
      metadata_json, status, data_scope, imported_at, published_at, updated_at
    ) VALUES (
      'MAP-DEMO-CAMPUS', '校园试飞区演示底图', '事件底图',
      'WGS84 / GCJ-02', '新图层', '本地演示地图', '{"demo":true}',
      'PUBLISHED', 'demo', ?, ?, ?
    )
  `).run(now, now, now);

  const sortieStatement = db.prepare(`
    INSERT OR IGNORE INTO sorties (
      id, task_title, flight_date, route_version, pilot, result,
      photos_completed, photos_planned, duration_seconds, data_scope, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?)
  `);
  for (const record of FLIGHT_RECORDS) {
    const [completed, planned] = String(record.photos)
      .split("/")
      .map((item) => Number(item.trim()));
    const [minutes, seconds] = String(record.duration).split(":").map(Number);
    sortieStatement.run(
      record.id,
      record.task,
      record.date,
      record.routeVersion,
      record.pilot,
      record.result,
      completed,
      planned,
      minutes * 60 + seconds,
      now,
    );
  }
}

function backfillDeadlineAt() {
  const now = new Date();
  const parse = (value) => {
    const text = String(value || "");
    const dayOffset = /今[日天]/.test(text) ? 0 : /明[日天]/.test(text) ? 1 : null;
    const clock = text.match(/(\d{1,2}):(\d{2})/);
    if (dayOffset != null && clock) {
      const deadline = new Date(now);
      deadline.setDate(deadline.getDate() + dayOffset);
      deadline.setHours(Number(clock[1]), Number(clock[2]), 0, 0);
      return deadline.toISOString();
    }
    const relative = text.match(/剩\s*(?:(\d+)\s*天)?\s*(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分)?/);
    if (relative && (relative[1] || relative[2] || relative[3])) {
      const deadline = new Date(now);
      deadline.setDate(deadline.getDate() + Number(relative[1] || 0));
      deadline.setHours(deadline.getHours() + Number(relative[2] || 0));
      deadline.setMinutes(deadline.getMinutes() + Number(relative[3] || 0));
      return deadline.toISOString();
    }
    return null;
  };
  for (const table of ["tasks", "work_orders"]) {
    const rows = db
      .prepare(`SELECT id, deadline FROM ${table} WHERE deadline_at IS NULL`)
      .all();
    const update = db.prepare(`UPDATE ${table} SET deadline_at = ? WHERE id = ?`);
    for (const row of rows) {
      const deadlineAt = parse(row.deadline);
      if (deadlineAt) update.run(deadlineAt, row.id);
    }
  }
}

export function initializeDatabase() {
  db.prepare(`
    UPDATE users SET field_position = 'pilot'
    WHERE role = 'field' AND (field_position IS NULL OR field_position = '')
      AND department = '现场执行组'
  `).run();
  db.prepare(`
    UPDATE users SET field_position = 'rectifier'
    WHERE role = 'field' AND (field_position IS NULL OR field_position = '')
      AND department IN (
        '城管部门', '市政设施部门', '排水防涝部门',
        '交通设施部门', '市容环卫部门', '社区 / 园区管理单位'
      )
  `).run();
  db.prepare(`
    UPDATE users SET field_position = NULL
    WHERE role IN ('leader', 'operations')
  `).run();
  db.prepare(`
    UPDATE work_orders SET department = CASE department
      WHEN '城管' THEN '城管部门'
      WHEN '市政' THEN '市政设施部门'
      WHEN '排水' THEN '排水防涝部门'
      WHEN '交通' THEN '交通设施部门'
      WHEN '环卫' THEN '市容环卫部门'
      ELSE department
    END, updated_at = ?
  `).run(nowIso());
  insertSeedDepartments();
  if (process.env.KXZA_SEED_DEMO !== "false") {
    insertSeedBusinessData();
  }
  backfillDeadlineAt();
  const demoSeedVersion = db
    .prepare("SELECT value FROM app_meta WHERE key = 'demo_seed_version'")
    .get()?.value;
  if (Number(demoSeedVersion || 0) < 2) {
    const now = nowIso();
    db.prepare(
      "UPDATE events SET title = '东南角井盖移位整改待验收', updated_at = ? WHERE id = 'EVT-1207-008'",
    ).run(now);
    db.prepare(
      "UPDATE risks SET title = '东南角井盖移位整改待验收', updated_at = ? WHERE id = 'EVT-1207-008'",
    ).run(now);
    db.prepare(`
      UPDATE rois SET rule = '每日 09:30 / 整改后提交现场证据验收', updated_at = ?
      WHERE id = 'ROI-FIRE-01'
    `).run(now);
    db.prepare(`
      UPDATE rois SET rule = '现场证据验收；争议或证据不足时按需无人机复检', updated_at = ?
      WHERE id = 'ROI-MANHOLE-08'
    `).run(now);
    db.prepare(`
      INSERT INTO app_meta (key, value, updated_at)
      VALUES ('demo_seed_version', '2', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(now);
  }
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
}

initializeDatabase();
