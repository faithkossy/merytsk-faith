
"use strict";

const crypto = require("crypto");

const { readJSON } = require("../github-storage");

const USERS_FILE = "data/users.json";
const REGISTRATIONS_FILE = "data/registrations.json";
const SESSIONS_FILE = "data/sessions.json";

/* REFERRAL COMMISSION */
const REFERRAL_COMMISSION_RATE = 0.65;

function send(res, status, data) {
  return res.status(status).json(data);
}

function safeArray(value, key) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value && value[key]) ? value[key] : [];
}

function normalize(value) {
  return String(value || "").trim().replace(/^@/, "").toLowerCase();
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function hashToken(token) {
  return crypto.createHash("sha256")
    .update(String(token))
    .digest("hex");
}

function getToken(req) {
  const authorization = String(
    req.headers.authorization || ""
  );

  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function safeCompare(a, b) {
  const first = Buffer.from(String(a || ""));
  const second = Buffer.from(String(b || ""));

  if (first.length !== second.length) return false;

  return crypto.timingSafeEqual(first, second);
}

function referralId(user) {
  return String(user && user.id || "");
}

function activatedReferral(user, registration) {
  const amount = Number(user.activationAmount) || 0;

  return {
    referralId: referralId(user),
    username: user.username || (registration && registration.username) || "",
    fullName:
      user.fullName ||
      user.name ||
      (registration && registration.fullName) ||
      "",
    status: "activated",
    activated: true,
    activationFee: amount,
    commission:
      amount > 0 ? amount * REFERRAL_COMMISSION_RATE : 0,
    referredAt:
      (registration && registration.createdAt) ||
      user.createdAt ||
      "",
    activatedAt: user.activatedAt || ""
  };
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return send(res, 405, {
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const token = getToken(req);

    if (!token) {
      return send(res, 401, {
        success: false,
        message: "Authentication is required."
      });
    }

    const tokenHash = hashToken(token);

    const [
      sessionsResult,
      usersResult,
      registrationsResult
    ] = await Promise.all([
      readJSON(SESSIONS_FILE, []),
      readJSON(USERS_FILE, { users: [] }),
      readJSON(REGISTRATIONS_FILE, { registrations: [] })
    ]);

    const sessions = safeArray(sessionsResult.data);
    const users = safeArray(usersResult.data, "users");
    const registrations = safeArray(
      registrationsResult.data,
      "registrations"
    );

    const now = Date.now();

    const session = sessions.find(item =>
      item &&
      item.active !== false &&
      item.expiresAt &&
      new Date(item.expiresAt).getTime() > now &&
      safeCompare(item.tokenHash, tokenHash)
    );

    if (!session) {
      return send(res, 401, {
        success: false,
        message: "Your session has expired. Please log in again."
      });
    }

    const account = users.find(user =>
      user &&
      user.id === session.userId &&
      user.status === "active"
    );

    if (!account || !account.username) {
      return send(res, 404, {
        success: false,
        message: "Your active account could not be found."
      });
    }

    const username = normalize(account.username);

    const activatedUsers = users.filter(user =>
      user &&
      user.status === "active" &&
      normalize(user.referredBy) === username
    );

    const activatedByEmail = new Map();

    activatedUsers.forEach(user => {
      const email = normalizeEmail(user.email);
      if (email) activatedByEmail.set(email, user);
    });

    const referralMap = new Map();

    registrations.forEach(registration => {
      if (
        !registration ||
        normalize(registration.referredBy) !== username
      ) {
        return;
      }

      const email = normalizeEmail(registration.email);
      if (!email) return;

      const activatedUser = activatedByEmail.get(email);

      if (activatedUser) {
        referralMap.set(email, activatedReferral(
          activatedUser,
          registration
        ));
      } else {
        referralMap.set(email, {
          referralId: "",
          username: registration.username || "",
          fullName: registration.fullName || "",
          status: "pending",
          activated: false,
          activationFee: 0,
          commission: 0,
          referredAt: registration.createdAt || "",
          activatedAt: ""
        });
      }
    });

    // Include activated referrals even if their registration
    // record is no longer available.
    activatedUsers.forEach(user => {
      const email = normalizeEmail(user.email);
      if (!email || referralMap.has(email)) return;

      referralMap.set(email, activatedReferral(user, null));
    });

    const referrals = Array.from(referralMap.values())
      .sort((a, b) => {
        const dateA = new Date(
          b.activatedAt || b.referredAt || 0
        ).getTime();

        const dateB = new Date(
          a.activatedAt || a.referredAt || 0
        ).getTime();

        return dateA - dateB;
      });

    const activatedCount = referrals.filter(
      item => item.activated
    ).length;

    const pendingCount = referrals.length - activatedCount;

    const earned = referrals.reduce(
      (sum, item) => sum + (Number(item.commission) || 0),
      0
    );

    return send(res, 200, {
      success: true,
      username: account.username,
      statistics: {
        referred: referrals.length,
        activated: activatedCount,
        pending: pendingCount,
        earned
      },
      referrals
    });

  } catch (error) {
    console.error("[MERRYTASK MY REFERRALS ERROR]", error);

    return send(res, 500, {
      success: false,
      message: "Unable to load your referrals right now."
    });
  }
};
