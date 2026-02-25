# 🔮 Sorcery Price Tracker — Chrome Extension

Automatically displays TCGPlayer market prices for **Sorcery: Contested Realm** cards on [Curiosa.io](https://curiosa.io), including deck totals.

---

## File Structure

```
sorcery-price-tracker/
├── manifest.json          # Extension config + permissions
├── background.js          # Service worker: storage, canonical names, messaging
├── content_tcgplayer.js   # Scraper: runs on TCGPlayer, collects card prices
├── content_curiosa.js     # Injector: runs on Curiosa.io, displays prices
├── popup.html             # Extension popup UI
├── popup.js               # Popup logic
└── icons/                 # Add icon16.png, icon48.png, icon128.png here
```

---

## Setup

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer Mode** (top right toggle)
3. Click **Load unpacked** and select this folder
4. The extension icon will appear in your toolbar

---

## How to Use

### Step 1 — Scrape Prices from TCGPlayer
1. Click the extension icon → **"Open TCGPlayer to Scrape"**
2. The TCGPlayer Sorcery listings page will open
3. Scroll through the results — prices are saved automatically as cards load
4. Navigate to page 2, 3, etc. to collect more prices
5. The status banner in the bottom-right of TCGPlayer confirms saves

### Step 2 — View Prices on Curiosa.io
1. Navigate to any deck on Curiosa.io (e.g. `/decks/...`)
2. Price badges will appear next to each card name automatically
3. A sticky **Deck Total** bar will appear at the top of the list

---

## Troubleshooting

### Prices aren't showing on Curiosa
- Make sure you've scraped at least some prices from TCGPlayer first
- Check the extension popup — "Cards priced" should be > 0
- Open DevTools on Curiosa → Console tab and look for `[Sorcery Tracker]` logs
- If cards show as unmatched, the card name on Curiosa may differ from TCGPlayer's listing

### Scraper isn't picking up cards on TCGPlayer
- TCGPlayer updates their CSS class names periodically — the selectors in `content_tcgplayer.js` may need updating
- Open DevTools → Elements tab on a TCGPlayer search results page
- Find the element containing a card name and inspect its class names
- Update the `CARD_CONTAINERS`, `NAME_SELECTORS`, and `PRICE_SELECTORS` arrays in `content_tcgplayer.js`

### Name matching failures (card exists but price won't show)
The `normalizeName()` function in both `background.js` and `content_curiosa.js` strips:
- Set/edition suffixes: `- Alpha`, `- Beta`, `- Gamma`, etc.
- Rarity labels: `Exceptional`, `Elite`, `Ordinary`, `Unique`
- Foil/variant markers
- Parenthetical set codes like `(ALT)`

If a card still doesn't match, console.log the raw name from each side and compare them to find the discrepancy.

---

## Notes on TCGPlayer's ToS
This extension is intended for **personal use only**. Automated or high-volume scraping of TCGPlayer may violate their Terms of Service. The extension scrapes passively as you manually browse, which keeps usage within normal browsing behavior.

For a more reliable long-term solution, consider applying for TCGPlayer's official affiliate/developer API access.

---

## Adding Icons
Place PNG icons in an `icons/` subfolder:
- `icons/icon16.png` (16×16)
- `icons/icon48.png` (48×48)  
- `icons/icon128.png` (128×128)

You can use any Sorcery-themed art or a simple purple gem icon.
