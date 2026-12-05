"use strict";
const endpoint = "/api/business-inquiries";
const states = ["待洽談", "洽談中", "待報價", "已報價", "合作成立", "暫緩", "未成立"];
const search = document.querySelector("#search");
const filter = document.querySelector("#status");
const results = document.querySelector("#results");
const message = document.querySelector("#message");
const more = document.querySelector("#more");
let nextOffset = null;
let activeQuery = "";
let requestVersion = 0;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function options(select, selected) {
  for (const state of states) select.add(new Option(state, state, false, selected === state));
}

function field(form, name, control) {
  const label = element("label", name + " ");
  label.append(control);
  form.append(label);
}

function notificationPanel(record, controls, save) {
  const panel = element("section");
  const labels = { pending: "待通知", sending: "通知中", sent: "LINE 已受理或人工確認", uncertain: "送達待查" };
  const actions = { retry: "重試業主通知", "resolve-sent": "已確認通知成功", "resolve-pending": "已確認未成功，回待通知" };
  function render() {
    panel.replaceChildren(element("p", "業主通知：" + (labels[record.notification_status] ?? "待確認")));
    const choices = record.notification_status === "pending" && controls.retry ? ["retry"]
      : record.notification_status === "uncertain" && controls.resolve ? ["resolve-sent", "resolve-pending"] : [];
    if (!choices.length) {
      if (record.notification_status === "pending" && controls.resolve) panel.append(element("p", "通知重試尚未安全啟用。"));
      return;
    }
    const form = element("form");
    const action = element("select");
    for (const value of choices) action.add(new Option(actions[value], value));
    const reason = element("textarea");
    reason.required = true;
    reason.maxLength = 500;
    reason.placeholder = "填寫查核證據或重試原因（勿填入金鑰）";
    const submit = element("button", "確認通知處理");
    submit.className = "btn";
    const status = element("p");
    status.setAttribute("role", "status");
    if (record.notification_status === "uncertain") form.append(element("p", "結果不明不得直接重送。取得證據後才可確認處理。"));
    field(form, "通知處理", action);
    field(form, "查核原因", reason);
    form.append(submit, status);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (save.disabled || !reason.value.trim()) return;
      if (!window.confirm(actions[action.value] + "？")) return;
      submit.disabled = true;
      save.disabled = true;
      try {
        const response = await fetch(endpoint, { method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ id: record.id, revision: record.revision, notificationAction: action.value, reason: reason.value.trim() }) });
        if (!response.ok) {
          status.textContent = "尚未確認結果。請重新搜尋並核對通知狀態，不要直接重試。";
          return;
        }
        const receipt = await response.json();
        if (receipt.id !== record.id || !Number.isSafeInteger(receipt.revision) || !Object.hasOwn(labels, receipt.notificationStatus)) {
          status.textContent = "回執不完整，請重新搜尋並核對。";
          return;
        }
        record.revision = receipt.revision;
        record.notification_status = receipt.notificationStatus;
        render();
      } catch {
        status.textContent = "結果未確認，請重新搜尋並核對，不要直接重試。";
      } finally {
        save.disabled = false;
      }
    });
    panel.append(form);
  }
  render();
  return panel;
}

function crmPanel(record, enabled) {
  const panel = element("section");
  const labels = { queued: enabled ? "待轉送" : "尚未啟用", retry: "等待重試", sending: "轉送中", sent: "已確認 CRM 收件", held: "暫停轉送・需查核" };
  panel.append(element("p", "CRM 轉送：" + (labels[record.crm_delivery_state] ?? "待確認")));
  if (!enabled && record.crm_delivery_state !== "queued") panel.append(element("p", "自動轉送目前未啟用。"));
  if (Number.isSafeInteger(record.crm_delivery_attempts) && record.crm_delivery_attempts > 0) {
    panel.append(element("p", "轉送嘗試：" + record.crm_delivery_attempts + " 次"));
  }
  if (record.crm_delivery_state === "sent" && record.crm_sent_at) panel.append(element("p", "收件時間：" + record.crm_sent_at));
  if (record.crm_delivery_state === "retry" && Number.isFinite(record.crm_next_attempt_at) && record.crm_next_attempt_at > 0) {
    panel.append(element("p", "下次可重試：" + new Date(record.crm_next_attempt_at).toLocaleString("zh-TW", {timeZone:"Asia/Taipei"})));
  }
  if (record.crm_delivery_state === "held") panel.append(element("p", "請核對 CRM 合作編號及實際收件紀錄；不會自動重設或重送。"));
  return panel;
}

function card(record, controls = {}, crmEnabled = false) {
  const article = element("article");
  article.className = "loading-card";
  article.append(element("h2", record.category + "｜" + record.id));
  article.append(element("p", record.business_contact), element("p", record.details));
  article.append(element("p", [record.source, record.origin, record.received_at].filter(Boolean).join(" · ")));
  const form = element("form");
  const status = element("select");
  options(status, record.consultation_status);
  const assignee = element("input");
  assignee.maxLength = 100;
  assignee.value = record.assignee;
  const notes = element("textarea");
  notes.maxLength = 2000;
  notes.value = record.consultation_notes;
  const save = element("button", "儲存");
  save.className = "btn primary";
  const feedback = element("p");
  feedback.setAttribute("role", "status");
  field(form, "狀態", status);
  field(form, "負責人", assignee);
  field(form, "洽談備註", notes);
  form.append(save, feedback);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    save.disabled = true;
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: record.id, revision: record.revision, status: status.value, assignee: assignee.value, notes: notes.value }),
      });
      if (response.status === 409) {
        feedback.textContent = "資料已被更新。請重新搜尋並核對目前內容。";
        return;
      }
      if (!response.ok) throw new Error();
      record.revision = (await response.json()).revision;
      feedback.textContent = "已儲存。";
    } catch {
      feedback.textContent = "無法儲存，請確認登入權限或稍後再試。";
    } finally {
      save.disabled = false;
    }
  });
  article.append(notificationPanel(record, controls, save), crmPanel(record, crmEnabled), form);
  return article;
}

async function load(offset, query) {
  const version = ++requestVersion;
  const append = offset > 0;
  const params = new URLSearchParams(query);
  params.set("offset", offset);
  nextOffset = null;
  more.hidden = true;
  more.textContent = "載入更多";
  results.setAttribute("aria-busy", "true");
  if (!append) results.replaceChildren();
  message.textContent = append ? "正在載入更多合作紀錄…" : "正在搜尋合作紀錄…";
  try {
    const response = await fetch(endpoint + "?" + params);
    if (response.redirected || response.status === 401 || response.status === 403 || response.status === 423) {
      throw new Error("ACCESS_REQUIRED");
    }
    if (!response.ok) throw new Error(String(response.status));
    const page = await response.json();
    if (version !== requestVersion) return;
    if (!Array.isArray(page.inquiries) || (page.nextOffset !== null &&
      (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset))) throw new Error("INVALID_PAGE");
    const cards = page.inquiries.map(record => card(record, page.notificationControls ?? {}, page.crmDeliveryEnabled === true));
    results.append(...cards);
    nextOffset = page.nextOffset;
    more.hidden = nextOffset === null;
    const count = results.childElementCount;
    message.textContent = count ? "已顯示 " + count + " 筆合作紀錄。" : "沒有符合條件的合作紀錄。";
  } catch (error) {
    if (version !== requestVersion) return;
    if (error.message === "ACCESS_REQUIRED") {
      results.replaceChildren();
      message.textContent = "請登入具備商家合作管理權限的帳號。";
    } else if (append) {
      nextOffset = offset;
      more.textContent = "重試載入";
      more.hidden = false;
      message.textContent = "後續紀錄暫時無法載入，已顯示的紀錄保留。";
    } else {
      message.textContent = "目前無法讀取合作紀錄，請重試搜尋。";
    }
  } finally {
    if (version === requestVersion) results.setAttribute("aria-busy", "false");
  }
}

options(filter);
search.addEventListener("submit", event => {
  event.preventDefault();
  activeQuery = new URLSearchParams({ q: document.querySelector("#keyword").value.trim(), status: filter.value }).toString();
  void load(0, activeQuery);
});
more.addEventListener("click", () => { if (nextOffset !== null) void load(nextOffset, activeQuery); });
void load(0, activeQuery);
