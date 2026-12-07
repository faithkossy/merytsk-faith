
"use strict";

const handlers = {
  "register": require("../lib/api-handlers/register"),
  "create-account": require("../lib/api-handlers/create-account"),
  "payment-status": require("../lib/api-handlers/payment-status"),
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
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization"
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

    if (req.body === undefined || req.body === null) {
      let rawBody = "";

      for await (const chunk of req) {
        rawBody += chunk;
      }

      req.body = parseBody(rawBody);
    } else if (typeof req.body === "string") {
      req.body = parseBody(req.body);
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
