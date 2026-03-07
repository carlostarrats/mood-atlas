#!/usr/bin/env node

/**
 * enrich.js — Fetches raw data from all sources and saves to song.sources.*
 *
 * NEVER touches energy, valence, primaryEmotion, or emotionScores.
 * Those are computed by blend.js from the stored source data.
 *
 * Sources:
 *   sources.lastfm      — { energy, valence, quality: 'track'|'artist' } or null
 *   sources.itunesGenre  — "Punk", "Alternative", etc. or null
 *   sources.deezer       — { bpm, gain } or null
 *
 * Idempotent: skips songs that already have data for a source.
 * Re-run safely — only fetches what's missing.
 *
 * Usage: node scripts/enrich.js [--force-lastfm] [--force-itunes] [--force-deezer]
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { lookupTrackMood, initCache, flushCache } from './lastfmUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

config({ path: path.join(__dirname, '../.env') });

const LASTFM_API_KEY = process.env.LASTFM_API_KEY;
const JSON_PATH = path.join(__dirname, '../src/data/appleMusicSongs.json');

const args = process.argv.slice(2);
const forceLastfm = args.includes('--force-lastfm');
const forceItunes = args.includes('--force-itunes');
const forceDeezer = args.includes('--force-deezer');

// ── Deezer ───────────────────────────────────────────────────────────
const DEEZER_CACHE_PATH = path.join(__dirname, '.deezer-cache.json');
let deezerCache = {};

function loadDeezerCache() {
  try {
    if (fs.existsSync(DEEZER_CACHE_PATH)) {
      deezerCache = JSON.parse(fs.readFileSync(DEEZER_CACHE_PATH, 'utf8'));
    }
  } catch { deezerCache = {}; }
}

function saveDeezerCache() {
  fs.writeFileSync(DEEZER_CACHE_PATH, JSON.stringify(deezerCache));
}

let lastDeezerReq = 0;
const DEEZER_DELAY = 110;

async function deezerFetch(url) {
  const now = Date.now();
  if (now - lastDeezerReq < DEEZER_DELAY) {
    await new Promise(r => setTimeout(r, DEEZER_DELAY - (now - lastDeezerReq)));
  }
  lastDeezerReq = Date.now();
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

async function lookupDeezer(artist, title) {
  const cacheKey = `${artist.toLowerCase()}|||${title.toLowerCase()}`;
  if (deezerCache[cacheKey] !== undefined) return deezerCache[cacheKey];

  try {
    const query = encodeURIComponent(`artist:"${artist}" track:"${title}"`);
    let searchData = await deezerFetch(`https://api.deezer.com/search?q=${query}&limit=1`);

    if (!searchData?.data?.length) {
      const simple = encodeURIComponent(`${artist} ${title}`);
      searchData = await deezerFetch(`https://api.deezer.com/search?q=${simple}&limit=1`);
    }

    if (!searchData?.data?.length) {
      deezerCache[cacheKey] = null;
      return null;
    }

    const trackData = await deezerFetch(`https://api.deezer.com/track/${searchData.data[0].id}`);
    const result = trackData ? { bpm: trackData.bpm || 0, gain: trackData.gain ?? null } : null;
    deezerCache[cacheKey] = result;
    return result;
  } catch {
    deezerCache[cacheKey] = null;
    return null;
  }
}

// ── iTunes ───────────────────────────────────────────────────────────
const ITUNES_CACHE_PATH = path.join(__dirname, '.itunes-cache.json');
let itunesCache = {};

function loadItunesCache() {
  try {
    if (fs.existsSync(ITUNES_CACHE_PATH)) {
      itunesCache = JSON.parse(fs.readFileSync(ITUNES_CACHE_PATH, 'utf8'));
    }
  } catch { itunesCache = {}; }
}

function saveItunesCache() {
  fs.writeFileSync(ITUNES_CACHE_PATH, JSON.stringify(itunesCache));
}

async function batchLookupItunes(trackIds) {
  const uncached = trackIds.filter(id => itunesCache[id] === undefined);
  if (uncached.length === 0) return;

  console.log(`  Fetching ${uncached.length} tracks in batches of 200...`);

  for (let i = 0; i < uncached.length; i += 200) {
    const batch = uncached.slice(i, i + 200);
    try {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${batch.join(',')}&entity=song`);
      if (!res.ok) { batch.forEach(id => { itunesCache[id] = null; }); continue; }

      const data = await res.json();
      const map = {};
      (data.results || []).forEach(r => {
        if (r.trackId && r.primaryGenreName) map[String(r.trackId)] = r.primaryGenreName;
      });
      batch.forEach(id => { itunesCache[id] = map[id] || null; });
      console.log(`    Batch ${Math.floor(i/200)+1}/${Math.ceil(uncached.length/200)}: ${Object.keys(map).length} genres`);
      await new Promise(r => setTimeout(r, 500));
    } catch { batch.forEach(id => { itunesCache[id] = null; }); }
  }
  saveItunesCache();
}

// ── Main ─────────────────────────────────────────────────────────────
async function main() {
  const songs = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  console.log(`\n=== Enriching ${songs.length} songs ===\n`);

  // Ensure every song has a sources object
  songs.forEach(s => { if (!s.sources) s.sources = {}; });

  // ── Last.fm ──────────────────────────────────────────────────────
  const needLastfm = songs.filter(s => forceLastfm || s.sources.lastfm === undefined);
  if (needLastfm.length > 0 && LASTFM_API_KEY) {
    console.log(`Last.fm: ${needLastfm.length} songs to look up...`);
    initCache();
    const start = Date.now();

    for (let i = 0; i < needLastfm.length; i++) {
      const song = needLastfm[i];
      const mood = await lookupTrackMood(song.artist, song.title, LASTFM_API_KEY);
      song.sources.lastfm = mood ? { energy: mood.energy, valence: mood.valence, quality: mood.dataQuality } : null;

      if ((i + 1) % 200 === 0) {
        const elapsed = (Date.now() - start) / 1000;
        const remaining = Math.round((needLastfm.length - i - 1) / ((i + 1) / elapsed));
        console.log(`  [${i+1}/${needLastfm.length}] ~${remaining}s remaining`);
        flushCache();
      }
    }
    flushCache();

    const track = needLastfm.filter(s => s.sources.lastfm?.quality === 'track').length;
    const artist = needLastfm.filter(s => s.sources.lastfm?.quality === 'artist').length;
    const miss = needLastfm.filter(s => s.sources.lastfm === null).length;
    console.log(`  Done: ${track} track, ${artist} artist, ${miss} no data\n`);
  } else if (!LASTFM_API_KEY) {
    console.log('Last.fm: SKIPPED (no LASTFM_API_KEY in .env)\n');
  } else {
    console.log(`Last.fm: all ${songs.length} songs already enriched (use --force-lastfm to re-fetch)\n`);
  }

  // ── iTunes genre ─────────────────────────────────────────────────
  const needItunes = songs.filter(s => forceItunes || s.sources.itunesGenre === undefined);
  if (needItunes.length > 0) {
    console.log(`iTunes: ${needItunes.length} songs to look up...`);
    loadItunesCache();
    const trackIds = needItunes.map(s => s.trackId).filter(Boolean);
    await batchLookupItunes(trackIds);
    needItunes.forEach(s => { s.sources.itunesGenre = itunesCache[s.trackId] || null; });
    const hits = needItunes.filter(s => s.sources.itunesGenre).length;
    console.log(`  Done: ${hits}/${needItunes.length} with genre\n`);
  } else {
    console.log(`iTunes: all ${songs.length} songs already enriched (use --force-itunes to re-fetch)\n`);
  }

  // ── Deezer BPM + gain ───────────────────────────────────────────
  const needDeezer = songs.filter(s => forceDeezer || s.sources.deezer === undefined);
  if (needDeezer.length > 0) {
    console.log(`Deezer: ${needDeezer.length} songs to look up...`);
    loadDeezerCache();
    const start = Date.now();

    for (let i = 0; i < needDeezer.length; i++) {
      const song = needDeezer[i];
      song.sources.deezer = await lookupDeezer(song.artist, song.title);

      if ((i + 1) % 500 === 0 || i + 1 === needDeezer.length) {
        const elapsed = (Date.now() - start) / 1000;
        const remaining = Math.round((needDeezer.length - i - 1) / ((i + 1) / elapsed));
        console.log(`  [${i+1}/${needDeezer.length}] ~${remaining}s remaining`);
        saveDeezerCache();
      }
    }
    saveDeezerCache();

    const hits = needDeezer.filter(s => s.sources.deezer).length;
    const bpmHits = needDeezer.filter(s => s.sources.deezer?.bpm > 0).length;
    console.log(`  Done: ${hits} found, ${bpmHits} with BPM\n`);
  } else {
    console.log(`Deezer: all ${songs.length} songs already enriched (use --force-deezer to re-fetch)\n`);
  }

  // ── Save (source data only — blend.js handles energy/valence) ──
  fs.writeFileSync(JSON_PATH, JSON.stringify(songs, null, 2));
  const sizeKB = Math.round(fs.statSync(JSON_PATH).size / 1024);
  console.log(`Saved: ${JSON_PATH} (${sizeKB} KB)`);
  console.log('Run blend.js next to compute energy/valence/emotion from source data.');
}

main().catch(err => { console.error('Error:', err); process.exit(1); });
