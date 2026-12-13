import { PRIORITY_META } from "./data.js";

export function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function priorityBadge(code, withLabel = false) {
  const meta = PRIORITY_META[code] ?? PRIORITY_META.S3;
  return `<span class="priority priority-${meta.code.toLowerCase()}">${meta.code}${
    withLabel ? ` ${meta.label}` : ""
  }</span>`;
}

export function statusPill(label, tone = "blue") {
  return `<span class="status-pill status-${tone}">${escapeHtml(label)}</span>`;
}

function deadlineDuration(milliseconds) {
  const totalMinutes = Math.max(0, Math.floor(Math.abs(milliseconds) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days}天 ${hours}小时`;
  if (hours) return `${hours}小时 ${minutes}分`;
  return `${minutes}分钟`;
}

export function deadlineState(deadlineAt, fallbackText, fallbackTone = "safe", now = Date.now()) {
  const timestamp = Date.parse(deadlineAt || "");
  if (!Number.isFinite(timestamp)) {
    return { text: fallbackText || "待排期", tone: fallbackTone || "safe" };
  }
  const difference = timestamp - now;
  if (difference < 0) {
    return { text: `已超期 ${deadlineDuration(difference)}`, tone: "danger" };
  }
  const duration = deadlineDuration(difference);
  const tone = difference < 60 * 60 * 1000 ? "danger" : difference < 4 * 60 * 60 * 1000 ? "warning" : "safe";
  return { text: `剩 ${duration}`, tone };
}

export function slaText(text, tone = "safe", deadlineAt = "") {
  const state = deadlineState(deadlineAt, text, tone);
  return `<span class="sla sla-${state.tone}" data-deadline-at="${escapeHtml(deadlineAt || "")}" data-deadline-fallback="${escapeHtml(text || "待排期")}" data-deadline-fallback-tone="${escapeHtml(tone || "safe")}">${escapeHtml(state.text)}</span>`;
}

export function refreshDeadlineLabels(root = document) {
  root.querySelectorAll("[data-deadline-at]").forEach((item) => {
    const state = deadlineState(
      item.dataset.deadlineAt,
      item.dataset.deadlineFallback,
      item.dataset.deadlineFallbackTone,
    );
    item.textContent = state.text;
    item.className = `sla sla-${state.tone}`;
  });
}

export function statCards(stats, action = "") {
  return `
    <section class="stat-grid" aria-label="关键指标">
      ${stats
        .map(
          (item, index) => `
            <article class="stat-card ${item.tone || "blue"} ${action ? "stat-card-action" : ""}" ${action ? `data-action="${action}" data-stat-index="${index}" tabindex="0" role="button"` : ""}>
              <div class="stat-label">
                <span>${escapeHtml(item.label)}</span>
                <span class="stat-icon">${escapeHtml(item.icon || "数")}</span>
              </div>
              <div class="stat-value">${escapeHtml(item.value)}<small>${escapeHtml(item.unit || "")}</small></div>
              <div class="stat-note">${item.note || ""}</div>
            </article>
          `,
        )
        .join("")}
    </section>
  `;
}

export function priorityStrip(items) {
  return `
    <section class="priority-strip" aria-label="巡检优先级概览">
      ${items
        .map(
          (item) => `
            <article class="priority-cell ${item.code.toLowerCase()}">
              <div class="priority-cell-top">
                ${priorityBadge(item.code)}
                <strong class="count">${item.count}</strong>
              </div>
              <p>${escapeHtml(item.note)}</p>
            </article>
          `,
        )
        .join("")}
    </section>
  `;
}

export function pageHead(title, description, actions = "") {
  return `
    <header class="page-head">
      <div>
        <h1>${escapeHtml(title)}</h1>
        ${description ? `<p>${escapeHtml(description)}</p>` : ""}
      </div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ""}
    </header>
  `;
}

export function riskRows(risks) {
  return risks
    .map(
      (risk) => `
        <tr>
          <td>${priorityBadge(risk.priority)}</td>
          <td>
            <span class="title-cell">${escapeHtml(risk.title)}</span>
            <span class="table-sub">${escapeHtml(risk.id)} · ${escapeHtml(risk.category)}</span>
          </td>
          <td>${escapeHtml(risk.region)}</td>
          <td>${escapeHtml(risk.department)}</td>
          <td>${statusPill(risk.status, "blue")}</td>
          <td>${slaText(risk.deadline, risk.deadlineTone)}</td>
          <td><button class="link-btn" data-action="view-risk" data-id="${escapeHtml(risk.id)}">查看详情</button></td>
        </tr>
      `,
    )
    .join("");
}

export function taskRows(tasks) {
  return tasks
    .map((task) => {
      const canDispatch =
        task.owner === "待分配" && ["待下发", "待飞手规划"].includes(task.status);
      const dispatchLabel = canDispatch
        ? "下发"
        : task.status === "待接单"
          ? "待接单"
          : task.owner === "现场执行组"
            ? "已下发"
            : "已分配";
      return `
        <tr>
          <td>${priorityBadge(task.priority)}</td>
          <td>
            <span class="title-cell">${escapeHtml(task.title)}</span>
            <span class="table-sub">${escapeHtml(task.id)} · ${escapeHtml(task.requirement)}</span>
          </td>
          <td>${escapeHtml(task.type)}<span class="table-sub">${escapeHtml(task.source)}</span></td>
          <td>${escapeHtml(task.region)}<span class="table-sub">${task.rois} 个 ROI</span></td>
          <td>${statusPill(task.status, task.statusTone)}</td>
          <td>${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}</td>
          <td>${escapeHtml(task.owner)}</td>
          <td>
            <div class="table-actions">
              <button class="link-btn" data-action="view-task" data-id="${escapeHtml(task.id)}">详情</button>
              <button class="link-btn" data-action="send-task" data-id="${escapeHtml(task.id)}" ${canDispatch ? "" : "disabled"}>${dispatchLabel}</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

export function taskCard(task, index = 0) {
  const actionAttributes =
    task.action === "接单"
      ? `data-action="claim-task" data-id="${escapeHtml(task.id)}"`
      : `data-route="${escapeHtml(task.page)}" data-task-id="${escapeHtml(task.id)}"`;
  return `
    <article class="task-card ${task.priority.toLowerCase()}" data-task-id="${escapeHtml(task.id)}">
      <div class="task-card-top">
        <span class="status-pill status-${escapeHtml(task.kindTone)}">${escapeHtml(task.kind)}</span>
        ${priorityBadge(task.priority)}
      </div>
      <h3>${escapeHtml(task.title)}</h3>
      <p>${escapeHtml(task.detail)}</p>
      <div class="task-meta-grid">
        <div class="task-meta"><span>${task.page === "field-rectify" ? "工单编号" : "巡检编号"}</span>${escapeHtml(task.id)}</div>
        <div class="task-meta"><span>时限</span>${escapeHtml(task.deadline)}</div>
        <div class="task-meta"><span>当前状态</span>${escapeHtml(task.status || "待确认")}</div>
        <div class="task-meta"><span>执行负责人</span>${escapeHtml(task.owner || "待接单")}</div>
      </div>
      <div class="task-card-foot">
        ${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}
        <button class="primary-btn" ${actionAttributes}>${escapeHtml(task.action)}</button>
      </div>
    </article>
  `;
}

export function mapCanvas({
  title = "校园试飞区 · 风险点位",
  interactive = false,
  showRoute = false,
  showNoFly = true,
  eventPins = true,
  events = [],
} = {}) {
  const positions = [
    [27, 30],
    [55, 62],
    [72, 26],
    [42, 77],
    [82, 56],
    [16, 68],
  ];
  const warningTime = (event) => {
    const parsed = new Date(event.time);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    }
    if (/^\d{2}:\d{2}$/.test(event.time || "")) {
      const source = event.createdAt ? new Date(event.createdAt) : new Date("2026-12-12T00:00:00+08:00");
      const date = Number.isNaN(source.getTime())
        ? "2026.12.12"
        : `${source.getFullYear()}.${String(source.getMonth() + 1).padStart(2, "0")}.${String(source.getDate()).padStart(2, "0")}`;
      return `${date} ${event.time}`;
    }
    return event.createdAt ? new Date(event.createdAt).toLocaleString("zh-CN", { hour12: false }) : "时间待确认";
  };
  const eventMarkup = events.length
    ? events
        .map((event, index) => {
          const [left, top] = positions[index % positions.length];
          return `
            <button type="button" class="map-event-pin ${String(event.priority || "s3").toLowerCase()}" style="left:${left}%;top:${top}%" data-map-event="${escapeHtml(event.id)}" aria-label="${escapeHtml(event.title)}" title="${escapeHtml(event.title)}"></button>
            <div class="map-event-popover" data-map-popover="${escapeHtml(event.id)}" hidden style="left:${Math.min(78, Math.max(22, left))}%;top:${top}%">
              <strong>${escapeHtml(event.title)}</strong>
              <span>预警时间：${escapeHtml(warningTime(event))}</span>
            </div>
          `;
        })
        .join("")
    : "";
  return `
    <div class="map-card">
      <div class="map-toolbar">
        <span class="map-title-chip">${escapeHtml(title)}</span>
        <div class="map-layer-tools">
          <button class="map-layer-chip active" type="button">标准</button>
          <button class="map-layer-chip" type="button">卫星</button>
          <button class="map-layer-chip" type="button">ROI</button>
          <button class="map-layer-chip" type="button">安全走廊</button>
        </div>
      </div>
      <div class="demo-map ${interactive ? "interactive-map" : ""}" ${interactive ? 'role="application" aria-label="飞手航线设计地图"' : ""}>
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
        <div class="roi-area roi-a"><span class="roi-tag">ROI-01 消防通道</span></div>
        <div class="roi-area roi-b"><span class="roi-tag">ROI-02 排水口</span></div>
        ${showNoFly ? '<div class="no-fly-zone"><span>临时禁飞区</span></div>' : ""}
        ${
          eventPins && !events.length
            ? `
              <i class="map-event-pin s0 pin-a" title="S0 事件"></i>
              <i class="map-event-pin s1 pin-b" title="S1 事件"></i>
              <i class="map-event-pin s2 pin-c" title="S2 事件"></i>
              <i class="map-event-pin s3 pin-d" title="S3 事件"></i>
              <i class="map-event-pin s1 pin-e" title="S1 事件"></i>
            `
            : ""
        }
        ${eventMarkup}
        ${showRoute ? '<div id="route-overlay" data-route-map="true"></div>' : ""}
      </div>
      <div class="map-legend">
        ${priorityBadge("S0")}
        ${priorityBadge("S1")}
        ${priorityBadge("S2")}
        <span>${events.length ? "点击标记查看预警" : "点击地图可添加航点"}</span>
      </div>
    </div>
  `;
}

export function openModal(content, { width = "520px", onMount, modalClass = "" } = {}) {
  const root = document.querySelector("#modal-root");
  const previousFocus = document.activeElement;
  root.innerHTML = `
    <div class="modal-backdrop" data-modal-backdrop>
      <section class="modal ${modalClass}" style="width:min(${width}, calc(100vw - 48px))" role="dialog" aria-modal="true" tabindex="-1">
        ${content}
      </section>
    </div>
  `;
  const modal = root.querySelector(".modal");
  const heading = modal.querySelector(".modal-head h3, .modal-head h2");
  if (heading) {
    if (!heading.id) heading.id = `modal-title-${Date.now()}`;
    modal.setAttribute("aria-labelledby", heading.id);
  } else {
    modal.setAttribute("aria-label", "业务详情窗口");
  }
  const focusable = () =>
    [...modal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )].filter((element) => element.getClientRects().length > 0);

  const close = () => {
    root.innerHTML = "";
    document.removeEventListener("keydown", onKeydown);
    if (previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
  };

  const onKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab") return;
    const items = focusable();
    if (!items.length) {
      event.preventDefault();
      modal.focus();
      return;
    }
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  root.querySelector("[data-modal-backdrop]").addEventListener("click", (event) => {
    if (event.target === event.currentTarget || event.target.closest("[data-modal-close]")) {
      close();
    }
  });
  document.addEventListener("keydown", onKeydown);

  if (onMount) {
    onMount(root, close);
  }
  const initialFocus = modal.querySelector("[autofocus]") || focusable()[0] || modal;
  initialFocus.focus({ preventScroll: true });

  return close;
}

export function positionToastRoot() {
  const root = document.querySelector("#toast-root");
  const shell = document.querySelector(".app-shell");
  if (root && shell) {
    const sidebarBottom = document.querySelector(".app-shell .sidebar")?.getBoundingClientRect().bottom || 0;
    const topbarBottom = document.querySelector(".app-shell .topbar")?.getBoundingClientRect().bottom || 0;
    root.style.top = `${Math.max(86, Math.round(Math.max(sidebarBottom, topbarBottom) + 12))}px`;
  } else if (root) {
    root.style.top = "";
  }
}

export function toast(message, tone = "info") {
  const root = document.querySelector("#toast-root");
  positionToastRoot();
  const item = document.createElement("div");
  item.className = `toast ${tone}`;
  item.textContent = message;
  root.appendChild(item);
  window.setTimeout(() => item.remove(), 3200);
}

export function deadlineToneClass(tone) {
  return {
    danger: "sla-danger",
    warning: "sla-warning",
    safe: "sla-safe",
  }[tone] || "sla-safe";
}

export function selectOptions(values, selected) {
  return values
    .map(
      (value) =>
        `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(value)}</option>`,
    )
    .join("");
}

if (typeof window !== "undefined") {
  window.setInterval(() => refreshDeadlineLabels(), 30000);
}
