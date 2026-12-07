"use strict";

const API = "https://api.github.com";

function config() {
  const owner = process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_REPO;
  const token = process.env.GITHUB_TOKEN;
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!owner || !repo || !token) {
    throw new Error("GitHub storage environment variables are missing.");
  }

  return { owner, repo, token, branch };
}

async function request(path, options = {}) {
  const { token } = config();

  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      result.message || `GitHub API error: ${response.status}`
    );
    error.status = response.status;
    throw error;
  }

  return result;
}

function filePath(path) {
  return path.split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
}

async function readJSON(path, fallback = {}) {
  const { owner, repo, branch } = config();

  try {
    const result = await request(
      `/repos/${owner}/${repo}/contents/${filePath(path)}?ref=${encodeURIComponent(branch)}`
    );

    if (result.type !== "file" || !result.content) {
      throw new Error("Invalid GitHub file response.");
    }

    const content = Buffer
      .from(result.content, "base64")
      .toString("utf8");

    return {
      data: JSON.parse(content),
      sha: result.sha
    };
  } catch (error) {
    if (error.status === 404) {
      return { data: fallback, sha: null };
    }

    throw error;
  }
}

async function writeJSON(path, data, sha = null) {
  const { owner, repo, branch } = config();

  const content = Buffer
    .from(JSON.stringify(data, null, 2), "utf8")
    .toString("base64");

  const payload = {
    message: `Update ${path}`,
    content,
    branch
  };

  if (sha) payload.sha = sha;

  const result = await request(
    `/repos/${owner}/${repo}/contents/${filePath(path)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload)
    }
  );

  return {
    sha: result.content.sha,
    data
  };
}

module.exports = { readJSON, writeJSON };
