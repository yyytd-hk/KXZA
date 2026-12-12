import { escapeHtml } from "./ui.js";

export const WORKSPACES = {
  leader: { name: "管理领导", focus: "督办重点风险，决定重大事项", scope: "全局成效、重点风险、重大审批", handoff: "督办要求交由业务运营推进", deliverable: "督办意见与重大事项决定" },
  operations: { name: "业务运营", focus: "安排巡检，复核问题，派单验收", scope: "巡检目标、事件判断、整改工单", handoff: "采集交给飞手，整改交给责任部门", deliverable: "明确的任务、工单与验收结论" },
  pilot: { name: "巡检飞手", focus: "规划航线，执行巡检，提交证据", scope: "任务池与本人巡检、按需复检", handoff: "采集资料交给业务运营复核", deliverable: "现场照片、视频与采集记录" },
  rectifier: { name: "部门整改人员", focus: "处理本部门问题，提交整改结果", scope: "本部门整改工单与处置记录", handoff: "整改证据交给业务运营验收", deliverable: "整改说明与前后对比证据" },
  citizen: { name: "群众", focus: "上报身边的市政问题", scope: "本人的上报、处理进度与反馈记录", handoff: "上报内容交由业务运营受理", deliverable: "问题说明、位置与现场照片" },
};

export function navigationPages(meta) {
  return meta.nav.flatMap((item) => item.children || [item]);
}

export function activeNavigation(meta, pageId) {
  return meta.nav.find((item) => item.id === pageId || item.children?.some((child) => child.id === pageId));
}

export function workspaceMarkup(user, meta, pageId) {
  const key = user.role === "field" ? user.fieldPosition || "pilot" : user.role;
  const info = WORKSPACES[key];
  const active = activeNavigation(meta, pageId);
  return `
    <section class="workspace-guide" aria-label="当前岗位分工">
      <div class="workspace-purpose"><span class="workspace-eyebrow">${info.name}工作区</span><strong>${info.focus}</strong><p>${info.handoff}</p></div>
      <details class="responsibility-guide"><summary>查看身份分工</summary><div class="responsibility-grid">${Object.entries(WORKSPACES).map(([role, value]) => `<article class="${role === key ? "current" : ""}"><strong>${value.name}${role === key ? " · 当前身份" : ""}</strong><p>${value.focus}</p><span>负责范围：${value.scope}</span><span>交付成果：${value.deliverable}</span></article>`).join("")}</div><p class="responsibility-flow">业务运营派巡检 → 飞手采集 → 运营复核派单 → 部门整改 → 运营验收；S0 初验通过后提交领导确认。</p></details>
    </section>
    ${active?.children ? `<nav class="workspace-subnav" aria-label="${active.label}子栏目">${active.children.map((item) => `<button type="button" data-route="${item.id}" class="${item.id === pageId ? "active" : ""}" ${item.id === pageId ? 'aria-current="page"' : ""}>${item.label}</button>`).join("")}</nav>` : ""}`;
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
