import { api, request } from "./api.js";
import { DEPARTMENT_OPTIONS, PRIORITY_META } from "./data.js";
import { escapeHtml as h } from "./ui.js";
import { CITIZEN_CATEGORIES, REPORT_STATUS } from "./citizen-shared.js";

const BASE = "/api/citizen";
const redemptionStatus = { pending: "待领取", collected: "已领取", cancelled: "已取消" };
const pointsKind = { report: "上报办结奖励", redeem: "周边兑换", refund: "兑换取消退还" };
const date = (value) => new Date(value).toLocaleString("zh-CN", { hour12: false });
const options = (values) => Object.entries(values).map(([id, label]) => `<option value="${h(id)}">${h(label)}</option>`).join("");
const json = (path, method, body) => request(BASE + path, { method, body: JSON.stringify(body) });
const blank = (message) => `<p class="citizen-muted">${h(message)}</p>`;
const errorLine = '<p class="citizen-error" role="alert" hidden></p>';
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
const redemptionKeys = new Map();

function showError(element, message = "") {
  const line = element.querySelector(".citizen-error");
  if (!line) return;
  line.hidden = !message;
  line.textContent = message;
}

function onSubmit(form, handler) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const buttons = [...form.querySelectorAll("button")].filter((button) => !button.disabled);
    buttons.forEach((button) => { button.disabled = true; });
    showError(form);
    try {
      await handler(new FormData(form), event.submitter);
    } catch (error) {
      showError(form, error.message);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
}

function photoFields(maximum) {
  return `
    <fieldset class="citizen-photos">
      <legend>现场照片</legend>
      <p class="citizen-muted">最多可添加 ${maximum} 张。支持 JPEG、PNG、WebP，每张不超过 3 MB。</p>
      <div class="citizen-actions">
        <label class="secondary-btn citizen-picker">拍照<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" aria-label="拍照"></label>
        <label class="secondary-btn citizen-picker">从相册选择<input type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="从相册选择"></label>
      </div>
      <div class="citizen-thumbnails" data-previews></div>
    </fieldset>`;
}

function mountPhotos(form, maximum) {
  let selected = [];
  const previews = form.querySelector("[data-previews]");
  if (!previews) return () => [];
  function paint() {
    previews.replaceChildren();
    selected.forEach(({ file, url }, index) => {
      const item = document.createElement("div");
      item.innerHTML = `<img alt="待上传照片 ${index + 1}"><button type="button" class="secondary-btn">移除</button>`;
      item.querySelector("img").src = url;
      item.querySelector("button").setAttribute("aria-label", `移除照片 ${index + 1}`);
      item.querySelector("button").onclick = () => {
        URL.revokeObjectURL(url);
        selected.splice(index, 1);
        paint();
      };
      previews.append(item);
    });
  }
  form.querySelectorAll('input[type="file"]').forEach((input) => input.addEventListener("change", () => {
    const added = Array.from(input.files);
    input.value = "";
    if (selected.length + added.length > maximum) return showError(form, `最多可添加 ${maximum} 张照片`);
    if (added.some((file) => file.size > 3 * 1024 * 1024)) return showError(form, "每张照片不能超过 3 MB");
    if (added.some((file) => file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      return showError(form, "请选择 JPEG、PNG 或 WebP 格式");
    }
    selected.push(...added.map((file) => ({ file, url: URL.createObjectURL(file) })));
    showError(form);
    paint();
  }));
  const observer = new MutationObserver(() => {
    if (!form.isConnected) {
      selected.forEach(({ url }) => URL.revokeObjectURL(url));
      observer.disconnect();
    }
  });
  observer.observe(document.querySelector("#app"), { subtree: true, childList: true });
  return () => selected.map(({ file }) => file);
}

function mountReportForm(root, { report = null, getLocation, onSuccess }) {
  const maximum = 6 - (report?.photos.length || 0);
  root.innerHTML = `<form class="citizen-form">
    ${report ? '<label>补充说明<textarea name="message" maxlength="1000" rows="3"></textarea></label>' : `
      <label>问题类型<select name="category" required><option value="">请选择问题类型</option>${options(Object.fromEntries(CITIZEN_CATEGORIES.map((value) => [value, value])))}</select></label>
      <label>问题描述<textarea name="description" maxlength="1000" rows="4" required placeholder="请描述你在现场发现的问题"></textarea></label>
      <label>问题位置<input name="location" maxlength="200" required placeholder="填写道路、门牌号或附近地标"></label>
      ${getLocation && navigator.geolocation && window.isSecureContext ? '<button type="button" class="secondary-btn" data-locate>使用当前位置</button>' : ""}
    `}
    ${maximum > 0 ? photoFields(maximum) : ""}
    ${errorLine}
    <button type="submit" class="primary-btn">${report ? "提交补充材料" : "提交上报"}</button>
  </form>`;
  const form = root.querySelector("form");
  const files = mountPhotos(form, maximum);
  const requestKey = key();
  const locate = form.querySelector("[data-locate]");
  if (locate) locate.onclick = async () => {
    locate.disabled = true;
    try {
      const point = await getLocation();
      if (!point) throw new Error("未能获取位置，请手动填写");
      const coordinate = `经度 ${point.longitude.toFixed(5)}，纬度 ${point.latitude.toFixed(5)}`;
      if (!form.elements.location.value) form.elements.location.value = coordinate;
      else if (form.elements.location.value.length + coordinate.length + 3 <= 200) form.elements.location.value += `（${coordinate}）`;
      else throw new Error("位置说明过长，请精简后再添加坐标");
      showError(form);
    } catch (error) {
      showError(form, error.message);
    } finally {
      locate.disabled = false;
    }
  };
  onSubmit(form, async (data) => {
    if (!report && !files().length) throw new Error("请添加至少一张现场照片");
    data.set("requestKey", requestKey);
    files().forEach((file) => data.append("photos", file, file.name));
    const path = report ? `/reports/${report.id}/supplement` : "/reports";
    const saved = await request(BASE + path, { method: "POST", body: data });
    if (form.isConnected) await onSuccess(saved);
  });
}

function renderHistory(report) {
  return `<h3>处理记录</h3><ol class="citizen-timeline">${report.history.map((item) =>
    `<li><strong>${h(REPORT_STATUS[item.status])}</strong> <time>${date(item.createdAt)}</time><p>${h(item.message)}</p></li>`
  ).join("")}</ol>`;
}

function mountReview(root, report, notify, reload) {
  const actions = {
    accept: "受理并确认有效", supplement: "退回补充", reject: "不予受理",
    duplicate: "标记重复", complete: "办结并发放积分",
  };
  const allowed = report.workOrderId ? [] : report.status === "pending"
    ? ["accept", "supplement", "reject", "duplicate"] : report.status === "processing"
      ? ["complete", "supplement", "reject", "duplicate"] : [];
  root.innerHTML = `
    ${allowed.length ? `<form data-review class="citizen-form">
      <label>处理操作<select name="action">${options(Object.fromEntries(allowed.map((id) => [id, actions[id]])))}</select></label>
      <label>群众可见反馈<textarea name="message" maxlength="1000" rows="3"></textarea></label>
      ${errorLine}<button class="primary-btn" type="submit">提交处理结果</button>
    </form>` : ""}
    ${report.workOrderId ? `<p class="citizen-muted">关联整改工单 ${h(report.workOrderId)}，验收通过后自动同步公开结果。</p>` : ""}
    ${report.status === "processing" && !report.workOrderId ? `
      <details><summary>关联或创建整改工单</summary>
        <form data-link class="citizen-form">
          <label>关联现有工单<select name="workOrderId" required><option value="">加载工单中…</option></select></label>
          ${errorLine}<button type="submit" class="secondary-btn">关联工单</button>
        </form>
        <form data-create-order class="citizen-form">
          <label>新工单名称<input name="title" required maxlength="120" value="${h(report.category + "整改")}"></label>
          <label>责任部门<select name="department">${options(Object.fromEntries(DEPARTMENT_OPTIONS.slice(3).map((value) => [value, value])))}</select></label>
          <label>优先级<select name="priority">${options(Object.fromEntries(Object.entries(PRIORITY_META).map(([id, value]) => [id, id + " · " + value.label])))}</select></label>
          ${errorLine}<button type="submit" class="secondary-btn">创建并关联整改工单</button>
        </form>
      </details>` : ""}
    <form data-note class="citizen-form">
      <label>运营内部备注<textarea name="internalNote" maxlength="1000" rows="3">${h(report.internalNote)}</textarea></label>
      ${errorLine}<button class="secondary-btn" type="submit">保存内部备注</button>
    </form>`;
  const send = (body) => json(`/reports/${report.id}/review`, "POST", body);
  const review = root.querySelector("[data-review]");
  if (review) {
    const syncRequired = () => { review.elements.message.required = review.elements.action.value !== "accept"; };
    review.elements.action.onchange = syncRequired;
    syncRequired();
    onSubmit(review, async (data) => { await send(Object.fromEntries(data)); await reload(); });
  }
  onSubmit(root.querySelector("[data-note]"), async (data) => {
    await send({ action: "note", internalNote: data.get("internalNote") });
    notify("内部备注已保存", "success");
  });
  const link = root.querySelector("[data-link]");
  if (link) {
    const select = link.elements.workOrderId;
    api.getWorkOrders().then((orders) => {
      select.innerHTML = '<option value="">选择未关闭的工单</option>' +
        orders.filter((order) => order.column !== "closed").map((order) =>
          `<option value="${h(order.id)}">${h(order.title)} · ${h(order.id)}</option>`
        ).join("");
    }).catch((error) => { select.replaceChildren(new Option("工单加载失败", "")); showError(link, error.message); });
    onSubmit(link, async (data) => { await send({ action: "link", workOrderId: data.get("workOrderId") }); await reload(); });
    onSubmit(root.querySelector("[data-create-order]"), async (data) => {
      await send({ action: "createWorkOrder", ...Object.fromEntries(data) });
      await reload();
    });
  }
}

function renderReportDetail(root, report, operator, context, onBack, reload) {
  root.innerHTML = `
    <button type="button" class="secondary-btn" data-back>返回上报列表</button>
    <h2>${h(report.category)} <span class="citizen-status">${h(REPORT_STATUS[report.status])}</span></h2>
    <p class="citizen-id">${h(report.id)}</p>
    <p>${h(report.location)} ${operator ? `· 上报人 ${h(report.author)}` : ""}</p>
    <p class="citizen-copy">${h(report.description)}</p>
    <div class="citizen-thumbnails">${report.photos.map(({ url }, index) =>
      `<a href="${h(url)}" target="_blank" rel="noopener"><img src="${h(url)}" alt="现场照片 ${index + 1}" loading="lazy"></a>`
    ).join("")}</div>
    ${renderHistory(report)}
    <section data-report-actions></section>`;
  root.querySelector("[data-back]").onclick = onBack;
  const actions = root.querySelector("[data-report-actions]");
  if (operator) mountReview(actions, report, context.toast, reload);
  else if (report.status === "supplement") mountReportForm(actions, {
    report, onSuccess: async () => { context.toast("补充材料已提交", "success"); await reload(); },
  });
}

async function mountReports(root, operator, context) {
  let filter = "";
  let sequence = 0;
  async function showDetail(id) {
    const version = ++sequence;
    try {
      const report = await request(`${BASE}/reports/${id}`);
      if (version !== sequence || !root.isConnected) return;
      renderReportDetail(root, report, operator, context, () => void list(), () => showDetail(id));
      context.refresh();
    } catch (error) {
      if (version === sequence && root.isConnected) context.toast(error.message, "error");
    }
  }
  async function list() {
    const version = ++sequence;
    root.innerHTML = `
      <header class="citizen-heading"><h2>${operator ? "群众上报" : "我的上报"}</h2><p data-queue class="citizen-muted"></p></header>
      <div class="citizen-actions">
        <label>处理状态 <select data-status><option value="">全部状态</option>${options(REPORT_STATUS)}</select></label>
        <button type="button" class="secondary-btn" data-reload>刷新</button>
      </div>
      ${errorLine}<div data-report-list aria-live="polite">加载中…</div>`;
    const select = root.querySelector("[data-status]");
    select.value = filter;
    select.onchange = () => { filter = select.value; void list(); };
    root.querySelector("[data-reload]").onclick = () => void list();
    try {
      const { reports, pending } = await request(`${BASE}/reports?status=${encodeURIComponent(filter)}`);
      if (!root.isConnected || version !== sequence) return;
      if (operator) root.querySelector("[data-queue]").textContent = `待受理 ${pending} 条`;
      const target = root.querySelector("[data-report-list]");
      target.innerHTML = reports.length ? reports.map((item) => `
        <article class="citizen-record">
          <div><h3>${h(item.category)} <span class="citizen-status">${h(REPORT_STATUS[item.status])}</span></h3>
          <p>${h(item.location)}</p><small>${date(item.updatedAt)} · ${h(item.id)}</small></div>
          <button type="button" class="secondary-btn" data-report-id="${h(item.id)}">查看详情</button>
        </article>`).join("") : blank("暂无符合条件的上报");
      target.querySelectorAll("[data-report-id]").forEach((button) => {
        button.onclick = () => void showDetail(button.dataset.reportId);
      });
      context.refresh();
    } catch (error) {
      if (version !== sequence || !root.isConnected) return;
      root.querySelector("[data-report-list]").textContent = "";
      showError(root, error.message);
    }
  }
  if (context.reportId) {
    await list();
    await showDetail(context.reportId);
  } else await list();
}

function rewardForm(item = {}) {
  return `<form class="citizen-form" data-reward="${h(item.id || "")}">
    <label>商品名称<input name="name" maxlength="80" required value="${h(item.name || "")}"></label>
    <label>商品说明<textarea name="description" maxlength="300" rows="2">${h(item.description || "")}</textarea></label>
    <label>线下领取说明<textarea name="pickup" maxlength="300" rows="2" required>${h(item.pickup || "")}</textarea></label>
    <div class="citizen-actions">
      <label>所需积分<input name="cost" type="number" min="1" max="1000000" required value="${item.cost ?? ""}"></label>
      <label>库存<input name="stock" type="number" min="0" max="1000000" required value="${item.stock ?? 0}"></label>
    </div>
    <label class="citizen-check"><input name="active" type="checkbox" ${item.active ? "checked" : ""}> 上架开放兑换</label>
    ${errorLine}<button type="submit" class="primary-btn">${item.id ? "保存商品" : "新增商品"}</button>
  </form>`;
}

function redemptionCards(items, operator) {
  return items.length ? items.map((item) => `<article class="citizen-record">
    <div><h3>${h(item.reward_name)} <span class="citizen-status">${redemptionStatus[item.status]}</span></h3>
    <p>${h(item.pickup)}</p><p>${item.cost} 积分 · ${date(item.created_at)}${operator ? ` · ${h(item.author)}` : ""}</p>
    <small class="citizen-id">${h(item.id)}</small></div>
    ${operator && item.status === "pending" ? `<form class="citizen-form" data-redemption="${h(item.id)}">
      ${errorLine}<div class="citizen-actions">
        <button class="primary-btn" name="action" value="collect">确认已领取</button>
        <button class="secondary-btn" name="action" value="cancel">取消并退还</button>
      </div></form>` : ""}</article>`).join("") : blank("暂无兑换记录");
}

async function mountRewards(root, operator, context) {
  async function load() {
    try {
      const [rewards, orders, account] = await Promise.all([
        request(BASE + "/rewards"), request(BASE + "/redemptions"),
        request(BASE + (operator ? "/settings" : "/wallet")),
      ]);
      if (!root.isConnected) return;
      root.innerHTML = `
        <header class="citizen-heading"><h2>积分与兑换</h2>${operator ? "" : `<p>可用积分 <strong class="citizen-balance">${account.balance}</strong></p>`}</header>
        ${operator ? `
          <h3>上报奖励</h3>
          <form class="citizen-form" data-settings>
            <label>每条有效上报办结后奖励积分<input type="number" name="reportReward" min="0" max="10000" required value="${account.reportReward}"></label>
            ${errorLine}<button class="secondary-btn">保存分值</button>
          </form>
          <h3>商品与库存</h3>
          <details><summary>新增可兑换商品</summary>${rewardForm()}</details>
          ${rewards.map((item) => `<details><summary>${h(item.name)} · 库存 ${item.stock} · ${item.active ? "上架" : "下架"}</summary>${rewardForm(item)}</details>`).join("")}
        ` : `
          <h3>可兑换周边</h3>
          ${rewards.length ? rewards.map((item) => `<article class="citizen-record">
            <div><h3>${h(item.name)}</h3><p>${h(item.description)}</p><p>${h(item.pickup)}</p><small>库存 ${item.stock}</small></div>
            <form class="citizen-form" data-redeem="${h(item.id)}">
              ${errorLine}<button class="primary-btn" ${item.stock < 1 || item.cost > account.balance ? "disabled" : ""}>
                ${item.stock < 1 ? "库存不足" : item.cost > account.balance ? `${item.cost} 积分 · 积分不足` : `${item.cost} 积分兑换`}
              </button>
            </form></article>`).join("") : blank("暂无上架商品")}
          <h3>积分变动</h3>
          ${account.entries.length ? `<ul class="citizen-ledger">${account.entries.map((entry) =>
            `<li><span>${pointsKind[entry.kind]} · ${date(entry.created_at)}</span><strong>${entry.delta > 0 ? "+" : ""}${entry.delta}</strong></li>`
          ).join("")}</ul>` : blank("暂无积分变动")}
        `}
        <h3>兑换记录</h3>${redemptionCards(orders, operator)}`;
      const settings = root.querySelector("[data-settings]");
      if (settings) onSubmit(settings, async (data) => {
        await json("/settings", "PATCH", { reportReward: Number(data.get("reportReward")) });
        context.toast("奖励分值已保存", "success");
      });
      root.querySelectorAll("[data-reward]").forEach((form) => onSubmit(form, async (data) => {
        const id = form.dataset.reward;
        await json("/rewards" + (id ? `/${id}` : ""), id ? "PATCH" : "POST", {
          ...Object.fromEntries(data), cost: Number(data.get("cost")), stock: Number(data.get("stock")), active: data.has("active"),
        });
        context.toast("商品已保存", "success");
        await load();
      }));
      root.querySelectorAll("[data-redeem]").forEach((form) => onSubmit(form, async () => {
        const rewardId = form.dataset.redeem;
        if (!redemptionKeys.has(rewardId)) redemptionKeys.set(rewardId, key());
        await json("/redemptions", "POST", { rewardId, requestKey: redemptionKeys.get(rewardId) });
        redemptionKeys.delete(rewardId);
        context.toast("兑换成功，可到兑换记录查看领取说明", "success");
        await load();
      }));
      root.querySelectorAll("[data-redemption]").forEach((form) => onSubmit(form, async (_data, button) => {
        await json(`/redemptions/${form.dataset.redemption}`, "PATCH", { action: button.value });
        context.toast(button.value === "cancel" ? "积分和库存已退还" : "已确认领取", "success");
        await load();
      }));
    } catch (error) {
      if (!root.isConnected) return;
      root.textContent = error.message;
    }
  }
  await load();
}

export function mountCitizenFeature(page, context) {
  const root = document.querySelector("#citizen-feature");
  if (!root) return;
  if (page === "citizen-new") {
    root.innerHTML = `<header class="citizen-heading"><h2>我要上报</h2><p>提交市政问题的照片和位置，处理进度可在「我的上报」查看。</p></header><div data-new-report></div>`;
    const target = root.querySelector("[data-new-report]");
    mountReportForm(target, {
      getLocation: context.getLocation,
      onSuccess: (report) => {
        target.innerHTML = `<section role="status"><h3>上报已提交</h3><p class="citizen-id">编号 ${h(report.id)}</p>
          <p>当前状态 ${REPORT_STATUS[report.status]}</p><button type="button" class="primary-btn" data-route="citizen-reports">查看我的上报</button></section>`;
      },
    });
  } else if (page.endsWith("-reports")) void mountReports(root, page.startsWith("ops-"), context);
  else void mountRewards(root, page.startsWith("ops-"), context);
}
