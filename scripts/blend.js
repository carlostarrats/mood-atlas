#!/usr/bin/env node

/**
 * blend.js — Computes energy/valence/emotion from stored source data.
 *
 * Reads song.sources.* (populated by enrich.js) and writes:
 *   song.energy, song.valence, song.primaryEmotion, song.emotionScores, song.dataQuality
 *
 * No API calls. Runs in <1 second. Re-run freely with different config.
 * Source data (song.sources.*) is NEVER modified.
 *
 * Usage: node scripts/blend.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const JSON_PATH = path.join(__dirname, '../src/data/appleMusicSongs.json');

// ╔══════════════════════════════════════════════════════════════════╗
// ║  CONFIGURATION — edit these to change how songs are classified  ║
// ╚══════════════════════════════════════════════════════════════════╝

const CONFIG = {
  // Stretch factor: amplifies values away from 0.5 to reduce center-clustering.
  // Last.fm artist tags produce averaged values that cluster near center.
  // 1.0 = no stretch, 1.3 = moderate spread, 1.5 = aggressive spread.
  stretchEnergy: 1.3,
  stretchValence: 1.2,

  // BPM/gain act as OFFSETS to the genre baseline, not weighted averages.
  // This adds per-track variation without pulling everything to center.
  // Higher = BPM/gain have more influence on final energy.
  bpmOffsetWeight: 0.3,    // how much BPM deviation from neutral affects energy
  gainOffsetWeight: 0.15,  // how much gain deviation from neutral affects energy

  // BPM mapping: maps beats-per-minute to energy [0,1]
  bpm: {
    min: 50,       // BPMs below this clamp to this
    max: 220,      // BPMs above this clamp to this
    outMin: 0.2,   // energy output for min BPM
    outMax: 0.95,  // energy output for max BPM
  },

  // Gain mapping: maps Deezer gain (negative dB) to energy [0,1]
  // Less negative = louder. Jazz avg = -14.8, Punk avg = -9.9
  gain: {
    min: -15,      // quietest (maps to low energy)
    max: -2,       // loudest (maps to high energy)
    outMin: 0.2,
    outMax: 0.9,
  },

  // Final energy/valence clamping (keeps songs off exact edges)
  clamp: { min: 0.05, max: 0.95 },
};

// ── Genre → Thayer mapping for iTunes genres ─────────────────────────
// iTunes uses broad genre names. Map each to energy/valence.
// Edit these values to change how genres are classified.
const GENRE_THAYER = {
  'punk':             { energy: 0.88, valence: 0.35 },
  'punk rock':        { energy: 0.85, valence: 0.35 },
  'pop punk':         { energy: 0.85, valence: 0.55 },
  'hardcore':         { energy: 0.95, valence: 0.2 },
  'rock':             { energy: 0.72, valence: 0.5 },
  'alternative':      { energy: 0.65, valence: 0.42 },
  'alternative rock': { energy: 0.65, valence: 0.42 },
  'indie rock':       { energy: 0.6, valence: 0.45 },
  'hard rock':        { energy: 0.85, valence: 0.4 },
  'classic rock':     { energy: 0.7, valence: 0.55 },
  'soft rock':        { energy: 0.5, valence: 0.65 },
  'grunge':           { energy: 0.75, valence: 0.25 },
  'metal':            { energy: 0.9, valence: 0.2 },
  'heavy metal':      { energy: 0.9, valence: 0.25 },
  'death metal':      { energy: 0.95, valence: 0.1 },
  'black metal':      { energy: 0.9, valence: 0.1 },
  'thrash metal':     { energy: 0.95, valence: 0.15 },
  'pop':              { energy: 0.65, valence: 0.75 },
  'indie pop':        { energy: 0.55, valence: 0.65 },
  'synth-pop':        { energy: 0.7, valence: 0.65 },
  'synthpop':         { energy: 0.7, valence: 0.65 },
  'britpop':          { energy: 0.7, valence: 0.65 },
  'k-pop':            { energy: 0.8, valence: 0.8 },
  'j-pop':            { energy: 0.7, valence: 0.75 },
  'electronic':       { energy: 0.75, valence: 0.6 },
  'electronica':      { energy: 0.65, valence: 0.55 },
  'house':            { energy: 0.8, valence: 0.7 },
  'techno':           { energy: 0.85, valence: 0.45 },
  'trance':           { energy: 0.85, valence: 0.65 },
  'drum & bass':      { energy: 0.9, valence: 0.5 },
  'dubstep':          { energy: 0.85, valence: 0.3 },
  'ambient':          { energy: 0.2, valence: 0.6 },
  'dance':            { energy: 0.85, valence: 0.75 },
  'edm':              { energy: 0.85, valence: 0.7 },
  'trip-hop':         { energy: 0.4, valence: 0.4 },
  'trip hop':         { energy: 0.4, valence: 0.4 },
  'downtempo':        { energy: 0.3, valence: 0.55 },
  'hip-hop/rap':      { energy: 0.75, valence: 0.48 },
  'hip hop/rap':      { energy: 0.75, valence: 0.48 },
  'hip-hop':          { energy: 0.75, valence: 0.48 },
  'hip hop':          { energy: 0.75, valence: 0.48 },
  'rap':              { energy: 0.8, valence: 0.45 },
  'r&b/soul':         { energy: 0.5, valence: 0.6 },
  'r&b':              { energy: 0.5, valence: 0.6 },
  'soul':             { energy: 0.55, valence: 0.6 },
  'funk':             { energy: 0.8, valence: 0.75 },
  'jazz':             { energy: 0.4, valence: 0.6 },
  'smooth jazz':      { energy: 0.3, valence: 0.65 },
  'blues':            { energy: 0.45, valence: 0.35 },
  'classical':        { energy: 0.35, valence: 0.6 },
  'opera':            { energy: 0.5, valence: 0.5 },
  'country':          { energy: 0.55, valence: 0.6 },
  'folk':             { energy: 0.35, valence: 0.6 },
  'singer/songwriter': { energy: 0.35, valence: 0.5 },
  'singer-songwriter': { energy: 0.35, valence: 0.5 },
  'reggae':           { energy: 0.55, valence: 0.7 },
  'ska':              { energy: 0.8, valence: 0.75 },
  'latin':            { energy: 0.75, valence: 0.75 },
  'world':            { energy: 0.5, valence: 0.6 },
  'new wave':         { energy: 0.7, valence: 0.55 },
  'post-punk':        { energy: 0.7, valence: 0.3 },
  'goth':             { energy: 0.6, valence: 0.2 },
  'gothic rock':      { energy: 0.6, valence: 0.2 },
  'industrial':       { energy: 0.9, valence: 0.15 },
  'shoegaze':         { energy: 0.5, valence: 0.45 },
  'dream pop':        { energy: 0.35, valence: 0.6 },
  'noise':            { energy: 0.9, valence: 0.15 },
  'experimental':     { energy: 0.6, valence: 0.4 },
  'soundtrack':       { energy: 0.5, valence: 0.5 },
  'film score':       { energy: 0.5, valence: 0.5 },
  'anime':            { energy: 0.7, valence: 0.7 },
  'disco':            { energy: 0.85, valence: 0.8 },
  'gospel':           { energy: 0.65, valence: 0.75 },
  'christian':        { energy: 0.55, valence: 0.7 },
  'new age':          { energy: 0.2, valence: 0.7 },
  'spoken word':      { energy: 0.2, valence: 0.5 },
  'comedy':           { energy: 0.5, valence: 0.7 },
  "children's music": { energy: 0.6, valence: 0.8 },
};

// ── Helper functions ─────────────────────────────────────────────────

function genreToThayer(genre) {
  if (!genre) return null;
  const n = genre.toLowerCase().trim();
  if (GENRE_THAYER[n]) return GENRE_THAYER[n];
  for (const [key, coords] of Object.entries(GENRE_THAYER)) {
    if (n.includes(key) || key.includes(n)) return coords;
  }
  return null;
}

function bpmToEnergy(bpm) {
  if (!bpm || bpm <= 0) return null;
  const { min, max, outMin, outMax } = CONFIG.bpm;
  const clamped = Math.max(min, Math.min(max, bpm));
  return outMin + (clamped - min) / (max - min) * (outMax - outMin);
}

function gainToEnergy(gain) {
  if (gain === undefined || gain === null) return null;
  const { min, max, outMin, outMax } = CONFIG.gain;
  const clamped = Math.max(min, Math.min(max, gain));
  return outMin + (clamped - min) / (max - min) * (outMax - outMin);
}

// ── 9-emotion classification ─────────────────────────────────────────
function classifyEmotion(energy, valence) {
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
  const scores = {};
  scores.Happy = (energy > 0.5 ? 0.5 : 0.2) + (valence * 0.5);
  scores.Energetic = energy * 0.8 + (valence > 0.4 ? 0.2 : 0);
  scores.Excited = (energy * 0.5) + (valence * 0.5);
  scores.Romantic = (1 - Math.abs(energy - 0.5)) * 0.5 + valence * 0.3;
  scores.Calm = (1 - energy) * 0.6 + (valence > 0.4 ? 0.4 : 0.2);
  scores.Peaceful = (1 - energy) * 0.5 + valence * 0.4;
  scores.Sad = (1 - valence) * 0.7 + (energy < 0.5 ? 0.3 : 0);
  scores.Melancholic = (1 - valence) * 0.5 + (energy * 0.3);
  scores.Angry = energy * 0.7 + (1 - valence) * 0.3;
  for (const k of Object.keys(scores)) scores[k] = Math.max(0.1, Math.min(1.0, scores[k]));
  return scores;
}

// ── Blend logic ──────────────────────────────────────────────────────
function blendSong(song) {
  const src = song.sources || {};
  let energy, valence, quality;

  // Priority 1: Last.fm track-level tags (song-specific mood data)
  if (src.lastfm?.quality === 'track') {
    energy = src.lastfm.energy;
    valence = src.lastfm.valence;
    quality = 'lastfm-track';

  // Priority 2: Last.fm artist-level tags (specific genre: "punk", "grunge")
  } else if (src.lastfm?.quality === 'artist') {
    energy = src.lastfm.energy;
    valence = src.lastfm.valence;
    quality = 'lastfm-artist';

  // Priority 3: iTunes genre (broad: "Alternative", "Rock")
  } else if (src.itunesGenre) {
    const coords = genreToThayer(src.itunesGenre);
    if (coords) {
      energy = coords.energy;
      valence = coords.valence;
      quality = 'itunes-genre';
    }
  }

  // Fallback: no source data at all
  if (energy === undefined) {
    energy = 0.5;
    valence = 0.5;
    quality = 'fallback';
  }

  // Stretch away from center (reduces the Romantic cluster)
  energy = 0.5 + (energy - 0.5) * CONFIG.stretchEnergy;
  valence = 0.5 + (valence - 0.5) * CONFIG.stretchValence;

  // Deezer BPM/gain as OFFSETS — adds per-track variation without pulling to center
  if (quality !== 'fallback' && src.deezer) {
    const bpmE = bpmToEnergy(src.deezer.bpm);
    const gainE = gainToEnergy(src.deezer.gain);

    if (bpmE !== null) {
      energy += (bpmE - 0.5) * CONFIG.bpmOffsetWeight;
      quality += '+bpm';
    }
    if (gainE !== null) {
      energy += (gainE - 0.5) * CONFIG.gainOffsetWeight;
      quality += '+gain';
    }
  }

  // Clamp
  energy = Math.max(CONFIG.clamp.min, Math.min(CONFIG.clamp.max, energy));
  valence = Math.max(CONFIG.clamp.min, Math.min(CONFIG.clamp.max, valence));

  return {
    energy: Math.round(energy * 1000) / 1000,
    valence: Math.round(valence * 1000) / 1000,
    quality,
    primaryEmotion: classifyEmotion(energy, valence),
    emotionScores: generateEmotionScores(energy, valence),
  };
}

// ── Main ─────────────────────────────────────────────────────────────
const songs = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
console.log(`\n=== Blending ${songs.length} songs ===\n`);

const qualityCounts = {};
const emotionCounts = {};

for (const song of songs) {
  const result = blendSong(song);
  song.energy = result.energy;
  song.valence = result.valence;
  song.dataQuality = result.quality;
  song.primaryEmotion = result.primaryEmotion;
  song.emotionScores = result.emotionScores;
  song.dataSource = 'apple';

  qualityCounts[result.quality] = (qualityCounts[result.quality] || 0) + 1;
  emotionCounts[result.primaryEmotion] = (emotionCounts[result.primaryEmotion] || 0) + 1;
}

// Report
console.log('Data quality:');
Object.entries(qualityCounts).sort((a, b) => b[1] - a[1]).forEach(([q, c]) => {
  console.log(`  ${q}: ${c} (${(c / songs.length * 100).toFixed(1)}%)`);
});

console.log('\nEmotion distribution:');
Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).forEach(([e, c]) => {
  console.log(`  ${e}: ${c} (${(c / songs.length * 100).toFixed(1)}%)`);
});

// Save
fs.writeFileSync(JSON_PATH, JSON.stringify(songs, null, 2));
const sizeKB = Math.round(fs.statSync(JSON_PATH).size / 1024);
console.log(`\nSaved: ${JSON_PATH} (${sizeKB} KB)`);
