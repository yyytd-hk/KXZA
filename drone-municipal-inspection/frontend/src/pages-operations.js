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
      "今日运营工作台",
      "业务侧负责 ROI、任务目标、复核、派单与验收；不进入飞行控制和航线设计。",
      `<button class="secondary-btn" data-route="ops-roi">新建 ROI 任务</button>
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
      "ROI 与巡检规则",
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
              <div class="detail-row"><span>复检要求</span><b>整改提交后优先同点位复检</b></div>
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
      "巡检任务中心",
      "将周期、告警、投诉、人工和复检任务打包为 ROI 任务并下发。",
      `<button class="primary-btn" data-action="create-task">创建任务</button>`,
    )}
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
          <div class="card-extra">在当前动态事件地图下方导入底图、设施图层或 ROI 数据</div>
        </div>
        ${statusPill("支持预览后发布", "blue")}
      </div>
      <div class="card-body">
        <div class="map-import-grid">
          <div class="map-upload-zone" id="map-upload-zone" data-action="select-map-file" tabindex="0" role="button">
            <input id="map-file-input" type="file" accept=".geojson,.json,.kml,.zip,.csv,.tif,.tiff,.png,.jpg,.jpeg" hidden />
            <span class="map-upload-icon">图</span>
            <strong>选择或拖入地图文件</strong>
            <p>支持 GeoJSON、KML、SHP ZIP、CSV、GeoTIFF 及带坐标标定的 PNG/JPG</p>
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
      "工单中心",
      "按部门、区域、类别与时限派发；S0/S1 工单始终显示时限和超期风险。",
      `<button class="primary-btn" data-action="dispatch-workorder">新建派单</button>`,
    )}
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
                    <article class="kanban-card">
                      <div class="event-side-top">
                        ${priorityBadge(order.priority)}
                        ${slaText(order.deadline, order.deadlineTone)}
                      </div>
                      <h4>${escapeHtml(order.title)}</h4>
                      <p>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</p>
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
      "整改复检与验收",
      "复检 ROI 继承原事件与原视角；航线仍由飞手确认或重新设计。",
      `<button class="secondary-btn" data-action="request-verification">发起复检任务</button>
       <button class="primary-btn" data-action="pass-verification">通过并关闭</button>`,
    )}
    <div class="compare-grid">
      <section class="compare-card">
        <div class="compare-head"><span>整改前 · 原始视角</span><span class="status-pill status-orange">待复核</span></div>
        <div class="compare-image"><div class="detect-box" style="left:34%;top:52%;width:26%;height:20%"><span>井盖移位</span></div></div>
      </section>
      <section class="compare-card">
        <div class="compare-head"><span>整改后 · 复检视角</span><span class="status-pill status-green">已拍摄</span></div>
        <div class="compare-image"></div>
      </section>
    </div>
    <div class="dashboard-grid equal" style="margin-top:16px">
      <section class="card">
        <div class="card-head"><div class="card-title">复检参数对比</div><span class="card-extra">V2 复检航线</span></div>
        <div class="card-body">
          <div class="detail-list">
            <div class="detail-row"><span>原拍摄高度</span><b>18 m</b></div>
            <div class="detail-row"><span>复检高度</span><b>18 m</b></div>
            <div class="detail-row"><span>原俯仰角</span><b>-75°</b></div>
            <div class="detail-row"><span>复检俯仰角</span><b>-74.8°</b></div>
            <div class="detail-row"><span>同视角判定</span><b><span class="status-pill status-green">通过</span></b></div>
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div class="card-title">整改证据</div><span class="card-extra">责任部门提交</span></div>
        <div class="card-body">
          <div class="timeline">
            <div class="timeline-item"><b>15:08 责任部门提交整改</b>井盖已复位，上传 2 张现场照片</div>
            <div class="timeline-item"><b>15:21 系统生成复检任务</b>继承原 ROI 和拍摄视角</div>
            <div class="timeline-item"><b>16:02 飞手完成复检</b>上传 3 张复检照片</div>
          </div>
        </div>
      </section>
    </div>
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
