import React from 'react';
import { Song, emotionColors } from '@/data/mockSongs';

interface EmotionSidebarProps {
  songs: Song[];
  highlightedEmotion: string | null;
  onHighlightEmotion: (emotion: string | null) => void;
  onExamine: (emotion: string, color: string, songs: Song[]) => void;
  isExamining: boolean;
}

const EmotionSidebar: React.FC<EmotionSidebarProps> = ({
  songs,
  highlightedEmotion,
  onHighlightEmotion,
  onExamine,
  isExamining,
}) => {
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
        <div className="text-white/60 text-[10px] uppercase tracking-wider mb-2">Emotions</div>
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
              <span className="text-white/40">{emotionSongs.length}</span>
            </div>
          );
        })}
        <div className="text-white/30 text-[10px] mt-2 pt-2 border-t border-white/10">
          Click to highlight · Double-click to examine
        </div>
      </div>
    </div>
  );
};

export default EmotionSidebar;
