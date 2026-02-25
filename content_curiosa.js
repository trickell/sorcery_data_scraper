// content_curiosa.js
// Runs on curiosa.io. Fetches stored prices from background.js and
// injects price badges next to card names in deck lists and card pages.

(function () {
  'use strict';

  // ─────────────────────────────────────────────
  // State
  // ─────────────────────────────────────────────
  let priceData = {};
  let lastUrl = '';
  let observer = null;
  let debounceTimer = null;
  let isInjecting = false; // prevents observer loop on our own DOM writes

  // ─────────────────────────────────────────────
  // Init: load prices then start watching the page
  // ─────────────────────────────────────────────
  async function init() {
    const response = await sendMessage({ type: 'GET_PRICES' });
    if (!response || Object.keys(response.prices).length === 0) {
      console.info('[Sorcery Tracker] No price data yet. Visit TCGPlayer to scrape prices first.');
      return;
    }

    priceData = response.prices;
    console.info(`[Sorcery Tracker] Loaded ${Object.keys(priceData).length} card prices.`);

    injectPrices();
    watchForNavigation();
    startMutationObserver();
  }

  // ─────────────────────────────────────────────
  // SPA navigation detection — Next.js doesn't
  // always fire popstate, so we poll the URL.
  // ─────────────────────────────────────────────
  function watchForNavigation() {
    lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        setTimeout(injectPrices, 800);
      }
    }, 500);
  }

  // ─────────────────────────────────────────────
  // MutationObserver: re-run when Curiosa renders
  // new card rows. The isInjecting guard prevents
  // our own badge insertions from re-triggering
  // this and wiping everything in a loop.
  // ─────────────────────────────────────────────
  function startMutationObserver() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      if (isInjecting) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(injectPrices, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // ─────────────────────────────────────────────
  // Main inject — sets isInjecting around all DOM
  // writes so the observer ignores our own changes.
  // ─────────────────────────────────────────────
  function injectPrices() {
    isInjecting = true;
    try {
      const url = location.href;
      if (url.includes('/decks/')) {
        injectDeckPrices();
      } else if (url.includes('/cards/')) {
        injectCardPagePrice();
      }
    } finally {
      // 50ms gives the browser time to flush our DOM
      // mutations through the observer queue before
      // we re-open it for external changes.
      setTimeout(() => { isInjecting = false; }, 50);
    }
  }

  // ─────────────────────────────────────────────
  // DECK PAGE
  //
  // Curiosa uses Tailwind — no semantic class names.
  // Confirmed markup from DevTools:
  //
  //   <div class="group flex cursor-pointer flex-row justify-between p-1 ...">
  //     <div class="flex ...">               <- LEFT side
  //       <span>3</span>                     <- deck quantity (first integer span)
  //       <span class="group-hover:text-primary ...">Pudge Butcher</span>
  //     </div>
  //     <div class="flex ...">               <- RIGHT side (icons, copy-count bubble)
  //       ...
  //     </div>
  //   </div>
  //
  // Strategy:
  //   - Row    -> div.group containing a .group-hover:text-primary span
  //   - Name   -> .group-hover:text-primary span
  //   - Qty    -> first pure-integer span inside the LEFT child div only
  //              (avoids misreading icon labels or copy-count on the right)
  // ─────────────────────────────────────────────
  function injectDeckPrices() {
    // Wipe previous pass
    document.querySelectorAll('.sorcery-price-badge').forEach(el => el.remove());
    document.getElementById('sorcery-deck-total')?.remove();
    // Clear processed flags so SPA navigation re-scans fresh
    document.querySelectorAll('div.group[data-sorcery-processed]').forEach(el => {
      delete el.dataset.sorceryProcessed;
    });

    let deckTotal = 0;
    let matchedCards = 0;
    const unmatchedCards = [];

    document.querySelectorAll('div.group').forEach((row) => {
      if (row.dataset.sorceryProcessed) return;

      // Name element — our confirmed selector
      const nameEl = row.querySelector('.group-hover\\:text-primary');
      if (!nameEl) return;

      const cardName = nameEl.innerText?.trim();
      if (!cardName) return;

      row.dataset.sorceryProcessed = 'true';

      // ── Quantity ──────────────────────────────
      // Only look in the LEFT child div (row.children[0]).
      // The right side contains action buttons whose
      // text content we must not confuse for a qty.
      let qty = 1;
      const leftDiv = row.children[0];
      if (leftDiv) {
        const spans = leftDiv.querySelectorAll('span');
        for (const span of spans) {
          const txt = span.innerText?.trim();
          if (/^\d+$/.test(txt)) {
            const n = parseInt(txt, 10);
            if (n >= 1 && n <= 4) {
              qty = n;
              break;
            }
          }
        }
      }

      const price = lookupPrice(cardName);

      if (price) {
        matchedCards++;
        deckTotal += price.value * qty;
        // Badge shows unit price; tooltip shows line total when qty > 1
        const badge = makeBadge(price.display);
        if (qty > 1) {
          badge.title = `$${(price.value * qty).toFixed(2)} total (${qty} x ${price.display})`;
        }
        nameEl.appendChild(badge);
      } else {
        unmatchedCards.push(cardName);
      }
    });

    if (matchedCards > 0) {
      injectDeckTotal(deckTotal, matchedCards, unmatchedCards.length);
    }

    if (unmatchedCards.length > 0) {
      console.info('[Sorcery Tracker] Unmatched cards (no TCGPlayer price found):', unmatchedCards);
    }

    if (matchedCards === 0 && unmatchedCards.length === 0) {
      console.info('[Sorcery Tracker] No card rows detected yet — waiting for DOM...');
    }
  }

  // ─────────────────────────────────────────────
  // CARD DETAIL PAGE
  // ─────────────────────────────────────────────
  function injectCardPagePrice() {
    document.querySelectorAll('.sorcery-price-badge').forEach(el => el.remove());

    const titleEl = document.querySelector('h1');
    if (!titleEl) return;

    const cardName = titleEl.innerText?.trim();
    if (!cardName) return;

    const price = lookupPrice(cardName);
    if (price) {
      titleEl.appendChild(makeBadge(price.display, true));
    }
  }

  // ─────────────────────────────────────────────
  // Price lookup — three-tier matching:
  //   1. Exact key match
  //   2. Normalized match (strips set/rarity labels)
  //   3. Fuzzy prefix (handles subtitle variants)
  // ─────────────────────────────────────────────
  function lookupPrice(curiosaName) {
    if (priceData[curiosaName]) return priceData[curiosaName];

    const normalized = normalizeName(curiosaName);
    for (const [storedName, priceObj] of Object.entries(priceData)) {
      if (normalizeName(storedName) === normalized) return priceObj;
    }

    for (const [storedName, priceObj] of Object.entries(priceData)) {
      if (normalizeName(storedName).startsWith(normalized)) return priceObj;
    }

    return null;
  }

  // ─────────────────────────────────────────────
  // Normalize card names for cross-source matching.
  // Must stay in sync with background.js version.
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

  // ─────────────────────────────────────────────
  // Price badge element
  // ─────────────────────────────────────────────
  function makeBadge(displayPrice, large = false) {
    const badge = document.createElement('span');
    badge.className = 'sorcery-price-badge';
    badge.innerText = displayPrice;
    badge.style.cssText = [
      'display: inline-block',
      'background: #1a9c3e',
      'color: #ffffff',
      'font-size: ' + (large ? '14px' : '11px'),
      'font-weight: 600',
      'font-family: sans-serif',
      'padding: ' + (large ? '3px 10px' : '2px 7px'),
      'border-radius: 4px',
      'margin-left: 8px',
      'vertical-align: middle',
      'letter-spacing: 0.02em',
      'cursor: default'
    ].join(';');
    badge.title = 'TCGPlayer market price';
    return badge;
  }

  // ─────────────────────────────────────────────
  // Deck total bar — sticky bar above card list
  // ─────────────────────────────────────────────
  function injectDeckTotal(total, matchedCount, unmatchedCount) {
    const bar = document.createElement('div');
    bar.id = 'sorcery-deck-total';

    const unpricedNote = unmatchedCount > 0
      ? '<span style="opacity:0.55;font-size:11px;margin-left:8px;">(+' + unmatchedCount + ' unpriced)</span>'
      : '';

    bar.innerHTML =
      '<span style="font-size:16px;margin-right:8px;">&#x1F52E;</span>' +
      '<strong style="font-size:15px;">$' + total.toFixed(2) + '</strong>' +
      '<span style="opacity:0.6;font-size:12px;margin-left:8px;">deck total &middot; ' + matchedCount + ' cards priced' + unpricedNote + '</span>';

    bar.style.cssText = [
      'display: flex',
      'align-items: center',
      'background: #1a1a2e',
      'color: #e0e0e0',
      'font-family: sans-serif',
      'padding: 10px 16px',
      'border-radius: 8px',
      'border-left: 4px solid #7c3aed',
      'margin: 8px 0 12px 0',
      'position: sticky',
      'top: 4px',
      'z-index: 9999',
      'box-shadow: 0 2px 10px rgba(0,0,0,0.4)'
    ].join(';');

    // Anchor to the direct parent of the first card row
    // so the bar sits naturally above the list, not at
    // the very top of the page.
    const firstRow = document.querySelector('div.group');
    const container = firstRow?.parentElement || document.querySelector('main') || document.body;
    container.insertBefore(bar, container.firstChild);
  }

  // ─────────────────────────────────────────────
  // Promisified message to background worker
  // ─────────────────────────────────────────────
  function sendMessage(msg) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(msg, resolve);
    });
  }

  // ─────────────────────────────────────────────
  // Start
  // ─────────────────────────────────────────────
  init();
})();