#!/usr/bin/env node

/**
 * Enrich existing appleMusicSongs.json with Last.fm mood data.
 * Reads the current JSON, looks up each track via Last.fm,
 * replaces fabricated emotion data with real tag-based coordinates,
 * and writes it back.
 *
 * Usage: node scripts/enrichAppleData.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { lookupTrackMood, initCache, flushCache, getCacheStats } from './lastfmUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

config({ path: path.join(__dirname, '../.env') });

const LASTFM_API_KEY = process.env.LASTFM_API_KEY;
if (!LASTFM_API_KEY) {
  console.error('ERROR: LASTFM_API_KEY not set. Create mood-atlas-src/.env with your key.');
  process.exit(1);
}

// 9-emotion analysis matching emotionAnalysis.ts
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

async function main() {
  const jsonPath = path.join(__dirname, '../src/data/appleMusicSongs.json');
  const songs = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

  console.log(`Enriching ${songs.length} songs with Last.fm mood data...\n`);

  initCache();

  const startTime = Date.now();
  const initialCacheStats = getCacheStats();
  let trackHits = 0;
  let artistHits = 0;
  let fallbacks = 0;

  for (let i = 0; i < songs.length; i++) {
    const song = songs[i];
    const mood = await lookupTrackMood(song.artist, song.title, LASTFM_API_KEY);

    if (mood) {
      song.energy = mood.energy;
      song.valence = mood.valence;
      song.dataQuality = mood.dataQuality;
      if (mood.dataQuality === 'track') trackHits++;
      else artistHits++;
    } else {
      song.energy = 0.5;
      song.valence = 0.5;
      song.dataQuality = 'fallback';
      fallbacks++;
    }

    song.primaryEmotion = analyzeSongEmotion(song.energy, song.valence);
    song.emotionScores = generateEmotionScores(song.energy, song.valence);
    song.dataSource = 'apple';

    // Log progress every 200 songs
    if ((i + 1) % 200 === 0 || i + 1 === songs.length) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = (i + 1) / elapsed;
      const remaining = Math.round((songs.length - i - 1) / rate);
      console.log(`  [${i + 1}/${songs.length}] ~${remaining}s remaining | track: ${trackHits}, artist: ${artistHits}, fallback: ${fallbacks}`);
    }

    // Flush cache every 500 songs
    if ((i + 1) % 500 === 0) {
      flushCache();
    }
  }

  flushCache();

  console.log(`\nDone. ${songs.length} songs enriched.`);
  console.log(`Data quality: ${trackHits} track tags, ${artistHits} artist tags, ${fallbacks} fallback`);

  console.log('\nEmotion distribution:');
  const emotionCounts = {};
  songs.forEach(song => {
    emotionCounts[song.primaryEmotion] = (emotionCounts[song.primaryEmotion] || 0) + 1;
  });
  Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).forEach(([emotion, count]) => {
    console.log(`  ${emotion}: ${count} songs`);
  });

  fs.writeFileSync(jsonPath, JSON.stringify(songs, null, 2));
  const sizeKB = Math.round(fs.statSync(jsonPath).size / 1024);
  console.log(`\nSaved to: ${jsonPath} (${sizeKB} KB)`);
}

main().catch(console.error);
