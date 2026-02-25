// popup.js

const TCGPLAYER_URL = 'https://www.tcgplayer.com/categories/trading-and-collectible-card-games/sorcery-contested-realm/price-guides/beta';

// ─────────────────────────────────────────────
// Load and display current status
// ─────────────────────────────────────────────
async function loadStatus() {
  const response = await sendMessage({ type: 'GET_STATUS' });
  if (!response) return;

  const priceCountEl = document.getElementById('price-count');
  const canonicalCountEl = document.getElementById('canonical-count');
  const lastSyncedEl = document.getElementById('last-synced');

  priceCountEl.textContent = response.priceCount || '0';
  priceCountEl.className = 'stat-value ' + (response.priceCount > 0 ? 'good' : 'warn');

  canonicalCountEl.textContent = response.canonicalCount || '0';
  canonicalCountEl.className = 'stat-value ' + (response.canonicalCount > 0 ? 'good' : 'warn');

  if (response.lastSynced) {
    const d = new Date(response.lastSynced);
    lastSyncedEl.textContent = d.toLocaleString();
    lastSyncedEl.className = 'stat-value good';
  } else {
    lastSyncedEl.textContent = 'Never';
    lastSyncedEl.className = 'stat-value warn';
  }
}

// ─────────────────────────────────────────────
// Button: open TCGPlayer in a new tab
// ─────────────────────────────────────────────
document.getElementById('btn-scrape').addEventListener('click', () => {
  chrome.tabs.create({ url: TCGPLAYER_URL });
  window.close();
});

// ─────────────────────────────────────────────
// Button: trigger a canonical name refresh
// ─────────────────────────────────────────────
document.getElementById('btn-refresh-names').addEventListener('click', async () => {
  showStatus('Refreshing canonical names...');
  // Trigger background to re-fetch by sending an alarm-like message
  // We do this by firing the alarm manually via chrome.alarms
  chrome.alarms.create('refreshCanonicalNames', { when: Date.now() + 100 });
  setTimeout(async () => {
    await loadStatus();
    showStatus('Canonical names refreshed!');
  }, 2000);
});

// ─────────────────────────────────────────────
// Button: clear all price data
// ─────────────────────────────────────────────
document.getElementById('btn-clear').addEventListener('click', async () => {
  if (!confirm('Clear all stored price data?')) return;
  await sendMessage({ type: 'CLEAR_PRICES' });
  await loadStatus();
  showStatus('Price data cleared.');
});

// ─────────────────────────────────────────────
// Show a brief status message
// ─────────────────────────────────────────────
function showStatus(msg) {
  const el = document.getElementById('status-msg');
  el.textContent = msg;
  setTimeout(() => { el.textContent = ''; }, 3000);
}

// ─────────────────────────────────────────────
// Promisified message helper
// ─────────────────────────────────────────────
function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, resolve);
  });
}

// ─────────────────────────────────────────────
// Init
// ─────────────────────────────────────────────
loadStatus();
