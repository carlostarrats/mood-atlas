import * as THREE from 'three';

export type EmotionName =
  | 'Happy'
  | 'Exuberant'
  | 'Energetic'
  | 'Frantic'
  | 'Anxious/Sad'
  | 'Depression'
  | 'Calm'
  | 'Contentment';

export interface RingConfig {
  emotion: EmotionName;
  /** Tilt axis (unit vector). Ring plane is perpendicular to this axis. */
  axis: THREE.Vector3;
  /** Base orbital radius in world units (matches SongGalaxy disc radius scale). */
  baseRadius: number;
  /** Emotion color hex used when showEmotionColors is on. */
  color: string;
  /** Angular speed (rad/s). Negative = retrograde. */
  angularSpeed: number;
}

/**
 * Accretion disk outer radius in world units. Rings orbit outside this so songs
 * don't clip through the disk geometry. Tuned to keep all rings within the
 * existing camera distance (~1930 units from origin).
 */
export const DISK_OUTER_RADIUS = 250;

/** 8 rings, one per Thayer emotion, each tilted on a distinct axis. */
export const RING_CONFIGS: RingConfig[] = [
  { emotion: 'Happy',       axis: new THREE.Vector3( 0.00,  1.00,  0.00).normalize(), baseRadius: DISK_OUTER_RADIUS * 2.50, color: '#ffff00', angularSpeed:  0.055 },
  { emotion: 'Exuberant',   axis: new THREE.Vector3( 0.30,  0.90,  0.31).normalize(), baseRadius: DISK_OUTER_RADIUS * 3.00, color: '#ff8800', angularSpeed:  0.048 },
  { emotion: 'Energetic',   axis: new THREE.Vector3(-0.35,  0.85,  0.40).normalize(), baseRadius: DISK_OUTER_RADIUS * 3.50, color: '#ff0080', angularSpeed:  0.041 },
  { emotion: 'Frantic',     axis: new THREE.Vector3( 0.65,  0.60,  0.46).normalize(), baseRadius: DISK_OUTER_RADIUS * 4.00, color: '#ff0000', angularSpeed: -0.044 },
  { emotion: 'Calm',        axis: new THREE.Vector3(-0.70,  0.50,  0.51).normalize(), baseRadius: DISK_OUTER_RADIUS * 4.50, color: '#00ffff', angularSpeed:  0.033 },
  { emotion: 'Contentment', axis: new THREE.Vector3( 0.70,  0.50, -0.51).normalize(), baseRadius: DISK_OUTER_RADIUS * 5.00, color: '#00ff88', angularSpeed:  0.030 },
  { emotion: 'Anxious/Sad', axis: new THREE.Vector3(-0.55,  0.60, -0.58).normalize(), baseRadius: DISK_OUTER_RADIUS * 5.50, color: '#448aff', angularSpeed: -0.035 },
  { emotion: 'Depression',  axis: new THREE.Vector3( 0.00,  0.30,  0.95).normalize(), baseRadius: DISK_OUTER_RADIUS * 6.00, color: '#6b46c1', angularSpeed: -0.028 },
];

/** Map from emotion name to its ring config + index. */
const ringByEmotion = new Map<EmotionName, { config: RingConfig; index: number }>();
RING_CONFIGS.forEach((config, index) => ringByEmotion.set(config.emotion, { config, index }));

/** Unknown emotions fall back to the Calm ring to keep rendering stable. */
const FALLBACK_RING = ringByEmotion.get('Calm')!;

export interface RingAssignment {
  ringIndex: number;
  indexInRing: number;
  ringLength: number;
  config: RingConfig;
}

/**
 * Bucket songs by primaryEmotion, sort each bucket by energy (descending)
 * so high-energy songs sit closer to the inner orbital radius of the ring.
 */
export function assignSongsToRings(
  songs: { id: string; primaryEmotion?: string; energy?: number }[]
): Map<string, RingAssignment> {
  const buckets = new Map<EmotionName, { id: string; energy: number }[]>();
  for (const config of RING_CONFIGS) buckets.set(config.emotion, []);

  for (const song of songs) {
    const emotion = (song.primaryEmotion as EmotionName | undefined);
    const bucket = (emotion && buckets.get(emotion)) || buckets.get('Calm')!;
    bucket.push({ id: song.id, energy: song.energy ?? 0.5 });
  }

  const assignments = new Map<string, RingAssignment>();
  for (const [emotion, bucket] of buckets.entries()) {
    bucket.sort((a, b) => b.energy - a.energy);
    const lookup = ringByEmotion.get(emotion) ?? FALLBACK_RING;
    bucket.forEach((entry, indexInRing) => {
      assignments.set(entry.id, {
        ringIndex: lookup.index,
        indexInRing,
        ringLength: bucket.length,
        config: lookup.config,
      });
    });
  }
  return assignments;
}

const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _out = new THREE.Vector3();

/**
 * Compute the world-space orbital position for a song at wall-clock time `t` (seconds).
 * Radius jitter spreads songs across ±18% of baseRadius via a golden-ratio sequence
 * so the distribution looks organic, not striped.
 */
export function computeRingOrbitPosition(
  assignment: RingAssignment,
  t: number,
  outTarget?: THREE.Vector3
): THREE.Vector3 {
  const { config, indexInRing, ringLength } = assignment;

  const golden = 0.6180339887;
  const radiusJitter = (((indexInRing * golden) % 1) * 2 - 1) * 0.18;
  const radius = config.baseRadius * (1 + radiusJitter);

  const basePhase = (indexInRing / Math.max(ringLength, 1)) * Math.PI * 2;
  const phaseJitter = ((indexInRing * 7 * golden) % 1) * 0.4;
  const theta = basePhase + phaseJitter + t * config.angularSpeed;

  const ref = Math.abs(config.axis.y) < 0.9
    ? _u.set(0, 1, 0)
    : _u.set(1, 0, 0);
  _u.crossVectors(config.axis, ref).normalize();
  _v.crossVectors(config.axis, _u).normalize();

  const target = outTarget ?? _out;
  target.set(0, 0, 0);
  target.addScaledVector(_u, Math.cos(theta) * radius);
  target.addScaledVector(_v, Math.sin(theta) * radius);
  return target;
}
