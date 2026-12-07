# 空巡城安

空巡城安是面向高风险事件的无人机市政巡检与闭环处置平台前端原型。当前版本覆盖登录、图形验证码、密码规则、三类身份工作区、优先级与时限设计、ROI 任务、事件复核、工单、复检，以及飞手手工航线设计工作台。

## 技术方案

- 原生 HTML / CSS / JavaScript ES Modules
- 无第三方依赖、无 npm 下载、无构建步骤
- 本地 Node.js 静态服务
- 本地 Mock 数据，接口契约已独立预留
- 蓝白治理视觉，桌面端优先
- 支持高德地图适配层预留，当前使用离线演示地图

## 身份与演示账号

| 身份 | 账号 | 密码 | 登录后首页 |
|---|---|---|---|
| 管理领导 | `leader` | `Leader1` | 治理驾驶舱 |
| 业务运营 | `ops` | `Ops123` | 运营工作台 |
| 现场执行 | `field` | `Field1` | 我的任务 |

密码规则：不少于 6 位，必须同时包含英文字母和数字，只允许英文字母和数字。

每次进入登录页、刷新验证码或登录失败后，图形验证码都会重新生成。

## 本地启动

### 方式一：双击快捷方式

双击项目目录中的：

```text
start-frontend.lnk
```

也可以在比赛文件夹中双击 `空巡城安_前端启动.lnk`。

如果快捷方式不存在，可在 PowerShell 中运行：

```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\create-shortcut.ps1"
```

脚本默认生成 `start-frontend.lnk`，避免 Windows PowerShell 对中文脚本编码的兼容问题。

### 方式二：双击启动脚本

双击：

```text
start.bat
```

浏览器会自动打开：

```text
http://127.0.0.1:4173
```

### 方式三：命令行启动

```powershell
cd "D:\Users\yyytd\Desktop\自己的文件\27比赛\源码\drone-municipal-inspection"
D:\node\node.exe .\server.mjs
```

> 所有运行缓存、临时目录和可能产生的 npm 缓存均配置在 D 盘项目目录内，不使用 C 盘部署。

## 目录结构

```text
drone-municipal-inspection/
├─ frontend/
│  ├─ index.html
│  └─ src/
│     ├─ app.js                 # 登录、路由、角色页面壳、交互
│     ├─ api.js                 # API 契约常量与本地 Mock 服务
│     ├─ data.js                # 演示数据、角色与优先级模型
│     ├─ pages-leader.js        # 管理领导页面
│     ├─ pages-operations.js    # 业务运营页面
│     ├─ pages-field.js         # 现场执行与航线设计
│     ├─ styles.css             # 蓝白视觉系统
│     └─ ui.js                  # 通用组件与工具
├─ docs/
│  ├─ api-contract.md
│  └─ design-notes.md
├─ scripts/
│  └─ create-shortcut.ps1
├─ server.mjs
├─ start.bat
└─ package.json
```

## 优先级体系

| 等级 | 含义 | 默认响应时限 | 视觉语义 |
|---|---|---|---|
| S0 | 高风险紧急 | 立即响应 | 红色、强提醒 |
| S1 | 较高优先级 | 原则上当日处置 | 橙色、倒计时强调 |
| S2 | 计划性维护 | 24 小时内安排 | 蓝色、计划状态 |
| S3 | 常态化治理 | 按计划安排 | 绿色、常规状态 |

优先级在驾驶舱、风险清单、任务列表、事件详情、工单看板和现场任务卡片中保持一致。

## 页面范围

### 管理领导

- 城市治理驾驶舱
- 风险督办
- 重大事项审批
- 闭环成效报告

不包含航线设计、地图操作和飞控功能。

### 业务运营

- 运营工作台
- ROI 与巡检规则
- 巡检任务
- 动态事件地图
- 事件复核
- 工单中心
- 复检验收

### 现场执行

- 我的任务
- 航线设计工作台
- 飞行执行
- 执行记录
- 整改反馈

## 后端接入

当前 `frontend/src/api.js` 中 `USE_MOCK = true`。后端完成后：

1. 将 `USE_MOCK` 改为 `false`。
2. 调整 `API_BASE_URL`。
3. 按 `docs/api-contract.md` 实现接口。
4. 将图形验证码改为后端签发和校验。

## 高德地图接入预留

当前航线设计页使用离线演示地图，不依赖网络和 API Key。正式接入时建议：

1. 使用高德 JS API 2.0 作为底图。
2. 使用 GeoJSON 叠加 ROI、禁飞区、安全走廊和航线。
3. 数据库保存飞控原始 WGS84 坐标。
4. 地图显示前转换到 GCJ-02，并保留坐标转换记录。
5. 公共地图只作为空间展示和基础拾取，不替代建筑高度、空域、障碍物和现场踏勘数据。

地图适配接口位于：

```text
frontend/src/map-adapter.js
```

## 启动接口健康检查

启动后可访问：

```text
http://127.0.0.1:4173/api/health
```

该地址返回前端静态服务状态。其他 `/api/*` 路径目前返回 `501`，用于提醒后端接口尚未接入。
