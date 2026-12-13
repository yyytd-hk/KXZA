import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BACKUP_DIRECTORY,
  EVIDENCE_DIRECTORY,
  MAP_LAYER_DIRECTORY,
  db,
} from "./database.mjs";
import { nextDatedId, nextWorkOrderId } from "./work-order-id.mjs";

export class BusinessApiError extends Error {
  constructor(statusCode, message, code = "BUSINESS_API_ERROR") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const ROLE_LABELS = {
  leader: "管理领导",
  operations: "业务运营",
  field: "现场执行",
};

const ROLE_PERMISSIONS = {
  leader: [
    "leader.dashboard.read",
    "leader.risk.read",
    "leader.risk.urge",
    "leader.approval.read",
    "leader.approval.decide",
    "audit.read",
    "user.read",
  ],
  operations: [
    "operations.dashboard.read",
    "roi.read",
    "roi.write",
    "rule.read",
    "rule.write",
    "task.read",
    "task.write",
    "task.dispatch",
    "event.read",
    "event.review",
    "workorder.read",
    "workorder.write",
    "workorder.verify",
    "verification.read",
    "verification.create",
    "verification.accept",
    "map.read",
    "map.import",
    "map.publish",
  ],
  field: [
    "field.task.read",
    "field.task.update",
    "workorder.read.own",
    "workorder.rectify",
    "route.read",
    "route.write",
    "sortie.read",
    "evidence.upload",
  ],
};

const SUPPORTED_MAP_EXTENSIONS = new Set([
  "geojson",
  "json",
  "kml",
  "zip",
  "csv",
  "tif",
  "tiff",
  "png",
  "jpg",
  "jpeg",
]);
const SUPPORTED_COORDINATE_SYSTEMS = new Set(["WGS84", "GCJ02", "CGCS2000"]);
const MAX_MAP_FILE_SIZE = 200 * 1024 * 1024;
const MAX_EVIDENCE_FILE_SIZE = 50 * 1024 * 1024;
const PRIORITIES = new Set(["S0", "S1", "S2", "S3"]);
const RESPONSIBILITY_DEPARTMENTS = new Set([
  "城管部门",
  "市政设施部门",
  "排水防涝部门",
  "交通设施部门",
  "市容环卫部门",
  "社区 / 园区管理单位",
]);

function nowIso() {
  return new Date().toISOString();
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomUUID()
    .slice(0, 8)
    .toUpperCase()}`;
}

function parseJson(value, fallback = null) {
  if (value == null || value === "") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function requireUser(currentUser) {
  if (!currentUser?.user) {
    throw new BusinessApiError(401, "登录状态已过期，请重新登录", "UNAUTHORIZED");
  }
  return currentUser.user;
}

function requireRoles(currentUser, allowedRoles) {
  const user = requireUser(currentUser);
  if (!allowedRoles.includes(user.role)) {
    throw new BusinessApiError(403, "当前身份无权执行该操作", "FORBIDDEN");
  }
  return user;
}

function requireFieldPosition(currentUser, allowedPositions) {
  const user = requireRoles(currentUser, ["field"]);
  if (!allowedPositions.includes(user.fieldPosition)) {
    throw new BusinessApiError(
      403,
      "当前现场岗位无权执行该操作",
      "FIELD_POSITION_FORBIDDEN",
    );
  }
  return user;
}

function requirePriority(value, fallback = "S3") {
  const priority = String(value || fallback).toUpperCase();
  if (!PRIORITIES.has(priority)) {
    throw new BusinessApiError(400, "风险等级必须是 S0、S1、S2 或 S3", "INVALID_PRIORITY");
  }
  return priority;
}

function requireText(value, fieldName, { min = 1, max = 200 } = {}) {
  const text = String(value || "").trim();
  if (text.length < min || text.length > max) {
    throw new BusinessApiError(
      400,
      `${fieldName}长度应为 ${min}-${max} 个字符`,
      "INVALID_FIELD",
    );
  }
  return text;
}

function clientIp(request) {
  return String(
    request.headers["x-forwarded-for"] ||
      request.socket?.remoteAddress ||
      "",
  )
    .split(",")[0]
    .trim();
}

export function writeAudit(
  request,
  currentUser,
  action,
  resourceType,
  resourceId,
  details = {},
) {
  const user = currentUser?.user || null;
  db.prepare(`
    INSERT INTO audit_logs (
      id, user_id, user_name, role, action, resource_type, resource_id,
      details_json, ip_address, user_agent, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomUUID(),
    user?.id || null,
    user?.name || null,
    user?.role || null,
    action,
    resourceType,
    resourceId || null,
    JSON.stringify(details),
    clientIp(request),
    String(request.headers["user-agent"] || ""),
    nowIso(),
  );
}

function createNotification({
  audienceRole = null,
  audienceUserId = null,
  audienceDepartment = null,
  type,
  title,
  message,
  resourceType = null,
  resourceId = null,
}) {
  const id = newId("NOTICE");
  db.prepare(`
    INSERT INTO notifications (
      id, audience_role, audience_user_id, audience_department, type, title, message,
      resource_type, resource_id, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?)
  `).run(
    id,
    audienceRole,
    audienceUserId,
    audienceDepartment,
    type,
    title,
    message,
    resourceType,
    resourceId,
    nowIso(),
  );
  return id;
}

function mapDepartment(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    status: row.status,
  };
}

function mapUser(row) {
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    department: row.department,
    role: row.role,
    roleLabel: ROLE_LABELS[row.role],
    fieldPosition: row.field_position || null,
    fieldPositionLabel: {
      pilot: "飞手",
      rectifier: "部门整改人员",
    }[row.field_position] || null,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAuditLog(row) {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    role: row.role,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    details: parseJson(row.details_json, {}),
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    createdAt: row.created_at,
  };
}

function mapNotification(row) {
  return {
    id: row.id,
    audienceRole: row.audience_role,
    audienceUserId: row.audience_user_id,
    audienceDepartment: row.audience_department,
    type: row.type,
    title: row.title,
    message: row.message,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    status: row.status,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

function mapRoi(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    category: row.category,
    priority: row.priority,
    region: row.region,
    requirement: row.requirement,
    rule: row.rule,
    geometry: parseJson(row.geometry_json),
    dataScope: row.data_scope,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRule(row) {
  return {
    id: row.id,
    name: row.name,
    priority: row.priority,
    frequency: row.frequency,
    responseDeadline: row.response_deadline,
    captureRequirement: row.capture_requirement,
    status: row.status,
  };
}

function mapTask(row) {
  return {
    id: row.id,
    title: row.title,
    type: row.type,
    priority: row.priority,
    source: row.source,
    region: row.region,
    rois: row.roi_count,
    roiIds: parseJson(row.roi_ids_json, []),
    status: row.status,
    statusTone: row.status_tone,
    deadline: row.deadline,
    deadlineAt: row.deadline_at,
    deadlineTone: row.deadline_tone,
    requirement: row.requirement,
    owner: row.owner,
    dataScope: row.data_scope,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapEvent(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    priority: row.priority,
    category: row.category,
    source: row.source,
    region: row.region,
    confidence: row.confidence,
    status: row.status,
    time: row.event_time,
    coordinates: row.coordinates,
    reviewNote: row.review_note,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    dataScope: row.data_scope,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRisk(row) {
  return {
    id: row.id,
    title: row.title,
    priority: row.priority,
    category: row.category,
    region: row.region,
    department: row.department,
    status: row.status,
    statusTone: row.status_tone,
    deadline: row.deadline,
    deadlineTone: row.deadline_tone,
    time: row.time,
    urgedCount: row.urged_count,
    lastUrgedAt: row.last_urged_at,
  };
}

function mapWorkOrder(row) {
  return {
    id: row.id,
    eventId: row.event_id,
    title: row.title,
    priority: row.priority,
    department: row.department,
    owner: row.owner,
    status: row.status,
    column: row.board_column,
    deadline: row.deadline,
    deadlineAt: row.deadline_at,
    deadlineTone: row.deadline_tone,
    note: row.note,
    captureSource: row.capture_source,
    submittedAt: row.submitted_at,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    reviewDecision: row.review_decision,
    reviewMethod: row.review_method,
    reviewComment: row.review_comment,
    closedAt: row.closed_at,
    dataScope: row.data_scope,
  };
}

function workOrderSourceReport(workOrderId) {
  const report = db
    .prepare(`
      SELECT r.*, u.name AS author
      FROM citizen_reports r
      LEFT JOIN users u ON u.id = r.user_id
      WHERE r.work_order_id = ?
    `)
    .get(workOrderId);
  if (!report) return null;
  const photos = db
    .prepare(`
      SELECT id, mime_type, length(content) AS size
      FROM citizen_report_photos
      WHERE report_id = ?
      ORDER BY rowid
    `)
    .all(report.id)
    .map((photo, index) => ({
      id: photo.id,
      fileName: `群众上报照片-${index + 1}.${photo.mime_type.split("/")[1] || "jpg"}`,
      mimeType: photo.mime_type,
      size: photo.size,
      capturedAt: report.created_at,
      captureSource: "群众上报",
      url: `/api/work-orders/${encodeURIComponent(workOrderId)}/source-photo/${encodeURIComponent(photo.id)}`,
    }));
  return {
    id: report.id,
    category: report.category,
    description: report.description,
    location: report.location,
    status: report.status,
    author: report.author,
    createdAt: report.created_at,
    photos,
  };
}

function mapApproval(row) {
  const workOrderId =
    String(row.description || "").match(/WO-[A-Z0-9-]+/i)?.[0]?.toUpperCase() || null;
  return {
    id: row.id,
    title: row.title,
    priority: row.priority,
    desc: row.description,
    requester: row.requester,
    time: row.requested_time,
    type: row.type,
    status: row.status,
    decisionComment: row.decision_comment,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    workOrderId,
  };
}

function mapMapLayer(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    fileName: row.file_name,
    fileSize: row.file_size,
    coordinateSystem: row.coordinate_system,
    importMode: row.import_mode,
    featureSummary: row.feature_summary,
    bounds: parseJson(row.bounds_json),
    metadata: parseJson(row.metadata_json, {}),
    status: row.status,
    dataScope: row.data_scope,
    importedBy: row.imported_by,
    importedAt: row.imported_at,
    publishedBy: row.published_by,
    publishedAt: row.published_at,
  };
}

function mapRoutePlan(row) {
  return {
    id: row.id,
    taskId: row.task_id,
    version: row.version,
    waypoints: parseJson(row.waypoints_json, []),
    parameters: parseJson(row.parameters_json, {}),
    coordinateSystem: row.coordinate_system,
    status: row.status,
    validation: parseJson(row.validation_json),
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    frozenAt: row.frozen_at,
  };
}

function mapSortie(row) {
  return {
    id: row.id,
    task: row.task_title,
    date: row.flight_date,
    routeVersion: row.route_version,
    pilot: row.pilot,
    result: row.result,
    photos: `${row.photos_completed} / ${row.photos_planned}`,
    duration: `${String(Math.floor(row.duration_seconds / 60)).padStart(2, "0")}:${String(
      row.duration_seconds % 60,
    ).padStart(2, "0")}`,
    dataScope: row.data_scope,
  };
}

function performancePayload() {
  const total = db.prepare("SELECT COUNT(*) AS count FROM work_orders").get().count;
  const closed = db
    .prepare("SELECT COUNT(*) AS count FROM work_orders WHERE board_column = 'closed'")
    .get().count;
  const overdue = db
    .prepare(
      "SELECT COUNT(*) AS count FROM work_orders WHERE board_column <> 'closed' AND deadline_tone = 'danger'",
    )
    .get().count;
  const closureRate = total ? Number(((closed / total) * 100).toFixed(1)) : 0;
  return {
    closureRate,
    overdueRate: total ? Number(((overdue / total) * 100).toFixed(1)) : 0,
    recheckSuccess: 0,
    averageClosure: closed ? "待接入正式时间统计" : "—",
    departments: db
      .prepare(`
        SELECT department AS name,
               COUNT(*) AS load,
               SUM(CASE WHEN board_column = 'closed' THEN 1 ELSE 0 END) AS closed
        FROM work_orders
        GROUP BY department
        ORDER BY load DESC, department
      `)
      .all()
      .map((row) => ({ name: row.name, load: row.load, closed: row.closed })),
    stages: [],
  };
}

function fieldTaskPayload(user) {
  if (user.fieldPosition === "rectifier") {
    return db
      .prepare(`
        SELECT * FROM work_orders
        WHERE department = ? AND board_column <> 'closed'
        ORDER BY priority, updated_at DESC
      `)
      .all(user.department)
      .map((row) => ({
        id: row.id,
        title: row.title,
        kind: "整改工单",
        status: row.status,
        owner: row.owner,
        department: row.department,
        kindTone: "orange",
        priority: row.priority,
        deadline: row.deadline,
        deadlineAt: row.deadline_at,
        deadlineTone: row.deadline_tone,
        detail: `${row.department} · ${row.owner}`,
        action: row.board_column === "todo" ? "接单整改" : row.board_column === "review" ? "查看验收进度" : "提交整改反馈",
        page: "field-rectify",
      }));
  }

  const rows = db
    .prepare(`
      SELECT * FROM tasks
      WHERE status NOT IN ('已完成', '已关闭')
        AND (owner = ? OR owner = '现场执行组')
      ORDER BY priority, updated_at DESC
    `)
    .all(user.name);
  const flightTasks = rows.map((row) => ({
    id: row.id,
    title: row.title,
    kind: "飞行任务",
    status: row.status,
    owner: row.owner,
    region: row.region,
    roiIds: parseJson(row.roi_ids_json, []),
    requirement: row.requirement,
    kindTone: "blue",
    priority: row.priority,
    deadline: row.deadline,
    deadlineAt: row.deadline_at,
    deadlineTone: row.deadline_tone,
    detail: `${row.region} · ${row.roi_count} 个 ROI · ${row.requirement}`,
    action:
      row.status === "待接单" &&
      ["现场执行组", "待分配"].includes(row.owner)
        ? "接单"
        : "设计航线",
    page: "field-route",
  }));
  return flightTasks;
}

function parseDataUrlFile(value) {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(String(value || ""));
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], "base64"),
  };
}

async function readMultipartForm(request, maxFileSize = MAX_EVIDENCE_FILE_SIZE) {
  const contentLength = Number(request.headers["content-length"] || 0);
  if (contentLength > maxFileSize + 1024 * 1024) {
    throw new BusinessApiError(
      413,
      `上传文件不能超过 ${Math.floor(maxFileSize / 1024 / 1024)} MB`,
      "FILE_TOO_LARGE",
    );
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (!["host", "connection", "transfer-encoding"].includes(key) && value != null) {
      headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }
  }
  const webRequest = new Request("http://localhost/upload", {
    method: request.method,
    headers,
    body: Readable.toWeb(request),
    duplex: "half",
  });
  try {
    return await webRequest.formData();
  } catch {
    throw new BusinessApiError(400, "上传内容不是有效的 multipart/form-data", "INVALID_MULTIPART");
  }
}

async function saveUploadedFile(file, directory, maxFileSize = MAX_EVIDENCE_FILE_SIZE) {
  if (!(file instanceof File)) {
    throw new BusinessApiError(400, "请选择需要上传的文件", "FILE_REQUIRED");
  }
  if (file.size > maxFileSize) {
    throw new BusinessApiError(
      413,
      `上传文件不能超过 ${Math.floor(maxFileSize / 1024 / 1024)} MB`,
      "FILE_TOO_LARGE",
    );
  }
  const safeExtension = String(file.name.split(".").pop() || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const storedName = `${Date.now()}-${randomUUID()}${safeExtension ? `.${safeExtension}` : ""}`;
  const targetPath = join(directory, storedName);
  await mkdir(directory, { recursive: true });
  const hash = createHash("sha256");
  const source = Readable.fromWeb(file.stream());
  source.on("data", (chunk) => hash.update(chunk));
  await pipeline(source, createWriteStream(targetPath, { flags: "wx" }));
  return {
    storedName,
    targetPath,
    sha256: hash.digest("hex"),
    size: file.size,
    mimeType: file.type || "application/octet-stream",
  };
}

function collectCoordinatePairs(value, positions = []) {
  if (!Array.isArray(value)) return positions;
  if (
    value.length >= 2 &&
    Number.isFinite(Number(value[0])) &&
    Number.isFinite(Number(value[1]))
  ) {
    positions.push([Number(value[0]), Number(value[1])]);
    return positions;
  }
  value.forEach((item) => collectCoordinatePairs(item, positions));
  return positions;
}

async function inspectUploadedMapFile(uploaded, extension) {
  if (!uploaded) return null;
  const warnings = [];
  let featureCount = null;
  let bounds = null;
  const fileSize = statSync(uploaded.targetPath).size;

  if (["geojson", "json", "csv", "kml"].includes(extension) && fileSize > 50 * 1024 * 1024) {
    throw new BusinessApiError(
      413,
      "GeoJSON、JSON、CSV 和 KML 文本图层不能超过 50 MB",
      "TEXT_MAP_TOO_LARGE",
    );
  }
  if (["tif", "tiff"].includes(extension)) {
    warnings.push("GeoTIFF 空间参考和覆盖范围仍需在正式地图服务接入时复核");
    return {
      featureCount,
      bounds,
      warnings,
      checksum: uploaded.sha256,
    };
  }

  let buffer;
  if (extension === "zip") {
    const handle = await open(uploaded.targetPath, "r");
    try {
      const tailLength = Math.min(fileSize, 4 * 1024 * 1024);
      buffer = Buffer.alloc(tailLength);
      await handle.read(buffer, 0, tailLength, Math.max(0, fileSize - tailLength));
    } finally {
      await handle.close();
    }
  } else {
    buffer = await readFile(uploaded.targetPath);
  }

  if (extension === "geojson" || extension === "json") {
    let payload;
    try {
      payload = JSON.parse(buffer.toString("utf8"));
    } catch {
      throw new BusinessApiError(400, "GeoJSON/JSON 文件无法解析", "INVALID_GEOJSON");
    }
    const features =
      payload.type === "FeatureCollection"
        ? payload.features || []
        : payload.type === "Feature"
          ? [payload]
          : [];
    if (!features.length) {
      throw new BusinessApiError(
        400,
        "GeoJSON 中没有 Feature 或 FeatureCollection",
        "EMPTY_GEOJSON",
      );
    }
    featureCount = features.length;
    const positions = features.flatMap((feature) =>
      collectCoordinatePairs(feature.geometry?.coordinates || []),
    );
    if (positions.length) {
      bounds = [
        Math.min(...positions.map((item) => item[0])),
        Math.min(...positions.map((item) => item[1])),
        Math.max(...positions.map((item) => item[0])),
        Math.max(...positions.map((item) => item[1])),
      ];
    }
  } else if (extension === "csv") {
    const firstLine = buffer.toString("utf8").split(/\r?\n/, 1)[0].toLowerCase();
    const headers = firstLine.split(",").map((item) => item.trim().replace(/^"|"$/g, ""));
    if (
      !headers.includes("name") ||
      !(headers.includes("longitude") || headers.includes("lon") || headers.includes("lng")) ||
      !(headers.includes("latitude") || headers.includes("lat"))
    ) {
      throw new BusinessApiError(
        400,
        "CSV 必须包含 name、longitude、latitude 表头",
        "INVALID_CSV_HEADER",
      );
    }
  } else if (extension === "kml") {
    const text = buffer.toString("utf8").slice(0, 1024 * 1024);
    if (!/<kml[\s>]/i.test(text)) {
      throw new BusinessApiError(400, "KML 文件内容无效", "INVALID_KML");
    }
  } else if (extension === "zip") {
    const text = buffer.toString("latin1");
    const hasShpBundle = [".shp", ".shx", ".dbf", ".prj"].every((suffix) =>
      text.toLowerCase().includes(suffix),
    );
    const hasWorldFile = [".jgw", ".pgw", ".jfw", ".tfw"].some((suffix) =>
      text.toLowerCase().includes(suffix),
    );
    if (!hasShpBundle && !hasWorldFile) {
      throw new BusinessApiError(
        400,
        "ZIP 中必须包含完整 SHP 文件集，或包含影像与同名世界文件",
        "INVALID_MAP_ARCHIVE",
      );
    }
  } else if (["png", "jpg", "jpeg"].includes(extension)) {
    throw new BusinessApiError(
      400,
      "PNG/JPG 必须与同名世界文件一并打包为 ZIP 后上传",
      "WORLD_FILE_REQUIRED",
    );
  }

  return {
    featureCount,
    bounds,
    warnings,
    checksum: uploaded.sha256,
  };
}

async function handleEvidenceUpload({ request, response, currentUser, success }) {
  const user = requireRoles(currentUser, ["field"]);
  const contentType = String(request.headers["content-type"] || "");
  let body = null;
  let uploaded = null;
  let originalFileName = "";

  if (contentType.includes("multipart/form-data")) {
    const form = await readMultipartForm(request);
    const file = form.get("file");
    uploaded = await saveUploadedFile(file, EVIDENCE_DIRECTORY, MAX_EVIDENCE_FILE_SIZE);
    originalFileName = file.name;
    body = {
      workOrderId: String(form.get("workOrderId") || ""),
      eventId: String(form.get("eventId") || ""),
      capturedAt: String(form.get("capturedAt") || ""),
      longitude: form.get("longitude"),
      latitude: form.get("latitude"),
      captureSource: String(form.get("captureSource") || "APP_CAMERA"),
      metadata: parseJson(String(form.get("metadata") || "{}"), {}),
    };
  } else {
    body = await readJsonBody(request);
    const dataFile = parseDataUrlFile(body.contentBase64 || body.contentDataUri);
    if (!dataFile) {
      throw new BusinessApiError(
        400,
        "证据文件请使用 multipart/form-data 上传，或提供 contentBase64",
        "FILE_REQUIRED",
      );
    }
    const pseudoFile = new File([dataFile.buffer], body.fileName || "evidence.bin", {
      type: dataFile.mimeType,
    });
    uploaded = await saveUploadedFile(pseudoFile, EVIDENCE_DIRECTORY, MAX_EVIDENCE_FILE_SIZE);
    originalFileName = pseudoFile.name;
  }

  try {
    if (body.workOrderId) {
      if (user.fieldPosition !== "rectifier") {
        throw new BusinessApiError(
          403,
          "整改证据必须由责任部门整改人员上传",
          "FIELD_POSITION_FORBIDDEN",
        );
      }
      const workOrder = db
        .prepare("SELECT department FROM work_orders WHERE id = ?")
        .get(body.workOrderId);
      if (!workOrder || workOrder.department !== user.department) {
        throw new BusinessApiError(
          403,
          "只能上传本部门工单的整改证据",
          "WORK_ORDER_DEPARTMENT_FORBIDDEN",
        );
      }
    } else if (body.eventId && user.fieldPosition !== "pilot") {
      throw new BusinessApiError(
        403,
        "原始事件证据应由飞手上传",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
  } catch (error) {
    await unlink(uploaded.targetPath).catch(() => {});
    throw error;
  }

  const id = newId("FILE");
  const createdAt = nowIso();
  const fileName = originalFileName || uploaded.storedName;
  db.prepare(`
    INSERT INTO evidence_files (
      id, work_order_id, event_id, file_name, stored_name, relative_path,
      mime_type, size, sha256, captured_at, longitude, latitude,
      capture_source, uploaded_by, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    body.workOrderId || null,
    body.eventId || null,
    fileName,
    uploaded.storedName,
    `uploads/evidence/${uploaded.storedName}`,
    uploaded.mimeType,
    uploaded.size,
    uploaded.sha256,
    body.capturedAt || null,
    body.longitude == null || body.longitude === "" ? null : Number(body.longitude),
    body.latitude == null || body.latitude === "" ? null : Number(body.latitude),
    body.captureSource || "APP_CAMERA",
    user.id,
    JSON.stringify(body.metadata || {}),
    createdAt,
  );
  writeAudit(request, currentUser, "evidence.upload", "evidence_file", id, {
    workOrderId: body.workOrderId || null,
    eventId: body.eventId || null,
    sha256: uploaded.sha256,
  });
  success(
    response,
    {
      fileId: id,
      url: `/api/files/evidence/${id}`,
      sha256: uploaded.sha256,
      fileName,
      capturedAt: body.capturedAt || null,
      captureSource: body.captureSource || "APP_CAMERA",
    },
    201,
  );
}

function handleEvidenceDownload({ url, response, currentUser }) {
  const user = requireUser(currentUser);
  const match = url.pathname.match(/^\/api\/files\/evidence\/([^/]+)$/);
  if (!match) return false;
  const row = db.prepare("SELECT * FROM evidence_files WHERE id = ?").get(match[1]);
  if (!row) {
    throw new BusinessApiError(404, "证据文件不存在", "FILE_NOT_FOUND");
  }
  if (user.role === "field") {
    let permitted = row.uploaded_by === user.id;
    if (!permitted && user.fieldPosition === "rectifier" && row.work_order_id) {
      const workOrder = db
        .prepare("SELECT department FROM work_orders WHERE id = ?")
        .get(row.work_order_id);
      permitted = workOrder?.department === user.department;
    }
    if (!permitted) {
      throw new BusinessApiError(403, "当前账号无权查看该证据", "FORBIDDEN");
    }
  }
  const filePath = join(EVIDENCE_DIRECTORY, row.stored_name);
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    throw new BusinessApiError(404, "证据文件内容不存在", "FILE_CONTENT_NOT_FOUND");
  }
  response.writeHead(200, {
    "Content-Type": row.mime_type,
    "Content-Length": String(statSync(filePath).size),
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(response);
  return true;
}

function handleRoiRoutes({ method, url, request, response, success, readJsonBody, currentUser }) {
  if (method === "GET" && url.pathname === "/api/rois") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    const rows = db.prepare("SELECT * FROM rois ORDER BY priority, created_at DESC").all();
    success(response, rows.map(mapRoi));
    return true;
  }

  if (method === "POST" && url.pathname === "/api/rois") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      const id = body.id || newId("ROI");
      const now = nowIso();
      const geometry = body.geometry || null;
      db.prepare(`
        INSERT INTO rois (
          id, name, type, category, priority, region, requirement, rule,
          geometry_json, data_scope, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(
        id,
        requireText(body.name, "ROI 名称", { max: 80 }),
        String(body.type || "面状 ROI"),
        String(body.category || "综合巡检"),
        requirePriority(body.priority),
        requireText(body.region, "所属区域", { max: 80 }),
        requireText(body.requirement, "巡检要求", { max: 500 }),
        String(body.rule || "按巡检规则执行"),
        geometry ? JSON.stringify(geometry) : null,
        geometry ? "formal" : "demo",
        now,
        now,
      );
      writeAudit(request, currentUser, "roi.create", "roi", id, {
        hasGeometry: Boolean(geometry),
      });
      const row = db.prepare("SELECT * FROM rois WHERE id = ?").get(id);
      success(response, mapRoi(row), 201);
      return true;
    });
  }

  const match = url.pathname.match(/^\/api\/rois\/([^/]+)$/);
  if (!match) return false;
  const id = match[1];
  const row = db.prepare("SELECT * FROM rois WHERE id = ?").get(id);
  if (!row) {
    throw new BusinessApiError(404, "ROI 不存在", "ROI_NOT_FOUND");
  }

  if (method === "PUT") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const now = nowIso();
      db.prepare(`
        UPDATE rois SET
          name = ?, type = ?, category = ?, priority = ?, region = ?,
          requirement = ?, rule = ?, geometry_json = ?, data_scope = ?,
          status = ?, updated_at = ?
        WHERE id = ?
      `).run(
        body.name == null ? row.name : requireText(body.name, "ROI 名称", { max: 80 }),
        body.type || row.type,
        body.category || row.category,
        body.priority ? requirePriority(body.priority) : row.priority,
        body.region || row.region,
        body.requirement || row.requirement,
        body.rule || row.rule,
        body.geometry === undefined
          ? row.geometry_json
          : body.geometry
            ? JSON.stringify(body.geometry)
            : null,
        body.geometry ? "formal" : row.data_scope,
        body.status || row.status,
        now,
        id,
      );
      writeAudit(request, currentUser, "roi.update", "roi", id);
      success(response, mapRoi(db.prepare("SELECT * FROM rois WHERE id = ?").get(id)));
      return true;
    });
  }

  if (method === "DELETE") {
    requireRoles(currentUser, ["operations"]);
    db.prepare("UPDATE rois SET status = 'inactive', updated_at = ? WHERE id = ?").run(
      nowIso(),
      id,
    );
    writeAudit(request, currentUser, "roi.disable", "roi", id);
    success(response, { id, status: "inactive" });
    return true;
  }
  return false;
}

function handleTaskRoutes({ method, url, request, response, success, readJsonBody, currentUser }) {
  if (method === "GET" && url.pathname === "/api/tasks") {
    const user = requireRoles(currentUser, ["leader", "operations", "field"]);
    const rows =
      user.role === "field"
        ? db
            .prepare(
              "SELECT * FROM tasks WHERE owner = ? OR owner = '待分配' ORDER BY priority, updated_at DESC",
            )
            .all(user.name)
        : db
            .prepare("SELECT * FROM tasks ORDER BY priority, updated_at DESC")
            .all();
    success(response, rows.map(mapTask));
    return true;
  }

  if (method === "POST" && url.pathname === "/api/tasks") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      db.exec("BEGIN IMMEDIATE");
      try {
        const id = nextDatedId(db, "TASK", "tasks");
        const now = nowIso();
        db.prepare(`
          INSERT INTO tasks (
            id, title, type, priority, source, region, roi_count, roi_ids_json,
            status, status_tone, deadline, deadline_at, deadline_tone, requirement, owner,
            data_scope, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          requireText(body.title, "任务名称", { max: 120 }),
          String(body.type || "人工任务"),
          requirePriority(body.priority),
          String(body.source || "业务运营创建"),
          requireText(body.region, "任务区域", { max: 100 }),
          Number(body.rois ?? body.roiIds?.length ?? 0),
          JSON.stringify(Array.isArray(body.roiIds) ? body.roiIds : []),
          String(body.status || "待下发"),
          String(body.statusTone || "gray"),
          String(body.deadline || "待排期"),
          body.deadlineAt || null,
          String(body.deadlineTone || "safe"),
          String(body.requirement || "按业务要求执行"),
          String(body.owner || "待分配"),
          body.roiIds?.length ? "formal" : "demo",
          user.id,
          now,
          now,
        );
        writeAudit(request, currentUser, "task.create", "task", id);
        db.exec("COMMIT");
        success(response, mapTask(db.prepare("SELECT * FROM tasks WHERE id = ?").get(id)), 201);
        return true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)$/);
  if (taskMatch && method === "GET") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    const row = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskMatch[1]);
    if (!row) throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
    success(response, mapTask(row));
    return true;
  }

  const dispatchMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/dispatch$/);
  if (dispatchMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const owner = requireText(body.owner || "现场执行组", "执行人员", { max: 80 });
      const now = nowIso();
      const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(dispatchMatch[1]);
      if (!task) {
        throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
      }
      if (task.owner !== "待分配") {
        throw new BusinessApiError(
          409,
          task.owner === "现场执行组" || task.status === "待接单"
            ? "任务已下发到现场执行组"
            : `任务已分配给 ${task.owner}，不能重复下发`,
          "TASK_ALREADY_DISPATCHED",
        );
      }
      const result = db.prepare(`
        UPDATE tasks SET owner = ?, status = '待接单', status_tone = 'gray', updated_at = ?
        WHERE id = ?
      `).run(owner, now, dispatchMatch[1]);
      if (!result.changes) {
        throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
      }
      writeAudit(request, currentUser, "task.dispatch", "task", dispatchMatch[1], { owner });
      createNotification({
        audienceRole: "field",
        audienceDepartment: "现场执行组",
        type: "task_dispatched",
        title: "收到新的巡检任务",
        message: `任务 ${dispatchMatch[1]} 已下发，请设计航线并执行。`,
        resourceType: "task",
        resourceId: dispatchMatch[1],
      });
      success(response, mapTask(db.prepare("SELECT * FROM tasks WHERE id = ?").get(dispatchMatch[1])));
      return true;
    });
  }

  const claimMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/claim$/);
  if (claimMatch && method === "POST") {
    const user = requireFieldPosition(currentUser, ["pilot"]);
    const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(claimMatch[1]);
    if (!task) {
      throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
    }
    if (
      task.status !== "待接单" ||
      !["现场执行组", "待分配"].includes(task.owner)
    ) {
      throw new BusinessApiError(
        409,
        task.owner === user.name ? "该任务已由你接单" : "该任务已被其他飞手接单或不可接单",
        "TASK_NOT_CLAIMABLE",
      );
    }
    const now = nowIso();
    db.prepare(`
      UPDATE tasks SET owner = ?, status = '待飞手规划', status_tone = 'blue',
        updated_at = ? WHERE id = ?
    `).run(user.name, now, claimMatch[1]);
    writeAudit(request, currentUser, "task.claim", "task", claimMatch[1], {
      previousOwner: task.owner,
    });
    createNotification({
      audienceRole: "operations",
      type: "task_claimed",
      title: "巡检任务已被接单",
      message: `${claimMatch[1]} 已由 ${user.name} 接单。`,
      resourceType: "task",
      resourceId: claimMatch[1],
    });
    success(response, mapTask(db.prepare("SELECT * FROM tasks WHERE id = ?").get(claimMatch[1])));
    return true;
  }

  const statusMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/status$/);
  if (statusMatch && method === "PATCH") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations", "field"]);
      if (user.role === "field" && user.fieldPosition !== "pilot") {
        throw new BusinessApiError(
          403,
          "只有飞手可以更新飞行任务状态",
          "FIELD_POSITION_FORBIDDEN",
        );
      }
      const status = requireText(body.status, "任务状态", { max: 40 });
      const tone = String(body.statusTone || (status === "已完成" ? "green" : "blue"));
      const result = db.prepare(
        "UPDATE tasks SET status = ?, status_tone = ?, updated_at = ? WHERE id = ?",
      ).run(status, tone, nowIso(), statusMatch[1]);
      if (!result.changes) {
        throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
      }
      writeAudit(request, currentUser, "task.status", "task", statusMatch[1], {
        status,
        comment: body.comment || "",
      });
      success(response, mapTask(db.prepare("SELECT * FROM tasks WHERE id = ?").get(statusMatch[1])));
      return true;
    });
  }
  return false;
}

function handleEventRoutes({ method, url, request, response, success, readJsonBody, currentUser }) {
  if (method === "GET" && url.pathname === "/api/events") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    const rows = db
      .prepare("SELECT * FROM events ORDER BY priority, updated_at DESC")
      .all();
    success(response, rows.map(mapEvent));
    return true;
  }

  const match = url.pathname.match(/^\/api\/events\/([^/]+)$/);
  if (match && method === "GET") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    const row = db.prepare("SELECT * FROM events WHERE id = ?").get(match[1]);
    if (!row) throw new BusinessApiError(404, "事件不存在", "EVENT_NOT_FOUND");
    success(response, mapEvent(row));
    return true;
  }

  const reviewMatch = url.pathname.match(/^\/api\/events\/([^/]+)\/review$/);
  if (reviewMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      const decision = String(body.decision || "").toLowerCase();
      if (!["confirm", "confirmed", "reject", "rejected"].includes(decision)) {
        throw new BusinessApiError(400, "复核决定必须是 confirm 或 reject", "INVALID_DECISION");
      }
      const confirmed = decision.startsWith("confirm");
      const now = nowIso();
      const result = db.prepare(`
        UPDATE events SET
          status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        confirmed ? "已确认" : "已驳回",
        String(body.note || ""),
        user.id,
        now,
        now,
        reviewMatch[1],
      );
      if (!result.changes) {
        throw new BusinessApiError(404, "事件不存在", "EVENT_NOT_FOUND");
      }
      writeAudit(request, currentUser, "event.review", "event", reviewMatch[1], {
        decision,
        note: body.note || "",
      });
      success(response, mapEvent(db.prepare("SELECT * FROM events WHERE id = ?").get(reviewMatch[1])));
      return true;
    });
  }

  const severityMatch = url.pathname.match(/^\/api\/events\/([^/]+)\/severity$/);
  if (severityMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const priority = requirePriority(body.priority);
      const result = db.prepare(
        "UPDATE events SET priority = ?, updated_at = ? WHERE id = ?",
      ).run(priority, nowIso(), severityMatch[1]);
      if (!result.changes) {
        throw new BusinessApiError(404, "事件不存在", "EVENT_NOT_FOUND");
      }
      writeAudit(request, currentUser, "event.severity", "event", severityMatch[1], { priority });
      success(response, mapEvent(db.prepare("SELECT * FROM events WHERE id = ?").get(severityMatch[1])));
      return true;
    });
  }
  return false;
}

function handleWorkOrderRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "GET" && url.pathname === "/api/work-orders") {
    const user = requireRoles(currentUser, ["leader", "operations", "field"]);
    if (user.role === "field" && user.fieldPosition !== "rectifier") {
      throw new BusinessApiError(
        403,
        "飞手不能查看部门整改工单",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
    const rows =
      user.role === "field"
        ? db
            .prepare(
              "SELECT * FROM work_orders WHERE department = ? ORDER BY priority, updated_at DESC",
            )
            .all(user.department)
        : db
            .prepare("SELECT * FROM work_orders ORDER BY priority, updated_at DESC")
            .all();
    success(response, rows.map(mapWorkOrder));
    return true;
  }

  if (method === "POST" && url.pathname === "/api/work-orders") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      db.exec("BEGIN IMMEDIATE");
      try {
        const id = body.id || nextWorkOrderId(db);
        const now = nowIso();
        const department = requireText(body.department, "责任部门", { max: 80 });
        if (!RESPONSIBILITY_DEPARTMENTS.has(department)) {
          throw new BusinessApiError(
            400,
            "请选择有效的责任部门",
            "INVALID_RESPONSIBILITY_DEPARTMENT",
          );
        }
        db.prepare(`
          INSERT INTO work_orders (
            id, event_id, title, priority, department, owner, status, board_column,
            deadline, deadline_at, deadline_tone, data_scope, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'demo', ?, ?)
        `).run(
          id,
          body.eventId || null,
          requireText(body.title, "工单名称", { max: 120 }),
          requirePriority(body.priority),
          department,
          String(body.owner || "待分配"),
          String(body.status || "待接单"),
          String(body.column || "todo"),
          String(body.deadline || "待排期"),
          body.deadlineAt || null,
          String(body.deadlineTone || "safe"),
          now,
          now,
        );
        writeAudit(request, currentUser, "workorder.create", "work_order", id);
        createNotification({
          audienceRole: "field",
          audienceDepartment: department,
          type: "work_order_created",
          title: "收到新的整改工单",
          message: `${id} ${body.title}`,
          resourceType: "work_order",
          resourceId: id,
        });
        db.exec("COMMIT");
        success(
          response,
          mapWorkOrder(db.prepare("SELECT * FROM work_orders WHERE id = ?").get(id)),
          201,
        );
        return true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  const sourcePhotoMatch = url.pathname.match(
    /^\/api\/work-orders\/([^/]+)\/source-photo\/([^/]+)$/,
  );
  if (sourcePhotoMatch && method === "GET") {
    const user = requireRoles(currentUser, ["leader", "operations", "field"]);
    const workOrder = db
      .prepare("SELECT department FROM work_orders WHERE id = ?")
      .get(sourcePhotoMatch[1]);
    if (!workOrder) {
      throw new BusinessApiError(404, "工单不存在", "WORK_ORDER_NOT_FOUND");
    }
    if (
      user.role === "field" &&
      (user.fieldPosition !== "rectifier" || workOrder.department !== user.department)
    ) {
      throw new BusinessApiError(403, "当前账号无权查看该工单原始图片", "FORBIDDEN");
    }
    const photo = db
      .prepare(`
        SELECT p.mime_type, p.content
        FROM citizen_report_photos p
        JOIN citizen_reports r ON r.id = p.report_id
        WHERE r.work_order_id = ? AND p.id = ?
      `)
      .get(sourcePhotoMatch[1], sourcePhotoMatch[2]);
    if (!photo) {
      throw new BusinessApiError(404, "原始问题图片不存在", "SOURCE_PHOTO_NOT_FOUND");
    }
    response.writeHead(200, {
      "Content-Type": photo.mime_type,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(photo.content);
    return true;
  }

  const workOrderDetailMatch = url.pathname.match(/^\/api\/work-orders\/([^/]+)$/);
  if (workOrderDetailMatch && method === "GET") {
    const user = requireRoles(currentUser, ["leader", "operations", "field"]);
    const row = db
      .prepare("SELECT * FROM work_orders WHERE id = ?")
      .get(workOrderDetailMatch[1]);
    if (!row) {
      throw new BusinessApiError(404, "工单不存在", "WORK_ORDER_NOT_FOUND");
    }
    if (
      user.role === "field" &&
      (user.fieldPosition !== "rectifier" || row.department !== user.department)
    ) {
      throw new BusinessApiError(403, "当前账号无权查看该工单", "FORBIDDEN");
    }
    success(response, {
      ...mapWorkOrder(row),
      sourceReport: workOrderSourceReport(row.id),
    });
    return true;
  }

  const actionMatch = url.pathname.match(
    /^\/api\/work-orders\/([^/]+)\/(accept|rectification|verify-evidence|return|close)$/,
  );
  if (!actionMatch || method !== "POST") return false;
  const [, workOrderId, action] = actionMatch;
  return readJsonBody(request).then((body) => {
    const workOrder = db
      .prepare("SELECT * FROM work_orders WHERE id = ?")
      .get(workOrderId);
    if (!workOrder) {
      throw new BusinessApiError(404, "工单不存在", "WORK_ORDER_NOT_FOUND");
    }
    const now = nowIso();

    if (action === "accept") {
      const user = requireFieldPosition(currentUser, ["rectifier"]);
      if (workOrder.department !== user.department) {
        throw new BusinessApiError(403, "只能接收本部门工单", "WORK_ORDER_DEPARTMENT_FORBIDDEN");
      }
      db.prepare(`
        UPDATE work_orders SET status = '整改中', board_column = 'doing', updated_at = ?
        WHERE id = ?
      `).run(now, workOrderId);
      writeAudit(request, currentUser, "workorder.accept", "work_order", workOrderId);
      success(response, mapWorkOrder(db.prepare("SELECT * FROM work_orders WHERE id = ?").get(workOrderId)));
      return true;
    }

    if (action === "rectification") {
      const user = requireFieldPosition(currentUser, ["rectifier"]);
      if (workOrder.department !== user.department) {
        throw new BusinessApiError(403, "只能提交本部门整改证据", "WORK_ORDER_DEPARTMENT_FORBIDDEN");
      }
      const note = requireText(body.note, "整改说明", { min: 2, max: 500 });
      const evidenceIds = Array.isArray(body.evidenceFileIds) ? body.evidenceFileIds : [];
      db.prepare(`
        UPDATE work_orders SET
          status = '待业务运营验收', board_column = 'review', note = ?,
          capture_source = ?, submitted_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        note,
        String(body.captureSource || "APP_CAMERA"),
        now,
        now,
        workOrderId,
      );
      for (const fileId of evidenceIds) {
        db.prepare(
          "UPDATE evidence_files SET work_order_id = ?, event_id = ? WHERE id = ? AND uploaded_by = ?",
        ).run(workOrderId, workOrder.event_id || null, String(fileId), user.id);
      }
      writeAudit(request, currentUser, "workorder.rectification", "work_order", workOrderId, {
        note,
        evidenceFileIds: evidenceIds,
      });
      createNotification({
        audienceRole: "operations",
        type: "rectification_submitted",
        title: "整改证据待验收",
        message: `工单 ${workOrderId} 已提交现场整改证据。`,
        resourceType: "work_order",
        resourceId: workOrderId,
      });
      success(response, mapWorkOrder(db.prepare("SELECT * FROM work_orders WHERE id = ?").get(workOrderId)));
      return true;
    }

    if (action === "verify-evidence") {
      const user = requireRoles(currentUser, ["operations"]);
      const citizenReport = db.prepare("SELECT 1 FROM citizen_reports WHERE work_order_id = ?").get(workOrderId);
      if (citizenReport && (workOrder.board_column !== "review" || !workOrder.submitted_at || workOrder.status === "待管理确认")) {
        throw new BusinessApiError(409, "关联群众上报的工单必须提交整改后才能验收", "CITIZEN_WORK_ORDER_NOT_READY");
      }
      const decision = String(body.decision || "").toUpperCase();
      const method = String(body.method || "PHOTO").toUpperCase();
      if (!["PASS", "RETURN", "ONSITE_REVIEW", "UAV_RECHECK"].includes(decision)) {
        throw new BusinessApiError(400, "验收决定无效", "INVALID_DECISION");
      }
      db.exec("BEGIN IMMEDIATE");
      try {
      let status = workOrder.status;
      let column = workOrder.board_column;
      let closedAt = null;
      let requiresManagementConfirmation = false;
      let approval = null;
      let verification = null;

      if (decision === "RETURN") {
        status = "已退回补拍";
        column = "doing";
      } else if (decision === "ONSITE_REVIEW") {
        status = "现场复核中";
        column = "review";
      } else if (decision === "UAV_RECHECK") {
        status = "待无人机复检";
        column = "review";
        const reason = String(body.verificationReason || "DISPUTED");
        const verificationId = newId("VER");
        db.prepare(`
          INSERT INTO verification_tasks (
            id, work_order_id, event_id, verification_reason, status,
            requested_by, requested_at
          ) VALUES (?, ?, ?, ?, 'pending', ?, ?)
        `).run(
          verificationId,
          workOrderId,
          workOrder.event_id,
          reason,
          user.id,
          now,
        );
        verification = { id: verificationId, verificationReason: reason, status: "pending" };
      } else if (workOrder.priority === "S0") {
        status = "待管理确认";
        column = "review";
        requiresManagementConfirmation = true;
        const approvalId = newId("APR");
        db.prepare(`
          INSERT INTO approvals (
            id, title, priority, description, requester, requested_time, type,
            status, data_scope, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 'formal', ?, ?)
        `).run(
          approvalId,
          `S0 事件验收关闭确认 [${workOrderId}]：${workOrder.title}`,
          workOrder.priority,
          `[${workOrderId}] ${
            body.comment || "业务运营已完成现场证据初验，提交管理领导确认。"
          }`,
          `${user.name} · 业务运营`,
          now,
          "高风险关闭",
          now,
          now,
        );
        approval = { id: approvalId, status: "pending" };
      } else {
        status = "已关闭";
        column = "closed";
        closedAt = now;
      }

      db.prepare(`
        UPDATE work_orders SET
          status = ?, board_column = ?, reviewed_by = ?, reviewed_at = ?,
          review_decision = ?, review_method = ?, review_comment = ?,
          closed_at = ?, updated_at = ?
        WHERE id = ?
      `).run(
        status,
        column,
        user.id,
        now,
        decision,
        method,
        String(body.comment || ""),
        closedAt,
        now,
        workOrderId,
      );
      writeAudit(
        request,
        currentUser,
        "workorder.verify_evidence",
        "work_order",
        workOrderId,
        { decision, method, status },
      );
      if (decision === "PASS" && requiresManagementConfirmation) {
        createNotification({
          audienceRole: "leader",
          type: "management_confirmation",
          title: "S0 整改验收待确认",
          message: `工单 ${workOrderId} 已完成业务初验，等待管理领导确认关闭。`,
          resourceType: "approval",
          resourceId: approval?.id || null,
        });
      } else if (decision === "RETURN") {
        createNotification({
          audienceRole: "field",
          audienceDepartment: workOrder.department,
          type: "rectification_returned",
          title: "整改证据被退回",
          message: `工单 ${workOrderId} 需要补充现场照片或视频。`,
          resourceType: "work_order",
          resourceId: workOrderId,
        });
      }
      db.exec("COMMIT");
      success(response, {
        workOrder: mapWorkOrder(
          db.prepare("SELECT * FROM work_orders WHERE id = ?").get(workOrderId),
        ),
        workOrderId,
        decision,
        method,
        comment: String(body.comment || ""),
        requiresManagementConfirmation,
        approval,
        verification,
        reviewedAt: now,
      });
      return true;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    }

    if (action === "return") {
      requireRoles(currentUser, ["operations"]);
      db.prepare(`
        UPDATE work_orders SET status = '已退回补拍', board_column = 'doing', updated_at = ?
        WHERE id = ?
      `).run(now, workOrderId);
      writeAudit(request, currentUser, "workorder.return", "work_order", workOrderId, {
        reason: body.reason || "",
      });
      success(response, mapWorkOrder(db.prepare("SELECT * FROM work_orders WHERE id = ?").get(workOrderId)));
      return true;
    }

    if (action === "close") {
      requireRoles(currentUser, ["leader", "operations"]);
      const activeCitizenReport = db.prepare("SELECT 1 FROM citizen_reports WHERE work_order_id = ? AND status = 'processing'").get(workOrderId);
      if (activeCitizenReport) {
        throw new BusinessApiError(409, "关联群众上报的工单须通过正式验收后关闭", "CITIZEN_WORK_ORDER_REQUIRES_VERIFICATION");
      }
      if (workOrder.priority === "S0" && currentUser.user.role !== "leader") {
        throw new BusinessApiError(
          403,
          "S0 工单必须由管理领导确认关闭",
          "MANAGEMENT_CONFIRMATION_REQUIRED",
        );
      }
      db.prepare(`
        UPDATE work_orders SET status = '已关闭', board_column = 'closed',
          closed_at = ?, updated_at = ? WHERE id = ?
      `).run(now, now, workOrderId);
      writeAudit(request, currentUser, "workorder.close", "work_order", workOrderId);
      success(response, mapWorkOrder(db.prepare("SELECT * FROM work_orders WHERE id = ?").get(workOrderId)));
      return true;
    }
    return false;
  });
}

function handleLeaderRoutes({ method, url, request, response, success, readJsonBody, currentUser }) {
  if (method === "GET" && url.pathname === "/api/leader/dashboard") {
    requireRoles(currentUser, ["leader"]);
    const tasks = db.prepare("SELECT * FROM tasks ORDER BY priority, updated_at DESC").all();
    const risks = db.prepare("SELECT * FROM risks ORDER BY priority, updated_at DESC").all();
    const highRiskOpen = risks.filter(
      (item) =>
        ["S0", "S1"].includes(item.priority) &&
        !["已关闭", "已验收"].includes(item.status),
    ).length;
    const urgent = risks.filter((item) => item.deadline_tone === "danger").length;
    const performance = performancePayload();
    const stats = [
      {
        label: "今日巡检任务",
        value: String(tasks.length),
        unit: "项",
        note: `其中 <b>${tasks.filter((item) => item.priority === "S0").length} 项 S0</b>`,
        tone: "blue",
        icon: "任",
      },
      {
        label: "S0 / S1 未闭环",
        value: String(highRiskOpen),
        unit: "项",
        note: `<b>${urgent} 项</b> 即将超时`,
        tone: "red",
        icon: "急",
      },
      {
        label: "超期工单",
        value: String(
          db
            .prepare(
              "SELECT COUNT(*) AS count FROM work_orders WHERE board_column <> 'closed' AND deadline_tone = 'danger'",
            )
            .get().count,
        ),
        unit: "项",
        note: "按风险等级和期限实时统计",
        tone: "orange",
        icon: "时",
      },
      {
        label: "本周闭环率",
        value: performance.closureRate,
        unit: "%",
        note: "由已关闭工单实时计算",
        tone: "green",
        icon: "闭",
      },
    ];
    success(response, {
      stats,
      risks: risks.map(mapRisk),
      prioritySummary: ["S0", "S1", "S2", "S3"].map((code) => ({
        code,
        count: risks.filter((item) => item.priority === code).length,
        note: {
          S0: "立即响应",
          S1: "原则上当日处置",
          S2: "24 小时内安排",
          S3: "按计划安排",
        }[code],
      })),
      performance,
      hardwareIntegration: "pending",
      mapIntegration: "pending",
      aiIntegration: "training",
    });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/leader/risks") {
    requireRoles(currentUser, ["leader"]);
    const priority = url.searchParams.get("priority");
    const status = url.searchParams.get("status");
    const rows = db.prepare("SELECT * FROM risks ORDER BY priority, updated_at DESC").all();
    success(
      response,
      rows
        .filter((row) => !priority || row.priority === priority)
        .filter((row) => !status || row.status === status)
        .map(mapRisk),
    );
    return true;
  }

  const urgeMatch = url.pathname.match(/^\/api\/leader\/risks\/([^/]+)\/urge$/);
  if (urgeMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["leader", "operations"]);
      const risk = db
        .prepare("SELECT * FROM risks WHERE id = ?")
        .get(urgeMatch[1]);
      if (!risk) {
        throw new BusinessApiError(404, "预警事件不存在", "RISK_NOT_FOUND");
      }
      if (user.role === "operations" && Number(risk.urged_count || 0) >= 3) {
        throw new BusinessApiError(409, "该事件已催促 3 次，暂时不能继续催促", "URGE_LIMIT_REACHED");
      }
      const now = nowIso();
      const result = db.prepare(`
        UPDATE risks SET urged_count = urged_count + 1, last_urged_at = ?, updated_at = ?
        WHERE id = ?
      `).run(now, now, urgeMatch[1]);
      if (!result.changes) {
        throw new BusinessApiError(404, "风险事项不存在", "RISK_NOT_FOUND");
      }
      writeAudit(request, currentUser, "risk.urge", "risk", urgeMatch[1], {
        comment: body.comment || "",
      });
      success(response, mapRisk(db.prepare("SELECT * FROM risks WHERE id = ?").get(urgeMatch[1])));
      return true;
    });
  }

  if (method === "GET" && url.pathname === "/api/leader/approvals") {
    requireRoles(currentUser, ["leader"]);
    const status = url.searchParams.get("status");
    const rows = db.prepare("SELECT * FROM approvals ORDER BY priority, updated_at DESC").all();
    success(response, rows.filter((row) => !status || row.status === status).map(mapApproval));
    return true;
  }

  const approvalMatch = url.pathname.match(
    /^\/api\/leader\/approvals\/([^/]+)\/(approve|reject)$/,
  );
  if (approvalMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["leader"]);
      const [, approvalId, action] = approvalMatch;
      const approval = db.prepare("SELECT * FROM approvals WHERE id = ?").get(approvalId);
      if (!approval) {
        throw new BusinessApiError(404, "审批事项不存在", "APPROVAL_NOT_FOUND");
      }
      if (approval.status !== "pending") {
        throw new BusinessApiError(409, "该审批事项已经处理", "APPROVAL_ALREADY_DECIDED");
      }
      db.exec("BEGIN IMMEDIATE");
      try {
      const status = action === "approve" ? "approved" : "rejected";
      const now = nowIso();
      db.prepare(`
        UPDATE approvals SET status = ?, decision_comment = ?, decided_by = ?,
          decided_at = ?, updated_at = ? WHERE id = ?
      `).run(status, String(body.comment || ""), user.id, now, now, approvalId);

      if (status === "approved" && approval.type === "高风险关闭") {
        const workOrderId = String(approval.description.match(/WO-[A-Z0-9-]+/i)?.[0] || "");
        if (workOrderId) {
          db.prepare(`
            UPDATE work_orders SET status = '已关闭', board_column = 'closed',
              closed_at = ?, updated_at = ? WHERE id = ?
          `).run(now, now, workOrderId);
        }
      }
      writeAudit(request, currentUser, `approval.${action}`, "approval", approvalId, {
        comment: body.comment || "",
      });
      createNotification({
        audienceRole: "operations",
        type: `approval_${status}`,
        title: status === "approved" ? "重大事项已批准" : "重大事项被退回",
        message: `${approval.title}：${body.comment || "管理领导已完成处理"}`,
        resourceType: "approval",
        resourceId: approvalId,
      });
      db.exec("COMMIT");
      success(response, mapApproval(db.prepare("SELECT * FROM approvals WHERE id = ?").get(approvalId)));
      return true;
      } catch (error) {
        if (db.isTransaction) db.exec("ROLLBACK");
        throw error;
      }
    });
  }

  if (method === "GET" && url.pathname === "/api/leader/performance") {
    requireRoles(currentUser, ["leader"]);
    success(response, performancePayload());
    return true;
  }
  return false;
}

function handleOperationsRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "GET" && url.pathname === "/api/operations/dashboard") {
    requireRoles(currentUser, ["operations", "leader"]);
    const tasks = db
      .prepare("SELECT * FROM tasks ORDER BY priority, updated_at DESC")
      .all();
    const events = db
      .prepare("SELECT * FROM events ORDER BY priority, updated_at DESC")
      .all();
    const workOrders = db
      .prepare("SELECT * FROM work_orders ORDER BY priority, updated_at DESC")
      .all();
    const stats = [
      {
        label: "待规划任务",
        value: String(
          tasks.filter((item) =>
            ["待下发", "待飞手规划", "待接单"].includes(item.status),
          ).length,
        ),
        unit: "项",
        note: `含 <b>${tasks.filter((item) => item.priority === "S0" && ["待下发", "待飞手规划", "待接单"].includes(item.status)).length} 项 S0</b>`,
        tone: "blue",
        icon: "规",
      },
      {
        label: "待复核事件",
        value: String(events.filter((item) => item.status.includes("待复核")).length),
        unit: "项",
        note: "按发现时间与风险等级排序",
        tone: "red",
        icon: "核",
      },
      {
        label: "待派单",
        value: String(workOrders.filter((item) => item.board_column === "todo").length),
        unit: "项",
        note: "由业务运营确认后下发责任部门",
        tone: "orange",
        icon: "派",
      },
      {
        label: "待验收",
        value: String(workOrders.filter((item) => item.board_column === "review").length),
        unit: "项",
        note: "包含 S0 管理确认事项",
        tone: "green",
        icon: "验",
      },
    ];
    success(response, {
      stats,
      tasks: tasks.map(mapTask),
      events: events.map(mapEvent),
      workOrders: workOrders.map(mapWorkOrder),
    });
    return true;
  }

  if (method === "GET" && url.pathname === "/api/inspection-rules") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    success(
      response,
      db.prepare("SELECT * FROM inspection_rules ORDER BY priority").all().map(mapRule),
    );
    return true;
  }

  if (method === "POST" && url.pathname === "/api/inspection-rules") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const id = body.id || newId("RULE");
      const now = nowIso();
      db.prepare(`
        INSERT INTO inspection_rules (
          id, name, priority, frequency, response_deadline,
          capture_requirement, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
      `).run(
        id,
        requireText(body.name, "规则名称", { max: 80 }),
        requirePriority(body.priority),
        requireText(body.frequency, "巡检频率", { max: 120 }),
        requireText(body.responseDeadline, "响应时限", { max: 80 }),
        requireText(body.captureRequirement, "拍摄要求", { max: 500 }),
        now,
        now,
      );
      success(response, mapRule(db.prepare("SELECT * FROM inspection_rules WHERE id = ?").get(id)), 201);
      return true;
    });
  }
  return false;
}

function handleMapRoutes({ method, url, request, response, success, readJsonBody, currentUser }) {
  if (method === "GET" && url.pathname === "/api/map-layers") {
    const user = requireRoles(currentUser, ["operations", "field"]);
    if (user.role === "field" && user.fieldPosition !== "pilot") {
      throw new BusinessApiError(
        403,
        "部门整改人员不进入地图和航线功能",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
    success(
      response,
      db.prepare("SELECT * FROM map_layers ORDER BY updated_at DESC").all().map(mapMapLayer),
    );
    return true;
  }

  if (method === "POST" && url.pathname === "/api/map-layers/import") {
    return (async () => {
      const user = requireRoles(currentUser, ["operations"]);
      const contentType = String(request.headers["content-type"] || "");
      let body;
      let uploaded = null;
      let inspection = null;
      if (contentType.includes("multipart/form-data")) {
        const form = await readMultipartForm(request, MAX_MAP_FILE_SIZE);
        const file = form.get("file");
        uploaded = await saveUploadedFile(file, MAP_LAYER_DIRECTORY, MAX_MAP_FILE_SIZE);
        body = {
          name: String(form.get("name") || ""),
          type: String(form.get("type") || "事件底图"),
          coordinateSystem: String(form.get("coordinateSystem") || ""),
          importMode: String(form.get("importMode") || "新图层"),
          featureSummary: String(form.get("featureSummary") || ""),
          fileName: file.name,
          fileSize: file.size,
          bounds: parseJson(String(form.get("bounds") || ""), null),
        };
      } else {
        body = await readJsonBody(request);
      }
      const fileName = String(body.fileName || "").trim();
      const extension = fileName.split(".").pop()?.toLowerCase() || "";
      if (!SUPPORTED_MAP_EXTENSIONS.has(extension)) {
        throw new BusinessApiError(400, "不支持该地图文件格式", "UNSUPPORTED_MAP_FILE");
      }
      const fileSize = Number(uploaded?.size ?? body.fileSize ?? 0);
      if (fileSize <= 0) {
        throw new BusinessApiError(400, "地图文件不能为空", "EMPTY_MAP_FILE");
      }
      if (fileSize > MAX_MAP_FILE_SIZE) {
        throw new BusinessApiError(413, "地图文件不能超过 200 MB", "MAP_FILE_TOO_LARGE");
      }
      const coordinateSystem = String(body.coordinateSystem || "").toUpperCase();
      if (!SUPPORTED_COORDINATE_SYSTEMS.has(coordinateSystem)) {
        throw new BusinessApiError(
          400,
          "坐标系必须是 WGS84、GCJ02 或 CGCS2000",
          "INVALID_COORDINATE_SYSTEM",
        );
      }
      if (uploaded) {
        try {
          inspection = await inspectUploadedMapFile(uploaded, extension);
        } catch (error) {
          await unlink(uploaded.targetPath).catch(() => {});
          throw error;
        }
      }
      const id = newId("MAP");
      const now = nowIso();
      const effectiveBounds = inspection?.bounds || body.bounds || null;
      const effectiveSummary =
        String(body.featureSummary || "").trim() ||
        (inspection?.featureCount != null
          ? `${inspection.featureCount} 个空间要素`
          : "");
      const metadata = {
        extension,
        relativePath: uploaded ? `uploads/map-layers/${uploaded.storedName}` : null,
        sha256: uploaded?.sha256 || null,
        metadataOnly: !uploaded,
        requiresBackendParsing: ["zip", "kml", "tif", "tiff"].includes(extension),
        requiresWorldFile: ["png", "jpg", "jpeg"].includes(extension),
        mapProvider: "pending",
        inspection,
      };
      db.prepare(`
        INSERT INTO map_layers (
          id, name, type, file_name, file_size, coordinate_system, import_mode,
          feature_summary, bounds_json, metadata_json, status, data_scope,
          imported_by, imported_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PUBLISH', ?, ?, ?, ?)
      `).run(
        id,
        requireText(body.name, "地图名称", { max: 100 }),
        String(body.type || "事件底图"),
        fileName,
        fileSize,
        coordinateSystem,
        String(body.importMode || "新图层"),
        effectiveSummary,
        effectiveBounds ? JSON.stringify(effectiveBounds) : null,
        JSON.stringify(metadata),
        uploaded ? "unverified" : "demo",
        user.id,
        now,
        now,
      );
      writeAudit(request, currentUser, "map.import", "map_layer", id, {
        fileName,
        fileSize,
        coordinateSystem,
        stored: Boolean(uploaded),
      });
      success(response, mapMapLayer(db.prepare("SELECT * FROM map_layers WHERE id = ?").get(id)), 201);
      return true;
    })();
  }

  const publishMatch = url.pathname.match(/^\/api\/map-layers\/([^/]+)\/publish$/);
  if (publishMatch && method === "POST") {
    requireRoles(currentUser, ["operations"]);
    const row = db.prepare("SELECT * FROM map_layers WHERE id = ?").get(publishMatch[1]);
    if (!row) {
      throw new BusinessApiError(404, "地图图层不存在", "MAP_LAYER_NOT_FOUND");
    }
    const now = nowIso();
    db.prepare(`
      UPDATE map_layers SET status = 'PUBLISHED', published_by = ?,
        published_at = ?, updated_at = ? WHERE id = ?
    `).run(currentUser.user.id, now, now, publishMatch[1]);
    writeAudit(request, currentUser, "map.publish", "map_layer", publishMatch[1]);
    success(response, {
      ...mapMapLayer(db.prepare("SELECT * FROM map_layers WHERE id = ?").get(publishMatch[1])),
      publishedAt: now,
    });
    return true;
  }
  return false;
}

const ROUTE_BASIC_CRITERIA = Object.freeze([
  "航点数量为 2–120 个，必须形成可执行航线",
  "经纬度必须有效：纬度 -90～90，经度 -180～180",
  "飞行高度 10～120 m，巡航速度 1～15 m/s",
  "相邻航点不得重合，单段航程不得超过 5 km",
  "全航线总航程不得超过 30 km",
]);

function distanceMeters(a, b) {
  const radius = 6_371_000;
  const radians = (degrees) => (Number(degrees) * Math.PI) / 180;
  const latitude1 = radians(a.latitude);
  const latitude2 = radians(b.latitude);
  const latitudeDelta = latitude2 - latitude1;
  const longitudeDelta = radians(b.longitude - a.longitude);
  const value =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(value)));
}

function basicRouteValidation(waypoints, parameters = {}) {
  const issues = [];
  const warnings = [
    "临时禁飞区、建筑缓冲和地理围栏数据尚未接入，空间安全校验待正式执行",
    "飞机性能、风场和返航余量模型尚未接入，性能校验待正式执行",
  ];
  if (waypoints.length < 2) issues.push("航线至少需要 2 个航点");
  if (waypoints.length > 120) issues.push("航线不能超过 120 个航点");
  const normalized = waypoints.map((item) => ({
    longitude: Number(item.longitude),
    latitude: Number(item.latitude),
  }));
  if (normalized.some((item) =>
    !Number.isFinite(item.longitude) ||
    !Number.isFinite(item.latitude) ||
    item.latitude < -90 ||
    item.latitude > 90 ||
    item.longitude < -180 ||
    item.longitude > 180
  )) {
    issues.push("存在缺失或超出范围的经纬度航点");
  }
  const altitude = Number(parameters.altitude);
  const speed = Number(parameters.speed);
  if (!Number.isFinite(altitude) || altitude < 10 || altitude > 120) {
    issues.push("飞行高度须在 10–120 m 之间");
  }
  if (!Number.isFinite(speed) || speed < 1 || speed > 15) {
    issues.push("巡航速度须在 1–15 m/s 之间");
  }
  let totalDistance = 0;
  let duplicateSegment = false;
  let overlongSegment = false;
  for (let index = 1; index < normalized.length; index += 1) {
    const previous = normalized[index - 1];
    const current = normalized[index];
    if (
      Object.values(previous).some((value) => !Number.isFinite(value)) ||
      Object.values(current).some((value) => !Number.isFinite(value))
    ) {
      continue;
    }
    const segment = distanceMeters(previous, current);
    totalDistance += segment;
    if (segment < 0.5) duplicateSegment = true;
    if (segment > 5_000) overlongSegment = true;
  }
  if (duplicateSegment) issues.push("相邻航点不得重合或间距小于 0.5 m");
  if (overlongSegment) issues.push("存在超过 5 km 的航段");
  if (totalDistance > 30_000) issues.push("航线总航程超过 30 km");
  return {
    issues: [...new Set(issues)],
    warnings,
    metrics: {
      waypointCount: waypoints.length,
      totalDistanceMeters: Math.round(totalDistance),
      altitudeMeters: Number.isFinite(altitude) ? altitude : null,
      speedMetersPerSecond: Number.isFinite(speed) ? speed : null,
    },
  };
}

function handleFieldRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "GET" && url.pathname === "/api/field/my-tasks") {
    const user = requireRoles(currentUser, ["field"]);
    success(response, fieldTaskPayload(user));
    return true;
  }

  if (method === "GET" && url.pathname === "/api/field/rectification-records") {
    const user = requireFieldPosition(currentUser, ["rectifier"]);
    const rows = db
      .prepare(`
        SELECT * FROM work_orders
        WHERE department = ?
        ORDER BY updated_at DESC
      `)
      .all(user.department);
    success(
      response,
      rows.map((row) => ({
        ...mapWorkOrder(row),
        submittedAt: row.submitted_at,
        reviewDecision: row.review_decision,
        reviewComment: row.review_comment,
      })),
    );
    return true;
  }

  const fieldTaskMatch = url.pathname.match(/^\/api\/field\/my-tasks\/([^/]+)$/);
  if (fieldTaskMatch && method === "GET") {
    const user = requireRoles(currentUser, ["field"]);
    if (user.fieldPosition === "rectifier") {
      const workOrder = db
        .prepare("SELECT * FROM work_orders WHERE id = ? AND department = ?")
        .get(fieldTaskMatch[1], user.department);
      if (!workOrder) {
        throw new BusinessApiError(404, "工单不存在", "WORK_ORDER_NOT_FOUND");
      }
      success(response, {
        type: "work_order",
        workOrder: mapWorkOrder(workOrder),
      });
      return true;
    }
    const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(fieldTaskMatch[1]);
    if (task) {
      success(response, {
        type: "flight_task",
        task: mapTask(task),
        roiRules: parseJson(task.roi_ids_json, []),
      });
      return true;
    }
    throw new BusinessApiError(404, "任务不存在", "TASK_NOT_FOUND");
  }

  if (method === "GET" && url.pathname === "/api/sorties") {
    const user = requireRoles(currentUser, ["field", "operations", "leader"]);
    if (user.role === "field" && user.fieldPosition !== "pilot") {
      throw new BusinessApiError(
        403,
        "只有飞手可以查看飞行架次",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
    success(
      response,
      db.prepare("SELECT * FROM sorties ORDER BY flight_date DESC").all().map(mapSortie),
    );
    return true;
  }

  if (method === "POST" && url.pathname === "/api/route-plans") {
    return readJsonBody(request).then((body) => {
      const user = requireFieldPosition(currentUser, ["pilot"]);
      const taskId = requireText(body.taskId, "任务编号", { max: 80 });
      const waypoints = Array.isArray(body.waypoints) ? body.waypoints : [];
      if (!waypoints.length) {
        throw new BusinessApiError(400, "航线至少需要一个航点", "ROUTE_EMPTY");
      }
      const version =
        Number(
          db
            .prepare("SELECT MAX(version) AS version FROM route_plans WHERE task_id = ?")
            .get(taskId).version || 0,
        ) + 1;
      const id = newId("ROUTE");
      const now = nowIso();
      db.prepare(`
        INSERT INTO route_plans (
          id, task_id, version, waypoints_json, parameters_json,
          coordinate_system, status, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)
      `).run(
        id,
        taskId,
        version,
        JSON.stringify(waypoints),
        JSON.stringify(body.parameters || {}),
        String(body.coordinateSystem || "WGS84"),
        user.id,
        now,
        now,
      );
      writeAudit(request, currentUser, "route.create", "route_plan", id, {
        taskId,
        version,
        waypointCount: waypoints.length,
      });
      success(response, mapRoutePlan(db.prepare("SELECT * FROM route_plans WHERE id = ?").get(id)), 201);
      return true;
    });
  }

  const routeValidateMatch = url.pathname.match(/^\/api\/route-plans\/([^/]+)\/validate$/);
  if (routeValidateMatch && method === "POST") {
    requireFieldPosition(currentUser, ["pilot"]);
    const row = db
      .prepare("SELECT * FROM route_plans WHERE id = ?")
      .get(routeValidateMatch[1]);
    if (!row) {
      throw new BusinessApiError(404, "航线不存在", "ROUTE_NOT_FOUND");
    }
    const waypoints = parseJson(row.waypoints_json, []);
    const parameters = parseJson(row.parameters_json, {});
    const basic = basicRouteValidation(waypoints, parameters);
    const validation = {
      level: "BASIC",
      valid: basic.issues.length === 0,
      issues: basic.issues,
      warnings: basic.warnings,
      criteria: ROUTE_BASIC_CRITERIA,
      metrics: basic.metrics,
      validatedAt: nowIso(),
    };
    db.prepare(`
      UPDATE route_plans SET validation_json = ?, status = ?, updated_at = ? WHERE id = ?
    `).run(
      JSON.stringify(validation),
      validation.valid ? "basic_validated" : "validation_failed",
      nowIso(),
      routeValidateMatch[1],
    );
    writeAudit(request, currentUser, "route.validate", "route_plan", routeValidateMatch[1], validation);
    success(response, validation);
    return true;
  }

  const routeFreezeMatch = url.pathname.match(/^\/api\/route-plans\/([^/]+)\/freeze$/);
  if (routeFreezeMatch && method === "POST") {
    requireFieldPosition(currentUser, ["pilot"]);
    const row = db
      .prepare("SELECT * FROM route_plans WHERE id = ?")
      .get(routeFreezeMatch[1]);
    if (!row) {
      throw new BusinessApiError(404, "航线不存在", "ROUTE_NOT_FOUND");
    }
    throw new BusinessApiError(
      409,
      "正式冻结需要地图禁飞区、建筑缓冲和飞机性能参数，当前仅完成基础坐标校验",
      "FORMAL_VALIDATION_DATA_REQUIRED",
    );
  }

  const missionMatch = url.pathname.match(/^\/api\/sorties\/([^/]+)\/mission$/);
  if (missionMatch && method === "POST") {
    requireFieldPosition(currentUser, ["pilot"]);
    throw new BusinessApiError(
      503,
      "飞机和飞控协议尚未完成，当前不能上传真实任务",
      "AIRCRAFT_NOT_READY",
    );
  }

  const telemetryMatch = url.pathname.match(
    /^\/api\/sorties\/([^/]+)\/telemetry$/,
  );
  if (telemetryMatch && method === "GET") {
    const user = requireRoles(currentUser, ["field", "operations", "leader"]);
    if (user.role === "field" && user.fieldPosition !== "pilot") {
      throw new BusinessApiError(
        403,
        "只有飞手可以查看飞行遥测",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
    throw new BusinessApiError(
      503,
      "飞机尚未完成，当前没有真实遥测数据",
      "TELEMETRY_NOT_READY",
    );
  }

  const abortMatch = url.pathname.match(/^\/api\/sorties\/([^/]+)\/abort$/);
  if (abortMatch && method === "POST") {
    requireFieldPosition(currentUser, ["pilot"]);
    throw new BusinessApiError(
      503,
      "飞机尚未完成，当前不能发送中止指令",
      "AIRCRAFT_NOT_READY",
    );
  }
  return false;
}

function handleVerificationRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "GET" && url.pathname === "/api/verification-tasks") {
    const user = requireRoles(currentUser, ["leader", "operations", "field"]);
    if (user.role === "field" && user.fieldPosition !== "pilot") {
      throw new BusinessApiError(
        403,
        "只有飞手可以查看无人机复检任务",
        "FIELD_POSITION_FORBIDDEN",
      );
    }
    const rows = db
      .prepare("SELECT * FROM verification_tasks ORDER BY requested_at DESC")
      .all();
    success(
      response,
      rows.map((row) => ({
        id: row.id,
        workOrderId: row.work_order_id,
        eventId: row.event_id,
        verificationReason: row.verification_reason,
        status: row.status,
        roiSnapshot: parseJson(row.roi_snapshot_json, {}),
        originalPose: parseJson(row.original_pose_json, {}),
        requestedBy: row.requested_by,
        requestedAt: row.requested_at,
        acceptedBy: row.accepted_by,
        acceptedAt: row.accepted_at,
        decision: row.decision,
        comment: row.comment,
      })),
    );
    return true;
  }

  if (method === "POST" && url.pathname === "/api/verification-tasks") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      const workOrderId = requireText(body.workOrderId, "工单编号", { max: 80 });
      const reason = requireText(
        body.verificationReason || "DISPUTED",
        "复检原因",
        { max: 400 },
      );
      const id = newId("VER");
      db.prepare(`
        INSERT INTO verification_tasks (
          id, work_order_id, event_id, verification_reason, roi_snapshot_json,
          original_pose_json, requested_by, requested_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        workOrderId,
        body.originalEventId || null,
        reason,
        JSON.stringify(body.roiSnapshot || {}),
        JSON.stringify(body.originalPose || {}),
        user.id,
        nowIso(),
      );
      writeAudit(request, currentUser, "verification.create", "verification_task", id, {
        workOrderId,
        reason,
      });
      success(response, { id, workOrderId, verificationReason: reason, status: "pending" }, 201);
      return true;
    });
  }

  const acceptMatch = url.pathname.match(/^\/api\/verification-tasks\/([^/]+)\/accept$/);
  if (acceptMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const decision = String(body.decision || "").toUpperCase();
      if (!["PASS", "RETURN"].includes(decision)) {
        throw new BusinessApiError(400, "复检决定必须是 PASS 或 RETURN", "INVALID_DECISION");
      }
      const now = nowIso();
      const result = db.prepare(`
        UPDATE verification_tasks SET status = ?, accepted_by = ?, accepted_at = ?,
          decision = ?, comment = ? WHERE id = ?
      `).run(
        decision === "PASS" ? "passed" : "returned",
        currentUser.user.id,
        now,
        decision,
        String(body.comment || ""),
        acceptMatch[1],
      );
      if (!result.changes) {
        throw new BusinessApiError(404, "复检任务不存在", "VERIFICATION_NOT_FOUND");
      }
      writeAudit(request, currentUser, "verification.accept", "verification_task", acceptMatch[1], {
        decision,
      });
      success(response, { id: acceptMatch[1], decision, status: decision === "PASS" ? "passed" : "returned" });
      return true;
    });
  }
  return false;
}

function handleRecognitionRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "POST" && url.pathname === "/api/recognition-jobs") {
    return readJsonBody(request).then((body) => {
      const user = requireRoles(currentUser, ["operations"]);
      const id = newId("AIJOB");
      const now = nowIso();
      db.prepare(`
        INSERT INTO recognition_jobs (
          id, evidence_file_id, status, model_name, model_version,
          created_by, created_at
        ) VALUES (?, ?, 'pending', ?, ?, ?, ?)
      `).run(
        id,
        body.evidenceFileId || null,
        body.modelName || null,
        body.modelVersion || null,
        user.id,
        now,
      );
      writeAudit(request, currentUser, "recognition.create", "recognition_job", id);
      success(
        response,
        {
          id,
          status: "pending",
          note: "模型接入后可领取该任务；当前不会执行真实 YOLO 推理",
        },
        201,
      );
      return true;
    });
  }

  const resultMatch = url.pathname.match(/^\/api\/recognition-jobs\/([^/]+)\/result$/);
  if (resultMatch && method === "POST") {
    return readJsonBody(request).then((body) => {
      requireRoles(currentUser, ["operations"]);
      const now = nowIso();
      const result = db.prepare(`
        UPDATE recognition_jobs SET status = ?, result_json = ?, model_name = ?,
          model_version = ?, started_at = COALESCE(started_at, ?), finished_at = ?
        WHERE id = ?
      `).run(
        String(body.status || "completed"),
        JSON.stringify(body.result || {}),
        body.modelName || null,
        body.modelVersion || null,
        now,
        now,
        resultMatch[1],
      );
      if (!result.changes) {
        throw new BusinessApiError(404, "识别任务不存在", "RECOGNITION_JOB_NOT_FOUND");
      }
      writeAudit(request, currentUser, "recognition.result", "recognition_job", resultMatch[1]);
      success(response, { id: resultMatch[1], status: body.status || "completed" });
      return true;
    });
  }

  if (method === "GET" && url.pathname === "/api/recognition-jobs") {
    requireRoles(currentUser, ["operations", "leader"]);
    success(
      response,
      db
        .prepare("SELECT * FROM recognition_jobs ORDER BY created_at DESC")
        .all()
        .map((row) => ({
          id: row.id,
          evidenceFileId: row.evidence_file_id,
          status: row.status,
          modelName: row.model_name,
          modelVersion: row.model_version,
          result: parseJson(row.result_json),
          errorMessage: row.error_message,
          createdAt: row.created_at,
          startedAt: row.started_at,
          finishedAt: row.finished_at,
        })),
    );
    return true;
  }
  return false;
}

function handleNotificationRoutes({ method, url, response, success, currentUser }) {
  const user = requireUser(currentUser);
  if (method === "GET" && url.pathname === "/api/notifications") {
    const status = url.searchParams.get("status");
    const rows = db
      .prepare(`
        SELECT * FROM notifications
        WHERE (
          audience_user_id = ?
          OR (
            audience_role = ?
            AND (audience_department IS NULL OR audience_department = ?)
          )
        )
          AND (? IS NULL OR status = ?)
        ORDER BY created_at DESC
        LIMIT 200
      `)
      .all(user.id, user.role, user.department, status || null, status || null);
    success(response, rows.map(mapNotification));
    return true;
  }

  const readMatch = url.pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (readMatch && method === "POST") {
    const now = nowIso();
    const result = db.prepare(`
      UPDATE notifications SET status = 'read', read_at = ?
      WHERE id = ? AND (audience_user_id = ? OR audience_role = ?)
    `).run(now, readMatch[1], user.id, user.role);
    if (!result.changes) {
      throw new BusinessApiError(404, "通知不存在", "NOTIFICATION_NOT_FOUND");
    }
    const row = db.prepare("SELECT * FROM notifications WHERE id = ?").get(readMatch[1]);
    success(response, mapNotification(row));
    return true;
  }
  return false;
}

function mapEvidenceFile(row) {
  return {
    id: row.id,
    workOrderId: row.work_order_id,
    eventId: row.event_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    size: row.size,
    sha256: row.sha256,
    capturedAt: row.captured_at,
    longitude: row.longitude,
    latitude: row.latitude,
    captureSource: row.capture_source,
    uploadedBy: row.uploaded_by,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    url: `/api/files/evidence/${row.id}`,
  };
}

function handleEvidenceListRoute({ method, url, response, success, currentUser }) {
  if (method !== "GET" || url.pathname !== "/api/evidence") return false;
  const user = requireRoles(currentUser, ["leader", "operations", "field"]);
  const workOrderId = url.searchParams.get("workOrderId");
  const eventId = url.searchParams.get("eventId");
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
  const clauses = [];
  const parameters = [];
  if (workOrderId) {
    clauses.push("work_order_id = ?");
    parameters.push(workOrderId);
  }
  if (eventId) {
    clauses.push("event_id = ?");
    parameters.push(eventId);
  }
  if (user.role === "field" && user.fieldPosition === "pilot") {
    clauses.push("uploaded_by = ?");
    parameters.push(user.id);
  } else if (user.role === "field" && user.fieldPosition === "rectifier") {
    clauses.push(
      "work_order_id IN (SELECT id FROM work_orders WHERE department = ?)",
    );
    parameters.push(user.department);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .prepare(`SELECT * FROM evidence_files ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...parameters, limit);
  success(response, rows.map(mapEvidenceFile));
  return true;
}

function xmlEscape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function exportDateKey(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .filter(({ type }) => ["year", "month", "day"].includes(type))
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function normalizeExportEventName(value, fallback) {
  const requested = String(value || "")
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80);
  return requested || fallback;
}

function sheetName(value) {
  return String(value || "导出数据")
    .replace(/[\\/:*?[\]]/g, "-")
    .slice(0, 31) || "导出数据";
}

function spreadsheetXml(title, rows) {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const [headers = [], ...bodyRows] = rows;
  const cell = (value, styleId = "Body") => {
    const number = typeof value === "number" && Number.isFinite(value);
    return `<Cell ss:StyleID="${styleId}"><Data ss:Type="${number ? "Number" : "String"}">${xmlEscape(value)}</Data></Cell>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Title>${xmlEscape(title)}</Title>
  <Author>空巡城安</Author>
 </DocumentProperties>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Center"/>
   <Font ss:FontName="Microsoft YaHei" ss:Size="11" ss:Color="#1F2937"/>
  </Style>
  <Style ss:ID="Title">
   <Alignment ss:Horizontal="Left" ss:Vertical="Center"/>
   <Font ss:FontName="Microsoft YaHei" ss:Size="16" ss:Bold="1" ss:Color="#17345F"/>
  </Style>
  <Style ss:ID="Header">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
   <Font ss:FontName="Microsoft YaHei" ss:Size="11" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#2563EB" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
   </Borders>
  </Style>
  <Style ss:ID="Body">
   <Alignment ss:Vertical="Top" ss:WrapText="1"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#E2E8F0"/>
   </Borders>
  </Style>
 </Styles>
 <Worksheet ss:Name="${xmlEscape(sheetName(title))}">
  <Table ss:ExpandedColumnCount="${width}" ss:ExpandedRowCount="${bodyRows.length + 2}" x:FullColumns="1" x:FullRows="1">
   <Column ss:Width="120"/>
   <Row ss:Height="28"><Cell ss:StyleID="Title" ss:MergeAcross="${Math.max(0, width - 1)}"><Data ss:Type="String">${xmlEscape(title)}</Data></Cell></Row>
   <Row ss:Height="24">${headers.map((value) => cell(value, "Header")).join("")}</Row>
   ${bodyRows.map((row) => `<Row>${Array.from({ length: width }, (_, index) => cell(row[index] ?? "")).join("")}</Row>`).join("\n   ")}
  </Table>
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
   <FreezePanes/><FrozenNoSplit/><SplitHorizontal>2</SplitHorizontal><TopRowBottomPane>2</TopRowBottomPane>
   <ProtectObjects>False</ProtectObjects><ProtectScenarios>False</ProtectScenarios>
  </WorksheetOptions>
 </Worksheet>
</Workbook>`;
}

function sendExcel(response, fileName, title, rows) {
  const workbook = spreadsheetXml(title, rows);
  response.writeHead(200, {
    "Content-Type": "application/vnd.ms-excel; charset=utf-8",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Content-Length": String(Buffer.byteLength(workbook)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(workbook, "utf8");
}

function leaderDailyExportRows() {
  return [
    ["记录类型", "编号", "标题", "风险等级", "状态", "责任方", "期限", "时间"],
    ...db
      .prepare("SELECT * FROM tasks ORDER BY priority, updated_at DESC")
      .all()
      .map((row) => [
        "巡检任务",
        row.id,
        row.title,
        row.priority,
        row.status,
        row.owner,
        row.deadline,
        row.updated_at,
      ]),
    ...db
      .prepare("SELECT * FROM work_orders ORDER BY priority, updated_at DESC")
      .all()
      .map((row) => [
        "处置工单",
        row.id,
        row.title,
        row.priority,
        row.status,
        row.department,
        row.deadline,
        row.updated_at,
      ]),
    ...db
      .prepare("SELECT * FROM risks ORDER BY priority, updated_at DESC")
      .all()
      .map((row) => [
        "风险事项",
        row.id,
        row.title,
        row.priority,
        row.status,
        row.department,
        row.deadline,
        row.updated_at,
      ]),
  ];
}

function sortieExportRows() {
  return [
    ["架次编号", "任务", "执行时间", "航线版本", "飞手", "结果", "完成照片", "计划照片", "时长（秒）"],
    ...db
      .prepare("SELECT * FROM sorties ORDER BY flight_date DESC")
      .all()
      .map((row) => [
        row.id,
        row.task_title,
        row.flight_date,
        row.route_version,
        row.pilot,
        row.result,
        row.photos_completed,
        row.photos_planned,
        row.duration_seconds,
      ]),
  ];
}

async function handleExportRoutes({
  method,
  url,
  request,
  response,
  success,
  readJsonBody,
  currentUser,
}) {
  if (method === "POST" && url.pathname === "/api/exports/leader-daily") {
    requireRoles(currentUser, ["leader"]);
    const body = await readJsonBody(request);
    const eventName = normalizeExportEventName(body.eventName, "治理日报");
    const fileName = `${exportDateKey()}-${eventName}.xls`;
    writeAudit(request, currentUser, "export.leader_daily", "report", fileName, {
      eventName,
      format: "SpreadsheetML",
    });
    sendExcel(response, fileName, eventName, leaderDailyExportRows());
    return true;
  }

  if (method === "POST" && url.pathname === "/api/exports/sorties") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    const body = await readJsonBody(request);
    const eventName = normalizeExportEventName(body.eventName, "执行记录");
    const fileName = `${exportDateKey()}-${eventName}.xls`;
    writeAudit(request, currentUser, "export.sorties", "report", fileName, {
      eventName,
      format: "SpreadsheetML",
    });
    sendExcel(response, fileName, eventName, sortieExportRows());
    return true;
  }
  return false;
}

async function handleBackupRoute({ method, url, request, response, success, currentUser }) {
  if (method !== "POST" || url.pathname !== "/api/system/backup") return false;
  requireRoles(currentUser, ["leader"]);
  await mkdir(BACKUP_DIRECTORY, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(":", "-").replace(/\.\d{3}Z$/, "Z");
  const fileName = `kxza-backup-${timestamp}.db`;
  const targetPath = join(BACKUP_DIRECTORY, fileName);
  db.exec("PRAGMA wal_checkpoint(FULL)");
  db.exec(`VACUUM INTO '${targetPath.replaceAll("'", "''")}'`);
  writeAudit(request, currentUser, "system.backup", "database", fileName, {
    fileName,
  });
  success(
    response,
    {
      fileName,
      path: targetPath,
      size: statSync(targetPath).size,
      createdAt: nowIso(),
    },
    201,
  );
  return true;
}

function handlePlatformMetadataRoutes({ method, url, response, success, currentUser }) {
  if (method === "GET" && url.pathname === "/api/departments") {
    requireUser(currentUser);
    success(
      response,
      db.prepare("SELECT * FROM departments ORDER BY id").all().map(mapDepartment),
    );
    return true;
  }
  if (method === "GET" && url.pathname === "/api/roles") {
    requireUser(currentUser);
    success(
      response,
      Object.entries(ROLE_LABELS).map(([role, label]) => ({
        role,
        label,
        permissions: ROLE_PERMISSIONS[role],
      })),
    );
    return true;
  }
  if (method === "GET" && url.pathname === "/api/users") {
    requireRoles(currentUser, ["leader"]);
    success(response, db.prepare("SELECT * FROM users ORDER BY created_at").all().map(mapUser));
    return true;
  }
  if (method === "GET" && url.pathname === "/api/audit-logs") {
    requireRoles(currentUser, ["leader"]);
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || 100)));
    success(
      response,
      db
        .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
        .all(limit)
        .map(mapAuditLog),
    );
    return true;
  }
  if (method === "GET" && url.pathname === "/api/devices") {
    requireRoles(currentUser, ["leader", "operations", "field"]);
    success(response, {
      items: [],
      integrationStatus: "aircraft_development",
      message: "飞机尚未完成，当前不接入真实设备和遥测",
    });
    return true;
  }
  return false;
}

export async function handleBusinessApi({
  request,
  response,
  url,
  method,
  currentUser,
  success,
  readJsonBody,
}) {
  if (await handleEvidenceListRoute({ method, url, response, success, currentUser })) {
    return true;
  }
  if (
    await handleExportRoutes({
      method,
      url,
      request,
      response,
      success,
      readJsonBody,
      currentUser,
    })
  ) {
    return true;
  }
  if (
    await handleBackupRoute({
      method,
      url,
      request,
      response,
      success,
      currentUser,
    })
  ) {
    return true;
  }
  if (method === "GET" && url.pathname.startsWith("/api/files/evidence/")) {
    return handleEvidenceDownload({ url, response, currentUser });
  }

  if (method === "POST" && url.pathname === "/api/files/evidence") {
    await handleEvidenceUpload({ request, response, currentUser, success });
    return true;
  }

  const handlers = [
    handlePlatformMetadataRoutes,
    handleLeaderRoutes,
    handleOperationsRoutes,
    handleRoiRoutes,
    handleTaskRoutes,
    handleEventRoutes,
    handleWorkOrderRoutes,
    handleMapRoutes,
    handleFieldRoutes,
    handleVerificationRoutes,
    handleRecognitionRoutes,
    handleNotificationRoutes,
  ];
  for (const handler of handlers) {
    const handled = await handler({
      method,
      url,
      request,
      response,
      success,
      readJsonBody,
      currentUser,
    });
    if (handled) return true;
  }

  return false;
}
