import { workOrderHandoff } from "./workspace.js";
import {
  EVENTS,
  OPS_STATS,
  PRIORITY_META,
  RISKS,
  ROI_ITEMS,
  TASKS,
  WORK_ORDERS,
} from "./data.js";
import {
  escapeHtml,
  mapCanvas,
  pageHead,
  priorityBadge,
  slaText,
  statCards,
  statusPill,
  taskRows,
} from "./ui.js";

const mapLayers = [
  {
    id: "MAP-DEMO-CAMPUS",
    name: "校园试飞区演示底图",
    type: "事件底图",
    coordinateSystem: "WGS84 / GCJ-02",
    featureSummary: "本地演示地图",
    status: "已发布",
  },
];

function mapLayerRows() {
  return mapLayers
    .map(
      (layer) => `
        <article class="map-layer-row" data-layer-id="${escapeHtml(layer.id)}">
          <span class="map-layer-icon">图</span>
          <div class="map-layer-main">
            <strong>${escapeHtml(layer.name)}</strong>
            <span>${escapeHtml(layer.type)} · ${escapeHtml(layer.coordinateSystem)} · ${escapeHtml(layer.featureSummary)}</span>
          </div>
          ${statusPill(layer.status, layer.status === "已发布" ? "green" : "orange")}
          ${
            layer.status === "待发布"
              ? `<button class="link-btn" data-action="publish-map-layer" data-id="${escapeHtml(layer.id)}">发布图层</button>`
              : `<span class="card-extra">当前事件地图图层</span>`
          }
        </article>
      `,
    )
    .join("");
}

export function refreshMapLayerList() {
  const container = document.querySelector("#map-layer-list");
  if (container) container.innerHTML = mapLayerRows();
}

export function replaceMapLayers(layers) {
  mapLayers.splice(
    0,
    mapLayers.length,
    ...layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      type: layer.type,
      coordinateSystem: layer.coordinateSystem,
      featureSummary: layer.featureSummary || "待解析要素",
      status: layer.status === "PUBLISHED" ? "已发布" : "待发布",
    })),
  );
  refreshMapLayerList();
}

export function registerImportedMapLayer(layer) {
  mapLayers.unshift({
    id: layer.id,
    name: layer.name,
    type: layer.type,
    coordinateSystem: layer.coordinateSystem,
    featureSummary: layer.featureSummary,
    status: "待发布",
  });
  refreshMapLayerList();
}

export function publishImportedMapLayer(layerId) {
  const layer = mapLayers.find((item) => item.id === layerId);
  if (!layer) return null;
  layer.status = "已发布";
  refreshMapLayerList();
  return layer;
}

function opsDashboard() {
  return `
    ${pageHead(
      "待办工作台",
      "安排巡检目标，确认发现的问题，推动责任部门整改并完成验收。",
      `<button class="secondary-btn" data-route="ops-roi">配置巡检区域</button>
       <button class="primary-btn" data-action="create-task">创建巡检任务</button>`,
    )}
    ${statCards(OPS_STATS)}
    <div class="dashboard-grid">
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">当前任务队列</div>
            <div class="card-extra">按风险等级与截止时间排序</div>
          </div>
          <button class="link-btn" data-route="ops-tasks">查看全部任务</button>
        </div>
        <div class="card-body">
          <div class="risk-list">
            ${TASKS.slice(0, 5)
              .map(
                (task) => `
                  <article class="risk-item">
                    ${priorityBadge(task.priority)}
                    <div class="risk-main">
                      <strong>${escapeHtml(task.title)}</strong>
                      <span>${escapeHtml(task.source)} · ${task.rois} 个 ROI · ${escapeHtml(task.status)}</span>
                    </div>
                    <div class="risk-right">
                      <strong>${escapeHtml(task.deadline)}</strong>
                      <span>${escapeHtml(task.owner)}</span>
                    </div>
                  </article>
                `,
              )
              .join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        ${mapCanvas({ title: "事件分布 · 区域视角" })}
        <section class="card">
          <div class="card-body">
            <div class="page-note">
              <strong>下一步：下发 ROI 任务。</strong>飞手接收任务目标和拍摄要求后，自主完成航线设计。
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function opsRoi() {
  return `
    ${pageHead(
      "巡检区域与规则",
      "业务运营定义“检查哪里、检查什么、何时检查”，飞行路径由飞手设计。",
      `<button class="primary-btn" data-action="new-roi">框选新 ROI</button>`,
    )}
    <div class="roi-layout">
      <section class="card">
        <div class="card-head">
          <div class="card-title">重点巡检 ROI</div>
          <select class="filter-select" aria-label="ROI 类型"><option>全部类型</option><option>点状 ROI</option><option>线状 ROI</option><option>面状 ROI</option></select>
        </div>
        <div class="card-body">
          <div class="roi-list">
            ${ROI_ITEMS.map(
              (roi) => `
                <article class="roi-item">
                  <div>
                    <strong>${escapeHtml(roi.name)}</strong>
                    <span>${escapeHtml(roi.id)} · ${escapeHtml(roi.type)} · ${escapeHtml(roi.region)}</span>
                    <span>${escapeHtml(roi.requirement)}</span>
                  </div>
                  <div style="text-align:right">
                    ${priorityBadge(roi.priority)}
                    <button class="link-btn" data-action="edit-roi" data-id="${escapeHtml(roi.id)}" style="display:block;margin-top:8px">编辑</button>
                  </div>
                </article>
              `,
            ).join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        ${mapCanvas({ title: "ROI 框选模式 · 仅定义业务范围" })}
        <section class="card">
          <div class="card-head"><div class="card-title">规则摘要</div><span class="card-extra">当前选中 ROI</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>风险等级</span><b>${priorityBadge("S0", true)}</b></div>
              <div class="detail-row"><span>巡检周期</span><b>每日 09:30</b></div>
              <div class="detail-row"><span>事件触发</span><b>火灾警情 / 投诉 / 重大活动</b></div>
              <div class="detail-row"><span>复检要求</span><b>现场证据优先；争议或证据不足时按需复检</b></div>
              <div class="detail-row"><span>拍摄要求</span><b>俯视 25m，每个 ROI ≥ 2 张</b></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function opsTasks() {
  return `
    ${pageHead(
      "巡检调度",
      "业务运营统一选择 ROI、风险等级和截止时间，下发到现场执行组；飞手在个人任务中选择接单。",
      `<button class="primary-btn" data-action="create-task">创建任务</button>`,
    )}
    <div class="page-note" style="margin-bottom:14px">
      <strong>下发规则：</strong>新任务先处于“待下发”且负责人为“待分配”；点击下发后进入现场执行组任务池，飞手接单后进入个人“待飞手规划”。
    </div>
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input aria-label="搜索任务" placeholder="搜索任务编号或名称" /></div>
        <select class="filter-select"><option>全部等级</option><option>S0</option><option>S1</option><option>S2</option><option>S3</option></select>
        <select class="filter-select"><option>全部状态</option><option>待飞手规划</option><option>待执行</option><option>完成</option></select>
      </div>
      <span class="card-extra">共 ${TASKS.length} 项任务</span>
    </div>
    <section class="card">
      <div class="card-head">
        <div class="card-title">任务列表</div>
        <span class="card-extra">S0 默认置顶</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>任务</th>
              <th>触发来源</th>
              <th>区域 / ROI</th>
              <th>状态</th>
              <th>时限</th>
              <th>负责人</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>${taskRows(TASKS)}</tbody>
        </table>
      </div>
    </section>
  `;
}

function opsEvents() {
  return `
    ${pageHead(
      "动态事件地图",
      "查看事件点位、风险等级、来源与处置状态；地图只用于事件分布和 ROI 关联。",
      `<div class="segmented"><button class="segment active">未闭环</button><button class="segment">今日</button><button class="segment">全部</button></div>`,
    )}
    <div class="event-layout">
      ${mapCanvas({ title: "事件地图 · 可疑与已确认事件" })}
      <div class="event-side-list">
        ${EVENTS.map(
          (event) => `
            <article class="event-side-item" data-action="open-event" data-id="${escapeHtml(event.id)}">
              <div class="event-side-top">
                ${priorityBadge(event.priority)}
                ${statusPill(event.status, event.status.includes("验收") ? "green" : event.status.includes("复检") ? "blue" : "orange")}
              </div>
              <h4>${escapeHtml(event.title)}</h4>
              <p>${escapeHtml(event.id)} · ${escapeHtml(event.source)} · ${escapeHtml(event.time)}</p>
            </article>
          `,
        ).join("")}
      </div>
    </div>
    <section class="card map-import-card" id="map-import-card">
      <div class="card-head">
        <div>
          <div class="card-title">地图与图层导入</div>
          <div class="card-extra">导入后先解析预览，核对文件范围、坐标系和要素数量，再发布到事件地图</div>
        </div>
        ${statusPill("支持预览后发布", "blue")}
      </div>
      <div class="card-body">
        <div class="map-import-requirements" aria-label="地图文件类型和上传要求">
          <div>
            <strong>矢量图层</strong>
            <span><code>.geojson / .json / .kml</code>；SHP 请压缩为 ZIP，且必须包含同名 <code>.shp</code>、<code>.shx</code>、<code>.dbf</code>、<code>.prj</code> 文件。</span>
          </div>
          <div>
            <strong>点位表格</strong>
            <span><code>.csv</code> 必须包含 <code>name</code>、<code>longitude</code>、<code>latitude</code> 列，可选 <code>category</code>、<code>priority</code>、<code>department</code>。</span>
          </div>
          <div>
            <strong>地理影像</strong>
            <span><code>.tif / .tiff</code> 必须带空间参考；<code>.png / .jpg</code> 必须与同名世界文件（如 <code>.jgw / .pgw</code>）一并打包为 ZIP。</span>
          </div>
          <div>
            <strong>统一要求</strong>
            <span>GeoJSON/JSON/KML/CSV 不超过 50 MB，ZIP/GeoTIFF 不超过 200 MB；必须明确选择 WGS84、GCJ-02 或 CGCS2000。不支持加密、损坏或缺少坐标信息的文件，导入后需人工核对范围再发布。</span>
          </div>
        </div>
        <div class="map-import-grid">
          <div class="map-upload-zone" id="map-upload-zone" data-action="select-map-file" tabindex="0" role="button">
            <input id="map-file-input" type="file" accept=".geojson,.json,.kml,.zip,.csv,.tif,.tiff" hidden />
            <span class="map-upload-icon">图</span>
            <strong>选择或拖入地图文件</strong>
            <p>支持 GeoJSON、KML、SHP/影像 ZIP、CSV 和带空间参考的 GeoTIFF</p>
            <button class="secondary-btn" type="button" data-action="select-map-file">选择文件</button>
          </div>
          <div class="map-import-settings">
            <div class="form-grid two">
              <label>地图名称
                <input id="map-layer-name" placeholder="例如：学苑园区正射影像" />
              </label>
              <label>图层用途
                <select id="map-layer-type">
                  <option value="正射影像底图">正射影像底图</option>
                  <option value="事件底图">事件底图</option>
                  <option value="设施资产图层">设施资产图层</option>
                  <option value="ROI 批量导入">ROI 批量导入</option>
                  <option value="建筑与道路图层">建筑与道路图层</option>
                  <option value="安全约束图层">安全约束图层</option>
                </select>
              </label>
              <label>坐标系
                <select id="map-coordinate-system">
                  <option value="WGS84">WGS84（无人机飞控）</option>
                  <option value="GCJ02">GCJ-02（高德显示）</option>
                  <option value="CGCS2000">CGCS2000</option>
                </select>
              </label>
              <label>导入方式
                <select id="map-import-mode">
                  <option value="新图层">新建图层</option>
                  <option value="追加图层">追加到现有图层</option>
                  <option value="替换图层">替换现有图层</option>
                </select>
              </label>
            </div>
            <div class="map-import-actions">
              <button class="secondary-btn" type="button" data-action="preview-map-file">解析并预览</button>
              <button class="primary-btn" type="button" data-action="confirm-map-import">确认导入</button>
            </div>
          </div>
          <aside class="map-import-preview" id="map-import-preview">
            <div class="empty-state">选择地图文件后，在此预览格式、坐标范围、要素数量或影像缩略图。</div>
          </aside>
        </div>
        <div class="map-layer-list-head">
          <div>
            <strong>当前地图图层</strong>
            <span>导入后进入待发布状态，确认坐标与覆盖范围后再发布到事件地图</span>
          </div>
          <button class="link-btn" type="button" data-action="preview-map-file">刷新预览</button>
        </div>
        <div class="map-layer-list" id="map-layer-list">${mapLayerRows()}</div>
      </div>
    </section>
  `;
}

function opsReview() {
  const selected = EVENTS[1];
  return `
    ${pageHead(
      "事件复核",
      "原图、外部告警、检测框与时间线并排展示；人工确认后再派单。",
      `<button class="secondary-btn" data-action="manual-review">转人工核查</button>
       <button class="danger-btn" data-action="reject-event" data-id="${escapeHtml(selected.id)}">驳回误报</button>
       <button class="primary-btn" data-action="confirm-event" data-id="${escapeHtml(selected.id)}">确认事件</button>`,
    )}
    <div class="review-layout">
      <section class="card">
        <div class="card-head">
          <div class="card-title">${escapeHtml(selected.title)}</div>
          ${priorityBadge(selected.priority, true)}
        </div>
        <div class="card-body">
          <div class="evidence-preview">
            <span class="evidence-badge">航拍原图 · 11:56:23</span>
            <div class="detect-box"><span>排水口堵塞 · 88%</span></div>
          </div>
        </div>
      </section>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div class="card-title">事件信息</div><span class="card-extra">${escapeHtml(selected.id)}</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>类别</span><b>${escapeHtml(selected.category)}</b></div>
              <div class="detail-row"><span>来源</span><b>${escapeHtml(selected.source)}</b></div>
              <div class="detail-row"><span>区域</span><b>${escapeHtml(selected.region)}</b></div>
              <div class="detail-row"><span>置信度</span><b>${escapeHtml(selected.confidence)}</b></div>
              <div class="detail-row"><span>坐标</span><b>${escapeHtml(selected.coordinates)}</b></div>
              <div class="detail-row"><span>期限</span><b>${slaText("剩 1 小时 28 分", "warning")}</b></div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div class="card-title">事件时间线</div></div>
          <div class="card-body">
            <div class="timeline">
              <div class="timeline-item"><b>11:56:23 降雨告警触发</b>外部信号：暴雨黄色预警</div>
              <div class="timeline-item"><b>11:58:10 系统生成事件</b>视觉识别置信度 88%</div>
              <div class="timeline-item"><b>12:01:42 等待人工复核</b>剩余时限 1 小时 28 分</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function opsWorkorders() {
  const columns = [
    { key: "todo", label: "待接单", status: "blue" },
    { key: "doing", label: "整改中", status: "orange" },
    { key: "review", label: "待验收", status: "purple" },
    { key: "closed", label: "已关闭", status: "green" },
  ];

  return `
    ${pageHead(
      "工单管理",
      "事件确认后形成具体问题工单，按责任部门、区域、类别与时限派发；S0/S1 始终显示时限和超期风险。",
      `<button class="primary-btn" data-action="dispatch-workorder">新建派单</button>`,
    )}
    <div class="page-note" style="margin-bottom:14px">
      <strong>与巡检任务的区别：</strong>巡检任务解决“去哪里采集证据”；工单解决“已发现问题交给哪个责任部门整改和验收”。
    </div>
    <div class="toolbar">
      <div class="toolbar-group">
        <select class="filter-select"><option>全部部门</option><option>城管</option><option>市政</option><option>排水</option><option>交通</option></select>
        <select class="filter-select"><option>全部等级</option><option>S0</option><option>S1</option><option>S2</option><option>S3</option></select>
      </div>
      <span class="card-extra">S0 工单优先显示红色倒计时</span>
    </div>
    <div class="kanban">
      ${columns
        .map((column) => {
          const items = WORK_ORDERS.filter((order) => order.column === column.key);
          return `
            <section class="kanban-column">
              <div class="kanban-head">
                <span>${column.label}</span>
                <span class="kanban-count">${items.length}</span>
              </div>
              ${items
                .map(
                  (order) => `
                    <article class="kanban-card" data-action="view-workorder" data-id="${escapeHtml(order.id)}" tabindex="0" role="button" aria-label="查看工单 ${escapeHtml(order.id)}">
                      <div class="event-side-top">
                        ${priorityBadge(order.priority)}
                        ${slaText(order.deadline, order.deadlineTone)}
                      </div>
                      <h4>${escapeHtml(order.title)}</h4>
                      <p>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</p>
                      <div class="card-handoff"><b>${escapeHtml(order.status)}</b><span>当前负责：${escapeHtml(workOrderHandoff(order).owner)}</span><span>下一步：${escapeHtml(workOrderHandoff(order).action)}</span></div>
                    </article>
                  `,
                )
                .join("") || '<div class="empty-state">暂无工单</div>'}
            </section>
          `;
        })
        .join("")}
    </div>
  `;
}

function opsVerification() {
  return `
    ${pageHead(
      "整改证据与验收",
      "责任部门使用 App 提交带定位和时间的现场证据，业务运营初验；只有 S0、重大事项、证据不足或争议事件才转管理确认、现场复核或无人机复检。",
      `<span class="status-pill status-orange">待业务运营验收</span>`,
    )}
    <div class="compare-grid">
      <section class="compare-card">
        <div class="compare-head"><span>第一轮发现 · 航拍问题证据</span><span class="status-pill status-orange">已确认事件</span></div>
        <div class="compare-image"><div class="detect-box" style="left:34%;top:52%;width:26%;height:20%"><span>井盖移位</span></div></div>
      </section>
      <section class="compare-card">
        <div class="compare-head"><span>整改后 · 责任部门现场证据</span><span class="status-pill status-blue">App 现场拍摄</span></div>
        <div class="compare-image"></div>
      </section>
    </div>
    <section class="card verification-method-card">
      <div class="card-head">
        <div class="card-title">风险分级验收规则</div>
        <span class="card-extra">无人机复检为按需选项，不再默认自动触发</span>
      </div>
      <div class="card-body">
        <div class="verification-rule-grid">
          <div class="verification-rule s2">
            <strong>S2 / S3</strong>
            <span>现场照片或视频清晰完整，业务运营可直接验收关闭</span>
          </div>
          <div class="verification-rule s1">
            <strong>S1</strong>
            <span>业务运营初验，管理领导可抽查或要求现场复核</span>
          </div>
          <div class="verification-rule s0">
            <strong>S0</strong>
            <span>业务运营初验后提交管理领导确认，必要时现场或无人机复核</span>
          </div>
          <div class="verification-rule special">
            <strong>争议 / 复发 / 大面积问题</strong>
            <span>必须独立复核，可转现场监督或无人机复检</span>
          </div>
        </div>
      </div>
    </section>
    <div class="dashboard-grid equal" style="margin-top:16px">
      <section class="card">
        <div class="card-head"><div class="card-title">整改证据校验</div><span class="card-extra">系统自动检查</span></div>
        <div class="card-body">
          <div class="evidence-check-list">
            <div class="check-item"><i class="check-icon">✓</i>App 内现场拍摄，不允许从相册选择</div>
            <div class="check-item"><i class="check-icon">✓</i>照片时间：15:08，与整改提交时间一致</div>
            <div class="check-item"><i class="check-icon">✓</i>定位位于事件点位 20m 范围内</div>
            <div class="check-item"><i class="check-icon">✓</i>已上传 2 张照片和 1 段 6 秒连续视频</div>
            <div class="check-item"><i class="check-icon">✓</i>包含全景与问题点近景，哈希已归档</div>
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div class="card-title">证据链与责任</div><span class="card-extra">业务运营初验</span></div>
        <div class="card-body">
          <div class="detail-list">
            <div class="detail-row"><span>原事件等级</span><b>${priorityBadge("S0")}</b></div>
            <div class="detail-row"><span>整改部门</span><b>市政设施部门 · 孙师傅</b></div>
            <div class="detail-row"><span>提交时间</span><b>15:08</b></div>
            <div class="detail-row"><span>整改说明</span><b>井盖已复位并完成周边沉降检查</b></div>
            <div class="detail-row"><span>当前验收建议</span><b><span class="status-pill status-orange">S0 · 提交管理确认</span></b></div>
            <div class="detail-row"><span>无人机复检</span><b>非默认；仅在证据不足、争议或管理要求时触发</b></div>
          </div>
        </div>
      </section>
    </div>
    <section class="card verification-decision-card">
      <div class="card-body verification-decision-bar">
        <div>
          <strong>本次验收决策</strong>
          <span>S0 事件不能由业务运营单独关闭，验收通过后将提交管理领导确认。</span>
        </div>
        <div class="verification-actions">
          <button class="danger-btn" data-action="return-evidence">退回补拍</button>
          <button class="secondary-btn" data-action="manual-onsite-review">转现场复核</button>
          <button class="ghost-btn" data-action="request-uav-recheck">转无人机复检</button>
          <button class="primary-btn" data-action="submit-management-verification">证据合格并提交管理确认</button>
        </div>
      </div>
    </section>
  `;
}

const pages = {
  "ops-dashboard": opsDashboard,
  "ops-roi": opsRoi,
  "ops-tasks": opsTasks,
  "ops-events": opsEvents,
  "ops-review": opsReview,
  "ops-workorders": opsWorkorders,
  "ops-verification": opsVerification,
};

export function renderOperationsPage(pageId) {
  return (pages[pageId] || opsDashboard)();
}
