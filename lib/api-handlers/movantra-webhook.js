
"use strict";

const crypto = require("crypto");

const {
  readJSON,
  writeJSON
} = require("../github-storage");

const PAYMENTS_FILE = "data/payments.json";

function send(res, status, data) {
  return res.status(status).json(data);
}

function safeArray(value, key) {
  if (Array.isArray(value)) return value;
  return Array.isArray(value && value[key]) ? value[key] : [];
}

function safeCompare(a, b) {
  const first = Buffer.from(String(a || ""), "hex");
  const second = Buffer.from(String(b || ""), "hex");

  return first.length === second.length &&
    first.length > 0 &&
    crypto.timingSafeEqual(first, second);
}

async function getRawBody(req) {
  // Use the original raw body supplied by api/index.js.
  if (Buffer.isBuffer(req.rawBody)) {
    return req.rawBody;
  }

  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }

  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }

  if (req.body && typeof req.body === "object") {
    throw new Error(
      "Raw request body unavailable. Disable body parsing on the API router."
    );
  }

  return await new Promise((resolve, reject) => {
    const chunks = [];

    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, X-Movantra-Event, X-Movantra-Signature"
    );

    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      status: false,
      message: "Method not allowed."
    });
  }

  try {
    const secret = String(
      process.env.MOVANTRA_SECRET_KEY || ""
    ).trim();

    if (!secret) {
      console.error(
        "[MERRYTASK WEBHOOK] Missing MOVANTRA_SECRET_KEY"
      );

      return send(res, 500, {
        status: false,
        message: "Webhook is not configured."
      });
    }

    const rawBody = await getRawBody(req);

    const receivedSignature = String(
      req.headers["x-movantra-signature"] || ""
    ).trim().toLowerCase();

    const receivedEvent = String(
      req.headers["x-movantra-event"] || ""
    ).trim();

    if (!receivedSignature || !receivedEvent) {
      return send(res, 401, {
        status: false,
        message: "Missing webhook signature or event header."
      });
    }

    const expectedSignature = crypto
      .createHmac("sha512", secret)
      .update(rawBody)
      .digest("hex");

    if (!safeCompare(receivedSignature, expectedSignature)) {
      console.error("[MERRYTASK WEBHOOK] Invalid signature");

      return send(res, 401, {
        status: false,
        message: "Invalid webhook signature."
      });
    }

    let payload;

    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return send(res, 400, {
        status: false,
        message: "Invalid JSON payload."
      });
    }

    const event = String(
      payload.event || receivedEvent
    ).trim();

    if (event !== receivedEvent) {
      return send(res, 400, {
        status: false,
        message: "Webhook event mismatch."
      });
    }

    if (event !== "charge.success") {
      console.log(
        "[MERRYTASK WEBHOOK] Verified event:",
        event
      );

      return send(res, 200, {
        status: true,
        received: true,
        ignored: true,
        event
      });
    }

    const data = payload.data || {};

    const reference = String(
      data.reference || ""
    ).trim();

    const paymentStatus = String(
      data.status || ""
    ).toLowerCase();

    const currency = String(
      data.currency || ""
    ).toUpperCase();

    const amountKobo = Number(data.amount);

    if (
      !reference ||
      paymentStatus !== "success" ||
      currency !== "NGN" ||
      !Number.isFinite(amountKobo) ||
      amountKobo <= 0
    ) {
      return send(res, 400, {
        status: false,
        message: "Invalid payment notification."
      });
    }

    const paymentsResult = await readJSON(
      PAYMENTS_FILE,
      { payments: [] }
    );

    const payments = safeArray(
      paymentsResult.data,
      "payments"
    );

    const index = payments.findIndex(payment =>
      payment &&
      payment.provider === "movantra" &&
      ["dynamic_paga", "checkout"].includes(payment.method) &&
      payment.reference === reference
    );

    if (index === -1) {
      console.error(
        "[MERRYTASK WEBHOOK] Payment reference not found:",
        reference
      );

      return send(res, 200, {
        status: true,
        received: true,
        matched: false,
        message: "Payment reference not found."
      });
    }

    const payment = payments[index];

    if (Number(payment.amountKobo) !== amountKobo) {
      console.error(
        "[MERRYTASK WEBHOOK] Amount mismatch:",
        {
          reference,
          expected: payment.amountKobo,
          received: amountKobo
        }
      );

      return send(res, 200, {
        status: true,
        received: true,
        matched: true,
        verified: false,
        message: "Payment amount mismatch."
      });
    }

    if (payment.webhookVerified === true) {
      return send(res, 200, {
        status: true,
        received: true,
        verified: true,
        duplicate: true,
        reference
      });
    }

    if (payment.status !== "pending") {
      return send(res, 200, {
        status: true,
        received: true,
        verified: true,
        ignored: true,
        paymentStatus: payment.status,
        reference
      });
    }

    const now = new Date().toISOString();

    payments[index] = {
      ...payment,
      webhookVerified: true,
      webhookEvent: event,
      webhookReceivedAt: now,
      webhookMode: payload.mode || "",
      webhookAmountKobo: amountKobo,
      webhookCurrency: currency
    };

    await writeJSON(
      PAYMENTS_FILE,
      { payments },
      paymentsResult.sha
    );

    console.log(
      "[MERRYTASK WEBHOOK] Verified payment:",
      {
        event,
        reference,
        amountKobo,
        currency,
        mode: payload.mode || ""
      }
    );

    return send(res, 200, {
      status: true,
      received: true,
      verified: true,
      reference
    });

  } catch (error) {
    console.error(
      "[MERRYTASK WEBHOOK ERROR]",
      error.message
    );

    return send(res, 500, {
      status: false,
      message: "Webhook processing failed."
    });
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
