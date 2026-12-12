# 空巡城安前端接口契约

版本：v0.1  
基础路径：`/api`  
认证方式：HttpOnly Cookie Session。认证、账户和当前可实现的业务接口已由 Node.js + SQLite 后端实现；真实地图、飞机控制和 YOLO 推理仍为明确标记的预留能力。

## 1. 通用约定

### 统一响应

成功：

```json
{
  "code": 0,
  "message": "ok",
  "data": {}
}
```

失败：

```json
{
  "code": 40001,
  "message": "错误原因",
  "requestId": "request-id"
}
```

### 优先级枚举

```text
S0  高风险紧急
S1  较高优先级
S2  计划性维护
S3  常态化治理
```

### 身份枚举

```text
leader       管理领导
operations   业务运营
field        现场执行
```

### 空间数据类型

```json
{
  "type": "Feature",
  "geometry": {
    "type": "Point | LineString | Polygon",
    "coordinates": []
  },
  "properties": {
    "coordinateSystem": "WGS84",
    "displayCoordinateSystem": "GCJ02"
  }
}
```

---

## 2. 登录与账户

### `GET /api/auth/captcha`

签发图形验证码。当前代码已实现。

响应：

```json
{
  "code": 0,
  "data": {
    "captchaId": "captcha-uuid",
    "imageBase64": "data:image/png;base64,...",
    "expiresIn": 120
  }
}
```

要求：

- 每次进入登录页都重新获取；
- 登录失败、验证码过期、退出登录后旧验证码失效；
- 验证码不能由前端自行生成或校验。
- 验证码只允许使用一次。

### `POST /api/auth/login`

当前代码已实现。

请求：

```json
{
  "username": "manager01",
  "password": "Manager01",
  "role": "leader",
  "captchaId": "captcha-uuid",
  "captchaCode": "A8K2"
}
```

响应：

```json
{
  "code": 0,
  "data": {
    "token": "token",
    "user": {
      "id": "user-id",
      "username": "manager01",
      "name": "林主任",
      "role": "leader",
      "roleLabel": "管理领导",
      "department": "城市运行管理中心"
    }
  }
}
```

校验：

- 密码不少于 6 位；
- 必须同时包含英文字母和数字；
- 只允许英文字母和数字；
- 账号身份必须与所选登录身份一致。

### `POST /api/auth/register`

当前代码已实现。`leader`、`operations`、`field`、`citizen` 四类顶层身份均可注册；群众可自助注册，工作人员注册必须提交部署方配置的工作人员注册码。

请求：

```json
{
  "username": "field02",
  "name": "李飞手",
  "department": "现场执行组",
  "password": "Field02",
  "role": "field",
  "fieldPosition": "pilot",
  "registrationCode": "deployment-staff-code",
  "captchaId": "captcha-uuid",
  "captchaCode": "A8K2"
}
```

群众注册无需姓名、所属部门或工作人员注册码：

```json
{
  "username": "citizen01",
  "password": "Citizen01",
  "role": "citizen",
  "captchaId": "captcha-uuid",
  "captchaCode": "A8K2"
}
```

校验：

- 账号以英文字母开头；
- 账号仅允许英文字母、数字、下划线，长度 4-24 位；
- 密码不少于 6 位，必须同时包含英文字母和数字；
- 管理领导、业务运营和现场执行的姓名长度 2-30 个字符；群众姓名由账号自动生成；
- 工作人员注册码必须与环境变量 `KXZA_STAFF_REGISTRATION_CODE` 一致；
- `leader` 部门固定为城市运行管理中心；
- `operations` 部门固定为市政巡检运营组；
- `field` 必须提供 `fieldPosition`：`pilot` 部门固定为现场执行组，`rectifier` 只能选择责任部门；
- `citizen` 部门固定为群众，不要求姓名和所属部门；
- 注册成功后直接建立登录会话。

### `POST /api/auth/logout`

当前代码已实现。注销会话并清除 HttpOnly Cookie。

### `GET /api/auth/me`

当前代码已实现。返回当前用户、角色、部门，用于刷新页面后恢复和校验登录状态。

### `GET /api/account/profile`

当前代码已实现。返回当前账户资料。

### `PATCH /api/account/profile`

当前代码已实现。

请求：

```json
{
  "name": "李飞手",
  "department": "市政设施部门"
}
```

### `PUT /api/account/password`

当前代码已实现。

请求：

```json
{
  "currentPassword": "Manager01",
  "newPassword": "Manager2026"
}
```

服务端必须再次执行同样的密码规则校验。

---

## 3. 管理领导

### `GET /api/leader/dashboard`

返回：

- 今日任务、S0/S1 未闭环、超期工单、闭环率；
- S0-S3 数量与时限说明；
- 高风险事项；
- 部门处置负荷；
- 闭环卡点。

### `GET /api/leader/risks?priority=S0&status=open&page=1`

返回高风险事项分页列表。每项至少包含：

```json
{
  "id": "EVT-1207-001",
  "title": "学苑路消防通道被临时设施占用",
  "priority": "S0",
  "status": "待部门整改",
  "department": "城管",
  "deadlineAt": "2026-12-07T14:30:00+08:00",
  "remainingSeconds": 2520
}
```

### `POST /api/leader/risks/{eventId}/urge`

催办风险事件，写入审计日志。

### `GET /api/leader/approvals?status=pending`

返回重大事项审批列表。

### `POST /api/leader/approvals/{approvalId}/approve`

### `POST /api/leader/approvals/{approvalId}/reject`

请求：

```json
{
  "comment": "审批意见"
}
```

### `GET /api/leader/performance?from=2026-12-01&to=2026-12-07`

返回闭环率、超期率、平均闭环时长、复检成功率和分阶段时延。

---

## 4. ROI 与巡检规则

### `GET /api/rois`

查询参数：

```text
keyword, category, priority, region, type, page, pageSize
```

### `POST /api/rois`

请求：

```json
{
  "name": "学苑路西侧消防通道",
  "type": "polygon",
  "category": "消防通道",
  "priority": "S0",
  "region": "学苑片区",
  "geometry": {},
  "requirement": "确认车辆、杂物和临时设施是否占用",
  "ruleId": "rule-fire-lane"
}
```

`geometry` 可保存运营端圈选或导入的 Polygon / MultiPolygon 范围；任务通过 `roiIds` 引用这些 ROI。

### `PUT /api/rois/{roiId}`

### `DELETE /api/rois/{roiId}`

已产生事件的 ROI 不允许物理删除，只允许停用并保留历史版本。

### `GET /api/inspection-rules`

### `POST /api/inspection-rules`

规则字段：

- 周期；
- 外部事件触发条件；
- 风险时段；
- 风险等级；
- 拍摄要求；
- 责任部门；
- 复核要求；
- 复检要求。

---

## 5. 巡检任务

### `GET /api/tasks`

查询参数：

```text
priority, status, source, region, ownerId, keyword, page, pageSize
```

### `POST /api/tasks`

请求：

```json
{
  "title": "暴雨预警排水口核验",
  "priority": "S1",
  "type": "ALERT_TRIGGERED",
  "source": "暴雨黄色预警",
  "region": "东门 / 南门",
  "deadlineAt": "2026-12-07T15:40:00+08:00",
  "requirement": "侧俯视拍摄，包含雨水箅子及周边积水",
  "roiIds": ["ROI-DRAIN-03", "ROI-DRAIN-04"],
  "responsibleDepartmentId": "dept-drainage"
}
```

截止时间同时保存 `deadlineAt`（ISO 8601）和用于兼容展示的 `deadline`；任务通过 `roiIds` 绑定具体 ROI，飞手航线页只读加载该任务绑定的 ROI。

### `POST /api/tasks/{taskId}/dispatch`

将 ROI 任务下发给现场执行人员。航线不在该接口中提交。

### `POST /api/tasks/{taskId}/claim`

飞手接取已下发到“现场执行组”的任务；接单后负责人变更为当前飞手，任务进入个人待规划状态。

### `GET /api/tasks/{taskId}`

返回任务、ROI、规则、时限、附件和状态时间线。

### `PATCH /api/tasks/{taskId}/status`

```json
{
  "status": "PENDING_ROUTE_DESIGN",
  "comment": "飞手已接收"
}
```

---

## 6. 事件与复核

### `GET /api/events`

查询参数：

```text
priority, status, category, region, source, from, to, page, pageSize
```

### `GET /api/events/{eventId}`

返回：

- 原始图片与检测框；
- 模型置信度；
- 外部告警；
- 位置与坐标系统；
- 同设施历史事件；
- 复核、工单和复检链；
- 完整时间线。

### `POST /api/events/{eventId}/review`

请求：

```json
{
  "decision": "CONFIRM | REJECT | MANUAL_REVIEW",
  "note": "复核意见"
}
```

### `POST /api/events/{eventId}/severity`

调整优先级时必须填写原因，并写入审计日志。

---

## 7. 工单

### `GET /api/work-orders`

### `POST /api/work-orders`

请求：

```json
{
  "eventId": "EVT-1207-001",
  "priority": "S0",
  "departmentId": "dept-urban-management",
  "deadlineAt": "2026-12-07T16:00:00+08:00",
  "requirement": "清理车辆、杂物或临时设施，恢复消防通道净宽"
}
```

新建工单编号统一由系统生成，格式为 `WO-YYYYMMDD-NNN`，按北京时间当天顺序递增，例如 `WO-20261212-001`。已有历史工单和固定演示工单保持原编号不变。

### `POST /api/work-orders/{workOrderId}/accept`

### `POST /api/work-orders/{workOrderId}/rectification`

请求：

```json
{
  "note": "临时设施已移除，现场恢复畅通",
  "evidenceFileIds": ["file-1", "file-2", "video-1"],
  "capturedAt": "2026-12-07T15:08:00+08:00",
  "capturedLocation": {
    "longitude": 121.4737,
    "latitude": 31.23042
  },
  "captureSource": "APP_CAMERA"
}
```

提交成功后，工单进入“待业务运营验收”。默认不自动创建无人机复检任务。照片必须来自 App 现场相机，并保存拍摄时间、定位、用户和哈希。

### `POST /api/work-orders/{workOrderId}/verify-evidence`

业务运营初验。

```json
{
  "decision": "PASS | RETURN | ONSITE_REVIEW | UAV_RECHECK",
  "comment": "验收意见"
}
```

验收规则：

- S2/S3：业务运营可直接验收关闭；
- S1：业务运营初验，可抽查或要求现场复核；
- S0：业务运营初验后必须提交管理领导确认；
- 证据不足、争议、复发或大面积问题：转现场复核或无人机复检。

### `POST /api/work-orders/{workOrderId}/return`

退回整改，并保留上一轮证据和审核意见。

### `POST /api/work-orders/{workOrderId}/close`

---

## 8. 整改证据验收与按需复检

### `GET /api/verification-tasks`

### `POST /api/verification-tasks`

仅当业务运营选择 `UAV_RECHECK`，或管理领导要求无人机复核时创建。

请求：

```json
{
  "workOrderId": "WO-1207-001",
  "originalEventId": "EVT-1207-001",
  "verificationReason": "EVIDENCE_INSUFFICIENT | DISPUTED | RECURRING | LARGE_AREA | MANAGEMENT_REQUEST",
  "roiSnapshot": {},
  "originalPose": {
    "altitudeM": 18,
    "pitchDeg": -75,
    "gimbalYawDeg": 32,
    "fovDeg": 73
  }
}
```

复检 ROI 和原视角由系统继承，不允许普通业务人员修改。

人工现场复核与业务运营照片验收不创建 `verification_tasks`，但仍必须保存验收人、时间、意见和证据。

### `POST /api/verification-tasks/{verificationId}/accept`

请求：

```json
{
  "decision": "PASS | RETURN",
  "comment": "验收意见",
  "beforeAfterComparable": true,
  "requiresManagementConfirmation": true
}
```

---

## 9. 现场执行

`field` 账号需区分 `pilot`（飞手）和 `rectifier`（部门整改人员）岗位。飞手访问任务、航线和架次接口；整改人员只能访问本部门工单和处置记录。

### `GET /api/field/my-tasks`

查询参数：

```text
kind=FLIGHT | VERIFICATION | RECTIFICATION
priority
status
```

### `GET /api/field/my-tasks/{taskId}`

返回 ROI、业务要求、风险等级、截止时间、安全约束和原复检视角。

### `GET /api/field/rectification-records`

仅 `rectifier` 可访问，返回当前账号所属部门的全部整改处置记录。

### `POST /api/route-plans`

请求：

```json
{
  "taskId": "TASK-1207-001",
  "baseVersionId": null,
  "waypoints": [
    {
      "sequence": 1,
      "longitude": 121.4737,
      "latitude": 31.23042,
      "altitudeM": 25,
      "action": "TAKE_PHOTO",
      "gimbalPitchDeg": -75,
      "hoverSeconds": 3
    }
  ],
  "sortieGroups": [],
  "coordinateSystem": "WGS84",
  "pilotConfirmed": true
}
```

约束：

- 航线由飞手创建；
- 每次修改创建新版本；
- 提交时进行禁飞区、围栏、建筑缓冲区、电量和返航余量校验；
- 校验失败时禁止冻结和上传。

### `POST /api/route-plans/{routePlanId}/validate`

### `POST /api/route-plans/{routePlanId}/freeze`

冻结后生成不可变版本。

### `POST /api/sorties/{sortieId}/mission`

将已冻结航线转换为 MAVLink 任务。后端须执行身份认证、消息白名单、版本和重放校验。

### `GET /api/sorties/{sortieId}/telemetry`

可使用 SSE 或 WebSocket 实时推送：

- 位置；
- 高度；
- 速度；
- 电量；
- 当前航点；
- 链路状态；
- 拍照状态。

### `POST /api/sorties/{sortieId}/abort`

异常中止必须记录天气、设备、空域或安全原因。

### `GET /api/sorties`

返回执行记录、计划与实际轨迹、航线版本、照片和异常。

---

## 10. 地图图层导入

动态事件地图下方提供地图与图层导入区域，支持 GeoJSON、KML、SHP ZIP、CSV、GeoTIFF，以及包含 PNG/JPG 与同名世界文件的 ZIP。

### `GET /api/map-layers`

返回当前地图图层、坐标系、用途、要素数量、发布状态和覆盖范围。

### `POST /api/map-layers/import`

使用 `multipart/form-data` 上传：

```text
file
name
type
coordinateSystem
importMode
```

后端处理流程：

1. 校验文件类型和大小；
2. 解压或解析文件；
3. 校验坐标系；
4. 生成缩略图、要素数量和空间范围；
5. 检测重复要素和越界范围；
6. 保存为“待发布图层”；
7. 返回预览结果。

### `POST /api/map-layers/{layerId}/publish`

发布图层，使其在动态事件地图和 ROI 选择中可用。

---

## 11. 文件与证据

### `POST /api/files/evidence`

使用 `multipart/form-data` 上传：

- 原始航拍图片；
- 整改照片；
- 复检照片；
- 检测掩码；
- 飞行日志。

响应：

```json
{
  "fileId": "file-id",
  "url": "signed-url",
  "sha256": "hash",
  "size": 102400,
  "mimeType": "image/jpeg"
}
```

### `GET /api/evidence?workOrderId={workOrderId}&eventId={eventId}`

返回工单或事件的证据文件元数据及受权限保护的下载地址。现场执行只能查询自己上传的文件。

---

## 12. 审计与权限

所有写操作都要记录：

- 操作人；
- 身份；
- 操作时间；
- 业务对象 ID；
- 修改前后值；
- 备注；
- IP 与设备信息。

建议接口：

```text
GET  /api/audit-logs
GET  /api/users
GET  /api/roles
GET  /api/departments
GET  /api/devices
GET  /api/map-layers
GET  /api/exports/leader-daily.csv
GET  /api/exports/sorties.csv
POST /api/exports/leader-daily
POST /api/exports/sorties
POST /api/system/backup
```

导出生成本地文件时提交：

```json
{
  "folder": "治理日报/2026-12",
  "fileName": "本月治理日报.csv"
}
```

`folder` 只能填写 `data/exports` 下的相对子目录；后端拒绝绝对路径、盘符和 `..`。

---

## 13. 前端接入点

前端接口封装位于：

```text
frontend/src/api.js
```

将 `USE_MOCK` 改为 `false` 后，按照本文件实现接口即可切换。
