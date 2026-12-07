
"use strict";

const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../lib/github-storage");

const USERS_FILE = "data/users.json";
const SESSIONS_FILE = "data/sessions.json";
const EARNINGS_FILE = "data/earnings.json";

const WRITE_ATTEMPTS = 5;
const MAX_AMOUNT = 1000000000;

function send(res, status, data) {
  return res.status(status).json(data);
}

function safeArray(value, key) {
  if (Array.isArray(value)) return value;

  return Array.isArray(value && value[key])
    ? value[key]
    : [];
}

function hashToken(token) {
  return crypto.createHash("sha256")
    .update(String(token))
    .digest("hex");
}

function safeCompare(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));

  return first.length === second.length &&
    crypto.timingSafeEqual(first, second);
}

function getToken(req) {
  const authorization = String(
    req.headers.authorization || ""
  );

  const match = authorization.match(/^Bearer\s+(.+)$/i);

  return match ? match[1].trim() : "";
}

function getBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }

  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return {};
}

async function authenticate(req) {
  const token = getToken(req);

  if (!token) return null;

  const tokenHash = hashToken(token);

  const [sessionsResult, usersResult] = await Promise.all([
    readJSON(SESSIONS_FILE, []),
    readJSON(USERS_FILE, { users: [] })
  ]);

  const sessions = safeArray(sessionsResult.data);
  const users = safeArray(usersResult.data, "users");

  const now = Date.now();

  const session = sessions.find(item =>
    item &&
    item.active !== false &&
    item.expiresAt &&
    new Date(item.expiresAt).getTime() > now &&
    safeCompare(item.tokenHash, tokenHash)
  );

  if (!session) return null;

  return users.find(item =>
    item &&
    item.id === session.userId &&
    item.status === "active"
  ) || null;
}

function validateTransaction(body) {
  if (!body || typeof body !== "object") {
    return null;
  }

  const id = String(body.id || "").trim();
  const reference = String(body.reference || "").trim();
  const title = String(body.title || "").trim();
  const type = String(body.type || "").trim();
  const amount = Number(body.amount);

  if (!/^[a-zA-Z0-9_-]{8,160}$/.test(id)) {
    return null;
  }

  if (
    !/^[a-zA-Z0-9_-]{8,200}$/.test(reference)
  ) {
    return null;
  }

  if (!title || title.length > 120) {
    return null;
  }

  if (!/^[a-zA-Z0-9_-]{2,50}$/.test(type)) {
    return null;
  }

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > MAX_AMOUNT
  ) {
    return null;
  }

  return {
    id,
    reference,
    title,
    type,
    amount: Math.round(amount)
  };
}

async function getUserEarnings(userId) {
  const result = await readJSON(EARNINGS_FILE, {
    users: {}
  });

  const data = result.data || {};
  const users = data.users &&
    typeof data.users === "object"
    ? data.users
    : {};

  const account = users[userId] || {};

  return {
    transactions: Array.isArray(account.transactions)
      ? account.transactions
      : [],
    total: Number(account.total) || 0,
    updatedAt: account.updatedAt || null
  };
}

async function recordEarning(userId, earning) {
  for (
    let attempt = 0;
    attempt < WRITE_ATTEMPTS;
    attempt++
  ) {
    const result = await readJSON(EARNINGS_FILE, {
      users: {}
    });

    const data = result.data &&
      typeof result.data === "object"
      ? result.data
      : {};

    if (
      !data.users ||
      typeof data.users !== "object"
    ) {
      data.users = {};
    }

    const account = data.users[userId] &&
      typeof data.users[userId] === "object"
      ? data.users[userId]
      : {};

    if (!Array.isArray(account.transactions)) {
      account.transactions = [];
    }

    account.total = Number(account.total) || 0;

    const existing = account.transactions.find(item =>
      item &&
      (
        item.id === earning.id ||
        item.reference === earning.reference
      )
    );

    if (existing) {
      return {
        recorded: false,
        duplicate: true,
        transaction: existing,
        total: account.total
      };
    }

    const transaction = {
      id: earning.id,
      reference: earning.reference,
      title: earning.title,
      type: earning.type,
      amount: earning.amount,
      createdAt: new Date().toISOString()
    };

    account.transactions.push(transaction);
    account.total += earning.amount;
    account.updatedAt = transaction.createdAt;

    data.users[userId] = account;

    try {
      await writeJSON(
        EARNINGS_FILE,
        data,
        result.sha
      );

      return {
        recorded: true,
        duplicate: false,
        transaction,
        total: account.total
      };

    } catch (error) {
      if (
        error.status !== 409 ||
        attempt === WRITE_ATTEMPTS - 1
      ) {
        throw error;
      }
    }
  }

  const error = new Error("Earnings recording failed.");
  error.status = 503;
  throw error;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");

  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );

  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (!["GET", "POST"].includes(req.method)) {
    return send(res, 405, {
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const user = await authenticate(req);

    if (!user) {
      return send(res, 401, {
        success: false,
        message: "Your session is invalid or expired."
      });
    }

    if (req.method === "GET") {
      const earnings = await getUserEarnings(user.id);

      return send(res, 200, {
        success: true,
        total: earnings.total,
        transactions: earnings.transactions,
        updatedAt: earnings.updatedAt
      });
    }

    const earning = validateTransaction(getBody(req));

    if (!earning) {
      return send(res, 400, {
        success: false,
        message: "Invalid earning transaction."
      });
    }

    const result = await recordEarning(user.id, earning);

    return send(res, 200, {
      success: true,
      recorded: result.recorded,
      duplicate: result.duplicate,
      transaction: result.transaction,
      total: result.total
    });

  } catch (error) {
    console.error("[MERRYTASK EARNINGS ERROR]", error);

    return send(res, error.status || 500, {
      success: false,
      message: error.status === 503
        ? error.message
        : "Unable to record earnings."
    });
  }
};
