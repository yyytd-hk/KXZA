# 后端实现说明

## 运行方式

```powershell
cd "D:\Users\yyytd\Desktop\自己的文件\27比赛\源码\drone-municipal-inspection"
.\runtime\node.exe .\server.mjs
```

默认监听 `127.0.0.1:4173`。数据库、上传文件和会话全部保存在 D 盘项目目录内。

## 数据存储

- `data/kxza.db`：SQLite 正式数据库；
- `data/uploads/evidence/`：整改和事件证据文件；
- `data/uploads/map-layers/`：用户上传的地图图层文件；
- `data/backups/`：手动 SQLite 备份；
- `data/exports/`：治理日报和执行记录 CSV；
- `data/users.json`：旧版演示账户文件，仅在数据库用户表为空时执行一次性迁移。

可通过环境变量修改位置：

```text
KXZA_DATA_DIR
KXZA_DATABASE_FILE
KXZA_HOST
KXZA_PORT
KXZA_SEED_DEMO=false
```

`KXZA_SEED_DEMO=false` 用于正式环境关闭演示数据初始化。

## 权限边界

| 身份 | 主要权限 |
|---|---|
| 管理领导 | 驾驶舱、风险催办、重大事项审批、审计读取 |
| 业务运营 | ROI、规则、任务、事件复核、工单、整改验收、地图图层 |
| 现场执行 · 飞手 | 任务池接单、航线草稿、飞行、架次记录和原始事件证据 |
| 现场执行 · 部门整改人员 | 本部门工单、整改取证、处置记录 |
| 群众 | 自助注册、拍照上报、进度反馈、积分与兑换 |

权限在服务端校验，不能通过修改前端隐藏按钮绕过。

顶层登录身份为管理领导、业务运营、现场执行、群众四类。现场执行包含飞手和部门整改人员两个岗位；`field01 / Field01` 与 `rectifier01 / Rectify01` 分别用于演示这两个岗位。群众演示账号为 `citizen01 / Citizen01`。

## 已实现接口

### 认证与账户

```text
GET   /api/auth/captcha
POST  /api/auth/login
POST  /api/auth/register
POST  /api/auth/logout
GET   /api/auth/me
GET   /api/account/profile
PATCH /api/account/profile
PUT   /api/account/password
```

### 管理领导

```text
GET  /api/leader/dashboard
GET  /api/leader/risks
POST /api/leader/risks/{eventId}/urge
GET  /api/leader/approvals
POST /api/leader/approvals/{approvalId}/approve
POST /api/leader/approvals/{approvalId}/reject
GET  /api/leader/performance
```

### ROI、规则和任务

```text
GET    /api/rois
POST   /api/rois
PUT    /api/rois/{roiId}
DELETE /api/rois/{roiId}
GET    /api/inspection-rules
POST   /api/inspection-rules
GET    /api/tasks
POST   /api/tasks
GET    /api/tasks/{taskId}
POST   /api/tasks/{taskId}/dispatch
POST   /api/tasks/{taskId}/claim
PATCH  /api/tasks/{taskId}/status
GET    /api/operations/dashboard
```

ROI 演示记录带有 `dataScope=demo`，且当前没有真实地图边界。正式 ROI 数据应在地图接入后创建。

### 事件、工单和验收

```text
GET  /api/events
GET  /api/events/{eventId}
POST /api/events/{eventId}/review
POST /api/events/{eventId}/severity
GET  /api/work-orders
POST /api/work-orders
GET  /api/work-orders/{workOrderId}
POST /api/work-orders/{workOrderId}/accept
POST /api/work-orders/{workOrderId}/rectification
POST /api/work-orders/{workOrderId}/verify-evidence
POST /api/work-orders/{workOrderId}/return
POST /api/work-orders/{workOrderId}/close
GET  /api/verification-tasks
POST /api/verification-tasks
POST /api/verification-tasks/{verificationId}/accept
```

验收规则：

- S2/S3：业务运营证据验收通过后关闭；
- S1：业务运营初验，管理领导可抽查；
- S0：业务运营初验后创建管理审批，管理领导批准后才能关闭；
- 无人机复检仅在证据不足、争议、复发、大面积问题或管理要求时创建。

### 文件、地图和航线

```text
POST /api/files/evidence
GET  /api/files/evidence/{fileId}
GET  /api/evidence?workOrderId=...&eventId=...
GET  /api/map-layers
POST /api/map-layers/import
POST /api/map-layers/{layerId}/publish
GET  /api/field/my-tasks
GET  /api/field/my-tasks/{taskId}
GET  /api/field/rectification-records
GET  /api/sorties
POST /api/route-plans
POST /api/route-plans/{routePlanId}/validate
POST /api/route-plans/{routePlanId}/freeze
```

航线和地图接口当前只完成：

- 航点草稿和版本保存；
- 经纬度格式与范围基础校验；
- 地图文件类型、大小、坐标系检查和文件保存；
- 图层待发布/已发布状态管理。

正式冻结仍需要真实底图、禁飞区、建筑缓冲区和飞机性能参数，因此会返回 `FORMAL_VALIDATION_DATA_REQUIRED`。

### 地图文件要求

| 类别 | 支持格式 | 要求 |
|---|---|---|
| 矢量图层 | `.geojson`、`.json`、`.kml`、`.zip` | SHP 必须打包为 ZIP，并包含 `.shp`、`.shx`、`.dbf`、`.prj` |
| 点位表格 | `.csv` | 至少包含 `name`、`longitude`、`latitude` |
| 地理影像 | `.tif`、`.tiff`、`.png`、`.jpg`、`.jpeg` | GeoTIFF 必须有空间参考；普通图片需与同名世界文件一并打包为 ZIP |

统一限制：

- GeoJSON、JSON、KML、CSV 不超过 50 MB；ZIP 和 GeoTIFF 不超过 200 MB；
- 坐标系必须是 WGS84、GCJ02 或 CGCS2000；
- 文件必须可以读取，禁止加密或损坏文件；
- 导入后只进入待发布状态，人工核对覆盖范围后才可以发布。

### 通知、审计与占位能力

```text
GET  /api/notifications
POST /api/notifications/{notificationId}/read
GET  /api/audit-logs
GET  /api/users
GET  /api/roles
GET  /api/departments
GET  /api/devices
GET  /api/recognition-jobs
POST /api/recognition-jobs
POST /api/recognition-jobs/{jobId}/result
GET  /api/exports/leader-daily.csv
GET  /api/exports/sorties.csv
POST /api/exports/leader-daily
POST /api/exports/sorties
POST /api/system/backup
```

以下能力当前只做数据接口，不执行真实硬件或模型：

- 飞机设备、飞控任务、实时遥测和飞行控制；
- 真实底图、地址搜索、地图圈画和自动识别 ROI；
- YOLO 模型推理和检测准确率判定。

## 已接通的功能窗口

- 任务详情窗口：展示任务来源、ROI 数量、负责人、期限和拍摄要求；
- 新建整改派单窗口：关联事件并创建部门、负责人、优先级和期限；
- 工单证据窗口：按工单号读取真实照片、视频及拍摄元数据；
- 事件、风险和审批窗口：有真实文件时展示影像，没有文件时显示明确空状态；
- 通知中心：按当前身份显示未读通知并支持标记已读；
- 管理领导审计窗口：搜索审计记录并生成 D 盘数据库备份；
- 治理日报与执行记录导出：由后端生成 UTF-8 BOM CSV 到 `data/exports/`，页面只提示生成路径；
- 数据库备份：写入 `data/backups/`，不覆盖原数据库。

导出接口接收 `{ "folder": "自定义子文件夹", "fileName": "自定义文件名.csv" }`。所有子文件夹仍必须位于 `data/exports/` 内，禁止 `..`、盘符和绝对路径。

## 测试

```powershell
.\runtime\node.exe .\scripts\backend-smoke-check.mjs
.\runtime\node.exe .\scripts\smoke-check.mjs
```

后端测试覆盖三层登录、会话持久化、权限、任务、地图文件上传、航线草稿、证据上传、S0 审批关闭和审计。
