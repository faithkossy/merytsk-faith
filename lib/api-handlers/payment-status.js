
"use strict";

const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const PAYMENTS_FILE = "data/payments.json";
const USERS_FILE = "data/users.json";
const SESSIONS_FILE = "data/sessions.json";
const REGISTRATIONS_FILE = "data/registrations.json";

const SESSION_DURATION_DAYS = 30;
const SESSION_WRITE_ATTEMPTS = 5;

const MOVANTRA_STATUS_URL =
  "https://api.movantrapay.com/v1/checkout/status/";

const DYNAMIC_PAGA_STATUS_URL =
  "https://api.movantrapay.com/v1/paga/dynamic-accounts/";

function send(res, status, data) {
  return res.status(status).json(data);
}

function getBody(req) {
  if (req.body && typeof req.body === "object") return req.body;

  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return {};
}

function safeArray(value, key) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value && value[key]) ? value[key] : [];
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

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
}

function makeUserId() {
  return "mt_user_" + Date.now() + "_" +
    crypto.randomBytes(6).toString("hex");
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");

  const expiresAt = new Date(
    Date.now() +
    SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  return {
    tokenHash: hashToken(token),
    userId,
    createdAt: new Date().toISOString(),
    expiresAt,
    active: true,
    token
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
    activatedAt: activated ? user.activatedAt || null : null,
    referredBy: user.referredBy || ""
  };
}

async function issueSession(user) {
  for (
    let attempt = 0;
    attempt < SESSION_WRITE_ATTEMPTS;
    attempt++
  ) {
    const sessionsResult = await readJSON(SESSIONS_FILE, []);
    const sessions = safeArray(sessionsResult.data);

    const now = Date.now();

    const activeSessions = sessions.filter(session =>
      session &&
      session.expiresAt &&
      session.active !== false &&
      new Date(session.expiresAt).getTime() > now
    );

    const session = createSession(user.id);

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
        sessionsResult.sha
      );

      return {
        status: true,
        paymentStatus: "approved",
        activated: true,
        token: session.token,
        expiresAt: session.expiresAt,
        user: publicUser(user)
      };

    } catch (error) {
      if (
        error.status !== 409 ||
        attempt === SESSION_WRITE_ATTEMPTS - 1
      ) {
        throw error;
      }
    }
  }

  throw new Error("Unable to save login session.");
}

async function verifyMovantraCheckout(payment) {
  const providerResponse = await fetch(
    MOVANTRA_STATUS_URL +
      encodeURIComponent(payment.reference),
    {
      method: "GET",
      headers: {
        Accept: "application/json"
      }
    }
  );

  const providerResult = await providerResponse
    .json()
    .catch(() => ({}));

  if (!providerResponse.ok) {
    console.error(
      "[MERRYTASK MOVANTRA STATUS ERROR]",
      providerResult
    );

    throw new Error("Unable to verify payment right now.");
  }

  const providerState = String(
    providerResult.state || ""
  ).toLowerCase();

  return (
    providerResult.paid === true ||
    providerState === "paid"
  );
}

async function verifyDynamicPaga(payment) {
  const secretKey = String(
    process.env.MOVANTRA_SECRET_KEY || ""
  ).trim();

  if (!secretKey) {
    throw new Error(
      "Dynamic Paga is not configured. Missing MOVANTRA_SECRET_KEY."
    );
  }

  const providerResponse = await fetch(
    DYNAMIC_PAGA_STATUS_URL +
      encodeURIComponent(payment.reference),
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer " + secretKey
      }
    }
  );

  const providerResult = await providerResponse
    .json()
    .catch(() => ({}));

  if (!providerResponse.ok || providerResult.status !== true) {
    console.error(
      "[MERRYTASK DYNAMIC PAGA STATUS ERROR]",
      providerResult
    );

    throw new Error(
      "Unable to verify Dynamic Paga payment right now."
    );
  }

  const account =
    providerResult.account ||
    providerResult.data ||
    providerResult;

  const providerStatus = String(
    account.status || account.status_text || ""
  ).toLowerCase();

  if (providerStatus === "expired") {
    return "expired";
  }

  if (providerStatus !== "paid") {
    return false;
  }

  const providerAmount = Number(
    account.amount_kobo !== undefined
      ? account.amount_kobo
      : providerResult.amount_kobo
  );

  if (
    Number.isFinite(providerAmount) &&
    providerAmount > 0 &&
    providerAmount !== Number(payment.amountKobo)
  ) {
    console.error(
      "[MERRYTASK DYNAMIC PAGA AMOUNT MISMATCH]",
      {
        expected: payment.amountKobo,
        received: providerAmount,
        reference: payment.reference
      }
    );

    throw new Error(
      "Payment amount does not match the activation amount."
    );
  }

  return true;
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

    const paymentId = String(body.paymentId || "").trim();
    const statusToken = String(body.statusToken || "").trim();

    if (!paymentId || !statusToken) {
      return send(res, 400, {
        status: false,
        message: "Payment details are required."
      });
    }

    const [
      paymentsResult,
      usersResult,
      registrationsResult
    ] = await Promise.all([
      readJSON(PAYMENTS_FILE, { payments: [] }),
      readJSON(USERS_FILE, { users: [] }),
      readJSON(REGISTRATIONS_FILE, { registrations: [] })
    ]);

    const payments = safeArray(
      paymentsResult.data,
      "payments"
    );

    const users = safeArray(
      usersResult.data,
      "users"
    );

    const registrations = safeArray(
      registrationsResult.data,
      "registrations"
    );

    const payment = payments.find(item =>
      item &&
      item.id === paymentId &&
      item.provider === "movantra" &&
      ["checkout", "dynamic_paga"].includes(item.method) &&
      item.activation === true
    );

    if (!payment) {
      return send(res, 404, {
        status: false,
        message: "Payment record not found."
      });
    }

    if (
      !safeCompare(
        hashToken(statusToken),
        payment.statusTokenHash
      )
    ) {
      return send(res, 403, {
        status: false,
        message: "Invalid payment verification token."
      });
    }

    if (payment.status === "superseded") {
      return send(res, 200, {
        status: true,
        paymentStatus: "superseded",
        activated: false,
        message: "This payment request has been replaced."
      });
    }

    if (payment.status === "expired") {
      return send(res, 200, {
        status: true,
        paymentStatus: "expired",
        activated: false,
        message: "This payment request has expired."
      });
    }

    // Already-approved payments can issue another session
    // without creating another account.
    if (payment.status === "approved") {
      const existingUser = users.find(user =>
        user.paymentId === payment.id
      );

      if (!existingUser) {
        return send(res, 500, {
          status: false,
          message: "Activated account record could not be found."
        });
      }

      const sessionResult = await issueSession(existingUser);

      return send(res, 200, sessionResult);
    }

    if (payment.status !== "pending") {
      return send(res, 200, {
        status: true,
        paymentStatus: payment.status || "unknown",
        activated: false,
        message: "Payment is not awaiting verification."
      });
    }

    const amount = Number(payment.amount);
    const amountKobo = Number(payment.amountKobo);

    if (
      !Number.isFinite(amount) ||
      !Number.isFinite(amountKobo) ||
      amount <= 0 ||
      amountKobo <= 0 ||
      Math.round(amount * 100) !== amountKobo
    ) {
      return send(res, 400, {
        status: false,
        message: "Invalid activation payment amount."
      });
    }

    if (
      payment.activationExpiresAt &&
      Date.now() >=
        new Date(payment.activationExpiresAt).getTime()
    ) {
      payment.status = "expired";
      payment.expiredAt = new Date().toISOString();

      await writeJSON(
        PAYMENTS_FILE,
        { payments },
        paymentsResult.sha
      );

      return send(res, 200, {
        status: true,
        paymentStatus: "expired",
        activated: false,
        message: "This payment request has expired."
      });
    }

    if (!payment.reference) {
      return send(res, 400, {
        status: false,
        message: "Payment reference is missing."
      });
    }

    const registration = registrations.find(item =>
      item.id === payment.registrationId
    );

    if (!registration || !registration.passwordHash) {
      return send(res, 500, {
        status: false,
        message: "Registration record could not be found."
      });
    }

    if (registration.paymentId !== payment.id) {
      payment.status = "superseded";
      payment.supersededAt = new Date().toISOString();

      await writeJSON(
        PAYMENTS_FILE,
        { payments },
        paymentsResult.sha
      );

      return send(res, 200, {
        status: true,
        paymentStatus: "superseded",
        activated: false,
        message: "This payment request has been replaced."
      });
    }

    // A verified webhook is accepted only after the webhook
    // handler has authenticated the signature and matched
    // the payment reference, provider, method and amount.
    let isPaid = payment.webhookVerified === true;

    if (isPaid) {
      console.log(
        "[MERRYTASK PAYMENT STATUS] Using verified webhook:",
        payment.reference
      );
    } else if (payment.method === "dynamic_paga") {
      isPaid = await verifyDynamicPaga(payment);

      if (isPaid === "expired") {
        payment.status = "expired";
        payment.expiredAt = new Date().toISOString();

        await writeJSON(
          PAYMENTS_FILE,
          { payments },
          paymentsResult.sha
        );

        return send(res, 200, {
          status: true,
          paymentStatus: "expired",
          activated: false,
          message: "This Dynamic Paga account has expired."
        });
      }
    } else if (payment.method === "checkout") {
      isPaid = await verifyMovantraCheckout(payment);
    } else {
      return send(res, 400, {
        status: false,
        message: "Unsupported payment method."
      });
    }

    if (!isPaid) {
      return send(res, 200, {
        status: true,
        paymentStatus: "pending",
        activated: false,
        message: "Payment has not been confirmed yet."
      });
    }

    const existingUser = users.find(user =>
      normalizeEmail(user.email) === normalizeEmail(payment.email) ||
      normalizePhone(user.phone) === normalizePhone(payment.phone)
    );

    if (existingUser) {
      return send(res, 409, {
        status: false,
        message: "An account with this email or phone already exists."
      });
    }

    const now = new Date().toISOString();

    const user = {
      id: makeUserId(),
      firstName: payment.firstName || registration.firstName,
      lastName: payment.lastName || registration.lastName,
      fullName: payment.customerName || registration.fullName,
      name: payment.customerName || registration.fullName,
      email: normalizeEmail(payment.email),
      phone: payment.phone,
      username: payment.username || registration.username,
      country: payment.country || registration.country,
      countryCode: payment.countryCode || registration.countryCode,
      passwordHash: registration.passwordHash,
      packageId: payment.packageId,
      activationAmount: payment.amount,
      status: "active",
      paymentId: payment.id,
      referredBy: registration.referredBy || "",
      createdAt: registration.createdAt || now,
      activatedAt: now
    };

    const updatedPayments = payments.map(item =>
      item.id === payment.id
        ? {
            ...item,
            status: "approved",
            processedAt: now,
            passwordHash: undefined
          }
        : item
    );

    registration.status = "activated";
    registration.activatedAt = now;
    registration.paymentId = payment.id;

    // Save the user before issuing a session.
    users.push(user);

    await writeJSON(
      USERS_FILE,
      { users },
      usersResult.sha
    );

    await writeJSON(
      PAYMENTS_FILE,
      { payments: updatedPayments },
      paymentsResult.sha
    );

    await writeJSON(
      REGISTRATIONS_FILE,
      { registrations },
      registrationsResult.sha
    );

    const sessionResult = await issueSession(user);

    return send(res, 200, sessionResult);

  } catch (error) {
    console.error(
      "[MERRYTASK PAYMENT STATUS ERROR]",
      error
    );

    return send(res, 502, {
      status: false,
      message: error.message ||
        "Unable to verify payment. Please try again."
    });
  }
};
