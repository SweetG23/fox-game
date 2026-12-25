export type GameScreen = 'title' | 'playing' | 'paused' | 'complete';

export type CameraMode = 'third' | 'first';

export type ContextVerb =
  | 'eat'
  | 'befriend'
  | 'rotate'
  | 'attune'
  | 'chime'
  | 'link'
  | 'kindle'
  | 'inspect'
  | 'enter'
  | 'sleep';

export type PuzzleKind =
  | 'starlight_beacons'
  | 'lunar_echo'
  | 'crystal_chimes'
  | 'constellation_rings'
  | 'spirit_lanterns';

export type SecretKind = 'lore_shrine' | 'golden_nectar' | 'mossy_alcove';

export interface PlacedSecret {
  id: string;
  kind: SecretKind;
  name: string;
  x: number;
  z: number;
  lore: string;
  energyRestore: number;
  discovered: boolean;
}

export type WispKind = 'forest_wisp';

export interface SpiritWisp {
  id: string;
  kind: WispKind;
  pairedBeaconIndex?: number;
  x: number;
  z: number;
  collected: boolean;
  delivered: boolean;
}

export type PropKind =
  // Stage 1 — Whispering Glade (Enchanted Earth Forest — massive trees)
  | 'ancient_tree'
  | 'moss_boulder'
  | 'forest_mushroom'
  | 'fern_bush'
  // Stage 2 — Silvermoon Hollow (Lunar Storm Sanctuary — massive columns & pyramids)
  | 'lunar_column'
  | 'lunar_pyramid'
  | 'moon_pebble_cairn'
  | 'lunar_crystal_tuft'
  // Stage 3 — Prismveil Mirage (Psychedelic Multi-Moon Realm — massive crystals & columns)
  | 'prism_crystal'
  | 'mirage_column'
  | 'nocturne_bulb'
  | 'star_reed_clump'
  // Stage 4 — Thermal Expanse (Heat Vision Realm — massive obsidian pyramids & basalt arches)
  | 'thermal_pyramid'
  | 'thermal_arch'
  | 'ember_vent'
  | 'solar_blossom'
  // Stage 5 — Elderwood Sanctuary (Ancient Twilight Realm — massive columns & pyramids)
  | 'sanctuary_column'
  | 'sanctuary_pyramid'
  | 'firefly_stump'
  | 'lantern_post';

export interface Vec2 {
  x: number;
  z: number;
}

export interface PlacedProp {
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  scale: number;
  rotation: number;
  radius: number;
}

export interface PlacedFood {
  id: string;
  name: string;
  x: number;
  z: number;
  energyRestore: number;
  eaten: boolean;
}

export interface PlacedClue {
  id: string;
  x: number;
  z: number;
  text: string;
  discovered: boolean;
}

export interface WaterPool {
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
  rotation: number;
}

export interface StarlightBeacon {
  id: string;
  index: number;
  puzzleKind: PuzzleKind;
  label: string;
  x: number;
  z: number;
  /** Exact yaw (radians, 0 = +Z) that aligns this beacon with its target. */
  targetYaw: number;
  /** Number of discrete stops (6 for starlight beacons, 4 for lunar phase dials). */
  stepCount: number;
  /** Current offset or phase index (0 = aligned for starlight_beacons; equals lunarTargetPhase for lunar_echo). */
  currentStep: number;
  /** Target moon phase (1=Crescent, 2=Half, 3=Full) for Stage 2 lunar_echo. */
  lunarTargetPhase?: number;
  /** Target position this node's beam/thread aims to reach. */
  targetPos: Vec2;
  /** Distance to targetPos. */
  targetDist: number;
  /** Whether this node has been awakened (lit) and can be interacted with. */
  active: boolean;
  aligned: boolean;
}

export interface CreaturePlacement {
  id: string;
  name: string;
  title: string;
  modelFile: string;
  spriteFile: string;
  portraitFile: string;
  x: number;
  z: number;
  accentColor: string;
  wisdom: string;
  befriended: boolean;
}

export interface StageLayout {
  stageIndex: number; // 0..4
  seed: number;
  arenaRadius: number;
  spawn: Vec2;
  spawnYaw: number;
  creature: CreaturePlacement;
  exitKind: 'portal' | 'den';
  exitPos: Vec2;
  puzzleKind: PuzzleKind;
  beacons: StarlightBeacon[];
  chimeSequence: number[];
  wisps: SpiritWisp[];
  puzzleSolved: boolean;
  portalActivated: boolean;
  props: PlacedProp[];
  foods: PlacedFood[];
  clues: PlacedClue[];
  secrets: PlacedSecret[];
  waterPools: WaterPool[];
  pathPoints: Vec2[];
  validated: boolean;
}

export interface BestiaryRecord {
  stageIndex: number;
  stageName: string;
  creatureId: string;
  creatureName: string;
  creatureTitle: string;
  portraitFile: string;
  wisdom: string;
  accentColor: string;
  isBonus?: boolean;
}

export interface ContextTarget {
  verb: ContextVerb;
  label: string;
  id: string;
  distance: number;
  x: number;
  z: number;
}

export interface GameStateSnapshot {
  screen: GameScreen;
  stageIndex: number;
  stageNumber: number;
  stageName: string;
  puzzleKind: PuzzleKind;
  score: number;
  lives: number;
  energy: number;
  maxEnergy: number;
  cameraMode: CameraMode;
  muted: boolean;
  paused: boolean;
  seed: number;
  player: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    speed: number;
    inWater: boolean;
  };
  creatureBefriended: boolean;
  bestiaryCount: number;
  activeVerb: ContextVerb | null;
  activeVerbLabel: string | null;
  layoutValidated: boolean;
  creaturePos: Vec2;
  exitPos: Vec2;
  exitKind: 'portal' | 'den';
  beaconsActive: number;
  beaconsAligned: number;
  beaconCount: number;
  puzzleSolved: boolean;
  portalActivated: boolean;
  arenaRadius: number;
  propCount: number;
  propKinds: string[];
  foodRemaining: number;
  secretsFound: number;
  secretCount: number;
  totalSecretsFound: number;
  totalSecretCount: number;
  bonusCreatureUnlocked: boolean;
  carryingWisp: boolean;
  constellationTimeLeft: number;
  audioContextState?: string;
  bgmStarted?: boolean;
  walkAudioMode?: 'dry' | 'water';
  hintActive?: boolean;
  hintTimeLeft?: number;
  hintTargetLabel?: string | null;
}

export interface GameHandle {
  state: GameStateSnapshot;
  sim(seconds: number): void;
  pause(): void;
  resume(): void;
  startGame(seed?: number): void;
  setCameraMode(mode: CameraMode): void;
  toggleMute(): boolean;
  performContextAction(): boolean;
  moveToTarget(target: 'creature' | 'exit' | 'food' | 'clue' | 'beacon' | 'wisp' | 'secret' | 'water'): void;
  goToStage(stageIndex: number): void;
  getBestiary(): BestiaryRecord[];
}

declare global {
  interface Window {
    game?: GameHandle;
  }
}
