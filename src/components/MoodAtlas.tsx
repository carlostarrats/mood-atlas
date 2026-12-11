import React, { useState, useEffect, useCallback } from 'react';
import Header, { ViewMode } from './Header';
import MoodAtlasScene from './MoodAtlasScene';
import DetailedView from './DetailedView';
import { Song, mockSongs } from '@/data/mockSongs';
import { CityCluster, CityChartSong } from '@/data/cityChartData';
import { fetchAllRegionCharts } from '@/utils/deezerCharts';
import { analyzeSongEmotion, generateEmotionScores } from '@/utils/emotionAnalysis';
import appleMusicData from '@/data/appleMusicSongs.json';

interface ExamineMode {
  emotion: string;
  color: string;
  songs: Song[];
  instant?: boolean;
}

interface CityExamineMode {
  city: CityCluster;
  songs: CityChartSong[];
}

const MoodAtlas: React.FC = () => {
  const [songs, setSongs] = useState<Song[]>([]);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [examineMode, setExamineMode] = useState<ExamineMode | null>(null);
  // Colors opened from Detailed during this visit; resets on reload.
  const [visitedEmotions, setVisitedEmotions] = useState<Set<string>>(() => new Set());
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  // Songs opened during this visit stay marked in the grid; resets on reload.
  const [visitedSongIds, setVisitedSongIds] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (selectedSong) setVisitedSongIds((prev) => (prev.has(selectedSong.id) ? prev : new Set(prev).add(selectedSong.id)));
  }, [selectedSong]);

  // City Galaxies state
  const [viewMode, setViewMode] = useState<ViewMode>('personal');
  const [cityCharts, setCityCharts] = useState<CityCluster[]>([]);
  const [isLoadingCities, setIsLoadingCities] = useState(false);
  const [cityLoadError, setCityLoadError] = useState<string | null>(null);
  const [cityExamineMode, setCityExamineMode] = useState<CityExamineMode | null>(null);
  const [selectedCitySong, setSelectedCitySong] = useState<CityChartSong | null>(null);
  const [highlightedEmotion, setHighlightedEmotion] = useState<string | null>(null);
  const [showEmotionColors, setShowEmotionColors] = useState(false);
  const [gargantua, setGargantua] = useState(false);

  useEffect(() => {
    // Reclassify songs using current Thayer model thresholds
    const reclassify = (song: Song): Song => {
      const valence = song.valence ?? 0.5;
      return {
        ...song,
        primaryEmotion: analyzeSongEmotion(song.energy, valence),
        emotionScores: generateEmotionScores(song.energy, valence),
      };
    };

    if (appleMusicData && appleMusicData.length > 0) {
      setSongs((appleMusicData as Song[]).map(reclassify));
    } else {
      setSongs(mockSongs.map(reclassify));
    }
  }, []);

  // Load city charts when switching to discover mode
  const loadCityCharts = useCallback(async () => {
    if (cityCharts.length > 0) return; // Already loaded

    setIsLoadingCities(true);
    setCityLoadError(null);
    try {
      // Fetch real chart data from Deezer API (free, no auth)
      const clusters = await fetchAllRegionCharts();
      setCityCharts(clusters);

      // Check if we got any data
      if (clusters.length === 0) {
        setCityLoadError('Unable to load music charts. Please try again later.');
      }
    } catch {
      setCityLoadError('Failed to load music charts. Check your connection and try again.');
    } finally {
      setIsLoadingCities(false);
    }
  }, [cityCharts.length]);

  // Black-overlay fade during view swap so the scene content change isn't a
  // hard cut. 220ms fade in → swap underneath → 220ms fade out.
  const [isViewTransitioning, setIsViewTransitioning] = useState(false);

  const handleViewModeChange = useCallback((mode: ViewMode) => {
    // Kick off fade-to-black
    setIsViewTransitioning(true);

    window.setTimeout(() => {
      setViewMode(mode);
      setResetTrigger(prev => prev + 1);

      // Close any examine mode when switching views
      setExamineMode(null);
      setCityExamineMode(null);
      setSelectedSong(null);
      setSelectedCitySong(null);

      // Only force gargantua off when leaving personal; the Header handles
      // setting it explicitly when switching between "My Music" and "Spatial".
      // Detailed keeps it, so "Back" returns to Spatial if that's where you came from.
      if (mode !== 'personal' && mode !== 'detailed') setGargantua(false);

      if (mode === 'discover') {
        loadCityCharts();
      }

      // Give the new scene a breath to mount before fading back in
      window.setTimeout(() => setIsViewTransitioning(false), 120);
    }, 220);
  }, [loadCityCharts]);

  const handleHomeClick = () => {
    window.location.href = '/'; // Navigate back to main portfolio
  };

  const handleResetView = () => {
    setResetTrigger(prev => prev + 1);
  };

  const handleExamine = (emotion: string, color: string, emotionSongs: Song[]) => {
    setExamineMode({ emotion, color, songs: emotionSongs });
  };

  const handleCloseExamine = () => {
    setExamineMode(null);
    setCityExamineMode(null);
    setResetTrigger(prev => prev + 1);
  };

  // City examine mode handlers
  const handleCityExamine = (cluster: CityCluster) => {
    setCityExamineMode({ city: cluster, songs: cluster.songs });
  };

  const handleCitySongSelect = (song: CityChartSong | null) => {
    setSelectedCitySong(song);
  };

  // Determine the current examine mode for header display
  const activeExamineMode = examineMode || (cityExamineMode ? {
    emotion: cityExamineMode.city.city.name,
    color: cityExamineMode.city.color,
  } : null);

  const [sceneReady, setSceneReady] = useState(false);

  return (
    <div className="min-h-screen text-white overflow-hidden">
      <Header
        onHomeClick={handleHomeClick}
        onResetView={handleResetView}
        examineMode={activeExamineMode}
        onCloseExamine={handleCloseExamine}
        hidButtons={(!!examineMode && !!selectedSong) || (!!cityExamineMode && !!selectedCitySong)}
        viewMode={viewMode}
        onViewModeChange={handleViewModeChange}
        isLoadingCities={isLoadingCities}
        gargantuaActive={gargantua}
        onGargantuaToggle={() => setGargantua(v => !v)}
      />

      <main className="h-screen">
        {/* Loading spinner while 3D scene initializes */}
        {!sceneReady && (
          <div className="absolute inset-0 flex items-center justify-center z-40">
            <div className="loading-spinner" />
          </div>
        )}

        {/* View-swap fade overlay: covers the canvas while viewMode/content is
            reassigned so the swap reads as a smooth dip-to-black, not a cut. */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-black pointer-events-none z-30"
          style={{
            opacity: isViewTransitioning ? 1 : 0,
            transition: 'opacity 220ms ease-in-out',
          }}
        />

        <MoodAtlasScene
          songs={songs}
          visitedSongIds={visitedSongIds}
          resetTrigger={resetTrigger}
          examineMode={examineMode}
          onExamine={handleExamine}
          selectedSong={selectedSong}
          onSongSelect={setSelectedSong}
          // City Galaxies props
          viewMode={viewMode}
          cityCharts={cityCharts}
          cityExamineMode={cityExamineMode}
          onCityExamine={handleCityExamine}
          selectedCitySong={selectedCitySong}
          onCitySongSelect={handleCitySongSelect}
          onReady={() => setSceneReady(true)}
          highlightedEmotion={highlightedEmotion}
          onHighlightEmotion={setHighlightedEmotion}
          showEmotionColors={showEmotionColors}
          onToggleEmotionColors={() => setShowEmotionColors(v => !v)}
          gargantua={gargantua}
          onOpenDetailed={() => handleViewModeChange('detailed')}
        />

        {/* Detailed mode: emotion panels in 3D on black */}
        {viewMode === 'detailed' && !examineMode && (
          <DetailedView
            songs={songs}
            visited={visitedEmotions}
            onOpen={(emotion, color, list) => {
              setVisitedEmotions((prev) => new Set(prev).add(emotion));
              setExamineMode({ emotion, color, songs: list, instant: true });
            }}
            onBack={() => handleViewModeChange('personal')}
          />
        )}

        {/* Error display for Discover mode */}
        {viewMode === 'discover' && cityLoadError && !isLoadingCities && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="bg-black/80 backdrop-blur-md rounded-lg p-6 max-w-md text-center pointer-events-auto">
              <p className="text-white font-mono mb-4">{cityLoadError}</p>
              <button
                onClick={() => {
                  setCityCharts([]);
                  setCityLoadError(null);
                  loadCityCharts();
                }}
                className="px-4 py-2 bg-white text-black font-mono text-sm rounded hover:bg-gray-200 transition-colors"
              >
                Retry
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default MoodAtlas;
