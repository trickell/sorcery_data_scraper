// background.js
// Service worker: manages card price storage, canonical name cache, and messaging

const SORCERY_API_BASE = 'https://api.sorcerytcg.com/api';
const PRICE_CACHE_KEY = 'cardPrices';
const CANONICAL_NAMES_KEY = 'canonicalNames';
const LAST_SYNCED_KEY = 'lastSynced';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// ─────────────────────────────────────────────
// On install: fetch canonical card names from
// the official Sorcery API so we have ground-
// truth names to normalize against.
// ─────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  console.log('[Sorcery Tracker] Extension installed. Fetching canonical names...');
  await fetchCanonicalNames();
});

// Re-fetch canonical names every 24h via alarm
chrome.alarms.create('refreshCanonicalNames', { periodInMinutes: 60 * 24 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'refreshCanonicalNames') {
    fetchCanonicalNames();
  }
});

// ─────────────────────────────────────────────
// Fetch all Sorcery card names from the public
// API and store a normalized → canonical map.
// ─────────────────────────────────────────────
async function fetchCanonicalNames() {
  try {
    const response = await fetch(`${SORCERY_API_BASE}/cards?limit=2000`);
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    const data = await response.json();

    // The API returns { cards: [ { name, set, ... }, ... ] }
    // Build a map of normalizedName → canonicalName
    const cards = data.cards || data; // handle both shapes
    const canonicalMap = {};

    for (const card of cards) {
      const canonical = card.name.trim();
      canonicalMap[normalizeName(canonical)] = canonical;
    }

    await chrome.storage.local.set({ [CANONICAL_NAMES_KEY]: canonicalMap });
    console.log(`[Sorcery Tracker] Loaded ${Object.keys(canonicalMap).length} canonical card names.`);
  } catch (err) {
    console.warn('[Sorcery Tracker] Could not fetch canonical names:', err.message);
  }
}

// ─────────────────────────────────────────────
// Message handler — content scripts communicate
// with the background worker via messages.
// ─────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'SAVE_PRICES') {
    handleSavePrices(message.payload).then(sendResponse);
    return true; // keep channel open for async
  }

  if (message.type === 'GET_PRICES') {
    handleGetPrices().then(sendResponse);
    return true;
  }

  if (message.type === 'GET_STATUS') {
    handleGetStatus().then(sendResponse);
    return true;
  }

  if (message.type === 'CLEAR_PRICES') {
    chrome.storage.local.remove([PRICE_CACHE_KEY, LAST_SYNCED_KEY], () => {
      sendResponse({ success: true });
    });
    return true;
  }
});

// ─────────────────────────────────────────────
// Save prices sent by content_tcgplayer.js.
// Merges with existing data; normalizes names.
// ─────────────────────────────────────────────
async function handleSavePrices(rawPrices) {
  const existing = await getStorageValue(PRICE_CACHE_KEY, {});
  const canonicalMap = await getStorageValue(CANONICAL_NAMES_KEY, {});

  let added = 0;
  for (const [rawName, priceData] of Object.entries(rawPrices)) {
    const normalized = normalizeName(rawName);
    // Prefer the canonical name if we have one, else use the normalized version
    const key = canonicalMap[normalized] || normalized;
    existing[key] = priceData;
    added++;
  }

  await chrome.storage.local.set({
    [PRICE_CACHE_KEY]: existing,
    [LAST_SYNCED_KEY]: Date.now()
  });

  console.log(`[Sorcery Tracker] Saved ${added} prices. Total: ${Object.keys(existing).length}`);
  return { success: true, count: Object.keys(existing).length };
}

// ─────────────────────────────────────────────
// Return stored prices to content_curiosa.js
// ─────────────────────────────────────────────
async function handleGetPrices() {
  const prices = await getStorageValue(PRICE_CACHE_KEY, {});
  const lastSynced = await getStorageValue(LAST_SYNCED_KEY, null);
  return { prices, lastSynced };
}

async function handleGetStatus() {
  const prices = await getStorageValue(PRICE_CACHE_KEY, {});
  const lastSynced = await getStorageValue(LAST_SYNCED_KEY, null);
  const canonicalMap = await getStorageValue(CANONICAL_NAMES_KEY, {});
  return {
    priceCount: Object.keys(prices).length,
    canonicalCount: Object.keys(canonicalMap).length,
    lastSynced
  };
}

// ─────────────────────────────────────────────
// Shared utility: normalize a card name for
// consistent key matching across data sources.
// ─────────────────────────────────────────────
function normalizeName(name) {
  return name
    .toLowerCase()
    // Strip set/edition labels TCGPlayer appends after a dash
    .replace(/\s*[-–]\s*(alpha|beta|gamma|delta|kickstarter|unlimited|promo).*$/i, '')
    // Strip rarity labels
    .replace(/\s*[-–]\s*(exceptional|elite|ordinary|unique|exceptional foil).*$/i, '')
    // Strip foil/variant markers
    .replace(/\s*(foil|full art|\(foil\)|\(full art\)).*$/i, '')
    // Strip trailing parenthetical set codes like (ALT) (BET)
    .replace(/\s*\([a-z]{2,4}\)\s*$/i, '')
    // Collapse whitespace
    .trim()
    .replace(/\s+/g, ' ');
}

// ─────────────────────────────────────────────
// Helper: promisified storage.local.get
// ─────────────────────────────────────────────
function getStorageValue(key, defaultValue) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      resolve(result[key] !== undefined ? result[key] : defaultValue);
    });
  });
}
