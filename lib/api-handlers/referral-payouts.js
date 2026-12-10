
"use strict";

const crypto = require("crypto");
const { readJSON, writeJSON } = require("../github-storage");

const PAYOUTS_FILE = "data/referral-payouts.json";
const USERS_FILE = "data/users.json";
const SESSIONS_FILE = "data/sessions.json";

const MINIMUM_WITHDRAWAL = 0;

function send(res, status, data) {
  return res.status(status).json(data);
}

function safeArray(data, key) {
  if (Array.isArray(data)) return data;
  return Array.isArray(data && data[key]) ? data[key] : [];
}

function getBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body); } catch {}
  }
  return {};
}

function getToken(req) {
  const match = String(req.headers.authorization || "")
    .match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function safeCompare(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function getAccount(req) {
  const token = getToken(req);
  if (!token) return null;

  const [sessionsResult, usersResult] = await Promise.all([
    readJSON(SESSIONS_FILE, []),
    readJSON(USERS_FILE, { users: [] })
  ]);

  const sessions = safeArray(sessionsResult.data);
  const users = safeArray(usersResult.data, "users");
  const tokenHash = hashToken(token);
  const now = Date.now();

  const session = sessions.find(item =>
    item &&
    item.active !== false &&
    item.expiresAt &&
    new Date(item.expiresAt).getTime() > now &&
    safeCompare(item.tokenHash, tokenHash)
  );

  if (!session) return null;

  return users.find(user =>
    user &&
    user.id === session.userId &&
    user.status === "active"
  ) || null;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const result = await readJSON(PAYOUTS_FILE, { payouts: [] });
    const payouts = safeArray(result.data, "payouts");

    // Admin dashboard: list all payout requests.
    if (req.method === "GET" && req.query?.action === "list") {
      return send(res, 200, {
        success: true,
        payouts: payouts.sort((a, b) =>
          new Date(b.createdAt) - new Date(a.createdAt)
        )
      });
    }

    // User: retrieve their own withdrawal history.
    if (req.method === "GET") {
      const account = await getAccount(req);

      if (!account) {
        return send(res, 401, {
          success: false,
          message: "Your session has expired. Please log in again."
        });
      }

      const email = String(account.email || "").trim().toLowerCase();

      return send(res, 200, {
        success: true,
        payouts: payouts.filter(item =>
          String(item.email || "").trim().toLowerCase() === email
        )
      });
    }

    if (req.method !== "POST") {
      return send(res, 405, {
        success: false,
        message: "Method not allowed."
      });
    }

    const body = getBody(req);
    const action = String(body.action || "submit").toLowerCase();

    // Admin: approve or reject a payout.
    if (action === "approve" || action === "reject") {
      const id = String(body.id || "").trim();
      const index = payouts.findIndex(item => item.id === id);

      if (index < 0) {
        return send(res, 404, {
          success: false,
          message: "Payout request not found."
        });
      }

      if (payouts[index].status !== "Pending") {
        return send(res, 409, {
          success: false,
          message: "This payout has already been processed."
        });
      }

      payouts[index] = {
        ...payouts[index],
        status: action === "approve" ? "Approved" : "Rejected",
        processedAt: new Date().toISOString()
      };

      await writeJSON(PAYOUTS_FILE, { payouts }, result.sha);

      return send(res, 200, {
        success: true,
        payout: payouts[index]
      });
    }

    // User: submit a withdrawal request.
    const account = await getAccount(req);

    if (!account) {
      return send(res, 401, {
        success: false,
        message: "Your session has expired. Please log in again."
      });
    }

    const amount = Number(body.amount);
    const bank = String(body.bank || "").trim();
    const accountNumber = String(body.accountNumber || "").trim();
    const accountName = String(body.accountName || "").trim();

    if (
      !Number.isFinite(amount) ||
      amount <= MINIMUM_WITHDRAWAL
    ) {
      return send(res, 400, {
        success: false,
        message: "Enter a withdrawal amount greater than ₦0."
      });
    }

    if (!bank || !accountNumber || !accountName) {
      return send(res, 400, {
        success: false,
        message: "Complete bank details are required."
      });
    }

    const email = String(account.email || "").trim().toLowerCase();

    const pendingAmount = payouts
      .filter(item =>
        String(item.email || "").trim().toLowerCase() === email &&
        item.status === "Pending"
      )
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);

    const id = "MTP_" + Date.now() + "_" +
      crypto.randomBytes(4).toString("hex");

    const payout = {
      id,
      email,
      username: account.username || "",
      fullName: account.fullName || account.name || "",
      profileImage: account.profileImage || account.avatar || "",
      amount,
      bank,
      accountNumber,
      accountName,
      status: "Pending",
      createdAt: new Date().toISOString()
    };

    // Prevent duplicate submissions with the same request ID.
    if (payouts.some(item => item.id === id)) {
      return send(res, 409, {
        success: false,
        message: "Please try submitting again."
      });
    }

    payouts.push(payout);

    await writeJSON(PAYOUTS_FILE, { payouts }, result.sha);

    return send(res, 200, {
      success: true,
      message: "Withdrawal request submitted successfully.",
      payout,
      pendingAmount
    });

  } catch (error) {
    console.error("[MERRYTASK REFERRAL PAYOUTS ERROR]", error);

    return send(res, 500, {
      success: false,
      message: "Unable to process payout request right now."
    });
  }
};
