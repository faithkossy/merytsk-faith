
"use strict";

const { readJSON } = require("../github-storage");

const USERS_FILE = "data/users.json";
const REGISTRATIONS_FILE = "data/registrations.json";

function safeArray(data, key) {
  if (Array.isArray(data)) return data;

  return Array.isArray(data && data[key])
    ? data[key]
    : [];
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const [usersResult, registrationsResult] = await Promise.all([
      readJSON(USERS_FILE, { users: [] }),
      readJSON(REGISTRATIONS_FILE, { registrations: [] })
    ]);

    const users = safeArray(usersResult.data, "users");
    const registrations = safeArray(
      registrationsResult.data,
      "registrations"
    );

    const activatedUsers = users.filter(
      user => user && user.status === "active"
    );

    const allEmails = new Set();

    users.forEach(user => {
      const email = normalizeEmail(user.email);
      if (email) allEmails.add(email);
    });

    registrations.forEach(registration => {
      const email = normalizeEmail(registration.email);
      if (email) allEmails.add(email);
    });

    const activeReferralActivations = activatedUsers.filter(
      user => String(user.referredBy || "").trim() !== ""
    ).length;

    return res.status(200).json({
      success: true,
      statistics: {
        totalUsers: allEmails.size,
        activatedUsers: activatedUsers.length,
        activeReferralActivations
      }
    });

  } catch (error) {
    console.error("[MERRYTASK ADMIN OVERVIEW ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load dashboard statistics."
    });
  }
};
