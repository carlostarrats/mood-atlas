# Mood Atlas

Interactive 3D music visualization using the Thayer Model of Mood. Live at https://tarrats.xyz/mood-atlas/

> This file documents the Mood Atlas source app. It lives in `mood-atlas-src/` so it loads only when working on Mood Atlas, not on every portfolio edit.

## Tech Stack
- React + TypeScript + Vite
- Three.js / React Three Fiber for 3D
- Tailwind CSS
- Deezer API for chart data

## Features
- **Personal Mode** - Visualize your Apple Music library by emotion
- **Discover Mode** - Explore global music charts by country (21 regions)
- **Examine Mode** - Deep dive into emotion clusters
- 3D positioning based on energy (Y-axis) and valence (X-axis)
- Color-coded by Thayer quadrants (Happy=Yellow, Sad=Blue, Frantic=Red, Calm=Cyan)

## Source code and GitHub
Location: `mood-atlas-src/`. It is its own git repo, pushed to https://github.com/carlostarrats/mood-atlas (public, branch `main`). The portfolio repo ignores this folder, so `git status` from the portfolio root won't show changes here; run git inside `mood-atlas-src/`.

After changing code here, commit and push it to that repo as well as deploying, so the code isn't left only on Carlos's laptop. `.env` (API keys) is gitignored and stays off GitHub.
```
mood-atlas-src/
├── src/
│   ├── components/     # React components
│   ├── data/           # Static data files
│   │   ├── discoverCharts.json  # Pre-fetched Deezer data
│   │   ├── appleMusicSongs.json # Personal mode data
│   │   └── cityChartData.ts     # Type definitions
│   └── utils/
│       ├── deezerCharts.ts      # Loads static chart data
│       └── emotionAnalysis.ts   # Thayer model logic (9 emotions)
├── scripts/
│   ├── lastfmUtils.js           # Shared Last.fm API client & tag mapping
│   ├── fetchDeezerCharts.js     # Discover mode data refresh
│   ├── processAppleData.js      # Personal mode from CSV (requires Apple Music CSV)
│   ├── enrich.js                # Multi-source enrichment (Last.fm + iTunes + Deezer)
│   └── blend.js                 # Configurable energy/valence/emotion computation
├── .env                         # API keys (gitignored)
└── package.json
```

## Emotion Analysis
**Two-phase pipeline: `enrich.js` (fetch) → `blend.js` (compute)**

Source data is stored permanently in `song.sources.*` and NEVER overwritten by blending. Computed fields (energy, valence, primaryEmotion, emotionScores) are derived from sources and can be recomputed instantly.

### Phase 1: enrich.js — Multi-source data fetching
Fetches raw data from 3 sources and saves to `song.sources.*`. Idempotent — skips already-enriched songs unless forced.

**Sources stored per song:**
- `sources.lastfm` — `{energy, valence, quality: 'track'|'artist'}` from Last.fm tag mapping
- `sources.itunesGenre` — iTunes per-track genre string (e.g. "Alternative", "Punk")
- `sources.deezer` — `{bpm, gain}` from Deezer track data

**Force flags:** `--force-lastfm`, `--force-itunes`, `--force-deezer`

**Caches (gitignored):** `.lastfm-cache.json`, `.itunes-cache.json`, `.deezer-cache.json`

### Phase 2: blend.js — Configurable computation
Pure computation from `song.sources.*`. No API calls. Runs in <1 second. Re-run freely with different config.

**Priority chain:**
1. Last.fm track-level tags (song-specific mood data)
2. Last.fm artist-level tags (specific genres like "punk", "grunge")
3. iTunes genre (broad: "Alternative", "Rock") mapped via GENRE_THAYER table
4. Fallback: `{0.5, 0.5}`

**Blending approach (stretch + offset):**
- Base energy/valence from priority source above
- Stretch values away from 0.5 center to reduce clustering: `energy = 0.5 + (energy - 0.5) * stretchFactor`
- Deezer BPM/gain applied as additive offsets (not weighted averages) for per-track variation
- All config at top of `blend.js` (stretch factors, BPM/gain weights, clamp range)

**9 Emotion Categories** (from `emotionAnalysis.ts`):
| Emotion | Energy | Valence |
|---------|--------|---------|
| Happy | > 0.7 | > 0.7 |
| Energetic | > 0.7 | 0.4–0.7 |
| Angry | > 0.7 | ≤ 0.4 |
| Excited | 0.4–0.7 | > 0.7 |
| Romantic | 0.4–0.7 | 0.4–0.7 |
| Melancholic | 0.3–0.7 | ≤ 0.4 |
| Peaceful | ≤ 0.4 | > 0.5 |
| Calm | ≤ 0.4 | 0.3–0.5 |
| Sad | ≤ 0.3 | ≤ 0.3 |

**API keys:** Required in `mood-atlas-src/.env`:
- `LASTFM_API_KEY` — Free at https://www.last.fm/api/account/create
- iTunes and Deezer APIs are free, no key required

## Updating Discover Charts
Run monthly to refresh global chart data (requires `LASTFM_API_KEY` in `.env`):
```bash
cd mood-atlas-src
node scripts/fetchDeezerCharts.js
npm run build
```

## Updating Personal Mode Data
If you have the Apple Music CSV (initial import):
```bash
cd mood-atlas-src
node scripts/processAppleData.js
```
To enrich with multi-source data (Last.fm + iTunes + Deezer):
```bash
cd mood-atlas-src
node scripts/enrich.js          # Fetches missing source data (~70 min first run, instant after)
node scripts/blend.js           # Computes energy/valence/emotion (<1 sec, re-run freely)
npm run build
```
To re-blend with different config (no API calls, edit CONFIG in blend.js):
```bash
cd mood-atlas-src
node scripts/blend.js
npm run build
```
Data is pre-fetched and bundled (no runtime API calls needed).

## Build & Deploy
Mood Atlas has TWO deployment targets:

### 1. Vercel (PRIMARY — live site)
- **URL:** https://mood-atlas.tarrats.xyz/
- **How:** Vercel deploys from `mood-atlas-src/` source directly
- **vite base:** Must be `'/'` for Vercel
- **Command:** `cd mood-atlas-src && npx vercel --prod`
- **Config:** `.vercel/project.json` in `mood-atlas-src/`

### 2. GitHub Pages (secondary — bundled copy)
- **URL:** https://tarrats.xyz/mood-atlas/
- **How:** Pre-built files copied to `mood-atlas/` folder, committed, pushed to main
- **vite base:** Must be `'/mood-atlas/'` for GitHub Pages (change before building for GH Pages)
- **Command:**
```bash
cd mood-atlas-src
npm run build        # Outputs to dist/
# Copy to tracked folder:
rm -rf ../mood-atlas/assets && cp -r dist/* ../mood-atlas/
```
Then commit the `mood-atlas/` folder changes in the portfolio repo and push.

A full release is three pushes: Vercel deploy, the `mood-atlas/` copy in the portfolio repo, and the source in `mood-atlas-src/` to carlostarrats/mood-atlas.

**IMPORTANT:** When deploying Mood Atlas changes, always deploy to Vercel first (`npx vercel --prod`). The vite `base` should normally stay as `'/'` for Vercel. Only change to `'/mood-atlas/'` when specifically building for GitHub Pages.
