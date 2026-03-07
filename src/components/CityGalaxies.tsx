import React, { useState } from 'react';
import { Text, Billboard } from '@react-three/drei';
import { CityCluster, CityChartSong } from '@/data/cityChartData';
import CityGalaxy from './CityGalaxy';

interface CityGalaxiesProps {
  clusters: CityCluster[];
  onCityClick?: (cluster: CityCluster) => void;
  onCityHover?: (cluster: CityCluster | null) => void;
  onSongClick?: (song: CityChartSong) => void;
  onSongHover?: (song: CityChartSong | null) => void;
  selectedSongId?: string;
  selectedCityId?: string;
}

const CityGalaxies: React.FC<CityGalaxiesProps> = ({
  clusters,
  onCityClick,
  onCityHover,
  onSongClick,
  onSongHover,
  selectedSongId,
  selectedCityId,
}) => {
  const [hoveredCityId, setHoveredCityId] = useState<string | null>(null);

  const handleCityHover = (cluster: CityCluster | null) => {
    setHoveredCityId(cluster?.city.id || null);
    onCityHover?.(cluster);
  };

  return (
    <group>
      {clusters.map((cluster) => (
        <CityGalaxy
          key={cluster.city.id}
          cluster={cluster}
          onCityClick={onCityClick}
          onCityHover={handleCityHover}
          onSongClick={onSongClick}
          onSongHover={onSongHover}
          selectedSongId={selectedSongId}
          isSelected={cluster.city.id === selectedCityId || cluster.city.id === hoveredCityId}
        />
      ))}

      {/* Thayer quadrant labels - positioned at corners */}
      <ThayerLabels />
    </group>
  );
};

// Thayer model emotion labels — all 8 emotions positioned by energy/valence
const ThayerLabels: React.FC = () => {
  const d = 50; // corner distance
  const m = 21; // intermediate distance (proportional to 0.35/0.65 centers)

  // Top row: high energy emotions (left = negative valence, right = positive)
  // Bottom row: low energy emotions (same valence ordering)
  const emotions = [
    // High energy row (y = d)
    { position: [-d, d, 0], label: 'FRANTIC', color: '#ff0000', isCorner: true },
    { position: [-m, d, 0], label: 'ENERGETIC', color: '#ff0080', isCorner: false },
    { position: [m, d, 0], label: 'EXUBERANT', color: '#ff8800', isCorner: false },
    { position: [d, d, 0], label: 'HAPPY', color: '#ffff00', isCorner: true },
    // Low energy row (y = -d)
    { position: [-d, -d, 0], label: 'DEPRESSION', color: '#6b46c1', isCorner: true },
    { position: [-m, -d, 0], label: 'ANXIOUS', color: '#448aff', isCorner: false },
    { position: [m, -d, 0], label: 'CALM', color: '#00ffff', isCorner: false },
    { position: [d, -d, 0], label: 'CONTENTMENT', color: '#00ff88', isCorner: true },
  ];

  return (
    <group>
      {emotions.map((e, i) => (
        <Billboard key={i} position={e.position as [number, number, number]}>
          <Text
            fontSize={e.isCorner ? 3 : 2}
            color={e.color}
            anchorX="center"
            anchorY="middle"
            font="./fonts/JetBrainsMono-Regular.ttf"
            fillOpacity={e.isCorner ? 1 : 0.7}
          >
            {e.label}
          </Text>
        </Billboard>
      ))}

      {/* Axis lines */}
      {/* Horizontal axis (valence) */}
      <line>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            count={2}
            array={new Float32Array([-60, 0, 0, 60, 0, 0])}
            itemSize={3}
          />
        </bufferGeometry>
        <lineBasicMaterial color="#ffffff" transparent opacity={0.2} />
      </line>

      {/* Vertical axis (energy) */}
      <line>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            count={2}
            array={new Float32Array([0, -60, 0, 0, 60, 0])}
            itemSize={3}
          />
        </bufferGeometry>
        <lineBasicMaterial color="#ffffff" transparent opacity={0.2} />
      </line>
    </group>
  );
};

export default CityGalaxies;
