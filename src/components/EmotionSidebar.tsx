import React, { useState, useRef, useEffect } from 'react';
import { Song, emotionColors } from '@/data/mockSongs';

interface EmotionSidebarProps {
  songs: Song[];
  highlightedEmotion: string | null;
  onHighlightEmotion: (emotion: string | null) => void;
  onExamine: (emotion: string, color: string, songs: Song[]) => void;
  isExamining: boolean;
  showEmotionColors: boolean;
  onToggleEmotionColors: () => void;
}

const EmotionSidebar: React.FC<EmotionSidebarProps> = ({
  songs,
  highlightedEmotion,
  onHighlightEmotion,
  onExamine,
  isExamining,
  showEmotionColors,
  onToggleEmotionColors,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [contentHeight, setContentHeight] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (contentRef.current) {
      setContentHeight(contentRef.current.scrollHeight);
    }
  }, [songs, showEmotionColors]);

  if (isExamining) return null;

  // Group songs by emotion
  const emotionGroups = songs.reduce((acc, song) => {
    if (!acc[song.primaryEmotion]) acc[song.primaryEmotion] = [];
    acc[song.primaryEmotion].push(song);
    return acc;
  }, {} as Record<string, Song[]>);

  // Sort by count descending
  const sorted = Object.entries(emotionGroups).sort((a, b) => b[1].length - a[1].length);

  return (
    <div className="absolute top-28 md:top-20 left-4 z-10">
      <div className="backdrop-blur-md bg-black/30 border border-white/10 rounded-lg p-3 font-mono text-xs w-56">
        <div className="flex items-center justify-between">
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="flex items-center gap-1.5 text-white/60 text-[10px] uppercase tracking-wider hover:text-white/80 transition-colors"
          >
            <span className={`inline-block transition-transform duration-200 ${collapsed ? '-rotate-90' : ''}`}>▾</span>
            Emotions
          </button>
          <button
            onClick={onToggleEmotionColors}
            className={`text-[10px] px-2 py-0.5 rounded-full border transition-all ${
              collapsed ? 'opacity-0 pointer-events-none' : 'opacity-100'
            } ${
              showEmotionColors
                ? 'bg-white/20 border-white/40 text-white'
                : 'bg-transparent border-white/15 text-white/40 hover:border-white/30 hover:text-white/60'
            }`}
          >
            {showEmotionColors ? 'Colors On' : 'Colors Off'}
          </button>
        </div>
        <div
          ref={contentRef}
          className="overflow-hidden transition-all duration-200 ease-out"
          style={{ maxHeight: collapsed ? 0 : (contentHeight ?? 500) }}
        >
          <div className="mt-2">
            {sorted.map(([emotion, emotionSongs]) => {
              const color = emotionColors[emotion] || '#ffffff';
              const isActive = highlightedEmotion === emotion;

              return (
                <div
                  key={emotion}
                  className={`flex items-center justify-between py-1.5 px-2 rounded cursor-pointer transition-all ${
                    isActive ? 'bg-white/10' : 'hover:bg-white/5'
                  }`}
                  onClick={() => onHighlightEmotion(isActive ? null : emotion)}
                  onDoubleClick={() => onExamine(emotion, color, emotionSongs)}
                >
                  <div className="flex items-center gap-2">
                    <div
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: color }}
                    />
                    <span className={`${isActive ? 'text-white' : 'text-white/70'}`}>
                      {emotion}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-white/40">{emotionSongs.length}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onExamine(emotion, color, emotionSongs);
                      }}
                      className="text-white/25 hover:text-white/70 transition-colors"
                      title={`Examine ${emotion}`}
                    >
                      →
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="text-white/50 text-[10px] mt-2 pt-2 border-t border-white/10">
            <div>Click to highlight</div>
            <div>Double-click to enter</div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default EmotionSidebar;
