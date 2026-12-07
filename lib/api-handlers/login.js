
"use strict";

const crypto = require("crypto");
const { promisify } = require("util");

const scrypt = promisify(crypto.scrypt);

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const USERS_FILE = "data/users.json";
const SESSIONS_FILE = "data/sessions.json";

const SESSION_DURATION_DAYS = 30;
const SESSION_WRITE_ATTEMPTS = 5;

function send(res, status, data) {
  return res.status(status).json(data);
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

function safeArray(data, key) {
  if (Array.isArray(data)) return data;

  return Array.isArray(data && data[key])
    ? data[key]
    : [];
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function hashToken(token) {
  return crypto.createHash("sha256")
    .update(String(token))
    .digest("hex");
}

async function verifyPassword(password, storedHash) {
  try {
    const parts = String(storedHash || "").split("$");

    if (parts.length !== 3 || parts[0] !== "scrypt") {
      return false;
    }

    const salt = Buffer.from(parts[1], "hex");
    const expected = Buffer.from(parts[2], "hex");

    if (!salt.length || !expected.length) {
      return false;
    }

    const actual = await scrypt(
      password,
      salt,
      expected.length
    );

    return actual.length === expected.length &&
      crypto.timingSafeEqual(actual, expected);

  } catch {
    return false;
  }
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");

  const expiresAt = new Date(
    Date.now() +
    SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  return {
    token,
    tokenHash: hashToken(token),
    userId,
    createdAt: new Date().toISOString(),
    expiresAt,
    active: true
  };
}

function publicUser(user) {
  const activated = user.status === "active";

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
    activated,
    packageId: activated ? user.packageId || "" : "",
    activationAmount: activated
      ? Number(user.activationAmount) || 0
      : 0,
    activatedAt: activated
      ? user.activatedAt || null
      : null,
    referredBy: user.referredBy || ""
  };
}

async function saveSession(session) {
  for (let attempt = 0; attempt < SESSION_WRITE_ATTEMPTS; attempt++) {
    const result = await readJSON(SESSIONS_FILE, []);
    const sessions = safeArray(result.data);

    const now = Date.now();

    const activeSessions = sessions.filter(item =>
      item &&
      item.active !== false &&
      item.expiresAt &&
      new Date(item.expiresAt).getTime() > now
    );

    activeSessions.push({
      tokenHash: session.tokenHash,
      userId: session.userId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      active: true
    });

    try {
      await writeJSON(
        SESSIONS_FILE,
        activeSessions,
        result.sha
      );

      return true;

    } catch (error) {
      if (
        error.status !== 409 ||
        attempt === SESSION_WRITE_ATTEMPTS - 1
      ) {
        throw error;
      }
    }
  }

  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "POST, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
  );
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      status: false,
      message: "Method not allowed."
    });
  }

  try {
    const body = getBody(req);

    const email = normalizeEmail(body.email);
    const password = String(body.password || "");

    if (!email || !password) {
      return send(res, 400, {
        status: false,
        message: "Email and password are required."
      });
    }

    const usersResult = await readJSON(USERS_FILE, {
      users: []
    });

    const users = safeArray(usersResult.data, "users");

    const user = users.find(item =>
      normalizeEmail(item.email) === email
    );

    if (!user || user.status !== "active") {
      return send(res, 401, {
        status: false,
        message: "Invalid email or password."
      });
    }

    const passwordIsValid = await verifyPassword(
      password,
      user.passwordHash
    );

    if (!passwordIsValid) {
      return send(res, 401, {
        status: false,
        message: "Invalid email or password."
      });
    }

    const session = createSession(user.id);

    await saveSession(session);

    return send(res, 200, {
      status: true,
      authenticated: true,
      token: session.token,
      expiresAt: session.expiresAt,
      user: publicUser(user)
    });

  } catch (error) {
    console.error("[MERRYTASK LOGIN ERROR]", error);

    return send(res, 500, {
      status: false,
      message: "Unable to log in. Please try again."
    });
  }
};
