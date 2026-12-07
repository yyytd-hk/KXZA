import {
  APPROVALS,
  LEADER_STATS,
  PERFORMANCE,
  RISKS,
} from "./data.js";
import {
  escapeHtml,
  pageHead,
  priorityBadge,
  priorityStrip,
  riskRows,
  slaText,
  statCards,
  statusPill,
} from "./ui.js";

function leaderDashboard() {
  return `
    ${pageHead(
      "城市治理驾驶舱",
      "只呈现风险、处置卡点和闭环结果，不进入航线设计与飞行控制。",
      `<button class="secondary-btn" data-action="export-report">导出日报</button>`,
    )}
    ${statCards(LEADER_STATS)}
    ${priorityStrip([
      { code: "S0", count: 2, note: "立即响应 · 其中 1 项剩 42 分钟" },
      { code: "S1", count: 4, note: "原则上当日处置 · 2 项待复核" },
      { code: "S2", count: 7, note: "24 小时内安排 · 3 项整改中" },
      { code: "S3", count: 12, note: "按计划安排 · 无紧急时限" },
    ])}
    <div class="dashboard-grid">
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">高风险事项督办</div>
            <div class="card-extra">按风险等级和剩余时限排序</div>
          </div>
          <button class="link-btn" data-route="leader-risks">查看全部</button>
        </div>
        <div class="card-body">
          <div class="risk-list">
            ${RISKS.slice(0, 5)
              .map(
                (risk) => `
                  <article class="risk-item">
                    ${priorityBadge(risk.priority)}
                    <div class="risk-main">
                      <strong>${escapeHtml(risk.title)}</strong>
                      <span>${escapeHtml(risk.region)} · ${escapeHtml(risk.department)} · ${escapeHtml(risk.status)}</span>
                    </div>
                    <div class="risk-right">
                      <strong>${escapeHtml(risk.deadline)}</strong>
                      <span>${escapeHtml(risk.time)}</span>
                    </div>
                  </article>
                `,
              )
              .join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">部门处置负荷</div>
            <span class="card-extra">本周</span>
          </div>
          <div class="card-body">
            <div class="bar-chart">
              ${PERFORMANCE.departments
                .map(
                  (item) => `
                    <div class="bar-group">
                      <div class="bar" style="height:${item.load}%"></div>
                      <span>${escapeHtml(item.name)}</span>
                    </div>
                  `,
                )
                .join("")}
            </div>
            <div class="mini-kpi-line">
              <span>高风险事件按期处置率</span>
              <strong>88.4%</strong>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <div class="card-title">闭环卡点</div>
            <span class="card-extra">实时</span>
          </div>
          <div class="card-body">
            <div class="progress-row warning">
              <div class="progress-head"><span>待复核事件（8）</span><strong>22 min</strong></div>
              <div class="progress-track"><i style="width:68%"></i></div>
            </div>
            <div class="progress-row warning">
              <div class="progress-head"><span>超期工单（2）</span><strong>需关注</strong></div>
              <div class="progress-track"><i style="width:36%"></i></div>
            </div>
            <div class="progress-row good">
              <div class="progress-head"><span>复检同视角成功率</span><strong>86.4%</strong></div>
              <div class="progress-track"><i style="width:86.4%"></i></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function leaderRisks() {
  return `
    ${pageHead(
      "风险督办",
      "聚焦 S0/S1 高风险事项、处理卡点、责任部门与剩余时限。",
      `<button class="primary-btn" data-action="escalate-risk">批量催办</button>`,
    )}
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input aria-label="搜索风险事项" placeholder="搜索事件编号、名称或区域" /></div>
        <select class="filter-select" aria-label="风险等级">
          <option>全部等级</option><option>S0 高风险紧急</option><option>S1 较高优先级</option><option>S2 计划性维护</option><option>S3 常态化治理</option>
        </select>
        <select class="filter-select" aria-label="责任部门">
          <option>全部部门</option><option>城管</option><option>市政</option><option>排水</option><option>交通</option>
        </select>
      </div>
      <div class="segmented">
        <button class="segment active">未闭环</button>
        <button class="segment">今日新增</button>
        <button class="segment">全部</button>
      </div>
    </div>
    <section class="card">
      <div class="card-head">
        <div class="card-title">风险事项清单</div>
        <span class="card-extra">S0/S1 默认置顶</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>事件</th>
              <th>区域</th>
              <th>责任部门</th>
              <th>处置状态</th>
              <th>时限</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>${riskRows(RISKS)}</tbody>
        </table>
      </div>
    </section>
  `;
}

function leaderApprovals() {
  return `
    ${pageHead(
      "重大事项审批",
      "只审批任务启动、跨部门协同和高风险关闭，不审批航点或航线几何。",
      `<span class="status-pill status-orange">3 项待审批</span>`,
    )}
    <section class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div class="page-note">
          <strong>审批边界：</strong>管理领导确认“是否执行、由谁负责、何时闭环”；航线由飞手设计，系统进行禁飞区、建筑、电量等约束校验。
        </div>
      </div>
    </section>
    <div class="approval-grid">
      ${APPROVALS.map(
        (item) => `
          <article class="approval-card">
            <div class="approval-top">
              ${priorityBadge(item.priority, true)}
              <span class="status-pill status-blue">${escapeHtml(item.type)}</span>
            </div>
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.desc)}</p>
            <div class="approval-meta">
              <span>${escapeHtml(item.requester)} · ${escapeHtml(item.time)}</span>
              <div class="table-actions">
                <button class="danger-btn" data-action="reject-approval" data-id="${escapeHtml(item.id)}">退回</button>
                <button class="primary-btn" data-action="approve" data-id="${escapeHtml(item.id)}">批准</button>
              </div>
            </div>
          </article>
        `,
      ).join("")}
    </div>
  `;
}

function leaderPerformance() {
  return `
    ${pageHead(
      "闭环成效报告",
      "按同区域、同任务口径呈现发现、响应、整改与复检结果。",
      `<button class="secondary-btn" data-action="export-report">导出完整报告</button>`,
    )}
    <section class="stat-grid">
      <article class="stat-card green"><div class="stat-label"><span>本周闭环率</span><span class="stat-icon">闭</span></div><div class="stat-value">92.6<small>%</small></div><div class="stat-note">目标值 90%</div></article>
      <article class="stat-card orange"><div class="stat-label"><span>超期率</span><span class="stat-icon">超</span></div><div class="stat-value">4.1<small>%</small></div><div class="stat-note">较上周下降 1.2%</div></article>
      <article class="stat-card blue"><div class="stat-label"><span>平均闭环时长</span><span class="stat-icon">时</span></div><div class="stat-value">6.8<small>h</small></div><div class="stat-note">中位数 5.2h</div></article>
      <article class="stat-card red"><div class="stat-label"><span>待复检点位</span><span class="stat-icon">检</span></div><div class="stat-value">3<small>项</small></div><div class="stat-note">含 1 项 S0</div></article>
    </section>
    <div class="dashboard-grid equal">
      <section class="card">
        <div class="card-head"><div class="card-title">分阶段处理时延</div><span class="card-extra">中位数</span></div>
        <div class="card-body">
          ${PERFORMANCE.stages
            .map(
              (stage, index) => `
                <div class="progress-row ${index === 2 ? "warning" : "good"}">
                  <div class="progress-head"><span>${escapeHtml(stage.label)}</span><strong>${escapeHtml(stage.value)}</strong></div>
                  <div class="progress-track"><i style="width:${stage.percent}%"></i></div>
                </div>
              `,
            )
            .join("")}
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div class="card-title">部门闭环情况</div><span class="card-extra">本周</span></div>
        <div class="card-body">
          ${PERFORMANCE.departments
            .map(
              (item) => `
                <div class="progress-row ${item.load > 75 ? "warning" : "good"}">
                  <div class="progress-head"><span>${escapeHtml(item.name)} · 已闭环 ${item.closed}</span><strong>${item.load}%</strong></div>
                  <div class="progress-track"><i style="width:${item.load}%"></i></div>
                </div>
              `,
            )
            .join("")}
        </div>
      </section>
    </div>
    <section class="card" style="margin-top:16px">
      <div class="card-head"><div class="card-title">试点对照结论</div><span class="card-extra">原型已实测 / 试点可验证</span></div>
      <div class="card-body">
        <div class="page-note">
          当前前端展示的是可复现的演示指标口径。正式答辩数据应由同区域、同任务集和相同时间窗的实测记录自动计算，不直接承诺未经验证的降本比例。
        </div>
      </div>
    </section>
  `;
}

const pages = {
  "leader-dashboard": leaderDashboard,
  "leader-risks": leaderRisks,
  "leader-approvals": leaderApprovals,
  "leader-performance": leaderPerformance,
};

export function renderLeaderPage(pageId) {
  return (pages[pageId] || leaderDashboard)();
}
