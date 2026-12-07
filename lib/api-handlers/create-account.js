
"use strict";

const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const PAYMENTS_FILE = "data/payments.json";
const USERS_FILE = "data/users.json";
const REGISTRATIONS_FILE = "data/registrations.json";
const SETTINGS_FILE = "data/admin-settings.json";

const MOVANTRA_SLUG = "954fa6d364";

const CHECKOUT_URL =
  `https://api.movantrapay.com/v1/checkout/${MOVANTRA_SLUG}/initiate`;

const DEFAULT_SETTINGS = {
  activationFees: {
    creator: 20500,
    master: 15500,
    director: 10500,
    novice: 5500,
    trial: 3500
  }
};

function send(res, status, data) {
  return res.status(status).json(data);
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizePhone(value) {
  return String(value || "").replace(/\D/g, "");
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

function makeId() {
  return "mt_" + Date.now() + "_" +
    crypto.randomBytes(8).toString("hex");
}

function hashToken(token) {
  return crypto.createHash("sha256")
    .update(String(token))
    .digest("hex");
}

function safeArray(data, key) {
  if (Array.isArray(data)) return data;
  return Array.isArray(data && data[key]) ? data[key] : [];
}

function getExpiryTime(value) {
  if (typeof value === "number") return value;

  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getPackageAmount(packageId, settings) {
  const fees = settings &&
    settings.activationFees &&
    typeof settings.activationFees === "object"
      ? settings.activationFees
      : {};

  const defaults = DEFAULT_SETTINGS.activationFees;

  const amount = Number(
    fees[packageId] !== undefined
      ? fees[packageId]
      : defaults[packageId]
  );

  return Number.isFinite(amount) && amount > 0
    ? amount
    : null;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const body = getBody(req);

    const registrationId = String(body.registrationId || "").trim();
    const registrationToken = String(body.registrationToken || "").trim();
    const packageId = String(
      body.packageId || body.package_id || ""
    ).trim().toLowerCase();

    if (!registrationId || !registrationToken || !packageId) {
      return send(res, 400, {
        success: false,
        message: "Registration details and activation package are required."
      });
    }

    const settingsResult = await readJSON(
      SETTINGS_FILE,
      DEFAULT_SETTINGS
    );

    const settings = settingsResult.data || DEFAULT_SETTINGS;
    const amount = getPackageAmount(packageId, settings);

    if (amount === null) {
      return send(res, 400, {
        success: false,
        message: "Invalid activation package or activation fee."
      });
    }

    const [
      registrationsResult,
      usersResult,
      paymentsResult
    ] = await Promise.all([
      readJSON(REGISTRATIONS_FILE, { registrations: [] }),
      readJSON(USERS_FILE, { users: [] }),
      readJSON(PAYMENTS_FILE, { payments: [] })
    ]);

    const registrations = safeArray(
      registrationsResult.data,
      "registrations"
    );

    const users = safeArray(
      usersResult.data,
      "users"
    );

    const payments = safeArray(
      paymentsResult.data,
      "payments"
    );

    const registration = registrations.find(
      item => item.id === registrationId
    );

    if (!registration) {
      return send(res, 404, {
        success: false,
        message: "Registration not found. Please register again."
      });
    }

    if (
      !registration.registrationTokenHash ||
      hashToken(registrationToken) !== registration.registrationTokenHash
    ) {
      return send(res, 403, {
        success: false,
        message: "Invalid registration session."
      });
    }

    if (
      !["pending", "checkout_created"].includes(registration.status) ||
      getExpiryTime(registration.expiresAt) < Date.now()
    ) {
      return send(res, 410, {
        success: false,
        message: "Registration session has expired. Please register again."
      });
    }

    const email = normalizeEmail(registration.email);
    const phone = normalizePhone(registration.phone);

    const existingUser = users.find(user =>
      normalizeEmail(user.email) === email ||
      normalizePhone(user.phone) === phone
    );

    if (existingUser) {
      return send(res, 409, {
        success: false,
        message: "An account with this email or phone already exists."
      });
    }

    const paymentId = makeId();
    const statusToken = crypto.randomBytes(32).toString("hex");
    const amountKobo = amount * 100;

    const providerResponse = await fetch(CHECKOUT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        customer_name: registration.fullName,
        customer_email: email,
        customer_phone: registration.phone,
        amount_kobo: amountKobo
      })
    });

    const providerResult = await providerResponse.json().catch(() => ({}));

    if (!providerResponse.ok || !providerResult.payment) {
      console.error("[MERRYTASK MOVANTRA ERROR]", providerResult);

      return send(res, 502, {
        success: false,
        message: "Unable to generate payment account. Please try again."
      });
    }

    const checkout = providerResult.payment;

    const reference = String(checkout.reference || "").trim();
    const accountNumber = String(checkout.account_number || "").trim();
    const accountName = String(checkout.account_name || "").trim();
    const bankName = String(checkout.bank_name || "").trim();

    const returnedAmount = Number(
      checkout.total_kobo || checkout.amount_kobo
    );

    if (
      !reference ||
      !accountNumber ||
      !accountName ||
      !bankName ||
      returnedAmount !== amountKobo
    ) {
      console.error("[MERRYTASK INVALID CHECKOUT]", checkout);

      return send(res, 502, {
        success: false,
        message: "Payment provider returned invalid payment details."
      });
    }

    const parsedExpiry = checkout.expires_at
      ? new Date(checkout.expires_at)
      : null;

    const expiresAt =
      parsedExpiry && !Number.isNaN(parsedExpiry.getTime())
        ? parsedExpiry.toISOString()
        : new Date(Date.now() + 30 * 60 * 1000).toISOString();

    const now = new Date().toISOString();

    // Supersede previous pending activation payments only
    // after the new checkout has been successfully generated.
    for (const payment of payments) {
      if (
        payment.activation === true &&
        payment.status === "pending" &&
        (
          normalizeEmail(payment.email) === email ||
          normalizePhone(payment.phone) === phone
        )
      ) {
        payment.status = "superseded";
        payment.supersededAt = now;
      }
    }

    payments.push({
      id: paymentId,
      registrationId,
      reference,
      customerName: registration.fullName,
      firstName: registration.firstName,
      lastName: registration.lastName,
      email,
      phone: registration.phone,
      username: registration.username,
      country: registration.country,
      countryCode: registration.countryCode,
      passwordHash: registration.passwordHash,
      packageId,
      amount,
      amountKobo,
      provider: "movantra",
      method: "checkout",
      accountNumber,
      accountName,
      bankName,
      status: "pending",
      statusTokenHash: hashToken(statusToken),
      activation: true,
      createdAt: now,
      processedAt: null,
      activationExpiresAt: expiresAt
    });

    await writeJSON(
      PAYMENTS_FILE,
      { payments },
      paymentsResult.sha
    );

    registration.status = "checkout_created";
    registration.selectedPackage = packageId;
    registration.paymentId = paymentId;
    registration.updatedAt = now;

    await writeJSON(
      REGISTRATIONS_FILE,
      { registrations },
      registrationsResult.sha
    );

    return send(res, 200, {
      success: true,
      paymentId,
      statusToken,
      reference,
      packageId,
      amount,
      amount_kobo: amountKobo,
      account_number: accountNumber,
      account_name: accountName,
      bank_name: bankName,
      expires_at: expiresAt,
      status_text: "Awaiting payment"
    });

  } catch (error) {
    console.error("[MERRYTASK CREATE ACCOUNT ERROR]", error);

    return send(res, 500, {
      success: false,
      message: "Unable to create activation payment. Please try again."
    });
  }
};
