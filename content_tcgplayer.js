// content_tcgplayer.js
// Runs on the TCGPlayer Sorcery: Contested Realm price guide pages.
// Target: https://www.tcgplayer.com/categories/trading-and-collectible-card-games/sorcery-contested-realm/price-guides/[set]
//
// Storage keys per card:
//   "Card Name|set-slug"        ← non-foil, set-aware
//   "Card Name"                 ← non-foil, name-only fallback
//   "Card Name|set-slug|foil"   ← foil, set-aware
//   "Card Name|foil"            ← foil, name-only fallback
//
// Price guide table columns (0-indexed):
//   [0] Name (.pdp-url)   [1] Rarity   [2] Low   [3] Mid
//   [4] High   [5] Market   [6] Market w/ Shipping  <-- we use [6]

(function () {
  'use strict';

  const DEBOUNCE_MS          = 600;
  const SCRAPE_INTERVAL_MS   = 2000;
  const MAX_ATTEMPTS         = 15;
  const PRICE_COLUMN_INDEX   = 6;

  let debounceTimer    = null;
  let attemptCount     = 0;
  let scrapedOnThisPage = false;

  // ─────────────────────────────────────────────
  // Derive the set slug from the current URL.
  // e.g. ".../price-guides/arthurian-legends" → "arthurian-legends"
  // ─────────────────────────────────────────────
  function getSetSlugFromUrl() {
    const parts = window.location.pathname.split('/');
    return parts[parts.length - 1]?.toLowerCase() || 'unknown';
  }

  const SET_SLUG_TO_NAME = {
    'alpha':             'Alpha',
    'beta':              'Beta',
    'gothic':            'Gothic Horrors',
    'arthurian-legends': 'Arthurian Legends',
  };

  function getSetDisplayName(slug) {
    return SET_SLUG_TO_NAME[slug] || slug
      .split('-')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  // ─────────────────────────────────────────────
  // Detect foil from card name.
  // TCGPlayer appends " - Foil" or "(Foil)" to foil
  // card names in the price guide table.
  // ─────────────────────────────────────────────
  function isFoilName(name) {
    return /\bfoil\b/i.test(name);
  }

  // Strip the foil suffix to get the base card name.
  // e.g. "Vile Imp - Alpha Foil" → "Vile Imp"
  //      "Vile Imp (Foil)"       → "Vile Imp"
  //      "Vile Imp - Foil"       → "Vile Imp"
  function stripFoilSuffix(name) {
    return name
      .replace(/\s*[-\u2013]\s*(alpha|beta|arthurian|gothic|promotional)?\s*foil\b.*/i, '')
      .replace(/\s*\(foil\)\s*$/i, '')
      .replace(/\s*\bfoil\b\s*$/i, '')
      .trim();
  }

  // ─────────────────────────────────────────────
  // Entry point
  // ─────────────────────────────────────────────
  function init() {
    const slug = getSetSlugFromUrl();
    injectBanner(`Detected set: ${getSetDisplayName(slug)} — scanning table...`);
    observeDOM();

    const interval = setInterval(() => {
      attemptCount++;
      if (scrapedOnThisPage || attemptCount >= MAX_ATTEMPTS) {
        clearInterval(interval);
        if (!scrapedOnThisPage) {
          updateBanner('Could not find price table. Is the page fully loaded?', true);
        }
        return;
      }
      tryScrape();
    }, SCRAPE_INTERVAL_MS);
  }

  function observeDOM() {
    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(tryScrape, DEBOUNCE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function tryScrape() {
    const results = scrapeCurrentPage();
    const count = Object.keys(results).length;
    if (count === 0) return;

    scrapedOnThisPage = true;
    const slug = getSetSlugFromUrl();
    updateBanner(`Scraped ${count} entries from ${getSetDisplayName(slug)} — saving...`);

    chrome.runtime.sendMessage(
      { type: 'SAVE_PRICES', payload: results },
      (response) => {
        if (response?.success) {
          updateBanner(`${getSetDisplayName(slug)}: ${count} entries saved (${response.count} total). Open another set's price guide to continue.`);
        }
      }
    );
  }

  // ─────────────────────────────────────────────
  // Scrape the price guide table.
  //
  // For each row we store up to 4 keys:
  //   Non-foil: "Name|set-slug"  and  "Name"
  //   Foil:     "Name|set-slug|foil"  and  "Name|foil"
  // ─────────────────────────────────────────────
  function scrapeCurrentPage() {
    const prices = {};
    const slug = getSetSlugFromUrl();
    const setDisplayName = getSetDisplayName(slug);

    const rows = document.querySelectorAll('.tcg-table-body tr');
    if (rows.length === 0) return prices;

    rows.forEach((row) => {
      const nameEl = row.querySelector('.pdp-url');
      const cells  = row.querySelectorAll('.tcg-table-body__cell');

      if (!nameEl || cells.length <= PRICE_COLUMN_INDEX) return;

      const rawName  = nameEl.innerText?.trim();
      const rawPrice = cells[PRICE_COLUMN_INDEX]?.innerText?.trim();

      if (!rawName || !rawPrice) return;
      if (rawPrice === '-' || rawPrice === '' || rawPrice === 'N/A') return;

      const priceFloat = parseFloat(rawPrice.replace(/[^0-9.]/g, ''));
      if (isNaN(priceFloat) || priceFloat === 0) return;

      const foil = isFoilName(rawName);
      const baseName = foil ? stripFoilSuffix(rawName) : rawName;

      const priceObj = {
        display:   rawPrice,
        value:     priceFloat,
        set:       setDisplayName,
        setSlug:   slug,
        foil:      foil,
        source:    'tcgplayer',
        scrapedAt: Date.now(),
      };

      if (foil) {
        // "Vile Imp|alpha|foil"
        prices[`${baseName}|${slug}|foil`] = priceObj;
        // "Vile Imp|foil" — name-only foil fallback
        if (!prices[`${baseName}|foil`]) {
          prices[`${baseName}|foil`] = priceObj;
        }
      } else {
        // "Vile Imp|alpha"
        prices[`${baseName}|${slug}`] = priceObj;
        // "Vile Imp" — name-only fallback
        if (!prices[baseName]) {
          prices[baseName] = priceObj;
        }
      }
    });

    return prices;
  }

  // ─────────────────────────────────────────────
  // Status banner
  // ─────────────────────────────────────────────
  function injectBanner(initialMsg) {
    if (document.getElementById('sorcery-tracker-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'sorcery-tracker-banner';
    banner.style.cssText = [
      'position:fixed', 'bottom:16px', 'right:16px',
      'background:#1a1a2e', 'color:#e0e0e0', 'font-family:sans-serif',
      'font-size:13px', 'padding:10px 16px', 'border-radius:8px',
      'border-left:4px solid #7c3aed', 'z-index:99999',
      'box-shadow:0 4px 12px rgba(0,0,0,0.4)', 'max-width:340px',
      'line-height:1.5'
    ].join(';');
    banner.innerText = '🔮 Sorcery Tracker: ' + initialMsg;
    document.body.appendChild(banner);
  }

  function updateBanner(msg, warn = false) {
    const banner = document.getElementById('sorcery-tracker-banner');
    if (banner) {
      banner.innerText = (warn ? '⚠️ ' : '🔮 ') + 'Sorcery Tracker: ' + msg;
      banner.style.borderLeftColor = warn ? '#dc2626' : '#7c3aed';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();