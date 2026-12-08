  
"use strict";

const crypto = require("crypto");
const { readJSON, writeJSON } = require("../github-storage");

const PAYMENTS_FILE = "data/payments.json";

function send(res, status, body) {
  return res.status(status).json(body);
}

async function getRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;

  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }

  if (req.body && typeof req.body === "object") {
    throw new Error("Raw webhook body unavailable");
  }

  return new Promise((resolve, reject) => {
    const chunks = [];

    req.on("data", chunk => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function verifySignature(rawBody, signature, secret) {
  if (!signature || !secret) return false;

  const supplied = String(signature).trim().toLowerCase();

  if (!/^[a-f0-9]{128}$/.test(supplied)) return false;

  const expected = crypto
    .createHmac("sha512", secret)
    .update(rawBody)
    .digest("hex");

  const suppliedBuffer = Buffer.from(supplied, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");

  if (suppliedBuffer.length !== expectedBuffer.length) return false;

  return crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);
}

module.exports = async function movantraWebhook(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, {
      status: false,
      message: "Method not allowed"
    });
  }

  try {
    const secret = process.env.MOVANTRA_SECRET_KEY;

    if (!secret) {
      console.error("[MERRYTASK WEBHOOK] MOVANTRA_SECRET_KEY is missing");

      return send(res, 500, {
        status: false,
        message: "Webhook configuration error"
      });
    }

    const rawBody = await getRawBody(req);

    const signature = req.headers["x-movantra-signature"];
    const headerEvent = req.headers["x-movantra-event"];

    if (!verifySignature(rawBody, signature, secret)) {
      console.error("[MERRYTASK WEBHOOK] Invalid signature");

      return send(res, 401, {
        status: false,
        message: "Invalid webhook signature"
      });
    }

    let payload;

    try {
      payload = JSON.parse(rawBody.toString("utf8"));
    } catch (error) {
      return send(res, 400, {
        status: false,
        message: "Invalid JSON payload"
      });
    }

    const event = payload.event;
    const data = payload.data || {};

    if (
      !event ||
      !headerEvent ||
      String(headerEvent).trim() !== String(event).trim()
    ) {
      return send(res, 400, {
        status: false,
        message: "Webhook event mismatch"
      });
    }

    if (event !== "charge.success") {
      return send(res, 200, {
        status: true,
        received: true,
        ignored: true,
        event
      });
    }

    const reference = String(data.reference || "").trim();
    const amountKobo = Number(data.amount);
    const currency = String(data.currency || "").toUpperCase();
    const paymentStatus = String(data.status || "").toLowerCase();

    if (
      !reference ||
      !Number.isSafeInteger(amountKobo) ||
      amountKobo <= 0 ||
      currency !== "NGN" ||
      paymentStatus !== "success"
    ) {
      return send(res, 400, {
        status: false,
        message: "Invalid payment data"
      });
    }

    // readJSON returns { data, sha }, not the stored JSON directly.
    const stored = await readJSON(PAYMENTS_FILE, { payments: [] });
    const fileData = stored.data;
    const fileSha = stored.sha;

    if (
      !fileData ||
      typeof fileData !== "object" ||
      !Array.isArray(fileData.payments)
    ) {
      throw new Error("Invalid payments file structure");
    }

    const payments = fileData.payments;

    const paymentIndex = payments.findIndex(payment =>
      String(payment.reference || "").trim() === reference
    );

    if (paymentIndex === -1) {
      console.error(
        "[MERRYTASK WEBHOOK] Payment reference not found:",
        reference
      );

      return send(res, 200, {
        status: true,
        received: true,
        matched: false,
        reference
      });
    }

    const payment = payments[paymentIndex];

    if (
      String(payment.provider || "").toLowerCase() !== "movantra" ||
      !["dynamic_paga", "checkout"].includes(
        String(payment.method || "").toLowerCase()
      )
    ) {
      return send(res, 200, {
        status: true,
        received: true,
        ignored: true,
        reason: "Payment provider or method mismatch"
      });
    }

    // A previously verified webhook must not be processed twice.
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
        ignored: true,
        reason: "Payment is not pending",
        reference
      });
    }

    const expectedAmountKobo = Number(payment.amountKobo);

    if (
      !Number.isSafeInteger(expectedAmountKobo) ||
      expectedAmountKobo !== amountKobo
    ) {
      console.error("[MERRYTASK WEBHOOK] Amount mismatch:", {
        reference,
        expected: expectedAmountKobo,
        received: amountKobo
      });

      return send(res, 200, {
        status: true,
        received: true,
        verified: false,
        reason: "Payment amount mismatch",
        reference
      });
    }

    const now = new Date().toISOString();

    payments[paymentIndex] = {
      ...payment,
      webhookVerified: true,
      webhookEvent: event,
      webhookReceivedAt: now,
      webhookMode: String(payload.mode || ""),
      webhookAmountKobo: amountKobo,
      webhookCurrency: currency
    };

    // Preserve the payments wrapper and update using the existing GitHub SHA.
    await writeJSON(
      PAYMENTS_FILE,
      {
        ...fileData,
        payments
      },
      fileSha
    );

    console.log("[MERRYTASK WEBHOOK] Verified payment:", {
      reference,
      amountKobo,
      currency,
      mode: payload.mode || ""
    });

    return send(res, 200, {
      status: true,
      received: true,
      verified: true,
      event,
      reference
    });

  } catch (error) {
    console.error("[MERRYTASK WEBHOOK] Error:", error);

    return send(res, 500, {
      status: false,
      message: "Webhook processing failed"
    });
  }
};
