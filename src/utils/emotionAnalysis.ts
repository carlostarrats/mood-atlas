// Shared emotion analysis utilities based on Thayer's arousal-valence model
// Used by both offlineMode.ts and deezerCharts.ts

/**
 * Analyzes energy and valence values to determine primary emotion
 * Based on Thayer's arousal-valence model with 8 emotion categories:
 * - High energy + High valence = Happy / Exuberant
 * - High energy + Low valence = Frantic / Energetic
 * - Low energy + High valence = Contentment / Calm
 * - Low energy + Low valence = Depression / Anxious/Sad
 */
export function analyzeSongEmotion(energy: number, valence: number): string {
  if (energy > 0.5) {
    if (valence > 0.5) {
      return (energy + valence > 1.3) ? 'Happy' : 'Exuberant';
    } else {
      return (energy - valence > 0.3) ? 'Frantic' : 'Energetic';
    }
  } else {
    if (valence > 0.5) {
      return (valence - energy > 0.3) ? 'Contentment' : 'Calm';
    } else {
      return (energy + valence < 0.7) ? 'Depression' : 'Anxious/Sad';
    }
  }
}

/**
 * Generate emotion scores for all 8 Thayer emotions based on energy/valence.
 * Score is based on inverse distance to each emotion's center point.
 */
export function generateEmotionScores(energy: number, valence: number): Record<string, number> {
  const centers: Record<string, { e: number; v: number }> = {
    'Happy': { e: 0.85, v: 0.85 },
    'Exuberant': { e: 0.65, v: 0.65 },
    'Energetic': { e: 0.65, v: 0.35 },
    'Frantic': { e: 0.85, v: 0.15 },
    'Anxious/Sad': { e: 0.35, v: 0.35 },
    'Depression': { e: 0.15, v: 0.15 },
    'Calm': { e: 0.35, v: 0.65 },
    'Contentment': { e: 0.15, v: 0.85 },
  };

  const scores: Record<string, number> = {};
  for (const [emotion, center] of Object.entries(centers)) {
    const dist = Math.sqrt((energy - center.e) ** 2 + (valence - center.v) ** 2);
    scores[emotion] = Math.max(0.1, Math.min(1.0, 1 - dist));
  }
  return scores;
}
