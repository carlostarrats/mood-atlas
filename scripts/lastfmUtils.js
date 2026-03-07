#!/usr/bin/env node

/**
 * Last.fm Mood Tag Utilities
 * Shared utility for fetching crowd-sourced mood tags from Last.fm
 * and mapping them to Thayer model coordinates (energy/valence).
 *
 * Used by both fetchDeezerCharts.js and processAppleData.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ── Tag-to-Thayer dictionary ────────────────────────────────────────
// Maps ~40 common Last.fm mood tags to {energy, valence} coordinates
// Based on MIR (Music Information Retrieval) research and the
// Russell/Thayer circumplex model of affect.
//
// energy: 0 = low arousal, 1 = high arousal
// valence: 0 = negative/unpleasant, 1 = positive/pleasant

const TAG_THAYER_MAP = {
  // High energy, high valence (Happy quadrant)
  'happy': { energy: 0.75, valence: 0.9 },
  'fun': { energy: 0.8, valence: 0.85 },
  'upbeat': { energy: 0.8, valence: 0.8 },
  'feel good': { energy: 0.7, valence: 0.85 },
  'feelgood': { energy: 0.7, valence: 0.85 },
  'joyful': { energy: 0.75, valence: 0.9 },
  'cheerful': { energy: 0.7, valence: 0.85 },
  'party': { energy: 0.9, valence: 0.8 },
  'dance': { energy: 0.85, valence: 0.75 },
  'euphoric': { energy: 0.9, valence: 0.85 },
  'uplifting': { energy: 0.75, valence: 0.85 },
  'summer': { energy: 0.7, valence: 0.8 },
  'groovy': { energy: 0.75, valence: 0.75 },
  'catchy': { energy: 0.7, valence: 0.75 },
  'anthemic': { energy: 0.85, valence: 0.8 },

  // High energy, low valence (Frantic/Angry quadrant)
  'angry': { energy: 0.9, valence: 0.15 },
  'aggressive': { energy: 0.95, valence: 0.1 },
  'intense': { energy: 0.9, valence: 0.35 },
  'dark': { energy: 0.6, valence: 0.2 },
  'heavy': { energy: 0.85, valence: 0.25 },
  'violent': { energy: 0.95, valence: 0.05 },
  'rage': { energy: 0.95, valence: 0.1 },
  'angsty': { energy: 0.75, valence: 0.25 },
  'rebellious': { energy: 0.8, valence: 0.3 },
  'chaotic': { energy: 0.9, valence: 0.2 },
  'anxious': { energy: 0.7, valence: 0.2 },
  'tense': { energy: 0.75, valence: 0.25 },

  // Low energy, low valence (Sad quadrant)
  'sad': { energy: 0.25, valence: 0.15 },
  'melancholy': { energy: 0.3, valence: 0.2 },
  'melancholic': { energy: 0.3, valence: 0.2 },
  'depressing': { energy: 0.15, valence: 0.1 },
  'lonely': { energy: 0.2, valence: 0.15 },
  'heartbreak': { energy: 0.3, valence: 0.1 },
  'bittersweet': { energy: 0.35, valence: 0.35 },
  'nostalgic': { energy: 0.35, valence: 0.4 },
  'wistful': { energy: 0.3, valence: 0.35 },
  'mournful': { energy: 0.2, valence: 0.1 },
  'somber': { energy: 0.2, valence: 0.2 },
  'gloomy': { energy: 0.2, valence: 0.15 },

  // Low energy, high valence (Calm quadrant)
  'chill': { energy: 0.25, valence: 0.7 },
  'calm': { energy: 0.2, valence: 0.7 },
  'relaxing': { energy: 0.15, valence: 0.75 },
  'peaceful': { energy: 0.15, valence: 0.8 },
  'mellow': { energy: 0.3, valence: 0.65 },
  'soothing': { energy: 0.15, valence: 0.75 },
  'dreamy': { energy: 0.3, valence: 0.65 },
  'ambient': { energy: 0.2, valence: 0.6 },
  'ethereal': { energy: 0.25, valence: 0.65 },
  'serene': { energy: 0.15, valence: 0.8 },
  'gentle': { energy: 0.2, valence: 0.7 },
  'tender': { energy: 0.25, valence: 0.65 },

  // Mid-range / cross-quadrant
  'romantic': { energy: 0.4, valence: 0.7 },
  'love': { energy: 0.4, valence: 0.7 },
  'sensual': { energy: 0.45, valence: 0.65 },
  'sexy': { energy: 0.5, valence: 0.6 },
  'passionate': { energy: 0.7, valence: 0.6 },
  'emotional': { energy: 0.45, valence: 0.35 },
  'epic': { energy: 0.85, valence: 0.6 },
  'powerful': { energy: 0.85, valence: 0.5 },
  'energetic': { energy: 0.9, valence: 0.6 },
  'driving': { energy: 0.8, valence: 0.5 },
  'hypnotic': { energy: 0.5, valence: 0.5 },
  'introspective': { energy: 0.3, valence: 0.4 },
  'contemplative': { energy: 0.25, valence: 0.45 },
  'haunting': { energy: 0.35, valence: 0.25 },
  'brooding': { energy: 0.4, valence: 0.2 },
  'moody': { energy: 0.4, valence: 0.3 },
  'atmospheric': { energy: 0.35, valence: 0.5 },

  // ── Genre tags ────────────────────────────────────────────────────
  // Last.fm returns genre tags far more often than mood tags.
  // These mappings are based on MIR research on typical arousal/valence
  // profiles for each genre.

  // Rock family
  'rock': { energy: 0.75, valence: 0.5 },
  'classic rock': { energy: 0.7, valence: 0.55 },
  'alternative': { energy: 0.65, valence: 0.4 },
  'alternative rock': { energy: 0.65, valence: 0.4 },
  'indie': { energy: 0.55, valence: 0.5 },
  'indie rock': { energy: 0.6, valence: 0.45 },
  'garage rock': { energy: 0.8, valence: 0.45 },
  'hard rock': { energy: 0.85, valence: 0.4 },
  'soft rock': { energy: 0.5, valence: 0.65 },
  'psychedelic rock': { energy: 0.65, valence: 0.55 },
  'psychedelic': { energy: 0.6, valence: 0.55 },
  'progressive rock': { energy: 0.6, valence: 0.5 },
  'prog': { energy: 0.6, valence: 0.5 },
  'stoner rock': { energy: 0.75, valence: 0.35 },
  'math rock': { energy: 0.75, valence: 0.45 },
  'noise rock': { energy: 0.85, valence: 0.2 },
  'noise': { energy: 0.9, valence: 0.15 },
  'krautrock': { energy: 0.6, valence: 0.45 },

  // Punk family
  'punk': { energy: 0.9, valence: 0.35 },
  'punk rock': { energy: 0.85, valence: 0.35 },
  'pop punk': { energy: 0.85, valence: 0.55 },
  'post-punk': { energy: 0.7, valence: 0.3 },
  'hardcore': { energy: 0.95, valence: 0.2 },
  'hardcore punk': { energy: 0.95, valence: 0.2 },
  'post-hardcore': { energy: 0.85, valence: 0.3 },
  'ska': { energy: 0.8, valence: 0.75 },
  'ska punk': { energy: 0.85, valence: 0.6 },
  'skate punk': { energy: 0.9, valence: 0.4 },

  // Metal family
  'metal': { energy: 0.9, valence: 0.2 },
  'heavy metal': { energy: 0.9, valence: 0.25 },
  'thrash metal': { energy: 0.95, valence: 0.15 },
  'death metal': { energy: 0.95, valence: 0.1 },
  'black metal': { energy: 0.9, valence: 0.1 },
  'doom metal': { energy: 0.7, valence: 0.15 },
  'doom': { energy: 0.7, valence: 0.15 },
  'sludge': { energy: 0.75, valence: 0.15 },
  'metalcore': { energy: 0.9, valence: 0.25 },
  'nu metal': { energy: 0.85, valence: 0.25 },
  'industrial': { energy: 0.9, valence: 0.15 },
  'industrial rock': { energy: 0.85, valence: 0.2 },

  // Grunge / emo
  'grunge': { energy: 0.75, valence: 0.25 },
  'emo': { energy: 0.7, valence: 0.25 },
  'screamo': { energy: 0.9, valence: 0.15 },

  // Pop family
  'pop': { energy: 0.65, valence: 0.75 },
  'indie pop': { energy: 0.55, valence: 0.65 },
  'synth pop': { energy: 0.7, valence: 0.65 },
  'synthpop': { energy: 0.7, valence: 0.65 },
  'electropop': { energy: 0.75, valence: 0.7 },
  'dream pop': { energy: 0.35, valence: 0.6 },
  'britpop': { energy: 0.7, valence: 0.65 },
  'power pop': { energy: 0.75, valence: 0.7 },
  'chamber pop': { energy: 0.45, valence: 0.6 },
  'art pop': { energy: 0.55, valence: 0.55 },
  'k-pop': { energy: 0.8, valence: 0.8 },
  'j-pop': { energy: 0.7, valence: 0.75 },
  'new wave': { energy: 0.7, valence: 0.55 },

  // Electronic family
  'electronic': { energy: 0.75, valence: 0.6 },
  'house': { energy: 0.8, valence: 0.7 },
  'deep house': { energy: 0.7, valence: 0.65 },
  'techno': { energy: 0.85, valence: 0.45 },
  'trance': { energy: 0.85, valence: 0.65 },
  'drum and bass': { energy: 0.9, valence: 0.5 },
  'dnb': { energy: 0.9, valence: 0.5 },
  'dubstep': { energy: 0.85, valence: 0.3 },
  'edm': { energy: 0.85, valence: 0.7 },
  'idm': { energy: 0.6, valence: 0.4 },
  'electronica': { energy: 0.65, valence: 0.55 },
  'synthwave': { energy: 0.7, valence: 0.65 },
  'retrowave': { energy: 0.7, valence: 0.65 },
  'trip hop': { energy: 0.4, valence: 0.4 },
  'trip-hop': { energy: 0.4, valence: 0.4 },
  'downtempo': { energy: 0.3, valence: 0.55 },
  'chillwave': { energy: 0.35, valence: 0.6 },
  'lo-fi': { energy: 0.3, valence: 0.55 },
  'lofi': { energy: 0.3, valence: 0.55 },
  'glitch': { energy: 0.7, valence: 0.35 },
  'breakbeat': { energy: 0.8, valence: 0.5 },
  'dub': { energy: 0.5, valence: 0.5 },
  'disco': { energy: 0.85, valence: 0.8 },
  'nu disco': { energy: 0.8, valence: 0.75 },

  // Hip hop / rap
  'hip hop': { energy: 0.75, valence: 0.5 },
  'hip-hop': { energy: 0.75, valence: 0.5 },
  'rap': { energy: 0.8, valence: 0.45 },
  'trap': { energy: 0.8, valence: 0.35 },
  'boom bap': { energy: 0.7, valence: 0.5 },
  'conscious hip hop': { energy: 0.65, valence: 0.45 },
  'underground hip hop': { energy: 0.7, valence: 0.4 },
  'old school hip hop': { energy: 0.75, valence: 0.55 },

  // R&B / Soul / Funk
  'rnb': { energy: 0.5, valence: 0.6 },
  'r&b': { energy: 0.5, valence: 0.6 },
  'soul': { energy: 0.55, valence: 0.6 },
  'neo-soul': { energy: 0.45, valence: 0.6 },
  'neo soul': { energy: 0.45, valence: 0.6 },
  'funk': { energy: 0.8, valence: 0.75 },
  'gospel': { energy: 0.65, valence: 0.75 },
  'motown': { energy: 0.65, valence: 0.7 },

  // Jazz
  'jazz': { energy: 0.4, valence: 0.6 },
  'smooth jazz': { energy: 0.3, valence: 0.65 },
  'bebop': { energy: 0.7, valence: 0.55 },
  'free jazz': { energy: 0.8, valence: 0.3 },
  'fusion': { energy: 0.65, valence: 0.55 },
  'acid jazz': { energy: 0.6, valence: 0.6 },

  // Blues / Country / Folk
  'blues': { energy: 0.45, valence: 0.35 },
  'country': { energy: 0.55, valence: 0.6 },
  'folk': { energy: 0.35, valence: 0.6 },
  'folk rock': { energy: 0.5, valence: 0.55 },
  'indie folk': { energy: 0.4, valence: 0.55 },
  'americana': { energy: 0.5, valence: 0.55 },
  'bluegrass': { energy: 0.65, valence: 0.6 },
  'singer-songwriter': { energy: 0.35, valence: 0.5 },

  // Classical / Orchestral
  'classical': { energy: 0.35, valence: 0.6 },
  'orchestra': { energy: 0.5, valence: 0.55 },
  'orchestral': { energy: 0.5, valence: 0.55 },
  'soundtrack': { energy: 0.5, valence: 0.5 },
  'film score': { energy: 0.5, valence: 0.5 },
  'minimalism': { energy: 0.2, valence: 0.55 },
  'modern classical': { energy: 0.35, valence: 0.5 },
  'piano': { energy: 0.3, valence: 0.6 },

  // Reggae / Latin / World
  'reggae': { energy: 0.55, valence: 0.7 },
  'latin': { energy: 0.75, valence: 0.75 },
  'bossa nova': { energy: 0.3, valence: 0.7 },
  'afrobeat': { energy: 0.8, valence: 0.7 },
  'world': { energy: 0.5, valence: 0.6 },
  'world music': { energy: 0.5, valence: 0.6 },

  // Shoegaze / Post-rock / Goth
  'shoegaze': { energy: 0.5, valence: 0.45 },
  'post-rock': { energy: 0.55, valence: 0.4 },
  'post rock': { energy: 0.55, valence: 0.4 },
  'goth': { energy: 0.6, valence: 0.2 },
  'gothic': { energy: 0.6, valence: 0.2 },
  'darkwave': { energy: 0.6, valence: 0.25 },
  'coldwave': { energy: 0.55, valence: 0.25 },

  // New age / Experimental
  'new age': { energy: 0.2, valence: 0.7 },
  'experimental': { energy: 0.6, valence: 0.4 },
  'avant-garde': { energy: 0.6, valence: 0.35 },
  'art rock': { energy: 0.6, valence: 0.45 },
};

// Normalize a tag for dictionary lookup
function normalizeTag(tag) {
  return tag.toLowerCase().trim();
}

// ── Cache ────────────────────────────────────────────────────────────

const CACHE_PATH = path.join(__dirname, '.lastfm-cache.json');

let cache = {};

function loadCache() {
  try {
    if (fs.existsSync(CACHE_PATH)) {
      cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
    }
  } catch {
    cache = {};
  }
}

function saveCache() {
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache));
}

function getCacheKey(artist, title) {
  return `${artist.toLowerCase().trim()}|||${title.toLowerCase().trim()}`;
}

function getArtistCacheKey(artist) {
  return `artist|||${artist.toLowerCase().trim()}`;
}

// ── Rate limiter ─────────────────────────────────────────────────────

let lastRequestTime = 0;
const MIN_DELAY_MS = 200; // 5 requests/second max

async function rateLimitedFetch(url) {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < MIN_DELAY_MS) {
    await new Promise(r => setTimeout(r, MIN_DELAY_MS - elapsed));
  }
  lastRequestTime = Date.now();
  return fetch(url);
}

// ── Last.fm API calls ────────────────────────────────────────────────

const LASTFM_BASE = 'https://ws.audioscrobbler.com/2.0/';

async function fetchTrackTags(artist, title, apiKey) {
  const url = `${LASTFM_BASE}?method=track.getTopTags&artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(title)}&api_key=${apiKey}&format=json`;

  try {
    const res = await rateLimitedFetch(url);
    if (!res.ok) return [];

    const data = await res.json();
    if (data.error || !data.toptags || !data.toptags.tag) return [];

    return data.toptags.tag.map(t => ({
      name: t.name,
      count: parseInt(t.count) || 0,
    }));
  } catch {
    return [];
  }
}

async function fetchArtistTags(artist, apiKey) {
  const url = `${LASTFM_BASE}?method=artist.getTopTags&artist=${encodeURIComponent(artist)}&api_key=${apiKey}&format=json`;

  try {
    const res = await rateLimitedFetch(url);
    if (!res.ok) return [];

    const data = await res.json();
    if (data.error || !data.toptags || !data.toptags.tag) return [];

    return data.toptags.tag.map(t => ({
      name: t.name,
      count: parseInt(t.count) || 0,
    }));
  } catch {
    return [];
  }
}

// ── Tag → Thayer conversion ──────────────────────────────────────────

function tagsToThayer(tags) {
  // Filter to mood-only tags (ones that exist in our dictionary)
  const moodTags = tags
    .map(t => ({
      ...t,
      normalized: normalizeTag(t.name),
    }))
    .filter(t => TAG_THAYER_MAP[t.normalized]);

  if (moodTags.length === 0) return null;

  // Weighted average by Last.fm tag count
  let totalWeight = 0;
  let weightedEnergy = 0;
  let weightedValence = 0;

  for (const tag of moodTags) {
    const weight = Math.max(tag.count, 1); // min weight of 1
    const coords = TAG_THAYER_MAP[tag.normalized];
    weightedEnergy += coords.energy * weight;
    weightedValence += coords.valence * weight;
    totalWeight += weight;
  }

  return {
    energy: weightedEnergy / totalWeight,
    valence: weightedValence / totalWeight,
    tagCount: moodTags.length,
  };
}

// ── Main public function ─────────────────────────────────────────────

/**
 * Look up mood coordinates for a track via Last.fm tags.
 * Fallback chain: track tags → artist tags → null
 *
 * Returns { energy, valence, dataQuality } or null if no data.
 * dataQuality is 'track', 'artist', or null (caller should use 'fallback').
 */
async function lookupTrackMood(artist, title, apiKey) {
  if (Object.keys(cache).length === 0) loadCache(); // load once, not every call

  const trackKey = getCacheKey(artist, title);

  // Check track cache
  if (cache[trackKey] !== undefined) {
    return cache[trackKey]; // may be null (cached miss)
  }

  // 1. Try track-level tags
  const trackTags = await fetchTrackTags(artist, title, apiKey);
  const trackResult = tagsToThayer(trackTags);

  if (trackResult) {
    const result = {
      energy: trackResult.energy,
      valence: trackResult.valence,
      dataQuality: 'track',
    };
    cache[trackKey] = result;
    return result;
  }

  // 2. Try artist-level tags (check artist cache first)
  const artistKey = getArtistCacheKey(artist);
  let artistResult;

  if (cache[artistKey] !== undefined) {
    artistResult = cache[artistKey];
  } else {
    const artistTags = await fetchArtistTags(artist, apiKey);
    artistResult = tagsToThayer(artistTags);
    cache[artistKey] = artistResult; // cache even if null
  }

  if (artistResult) {
    const result = {
      energy: artistResult.energy,
      valence: artistResult.valence,
      dataQuality: 'artist',
    };
    cache[trackKey] = result;
    return result;
  }

  // 3. No data — cache the miss
  cache[trackKey] = null;
  return null;
}

/**
 * Initialize the cache (call once at script start)
 */
function initCache() {
  loadCache();
  const size = Object.keys(cache).length;
  if (size > 0) {
    console.log(`  Cache loaded: ${size} entries`);
  }
}

/**
 * Persist the cache to disk (call at script end)
 */
function flushCache() {
  saveCache();
  console.log(`  Cache saved: ${Object.keys(cache).length} entries`);
}

/**
 * Get current cache stats
 */
function getCacheStats() {
  return {
    total: Object.keys(cache).length,
    trackHits: Object.keys(cache).filter(k => !k.startsWith('artist|||')).length,
    artistHits: Object.keys(cache).filter(k => k.startsWith('artist|||')).length,
  };
}

export {
  lookupTrackMood,
  tagsToThayer,
  initCache,
  flushCache,
  getCacheStats,
  TAG_THAYER_MAP,
};
