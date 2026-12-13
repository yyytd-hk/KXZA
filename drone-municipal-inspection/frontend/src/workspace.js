import { escapeHtml } from "./ui.js";

export function navigationPages(meta) {
  return meta.nav.flatMap((item) => item.children || [item]);
}

export function activeNavigation(meta, pageId) {
  return meta.nav.find((item) => item.id === pageId || item.children?.some((child) => child.id === pageId));
}

export function workspaceMarkup(meta, pageId) {
  const active = activeNavigation(meta, pageId);
  return active?.children
    ? `<label class="workspace-module-picker" for="workspace-module-${escapeHtml(active.id)}">
        <span>${escapeHtml(active.label)}</span>
        <select id="workspace-module-${escapeHtml(active.id)}" data-module-route aria-label="${escapeHtml(active.label)}二级模块">
          ${active.children.map((item) => `<option value="${escapeHtml(item.id)}" ${item.id === pageId ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("")}
        </select>
      </label>`
    : "";
}

export function taskHandoff(task) {
  const status = task.status || "待确认";
  const owner = task.owner || "待分配";
  if (status === "已完成" || status === "已关闭") return { stage: status, owner, action: "查看采集记录", next: "业务运营 · 关联事件复核" };
  if (status === "待下发" || (status === "待飞手规划" && owner === "待分配")) return { stage: "待下发", owner: "业务运营", action: "明确巡检区域、拍摄要求并下发", next: "巡检飞手 · 任务池接单" };
  if (status === "待接单") return { stage: status, owner: "巡检飞手 · 待接单", action: "接收巡检任务", next: "接单飞手 · 规划航线" };
  if (status === "待飞手规划") return { stage: status, owner, action: "规划航线与采集方案", next: "当前飞手 · 执行采集" };
  if (["待执行", "执行中", "飞行中", "采集中"].includes(status)) return { stage: status, owner, action: "按要求采集并提交现场资料", next: "业务运营 · 事件复核" };
  return { stage: status, owner, action: "核对任务状态与处理要求", next: "待明确后续安排" };
}

export function workOrderHandoff(order) {
  const stage = order.status || "待确认";
  const assignee = [order.department, order.owner].filter(Boolean).join(" · ") || "责任部门 · 待分配";
  if (order.column === "closed" || stage === "已关闭") return { stage, owner: "已完成流转", action: "查看处置记录与验收结论", next: "已归档" };
  if (stage === "待管理确认") return { stage, owner: "管理领导", action: "审核 S0 初验结果，批准或退回", next: "批准后关闭；退回后由业务运营跟进" };
  if (stage === "待无人机复检") return { stage, owner: "业务运营 · 组织复检", action: "跟进复检安排与采集结果", next: "巡检飞手采集 → 业务运营验收" };
  if (stage === "现场复核中") return { stage, owner: "业务运营", action: "组织现场复核并作出验收结论", next: order.priority === "S0" ? "通过后提交管理领导确认" : "通过后关闭；未通过退回整改" };
  if (order.column === "review") return { stage, owner: "业务运营", action: "核验整改证据，决定通过或退回", next: order.priority === "S0" ? "初验通过后交管理领导确认" : "通过后关闭；未通过退回整改" };
  if (order.column === "todo") return { stage, owner: assignee, action: "接收工单并开展整改", next: "本部门整改人员 · 提交整改证据" };
  if (order.column === "doing") return { stage, owner: assignee, action: stage.includes("退回") ? "按验收意见补充整改与证据" : "完成整改并提交前后对比证据", next: "业务运营 · 整改验收" };
  return { stage, owner: assignee, action: "查看工单处理要求", next: "待明确后续安排" };
}

export function handoffMarkup(info) {
  return `<dl class="handoff-strip" aria-label="当前处理责任">${[["当前阶段", info.stage], ["当前负责人", info.owner], ["待办动作", info.action], ["下一接收人 / 去向", info.next]].map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
}
