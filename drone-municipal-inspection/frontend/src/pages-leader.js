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
    <div class="page-note" style="margin-bottom:14px">
      <strong>管理边界：</strong>管理领导下达治理目标、督办和重大事项审批，不直接发布飞行任务；业务运营把治理目标转化为 ROI 巡检任务，现场执行组接单执行。
    </div>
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
    <section class="card leader-closure-card">
      <div class="card-head">
        <div>
          <div class="card-title">闭环成效概览</div>
          <div class="card-extra">已并入治理驾驶舱，不再设置独立功能入口</div>
        </div>
        <button class="link-btn" data-action="export-report">导出完整报告</button>
      </div>
      <div class="card-body">
        <section class="stat-grid leader-outcome-stats">
          <article class="stat-card green"><div class="stat-label"><span>本周闭环率</span><span class="stat-icon">闭</span></div><div class="stat-value">92.6<small>%</small></div><div class="stat-note">目标值 90%</div></article>
          <article class="stat-card orange"><div class="stat-label"><span>超期率</span><span class="stat-icon">超</span></div><div class="stat-value">4.1<small>%</small></div><div class="stat-note">较上周下降 1.2%</div></article>
          <article class="stat-card blue"><div class="stat-label"><span>平均闭环时长</span><span class="stat-icon">时</span></div><div class="stat-value">6.8<small>h</small></div><div class="stat-note">中位数 5.2h</div></article>
          <article class="stat-card red"><div class="stat-label"><span>待复检点位</span><span class="stat-icon">检</span></div><div class="stat-value">3<small>项</small></div><div class="stat-note">含 1 项 S0</div></article>
        </section>
        <div class="dashboard-grid equal">
          <section>
            <div class="leader-subhead">分阶段处理时延 <span>中位数</span></div>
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
          </section>
          <section>
            <div class="leader-subhead">部门闭环情况 <span>本周</span></div>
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
          </section>
        </div>
      </div>
    </section>
  `;
}

function leaderRisks() {
  return `
    ${pageHead(
      "风险督办",
      "聚焦 S0/S1 高风险事项、处理卡点、责任部门与剩余时限。",
      `<button class="primary-btn" data-action="escalate-risk">批量催办</button>`,
    )}
    <form class="toolbar" id="risk-filter-form">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input id="risk-search-input" aria-label="搜索风险事项" placeholder="搜索事件编号、名称或区域" /></div>
        <select class="filter-select" id="risk-priority-filter" aria-label="风险等级">
          <option value="">全部等级</option>
          <option value="S0">S0 高风险紧急</option>
          <option value="S1">S1 较高优先级</option>
          <option value="S2">S2 计划性维护</option>
          <option value="S3">S3 常态化治理</option>
        </select>
        <select class="filter-select" id="risk-department-filter" aria-label="责任部门">
          <option value="">全部部门</option>
          <option value="城管">城管</option>
          <option value="市政">市政</option>
          <option value="排水">排水</option>
          <option value="交通">交通</option>
          <option value="环卫">环卫</option>
        </select>
      </div>
      <div class="toolbar-group">
        <button class="secondary-btn" type="submit">查询</button>
        <button class="ghost-btn" type="button" data-action="reset-risk-filters">重置</button>
      </div>
    </form>
    <section class="card">
      <div class="card-head">
        <div class="card-title">风险事项清单</div>
        <span class="card-extra" id="risk-result-count">共 ${RISKS.length} 条，S0/S1 默认置顶</span>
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
          <tbody id="risk-table-body">${riskRows(RISKS)}</tbody>
        </table>
      </div>
    </section>
  `;
}

function leaderApprovals() {
  return `
    ${pageHead(
      "重大事项审批",
      "点击事项查看完整说明、前后对比图片、处置信息与审批时间线。",
      `<span class="status-pill status-blue">3 项待审批</span>`,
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
          <article class="approval-card approval-card-clickable" data-action="open-approval" data-id="${escapeHtml(item.id)}" tabindex="0" role="button">
            <div class="approval-top">
              ${priorityBadge(item.priority, true)}
              ${statusPill(item.type, "blue")}
            </div>
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.desc)}</p>
            <div class="approval-meta">
              <span>${escapeHtml(item.requester)} · ${escapeHtml(item.time)}</span>
              <button class="primary-btn" data-action="open-approval" data-id="${escapeHtml(item.id)}">查看详情</button>
            </div>
          </article>
        `,
      ).join("")}
    </div>
  `;
}

const pages = {
  "leader-dashboard": leaderDashboard,
  "leader-risks": leaderRisks,
  "leader-approvals": leaderApprovals,
};

export function renderLeaderPage(pageId) {
  return (pages[pageId] || leaderDashboard)();
}
