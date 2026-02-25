// background.js
// Service worker: manages card price storage, canonical name cache, and messaging.
//
// Storage key format:
//   "Card Name|set-slug"  ← set-aware (preferred, most precise)
//   "Card Name"           ← name-only fallback (for cards not yet clicked in Curiosa)

const SORCERY_API_BASE    = 'https://api.sorcerytcg.com/api';
const PRICE_CACHE_KEY     = 'cardPrices';
const CANONICAL_NAMES_KEY = 'canonicalNames';
const LAST_SYNCED_KEY     = 'lastSynced';

// ─────────────────────────────────────────────
// On install: fetch canonical card names
// ─────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(async () => {
  console.log('[Sorcery Tracker] Installed. Fetching canonical names...');
  await fetchCanonicalNames();
});

chrome.alarms.create('refreshCanonicalNames', { periodInMinutes: 60 * 24 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'refreshCanonicalNames') fetchCanonicalNames();
});

async function fetchCanonicalNames() {
  try {
    const response = await fetch(`${SORCERY_API_BASE}/cards?limit=2000`);
    if (!response.ok) throw new Error(`API error: ${response.status}`);
    const data = await response.json();
    const cards = data.cards || data;
    const canonicalMap = {};
    for (const card of cards) {
      const canonical = card.name.trim();
      canonicalMap[normalizeName(canonical)] = canonical;
    }
    await chrome.storage.local.set({ [CANONICAL_NAMES_KEY]: canonicalMap });
    console.log(`[Sorcery Tracker] Loaded ${Object.keys(canonicalMap).length} canonical names.`);
  } catch (err) {
    console.warn('[Sorcery Tracker] Could not fetch canonical names:', err.message);
  }
}

// ─────────────────────────────────────────────
// Message handler
// ─────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'SAVE_PRICES') {
    handleSavePrices(message.payload).then(sendResponse);
    return true;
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
// Save prices from content_tcgplayer.js.
//
// Keys from the scraper come in two forms:
//   "Raw Card Name|set-slug"  ← set-aware
//   "Raw Card Name"           ← name-only fallback
//
// For both we normalize the name portion, then
// re-attach the "|set-slug" suffix if present so
// the pipe-keyed lookup in content_curiosa works.
// ─────────────────────────────────────────────
async function handleSavePrices(rawPrices) {
  const existing     = await getStorageValue(PRICE_CACHE_KEY, {});
  const canonicalMap = await getStorageValue(CANONICAL_NAMES_KEY, {});

  let added = 0;
  for (const [rawKey, priceData] of Object.entries(rawPrices)) {
    // Split on pipe to separate name from optional set slug
    const pipeIdx   = rawKey.indexOf('|');
    const rawName   = pipeIdx >= 0 ? rawKey.slice(0, pipeIdx) : rawKey;
    const setSuffix = pipeIdx >= 0 ? rawKey.slice(pipeIdx)    : ''; // e.g. "|arthurian-legends"

    const normalized    = normalizeName(rawName);
    const canonicalName = canonicalMap[normalized] || normalized;

    const storageKey = canonicalName + setSuffix; // e.g. "Tithe|arthurian-legends" or "Tithe"
    existing[storageKey] = priceData;
    added++;
  }

  await chrome.storage.local.set({
    [PRICE_CACHE_KEY]: existing,
    [LAST_SYNCED_KEY]: Date.now()
  });

  console.log(`[Sorcery Tracker] Saved ${added} entries. Total: ${Object.keys(existing).length}`);
  return { success: true, count: Object.keys(existing).length };
}

async function handleGetPrices() {
  const prices    = await getStorageValue(PRICE_CACHE_KEY, {});
  const lastSynced = await getStorageValue(LAST_SYNCED_KEY, null);
  return { prices, lastSynced };
}

async function handleGetStatus() {
  const prices      = await getStorageValue(PRICE_CACHE_KEY, {});
  const lastSynced  = await getStorageValue(LAST_SYNCED_KEY, null);
  const canonicalMap = await getStorageValue(CANONICAL_NAMES_KEY, {});
  return {
    priceCount:     Object.keys(prices).length,
    canonicalCount: Object.keys(canonicalMap).length,
    lastSynced
  };
}

// ─────────────────────────────────────────────
// Normalize the name portion of a key.
// Strips set labels, rarity, foil markers, etc.
// Applied to the card NAME only — never to the
// full "Name|set-slug" key.
// ─────────────────────────────────────────────
function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/\s*[-\u2013]\s*(alpha|beta|gamma|delta|kickstarter|unlimited|promo).*$/i, '')
    .replace(/\s*[-\u2013]\s*(exceptional|elite|ordinary|unique|exceptional foil).*$/i, '')
    .replace(/\s*(foil|full art|\(foil\)|\(full art\)).*$/i, '')
    .replace(/\s*\([a-z]{2,4}\)\s*$/i, '')
    .trim()
    .replace(/\s+/g, ' ');
}

function getStorageValue(key, defaultValue) {
  return new Promise((resolve) => {
    chrome.storage.local.get([key], (result) => {
      resolve(result[key] !== undefined ? result[key] : defaultValue);
    });
  });
}