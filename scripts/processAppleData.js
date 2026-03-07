import fs from 'fs';
import path from 'path';
import csv from 'csv-parser';
import { fileURLToPath } from 'url';
import { config } from 'dotenv';
import { lookupTrackMood, initCache, flushCache, getCacheStats } from './lastfmUtils.js';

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

// Store aggregated song data
const songData = new Map();

// Parse CSV and aggregate song statistics
function processCSV() {
  const csvPath = path.join(__dirname, '../../Apple Music Activity/Apple Music - Play History Daily Tracks.csv');

  return new Promise((resolve, reject) => {
    const results = [];

    fs.createReadStream(csvPath)
      .pipe(csv())
      .on('data', (row) => {
        results.push(row);
      })
      .on('end', () => {
        console.log(`Processing ${results.length} listening events...`);

        results.forEach(row => {
          const trackId = row['Track Identifier'];
          const description = row['Track Description'];
          const duration = parseInt(row['Play Duration Milliseconds']) || 0;
          const endReason = row['End Reason Type'];

          if (!trackId || !description || description === 'N/A') return;

          // Parse artist - song from description
          const parts = description.split(' - ');
          if (parts.length < 2) return;

          const artist = parts[0].trim();
          const title = parts.slice(1).join(' - ').trim();

          if (!songData.has(trackId)) {
            songData.set(trackId, {
              trackId,
              artist,
              title,
              totalDuration: 0,
              playCount: 0,
              skipCount: 0,
              naturalEndCount: 0,
              durations: []
            });
          }

          const song = songData.get(trackId);
          song.playCount++;
          song.totalDuration += duration;
          song.durations.push(duration);

          // Track completion vs skips
          if (endReason === 'NATURAL_END_OF_TRACK') {
            song.naturalEndCount++;
          } else if (endReason && (endReason.includes('SKIP') || endReason.includes('MANUALLY_SELECTED'))) {
            song.skipCount++;
          }
        });

        resolve();
      })
      .on('error', reject);
  });
}

// Enrich all songs with Last.fm mood data
async function enrichWithLastFm(songs) {
  const total = songs.length;
  const startTime = Date.now();
  let processed = 0;
  let trackHits = 0;
  let artistHits = 0;
  let fallbacks = 0;
  let cacheHits = 0;

  const initialCacheStats = getCacheStats();

  for (const song of songs) {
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

    processed++;

    // Log progress every 100 songs
    if (processed % 100 === 0 || processed === total) {
      const elapsed = (Date.now() - startTime) / 1000;
      const rate = processed / elapsed;
      const remaining = Math.round((total - processed) / rate);
      const currentCacheStats = getCacheStats();
      const newCacheEntries = currentCacheStats.total - initialCacheStats.total;
      const hitRate = processed > 0 ? ((processed - newCacheEntries) / processed * 100).toFixed(0) : 0;

      console.log(`  [${processed}/${total}] ${remaining > 0 ? `~${remaining}s remaining` : 'done'} | cache hit: ${hitRate}% | track: ${trackHits}, artist: ${artistHits}, fallback: ${fallbacks}`);
    }

    // Flush cache every 500 songs to avoid losing progress
    if (processed % 500 === 0) {
      flushCache();
    }
  }

  return { trackHits, artistHits, fallbacks };
}

// Generate output JSON
async function generateJSON() {
  await processCSV();

  // Collect songs with meaningful data (at least 2 plays)
  const songs = [];
  let songId = 1;

  songData.forEach((song) => {
    if (song.playCount < 2) return;

    const completionRate = Math.round((song.naturalEndCount / song.playCount) * 100);

    songs.push({
      id: String(songId++),
      trackId: song.trackId,
      title: song.title,
      artist: song.artist,
      playCount: song.playCount,
      skipCount: song.skipCount,
      completionRate,
      // energy, valence, primaryEmotion, emotionScores, dataQuality — filled by enrichment
      energy: 0,
      valence: 0,
      primaryEmotion: '',
      emotionScores: {},
      dataQuality: '',
      dataSource: 'apple'
    });
  });

  // Sort by play count descending
  songs.sort((a, b) => b.playCount - a.playCount);

  console.log(`\n${songs.length} songs with 2+ plays. Enriching with Last.fm mood data...\n`);

  initCache();

  const stats = await enrichWithLastFm(songs);

  flushCache();

  console.log(`\nGenerated ${songs.length} songs with emotion data`);
  console.log(`Data quality: ${stats.trackHits} track tags, ${stats.artistHits} artist tags, ${stats.fallbacks} fallback`);

  console.log('\nEmotion distribution:');
  const emotionCounts = {};
  songs.forEach(song => {
    emotionCounts[song.primaryEmotion] = (emotionCounts[song.primaryEmotion] || 0) + 1;
  });
  Object.entries(emotionCounts).sort((a, b) => b[1] - a[1]).forEach(([emotion, count]) => {
    console.log(`  ${emotion}: ${count} songs`);
  });

  // Write to JSON file
  const outputPath = path.join(__dirname, '../src/data/appleMusicSongs.json');
  fs.writeFileSync(outputPath, JSON.stringify(songs, null, 2));
  console.log(`\nData written to: ${outputPath}`);
}

// Run the script
generateJSON().catch(err => {
  console.error('Error processing data:', err);
  process.exit(1);
});
