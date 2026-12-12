import { handoffMarkup, workOrderHandoff } from "./workspace.js";
import {
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  RECTIFICATION_RECORDS,
  ROI_ITEMS,
  ROUTE_DEFAULT_POINTS,
  WORK_ORDERS,
} from "./data.js";
import {
  escapeHtml,
  mapCanvas,
  pageHead,
  priorityBadge,
  slaText,
  statusPill,
  taskCard,
} from "./ui.js";

let routePoints = ROUTE_DEFAULT_POINTS.map((point, index) => ({
  ...point,
  index: index + 1,
}));

function fieldTasks(fieldPosition = "pilot") {
  const isRectifier = fieldPosition === "rectifier";
  return `
    ${pageHead(
      isRectifier ? "我的整改" : "我的巡检",
      isRectifier
        ? "只显示当前所属责任部门的整改工单；完成现场整改后通过 App 相机提交证据。"
        : "业务运营统一下发到现场执行组；飞手先接单，再归入个人任务并进入航线设计。",
      `<span class="status-pill status-blue">${isRectifier ? "部门整改人员" : "飞手"}</span>`,
    )}
    ${
      isRectifier
        ? ""
        : `<div class="tabs" role="tablist" aria-label="任务类型">
            <button class="tab-btn active" data-field-tab="all">全部任务 ${FLIGHT_TASKS.length}</button>
            <button class="tab-btn" data-field-tab="飞行任务">飞行任务</button>
            <button class="tab-btn" data-field-tab="无人机复检">按需复检</button>
          </div>`
    }
    <div class="task-grid" id="field-task-grid">
      ${FLIGHT_TASKS.map((task) => `<div data-kind="${escapeHtml(task.kind)}">${taskCard(task)}</div>`).join("")}
    </div>
    <section class="card" style="margin-top:16px">
      <div class="card-body">
        <div class="page-note">
          <strong>${isRectifier ? "整改规则" : "接单规则"}：</strong>${
            isRectifier
              ? "整改证据只能由本部门整改人员上传，业务运营负责验收，S0 最终由管理领导确认。"
              : "任务池中的任务由飞手接单，接单后才由个人负责航线设计、执行和按需复检。"
          }
        </div>
      </div>
    </section>
  `;
}

function routeMapMarkup(task, taskRois) {
  const overlayRois = taskRois.slice(0, 2);
  return `
    <div class="route-map-wrap" id="route-map">
      <div class="map-toolbar">
        <span class="map-title-chip">${escapeHtml(task.region)} · ${escapeHtml(task.title)}</span>
        <div class="map-layer-tools">
          <button class="map-layer-chip active" type="button" data-action="route-layer">标准</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">卫星</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">ROI</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">安全走廊</button>
        </div>
      </div>
      <div class="demo-map interactive-map">
        <div class="map-building building-1"></div>
        <div class="map-building building-2"></div>
        <div class="map-building building-3"></div>
        <div class="map-building building-4"></div>
        <div class="map-building building-5"></div>
        <div class="map-building building-6"></div>
        <div class="map-road horizontal-1"></div>
        <div class="map-road horizontal-2"></div>
        <div class="map-road vertical-1"></div>
        <div class="map-road vertical-2"></div>
        <div class="map-park"></div>
        <div class="water"></div>
        ${overlayRois[0] ? `<div class="roi-area roi-a"><span class="roi-tag">${escapeHtml(overlayRois[0].name)}</span></div>` : ""}
        ${overlayRois[1] ? `<div class="roi-area roi-b"><span class="roi-tag">${escapeHtml(overlayRois[1].name)}</span></div>` : ""}
        <div class="no-fly-zone"><span>临时禁飞区</span></div>
        <svg class="route-line" id="route-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
      </div>
      <div class="route-instruction">飞手手工规划 · 点击地图添加航点 · 系统只校验约束</div>
    </div>
  `;
}

function fieldRoute(task, taskRois) {
  routePoints = ROUTE_DEFAULT_POINTS.map((point, index) => ({
    ...point,
    index: index + 1,
  }));
  return `
    ${pageHead(
      "航线设计工作台",
      "飞手接收 ROI 后自主设计观察点、航点、拍照动作和架次；系统不自动生成最终航线。",
      slaText(task.deadline, task.deadlineTone, task.deadlineAt),
    )}
    <section class="route-workbench">
      <aside class="route-panel left">
        <div class="route-section">
          <div class="route-section-title">任务包 <span>${escapeHtml(task.id)}</span></div>
          <div class="mission-summary">
            <h3>${escapeHtml(task.title)}</h3>
            <p>${escapeHtml(task.requirement || "飞手接收业务目标与 ROI，航线、观察点、高度和拍照动作全部由飞手确认。")}</p>
            <div class="mission-tags">
              ${priorityBadge(task.priority)}
              <span class="mission-tag">${escapeHtml(task.deadline)}</span>
              <span class="mission-tag">${taskRois.length} 个 ROI</span>
            </div>
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">ROI 列表 <span>只读</span></div>
          <div class="roi-route-list">
            ${taskRois.length ? taskRois.map(
              (roi) => `
                <div class="roi-route-item">
                  <div><b>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</b><br><span>${escapeHtml(roi.region)} · ${escapeHtml(roi.requirement)}</span></div>
                  <span>ROI</span>
                </div>
              `,
            ).join("") : '<p class="citizen-muted">该任务尚未绑定 ROI，请联系业务运营补充。</p>'}
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">拍摄要求 <span>固定参数</span></div>
          <div class="check-list">
            <div class="check-item"><i class="check-icon">✓</i>俯视 25m，目标清晰度不低于 1080P</div>
            <div class="check-item"><i class="check-icon">✓</i>每个 ROI 至少 2 张有效照片</div>
            <div class="check-item"><i class="check-icon">✓</i>复检任务需继承原视角参数</div>
          </div>
        </div>
      </aside>

      ${routeMapMarkup(task, taskRois)}

      <aside class="route-panel right">
        <div class="route-section">
          <div class="route-section-title">飞行参数 <span>飞手设置</span></div>
          <div class="range-row">
            <div class="range-head"><span>飞行高度</span><b id="altitude-value">25 m</b></div>
            <input id="altitude-range" type="range" min="10" max="60" value="25" step="1" />
          </div>
          <div class="range-row">
            <div class="range-head"><span>巡航速度</span><b id="speed-value">4.5 m/s</b></div>
            <input id="speed-range" type="range" min="2" max="10" value="4.5" step="0.5" />
          </div>
          <div class="range-row">
            <div class="range-head"><span>悬停拍照</span><b id="hover-value">3 s</b></div>
            <input id="hover-range" type="range" min="1" max="8" value="3" step="1" />
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">架次估算 <span>实时</span></div>
          <div class="metric-box">
            <div><span>预计耗电</span><br><strong id="battery-value">64%</strong></div>
            <span>返航余量 30%<br><b id="route-length">约 320 m</b></span>
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">系统校验 <span id="check-count">3 项通过</span></div>
          <div class="check-list">
            <div class="check-item"><i class="check-icon">✓</i>未穿越禁飞区与地理围栏</div>
            <div class="check-item"><i class="check-icon">✓</i>电量与返航余量满足要求</div>
            <div class="check-item warn"><i class="check-icon">!</i>2 号观察点距树木较近，建议外移 3m</div>
          </div>
        </div>
      </aside>

      <footer class="route-footer">
        <div class="route-version">
          <span class="version-pill">V3 草稿</span>
          <span>航点：<b id="waypoint-count">${routePoints.length}</b></span>
          <span>飞手：王飞手 · 修改于 10:36</span>
        </div>
        <div class="route-footer-actions">
          <button class="ghost-btn" data-action="clear-route">清空航点</button>
          <button class="secondary-btn" data-action="validate-route">基础校验</button>
          <button class="primary-btn" data-action="save-route">保存并校验</button>
          <button class="ghost-btn" type="button" disabled title="地图禁飞区、建筑缓冲和飞机性能参数接入后才能提交执行">提交执行（待接入）</button>
        </div>
      </footer>
    </section>
  `;
}

function resolveTaskRois(task) {
  if (!task) return [];
  const explicit = Array.isArray(task.roiIds)
    ? ROI_ITEMS.filter((roi) => task.roiIds.includes(roi.id))
    : [];
  if (explicit.length) return explicit;
  const regionTokens = String(task.region || "")
    .split(/[\/、,，\s]+/)
    .filter(Boolean);
  return ROI_ITEMS.filter((roi) =>
    regionTokens.some((token) => roi.region.includes(token) || token.includes(roi.region)),
  );
}

function fieldFlight() {
  return `
    ${pageHead(
      "飞行执行",
      "显示飞前检查、实时遥测、当前航点和异常中止入口。",
      `<span class="status-pill status-orange">待起飞</span>
       <button class="primary-btn" data-action="start-flight">开始执行</button>`,
    )}
    <div class="dashboard-grid">
      ${mapCanvas({ title: "实时遥测 · 计划航线 / 实际轨迹", showNoFly: true, eventPins: false })}
      <div class="stack">
        <section class="card">
          <div class="card-head"><div class="card-title">飞前检查</div><span class="card-extra">4 / 5 完成</span></div>
          <div class="card-body">
            <div class="check-list">
              <div class="check-item"><i class="check-icon">✓</i>桨叶、机架与载荷固定检查完成</div>
              <div class="check-item"><i class="check-icon">✓</i>电池健康度 96%，返航余量 30%</div>
              <div class="check-item"><i class="check-icon">✓</i>遥控链路与 4G 链路正常</div>
              <div class="check-item"><i class="check-icon">✓</i>空域与天气条件复核完成</div>
              <div class="check-item warn"><i class="check-icon">!</i>等待飞控任务 ACK 确认</div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div class="card-title">实时状态</div><span class="card-extra">10:48:22</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>当前航点</span><b>3 / 8</b></div>
              <div class="detail-row"><span>飞行高度</span><b>25.2 m</b></div>
              <div class="detail-row"><span>速度</span><b>4.3 m/s</b></div>
              <div class="detail-row"><span>剩余电量</span><b>82%</b></div>
              <div class="detail-row"><span>链路状态</span><b><span class="status-pill status-green">正常</span></b></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function fieldRecords() {
  return `
    ${pageHead(
      "采集记录",
      "保留计划航线、实际轨迹、航线版本、拍摄点与数据完整性。",
      `<button class="secondary-btn" data-action="export-flight-record">导出记录</button>`,
    )}
    <section class="card">
      <div class="card-head">
        <div class="card-title">架次记录</div>
        <span class="card-extra">计划与实际差异实时归档</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>架次</th><th>任务</th><th>执行时间</th><th>航线版本</th><th>飞手</th><th>状态</th><th>照片</th><th>时长</th></tr></thead>
          <tbody>
            ${FLIGHT_RECORDS.map(
              (record) => `
                <tr>
                  <td>${escapeHtml(record.id)}</td>
                  <td class="title-cell">${escapeHtml(record.task)}</td>
                  <td>${escapeHtml(record.date)}</td>
                  <td>${escapeHtml(record.routeVersion)}</td>
                  <td>${escapeHtml(record.pilot)}</td>
                  <td>${statusPill(record.result, record.result === "已完成" ? "green" : "orange")}</td>
                  <td>${escapeHtml(record.photos)}</td>
                  <td>${escapeHtml(record.duration)}</td>
                </tr>
              `,
            ).join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function fieldRectificationRecords() {
  return `
    ${pageHead(
      "部门处置记录",
      "查看本部门工单的提交、验收和关闭结果。",
      "",
    )}
    <section class="card">
      <div class="card-head">
        <div class="card-title">整改处置记录</div>
        <span class="card-extra">仅显示当前部门</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>工单</th><th>整改事项</th><th>风险等级</th><th>当前状态</th><th>证据提交</th><th>验收结果</th></tr></thead>
          <tbody>
            ${RECTIFICATION_RECORDS.map(
              (record) => `
                <tr>
                  <td>${escapeHtml(record.id)}</td>
                  <td class="title-cell">${escapeHtml(record.title)}</td>
                  <td>${priorityBadge(record.priority)}</td>
                  <td>${statusPill(record.status, record.column === "closed" ? "green" : "blue")}</td>
                  <td>${escapeHtml(record.submittedAt || "尚未提交")}</td>
                  <td>${escapeHtml(record.reviewDecision || "待验收")}</td>
                </tr>
              `,
            ).join("") || '<tr><td colspan="6"><div class="empty-state">暂无处置记录</div></td></tr>'}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function fieldRectify(workOrderId) {
  const workOrder =
    WORK_ORDERS.find((item) => item.id === workOrderId) ||
    WORK_ORDERS.find((item) => item.column !== "closed") ||
    WORK_ORDERS[0];
  const canSubmit = workOrder && ["todo", "doing"].includes(workOrder.column);
  return `
    ${pageHead(
      "整改反馈",
      "整改完成后使用 App 现场拍摄带定位和时间的照片或视频，提交业务运营验收。",
      workOrder ? statusPill(workOrder.status, "blue") : "",
    )}
    ${workOrder ? handoffMarkup(workOrderHandoff(workOrder)) : '<div class="empty-state">当前没有整改工单。</div>'}
    <div class="review-layout">
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">${escapeHtml(workOrder?.title || "整改任务")}</div>
            <div class="card-extra">${escapeHtml(workOrder?.id || "—")} · ${escapeHtml(workOrder?.eventId || "未关联事件")}</div>
          </div>
          ${priorityBadge(workOrder?.priority || "S2", true)}
        </div>
        <div class="card-body">
          <div class="evidence-preview">
            <span class="evidence-badge">问题证据 · 学苑路 3 号点位</span>
            <div class="detect-box"><span>临时设施占用</span></div>
          </div>
          <div class="upload-zone" ${canSubmit ? 'data-action="capture-rectification-evidence"' : 'aria-disabled="true"'} style="margin-top:13px">
            <div>
              <strong>${canSubmit ? "拍摄整改后现场证据" : "查看已提交材料与处理进度"}</strong>
              必须使用 App 相机现场拍摄，不允许从相册选择；建议 1 张全景、1 张近景和 5–10 秒连续视频。
            </div>
          </div>
        </div>
      </section>
      <div class="stack">
        <section class="card">
          <div class="card-head"><div class="card-title">工单要求</div><span class="card-extra">${escapeHtml(workOrder?.deadline || "待处理")}</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>责任部门</span><b>${escapeHtml(workOrder?.department || "待分配")}</b></div>
              <div class="detail-row"><span>责任人</span><b>${escapeHtml(workOrder?.owner || "待接单")}</b></div>
              <div class="detail-row"><span>问题位置</span><b>${escapeHtml(workOrder?.title || "待确认")}</b></div>
              <div class="detail-row"><span>整改说明</span><b>${escapeHtml(workOrder?.note || "按工单要求完成现场整改并提交证据")}</b></div>
              <div class="detail-row"><span>验收方式</span><b>业务运营现场照片初验</b></div>
              <div class="detail-row"><span>高风险处理</span><b>S0 由管理领导最终确认</b></div>
              <div class="detail-row"><span>补充核验</span><b>证据不足、争议或复发时才转现场/无人机复检</b></div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-body">
            <button class="primary-btn" style="width:100%" data-action="open-rectification" ${canSubmit ? "" : "disabled"}>${canSubmit ? "填写说明并提交验收" : workOrder?.column === "closed" ? "已完成验收" : workOrder ? "已提交，等待处理" : "暂无可提交工单"}</button>
          </div>
        </section>
      </div>
    </div>
  `;
}

const pages = {
  "field-route": fieldRoute,
  "field-flight": fieldFlight,
  "field-records": fieldRecords,
  "field-rectify": fieldRectify,
  "field-rectification-records": fieldRectificationRecords,
};

export function renderFieldPage(pageId, {
  rectificationWorkOrderId,
  fieldPosition = "pilot",
  routeTaskId = "",
} = {}) {
  if (pageId === "field-tasks") {
    return fieldTasks(fieldPosition);
  }
  if (pageId === "field-rectify") {
    return fieldRectify(rectificationWorkOrderId);
  }
  if (pageId === "field-route") {
    const task =
      FLIGHT_TASKS.find((item) => item.id === routeTaskId) ||
      FLIGHT_TASKS[0];
    if (!task) return fieldTasks(fieldPosition);
    return fieldRoute(task, resolveTaskRois(task));
  }
  return (pages[pageId] || (() => fieldTasks(fieldPosition)))();
}

function renderRouteOverlay() {
  const svg = document.querySelector("#route-line");
  if (!svg) return;

  const points = routePoints.map((point) => `${point.x},${point.y}`).join(" ");
  svg.innerHTML = `
    <polyline points="${points}" fill="none" stroke="rgba(18,94,195,.17)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    <polyline points="${points}" fill="none" stroke="#1769e0" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    ${routePoints
      .map(
        (point, index) => `
          <circle cx="${point.x}" cy="${point.y}" r="1.15" fill="white" stroke="#1769e0" stroke-width=".65" vector-effect="non-scaling-stroke" />
          <text x="${point.x}" y="${point.y - 2.2}" text-anchor="middle" font-size="1.55" font-weight="700" fill="#115bc8">${index + 1}</text>
        `,
      )
      .join("")}
  `;
  renderRouteMetrics();
}

function renderRouteMetrics() {
  const count = document.querySelector("#waypoint-count");
  const length = document.querySelector("#route-length");
  const battery = document.querySelector("#battery-value");
  if (count) count.textContent = String(routePoints.length);
  if (length) length.textContent = `约 ${Math.max(0, routePoints.length - 1) * 46} m`;
  if (battery) battery.textContent = `${Math.min(92, 38 + Math.max(0, routePoints.length - 1) * 4)}%`;
}

export function mountFieldPage(pageId, { toast }) {
  if (pageId === "field-tasks") {
    document.querySelectorAll("[data-field-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const kind = button.dataset.fieldTab;
        document.querySelectorAll("[data-field-tab]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        document.querySelectorAll("#field-task-grid [data-kind]").forEach((item) => {
          item.classList.toggle("hidden", kind !== "all" && item.dataset.kind !== kind);
        });
      });
    });
  }

  if (pageId === "field-route") {
    const map = document.querySelector("#route-map");
    renderRouteOverlay();

    map?.addEventListener("click", (event) => {
      if (event.target.closest(".map-toolbar") || event.target.closest(".route-instruction")) {
        return;
      }
      const rect = map.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      if (x < 2 || x > 98 || y < 5 || y > 96) return;
      routePoints.push({
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        label: `观察点 ${routePoints.length + 1}`,
        index: routePoints.length + 1,
      });
      renderRouteOverlay();
      toast(`已添加第 ${routePoints.length} 个航点`, "info");
    });

    const bindRange = (id, outputId, suffix) => {
      const input = document.querySelector(`#${id}`);
      const output = document.querySelector(`#${outputId}`);
      input?.addEventListener("input", () => {
        if (output) output.textContent = `${input.value}${suffix}`;
      });
    };

    bindRange("altitude-range", "altitude-value", " m");
    bindRange("speed-range", "speed-value", " m/s");
    bindRange("hover-range", "hover-value", " s");
  }
}

export function clearRoutePoints() {
  routePoints = [];
  renderRouteOverlay();
}

export function getRouteDraft() {
  return {
    waypoints: routePoints.map((point, index) => ({
      sequence: index + 1,
      mapX: point.x,
      mapY: point.y,
      label: point.label,
      action:
        index === 0
          ? "TAKE_OFF"
          : index === routePoints.length - 1
            ? "RETURN_HOME"
            : "TAKE_PHOTO",
    })),
    parameters: {
      altitude: Number(document.querySelector("#altitude-range")?.value || 25),
      speed: Number(document.querySelector("#speed-range")?.value || 4.5),
      hover: Number(document.querySelector("#hover-range")?.value || 3),
    },
  };
}

export function resetRoutePoints() {
  routePoints = ROUTE_DEFAULT_POINTS.map((point, index) => ({
    ...point,
    index: index + 1,
  }));
  renderRouteOverlay();
}
