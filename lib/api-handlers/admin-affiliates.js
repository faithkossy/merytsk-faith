
"use strict";

const { readJSON } = require("../github-storage");

const USERS_FILE = "data/users.json";

function safeArray(data, key) {
  if (Array.isArray(data)) return data;

  return Array.isArray(data && data[key])
    ? data[key]
    : [];
}

function normalizeUsername(value) {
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
    const result = await readJSON(USERS_FILE, { users: [] });
    const users = safeArray(result.data, "users");

    const activatedUsers = users.filter(
      user => user && user.status === "active"
    );

    const affiliates = activatedUsers
      .map(affiliate => {
        const referralCount = activatedUsers.filter(
          referredUser =>
            normalizeUsername(referredUser.referredBy) ===
            normalizeUsername(affiliate.username)
        ).length;

        return {
          id: affiliate.id,
          username: affiliate.username || "",
          email: affiliate.email || "",
          referralCount
        };
      })
      .filter(affiliate => affiliate.referralCount > 0)
      .sort((a, b) => b.referralCount - a.referralCount);

    return res.status(200).json({
      success: true,
      total: affiliates.length,
      affiliates
    });

  } catch (error) {
    console.error("[MERRYTASK ADMIN AFFILIATES ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load active affiliates."
    });
  }
};
