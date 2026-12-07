
"use strict";

const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const USERS_FILE = "data/users.json";
const SESSIONS_FILE = "data/sessions.json";
const BALANCES_FILE = "data/balances.json";

const MAX_EVENTS = 500;
const MAX_PROCESSED_EVENTS = 100000;
const MAX_PROCESSED_CLAIMS = 100000;
const WRITE_ATTEMPTS = 5;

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

function validDelta(value) {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= 100000000000;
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

function cleanBalance(value) {
  const source = value && typeof value === "object"
    ? value
    : {};

  function number(value) {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
  }

  return {
    dashboardBalance: number(source.dashboardBalance),
    earningsBalance: number(source.earningsBalance),
    raffleBalance: number(source.raffleBalance),
    referralEarnings: number(source.referralEarnings),
    updatedAt: source.updatedAt || null
  };
}

function publicUser(user) {
  return {
    id: user.id || "",
    firstName: user.firstName || "",
    lastName: user.lastName || "",
    name: user.name || user.fullName || "",
    fullName: user.fullName || user.name || "",
    email: user.email || "",
    phone: user.phone || "",
    username: user.username || "",
    country: user.country || "",
    countryCode: user.countryCode || "",
    status: user.status || "",
    activated: user.status === "active",
    packageId: user.packageId || "",
    activationAmount: Number(user.activationAmount) || 0,
    activatedAt: user.activatedAt || null,
    referredBy: user.referredBy || ""
  };
}

/* EVENT VALIDATION */

function validateEvents(events) {
  if (
    !Array.isArray(events) ||
    events.length < 1 ||
    events.length > MAX_EVENTS
  ) {
    return null;
  }

  const validated = [];

  for (const event of events) {
    if (
      !event ||
      typeof event.id !== "string" ||
      !/^[a-zA-Z0-9_-]{8,160}$/.test(event.id)
    ) {
      return null;
    }

    const deltas = {
      dashboardBalance: event.dashboardDelta ?? 0,
      earningsBalance: event.earningsDelta ?? 0,
      raffleBalance: event.raffleDelta ?? 0,
      referralEarnings: event.referralDelta ?? 0
    };

    if (!Object.values(deltas).every(validDelta)) {
      return null;
    }

    const claimKey = event.claimKey || "";

    /*
     * Every positive earnings credit must have a stable
     * task claim key so another browser cannot credit it again.
     */

    if (
      deltas.earningsBalance > 0 &&
      (
        typeof claimKey !== "string" ||
        !/^[a-zA-Z0-9_-]{8,200}$/.test(claimKey)
      )
    ) {
      return null;
    }

    if (
      claimKey &&
      (
        typeof claimKey !== "string" ||
        !/^[a-zA-Z0-9_-]{8,200}$/.test(claimKey)
      )
    ) {
      return null;
    }

    validated.push({
      id: event.id,
      claimKey,
      deltas
    });
  }

  return validated;
}

/* BALANCE RETRIEVAL */

async function getUserBalance(userId) {
  const result = await readJSON(BALANCES_FILE, {
    users: {},
    processedEvents: [],
    processedClaims: []
  });

  const data = result.data || {};
  const users = data.users &&
    typeof data.users === "object"
    ? data.users
    : {};

  return cleanBalance(users[userId]);
}

/* ATOMIC EVENT AND CLAIM PROCESSING */

async function applyEvents(userId, events) {
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt++) {
    const result = await readJSON(BALANCES_FILE, {
      users: {},
      processedEvents: [],
      processedClaims: []
    });

    const data = result.data &&
      typeof result.data === "object"
      ? result.data
      : {};

    if (!data.users || typeof data.users !== "object") {
      data.users = {};
    }

    if (!Array.isArray(data.processedEvents)) {
      data.processedEvents = [];
    }

    if (!Array.isArray(data.processedClaims)) {
      data.processedClaims = [];
    }

    const current = cleanBalance(data.users[userId]);

    const processed = new Set(data.processedEvents);
    const claims = new Set(data.processedClaims);

    let newlyApplied = 0;

    for (const event of events) {
      const eventKey = userId + ":" + event.id;

      /* Existing event ID: never apply twice. */

      if (processed.has(eventKey)) continue;

      /*
       * Claim keys are account-specific.
       * A different browser or session using the same
       * task claim key cannot receive the reward again.
       */

      const claimStorageKey = event.claimKey
        ? userId + ":" + event.claimKey
        : "";

      if (
        claimStorageKey &&
        claims.has(claimStorageKey)
      ) {
        processed.add(eventKey);
        continue;
      }

      current.dashboardBalance +=
        event.deltas.dashboardBalance;

      current.earningsBalance +=
        event.deltas.earningsBalance;

      current.raffleBalance +=
        event.deltas.raffleBalance;

      current.referralEarnings +=
        event.deltas.referralEarnings;

      processed.add(eventKey);

      if (claimStorageKey) {
        claims.add(claimStorageKey);
      }

      newlyApplied++;
    }

    if (newlyApplied > 0) {
      current.updatedAt = new Date().toISOString();
    }

    data.users[userId] = current;

    if (processed.size > MAX_PROCESSED_EVENTS) {
      const error = new Error(
        "Transaction history limit reached. Contact support."
      );

      error.status = 507;
      throw error;
    }

    if (claims.size > MAX_PROCESSED_CLAIMS) {
      const error = new Error(
        "Task claim history limit reached. Contact support."
      );

      error.status = 507;
      throw error;
    }

    data.processedEvents = Array.from(processed);
    data.processedClaims = Array.from(claims);

    try {
      await writeJSON(
        BALANCES_FILE,
        data,
        result.sha
      );

      return {
        balance: current,
        applied: newlyApplied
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

  const error = new Error("Balance sync failed. Please retry.");
  error.status = 503;
  throw error;
}

/* API HANDLER */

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
      const balance = await getUserBalance(user.id);

      return send(res, 200, {
        success: true,
        user: publicUser(user),
        balance
      });
    }

    const body = getBody(req);
    const events = validateEvents(body.events);

    if (!events) {
      return send(res, 400, {
        success: false,
        message: "Invalid balance update batch."
      });
    }

    const result = await applyEvents(user.id, events);

    return send(res, 200, {
      success: true,
      applied: result.applied,
      user: publicUser(user),
      balance: result.balance
    });

  } catch (error) {
    console.error("[MERRYTASK BALANCES ERROR]", error);

    return send(res, error.status || 500, {
      success: false,
      message: error.status === 507
        ? error.message
        : error.status === 503
          ? error.message
          : "Unable to process balance information."
    });
  }
};
