
"use strict";

const { readJSON } = require("../github-storage");

const USERS_FILE = "data/users.json";

function safeArray(data, key) {
  if (Array.isArray(data)) return data;

  return Array.isArray(data && data[key])
    ? data[key]
    : [];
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

    const searchValue = String(
      req.query?.search || ""
    ).trim().toLowerCase();

    const activatedUsers = users
      .filter(user => user && user.status === "active")
      .filter(user => {
        if (!searchValue) return true;

        return (
          String(user.username || "").toLowerCase().includes(searchValue) ||
          String(user.email || "").toLowerCase().includes(searchValue)
        );
      })
      .map(user => ({
        id: user.id,
        username: user.username || "",
        email: user.email || "",
        fullName: user.fullName || user.name || "",
        packageId: user.packageId || "",
        activatedAt: user.activatedAt || "",
        status: user.status
      }))
      .sort((a, b) =>
        a.username.localeCompare(b.username)
      );

    return res.status(200).json({
      success: true,
      total: activatedUsers.length,
      users: activatedUsers
    });

  } catch (error) {
    console.error("[MERRYTASK ADMIN USERS ERROR]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load users."
    });
  }
};
