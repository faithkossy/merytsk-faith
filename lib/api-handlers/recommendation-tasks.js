
"use strict";

const { readJSON, writeJSON } = require("../github-storage");

const FILE = "data/recommendation-tasks.json";
const PRODUCT_SOURCE = "https://dummyjson.com/products?limit=0";
const TASK_COUNT = 8;
const TIME_ZONE = "Africa/Lagos";

function getDayKey() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = {};
  parts.forEach(part => {
    values[part.type] = part.value;
  });

  return `${values.year}-${values.month}-${values.day}`;
}

function seededRandom(seed) {
  let value = 2166136261;

  for (let i = 0; i < seed.length; i++) {
    value ^= seed.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }

  return function () {
    value += 0x6D2B79F5;

    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, seed) {
  const result = items.slice();
  const random = seededRandom(seed);

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

async function fetchProducts() {
  const response = await fetch(PRODUCT_SOURCE, {
    headers: {
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(20000)
  });

  if (!response.ok) {
    throw new Error(`Product source returned ${response.status}`);
  }

  const result = await response.json();

  if (!Array.isArray(result.products)) {
    throw new Error("Product source returned an invalid product list.");
  }

  return result.products
    .map(product => ({
      id: String(product.id),
      name: String(product.title || "").trim(),
      image: String(
        product.thumbnail ||
        (Array.isArray(product.images) ? product.images[0] : "") ||
        ""
      ).trim(),
      category: String(product.category || "").trim()
    }))
    .filter(product =>
      product.id &&
      product.name &&
      /^https:\/\//i.test(product.image)
    );
}

function buildTasks(products, date) {
  if (products.length < TASK_COUNT * 2) {
    throw new Error("Not enough products to create 8 recommendation tasks.");
  }

  const selected = shuffle(products, date).slice(0, TASK_COUNT * 2);

  const tasks = [];

  for (let i = 0; i < TASK_COUNT; i++) {
    const first = selected[i * 2];
    const second = selected[i * 2 + 1];

    tasks.push({
      id: `${date}-product-${first.id}-${second.id}`,
      title: "Which product would you choose?",
      amount: 1050,
      active: true,
      productA: {
        name: first.name,
        image: first.image,
        emoji: "📦"
      },
      productB: {
        name: second.name,
        image: second.image,
        emoji: "📦"
      }
    });
  }

  return tasks;
}

async function generateTasks() {
  const date = getDayKey();
  const products = await fetchProducts();
  const tasks = buildTasks(products, date);

  return {
    date,
    generatedAt: new Date().toISOString(),
    source: "dummyjson",
    tasks
  };
}

function isCronRequest(req) {
  const secret = process.env.CRON_SECRET;
  const authorization = req.headers.authorization || "";

  return Boolean(
    secret &&
    authorization === `Bearer ${secret}`
  );
}

module.exports = async function recommendationTasks(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed."
    });
  }

  try {
    const cronRequest = isCronRequest(req);
    const stored = await readJSON(FILE, {
      date: null,
      generatedAt: null,
      tasks: []
    });

    const current = stored.data || {};
    const today = getDayKey();

    const needsInitialGeneration =
      !Array.isArray(current.tasks) ||
      current.tasks.length === 0;

    if (cronRequest || needsInitialGeneration) {
      const fresh = await generateTasks();
      await writeJSON(FILE, fresh, stored.sha);

      return res.status(200).json({
        success: true,
        date: fresh.date,
        generatedAt: fresh.generatedAt,
        tasks: fresh.tasks
      });
    }

    return res.status(200).json({
      success: true,
      date: current.date || today,
      generatedAt: current.generatedAt || null,
      tasks: current.tasks
    });

  } catch (error) {
    console.error("[MERRYTASK RECOMMENDATION TASKS]", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load recommendation tasks."
    });
  }
};
