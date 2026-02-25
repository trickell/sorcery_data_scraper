// content_tcgplayer.js
// Runs on the TCGPlayer Sorcery: Contested Realm price guide page.
// Target URL: https://www.tcgplayer.com/categories/trading-and-collectible-card-games/sorcery-contested-realm/price-guides/[set]
//
// Price guide table structure:
//   <tbody class="tcg-table-body">
//     <tr>
//       <td class="tcg-table-body__cell">...</td>  [0] Printing/Name cell (contains .pdp-url)
//       <td class="tcg-table-body__cell">...</td>  [1] Rarity
//       <td class="tcg-table-body__cell">...</td>  [2] Low
//       <td class="tcg-table-body__cell">...</td>  [3] Mid
//       <td class="tcg-table-body__cell">...</td>  [4] High
//       <td class="tcg-table-body__cell">...</td>  [5] Market (no shipping)
//       <td class="tcg-table-body__cell">...</td>  [6] Market Price (with shipping) ← we use this
//     </tr>
//   </tbody>

(function () {
  'use strict';

  // ─────────────────────────────────────────────
  // Config
  // ─────────────────────────────────────────────
  const DEBOUNCE_MS = 600;
  const SCRAPE_INTERVAL_MS = 2000; // retry while table loads
  const MAX_ATTEMPTS = 15;
  const PRICE_COLUMN_INDEX = 6; // 0-indexed — "Market Price w/ Shipping"
  const SKIP_FOILS = true;      // set false if you want foil prices too

  let debounceTimer = null;
  let attemptCount = 0;
  let scrapedOnThisPage = false;

  // ─────────────────────────────────────────────
  // Entry point
  // ─────────────────────────────────────────────
  function init() {
    injectBanner();
    observeDOM();

    // Timer-based fallback — price guide tables can be slow to hydrate
    const interval = setInterval(() => {
      attemptCount++;
      if (scrapedOnThisPage || attemptCount >= MAX_ATTEMPTS) {
        clearInterval(interval);
        if (!scrapedOnThisPage) {
          updateBanner('⚠️ Could not find price table. Is the page fully loaded?', true);
        }
        return;
      }
      tryScrape();
    }, SCRAPE_INTERVAL_MS);
  }

  // ─────────────────────────────────────────────
  // Watch for DOM mutations — the price guide
  // table is rendered client-side after page load
  // ─────────────────────────────────────────────
  function observeDOM() {
    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(tryScrape, DEBOUNCE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // ─────────────────────────────────────────────
  // Main scrape attempt — bails early if the
  // table isn't rendered yet
  // ─────────────────────────────────────────────
  function tryScrape() {
    const results = scrapeCurrentPage();
    const count = Object.keys(results).length;
    if (count === 0) return;

    scrapedOnThisPage = true;
    updateBanner(`Scraped ${count} cards — saving...`);

    chrome.runtime.sendMessage(
      { type: 'SAVE_PRICES', payload: results },
      (response) => {
        if (response?.success) {
          updateBanner(`✓ ${response.count} total cards in storage. Navigate to another set's price guide to add more.`);
        }
      }
    );
  }

  // ─────────────────────────────────────────────
  // Scrape the price guide table.
  //
  // Each <tr> in .tcg-table-body contains:
  //   .pdp-url          → card name anchor text
  //   .tcg-table-body__cell[6] → Market Price w/ Shipping
  //
  // Foil rows have "Foil" in their name and are
  // skipped by default (controlled by SKIP_FOILS).
  // ─────────────────────────────────────────────
  function scrapeCurrentPage() {
    const prices = {};

    const rows = document.querySelectorAll('.tcg-table-body tr');
    if (rows.length === 0) return prices;

    rows.forEach((row) => {
      const nameEl = row.querySelector('.pdp-url');
      const cells = row.querySelectorAll('.tcg-table-body__cell');

      if (!nameEl || cells.length <= PRICE_COLUMN_INDEX) return;

      const rawName = nameEl.innerText?.trim();
      const rawPrice = cells[PRICE_COLUMN_INDEX]?.innerText?.trim();

      if (!rawName || !rawPrice) return;

      // Skip foil variants if configured
      if (SKIP_FOILS && rawName.toLowerCase().includes('foil')) return;

      // Skip rows where price is missing or dashes (no listings)
      if (rawPrice === '-' || rawPrice === '' || rawPrice === 'N/A') return;

      // Parse to float for deck total math
      const priceFloat = parseFloat(rawPrice.replace(/[^0-9.]/g, ''));
      if (isNaN(priceFloat) || priceFloat === 0) return;

      prices[rawName] = {
        display: rawPrice,    // "$4.99" — rendered in badges
        value: priceFloat,    // 4.99   — used for deck total math
        source: 'tcgplayer',
        scrapedAt: Date.now()
      };
    });

    return prices;
  }

  // ─────────────────────────────────────────────
  // Status banner injected at top of TCGPlayer
  // page so the user knows the extension is active
  // ─────────────────────────────────────────────
  function injectBanner() {
    if (document.getElementById('sorcery-tracker-banner')) return;

    const banner = document.createElement('div');
    banner.id = 'sorcery-tracker-banner';
    banner.style.cssText = `
      position: fixed;
      bottom: 16px;
      right: 16px;
      background: #1a1a2e;
      color: #e0e0e0;
      font-family: sans-serif;
      font-size: 13px;
      padding: 10px 16px;
      border-radius: 8px;
      border-left: 4px solid #7c3aed;
      z-index: 99999;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      max-width: 320px;
    `;
    banner.innerText = '🔮 Sorcery Tracker: scanning for card prices...';
    document.body.appendChild(banner);
  }

  function updateBanner(msg) {
    const banner = document.getElementById('sorcery-tracker-banner');
    if (banner) banner.innerText = `🔮 Sorcery Tracker: ${msg}`;
  }

  // ─────────────────────────────────────────────
  // Start
  // ─────────────────────────────────────────────
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
