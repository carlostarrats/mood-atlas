#!/usr/bin/env node

/**
 * Fetch Deezer Charts Script
 * Run monthly to update the static chart data.
 * Now enriches tracks with real mood data from Last.fm crowd-sourced tags.
 *
 * Usage:
 *   1. Set LASTFM_API_KEY in mood-atlas-src/.env
 *   2. node scripts/fetchDeezerCharts.js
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

// Chart regions (country biases removed — mood data now comes from Last.fm)
const chartRegions = [
  // Americas
  { id: 'usa', name: 'United States', country: 'USA', endpoint: '1313621735' },
  { id: 'brazil', name: 'Brazil', country: 'Brazil', endpoint: '1116189381' },
  { id: 'mexico', name: 'Mexico', country: 'Mexico', endpoint: '1116190041' },
  { id: 'canada', name: 'Canada', country: 'Canada', endpoint: '1652248171' },
  { id: 'argentina', name: 'Argentina', country: 'Argentina', endpoint: '1116188451' },
  { id: 'colombia', name: 'Colombia', country: 'Colombia', endpoint: '1116189491' },
  { id: 'chile', name: 'Chile', country: 'Chile', endpoint: '1116189411' },

  // Europe
  { id: 'uk', name: 'United Kingdom', country: 'UK', endpoint: '1111141961' },
  { id: 'france', name: 'France', country: 'France', endpoint: '1109890291' },
  { id: 'germany', name: 'Germany', country: 'Germany', endpoint: '1111143121' },
  { id: 'spain', name: 'Spain', country: 'Spain', endpoint: '1116187871' },
  { id: 'italy', name: 'Italy', country: 'Italy', endpoint: '1116188261' },
  { id: 'netherlands', name: 'Netherlands', country: 'Netherlands', endpoint: '1266971851' },
  { id: 'poland', name: 'Poland', country: 'Poland', endpoint: '1116190371' },
  { id: 'sweden', name: 'Sweden', country: 'Sweden', endpoint: '1313623485' },
  { id: 'belgium', name: 'Belgium', country: 'Belgium', endpoint: '1116188891' },
  { id: 'portugal', name: 'Portugal', country: 'Portugal', endpoint: '1266972111' },
  { id: 'austria', name: 'Austria', country: 'Austria', endpoint: '1116188811' },
  { id: 'switzerland', name: 'Switzerland', country: 'Switzerland', endpoint: '1116187791' },

  // Asia
  { id: 'japan', name: 'Japan', country: 'Japan', endpoint: '1116189621' },
  { id: 'korea', name: 'South Korea', country: 'South Korea', endpoint: '1362508115' },
  { id: 'india', name: 'India', country: 'India', endpoint: '1116190491' },
  { id: 'indonesia', name: 'Indonesia', country: 'Indonesia', endpoint: '1362516475' },
  { id: 'philippines', name: 'Philippines', country: 'Philippines', endpoint: '1362517635' },
  { id: 'thailand', name: 'Thailand', country: 'Thailand', endpoint: '1362519275' },

  // Middle East & Africa
  { id: 'israel', name: 'Israel', country: 'Israel', endpoint: '1116189931' },
  { id: 'turkey', name: 'Turkey', country: 'Turkey', endpoint: '1116187951' },
  { id: 'south-africa', name: 'South Africa', country: 'South Africa', endpoint: '1362508995' },
  { id: 'egypt', name: 'Egypt', country: 'Egypt', endpoint: '1362507935' },
  { id: 'morocco', name: 'Morocco', country: 'Morocco', endpoint: '1116190131' },
  { id: 'nigeria', name: 'Nigeria', country: 'Nigeria', endpoint: '1362510935' },

  // Oceania
  { id: 'australia', name: 'Australia', country: 'Australia', endpoint: '1116188731' },
  { id: 'new-zealand', name: 'New Zealand', country: 'New Zealand', endpoint: '1362520355' },
];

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

// Fetch a single region's chart from Deezer
async function fetchRegionChart(region) {
  const apiUrl = `https://api.deezer.com/playlist/${region.endpoint}/tracks?limit=25`;

  try {
    const response = await fetch(apiUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    return (data.data || []).filter(track => track && track.artist && track.album);
  } catch (error) {
    console.error(`  Failed to fetch ${region.name}: ${error.message}`);
    return [];
  }
}

// Enrich tracks with Last.fm mood data
async function enrichTracksWithMood(tracks, regionName) {
  const enriched = [];
  let trackHits = 0;
  let artistHits = 0;
  let fallbacks = 0;

  for (const track of tracks) {
    const artist = track.artist.name || 'Unknown Artist';
    const title = track.title || 'Unknown';

    const mood = await lookupTrackMood(artist, title, LASTFM_API_KEY);

    let energy, valence, dataQuality;

    if (mood) {
      energy = mood.energy;
      valence = mood.valence;
      dataQuality = mood.dataQuality;
      if (mood.dataQuality === 'track') trackHits++;
      else artistHits++;
    } else {
      // Neutral fallback
      energy = 0.5;
      valence = 0.5;
      dataQuality = 'fallback';
      fallbacks++;
    }

    const primaryEmotion = analyzeSongEmotion(energy, valence);

    enriched.push({
      id: `dz-${track.id}`,
      title,
      artist,
      album: track.album.title || 'Unknown Album',
      energy,
      valence,
      primaryEmotion,
      emotionScores: generateEmotionScores(energy, valence),
      previewUrl: track.preview || null,
      duration: track.duration || 0,
      artworkUrl: track.album.cover_medium || null,
      dataQuality,
    });
  }

  console.log(`    Tags: ${trackHits} track, ${artistHits} artist, ${fallbacks} fallback`);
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
      playlistId: region.endpoint,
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
  console.log('Fetching Deezer charts with Last.fm mood enrichment...\n');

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

    // Small delay between Deezer requests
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
  const qualityCounts = { track: 0, artist: 0, fallback: 0 };
  clusters.forEach(c => {
    c.city.songs.forEach(s => {
      qualityCounts[s.dataQuality] = (qualityCounts[s.dataQuality] || 0) + 1;
    });
  });
  const totalSongs = Object.values(qualityCounts).reduce((a, b) => a + b, 0);
  console.log(`\nData quality: ${qualityCounts.track} track tags, ${qualityCounts.artist} artist tags, ${qualityCounts.fallback} fallback (${totalSongs} total)`);

  // Save to JSON file
  const outputPath = path.join(__dirname, '../src/data/discoverCharts.json');
  const output = {
    generatedAt: new Date().toISOString(),
    clusters,
  };

  // Minified output to reduce bundle size
  fs.writeFileSync(outputPath, JSON.stringify(output));
  const sizeKB = Math.round(fs.statSync(outputPath).size / 1024);
  console.log(`\nSaved to: ${outputPath} (${sizeKB} KB)`);
}

main().catch(console.error);
