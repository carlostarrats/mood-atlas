#!/usr/bin/env node

/**
 * Combined multi-source enrichment for Apple Music data.
 * Layers four data sources for the most accurate per-track mood analysis:
 *
 * Layer 1: Last.fm track-level tags (best quality — specific to the song)
 * Layer 2: iTunes per-track genre (per-track valence baseline)
 * Layer 3: Deezer BPM + gain (per-track energy differentiation)
 * Layer 4: Track duration (minor energy signal)
 *
 * For songs with Last.fm track tags, those are used directly.
 * For all others, genre provides the baseline and Deezer adjusts energy per-track.
 *
 * Usage: node scripts/enrichCombined.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
// Last.fm data already populated by enrichAppleData.js — no API calls needed

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

config({ path: path.join(__dirname, '../.env') });

// ── Genre → Thayer mapping for iTunes genres ────────────────────────
// iTunes uses standardized genre names. Map each to energy/valence.
const GENRE_THAYER = {
  'punk': { energy: 0.88, valence: 0.35 },
  'punk rock': { energy: 0.85, valence: 0.35 },
  'pop punk': { energy: 0.85, valence: 0.55 },
  'hardcore': { energy: 0.95, valence: 0.2 },
  'rock': { energy: 0.72, valence: 0.5 },
  'alternative': { energy: 0.65, valence: 0.42 },
  'alternative rock': { energy: 0.65, valence: 0.42 },
  'indie rock': { energy: 0.6, valence: 0.45 },
  'hard rock': { energy: 0.85, valence: 0.4 },
  'classic rock': { energy: 0.7, valence: 0.55 },
  'soft rock': { energy: 0.5, valence: 0.65 },
  'grunge': { energy: 0.75, valence: 0.25 },
  'metal': { energy: 0.9, valence: 0.2 },
  'heavy metal': { energy: 0.9, valence: 0.25 },
  'death metal': { energy: 0.95, valence: 0.1 },
  'black metal': { energy: 0.9, valence: 0.1 },
  'thrash metal': { energy: 0.95, valence: 0.15 },
  'pop': { energy: 0.65, valence: 0.75 },
  'indie pop': { energy: 0.55, valence: 0.65 },
  'synth-pop': { energy: 0.7, valence: 0.65 },
  'synthpop': { energy: 0.7, valence: 0.65 },
  'britpop': { energy: 0.7, valence: 0.65 },
  'k-pop': { energy: 0.8, valence: 0.8 },
  'j-pop': { energy: 0.7, valence: 0.75 },
  'electronic': { energy: 0.75, valence: 0.6 },
  'electronica': { energy: 0.65, valence: 0.55 },
  'house': { energy: 0.8, valence: 0.7 },
  'techno': { energy: 0.85, valence: 0.45 },
  'trance': { energy: 0.85, valence: 0.65 },
  'drum & bass': { energy: 0.9, valence: 0.5 },
  'dubstep': { energy: 0.85, valence: 0.3 },
  'ambient': { energy: 0.2, valence: 0.6 },
  'dance': { energy: 0.85, valence: 0.75 },
  'edm': { energy: 0.85, valence: 0.7 },
  'trip-hop': { energy: 0.4, valence: 0.4 },
  'trip hop': { energy: 0.4, valence: 0.4 },
  'downtempo': { energy: 0.3, valence: 0.55 },
  'hip-hop/rap': { energy: 0.75, valence: 0.48 },
  'hip hop/rap': { energy: 0.75, valence: 0.48 },
  'hip-hop': { energy: 0.75, valence: 0.48 },
  'hip hop': { energy: 0.75, valence: 0.48 },
  'rap': { energy: 0.8, valence: 0.45 },
  'r&b/soul': { energy: 0.5, valence: 0.6 },
  'r&b': { energy: 0.5, valence: 0.6 },
  'soul': { energy: 0.55, valence: 0.6 },
  'funk': { energy: 0.8, valence: 0.75 },
  'jazz': { energy: 0.4, valence: 0.6 },
  'smooth jazz': { energy: 0.3, valence: 0.65 },
  'blues': { energy: 0.45, valence: 0.35 },
  'classical': { energy: 0.35, valence: 0.6 },
  'opera': { energy: 0.5, valence: 0.5 },
  'country': { energy: 0.55, valence: 0.6 },
  'folk': { energy: 0.35, valence: 0.6 },
  'singer/songwriter': { energy: 0.35, valence: 0.5 },
  'singer-songwriter': { energy: 0.35, valence: 0.5 },
  'reggae': { energy: 0.55, valence: 0.7 },
  'ska': { energy: 0.8, valence: 0.75 },
  'latin': { energy: 0.75, valence: 0.75 },
  'world': { energy: 0.5, valence: 0.6 },
  'new wave': { energy: 0.7, valence: 0.55 },
  'post-punk': { energy: 0.7, valence: 0.3 },
  'goth': { energy: 0.6, valence: 0.2 },
  'gothic rock': { energy: 0.6, valence: 0.2 },
  'industrial': { energy: 0.9, valence: 0.15 },
  'shoegaze': { energy: 0.5, valence: 0.45 },
  'dream pop': { energy: 0.35, valence: 0.6 },
  'noise': { energy: 0.9, valence: 0.15 },
  'experimental': { energy: 0.6, valence: 0.4 },
  'soundtrack': { energy: 0.5, valence: 0.5 },
  'film score': { energy: 0.5, valence: 0.5 },
  'anime': { energy: 0.7, valence: 0.7 },
  'disco': { energy: 0.85, valence: 0.8 },
  'gospel': { energy: 0.65, valence: 0.75 },
  'christian': { energy: 0.55, valence: 0.7 },
  'new age': { energy: 0.2, valence: 0.7 },
  'spoken word': { energy: 0.2, valence: 0.5 },
  'comedy': { energy: 0.5, valence: 0.7 },
  'children\'s music': { energy: 0.6, valence: 0.8 },
};

// Lookup genre with normalization and fuzzy matching
function genreToThayer(genre) {
  if (!genre) return null;
  const normalized = genre.toLowerCase().trim();

  // Direct match
  if (GENRE_THAYER[normalized]) return GENRE_THAYER[normalized];

  // Partial match — find the first genre key contained in the input
  for (const [key, coords] of Object.entries(GENRE_THAYER)) {
    if (normalized.includes(key) || key.includes(normalized)) {
      return coords;
    }
  }
  return null;
}

// ── BPM → energy adjustment ─────────────────────────────────────────
// Maps BPM to an energy value. Used to ADJUST genre baseline, not replace it.
// Range: ~60 BPM → 0.25, ~120 BPM → 0.5, ~180 BPM → 0.8, 200+ → 0.9
function bpmToEnergy(bpm) {
  if (!bpm || bpm <= 0) return null;
  // Clamp BPM to reasonable range
  const clamped = Math.max(50, Math.min(220, bpm));
  // Linear map: 50 → 0.2, 220 → 0.95
  return 0.2 + (clamped - 50) / (220 - 50) * 0.75;
}

// ── Gain → energy adjustment ────────────────────────────────────────
// Deezer gain is negative dB. More negative = quieter.
// Typical range: -15 (quiet) to -2 (very loud)
function gainToEnergy(gain) {
  if (gain === undefined || gain === null) return null;
  // Clamp to typical range
  const clamped = Math.max(-15, Math.min(-2, gain));
  // Map: -15 → 0.2, -2 → 0.9
  return 0.2 + (clamped + 15) / 13 * 0.7;
}

// ── Duration → energy adjustment ────────────────────────────────────
// Short songs tend to be more energetic. Minor signal.
// < 120s → slight energy boost, > 300s → slight energy reduction
function durationToEnergyAdj(durationSec) {
  if (!durationSec) return 0;
  if (durationSec < 120) return 0.05;   // Short = slight energy boost
  if (durationSec < 180) return 0.02;
  if (durationSec > 360) return -0.05;  // Long = slight energy reduction
  if (durationSec > 300) return -0.02;
  return 0;
}

// ── 9-emotion classification ────────────────────────────────────────
function analyzeSongEmotion(energy, valence) {
  if (energy > 0.7 && valence > 0.7) return 'Happy';
  if (energy > 0.7 && valence > 0.4) return 'Energetic';
  if (energy > 0.7 && valence <= 0.4) return 'Angry';
  if (energy > 0.4 && valence > 0.7) return 'Excited';
  if (energy > 0.4 && valence > 0.4) return 'Romantic';
  if (energy <= 0.4 && valence > 0.5) return 'Peaceful';
  if (energy <= 0.4 && valence > 0.3) return 'Calm';
  if (energy > 0.3 && valence <= 0.4) return 'Melancholic';
  return 'Sad';
}

function generateEmotionScores(energy, valence) {
  const emotions = ['Happy', 'Energetic', 'Excited', 'Romantic', 'Calm', 'Peaceful', 'Sad', 'Melancholic', 'Angry'];
  const scores = {};
  emotions.forEach(emotion => {
    let score = 0.1;
    switch (emotion) {
      case 'Happy': score = (energy > 0.5 ? 0.5 : 0.2) + (valence * 0.5); break;
      case 'Energetic': score = energy * 0.8 + (valence > 0.4 ? 0.2 : 0); break;
      case 'Excited': score = (energy * 0.5) + (valence * 0.5); break;
      case 'Romantic': score = (1 - Math.abs(energy - 0.5)) * 0.5 + valence * 0.3; break;
      case 'Calm': score = (1 - energy) * 0.6 + (valence > 0.4 ? 0.4 : 0.2); break;
      case 'Peaceful': score = (1 - energy) * 0.5 + valence * 0.4; break;
      case 'Sad': score = (1 - valence) * 0.7 + (energy < 0.5 ? 0.3 : 0); break;
      case 'Melancholic': score = (1 - valence) * 0.5 + (energy * 0.3); break;
      case 'Angry': score = energy * 0.7 + (1 - valence) * 0.3; break;
    }
    scores[emotion] = Math.max(0.1, Math.min(1.0, score));
  });
  return scores;
}

// ── Deezer API ──────────────────────────────────────────────────────
const DEEZER_CACHE_PATH = path.join(__dirname, '.deezer-cache.json');
let deezerCache = {};

function loadDeezerCache() {
  try {
    if (fs.existsSync(DEEZER_CACHE_PATH)) {
      deezerCache = JSON.parse(fs.readFileSync(DEEZER_CACHE_PATH, 'utf8'));
      console.log(`  Deezer cache loaded: ${Object.keys(deezerCache).length} entries`);
    }
  } catch { deezerCache = {}; }
}

function saveDeezerCache() {
  fs.writeFileSync(DEEZER_CACHE_PATH, JSON.stringify(deezerCache));
}

let lastDeezerRequest = 0;
const DEEZER_DELAY_MS = 110; // ~9 requests/second (under 50/5s limit)

async function deezerFetch(url) {
  const now = Date.now();
  const elapsed = now - lastDeezerRequest;
  if (elapsed < DEEZER_DELAY_MS) {
    await new Promise(r => setTimeout(r, DEEZER_DELAY_MS - elapsed));
  }
  lastDeezerRequest = Date.now();
  const res = await fetch(url);
  if (!res.ok) return null;
  return res.json();
}

async function lookupDeezer(artist, title) {
  const cacheKey = `${artist.toLowerCase()}|||${title.toLowerCase()}`;
  if (deezerCache[cacheKey] !== undefined) return deezerCache[cacheKey];

  try {
    // Search Deezer
    const query = encodeURIComponent(`artist:"${artist}" track:"${title}"`);
    const searchData = await deezerFetch(`https://api.deezer.com/search?q=${query}&limit=1`);

    if (!searchData || !searchData.data || searchData.data.length === 0) {
      // Try simpler search without quotes
      const simpleQuery = encodeURIComponent(`${artist} ${title}`);
      const simpleData = await deezerFetch(`https://api.deezer.com/search?q=${simpleQuery}&limit=1`);

      if (!simpleData || !simpleData.data || simpleData.data.length === 0) {
        deezerCache[cacheKey] = null;
        return null;
      }

      const trackId = simpleData.data[0].id;
      const trackData = await deezerFetch(`https://api.deezer.com/track/${trackId}`);
      const result = trackData ? { bpm: trackData.bpm || 0, gain: trackData.gain ?? null } : null;
      deezerCache[cacheKey] = result;
      return result;
    }

    const trackId = searchData.data[0].id;
    const trackData = await deezerFetch(`https://api.deezer.com/track/${trackId}`);
    const result = trackData ? { bpm: trackData.bpm || 0, gain: trackData.gain ?? null } : null;
    deezerCache[cacheKey] = result;
    return result;
  } catch {
    deezerCache[cacheKey] = null;
    return null;
  }
}

// ── iTunes batch lookup ─────────────────────────────────────────────
const ITUNES_CACHE_PATH = path.join(__dirname, '.itunes-cache.json');
let itunesCache = {};

function loadItunesCache() {
  try {
    if (fs.existsSync(ITUNES_CACHE_PATH)) {
      itunesCache = JSON.parse(fs.readFileSync(ITUNES_CACHE_PATH, 'utf8'));
      console.log(`  iTunes cache loaded: ${Object.keys(itunesCache).length} entries`);
    }
  } catch { itunesCache = {}; }
}

function saveItunesCache() {
  fs.writeFileSync(ITUNES_CACHE_PATH, JSON.stringify(itunesCache));
}

async function batchLookupItunes(trackIds) {
  // Filter out already cached IDs
  const uncached = trackIds.filter(id => itunesCache[id] === undefined);

  if (uncached.length === 0) {
    console.log('  iTunes: all cached');
    return;
  }

  console.log(`  iTunes: fetching ${uncached.length} tracks in batches of 200...`);

  // Batch in groups of 200
  for (let i = 0; i < uncached.length; i += 200) {
    const batch = uncached.slice(i, i + 200);
    const ids = batch.join(',');

    try {
      const res = await fetch(`https://itunes.apple.com/lookup?id=${ids}&entity=song`);
      if (!res.ok) {
        batch.forEach(id => { itunesCache[id] = null; });
        continue;
      }

      const data = await res.json();
      const resultMap = {};
      (data.results || []).forEach(r => {
        if (r.trackId && r.primaryGenreName) {
          resultMap[String(r.trackId)] = r.primaryGenreName;
        }
      });

      batch.forEach(id => {
        itunesCache[id] = resultMap[id] || null;
      });

      console.log(`    Batch ${Math.floor(i / 200) + 1}/${Math.ceil(uncached.length / 200)}: got ${Object.keys(resultMap).length} genres`);

      // Small delay between batches
      await new Promise(r => setTimeout(r, 500));
    } catch {
      batch.forEach(id => { itunesCache[id] = null; });
    }
  }

  saveItunesCache();
}

// ── Main ────────────────────────────────────────────────────────────
async function main() {
  const jsonPath = path.join(__dirname, '../src/data/appleMusicSongs.json');
  const songs = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

  console.log(`\n=== Combined Enrichment: ${songs.length} songs ===\n`);

  // Phase 1: Use existing Last.fm data already in the JSON
  // (enrichAppleData.js already ran and populated energy/valence/dataQuality)
  console.log('Phase 1: Reading existing Last.fm data from JSON...');

  const startTime = Date.now();
  let lfmTrack = 0, lfmArtist = 0, lfmFallback = 0;

  for (const song of songs) {
    if (song.dataQuality === 'track') {
      song._lastfm = { energy: song.energy, valence: song.valence, quality: 'track' };
      lfmTrack++;
    } else if (song.dataQuality === 'artist') {
      song._lastfm = { energy: song.energy, valence: song.valence, quality: 'artist' };
      lfmArtist++;
    } else {
      song._lastfm = null;
      lfmFallback++;
    }
  }
  console.log(`  Last.fm: ${lfmTrack} track, ${lfmArtist} artist, ${lfmFallback} no data`);

  // Phase 2: iTunes per-track genre
  console.log('\nPhase 2: iTunes per-track genre...');
  loadItunesCache();
  const trackIds = songs.map(s => s.trackId).filter(Boolean);
  await batchLookupItunes(trackIds);
  saveItunesCache();

  let itunesHits = 0;
  songs.forEach(s => {
    s._itunesGenre = itunesCache[s.trackId] || null;
    if (s._itunesGenre) itunesHits++;
  });
  console.log(`  iTunes: ${itunesHits}/${songs.length} tracks with genre`);

  // Phase 3: Deezer BPM + gain
  console.log('\nPhase 3: Deezer BPM + gain...');
  loadDeezerCache();

  let deezerHits = 0, deezerBpmHits = 0;
  for (let i = 0; i < songs.length; i++) {
    const song = songs[i];
    const dz = await lookupDeezer(song.artist, song.title);
    song._deezer = dz;
    if (dz) {
      deezerHits++;
      if (dz.bpm > 0) deezerBpmHits++;
    }

    if ((i + 1) % 500 === 0 || i + 1 === songs.length) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = (i + 1) / elapsed;
      const remaining = Math.round((songs.length - i - 1) / rate);
      console.log(`  [${i + 1}/${songs.length}] ~${remaining}s remaining | deezer: ${deezerHits}, bpm: ${deezerBpmHits}`);
      saveDeezerCache();
    }
  }
  saveDeezerCache();
  console.log(`  Deezer: ${deezerHits} found, ${deezerBpmHits} with BPM`);

  // Phase 4: Combine all layers
  console.log('\nPhase 4: Combining all layers...');

  let usedLastfmTrack = 0, usedGenreDeezer = 0, usedGenreOnly = 0, usedFallback = 0;

  for (const song of songs) {
    let energy, valence, quality;

    // Priority 1: Last.fm track-level tags (best quality)
    if (song._lastfm && song._lastfm.quality === 'track') {
      energy = song._lastfm.energy;
      valence = song._lastfm.valence;
      quality = 'lastfm-track';
      usedLastfmTrack++;
    } else {
      // Get genre baseline — prefer Last.fm artist tags (specific: "punk", "grunge")
      // over iTunes genre (overly broad: "Alternative" for punk/grunge/indie)
      let genreCoords = null;

      if (song._lastfm) {
        // Last.fm artist tags → specific genres mapped through TAG_THAYER_MAP
        genreCoords = { energy: song._lastfm.energy, valence: song._lastfm.valence };
      }
      if (!genreCoords && song._itunesGenre) {
        // iTunes genre as fallback (broad categories)
        genreCoords = genreToThayer(song._itunesGenre);
      }

      if (genreCoords) {
        energy = genreCoords.energy;
        valence = genreCoords.valence;

        // Adjust energy with Deezer BPM + gain
        if (song._deezer) {
          const bpmE = bpmToEnergy(song._deezer.bpm);
          const gainE = gainToEnergy(song._deezer.gain);

          if (bpmE !== null && gainE !== null) {
            // Blend: 50% genre, 30% BPM, 20% gain
            energy = energy * 0.5 + bpmE * 0.3 + gainE * 0.2;
          } else if (bpmE !== null) {
            // Blend: 60% genre, 40% BPM
            energy = energy * 0.6 + bpmE * 0.4;
          } else if (gainE !== null) {
            // Blend: 70% genre, 30% gain
            energy = energy * 0.7 + gainE * 0.3;
          }

          quality = 'genre+deezer';
          usedGenreDeezer++;
        } else {
          quality = 'genre-only';
          usedGenreOnly++;
        }

        // Duration adjustment (minor)
        const durationAdj = durationToEnergyAdj(song._deezer?.bpm ? null : (song.duration || 0));
        energy += durationAdj;
      } else {
        // True fallback — no genre data at all
        energy = 0.5;
        valence = 0.5;
        quality = 'fallback';
        usedFallback++;
      }
    }

    // Clamp to [0.05, 0.95] to keep songs off the exact edges
    energy = Math.max(0.05, Math.min(0.95, energy));
    valence = Math.max(0.05, Math.min(0.95, valence));

    song.energy = Math.round(energy * 1000) / 1000;
    song.valence = Math.round(valence * 1000) / 1000;
    song.dataQuality = quality;
    song.primaryEmotion = analyzeSongEmotion(song.energy, song.valence);
    song.emotionScores = generateEmotionScores(song.energy, song.valence);
    song.dataSource = 'apple';

    // Clean up temp fields
    delete song._lastfm;
    delete song._itunesGenre;
    delete song._deezer;
  }

  // Report
  console.log(`\n=== Results ===`);
  console.log(`  lastfm-track:  ${usedLastfmTrack} (${(usedLastfmTrack/songs.length*100).toFixed(1)}%)`);
  console.log(`  genre+deezer:  ${usedGenreDeezer} (${(usedGenreDeezer/songs.length*100).toFixed(1)}%)`);
  console.log(`  genre-only:    ${usedGenreOnly} (${(usedGenreOnly/songs.length*100).toFixed(1)}%)`);
  console.log(`  fallback:      ${usedFallback} (${(usedFallback/songs.length*100).toFixed(1)}%)`);

  console.log('\nEmotion distribution:');
  const emotionCounts = {};
  songs.forEach(song => {
    emotionCounts[song.primaryEmotion] = (emotionCounts[song.primaryEmotion] || 0) + 1;
  });
  Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).forEach(([emotion, count]) => {
    console.log(`  ${emotion}: ${count} (${(count/songs.length*100).toFixed(1)}%)`);
  });

  // Save
  fs.writeFileSync(jsonPath, JSON.stringify(songs, null, 2));
  const sizeKB = Math.round(fs.statSync(jsonPath).size / 1024);
  console.log(`\nSaved to: ${jsonPath} (${sizeKB} KB)`);
  console.log(`Total time: ${Math.round((Date.now() - startTime) / 1000)}s`);
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
