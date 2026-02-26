// content_curiosa.js
// Runs on curiosa.io. Injects TCGPlayer prices into deck and collection pages.
//
// Set resolution:
//   Curiosa loads the full deck card list via a single tRPC GET request:
//     /api/trpc/deck.getDecklistById?batch=1&input=...
//   Each entry in the response contains a top-level `variant` object with
//   `variant.setCard.set.name` — the EXACT set the deck builder chose.
//   We intercept this one request, build the full cardSetMap in one shot,
//   then inject precise set-aware prices immediately.

(function () {
  'use strict';

  // ─────────────────────────────────────────────
  // State
  // ─────────────────────────────────────────────
  let priceData     = {};   // "CardName|set-slug" and "CardName" → price obj
  let cardSetMap    = {};   // cardName.toLowerCase() → setSlug
  let lastUrl       = '';
  let observer      = null;
  let debounceTimer = null;
  let isInjecting   = false;
  let deckResolved  = false; // true once getDecklist has been parsed

  // ─────────────────────────────────────────────
  // Set name → TCGPlayer URL slug mapping.
  // Extend this as new Sorcery sets release.
  // Set codes from Curiosa: alp, bet, ath, goh, pro
  // ─────────────────────────────────────────────
  const SET_NAME_TO_SLUG = {
    'alpha':              'alpha',
    'beta':               'beta',
    'arthurian legends':  'arthurian-legends',
    'gothic horrors':     'gothic-horrors',
    'promotional':        'promotional',
  };

  // Also map by set code directly as a fallback
  const SET_CODE_TO_SLUG = {
    'alp': 'alpha',
    'bet': 'beta',
    'ath': 'arthurian-legends',
    'goh': 'gothic-horrors',
    'pro': 'promotional',
  };

  function resolveSetSlug(setName, setCode) {
    // Try name first
    const byName = SET_NAME_TO_SLUG[setName?.toLowerCase().trim()];
    if (byName) return byName;
    // Try code
    const byCode = SET_CODE_TO_SLUG[setCode?.toLowerCase().trim()];
    if (byCode) return byCode;
    // Last resort: slugify the name
    return setName?.toLowerCase().trim().replace(/\s+/g, '-') || 'unknown';
  }

  // ─────────────────────────────────────────────
  // Intercept fetch to catch the tRPC decklist
  // request. This is a GET to:
  //   /api/trpc/deck.getDecklistById?batch=1&input=...
  //
  // The response shape per card entry:
  // {
  //   card: { name: "Apprentice Wizard", slug: "..." },
  //   variant: {
  //     slug: "alp-apprentice_wizard-b-s",
  //     setCard: {
  //       set: { code: "alp", name: "Alpha" }
  //     }
  //   },
  //   quantity: 3
  // }
  // ─────────────────────────────────────────────
  function interceptFetch() {
    const originalFetch = window.fetch;
    window.fetch = async function (...args) {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
      const response = await originalFetch.apply(this, args);

      if (url?.includes('deck.getDecklistById')) {
        response.clone().json().then(data => {
          handleDecklistResponse(data);
        }).catch(e => {
          console.warn('[Sorcery Tracker] Failed to parse decklist response:', e.message);
        });
      }

      return response;
    };
  }

  // ─────────────────────────────────────────────
  // Parse the tRPC decklist response.
  // tRPC batch responses are wrapped in an array:
  // [ { result: { data: { json: [ ...cardEntries ] } } } ]
  // ─────────────────────────────────────────────
  function handleDecklistResponse(data) {
    try {
      // tRPC batch wraps in array
      const batch = Array.isArray(data) ? data : [data];
      let entries = null;

      for (const item of batch) {
        const json = item?.result?.data?.json;
        if (Array.isArray(json) && json.length > 0 && json[0]?.card) {
          entries = json;
          break;
        }
      }

      if (!entries) {
        console.warn('[Sorcery Tracker] Could not find card entries in decklist response.');
        return;
      }

      let resolved = 0;
      for (const entry of entries) {
        const cardName = entry?.card?.name?.trim();
        if (!cardName) continue;

        // The variant object tells us EXACTLY which set this card is from
        const set     = entry?.variant?.setCard?.set;
        const setName = set?.name?.trim();
        const setCode = set?.code?.trim();

        if (!setName && !setCode) continue;

        const slug = resolveSetSlug(setName, setCode);
        cardSetMap[cardName.toLowerCase()] = slug;
        resolved++;
      }

      console.info(`[Sorcery Tracker] Decklist resolved: ${resolved}/${entries.length} cards mapped to sets.`);
      deckResolved = true;

      // Re-inject with precise set data now available
      if (location.href.includes('/decks/')) {
        setTimeout(injectPrices, 50);
      }
    } catch (e) {
      console.warn('[Sorcery Tracker] Error parsing decklist:', e.message);
    }
  }

  // ─────────────────────────────────────────────
  // Actively fetch the decklist via tRPC so we
  // are never dependent on intercepting Curiosa's
  // own request (which fires before our script
  // at document_idle). We construct the URL from
  // the deck ID in the page URL.
  //
  // tRPC batch GET pattern:
  //   /api/trpc/deck.getDecklistById?batch=1
  //     &input={"0":{"json":{"id":"<deckId>","tracking":false}}}
  // ─────────────────────────────────────────────
  async function fetchDecklist(deckId) {
    try {
      const input = encodeURIComponent(JSON.stringify({
        "0": { "json": { "id": deckId, "tracking": false } }
      }));
      const url = `/api/trpc/deck.getDecklistById?batch=1&input=${input}`;
      console.info('[Sorcery Tracker] Fetching decklist for deck:', deckId);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      handleDecklistResponse(data);
    } catch (e) {
      console.warn('[Sorcery Tracker] Failed to fetch decklist:', e.message);
    }
  }

  function getDeckIdFromUrl(href) {
    const match = href.match(/\/decks\/([a-z0-9]+)/i);
    return match ? match[1] : null;
  }

  // ─────────────────────────────────────────────
  // Init
  // ─────────────────────────────────────────────
  async function init() {
    interceptFetch();

    const response = await sendMessage({ type: 'GET_PRICES' });
    if (!response || Object.keys(response.prices).length === 0) {
      console.info('[Sorcery Tracker] No price data yet. Visit TCGPlayer price guides first.');
      return;
    }

    priceData = response.prices;
    console.info(`[Sorcery Tracker] Loaded ${Object.keys(priceData).length} price entries.`);

    // Inject immediately with name-only fallback
    injectPrices();
    watchForNavigation();
    startMutationObserver();

    // Actively fetch the decklist — don't wait for interception
    const deckId = getDeckIdFromUrl(location.href);
    if (deckId) fetchDecklist(deckId);
  }

  // ─────────────────────────────────────────────
  // SPA navigation detection — reset state and
  // re-fetch decklist on deck page changes
  // ─────────────────────────────────────────────
  function watchForNavigation() {
    lastUrl = location.href;
    setInterval(() => {
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        deckResolved = false;
        cardSetMap   = {};
        // Fetch the new deck's data
        const deckId = getDeckIdFromUrl(location.href);
        if (deckId) fetchDecklist(deckId);
        setTimeout(injectPrices, 800);
      }
    }, 500);
  }

  // ─────────────────────────────────────────────
  // MutationObserver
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

  function injectPrices() {
    isInjecting = true;
    try {
      const url = location.href;
      if (url.includes('/decks/')) {
        injectDeckPrices();
      } else if (url.includes('/collection')) {
        injectCollectionPrices();
      } else if (url.includes('/cards/')) {
        injectCardPagePrice();
      }
    } finally {
      setTimeout(() => { isInjecting = false; }, 50);
    }
  }

  // ─────────────────────────────────────────────
  // DECK PAGE injection
  // ─────────────────────────────────────────────
  function injectDeckPrices() {
    document.querySelectorAll('.sorcery-price-badge').forEach(el => el.remove());
    document.getElementById('sorcery-deck-total')?.remove();
    document.querySelectorAll('div.group[data-sorcery-processed]').forEach(el => {
      delete el.dataset.sorceryProcessed;
    });

    let deckTotal    = 0;
    let matchedCards = 0;
    let totalQty     = 0;
    const unmatchedCards = [];

    document.querySelectorAll('div.group').forEach((row) => {
      if (row.dataset.sorceryProcessed) return;

      const nameEl = row.querySelector('.group-hover\\:text-primary');
      if (!nameEl) return;

      const cardName = nameEl.innerText?.trim();
      if (!cardName) return;

      row.dataset.sorceryProcessed = 'true';

      // Quantity: first integer 1–4 in left child div
      let qty = 1;
      const leftDiv = row.children[0];
      if (leftDiv) {
        for (const span of leftDiv.querySelectorAll('span')) {
          const txt = span.innerText?.trim();
          if (/^\d+$/.test(txt)) {
            const n = parseInt(txt, 10);
            if (n >= 1 && n <= 4) { qty = n; break; }
          }
        }
      }

      // Detect foil: Curiosa adds "underline-sparkle" class to foil card names
      const isFoil = nameEl.classList.contains('underline-sparkle') ||
                     !!nameEl.closest('.underline-sparkle') ||
                     !!nameEl.querySelector('.underline-sparkle');

      const price = lookupPrice(cardName, isFoil);

      if (price) {
        matchedCards++;
        totalQty += qty;
        deckTotal += price.value * qty;
        const badge = makeBadge(price.display, price.set, false, isFoil, price.url);
        if (qty > 1) {
          badge.title = `$${(price.value * qty).toFixed(2)} total (${qty} × ${price.display})${price.set ? ' — ' + price.set : ''}${isFoil ? ' · Foil' : ''}`;
        }
        nameEl.appendChild(badge);
      } else {
        unmatchedCards.push(cardName + (isFoil ? ' (foil)' : ''));
      }
    });

    if (matchedCards > 0) {
      injectDeckTotal(deckTotal, matchedCards, totalQty, unmatchedCards.length);
    }

    if (unmatchedCards.length > 0) {
      console.info('[Sorcery Tracker] Unmatched cards:', unmatchedCards);
    }
  }


  // ─────────────────────────────────────────────
  // COLLECTION PAGE injection
  //
  // Markup structure (from confirmed Curiosa HTML):
  //   <td class="hover:text-primary flex select-none flex-col ...">
  //     <!-- Top row: total qty + card name -->
  //     <div class="flex h-[24px] cursor-pointer flex-row items-center justify-between">
  //       <div>
  //         <span class="inline-block min-w-[30px] px-2">2</span>   ← total qty
  //         <span class="relative select-none false">Mix Terra</span> ← card name
  //       </div>
  //     </div>
  //     <!-- Collapsible set breakdown rows -->
  //     <div class="inset-arrow-target flex items-center pl-6">
  //       <span class="inline-block pr-3 min-w-[20px]">2</span>   ← qty per set
  //       <div class="italic flex items-center whitespace-nowrap">
  //         <span>Beta</span>                                       ← set display name
  //       </div>
  //     </div>
  //   </td>
  //
  // Strategy: read set name & qty directly from the DOM sub-rows.
  // No extra fetch needed — the data is already in the page.
  // ─────────────────────────────────────────────
  function injectCollectionPrices() {
    // Clean up previous injections
    document.querySelectorAll('.sorcery-price-badge').forEach(el => el.remove());
    document.querySelectorAll('.sorcery-set-price-line').forEach(el => el.remove());
    document.getElementById('sorcery-collection-total')?.remove();
    document.querySelectorAll('[data-sorcery-processed]').forEach(el => {
      delete el.dataset.sorceryProcessed;
    });

    let collectionTotal = 0;
    let matchedCards    = 0;
    let totalQty        = 0;
    let uniqueCards     = 0;
    let unmatchedCount  = 0;

    // Each card is a <td> with these classes
    // Find card rows structurally — avoids CSS-escaping Tailwind's hover: classes.
    const nameSpans = document.querySelectorAll('td span.relative.select-none');
    const cardRows  = [...new Set([...nameSpans].map(s => s.closest('td')).filter(Boolean))];

    cardRows.forEach(row => {
      if (row.dataset.sorceryProcessed) return;
      row.dataset.sorceryProcessed = 'true';

      // Get card name from the name span
      const nameEl = row.querySelector('span.relative.select-none');
      if (!nameEl) return;
      const cardName = nameEl.innerText?.trim();
      if (!cardName) return;

      // Detect foil from underline-sparkle on the name span
      const isFoil = nameEl.classList.contains('underline-sparkle') ||
                     !!nameEl.closest('.underline-sparkle');

      // Top-level quantity — always visible regardless of accordion state.
      // Lives in the first <span class="inline-block min-w-[30px] px-2"> in the row.
      const topQtyEl  = row.querySelector('span.inline-block');
      const topQty    = parseInt(topQtyEl?.innerText?.trim(), 10) || 1;

      // Find all set sub-rows in the collapsible section (only present when open)
      const setRows = row.querySelectorAll('.inset-arrow-target');

      if (setRows.length === 0) {
        // Accordion is closed — use top-level qty + name-only price fallback.
        // We still count qty accurately from the top-level span.
        const price = lookupPrice(cardName, isFoil);
        if (price) {
          uniqueCards++;
          matchedCards++;
          totalQty        += topQty;
          collectionTotal += price.value * topQty;
          const badge = makeBadge(
            topQty > 1 ? `$${(price.value * topQty).toFixed(2)}` : price.display,
            price.set, false, isFoil, price.url
          );
          if (topQty > 1) {
            badge.title = `${topQty} × ${price.display}${price.set ? ' — ' + price.set : ''} · TCGPlayer`;
          }
          nameEl.appendChild(badge);
        } else {
          unmatchedCount++;
        }
        return;
      }

      // Accordion is open — process each set sub-row individually for precise pricing.
      let cardHasAnyPrice = false;
      setRows.forEach(setRow => {
        // Qty for this specific set
        const qtyEl = setRow.querySelector('span.inline-block');
        const qty   = parseInt(qtyEl?.innerText?.trim(), 10) || 1;

        // Set name
        const setNameEl      = setRow.querySelector('div.italic span');
        const setDisplayName = setNameEl?.innerText?.trim();
        if (!setDisplayName) return;

        // Detect foil at sub-row level
        const rowIsFoil = isFoil ||
                          setDisplayName.toLowerCase().includes('foil') ||
                          !!setRow.querySelector('.underline-sparkle');

        // Clean set name (strip " (Foil)" suffix if present)
        const cleanSetName = setDisplayName.replace(/\s*\(foil\)\s*$/i, '').trim();
        const setSlug      = resolveSetSlug(cleanSetName, null);

        const price = lookupPriceBySlug(cardName, setSlug, rowIsFoil);

        if (price) {
          cardHasAnyPrice  = true;
          const lineTotal  = price.value * qty;
          collectionTotal += lineTotal;
          totalQty        += qty;
          matchedCards++;

          const badge = makeBadge(
            qty > 1 ? `$${lineTotal.toFixed(2)}` : price.display,
            null, false, rowIsFoil, price.url
          );
          badge.title = qty > 1
            ? `${qty} × ${price.display} — ${cleanSetName}${rowIsFoil ? ' Foil' : ''} · TCGPlayer`
            : `${cleanSetName}${rowIsFoil ? ' Foil' : ''} · TCGPlayer market price`;

          setNameEl.parentElement.appendChild(badge);
        } else {
          unmatchedCount++;
        }
      });

      if (!cardHasAnyPrice) unmatchedCount++;
      if (cardHasAnyPrice) uniqueCards++;
    });

    if (matchedCards > 0) {
      injectCollectionTotal(collectionTotal, uniqueCards, totalQty, unmatchedCount);
    }

    if (unmatchedCount > 0) {
      console.info(`[Sorcery Tracker] Collection: ${unmatchedCount} unmatched entries`);
    }
  }

  // Direct lookup by explicit set slug — used for collection where
  // we read the set name straight from the DOM sub-rows.
  function lookupPriceBySlug(cardName, setSlug, isFoil = false) {
    const foilSuffix = isFoil ? '|foil' : '';
    const normalized = normalizeName(cardName);

    // 1: Exact "CardName|set-slug[|foil]"
    const exact = `${cardName}|${setSlug}${foilSuffix}`;
    if (priceData[exact]) return priceData[exact];

    // 2: Normalized name + set slug
    for (const [key, obj] of Object.entries(priceData)) {
      if (isFoil && !key.endsWith('|foil')) continue;
      if (!isFoil && key.endsWith('|foil')) continue;
      const parts = key.split('|');
      if (parts.length < 2) continue;
      if (normalizeName(parts[0]) === normalized && parts[1] === setSlug) return obj;
    }

    // 3: Fall back to name-only
    return lookupPrice(cardName, isFoil);
  }

  // ─────────────────────────────────────────────
  // Collection total bar — injected above the
  // Quick Filters row
  // ─────────────────────────────────────────────
  function injectCollectionTotal(total, uniqueCount, totalQty, unmatchedCount) {
    const bar = document.createElement('div');
    bar.id = 'sorcery-collection-total';

    const unpricedNote = unmatchedCount > 0
      ? `<span style="opacity:0.45;font-size:11px;margin-left:8px;">(+${unmatchedCount} unpriced)</span>`
      : '';

    const cardCountNote = totalQty !== uniqueCount
      ? `${uniqueCount} unique · ${totalQty} total`
      : `${uniqueCount} cards`;

    bar.innerHTML =
      '<span style="font-size:16px;margin-right:8px;">&#x1F52E;</span>' +
      `<strong style="font-size:15px;">$${total.toFixed(2)}</strong>` +
      `<span style="opacity:0.6;font-size:12px;margin-left:8px;">collection value &middot; ${cardCountNote}${unpricedNote}</span>`;

    bar.style.cssText = [
      'display:flex', 'align-items:center',
      'background:#1a1a2e', 'color:#e0e0e0',
      'font-family:sans-serif', 'padding:10px 16px',
      'border-radius:8px', 'border-left:4px solid #f59e0b',
      'margin:8px 0 12px 0',
      'z-index:9998', 'box-shadow:0 2px 10px rgba(0,0,0,0.4)',
    ].join(';');

    // Insert directly before the first card <td> — i.e. just above the card list,
    // below Quick Filters / Advanced Search / results count row.
    const firstCardTd = document.querySelector('td span.relative.select-none')?.closest('td');
    if (firstCardTd?.parentElement) {
      firstCardTd.parentElement.insertBefore(bar, firstCardTd);
    } else {
      // Fallback: append to main
      const main = document.querySelector('main') || document.body;
      main.appendChild(bar);
    }
  }

  // ─────────────────────────────────────────────
  // CARD DETAIL PAGE injection
  // ─────────────────────────────────────────────
  function injectCardPagePrice() {
    document.querySelectorAll('.sorcery-price-badge').forEach(el => el.remove());
    const titleEl = document.querySelector('h1');
    if (!titleEl) return;
    const cardName = titleEl.innerText?.trim();
    if (!cardName) return;
    // Check for foil indicator on card detail page
    const isFoil = !!document.querySelector('.underline-sparkle');
    const price = lookupPrice(cardName, isFoil);
    if (price) titleEl.appendChild(makeBadge(price.display, price.set, true, isFoil, price.url));
  }

  // ─────────────────────────────────────────────
  // Price lookup — set-aware with foil support
  //
  // When isFoil=true, keys tried are the "|foil" variants:
  //   1. "CardName|set-slug|foil"
  //   2. Normalized "CardName|set-slug|foil"
  //   3. "CardName|foil"
  //   4. Normalized "CardName|foil"
  //   5. Fuzzy prefix on "CardName|foil"
  // When isFoil=false, same tiers without "|foil".
  // ─────────────────────────────────────────────
  function lookupPrice(cardName, isFoil = false) {
    const knownSlug = cardSetMap[cardName.toLowerCase()];
    const foilSuffix = isFoil ? '|foil' : '';
    const normalized = normalizeName(cardName);

    // 1: Exact set-aware
    if (knownSlug) {
      const setKey = `${cardName}|${knownSlug}${foilSuffix}`;
      if (priceData[setKey]) return priceData[setKey];
    }

    // 2: Normalized set-aware
    if (knownSlug) {
      for (const [key, obj] of Object.entries(priceData)) {
        if (isFoil && !key.endsWith('|foil')) continue;
        if (!isFoil && key.endsWith('|foil')) continue;
        const parts = key.split('|');
        if (parts.length < 2) continue;
        if (normalizeName(parts[0]) === normalized && parts[1] === knownSlug) return obj;
      }
    }

    // 3: Name-only exact
    const nameOnlyKey = `${cardName}${foilSuffix}`;
    if (priceData[nameOnlyKey]) return priceData[nameOnlyKey];

    // 4: Name-only normalized
    for (const [key, obj] of Object.entries(priceData)) {
      if (isFoil && !key.endsWith('|foil')) continue;
      if (!isFoil && key.endsWith('|foil')) continue;
      const basePart = key.split('|')[0];
      // skip set-aware keys (they have a set slug as second segment)
      const segments = key.split('|');
      if (!isFoil && segments.length > 1) continue;
      if (isFoil && segments.length > 2) continue;
      if (normalizeName(basePart) === normalized) return obj;
    }

    // 5: Fuzzy prefix name-only
    for (const [key, obj] of Object.entries(priceData)) {
      if (isFoil && !key.endsWith('|foil')) continue;
      if (!isFoil && key.endsWith('|foil')) continue;
      const segments = key.split('|');
      if (!isFoil && segments.length > 1) continue;
      if (isFoil && segments.length > 2) continue;
      if (normalizeName(segments[0]).startsWith(normalized)) return obj;
    }

    return null;
  }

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
  // Price badge
  // ─────────────────────────────────────────────
  function makeBadge(displayPrice, setName, large = false, foil = false, url = null) {
    const titleParts = [];
    if (setName) titleParts.push(setName);
    if (foil) titleParts.push('Foil');
    titleParts.push('TCGPlayer market price');
    const title = titleParts.join(' · ');

    const bg    = foil ? 'linear-gradient(135deg,#b8860b,#ffd700,#b8860b)' : '#1a9c3e';
    const color = foil ? '#1a1a2e' : '#ffffff';
    const cssText = [
      'display:inline-block',
      'background:' + bg,
      'color:' + color,
      'font-size:' + (large ? '14px' : '11px'),
      'font-weight:700',
      'font-family:sans-serif',
      'padding:' + (large ? '3px 10px' : '2px 7px'),
      'border-radius:4px',
      'margin-left:8px',
      'vertical-align:middle',
      'letter-spacing:0.02em',
      'text-decoration:none',
    ].join(';');

    if (url) {
      // Wrap in a link to the TCGPlayer PDP
      const link = document.createElement('a');
      link.className = 'sorcery-price-badge';
      link.href      = url;
      link.target    = '_blank';
      link.rel       = 'noopener noreferrer';
      link.innerText = (foil ? '✨ ' : '') + displayPrice;
      link.title     = title;
      link.style.cssText = cssText + ';cursor:pointer';
      return link;
    }

    const badge = document.createElement('span');
    badge.className    = 'sorcery-price-badge';
    badge.innerText    = (foil ? '✨ ' : '') + displayPrice;
    badge.title        = title;
    badge.style.cssText = cssText + ';cursor:default';
    return badge;
  }

  // ─────────────────────────────────────────────
  // Deck total bar
  // ─────────────────────────────────────────────
  function injectDeckTotal(total, uniqueCount, totalQty, unmatchedCount) {
    const bar = document.createElement('div');
    bar.id = 'sorcery-deck-total';

    const unpricedNote = unmatchedCount > 0
      ? `<span style="opacity:0.45;font-size:11px;margin-left:8px;">(+${unmatchedCount} unpriced)</span>`
      : '';

    const cardCountNote = totalQty !== uniqueCount
      ? `${uniqueCount} unique · ${totalQty} total`
      : `${uniqueCount} cards`;

    bar.innerHTML =
      '<span style="font-size:16px;margin-right:8px;">&#x1F52E;</span>' +
      `<strong style="font-size:15px;">$${total.toFixed(2)}</strong>` +
      `<span style="opacity:0.6;font-size:12px;margin-left:8px;">deck total &middot; ${cardCountNote}${unpricedNote}</span>`;

    bar.style.cssText = [
      'display:flex', 'align-items:center',
      'background:#1a1a2e', 'color:#e0e0e0',
      'font-family:sans-serif', 'padding:10px 16px',
      'border-radius:8px', 'border-left:4px solid #7c3aed',
      'margin:8px 0 12px 0', 'position:sticky', 'top:4px',
      'z-index:9998', 'box-shadow:0 2px 10px rgba(0,0,0,0.4)',
    ].join(';');

    const firstRow  = document.querySelector('div.group');
    const container = firstRow?.parentElement || document.querySelector('main') || document.body;
    container.insertBefore(bar, container.firstChild);
  }

  function sendMessage(msg) {
    return new Promise(resolve => chrome.runtime.sendMessage(msg, resolve));
  }

  init();
})();