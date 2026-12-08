
"use strict";

const handlers = {
  "register": require("../lib/api-handlers/register"),
  "create-account": require("../lib/api-handlers/create-account"),
  "payment-status": require("../lib/api-handlers/payment-status"),
  "movantra-webhook": require("../lib/api-handlers/movantra-webhook"),
  "login": require("../lib/api-handlers/login"),
  "admin-overview": require("../lib/api-handlers/admin-overview"),
  "admin-users": require("../lib/api-handlers/admin-users"),
  "admin-affiliates": require("../lib/api-handlers/admin-affiliates"),
  "admin-settings": require("../lib/api-handlers/admin-settings"),
  "my-referrals": require("../lib/api-handlers/my-referrals"),
  "recommendation-tasks": require("../lib/api-handlers/recommendation-tasks"),
  "balances": require("../lib/api-handlers/balances"),
  "referral-payouts": require("../lib/api-handlers/referral-payouts")
};

function send(res, status, data) {
  return res.status(status).json(data);
}

function parseBody(raw) {
  if (!raw || !raw.length) return {};

  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return {};
  }
}

async function readRawBody(req) {
  if (Buffer.isBuffer(req.body)) {
    return req.body;
  }

  if (typeof req.body === "string") {
    return Buffer.from(req.body, "utf8");
  }

  const chunks = [];

  for await (const chunk of req) {
    chunks.push(
      Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    );
  }

  return Buffer.concat(chunks);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Movantra-Event, X-Movantra-Signature"
  );
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    let route = req.query && req.query.route;

    if (Array.isArray(route)) {
      route = route[0];
    }

    route = String(route || "")
      .trim()
      .replace(/^\/+|\/+$/g, "");

    const selectedHandler = handlers[route];

    if (!selectedHandler) {
      return send(res, 404, {
        success: false,
        message: "API endpoint not found."
      });
    }

    // Webhooks require the untouched request body
    // for cryptographic signature verification.
    if (route === "movantra-webhook") {
      req.rawBody = await readRawBody(req);
      req.body = req.rawBody;
    } else {
      if (req.body === undefined || req.body === null) {
        const rawBody = await readRawBody(req);
        req.body = parseBody(rawBody);
      } else if (Buffer.isBuffer(req.body)) {
        req.body = parseBody(req.body);
      } else if (typeof req.body === "string") {
        req.body = parseBody(req.body);
      }
    }

    return await selectedHandler(req, res);

  } catch (error) {
    console.error("[MERRYTASK API ROUTER ERROR]", error);

    return send(res, 500, {
      success: false,
      message: "An unexpected API error occurred."
    });
  }
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
