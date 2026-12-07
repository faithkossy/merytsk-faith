
(function () {
"use strict";

const ROOT_ID = "merrytask-earn-page";

if (window.MerrytaskEarnV1 || window.MerrytaskEarnCoreV1) return;

const root = document.getElementById(ROOT_ID);

if (!root) {
  console.error("[MERRYTASK] Earn page root not found.");
  return;
}

const KEY = {
  PACKAGE: "merrytask_active_package_v1",
  BALANCE: "merrytask_earn_balance_v1",
  TRANSACTIONS: "merrytask_earn_transactions_v1",
  USAGE: "merrytask_earn_daily_usage_v1",
  TASKS: "merrytask_recommendation_tasks_v1",
  TASKS_DATE: "merrytask_recommendation_tasks_date_v1",
  TASKS_LAST_ATTEMPT: "merrytask_recommendation_tasks_attempt_v1",
  NAME: "merrytask_user_name_v1",
  SUBMISSIONS: "merrytask_upload_submissions_v1",
  ACCOUNT: "merrytask_demo_account_v1",
  THEME: "merrytask_app_theme_v1",
  PENDING: "merrytask_earn_pending_v1"
};

const UPLOAD_REWARD = 1090;
const DEFAULT_RECOMMENDATION_REWARD = 1050;
const TIME_ZONE = "Africa/Lagos";

const RECOMMENDATION_API =
  "https://merytsk-faith.vercel.app/api/recommendation-tasks";

const EARNINGS_API =
  "https://merytsk-faith.vercel.app/api/earnings";

const PACKAGES = {
  creator: { upload: 6, recommend: 8 },
  master: { upload: 5, recommend: 4 },
  director: { upload: 3, recommend: 2 },
  novice: { upload: 2, recommend: 1 },
  trial: { upload: 1, recommend: 0 }
};

const $ = id => root.querySelector("#" + id);

const money = amount =>
  "₦" + Number(amount || 0).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

function read(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch (_) {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error("[MERRYTASK STORAGE]", error);
    return false;
  }
}

/* ACCOUNT */

function getAccount() {
  try {
    const signup = window.MerrytaskSignupCoreV1;

    if (signup && typeof signup.getSaved === "function") {
      const account = signup.getSaved();
      if (account && account.email) return account;
    }

    const dashboard = window.MerrytaskDashboardV1;

    if (dashboard && typeof dashboard.getAccount === "function") {
      const account = dashboard.getAccount();
      if (account && account.email) return account;
    }

    const account = read(KEY.ACCOUNT, {});
    return account && typeof account === "object" ? account : {};

  } catch (_) {
    return read(KEY.ACCOUNT, {}) || {};
  }
}

function getAccountKey() {
  const email = String(getAccount().email || "")
    .trim()
    .toLowerCase();

  return email
    ? email.replace(/[^a-z0-9]/g, "_")
    : "guest";
}

function getUserName() {
  const account = getAccount();

  const username = String(account.username || "").trim();

  const fullName = String(
    account.fullName ||
    [account.firstName, account.lastName].filter(Boolean).join(" ")
  ).trim();

  const savedName = String(
    localStorage.getItem(KEY.NAME) || ""
  ).trim();

  const emailName = String(account.email || "").split("@")[0];

  return username || fullName || savedName || emailName || "User";
}

/* ACCOUNT-SPECIFIC STORAGE */

function getEarnStorageKeys() {
  const accountKey = getAccountKey();

  return {
    balance: KEY.BALANCE + "_" + accountKey,
    transactions: KEY.TRANSACTIONS + "_" + accountKey,
    usage: KEY.USAGE + "_" + accountKey,
    pending: KEY.PENDING + "_" + accountKey
  };
}

/* AUTHENTICATION */

function getSessionToken() {
  const dashboard = window.MerrytaskDashboardV1;
  const core = window.MerrytaskDashboardCoreV1;

  try {
    if (dashboard && typeof dashboard.getToken === "function") {
      const token = dashboard.getToken();
      if (token) return String(token);
    }

    if (core && typeof core.getToken === "function") {
      const token = core.getToken();
      if (token) return String(token);
    }
  } catch (_) {}

  try {
    const saved = localStorage.getItem(
      "merrytask_session_token_v1"
    );

    if (!saved) return "";

    let parsed = saved;

    try {
      parsed = JSON.parse(saved);
    } catch (_) {}

    if (typeof parsed === "string") return parsed;

    if (parsed && typeof parsed === "object") {
      return String(
        parsed.token ||
        parsed.accessToken ||
        parsed.sessionToken ||
        ""
      );
    }
  } catch (_) {}

  return "";
}

/* PACKAGE */

function getPackage() {
  let value = localStorage.getItem(KEY.PACKAGE) || "Trial";

  try {
    const parsed = JSON.parse(value);

    if (parsed && typeof parsed === "object") {
      value = parsed.name || parsed.package || parsed.plan || "Trial";
    } else {
      value = parsed;
    }
  } catch (_) {}

  const normalized = String(value).toLowerCase().trim();

  return PACKAGES[normalized] ? normalized : "trial";
}

/* DATE */

function getDayKey() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const result = {};

  parts.forEach(part => {
    result[part.type] = part.value;
  });

  return result.year + "-" + result.month + "-" + result.day;
}

/* DAILY USAGE */

function getUsage() {
  const keys = getEarnStorageKeys();
  let usage = read(keys.usage, {});
  const today = getDayKey();

  if (!usage || usage.date !== today) {
    usage = {
      date: today,
      uploads: 0,
      recommendations: []
    };

    write(keys.usage, usage);
  }

  if (!Array.isArray(usage.recommendations)) {
    usage.recommendations = [];
  }

  return usage;
}

/* EARNINGS */

function getBalance() {
  const keys = getEarnStorageKeys();
  const core = window.MerrytaskDashboardCoreV1;

  const dashboardStorage = core && core.getStorage
    ? core.getStorage()
    : null;

  let value;

  if (dashboardStorage && dashboardStorage.earnings) {
    value = Number(
      localStorage.getItem(dashboardStorage.earnings)
    );
  }

  if (!Number.isFinite(value) || value < 0) {
    value = Number(localStorage.getItem(keys.balance));
  }

  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function getTransactions() {
  const keys = getEarnStorageKeys();
  const items = read(keys.transactions, []);

  return Array.isArray(items) ? items : [];
}

/* PENDING BACKEND TRANSACTIONS */

function getPendingTransactions() {
  const keys = getEarnStorageKeys();
  const items = read(keys.pending, []);

  return Array.isArray(items) ? items : [];
}

function savePendingTransactions(items) {
  const keys = getEarnStorageKeys();
  return write(keys.pending, items);
}

let pendingSyncPromise = null;

async function submitEarningToBackend(transaction) {
  const token = getSessionToken();

  if (!token) {
    throw new Error("Session token is unavailable.");
  }

  const response = await fetch(EARNINGS_API, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer " + token
    },
    body: JSON.stringify({
      id: transaction.id,
      reference: transaction.reference,
      title: transaction.title,
      type: transaction.type,
      amount: transaction.amount
    })
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok || result.success !== true) {
    throw new Error(
      result.message || "Unable to save earning transaction."
    );
  }

  return result;
}

async function syncPendingEarnings() {
  if (pendingSyncPromise) return pendingSyncPromise;

  pendingSyncPromise = (async function () {
    const keys = getEarnStorageKeys();
    const pending = getPendingTransactions();

    if (!pending.length) return true;

    const remaining = [];

    for (const transaction of pending) {
      try {
        await submitEarningToBackend(transaction);
      } catch (error) {
        console.error(
          "[MERRYTASK EARNINGS BACKEND]",
          error
        );

        remaining.push(transaction);
      }
    }

    savePendingTransactions(remaining);

    return remaining.length === 0;
  })();

  try {
    return await pendingSyncPromise;
  } finally {
    pendingSyncPromise = null;
  }
}

function queueBackendEarning(transaction) {
  const pending = getPendingTransactions();

  if (
    pending.some(item =>
      item.id === transaction.id ||
      item.reference === transaction.reference
    )
  ) {
    return;
  }

  pending.push(transaction);

  if (!savePendingTransactions(pending)) {
    console.error(
      "[MERRYTASK] Could not save pending earning."
    );
    return;
  }

  syncPendingEarnings();
}

/* RECOMMENDATION TASKS */

function getTasks() {
  const today = getDayKey();
  const savedDate = localStorage.getItem(KEY.TASKS_DATE);

  if (savedDate !== today) return [];

  const tasks = read(KEY.TASKS, []);

  return Array.isArray(tasks)
    ? tasks.filter(task => task && task.active !== false)
    : [];
}

/* DAILY BACKEND FETCH — MAXIMUM 3 ATTEMPTS */

let recommendationFetchPromise = null;

async function fetchRecommendationTasks() {
  const today = getDayKey();

  const savedDate = localStorage.getItem(KEY.TASKS_DATE);
  const cachedTasks = read(KEY.TASKS, []);

  if (
    savedDate === today &&
    Array.isArray(cachedTasks) &&
    cachedTasks.length === 8
  ) {
    return true;
  }

  let attemptData = read(KEY.TASKS_LAST_ATTEMPT, {
    date: today,
    count: 0
  });

  if (
    !attemptData ||
    attemptData.date !== today ||
    !Number.isFinite(Number(attemptData.count))
  ) {
    attemptData = { date: today, count: 0 };
  }

  if (Number(attemptData.count) >= 3) return false;

  if (recommendationFetchPromise) {
    return recommendationFetchPromise;
  }

  recommendationFetchPromise = (async function () {
    try {
      attemptData.count = Number(attemptData.count) + 1;

      if (!write(KEY.TASKS_LAST_ATTEMPT, attemptData)) {
        throw new Error(
          "Unable to save recommendation attempt count."
        );
      }

      const response = await fetch(RECOMMENDATION_API, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });

      if (!response.ok) {
        throw new Error("Unable to fetch recommendation tasks.");
      }

      const result = await response.json();

      if (
        result.success !== true ||
        !Array.isArray(result.tasks) ||
        result.tasks.length !== 8
      ) {
        throw new Error(
          "Invalid recommendation task response."
        );
      }

      const validTasks = result.tasks.every(task =>
        task &&
        task.id &&
        task.productA &&
        task.productB &&
        task.productA.name &&
        task.productB.name &&
        task.productA.image &&
        task.productB.image
      );

      if (!validTasks) {
        throw new Error(
          "Some recommendation products are incomplete."
        );
      }

      if (!write(KEY.TASKS, result.tasks)) {
        throw new Error(
          "Unable to save recommendation tasks."
        );
      }

      localStorage.setItem(KEY.TASKS_DATE, today);

      window.dispatchEvent(new CustomEvent(
        "merrytask:recommendation-tasks-updated",
        {
          detail: {
            date: today,
            tasks: result.tasks
          }
        }
      ));

      return true;

    } catch (error) {
      console.error(
        "[MERRYTASK DAILY RECOMMENDATIONS]",
        error
      );

      return false;

    } finally {
      recommendationFetchPromise = null;
    }
  })();

  return recommendationFetchPromise;
}

/* DISPLAY */

function updateBalanceDisplay() {
  const amount = $("me-balance-amount");
  const username = $("me-username");

  if (amount) amount.textContent = money(getBalance());
  if (username) username.textContent = getUserName();
}

function getDateLabel(timestamp) {
  const date = new Date(timestamp);

  const dateText = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    day: "2-digit",
    month: "short"
  }).format(date);

  const timeText = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).format(date);

  return dateText + " • " + timeText;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function renderTransactions() {
  const container = $("me-transactions");
  const viewAll = $("me-view-all");

  if (!container || !viewAll) return;

  const transactions = getTransactions();
  const expanded = container.dataset.expanded === "true";

  const visible = expanded
    ? transactions.slice(0, 6)
    : transactions.slice(0, 1);

  viewAll.hidden = transactions.length <= 1;
  viewAll.textContent = expanded ? "Show Less" : "View All";

  if (!visible.length) {
    container.innerHTML =
      '<div class="me-empty-transactions">No earnings yet. Complete a task to get started.</div>';
    return;
  }

  container.innerHTML = visible.map(item => {
    const icon = item.type === "upload" ? "📸" : "🛍️";

    return `
      <div class="me-transaction">
        <div class="me-transaction-icon">${icon}</div>
        <div class="me-transaction-copy">
          <strong>${escapeHTML(item.title || "Task completed")}</strong>
          <span>${getDateLabel(item.timestamp)}</span>
        </div>
        <div class="me-transaction-amount">+${money(item.amount)}</div>
      </div>
    `;
  }).join("");
}

/* DAILY PACKAGE COMPLETION */

function dailyTasksCompleted() {
  const usage = getUsage();
  const limits = PACKAGES[getPackage()];

  return (
    usage.uploads >= limits.upload &&
    usage.recommendations.length >= limits.recommend
  );
}

/*
 * Earnings are now recorded through /api/earnings.
 * Do not send earning credits to the old balance endpoint.
 */

async function syncIfDailyTasksComplete() {
  if (!dailyTasksCompleted()) return false;

  return syncPendingEarnings();
}

/* TRANSACTION ID */

function createEarningId(type) {
  return (
    "earn_" +
    String(type || "task").replace(/[^a-zA-Z0-9_-]/g, "") +
    "_" +
    Date.now() +
    "_" +
    Math.random().toString(36).slice(2, 12)
  );
}

/* CREDIT EARNINGS AND RECORD INDIVIDUAL BACKEND TRANSACTION */

function award(amount, title, type, reference) {
  amount = Number(amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    return false;
  }

  const account = getAccount();
  const dashboard = window.MerrytaskDashboardV1;
  const core = window.MerrytaskDashboardCoreV1;

  if (
    !account.email ||
    !dashboard ||
    !core ||
    typeof core.getStorage !== "function" ||
    typeof core.readNumber !== "function" ||
    typeof core.saveNumber !== "function" ||
    typeof dashboard.isActivated !== "function" ||
    !dashboard.isActivated()
  ) {
    console.warn(
      "[MERRYTASK] Cannot award: account is not ready."
    );

    return false;
  }

  const keys = getEarnStorageKeys();
  const storage = core.getStorage();

  if (!storage || !storage.balance || !storage.earnings) {
    console.warn(
      "[MERRYTASK] Balance storage is unavailable."
    );

    return false;
  }

  const transactions = getTransactions();

  const finalReference = String(
    reference || createEarningId(type)
  );

  if (
    transactions.some(item =>
      item.reference === finalReference
    )
  ) {
    return false;
  }

  const oldDashboardBalance = core.readNumber(storage.balance);
  const oldEarningsBalance = getBalance();

  const transaction = {
    id: createEarningId(type),
    reference: finalReference,
    title: String(title || "Task completed"),
    type: String(type || "task"),
    amount: Math.round(amount),
    timestamp: Date.now()
  };

  const updatedTransactions = [
    transaction,
    ...transactions
  ];

  /*
   * Save the local balance immediately.
   * No old balance event queue is used here.
   */

  try {
    core.saveNumber(
      storage.balance,
      oldDashboardBalance + transaction.amount
    );

    core.saveNumber(
      storage.earnings,
      oldEarningsBalance + transaction.amount
    );

    if (!write(keys.transactions, updatedTransactions)) {
      throw new Error(
        "Could not save earnings transaction history."
      );
    }

  } catch (error) {
    console.error(
      "[MERRYTASK] Local earnings save failed:",
      error
    );

    return false;
  }

  /*
   * Save the transaction for backend submission.
   * The backend independently prevents duplicate IDs/references.
   */

  queueBackendEarning(transaction);

  /* REFRESH DISPLAYS */

  if (typeof core.updateBalanceDisplay === "function") {
    core.updateBalanceDisplay();
  }

  updateBalanceDisplay();
  renderTransactions();

  const detail = {
    amount: transaction.amount,
    title: transaction.title,
    source: transaction.type,
    transaction: transaction,
    balance: oldEarningsBalance + transaction.amount,
    dashboardBalance: oldDashboardBalance + transaction.amount
  };

  window.dispatchEvent(new CustomEvent(
    "merrytask:balance-updated",
    { detail }
  ));

  window.dispatchEvent(new CustomEvent(
    "liora:balance-updated",
    { detail }
  ));

  window.dispatchEvent(new CustomEvent(
    "merrytask:earnings-earned",
    { detail }
  ));

  window.dispatchEvent(new CustomEvent(
    "merrytask:earnings-updated",
    { detail }
  ));

  syncIfDailyTasksComplete();

  return true;
}

/* UPLOAD LIMIT */

function renderUploadLimit() {
  const usage = getUsage();
  const limits = PACKAGES[getPackage()];
  const remaining = Math.max(
    0,
    limits.upload - usage.uploads
  );

  const remainingElement = $("me-upload-remaining");
  const submitButton = $("me-submit-upload");
  const note = $("me-upload-limit-note");

  if (remainingElement) {
    remainingElement.textContent = remaining;
  }

  if (submitButton) {
    submitButton.disabled = remaining <= 0;
  }

  if (note) {
    note.textContent = remaining > 0
      ? remaining + " upload task" +
        (remaining === 1 ? "" : "s") +
        " remaining today"
      : "You have used all your upload tasks for today.";
  }
}

/* RECOMMENDATIONS */

function renderRecommendations() {
  const container = $("me-recommend-list");
  if (!container) return;

  const tasks = getTasks();
  const usage = getUsage();
  const limits = PACKAGES[getPackage()];

  if (!tasks.length) {
    container.innerHTML =
      '<div class="me-no-tasks">Loading today’s recommendation tasks...</div>';
    return;
  }

  container.innerHTML = tasks.map(task => {
    const completed = usage.recommendations.includes(
      String(task.id)
    );

    const exhausted =
      usage.recommendations.length >= limits.recommend;

    const productA = task.productA || {};
    const productB = task.productB || {};

    return `
      <article class="me-recommend-card" data-task-id="${escapeHTML(task.id)}">

        <div class="me-task-status ${completed ? "is-approved" : "is-pending"}">
          ${
            completed
              ? '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="m7.5 12 3 3 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
              : '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v5l3 2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          }
          <span>${completed ? "Approved" : "Pending"}</span>
        </div>

        <div style="display:flex;gap:12px;align-items:center;margin:12px 0;">
          <div style="flex:1;min-width:0;text-align:center;">
            <img
              src="${escapeHTML(productA.image || "")}"
              alt="${escapeHTML(productA.name || "Product")}"
              loading="lazy"
              style="width:100%;height:105px;object-fit:contain;border-radius:10px;background:#f5f5f5;"
            >
            <strong style="display:block;font-size:12px;margin-top:6px;overflow-wrap:anywhere;">
              ${escapeHTML(productA.name || "Product A")}
            </strong>
          </div>

          <div style="font-size:12px;font-weight:800;flex-shrink:0;">VS</div>

          <div style="flex:1;min-width:0;text-align:center;">
            <img
              src="${escapeHTML(productB.image || "")}"
              alt="${escapeHTML(productB.name || "Product")}"
              loading="lazy"
              style="width:100%;height:105px;object-fit:contain;border-radius:10px;background:#f5f5f5;"
            >
            <strong style="display:block;font-size:12px;margin-top:6px;overflow-wrap:anywhere;">
              ${escapeHTML(productB.name || "Product B")}
            </strong>
          </div>
        </div>

        <div class="me-task-copy">
          <strong>${escapeHTML(task.title || "Product recommendation")}</strong>
          <span>Est. ${money(task.amount || DEFAULT_RECOMMENDATION_REWARD)} per task</span>
        </div>

        <button
          class="me-task-action ${completed ? "is-done" : ""}"
          type="button"
          data-me-task="${escapeHTML(task.id)}"
          ${!completed && (exhausted || limits.recommend === 0) ? "disabled" : ""}
        >${completed ? "View Task" : "Complete"}</button>

      </article>
    `;
  }).join("");
}

/* THEME */

function getTheme() {
  const html = document.documentElement;
  const body = document.body;
  const stored = localStorage.getItem(KEY.THEME);

  if (stored === "dark" || stored === "light") return stored;

  const attributes = [
    html.getAttribute("data-merrytask-theme"),
    body.getAttribute("data-merrytask-theme"),
    html.getAttribute("data-liora-theme"),
    body.getAttribute("data-liora-theme")
  ];

  for (const value of attributes) {
    if (value === "dark" || value === "light") return value;
  }

  const dashboardRoot = document.getElementById(
    "merrytask-dashboard"
  );

  if (
    (dashboardRoot && dashboardRoot.classList.contains("ld-dark")) ||
    html.classList.contains("ld-dark") ||
    html.classList.contains("mt-dark") ||
    body.classList.contains("ld-dark") ||
    body.classList.contains("mt-dark") ||
    body.classList.contains("merrytask-dark")
  ) {
    return "dark";
  }

  return "light";
}

function isDarkTheme() {
  return getTheme() === "dark";
}

function syncTheme() {
  const dark = isDarkTheme();

  root.classList.toggle("me-dark", dark);
  root.setAttribute(
    "data-merrytask-theme",
    dark ? "dark" : "light"
  );
}

function setTheme(theme) {
  const selected = theme === "dark" ? "dark" : "light";
  const dashboard = window.MerrytaskDashboardV1;

  if (dashboard && typeof dashboard.applyTheme === "function") {
    dashboard.applyTheme(selected);
  } else {
    localStorage.setItem(KEY.THEME, selected);

    document.documentElement.setAttribute(
      "data-merrytask-theme",
      selected
    );

    document.body.setAttribute(
      "data-merrytask-theme",
      selected
    );

    window.dispatchEvent(new CustomEvent(
      "merrytask:theme-changed",
      { detail: { theme: selected } }
    ));

    window.dispatchEvent(new CustomEvent(
      "liora:theme-changed",
      { detail: { theme: selected } }
    ));
  }

  syncTheme();
}

window.addEventListener("merrytask:theme-changed", syncTheme);
window.addEventListener("liora:theme-changed", syncTheme);

window.addEventListener("storage", function (event) {
  if (
    event.key === KEY.THEME ||
    event.key === "liora_app_theme_v1"
  ) {
    syncTheme();
  }
});

if (window.MutationObserver) {
  const themeObserver = new MutationObserver(syncTheme);

  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [
      "class",
      "data-merrytask-theme",
      "data-liora-theme"
    ]
  });

  if (document.body) {
    themeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: [
        "class",
        "data-merrytask-theme",
        "data-liora-theme"
      ]
    });
  }
}

/* TOAST */

function toast(message) {
  const element = $("me-toast");
  if (!element) return;

  element.textContent = message;
  element.classList.add("is-visible");

  clearTimeout(toast.timer);

  toast.timer = setTimeout(() => {
    element.classList.remove("is-visible");
  }, 2500);
}

/* BACKEND RETRY TRIGGERS */

window.addEventListener("online", syncPendingEarnings);

window.addEventListener("focus", function () {
  syncPendingEarnings();
});

document.addEventListener("visibilitychange", function () {
  if (!document.hidden) {
    syncPendingEarnings();
  }
});

/* INITIALIZE */

syncTheme();
syncPendingEarnings();

window.MerrytaskEarnCoreV1 = {
  root,
  KEY,
  PACKAGES,
  UPLOAD_REWARD,
  DEFAULT_RECOMMENDATION_REWARD,
  TIME_ZONE,
  RECOMMENDATION_API,
  EARNINGS_API,
  $,
  money,
  read,
  write,
  getPackage,
  getDayKey,
  getUsage,
  getBalance,
  getTransactions,
  getTasks,
  fetchRecommendationTasks,
  getAccount,
  getUserName,
  getSessionToken,
  updateBalanceDisplay,
  getDateLabel,
  renderTransactions,
  escapeHTML,
  award,
  renderUploadLimit,
  renderRecommendations,
  dailyTasksCompleted,
  syncIfDailyTasksComplete,
  syncPendingEarnings,
  getPendingTransactions,
  getTheme,
  syncTheme,
  setTheme,
  toast
};

window.dispatchEvent(
  new CustomEvent("merrytask:earn-core-ready")
);

})();
