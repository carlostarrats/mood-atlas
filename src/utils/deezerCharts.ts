// Deezer Charts - Pre-fetched data loaded from static JSON
// To update: run `node scripts/fetchDeezerCharts.js` monthly

import { CityCluster, CityChartSong } from '@/data/cityChartData';
import { emotionColors } from '@/data/mockSongs';
import { analyzeSongEmotion, generateEmotionScores } from './emotionAnalysis';
import discoverChartsData from '@/data/discoverCharts.json';

// Compact cluster format from JSON (no duplicate fields)
interface CompactCluster {
  city: CityCluster['city'];
}

// Reclassify a city chart song using current Thayer thresholds
function reclassifyCitySong(song: CityChartSong): CityChartSong {
  return {
    ...song,
    primaryEmotion: analyzeSongEmotion(song.energy, song.valence),
    emotionScores: generateEmotionScores(song.energy, song.valence),
  };
}

// Load charts from static JSON - instant, no API calls needed
export async function fetchAllRegionCharts(
  onProgress?: (loaded: number, total: number) => void
): Promise<CityCluster[]> {
  // Runtime validation
  const data = discoverChartsData as { clusters?: unknown[] };
  if (!data.clusters || !Array.isArray(data.clusters)) {
    console.error('Invalid discoverCharts.json structure');
    return [];
  }

  // Expand compact format and reclassify with current Thayer thresholds
  const clusters: CityCluster[] = (data.clusters as CompactCluster[]).map(c => {
    const songs = (c.city.songs || []).map(reclassifyCitySong);
    const avgEnergy = c.city.avgEnergy!;
    const avgValence = c.city.avgValence!;
    const primaryEmotion = analyzeSongEmotion(avgEnergy, avgValence);
    const color = emotionColors[primaryEmotion] || '#ffffff';

    return {
      city: { ...c.city, songs, primaryEmotion, color },
      songs,
      avgEnergy,
      avgValence,
      primaryEmotion,
      color,
      position: c.city.position!,
    };
  });

  onProgress?.(clusters.length, clusters.length);
  return clusters;
}
