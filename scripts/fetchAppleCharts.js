#!/usr/bin/env node

/**
 * Fetch Apple Music Charts Script
 * Replaces fetchDeezerCharts.js — uses Apple Music RSS feeds (no auth needed)
 * and enriches with Last.fm mood tags + genre fallback.
 *
 * Usage:
 *   1. Set LASTFM_API_KEY in mood-atlas-src/.env
 *   2. node scripts/fetchAppleCharts.js
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { lookupTrackMood, initCache, flushCache } from './lastfmUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from mood-atlas-src root
config({ path: path.join(__dirname, '../.env') });

const LASTFM_API_KEY = process.env.LASTFM_API_KEY;
if (!LASTFM_API_KEY) {
  console.error('ERROR: LASTFM_API_KEY not set. Create mood-atlas-src/.env with your key.');
  console.error('Get a free key at: https://www.last.fm/api/account/create');
  process.exit(1);
}

// Apple Music RSS base URL (redirects from applemarketingtools.com)
const APPLE_RSS_BASE = 'https://rss.marketingtools.apple.com/api/v2';

// Chart regions mapped to Apple Music country codes
const chartRegions = [
  // Americas
  { id: 'usa', name: 'United States', country: 'USA', code: 'us' },
  { id: 'brazil', name: 'Brazil', country: 'Brazil', code: 'br' },
  { id: 'mexico', name: 'Mexico', country: 'Mexico', code: 'mx' },
  { id: 'canada', name: 'Canada', country: 'Canada', code: 'ca' },
  { id: 'argentina', name: 'Argentina', country: 'Argentina', code: 'ar' },
  { id: 'colombia', name: 'Colombia', country: 'Colombia', code: 'co' },
  { id: 'chile', name: 'Chile', country: 'Chile', code: 'cl' },

  // Europe
  { id: 'uk', name: 'United Kingdom', country: 'UK', code: 'gb' },
  { id: 'france', name: 'France', country: 'France', code: 'fr' },
  { id: 'germany', name: 'Germany', country: 'Germany', code: 'de' },
  { id: 'spain', name: 'Spain', country: 'Spain', code: 'es' },
  { id: 'italy', name: 'Italy', country: 'Italy', code: 'it' },
  { id: 'netherlands', name: 'Netherlands', country: 'Netherlands', code: 'nl' },
  { id: 'poland', name: 'Poland', country: 'Poland', code: 'pl' },
  { id: 'sweden', name: 'Sweden', country: 'Sweden', code: 'se' },
  { id: 'belgium', name: 'Belgium', country: 'Belgium', code: 'be' },
  { id: 'portugal', name: 'Portugal', country: 'Portugal', code: 'pt' },
  { id: 'austria', name: 'Austria', country: 'Austria', code: 'at' },
  { id: 'switzerland', name: 'Switzerland', country: 'Switzerland', code: 'ch' },

  // Asia
  { id: 'japan', name: 'Japan', country: 'Japan', code: 'jp' },
  { id: 'korea', name: 'South Korea', country: 'South Korea', code: 'kr' },
  { id: 'india', name: 'India', country: 'India', code: 'in' },
  { id: 'indonesia', name: 'Indonesia', country: 'Indonesia', code: 'id' },
  { id: 'philippines', name: 'Philippines', country: 'Philippines', code: 'ph' },
  { id: 'thailand', name: 'Thailand', country: 'Thailand', code: 'th' },

  // Middle East & Africa
  { id: 'israel', name: 'Israel', country: 'Israel', code: 'il' },
  { id: 'turkey', name: 'Turkey', country: 'Turkey', code: 'tr' },
  { id: 'south-africa', name: 'South Africa', country: 'South Africa', code: 'za' },
  { id: 'egypt', name: 'Egypt', country: 'Egypt', code: 'eg' },
  { id: 'nigeria', name: 'Nigeria', country: 'Nigeria', code: 'ng' },

  // Oceania
  { id: 'australia', name: 'Australia', country: 'Australia', code: 'au' },
  { id: 'new-zealand', name: 'New Zealand', country: 'New Zealand', code: 'nz' },
];

// ── Genre → Thayer mapping (matches blend.js GENRE_THAYER) ──────────
const GENRE_THAYER = {
  'punk':             { energy: 0.88, valence: 0.35 },
  'rock':             { energy: 0.72, valence: 0.5 },
  'alternative':      { energy: 0.65, valence: 0.42 },
  'hard rock':        { energy: 0.85, valence: 0.4 },
  'classic rock':     { energy: 0.7, valence: 0.55 },
  'metal':            { energy: 0.9, valence: 0.2 },
  'heavy metal':      { energy: 0.9, valence: 0.25 },
  'pop':              { energy: 0.65, valence: 0.75 },
  'k-pop':            { energy: 0.8, valence: 0.8 },
  'j-pop':            { energy: 0.7, valence: 0.75 },
  'electronic':       { energy: 0.75, valence: 0.6 },
  'dance':            { energy: 0.85, valence: 0.75 },
  'house':            { energy: 0.8, valence: 0.7 },
  'techno':           { energy: 0.85, valence: 0.45 },
  'hip-hop/rap':      { energy: 0.75, valence: 0.48 },
  'hip hop/rap':      { energy: 0.75, valence: 0.48 },
  'hip-hop':          { energy: 0.75, valence: 0.48 },
  'rap':              { energy: 0.8, valence: 0.45 },
  'r&b/soul':         { energy: 0.5, valence: 0.6 },
  'r&b':              { energy: 0.5, valence: 0.6 },
  'soul':             { energy: 0.55, valence: 0.6 },
  'funk':             { energy: 0.8, valence: 0.75 },
  'jazz':             { energy: 0.4, valence: 0.6 },
  'blues':            { energy: 0.45, valence: 0.35 },
  'classical':        { energy: 0.35, valence: 0.6 },
  'country':          { energy: 0.55, valence: 0.6 },
  'folk':             { energy: 0.35, valence: 0.6 },
  'reggae':           { energy: 0.55, valence: 0.7 },
  'latin':            { energy: 0.75, valence: 0.75 },
  'world':            { energy: 0.5, valence: 0.6 },
  'singer/songwriter': { energy: 0.35, valence: 0.5 },
  'indie':            { energy: 0.55, valence: 0.5 },
  'ambient':          { energy: 0.2, valence: 0.6 },
  'disco':            { energy: 0.85, valence: 0.8 },
  'reggaeton':        { energy: 0.8, valence: 0.7 },
  'afrobeat':         { energy: 0.8, valence: 0.7 },
  'afrobeats':        { energy: 0.8, valence: 0.7 },
  'gospel':           { energy: 0.65, valence: 0.75 },
  'soundtrack':       { energy: 0.5, valence: 0.5 },
  'anime':            { energy: 0.7, valence: 0.7 },
};

function genreToThayer(genre) {
  if (!genre) return null;
  const n = genre.toLowerCase().trim();
  if (GENRE_THAYER[n]) return GENRE_THAYER[n];
  for (const [key, coords] of Object.entries(GENRE_THAYER)) {
    if (n.includes(key) || key.includes(n)) return coords;
  }
  return null;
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

// Calculate 3D position
function calculatePosition(avgEnergy, avgValence, index, totalRegions) {
  const x = (avgValence - 0.5) * 100;
  const y = (avgEnergy - 0.5) * 100;
  const angle = (index / totalRegions) * Math.PI * 2;
  const z = Math.sin(angle * 3) * 25 + Math.cos(angle * 2) * 15;
  return { x, y, z };
}

// Color interpolation
function lerpColor(color1, color2, t) {
  const r1 = parseInt(color1.slice(1, 3), 16);
  const g1 = parseInt(color1.slice(3, 5), 16);
  const b1 = parseInt(color1.slice(5, 7), 16);
  const r2 = parseInt(color2.slice(1, 3), 16);
  const g2 = parseInt(color2.slice(3, 5), 16);
  const b2 = parseInt(color2.slice(5, 7), 16);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const b = Math.round(b1 + (b2 - b1) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function getQuadrantColor(avgEnergy, avgValence) {
  const topLeft = '#ff0000';
  const topRight = '#ffff00';
  const bottomLeft = '#448aff';
  const bottomRight = '#00ffff';
  const topColor = lerpColor(topLeft, topRight, avgValence);
  const bottomColor = lerpColor(bottomLeft, bottomRight, avgValence);
  return lerpColor(bottomColor, topColor, avgEnergy);
}

// Fetch a single region's chart from Apple Music RSS
async function fetchRegionChart(region) {
  const apiUrl = `${APPLE_RSS_BASE}/${region.code}/music/most-played/25/songs.json`;

  try {
    const response = await fetch(apiUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    return (data.feed?.results || []).filter(song => song && song.artistName && song.name);
  } catch (error) {
    console.error(`  Failed to fetch ${region.name}: ${error.message}`);
    return [];
  }
}

// Enrich tracks with Last.fm mood data, fall back to Apple genre
async function enrichTracksWithMood(tracks, regionName) {
  const enriched = [];
  let lastfmHits = 0;
  let genreHits = 0;
  let fallbacks = 0;

  for (const track of tracks) {
    const artist = track.artistName || 'Unknown Artist';
    const title = track.name || 'Unknown';
    const genre = track.genres?.[0]?.name || null;
    const artworkUrl = track.artworkUrl100 || null;
    const trackId = track.id || null;

    // Priority 1: Last.fm tags
    const mood = await lookupTrackMood(artist, title, LASTFM_API_KEY);

    let energy, valence, dataQuality;

    if (mood) {
      energy = mood.energy;
      valence = mood.valence;
      dataQuality = mood.dataQuality; // 'track' or 'artist'
      lastfmHits++;
    } else if (genre && genre !== 'Music') {
      // Priority 2: Apple Music genre → Thayer mapping
      const coords = genreToThayer(genre);
      if (coords) {
        // Add slight random variation so songs of same genre don't stack
        energy = coords.energy + (Math.random() - 0.5) * 0.1;
        valence = coords.valence + (Math.random() - 0.5) * 0.1;
        energy = Math.max(0.05, Math.min(0.95, energy));
        valence = Math.max(0.05, Math.min(0.95, valence));
        dataQuality = 'genre';
        genreHits++;
      } else {
        energy = 0.5;
        valence = 0.5;
        dataQuality = 'fallback';
        fallbacks++;
      }
    } else {
      energy = 0.5;
      valence = 0.5;
      dataQuality = 'fallback';
      fallbacks++;
    }

    const primaryEmotion = analyzeSongEmotion(energy, valence);

    enriched.push({
      id: `am-${trackId}`,
      title,
      artist,
      album: '',
      energy,
      valence,
      primaryEmotion,
      emotionScores: generateEmotionScores(energy, valence),
      genre: genre || undefined,
      trackId: trackId || undefined,
      artworkUrl: artworkUrl || null,
      dataQuality,
    });
  }

  console.log(`    Last.fm: ${lastfmHits}, Genre: ${genreHits}, Fallback: ${fallbacks}`);
  return enriched;
}

// Process a single region
async function processRegion(region, regionIndex, totalRegions) {
  const tracks = await fetchRegionChart(region);

  if (tracks.length === 0) return null;

  const songs = await enrichTracksWithMood(tracks, region.name);

  if (songs.length === 0) return null;

  const avgEnergy = songs.reduce((sum, s) => sum + s.energy, 0) / songs.length;
  const avgValence = songs.reduce((sum, s) => sum + s.valence, 0) / songs.length;
  const primaryEmotion = analyzeSongEmotion(avgEnergy, avgValence);
  const position = calculatePosition(avgEnergy, avgValence, regionIndex, totalRegions);
  const color = getQuadrantColor(avgEnergy, avgValence);

  return {
    city: {
      id: region.id,
      name: region.name,
      country: region.country,
      countryCode: region.id.toUpperCase(),
      playlistId: region.code,
      songs,
      avgEnergy,
      avgValence,
      primaryEmotion,
      position,
      color,
    },
  };
}

// Main function
async function main() {
  console.log('Fetching Apple Music charts with Last.fm mood enrichment...\n');

  initCache();

  const clusters = [];
  const totalRegions = chartRegions.length;

  for (let i = 0; i < totalRegions; i++) {
    const region = chartRegions[i];
    console.log(`[${i + 1}/${totalRegions}] ${region.name}...`);

    const cluster = await processRegion(region, i, totalRegions);
    if (cluster) {
      clusters.push(cluster);
      console.log(`    ✓ ${cluster.city.songs.length} songs (avg energy: ${cluster.city.avgEnergy.toFixed(2)}, valence: ${cluster.city.avgValence.toFixed(2)}, mood: ${cluster.city.primaryEmotion})`);
    }

    // Small delay between Apple RSS requests
    if (i < totalRegions - 1) {
      await new Promise(r => setTimeout(r, 200));
    }
  }

  flushCache();

  console.log(`\nSuccessfully fetched ${clusters.length}/${totalRegions} regions`);

  // Emotion distribution summary
  const emotionCounts = {};
  clusters.forEach(c => {
    c.city.songs.forEach(s => {
      emotionCounts[s.primaryEmotion] = (emotionCounts[s.primaryEmotion] || 0) + 1;
    });
  });
  console.log('\nEmotion distribution:');
  Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).forEach(([emotion, count]) => {
    console.log(`  ${emotion}: ${count} songs`);
  });

  // Data quality summary
  const qualityCounts = { track: 0, artist: 0, genre: 0, fallback: 0 };
  clusters.forEach(c => {
    c.city.songs.forEach(s => {
      qualityCounts[s.dataQuality] = (qualityCounts[s.dataQuality] || 0) + 1;
    });
  });
  const totalSongs = Object.values(qualityCounts).reduce((a, b) => a + b, 0);
  console.log(`\nData quality: ${qualityCounts.track} track tags, ${qualityCounts.artist} artist tags, ${qualityCounts.genre} genre, ${qualityCounts.fallback} fallback (${totalSongs} total)`);

  // Save to JSON file
  const outputPath = path.join(__dirname, '../src/data/discoverCharts.json');
  const output = {
    generatedAt: new Date().toISOString(),
    source: 'apple-music',
    clusters,
  };

  // Minified output to reduce bundle size
  fs.writeFileSync(outputPath, JSON.stringify(output));
  const sizeKB = Math.round(fs.statSync(outputPath).size / 1024);
  console.log(`\nSaved to: ${outputPath} (${sizeKB} KB)`);
}

main().catch(console.error);
