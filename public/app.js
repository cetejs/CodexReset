const token = new URLSearchParams(location.hash.slice(1)).get("access_token");
const apiBaseUrl = globalThis.__CODEX_RESET_API_BASE__ ?? "";
const requestedTheme = new URLSearchParams(location.search).get("theme");
document.documentElement.dataset.theme = requestedTheme === "light" ? "light" : "dark";
if (token && location.protocol !== "blob:") {
  history.replaceState(null, "", location.href.split("#")[0]);
}

const $ = (selector) => document.querySelector(selector);
const formatDate = (value, withTime = true) => {
  if (!value) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
  }).format(new Date(value));
};
const minutes = (value) => value == null ? "—" : `${Math.round(Math.abs(value))} 分钟`;
const settingsDialog = $("#settings-dialog");
const settingsForm = $("#settings-form");
const tokenInput = $("#x-token");
const credentialState = $("#credential-state");
const credentialStateRow = credentialState.parentElement;
const settingsMessage = $("#settings-message");
const saveTokenButton = $("#save-token");
const clearTokenButton = $("#clear-token");
const refreshSourceButton = $("#refresh-source");
const backfillSourceButton = $("#backfill-source");
const diagnosticsButton = $("#run-diagnostics");
const refreshDashboardButton = $("#refresh-dashboard");
const connectBrowserButton = $("#connect-browser");
const browserState = $("#browser-state");
const personalResetButton = $("#confirm-personal-reset");
const personalMessage = $("#personal-message");
const reviewLabelNames = {
  rumored: "待确认",
  announced: "已预告",
  scheduled: "已定时",
  propagating: "传播中",
  confirmed: "已确认",
  cancelled: "已取消",
  issue: "问题说明",
  irrelevant: "无关",
};

async function api(path, options = {}) {
  const requestOptions = {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  };
  const bridged = globalThis.__CODEX_RESET_API_BRIDGE__
    ? await globalThis.__CODEX_RESET_API_BRIDGE__(path, requestOptions)
    : null;
  const response = bridged ?? await fetch(`${apiBaseUrl}${path}`, requestOptions);
  const payload = bridged
    ? (() => { try { return JSON.parse(response.bodyText); } catch { return {}; } })()
    : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? `请求失败 (${response.status})`);
  return payload;
}

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", async () => {
    document.querySelectorAll(".tab").forEach((item) => {
      const active = item === tab;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".panel").forEach((panel) => panel.classList.remove("is-active"));
    $(`#panel-${tab.dataset.tab}`).classList.add("is-active");
    if (tab.dataset.tab === "review") {
      await loadReviews();
    }
  });
}

function render(data) {
  $("#source-state").classList.add("is-ready");
  const sourceMessage = data.source.mode === "x_api" || data.source.mode === "browser"
    ? data.source.mode === "browser" ? " 浏览器数据已刷新" : " Tibo 数据已刷新"
    : data.source.mode === "degraded" ? " 刷新失败，使用本地数据" : " 本地审核数据";
  $("#source-state").lastChild.textContent = sourceMessage;
  $("#generated-at").textContent = `更新 ${formatDate(data.generatedAt)}`;
  $("#current-title").textContent = data.current.headline;
  $("#current-detail").textContent = data.current.detail;
  const hasWindow = Boolean(data.current.earliestAt && data.current.latestAt);
  $("#current-status").textContent = data.current.state === "active_window"
    ? `活动窗口 · ${Math.round(data.current.confidence * 100)}%`
    : data.current.state === "window_elapsed" ? "等待结果确认" : "等待新信号";
  $("#interval-start").textContent = hasWindow ? `最早 ${formatDate(data.current.earliestAt)}` : "已确认";
  $("#interval-end").textContent = hasWindow ? `最晚 ${formatDate(data.current.latestAt)}` : "未来";
  $("#interval-note").textContent = hasWindow
    ? `${data.current.evidenceCount} 条证据 · ${data.current.algorithmVersion}`
    : "没有活动区间时，不显示伪造的倒计时。";
  $(".track").classList.toggle("has-window", hasWindow);
  $("#last-confirmed").textContent = formatDate(data.current.lastConfirmedAt);
  $("#source-count").textContent = `${data.source.postCount} 条 / ${data.source.eventCount} 事件`;
  const pendingReviews = data.source.pendingReviewCount ?? 0;
  $("#review-badge").textContent = pendingReviews;
  $("#review-badge").hidden = pendingReviews === 0;
  $("#event-count").textContent = data.history.length;
  const personal = data.personal ?? { observationCount: 0, observations: [] };
  $("#personal-count").textContent = personal.observationCount;
  $("#personal-summary").textContent = personal.observationCount
    ? `已记录 ${personal.observationCount} 次，最近 ${formatDate(personal.observations[0]?.observedAt)}`
    : "尚未记录个人重置";
  $("#personal-list").replaceChildren(...personal.observations.map((observation) => {
    const record = document.createElement("article");
    record.className = "personal-record";
    const title = document.createElement("strong");
    title.textContent = "额度重置已确认";
    const time = document.createElement("time");
    time.dateTime = observation.observedAt;
    time.textContent = formatDate(observation.observedAt);
    record.append(title, time);
    return record;
  }));
  $("#personal-empty").hidden = personal.observationCount > 0;
  $("#timeline").replaceChildren(...data.history.map((event) => {
    const article = document.createElement("article");
    article.className = "event";
    const evidenceId = `evidence-${event.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "event-toggle";
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", evidenceId);
    const time = document.createElement("time");
    time.dateTime = event.confirmedAt ?? event.lastSeenAt;
    time.textContent = formatDate(event.confirmedAt ?? event.lastSeenAt);
    const marker = document.createElement("span");
    marker.className = "event-marker";
    marker.append(document.createElement("i"));
    const content = document.createElement("span");
    content.className = "event-summary";
    const title = document.createElement("strong");
    title.textContent = event.confirmedAt ? "重置已确认" : "事件待确认";
    const detail = document.createElement("span");
    detail.textContent = `${event.labels.join(" · ")} · ${event.evidenceCount} 条证据`;
    const chevron = document.createElement("i");
    chevron.className = "event-chevron";
    chevron.setAttribute("aria-hidden", "true");
    content.append(title, detail, chevron);
    toggle.append(time, marker, content);

    const evidencePanel = document.createElement("div");
    evidencePanel.className = "event-evidence";
    evidencePanel.id = evidenceId;
    evidencePanel.hidden = true;
    const list = document.createElement("ol");
    list.className = "evidence-list";
    for (const evidence of event.evidence) {
      const item = document.createElement("li");
      item.className = "evidence-item";
      const meta = document.createElement("div");
      meta.className = "evidence-meta";
      const label = document.createElement("span");
      label.textContent = evidence.label;
      const evidenceTime = document.createElement("time");
      evidenceTime.dateTime = evidence.publishedAt;
      evidenceTime.textContent = formatDate(evidence.publishedAt);
      meta.append(label, evidenceTime);
      const quote = document.createElement("blockquote");
      quote.textContent = evidence.text;
      item.append(meta, quote);
      if (typeof evidence.url === "string" && evidence.url.startsWith("https://x.com/")) {
        const link = document.createElement("a");
        link.href = evidence.url;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = "在 X 查看原帖 ↗";
        item.append(link);
      }
      list.append(item);
    }
    evidencePanel.append(list);
    toggle.addEventListener("click", () => {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", String(!expanded));
      evidencePanel.hidden = expanded;
    });
    article.append(toggle, evidencePanel);
    return article;
  }));

  const accuracy = data.accuracy;
  $("#sample-count").textContent = accuracy.sampleCount;
  $("#sample-meter").style.width = `${Math.min(accuracy.sampleCount / data.evidencePolicy.minimumSamples * 100, 100)}%`;
  $("#accuracy-state").textContent = accuracy.evidenceStatus === "eligible" ? "指标可用" : "证据不足";
  $("#accuracy-note").textContent = data.evidencePolicy.note;
  $("#coverage").textContent = accuracy.intervalCoverage == null ? "—" : `${Math.round(accuracy.intervalCoverage * 100)}%`;
  $("#median-error").textContent = minutes(accuracy.medianAbsoluteErrorMinutes);
  $("#interval-width").textContent = minutes(accuracy.meanIntervalWidthMinutes);
  $("#bias").textContent = accuracy.meanSignedBiasMinutes == null ? "—" : `${accuracy.meanSignedBiasMinutes < 0 ? "提前 " : "滞后 "}${minutes(accuracy.meanSignedBiasMinutes)}`;
  $("#calibration").textContent = accuracy.meanConfidenceError == null
    ? "样本不足"
    : `${Math.round(accuracy.meanConfidenceError * 100)}%`;
  $("#baseline-coverage").textContent = data.baselineAccuracy.intervalCoverage == null
    ? "—"
    : `${Math.round(data.baselineAccuracy.intervalCoverage * 100)}%`;
  $("#personal-accuracy-samples").textContent = `${personal.accuracy?.sampleCount ?? 0} / ${data.evidencePolicy.minimumSamples}`;
  $("#personal-accuracy-note").textContent = personal.accuracy?.evidenceStatus === "eligible"
    ? "个人预测指标已达到最低样本要求。"
    : "个人预测样本不足；个人重置记录不会与全球事件混合。";
}

function createReviewCard(item) {
  const card = document.createElement("article");
  card.className = "review-card";
  const meta = document.createElement("div");
  meta.className = "review-meta";
  const author = document.createElement("span");
  author.textContent = `@${item.authorHandle}`;
  const confidence = document.createElement("span");
  confidence.className = "confidence";
  confidence.textContent = `置信度 ${Math.round(item.confidence * 100)}%`;
  const published = document.createElement("time");
  published.dateTime = item.publishedAt;
  published.textContent = formatDate(item.publishedAt);
  meta.append(author, confidence, published);

  const text = document.createElement("p");
  text.className = "review-text";
  text.textContent = item.text;
  const reason = document.createElement("p");
  reason.className = "review-reason";
  reason.textContent = `判断依据：${item.reason}`;

  const fields = document.createElement("div");
  fields.className = "review-fields";
  const label = document.createElement("select");
  label.className = "select-field";
  label.setAttribute("aria-label", "证据标签");
  for (const [value, name] of Object.entries(reviewLabelNames)) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = name;
    option.selected = value === item.suggestedLabel;
    label.append(option);
  }
  const eventId = document.createElement("input");
  eventId.className = "text-field review-event-field";
  eventId.value = item.suggestedEventId;
  eventId.setAttribute("aria-label", "事件编号");
  fields.append(label, eventId);

  const actions = document.createElement("div");
  actions.className = "review-actions";
  if (typeof item.url === "string" && item.url.startsWith("https://x.com/")) {
    const link = document.createElement("a");
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = "查看原帖 ↗";
    actions.append(link);
  } else {
    actions.append(document.createElement("span"));
  }
  const reject = document.createElement("button");
  reject.type = "button";
  reject.className = "button button-reject";
  reject.textContent = "拒绝";
  const approve = document.createElement("button");
  approve.type = "button";
  approve.className = "button button-approve";
  approve.textContent = "批准";
  actions.append(reject, approve);

  const review = async (decision) => {
    reject.disabled = true;
    approve.disabled = true;
    try {
      await api(`/api/reviews/${encodeURIComponent(item.postId)}`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          label: label.value,
          eventId: eventId.value.trim(),
        }),
      });
      await Promise.all([load(), loadReviews()]);
    } catch (error) {
      reason.textContent = error.message;
      reason.style.color = "var(--danger)";
      reject.disabled = false;
      approve.disabled = false;
    }
  };
  reject.addEventListener("click", () => review("rejected"));
  approve.addEventListener("click", () => review("approved"));
  card.append(meta, text, reason, fields, actions);
  return card;
}

async function loadReviews() {
  const reviewList = $("#review-list");
  const reviewEmpty = $("#review-empty");
  try {
    const payload = await api("/api/reviews");
    $("#review-count").textContent = payload.items.length;
    reviewList.replaceChildren(...payload.items.map(createReviewCard));
    reviewEmpty.hidden = payload.items.length > 0;
  } catch (error) {
    reviewList.replaceChildren();
    reviewEmpty.hidden = false;
    reviewEmpty.querySelector("h3").textContent = "无法读取审核队列";
    reviewEmpty.querySelector("p").textContent = error.message;
  }
}

async function load() {
  if (!token) throw new Error("入口令牌缺失，请从 Codex 内置入口打开。");
  $("#error-state").hidden = true;
  render(await api("/api/dashboard"));
}

function showLoadError(error) {
  document.querySelectorAll(".panel").forEach((panel) => panel.classList.remove("is-active"));
  $("#error-state").hidden = false;
  $("#error-message").textContent = error.message;
  $("#source-state").lastChild.textContent = " 读取失败";
}

refreshDashboardButton.addEventListener("click", async () => {
  const sourceState = $("#source-state");
  refreshDashboardButton.disabled = true;
  try {
    const settings = await api("/api/settings");
    if (!settings.xApi.configured && !settings.browser.authenticated) {
      await api("/api/browser/connect", { method: "POST" });
      sourceState.lastChild.textContent = " 请在 Chrome 登录后再次刷新";
      return;
    }
    refreshDashboardButton.classList.add("is-refreshing");
    sourceState.classList.remove("is-ready", "is-error");
    sourceState.lastChild.textContent = " 正在增量抓取…";
    sourceState.removeAttribute("title");
    const result = await api(
      settings.xApi.configured ? "/api/refresh" : "/api/browser/refresh",
      { method: "POST" },
    );
    await load();
    if ($("#panel-review").classList.contains("is-active")) await loadReviews();
    const inserted = result.inserted ?? 0;
    sourceState.lastChild.textContent = inserted > 0 ? ` 新增 ${inserted} 条发言` : " 已是最新";
  } catch (error) {
    if (error.message.includes("not configured")) {
      await load().catch(showLoadError);
    } else {
      sourceState.classList.add("is-error");
      sourceState.lastChild.textContent = " 增量抓取失败";
      sourceState.title = error.message;
    }
  } finally {
    refreshDashboardButton.disabled = false;
    refreshDashboardButton.classList.remove("is-refreshing");
  }
});

let openRefreshPromise = null;
window.addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type !== "codex-reset:opened" || openRefreshPromise) return;
  openRefreshPromise = load()
    .catch(showLoadError)
    .finally(() => { openRefreshPromise = null; });
});

function setSettingsBusy(busy) {
  saveTokenButton.disabled = busy;
  clearTokenButton.disabled = busy;
  refreshSourceButton.disabled = busy || refreshSourceButton.dataset.configured !== "true";
  backfillSourceButton.disabled = busy || refreshSourceButton.dataset.configured !== "true";
  diagnosticsButton.disabled = busy;
  connectBrowserButton.disabled = busy;
  tokenInput.disabled = busy || tokenInput.dataset.managedBy === "environment";
}

function showSettingsMessage(message, isError = false) {
  settingsMessage.textContent = message;
  settingsMessage.classList.toggle("is-error", isError);
}

async function loadSettings() {
  setSettingsBusy(true);
  showSettingsMessage("");
  try {
    const settings = await api("/api/settings");
    const configured = settings.xApi.configured;
    const managedBy = settings.xApi.managedBy;
    const browser = settings.browser;
    tokenInput.value = "";
    tokenInput.dataset.managedBy = managedBy;
    tokenInput.placeholder = configured ? "已安全保存；输入新值可替换" : "粘贴 X API Bearer Token";
    credentialStateRow.classList.toggle("is-configured", configured);
    credentialStateRow.classList.toggle("is-error", Boolean(settings.source.error));
    credentialState.textContent = managedBy === "environment"
      ? "由环境变量管理"
      : configured ? "已通过 Windows DPAPI 加密保存" : "尚未配置，当前使用本地审核数据";
    clearTokenButton.hidden = !configured || managedBy === "environment";
    saveTokenButton.hidden = managedBy === "environment";
    refreshSourceButton.dataset.configured = String(configured);
    browserState.textContent = browser.authenticated
      ? "已登录，可自动读取 Tibo 可见帖子"
      : browser.connected ? "等待在 Chrome 中完成登录" : "尚未连接";
    connectBrowserButton.textContent = browser.connected ? "打开登录窗口" : "连接 Chrome";
    if (settings.source.error) showSettingsMessage(settings.source.error, true);
  } finally {
    setSettingsBusy(false);
  }
}

connectBrowserButton.addEventListener("click", async () => {
  setSettingsBusy(true);
  showSettingsMessage("正在打开专用 Chrome 窗口…");
  try {
    const result = await api("/api/browser/connect", { method: "POST" });
    browserState.textContent = result.browser.authenticated
      ? "已登录，可自动读取 Tibo 可见帖子"
      : "请在 Chrome 中登录 X，完成后返回并点击刷新";
    showSettingsMessage("浏览器窗口已打开。登录信息仅保存在该 Chrome 配置中。");
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

$("#settings-button").addEventListener("click", async () => {
  if (!token) return;
  settingsDialog.showModal();
  try {
    await loadSettings();
    tokenInput.focus();
  } catch (error) {
    showSettingsMessage(error.message, true);
  }
});

$("#settings-close").addEventListener("click", () => settingsDialog.close());
settingsDialog.addEventListener("click", (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});

settingsForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const candidate = tokenInput.value.trim();
  if (!candidate) return showSettingsMessage("请输入 X API Bearer Token。", true);
  setSettingsBusy(true);
  showSettingsMessage("正在验证并安全保存…");
  try {
    await api("/api/settings/x-token", {
      method: "PUT",
      body: JSON.stringify({ token: candidate }),
    });
    tokenInput.value = "";
    showSettingsMessage("已保存，Tibo 数据已刷新。");
    await load();
    await loadSettings();
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

clearTokenButton.addEventListener("click", async () => {
  if (clearTokenButton.dataset.confirm !== "true") {
    clearTokenButton.dataset.confirm = "true";
    clearTokenButton.classList.add("is-confirming");
    clearTokenButton.textContent = "再次点击清除";
    setTimeout(() => {
      clearTokenButton.dataset.confirm = "false";
      clearTokenButton.classList.remove("is-confirming");
      clearTokenButton.textContent = "清除凭据";
    }, 4_000);
    return;
  }
  setSettingsBusy(true);
  try {
    await api("/api/settings/x-token", { method: "DELETE" });
    clearTokenButton.dataset.confirm = "false";
    clearTokenButton.classList.remove("is-confirming");
    clearTokenButton.textContent = "清除凭据";
    await load();
    await loadSettings();
    showSettingsMessage("凭据已清除，已切换到本地审核数据。");
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

refreshSourceButton.addEventListener("click", async () => {
  setSettingsBusy(true);
  showSettingsMessage("正在刷新 Tibo 数据…");
  try {
    await api("/api/refresh", { method: "POST" });
    await load();
    await loadSettings();
    showSettingsMessage("刷新完成。");
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

backfillSourceButton.addEventListener("click", async () => {
  setSettingsBusy(true);
  showSettingsMessage("正在分页补抓 Tibo 历史发言…");
  try {
    const result = await api("/api/backfill", { method: "POST" });
    await Promise.all([load(), loadSettings()]);
    showSettingsMessage(`补抓完成，新增 ${result.inserted} 条候选发言。`);
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

diagnosticsButton.addEventListener("click", async () => {
  setSettingsBusy(true);
  try {
    const result = await api("/api/diagnostics");
    const db = result.database;
    showSettingsMessage(`诊断正常：${db.postCount} 条发言、${db.eventCount} 个事件、${db.pendingReviewCount} 条待审核。`);
  } catch (error) {
    showSettingsMessage(error.message, true);
  } finally {
    setSettingsBusy(false);
  }
});

personalResetButton.addEventListener("click", async () => {
  if (personalResetButton.dataset.confirm !== "true") {
    personalResetButton.dataset.confirm = "true";
    personalResetButton.textContent = "再次点击确认";
    personalMessage.textContent = "只记录你当前账户实际观察到的重置时间。";
    setTimeout(() => {
      personalResetButton.dataset.confirm = "false";
      personalResetButton.textContent = "我的额度已重置";
      personalMessage.textContent = "";
    }, 5_000);
    return;
  }
  personalResetButton.disabled = true;
  try {
    await api("/api/observations", {
      method: "POST",
      body: JSON.stringify({ observedAt: new Date().toISOString() }),
    });
    personalResetButton.dataset.confirm = "false";
    personalResetButton.textContent = "我的额度已重置";
    personalMessage.classList.remove("is-error");
    personalMessage.textContent = "个人重置时间已保存。";
    await load();
  } catch (error) {
    personalMessage.classList.add("is-error");
    personalMessage.textContent = error.message;
  } finally {
    personalResetButton.disabled = false;
  }
});

load().catch(showLoadError);
