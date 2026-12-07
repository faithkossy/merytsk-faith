
"use strict";
  
const {
  readJSON,
  writeJSON
} = require("../github-storage");

const SETTINGS_FILE = "data/admin-settings.json";

const DEFAULT_SETTINGS = {
  paymentMethods: {
    dynamicPaga: false,
    virtualPaga: false,
    dynamicPalmpay: false,
    movantraCheckout: true
  },

  accountDetails: {},

  activationFees: {
    trial: 3500,
    novice: 5500,
    director: 10500,
    master: 15500,
    creator: 20500
  },

  telegramUrl: "",

  raffle: {
    min: 800,
    max: 4800,
    winningAmount: 800
  },

  referralPayouts: {},
  loanSettings: {},

  withdrawalEnabled: true
};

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

function mergeObjects(current, updates) {
  const result = { ...current };

  for (const [key, value] of Object.entries(updates)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      current[key] &&
      typeof current[key] === "object" &&
      !Array.isArray(current[key])
    ) {
      result[key] = mergeObjects(current[key], value);
    } else {
      result[key] = value;
    }
  }

  return result;
}

function validateSettings(current, updates) {
  const next = mergeObjects(current, updates);

  if (updates.withdrawalEnabled !== undefined) {
    if (typeof next.withdrawalEnabled !== "boolean") {
      return "Withdrawal setting must be true or false.";
    }
  }

  if (updates.paymentMethods !== undefined) {
    const methods = next.paymentMethods;

    if (!methods || typeof methods !== "object" || Array.isArray(methods)) {
      return "Invalid payment methods.";
    }

    const allowed = [
      "dynamicPaga",
      "virtualPaga",
      "dynamicPalmpay",
      "movantraCheckout"
    ];

    for (const key of allowed) {
      if (typeof methods[key] !== "boolean") {
        return "Payment method settings must be true or false.";
      }
    }

    const enabled = allowed.filter(key => methods[key] === true);

    if (enabled.length > 1) {
      return "Only one payment method can be enabled at a time.";
    }
  }

  if (updates.activationFees !== undefined) {
    const fees = next.activationFees;

    for (const key of [
      "trial",
      "novice",
      "director",
      "master",
      "creator"
    ]) {
      const value = Number(fees[key]);

      if (!Number.isFinite(value) || value <= 0) {
        return "All activation fees must be valid amounts greater than zero.";
      }

      fees[key] = value;
    }
  }

  if (updates.accountDetails !== undefined) {
    if (
      !next.accountDetails ||
      typeof next.accountDetails !== "object" ||
      Array.isArray(next.accountDetails)
    ) {
      return "Invalid account details.";
    }

    for (const value of Object.values(next.accountDetails)) {
      if (
        value !== null &&
        typeof value !== "string" &&
        typeof value !== "number" &&
        typeof value !== "boolean"
      ) {
        return "Invalid account detail value.";
      }
    }
  }

  if (updates.telegramUrl !== undefined) {
    const url = String(next.telegramUrl || "").trim();

    if (url) {
      try {
        const parsed = new URL(url);

        if (!["http:", "https:"].includes(parsed.protocol)) {
          return "Telegram URL must use HTTP or HTTPS.";
        }
      } catch {
        return "Please enter a valid Telegram URL.";
      }
    }

    next.telegramUrl = url;
  }

  if (updates.raffle !== undefined) {
    const raffle = next.raffle;

    const min = Number(raffle.min);
    const max = Number(raffle.max);
    const winningAmount = Number(raffle.winningAmount);

    if (
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      !Number.isFinite(winningAmount) ||
      min < 800 ||
      max > 4800 ||
      min > max ||
      winningAmount < min ||
      winningAmount > max
    ) {
      return "Raffle amounts must stay between ₦800 and ₦4,800, with the winning amount inside the selected range.";
    }

    next.raffle = {
      min,
      max,
      winningAmount
    };
  }

  if (
    updates.referralPayouts !== undefined &&
    (
      !next.referralPayouts ||
      typeof next.referralPayouts !== "object" ||
      Array.isArray(next.referralPayouts)
    )
  ) {
    return "Invalid referral payout settings.";
  }

  if (
    updates.loanSettings !== undefined &&
    (
      !next.loanSettings ||
      typeof next.loanSettings !== "object" ||
      Array.isArray(next.loanSettings)
    )
  ) {
    return "Invalid loan settings.";
  }

  return next;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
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
    const result = await readJSON(
      SETTINGS_FILE,
      DEFAULT_SETTINGS
    );

    const current = mergeObjects(
      DEFAULT_SETTINGS,
      result.data || {}
    );

    if (req.method === "GET") {
      return send(res, 200, {
        success: true,
        settings: current
      });
    }

    const body = getBody(req);
    const updates = body.settings;

    if (
      !updates ||
      typeof updates !== "object" ||
      Array.isArray(updates)
    ) {
      return send(res, 400, {
        success: false,
        message: "Settings object is required."
      });
    }

    const updated = validateSettings(current, updates);

    if (typeof updated === "string") {
      return send(res, 400, {
        success: false,
        message: updated
      });
    }

    await writeJSON(
      SETTINGS_FILE,
      updated,
      result.sha
    );

    return send(res, 200, {
      success: true,
      settings: updated
    });

  } catch (error) {
    console.error("[MERRYTASK ADMIN SETTINGS ERROR]", error);

    return send(res, 500, {
      success: false,
      message: "Unable to process admin settings."
    });
  }
};
