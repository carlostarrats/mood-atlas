export interface Song {
  id: string;
  title: string;
  artist: string;
  album?: string;
  energy: number; // 0-1 scale (arousal axis)
  valence?: number; // 0-1 scale (pleasant axis)
  primaryEmotion: string; // The emotion this song aligns with MOST
  emotionScores: Record<string, number>; // Scores for all emotions (0-1)
  previewUrl?: string;
  duration?: number;
  genre?: string;
  year?: number;
  trackId?: string; // Apple Music track identifier
  playCount?: number; // Number of times played
  skipCount?: number; // Number of times skipped
  completionRate?: number; // Percentage of times played to completion
  dataSource?: 'apple' | 'mock'; // Source of the data
  dataQuality?: string; // 'track' | 'artist' | 'fallback' — Last.fm tag source
}

export const mockSongs: Song[] = [
  {
    id: "1",
    title: "Midnight City",
    artist: "M83",
    album: "Hurry Up, We're Dreaming",
    energy: 0.9,
    valence: 0.65,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 244,
    genre: "Electronic",
    year: 2011
  },
  {
    id: "2",
    title: "Take On Me",
    artist: "a-ha",
    album: "Hunting High and Low",
    energy: 0.8,
    valence: 0.85,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 225,
    genre: "Synthpop",
    year: 1984
  },
  {
    id: "3",
    title: "Enjoy the Silence",
    artist: "Depeche Mode",
    album: "Violator",
    energy: 0.6,
    valence: 0.35,
    primaryEmotion: "Energetic",
    emotionScores: {},
    duration: 271,
    genre: "Synthpop",
    year: 1990
  },
  {
    id: "4",
    title: "Blue Monday",
    artist: "New Order",
    album: "Power, Corruption & Lies",
    energy: 0.85,
    valence: 0.55,
    primaryEmotion: "Exuberant",
    emotionScores: {},
    duration: 452,
    genre: "New Wave",
    year: 1983
  },
  {
    id: "5",
    title: "Sweet Dreams (Are Made of This)",
    artist: "Eurythmics",
    album: "Sweet Dreams (Are Made of This)",
    energy: 0.75,
    valence: 0.4,
    primaryEmotion: "Frantic",
    emotionScores: {},
    duration: 216,
    genre: "New Wave",
    year: 1983
  },
  {
    id: "6",
    title: "Tainted Love",
    artist: "Soft Cell",
    album: "Non-Stop Erotic Cabaret",
    energy: 0.7,
    valence: 0.3,
    primaryEmotion: "Frantic",
    emotionScores: {},
    duration: 156,
    genre: "Synthpop",
    year: 1981
  },
  {
    id: "7",
    title: "Don't You Want Me",
    artist: "The Human League",
    album: "Dare",
    energy: 0.8,
    valence: 0.75,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 213,
    genre: "Synthpop",
    year: 1981
  },
  {
    id: "8",
    title: "Cars",
    artist: "Gary Numan",
    album: "The Pleasure Principle",
    energy: 0.65,
    valence: 0.45,
    primaryEmotion: "Energetic",
    emotionScores: {},
    duration: 211,
    genre: "New Wave",
    year: 1979
  },
  {
    id: "9",
    title: "Video Killed the Radio Star",
    artist: "The Buggles",
    album: "The Age of Plastic",
    energy: 0.7,
    valence: 0.7,
    primaryEmotion: "Exuberant",
    emotionScores: {},
    duration: 244,
    genre: "New Wave",
    year: 1979
  },
  {
    id: "10",
    title: "Safety Dance",
    artist: "Men Without Hats",
    album: "Rhythm of Youth",
    energy: 0.85,
    valence: 0.85,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 168,
    genre: "New Wave",
    year: 1982
  },
  {
    id: "11",
    title: "Bizarre Love Triangle",
    artist: "New Order",
    album: "Brotherhood",
    energy: 0.75,
    valence: 0.6,
    primaryEmotion: "Exuberant",
    emotionScores: {},
    duration: 240,
    genre: "New Wave",
    year: 1986
  },
  {
    id: "12",
    title: "West End Girls",
    artist: "Pet Shop Boys",
    album: "Please",
    energy: 0.6,
    valence: 0.45,
    primaryEmotion: "Energetic",
    emotionScores: {},
    duration: 295,
    genre: "Synthpop",
    year: 1985
  },
  {
    id: "13",
    title: "Relax",
    artist: "Frankie Goes to Hollywood",
    album: "Welcome to the Pleasuredome",
    energy: 0.9,
    valence: 0.65,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 238,
    genre: "New Wave",
    year: 1983
  },
  {
    id: "14",
    title: "Love Will Tear Us Apart",
    artist: "Joy Division",
    album: "Closer",
    energy: 0.5,
    valence: 0.25,
    primaryEmotion: "Anxious/Sad",
    emotionScores: {},
    duration: 238,
    genre: "Post-Punk",
    year: 1980
  },
  {
    id: "15",
    title: "Just Like Heaven",
    artist: "The Cure",
    album: "Kiss Me, Kiss Me, Kiss Me",
    energy: 0.7,
    valence: 0.75,
    primaryEmotion: "Happy",
    emotionScores: {},
    duration: 209,
    genre: "New Wave",
    year: 1987
  }
];

// Thayer's 8 emotion categories with color mapping
export const emotionColors: Record<string, string> = {
  Happy: "#ffff00",         // Yellow - High energy, High valence
  Exuberant: "#ff8800",     // Orange - High energy, High valence (moderate)
  Energetic: "#ff0080",     // Pink - High energy, Low valence (moderate)
  Frantic: "#ff0000",       // Red - High energy, Low valence
  'Anxious/Sad': "#448aff", // Blue - Low energy, Low valence (moderate)
  Depression: "#6b46c1",    // Purple - Low energy, Low valence
  Calm: "#00ffff",          // Cyan - Low energy, High valence (moderate)
  Contentment: "#00ff88",   // Green - Low energy, High valence
};

// Energy to size mapping
export const getNodeSize = (energy: number): number => {
  return 0.01 + (energy * 0.02); // Range from 0.01 to 0.03 (tiny!)
};

// Generate layered emotional analysis
export const generateMoodLayers = (songs: Song[]) => {
  // Group songs by primary emotion
  const emotionGroups = songs.reduce((acc, song) => {
    if (!acc[song.primaryEmotion]) {
      acc[song.primaryEmotion] = [];
    }
    acc[song.primaryEmotion].push(song);
    return acc;
  }, {} as Record<string, Song[]>);

  // Create layers with different sizes based on song count
  const layers = Object.entries(emotionGroups).map(([emotion, emotionSongs], index) => {
    const totalSongs = emotionSongs.length;
    const avgEnergy = emotionSongs.reduce((sum, song) => sum + song.energy, 0) / totalSongs;
    const radius = Math.max(4, Math.min(10, 3 + totalSongs * 0.4));
    const height = 8 + (index * 6); // Start well above the topmost grid (height 0) and corner markers (height 2)
    
    return {
      id: emotion,
      name: emotion,
      songs: emotionSongs,
      totalSongs,
      avgEnergy,
      radius,
      height,
      color: emotionColors[emotion] || '#ffffff'
    };
  });

  return layers;
};
