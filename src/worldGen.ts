import { BIOMES } from './biomes';
import {
  PlacedClue,
  PlacedFood,
  PlacedProp,
  PlacedSecret,
  PropKind,
  PuzzleKind,
  SpiritWisp,
  StageLayout,
  StarlightBeacon,
  Vec2,
  WaterPool,
} from './types';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function compassDirection(from: Vec2, to: Vec2): string {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const angle = Math.atan2(dx, -dz); // 0 = North (-Z), PI/2 = East (+X)
  const deg = ((angle * 180) / Math.PI + 360) % 360;
  if (deg < 22.5 || deg >= 337.5) return 'northward';
  if (deg < 67.5) return 'northeast';
  if (deg < 112.5) return 'eastward';
  if (deg < 157.5) return 'southeast';
  if (deg < 202.5) return 'southward';
  if (deg < 247.5) return 'southwest';
  if (deg < 292.5) return 'westward';
  return 'northwest';
}

function puzzleNodeLabel(kind: PuzzleKind, idx: number): string {
  const roman = ['I', 'II', 'III', 'IV'][idx] ?? String(idx + 1);
  switch (kind) {
    case 'starlight_beacons':
      return `Starlight Beacon ${roman}`;
    case 'lunar_echo':
      return ['Crescent Pillar', 'Half-Moon Pillar', 'Full-Moon Pillar'][idx] ?? `Lunar Pillar ${roman}`;
    case 'crystal_chimes':
      return `Crystal Chime ${roman}`;
    case 'constellation_rings':
      return `Aether Ring ${roman}`;
    case 'spirit_lanterns':
      return `Spirit Lantern ${roman}`;
  }
}

export function isLargeLandmark(kind: PropKind): boolean {
  switch (kind) {
    case 'ancient_tree':
    case 'moss_boulder':
    case 'lunar_column':
    case 'lunar_pyramid':
    case 'prism_crystal':
    case 'mirage_column':
    case 'thermal_pyramid':
    case 'thermal_arch':
    case 'sanctuary_column':
    case 'sanctuary_pyramid':
      return true;
    default:
      return false;
  }
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

function propRadius(kind: PropKind, scale: number): number {
  switch (kind) {
    case 'ancient_tree':
      return 2.85 * scale;
    case 'moss_boulder':
      return 4.80 * scale;
    case 'lunar_column':
    case 'mirage_column':
    case 'sanctuary_column':
      return 2.55 * scale;
    case 'lunar_pyramid':
    case 'thermal_pyramid':
    case 'sanctuary_pyramid':
      return 5.15 * scale;
    case 'prism_crystal':
      return 3.15 * scale;
    case 'thermal_arch':
      return 4.35 * scale;
    case 'lantern_post':
      return 0.62 * scale;
    case 'forest_mushroom':
    case 'fern_bush':
    case 'moon_pebble_cairn':
    case 'lunar_crystal_tuft':
    case 'nocturne_bulb':
    case 'star_reed_clump':
    case 'ember_vent':
    case 'solar_blossom':
    case 'firefly_stump':
    default:
      return 0.96 * scale;
  }
}

/**
 * Returns one or more world-space 2D circle colliders matching the true visual
 * ground-level footprint of a prop (multi-lobe boulders, stepped pyramids, columns, crystal clusters, basalt arches).
 */
export function getPropColliders(prop: PlacedProp): CircleCollider[] {
  const s = prop.scale;
  const c = Math.cos(prop.rotation);
  const sn = Math.sin(prop.rotation);
  const toWorld = (lx: number, lz: number, r: number): CircleCollider => ({
    x: prop.x + lx * c + lz * sn,
    z: prop.z - lx * sn + lz * c,
    radius: r,
  });

  if (prop.kind === 'moss_boulder') {
    // Compound 3-lobe mossy granite formation matching mainBoulder + sideRockA + sideRockB
    return [
      toWorld(0, 0, 4.35 * s),
      toWorld(2.55 * s, 1.15 * s, 2.55 * s),
      toWorld(-2.45 * s, -1.25 * s, 2.20 * s),
    ];
  }

  if (prop.kind === 'thermal_arch') {
    // Two solid basalt arch pillars so the fox can pass cleanly beneath the archway span
    return [
      toWorld(-3.1 * s, 0, 1.55 * s),
      toWorld(3.1 * s, 0, 1.55 * s),
    ];
  }

  return [{ x: prop.x, z: prop.z, radius: prop.radius }];
}

/**
 * Iteratively resolves 2D circle collisions between the fox and all obstacles
 * (props, solid puzzle pedestals, den, unbefriended creature, and arena rim)
 * so the fox smoothly slides around obstacles without clipping through them.
 */
export function resolveFoxCollisions(
  x: number,
  z: number,
  layout: StageLayout,
  foxRadius = 0.78
): Vec2 {
  let nx = x;
  let nz = z;

  const pushFromCircle = (cx: number, cz: number, obsR: number) => {
    const dx = nx - cx;
    const dz = nz - cz;
    const minDist = obsR + foxRadius;
    const d2 = dx * dx + dz * dz;
    if (d2 < minDist * minDist) {
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = (minDist - d) / d;
        nx += dx * push;
        nz += dz * push;
      } else {
        nx += minDist;
      }
    }
  };

  for (let iter = 0; iter < 3; iter++) {
    for (const prop of layout.props) {
      // Quick broad-phase rejection using prop.radius + margin
      const broadR = prop.radius + foxRadius + 1.8;
      const bdx = nx - prop.x;
      const bdz = nz - prop.z;
      if (bdx * bdx + bdz * bdz > broadR * broadR) continue;

      const colliders = getPropColliders(prop);
      for (const col of colliders) {
        pushFromCircle(col.x, col.z, col.radius);
      }
    }

    if (layout.puzzleKind !== 'crystal_chimes' && layout.puzzleKind !== 'constellation_rings') {
      for (const b of layout.beacons) {
        pushFromCircle(b.x, b.z, 0.92);
      }
    }

    if (!layout.creature.befriended) {
      pushFromCircle(layout.creature.x, layout.creature.z, 1.05);
    }

    if (layout.exitKind === 'den') {
      pushFromCircle(layout.exitPos.x, layout.exitPos.z, 3.05);
    }

    const r = Math.hypot(nx, nz);
    const maxR = layout.arenaRadius - 2.6;
    if (r > maxR && r > 1e-6) {
      nx *= maxR / r;
      nz *= maxR / r;
    }
  }

  return { x: nx, z: nz };
}

interface LunarCrater {
  x: number;
  z: number;
  r: number;
  depth: number;
  rimH: number;
}

const craterCache = new Map<number, LunarCrater[]>();

function getLunarCraters(seed: number): LunarCrater[] {
  let list = craterCache.get(seed);
  if (list) return list;
  const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  list = [];
  for (let i = 0; i < 18; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = 10 + Math.sqrt(rng()) * 86;
    const r = 8 + rng() * 15;
    list.push({
      x: Math.cos(ang) * dist,
      z: Math.sin(ang) * dist,
      r,
      depth: 1.35 + rng() * 1.25,
      rimH: 0.95 + rng() * 0.95,
    });
  }
  craterCache.set(seed, list);
  return list;
}

/**
 * Distinct planetary terrain elevation for the expanded 236x236 realms.
 * Keeps Earth-normal gravity and smooth, gently traversable slopes everywhere.
 */
export function getTerrainHeight(x: number, z: number, stageIndex: number, seed: number): number {
  const phase = (seed % 997) * 0.013 + stageIndex * 1.91;
  const r = Math.hypot(x, z);
  const rimT = Math.max(0, Math.min(1, (r - 98) / 24));
  const rimLift = rimT * rimT * (3 - 2 * rimT) * 4.8;

  if (stageIndex === 0) {
    // Stage 1: Enchanted Earth Forest — sweeping mossy hills, sun-dappled glades & meandering brook valley
    const hills =
      Math.sin(x * 0.032 + phase) * Math.cos(z * 0.030 - phase * 0.7) * 2.05 +
      Math.sin((x + z * 0.75) * 0.022 + phase * 0.4) * 1.25;
    const valleyCurve = Math.sin(z * 0.028 + phase) * 26;
    const distValley = Math.abs(x - valleyCurve);
    const valleyDip = -1.35 * (1 - smoothstep(0, 19, distValley));
    const micro = Math.cos(x * 0.085 - z * 0.075 + phase) * 0.28;
    return hills + valleyDip + micro + rimLift;
  }

  if (stageIndex === 1) {
    // Stage 2: Moon — dramatic lunar impact craters (raised circular rims + deep basins) & fractured maria ridges
    let h =
      Math.sin(x * 0.022 + phase) * Math.cos(z * 0.026 + phase) * 1.15 +
      Math.cos((x - z) * 0.038 + phase * 0.5) * 0.65;
    const craters = getLunarCraters(seed);
    for (const c of craters) {
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < c.r * 1.55) {
        const u = d / c.r;
        if (u < 1.0) {
          const bowl = -c.depth * (1.0 - u * u);
          const rim = c.rimH * smoothstep(0.66, 1.0, u);
          h += bowl + rim;
        } else {
          const outer = c.rimH * (1.0 - smoothstep(1.0, 1.55, u));
          h += outer;
        }
      }
    }
    return h + rimLift;
  }

  if (stageIndex === 2) {
    // Stage 3: Starveil Nocturne (Night Realm) — dramatic terraced midnight plateaus & winding bioluminescent canyons
    const raw =
      Math.sin(x * 0.026 + phase) * Math.cos(z * 0.024 - phase * 0.5) * 2.45 +
      Math.cos((x * 0.6 - z) * 0.020 + phase) * 1.45;
    const stepSize = 1.45;
    const scaled = raw / stepSize;
    const fl = Math.floor(scaled);
    const frac = scaled - fl;
    const terraced = (fl + smoothstep(0.22, 0.78, frac)) * stepSize;
    const canyonX = Math.sin(z * 0.034 - phase * 0.8) * 30 + Math.cos(z * 0.018) * 12;
    const dCanyon = Math.abs(x - canyonX);
    const canyonDip = -1.95 * (1 - smoothstep(0, 16, dCanyon));
    const detail = Math.sin(x * 0.07 + z * 0.06) * 0.18;
    return terraced + canyonDip + detail + rimLift;
  }

  if (stageIndex === 3) {
    // Stage 4: Thermal Expanse (Heat Vision Realm) — concentric thermal caldera rings, spiral ridges & sunken vents
    const ang = Math.atan2(z, x);
    const calderaRings = Math.sin(r * 0.095 + phase) * 1.55;
    const spiralWave = Math.cos(r * 0.062 - ang * 3.0 + phase * 0.7) * 1.25;
    const basins =
      Math.cos(x * 0.036 - phase) * Math.sin(z * 0.036 + phase * 0.6) * 1.45 -
      1.1 * Math.exp(-((r - 38) * (r - 38)) / 340);
    const undulation = Math.sin((x + z) * 0.055 + phase) * 0.36;
    return calderaRings * 0.62 + spiralWave * 0.58 + basins + undulation + rimLift;
  }

  // Stage 5: Ancient Twilight Earth Forest — deep cathedral woodland ravines, terraced root-knolls & central glen
  const knolls =
    Math.sin(x * 0.028 + phase) * Math.sin(z * 0.028 - phase * 0.4) * 2.15 +
    Math.cos((x - z * 0.8) * 0.020 + phase) * 1.35;
  const centralGlen = -1.45 * Math.exp(-(r * r) / 950);
  const ravineZ = Math.cos(x * 0.030 + phase) * 26;
  const ravineDip = -1.35 * (1 - smoothstep(0, 15, Math.abs(z - ravineZ)));
  const micro = Math.sin(x * 0.09 + z * 0.08) * 0.24;
  return knolls + centralGlen + ravineDip + micro + rimLift;
}

/**
 * Checks whether a point is inside any shallow water pool (for sloshing audio).
 */
export function isPointInWater(x: number, z: number, pools: WaterPool[]): boolean {
  for (const p of pools) {
    const dx = x - p.x;
    const dz = z - p.z;
    const c = Math.cos(p.rotation);
    const s = Math.sin(p.rotation);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const nx = lx / p.radiusX;
    const nz = lz / p.radiusZ;
    if (nx * nx + nz * nz <= 1.0) return true;
  }
  return false;
}

/**
 * Grid-based BFS reachability validator.
 * Verifies that from spawn, the fox can reach the creature, the exit (portal/den),
 * all puzzle nodes, all wisps, all clues, all secrets, and all food items with zero dead ends.
 */
export function validateLayoutReachability(layout: StageLayout): {
  valid: boolean;
  unreachableIds: string[];
} {
  const arenaR = layout.arenaRadius;
  const cellSize = 2.4;
  const gridN = Math.ceil((arenaR * 2) / cellSize);
  const blocked = new Uint8Array(gridN * gridN);
  const clearance = 0.85;

  const toGrid = (x: number, z: number): [number, number] => {
    const gx = Math.floor((x + arenaR) / cellSize);
    const gz = Math.floor((z + arenaR) / cellSize);
    return [
      Math.max(0, Math.min(gridN - 1, gx)),
      Math.max(0, Math.min(gridN - 1, gz)),
    ];
  };

  const propColliderList: CircleCollider[] = [];
  for (const prop of layout.props) {
    propColliderList.push(...getPropColliders(prop));
  }
  if (layout.puzzleKind !== 'crystal_chimes' && layout.puzzleKind !== 'constellation_rings') {
    for (const b of layout.beacons) {
      propColliderList.push({ x: b.x, z: b.z, radius: 0.92 });
    }
  }
  if (layout.exitKind === 'den') {
    propColliderList.push({ x: layout.exitPos.x, z: layout.exitPos.z, radius: 3.05 });
  }

  for (let gz = 0; gz < gridN; gz++) {
    for (let gx = 0; gx < gridN; gx++) {
      const wx = -arenaR + (gx + 0.5) * cellSize;
      const wz = -arenaR + (gz + 0.5) * cellSize;
      if (Math.hypot(wx, wz) > arenaR - 3.0) {
        blocked[gz * gridN + gx] = 1;
        continue;
      }
      for (const col of propColliderList) {
        if (Math.hypot(wx - col.x, wz - col.z) < col.radius + clearance) {
          blocked[gz * gridN + gx] = 1;
          break;
        }
      }
    }
  }

  const [sx, sz] = toGrid(layout.spawn.x, layout.spawn.z);
  if (blocked[sz * gridN + sx]) {
    return { valid: false, unreachableIds: ['spawn'] };
  }

  const visited = new Uint8Array(gridN * gridN);
  const queue: number[] = [sz * gridN + sx];
  visited[sz * gridN + sx] = 1;
  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  while (head < queue.length) {
    const idx = queue[head++];
    const gx = idx % gridN;
    const gz = (idx - gx) / gridN;
    for (const [dx, dz] of dirs) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (nx < 0 || nx >= gridN || nz < 0 || nz >= gridN) continue;
      const nIdx = nz * gridN + nx;
      if (visited[nIdx] || blocked[nIdx]) continue;
      visited[nIdx] = 1;
      queue.push(nIdx);
    }
  }

  const isTargetReachable = (pt: Vec2, searchRadiusCells = 1): boolean => {
    const [tx, tz] = toGrid(pt.x, pt.z);
    for (let dz = -searchRadiusCells; dz <= searchRadiusCells; dz++) {
      for (let dx = -searchRadiusCells; dx <= searchRadiusCells; dx++) {
        const nx = tx + dx;
        const nz = tz + dz;
        if (nx >= 0 && nx < gridN && nz >= 0 && nz < gridN) {
          if (visited[nz * gridN + nx]) return true;
        }
      }
    }
    return false;
  };

  const unreachableIds: string[] = [];
  if (!isTargetReachable(layout.creature, 1)) unreachableIds.push(`creature:${layout.creature.id}`);
  if (!isTargetReachable(layout.exitPos, layout.exitKind === 'den' ? 2 : 1)) {
    unreachableIds.push(`exit:${layout.exitKind}`);
  }
  for (const b of layout.beacons) {
    if (!isTargetReachable(b, 1)) unreachableIds.push(`beacon:${b.id}`);
  }
  for (const w of layout.wisps) {
    if (!isTargetReachable(w, 1)) unreachableIds.push(`wisp:${w.id}`);
  }
  for (const f of layout.foods) {
    if (!isTargetReachable(f, 1)) unreachableIds.push(`food:${f.id}`);
  }
  for (const c of layout.clues) {
    if (!isTargetReachable(c, 1)) unreachableIds.push(`clue:${c.id}`);
  }
  for (const s of layout.secrets) {
    if (!isTargetReachable(s, 1)) unreachableIds.push(`secret:${s.id}`);
  }

  return { valid: unreachableIds.length === 0, unreachableIds };
}

/**
 * Generates an expanded (236x236), richly randomized, reachability-validated stage layout
 * so every new game produces a visibly distinct world layout across all five stages.
 */
export function generateStageLayout(stageIndex: number, playthroughSeed: number): StageLayout {
  const biome = BIOMES[stageIndex];
  const puzzleKind = biome.puzzleKind;
  const arenaRadius = 118;

  if (craterCache.size > 32) {
    craterCache.clear();
  }

  for (let attempt = 0; attempt < 32; attempt++) {
    const stageSeed = ((Math.imul(playthroughSeed ^ 0x5bd1e995, 2654435761)) ^ Math.imul(stageIndex + 1, 2246822519) ^ Math.imul(attempt + 1, 3266489917)) >>> 0;
    const rng = mulberry32(stageSeed);

    // Spawn anywhere around the full 360-degree outer realm, looking inward toward open sightline
    const spawnAngle = rng() * Math.PI * 2;
    const spawnDist = 66 + rng() * 28;
    const spawn: Vec2 = {
      x: Math.cos(spawnAngle) * spawnDist,
      z: Math.sin(spawnAngle) * spawnDist,
    };
    const spawnYaw = Math.atan2(-spawn.x, -spawn.z);

    // Exit (Portal Shrine in Stages 1-4, Woodland Den in Stage 5): varied far sector & depth
    const exitAngle = spawnAngle + Math.PI + (rng() - 0.5) * Math.PI * 1.15;
    const exitDist = 56 + rng() * 36;
    const exitPos: Vec2 = {
      x: Math.cos(exitAngle) * exitDist,
      z: Math.sin(exitAngle) * exitDist,
    };

    // Single mystical creature: tucked in a varied flanking/interior grove, crater, or basin
    const creatureSide = rng() < 0.5 ? 1 : -1;
    const creatureAngle = spawnAngle + creatureSide * (Math.PI * 0.36 + rng() * Math.PI * 0.72);
    const creatureDist = 42 + rng() * 50;
    const creaturePos: Vec2 = {
      x: Math.cos(creatureAngle) * creatureDist,
      z: Math.sin(creatureAngle) * creatureDist,
    };

    if (dist2(creaturePos, exitPos) < 52 || dist2(creaturePos, spawn) < 58) {
      continue;
    }

    // Puzzle nodes: choose varied spatial archetypes per new game so placement is genuinely different
    const beaconSide = rng() < 0.75 ? -creatureSide : creatureSide;
    let beaconPositions: Vec2[] = [];

    if (puzzleKind === 'crystal_chimes') {
      // Stage 3 (Musical Memory): 3 Prism Chimes in a varied clearing triangle anywhere in the realm
      const hubAng = rng() * Math.PI * 2;
      const hubRad = 22 + rng() * 52;
      const hubX = Math.cos(hubAng) * hubRad;
      const hubZ = Math.sin(hubAng) * hubRad;
      const triRot = rng() * Math.PI * 2;
      const triR = 10.5 + rng() * 4.5;
      beaconPositions = [0, 1, 2].map((ci) => {
        const a = triRot + (ci / 3) * Math.PI * 2;
        return { x: hubX + Math.cos(a) * triR, z: hubZ + Math.sin(a) * triR };
      });
    } else if (puzzleKind === 'constellation_rings') {
      // Stage 4: Sweeping 4-ring timed run arc (CW or CCW, varied radii & start quadrant, reachable within 30s)
      const arcDir = rng() < 0.5 ? 1 : -1;
      const startAng = spawnAngle + arcDir * (0.42 + rng() * 0.65);
      const sweep = arcDir * (1.25 + rng() * 0.95);
      beaconPositions = [0, 1, 2, 3].map((ri) => {
        const t = ri / 3;
        const ang = startAng + sweep * t + (rng() - 0.5) * 0.16;
        const rad = 28 + rng() * 42;
        return { x: Math.cos(ang) * rad, z: Math.sin(ang) * rad };
      });
      const totalArc =
        dist2(beaconPositions[0], beaconPositions[1]) +
        dist2(beaconPositions[1], beaconPositions[2]) +
        dist2(beaconPositions[2], beaconPositions[3]);
      if (totalArc > 165) continue;
    } else {
      const archetype = Math.floor(rng() * 3);
      if (archetype === 0) {
        // Archetype 0: Sweeping flank arc toward the exit
        const b0Ang = spawnAngle + beaconSide * (0.45 + rng() * 0.50);
        const b0Rad = 36 + rng() * 36;
        const b1Ang = exitAngle - beaconSide * (0.42 + rng() * 0.50);
        const b1Rad = 24 + rng() * 40;
        const toCenterFromExit = Math.atan2(-exitPos.z, -exitPos.x) + (rng() - 0.5) * 1.1;
        const b2DistFromExit = 26 + rng() * 20;
        beaconPositions = [
          { x: Math.cos(b0Ang) * b0Rad, z: Math.sin(b0Ang) * b0Rad },
          { x: Math.cos(b1Ang) * b1Rad, z: Math.sin(b1Ang) * b1Rad },
          {
            x: exitPos.x + Math.cos(toCenterFromExit) * b2DistFromExit,
            z: exitPos.z + Math.sin(toCenterFromExit) * b2DistFromExit,
          },
        ];
      } else if (archetype === 1) {
        // Archetype 1: Wide 3-quadrant triangle across the arena
        const baseAng = rng() * Math.PI * 2;
        beaconPositions = [0, 1, 2].map((bi) => {
          const ang = baseAng + (bi * Math.PI * 2) / 3 + (rng() - 0.5) * 0.45;
          const rad = 28 + rng() * 48;
          return { x: Math.cos(ang) * rad, z: Math.sin(ang) * rad };
        });
      } else {
        // Archetype 2: Central valley zigzag from spawn hemisphere toward exit hemisphere
        const dirX = exitPos.x - spawn.x;
        const dirZ = exitPos.z - spawn.z;
        const len = Math.max(1, Math.hypot(dirX, dirZ));
        const ux = dirX / len;
        const uz = dirZ / len;
        const px = -uz;
        const pz = ux;
        const zigSign = rng() < 0.5 ? 1 : -1;
        beaconPositions = [0.28, 0.54, 0.78].map((t, bi) => {
          const lateral = (bi % 2 === 0 ? zigSign : -zigSign) * (20 + rng() * 24);
          return {
            x: spawn.x + dirX * t + px * lateral + (rng() - 0.5) * 10,
            z: spawn.z + dirZ * t + pz * lateral + (rng() - 0.5) * 10,
          };
        });
      }
    }

    let invalidNodes = false;
    const minNodeSpacing = puzzleKind === 'crystal_chimes' ? 14 : 18;
    for (let i = 0; i < beaconPositions.length; i++) {
      const p = beaconPositions[i];
      if (
        dist2(p, spawn) < 24 ||
        dist2(p, creaturePos) < 22 ||
        dist2(p, exitPos) < 20 ||
        Math.hypot(p.x, p.z) > arenaRadius - 14
      ) {
        invalidNodes = true;
        break;
      }
      for (let j = i + 1; j < beaconPositions.length; j++) {
        if (dist2(p, beaconPositions[j]) < minNodeSpacing) {
          invalidNodes = true;
          break;
        }
      }
      if (invalidNodes) break;
    }
    if (invalidNodes) continue;

    // Stage 3 Musical Memory sequence: randomized permutation of [0, 1, 2]
    const chimePermutations = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    const chimeSequence: number[] =
      puzzleKind === 'crystal_chimes'
        ? [...chimePermutations[Math.floor(rng() * chimePermutations.length)]]
        : [0, 1, 2];

    const beaconTargets: Vec2[] =
      puzzleKind === 'spirit_lanterns' || puzzleKind === 'lunar_echo' || puzzleKind === 'crystal_chimes'
        ? beaconPositions.map(() => exitPos)
        : beaconPositions.map((_, idx) => beaconPositions[idx + 1] ?? exitPos);

    const stepCount =
      puzzleKind === 'starlight_beacons' ? 6 : puzzleKind === 'lunar_echo' ? 4 : 1;

    const beacons: StarlightBeacon[] = beaconPositions.map((pos, idx) => {
      const target = beaconTargets[idx];
      const dx = target.x - pos.x;
      const dz = target.z - pos.z;
      const targetYaw = Math.atan2(dx, dz);
      const targetDist = Math.hypot(dx, dz);

      let currentStep = 1;
      let lunarTargetPhase: number | undefined;
      if (puzzleKind === 'starlight_beacons') {
        currentStep = 1 + Math.floor(rng() * (stepCount - 2));
      } else if (puzzleKind === 'lunar_echo') {
        lunarTargetPhase = idx + 1;
        const wrongOffset = 1 + Math.floor(rng() * 3);
        currentStep = (lunarTargetPhase + wrongOffset) % 4;
      }

      return {
        id: `beacon_${stageIndex}_${idx}`,
        index: idx,
        puzzleKind,
        label: puzzleNodeLabel(puzzleKind, idx),
        x: pos.x,
        z: pos.z,
        targetYaw,
        stepCount,
        currentStep,
        lunarTargetPhase,
        targetPos: { x: target.x, z: target.z },
        targetDist,
        active: false,
        aligned: false,
      };
    });

    // Stage 5 ONLY: Golden Forest Wisps for the Wisp-Shepherd Hearth Kindling puzzle
    const wisps: SpiritWisp[] = [];
    if (puzzleKind === 'spirit_lanterns') {
      for (let wi = 0; wi < beacons.length; wi++) {
        const b = beacons[wi];
        let placedWisp: Vec2 | null = null;
        for (let t = 0; t < 32; t++) {
          const wAng = rng() * Math.PI * 2;
          const wDist = 14 + rng() * 18;
          const cand = { x: b.x + Math.cos(wAng) * wDist, z: b.z + Math.sin(wAng) * wDist };
          if (
            Math.hypot(cand.x, cand.z) < arenaRadius - 12 &&
            dist2(cand, spawn) > 16 &&
            dist2(cand, creaturePos) > 12 &&
            dist2(cand, exitPos) > 14 &&
            beacons.every((ob) => dist2(cand, ob) > 8.5) &&
            wisps.every((ow) => dist2(cand, ow) > 13)
          ) {
            placedWisp = cand;
            break;
          }
        }
        if (!placedWisp) {
          placedWisp = { x: b.x * 0.78, z: b.z * 0.78 };
        }
        wisps.push({
          id: `wisp_${stageIndex}_${wi}`,
          kind: 'forest_wisp',
          pairedBeaconIndex: wi,
          x: placedWisp.x,
          z: placedWisp.z,
          collected: false,
          delivered: false,
        });
      }
    }

    const wisdomIndex = Math.floor(rng() * biome.creature.wisdomPool.length);
    const wisdom = biome.creature.wisdomPool[wisdomIndex];
    const exitKind: 'portal' | 'den' = stageIndex === 4 ? 'den' : 'portal';

    // Organic footpath meandering into the heart of the realm
    const bRef = beaconPositions[Math.min(1, beaconPositions.length - 1)];
    const heart1: Vec2 = {
      x: spawn.x * 0.58 + (rng() - 0.5) * 26,
      z: spawn.z * 0.58 + (rng() - 0.5) * 26,
    };
    const heart2: Vec2 = {
      x: (rng() - 0.5) * 44,
      z: (rng() - 0.5) * 44,
    };
    const heart3: Vec2 = {
      x: bRef.x * 0.62 + (rng() - 0.5) * 22,
      z: bRef.z * 0.62 + (rng() - 0.5) * 22,
    };
    const pathPoints: Vec2[] = [spawn, heart1, heart2, heart3];

    // Water / magical liquid pools (3 to 5 scenic basins across varied quadrants)
    const waterPools: WaterPool[] = [];
    const targetPoolCount = 3 + Math.floor(rng() * 3);
    for (let pi = 0; pi < targetPoolCount * 6 && waterPools.length < targetPoolCount; pi++) {
      const pAng = rng() * Math.PI * 2;
      const pRad = 12 + Math.sqrt(rng()) * (arenaRadius - 30);
      const wx = Math.cos(pAng) * pRad;
      const wz = Math.sin(pAng) * pRad;
      const pt = { x: wx, z: wz };
      if (
        dist2(pt, spawn) > 15 &&
        dist2(pt, exitPos) > 15 &&
        dist2(pt, creaturePos) > 14 &&
        beacons.every((b) => dist2(pt, b) > 12) &&
        wisps.every((w) => dist2(pt, w) > 10) &&
        waterPools.every((op) => dist2(pt, op) > op.radiusX + 14) &&
        Math.hypot(wx, wz) < arenaRadius - 18
      ) {
        waterPools.push({
          x: wx,
          z: wz,
          radiusX: 5.5 + rng() * 4.8,
          radiusZ: 3.6 + rng() * 3.4,
          rotation: rng() * Math.PI,
        });
      }
    }

    // Secluded golden secret relic(s) placed freely across the full 360-degree realm
    const clues: PlacedClue[] = [];
    const secrets: PlacedSecret[] = [];
    for (let si = 0; si < biome.secrets.length; si++) {
      const spec = biome.secrets[si];
      let placed: Vec2 | null = null;
      for (let t = 0; t < 48; t++) {
        const sAng = rng() * Math.PI * 2;
        const sRad = 26 + rng() * 68;
        const cand = { x: Math.cos(sAng) * sRad, z: Math.sin(sAng) * sRad };
        if (
          Math.hypot(cand.x, cand.z) < arenaRadius - 14 &&
          dist2(cand, spawn) > 26 &&
          dist2(cand, creaturePos) > 18 &&
          dist2(cand, exitPos) > 20 &&
          beacons.every((b) => dist2(cand, b) > 14) &&
          wisps.every((w) => dist2(cand, w) > 12) &&
          secrets.every((os) => dist2(cand, os) > 18) &&
          !isPointInWater(cand.x, cand.z, waterPools)
        ) {
          placed = cand;
          break;
        }
      }
      if (!placed) {
        placed = { x: -creaturePos.x * 0.48, z: -creaturePos.z * 0.48 };
      }
      secrets.push({
        id: `secret_${stageIndex}_${si}`,
        kind: spec.kind,
        name: spec.name,
        x: placed.x,
        z: placed.z,
        lore: spec.lore,
        energyRestore: 25,
        discovered: false,
      });
    }

    // 7 to 10 natural foraging food clusters: mix of route-adjacent and freely scattered across all quadrants
    const foods: PlacedFood[] = [];
    const targetFoodCount = 7 + Math.floor(rng() * 4);
    const routeAnchors: Vec2[] = [
      { x: (spawn.x + heart1.x) * 0.5, z: (spawn.z + heart1.z) * 0.5 },
      { x: (heart2.x + creaturePos.x) * 0.52, z: (heart2.z + creaturePos.z) * 0.52 },
      { x: (beaconPositions[0].x + bRef.x) * 0.5, z: (beaconPositions[0].z + bRef.z) * 0.5 },
      { x: (beaconPositions[beaconPositions.length - 1].x + exitPos.x) * 0.5, z: (beaconPositions[beaconPositions.length - 1].z + exitPos.z) * 0.5 },
    ];

    const tryAddFood = (fx: number, fz: number): boolean => {
      const r = Math.hypot(fx, fz);
      if (r > arenaRadius - 12) return false;
      const pt = { x: fx, z: fz };
      if (
        dist2(pt, spawn) < 12 ||
        dist2(pt, exitPos) < 11 ||
        dist2(pt, creaturePos) < 10 ||
        beacons.some((b) => dist2(pt, b) < 8.5) ||
        wisps.some((w) => dist2(pt, w) < 7.5) ||
        secrets.some((s) => dist2(pt, s) < 8.5) ||
        foods.some((of) => dist2(pt, of) < 14) ||
        isPointInWater(fx, fz, waterPools)
      ) {
        return false;
      }
      const idx = foods.length;
      foods.push({
        id: `food_${stageIndex}_${idx}`,
        name: biome.foodNames[(idx + Math.floor(rng() * biome.foodNames.length)) % biome.foodNames.length],
        x: fx,
        z: fz,
        energyRestore: 34,
        eaten: false,
      });
      return true;
    };

    for (const a of routeAnchors) {
      for (let t = 0; t < 10; t++) {
        const jitterAng = rng() * Math.PI * 2;
        const jitterR = 5.0 + rng() * 14.0;
        if (tryAddFood(a.x + Math.cos(jitterAng) * jitterR, a.z + Math.sin(jitterAng) * jitterR)) {
          break;
        }
      }
    }
    for (let t = 0; t < 80 && foods.length < targetFoodCount; t++) {
      const ang = rng() * Math.PI * 2;
      const rad = 14 + Math.sqrt(rng()) * (arenaRadius - 28);
      tryAddFood(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }

    // Strictly 2 biome-unique massive landscape items + 2 biome-unique small landscape items
    const largeKinds: PropKind[] = [...biome.massiveProps];
    const smallKinds: PropKind[] = [...biome.smallProps];

    const props: PlacedProp[] = [];
    const targetPropCount = 78 + Math.floor(rng() * 24);
    const smallRatio = 0.32 + rng() * 0.16;
    let propTries = 0;

    const tryPlaceProp = (px: number, pz: number, kind: PropKind, scaleMin: number, scaleMax: number): boolean => {
      const pt = { x: px, z: pz };
      const isLarge = isLargeLandmark(kind);
      const sMin = isLarge ? Math.max(1.04, scaleMin * 1.05) : scaleMin;
      const sMax = isLarge ? Math.max(1.48, scaleMax * 1.08) : scaleMax;
      const scale = sMin + rng() * (sMax - sMin);
      const radius = propRadius(kind, scale);
      const rotation = rng() * Math.PI * 2;

      if (Math.hypot(px, pz) > arenaRadius - (radius + 6.0)) return false;

      const candidate: PlacedProp = {
        id: `prop_${stageIndex}_${props.length}`,
        kind,
        x: px,
        z: pz,
        scale,
        rotation,
        radius,
      };
      const cols = getPropColliders(candidate);

      const sightMid = {
        x: spawn.x * 0.84 + heart1.x * 0.16,
        z: spawn.z * 0.84 + heart1.z * 0.16,
      };

      for (const col of cols) {
        if (Math.hypot(col.x, col.z) > arenaRadius - (col.radius + 5.0)) return false;
        if (dist2(col, spawn) < col.radius + 9.4) return false;
        if (dist2(col, sightMid) < col.radius + 5.6) return false;
        if (dist2(col, creaturePos) < col.radius + 5.2) return false;
        if (dist2(col, exitPos) < col.radius + 6.4) return false;
        if (beacons.some((b) => dist2(col, b) < col.radius + 5.0)) return false;
        if (wisps.some((w) => dist2(col, w) < col.radius + 3.8)) return false;
        if (clues.some((c) => dist2(col, c) < col.radius + 3.6)) return false;
        if (secrets.some((s) => dist2(col, s) < col.radius + 4.0)) return false;
        if (foods.some((f) => dist2(col, f) < col.radius + 3.0)) return false;
        if (isPointInWater(col.x, col.z, waterPools)) return false;
      }

      const propPad = isLarge ? 3.2 : 2.0;
      if (props.some((o) => dist2(pt, o) < o.radius + radius + propPad)) return false;

      props.push(candidate);
      return true;
    };

    // Frame secluded creature glade, exit shrine/den, and puzzle nodes with varied massive landmarks
    const tallPool = largeKinds;
    for (const hub of [creaturePos, exitPos]) {
      const towardSpawn = Math.atan2(spawn.z - hub.z, spawn.x - hub.x);
      const frameCount = 5 + Math.floor(rng() * 4);
      const spread = Math.PI * (1.1 + rng() * 0.45);
      const startOff = (rng() - 0.5) * 0.35;
      for (let k = 0; k < frameCount; k++) {
        const frac = frameCount > 1 ? k / (frameCount - 1) : 0.5;
        const ang = towardSpawn - spread * 0.5 + frac * spread + startOff + (rng() - 0.5) * 0.18;
        const rad = 11.5 + rng() * 7.2;
        const kind = tallPool[Math.floor(rng() * tallPool.length)];
        tryPlaceProp(
          hub.x + Math.cos(ang) * rad,
          hub.z + Math.sin(ang) * rad,
          kind,
          1.02,
          1.48
        );
      }
    }

    // Shelter each puzzle node with varied massive landmarks
    for (let bi = 0; bi < beacons.length; bi++) {
      const b = beacons[bi];
      const towardCenter = Math.atan2(-b.z, -b.x);
      const shelterCount = 3 + Math.floor(rng() * 3);
      for (let k = 0; k < shelterCount; k++) {
        const frac = shelterCount > 1 ? k / (shelterCount - 1) : 0.5;
        const ang = towardCenter + Math.PI * (0.35 + rng() * 0.25) + frac * Math.PI * 1.15;
        const rad = 10.6 + rng() * 6.2;
        const kind = tallPool[Math.floor(rng() * tallPool.length)];
        tryPlaceProp(b.x + Math.cos(ang) * rad, b.z + Math.sin(ang) * rad, kind, 0.98, 1.44);
      }
    }

    // Create 3-6 organic grove / landmark clusters so each new game has distinct clearings and silhouettes
    const groveCount = 3 + Math.floor(rng() * 4);
    for (let gi = 0; gi < groveCount; gi++) {
      const gAng = rng() * Math.PI * 2;
      const gRad = 18 + Math.sqrt(rng()) * (arenaRadius - 36);
      const gx = Math.cos(gAng) * gRad;
      const gz = Math.sin(gAng) * gRad;
      const members = 4 + Math.floor(rng() * 4);
      for (let mi = 0; mi < members && props.length < targetPropCount; mi++) {
        const mAng = rng() * Math.PI * 2;
        const mRad = 4 + rng() * 18;
        const pickSmall = smallKinds.length > 0 && rng() < smallRatio;
        const pool = pickSmall ? smallKinds : tallPool;
        const kind = pool[Math.floor(rng() * pool.length)];
        tryPlaceProp(
          gx + Math.cos(mAng) * mRad,
          gz + Math.sin(mAng) * mRad,
          kind,
          pickSmall ? 0.88 : 0.96,
          pickSmall ? 1.38 : 1.54
        );
      }
    }

    // Scatter remaining massive landmarks and small understory items across the 236x236 world
    while (props.length < targetPropCount && propTries < 2200) {
      propTries++;
      const ang = rng() * Math.PI * 2;
      const rad = 6 + Math.sqrt(rng()) * (arenaRadius - 10);
      const px = Math.cos(ang) * rad;
      const pz = Math.sin(ang) * rad;
      const pickSmall = smallKinds.length > 0 && rng() < smallRatio;
      const pool = pickSmall ? smallKinds : tallPool;
      const kind = pool[Math.floor(rng() * pool.length)];
      tryPlaceProp(px, pz, kind, pickSmall ? 0.90 : 0.96, pickSmall ? 1.36 : 1.54);
    }

    const layout: StageLayout = {
      stageIndex,
      seed: stageSeed,
      arenaRadius,
      spawn,
      spawnYaw,
      creature: {
        id: biome.creature.id,
        name: biome.creature.name,
        title: biome.creature.title,
        modelFile: biome.creature.modelFile,
        spriteFile: biome.creature.spriteFile,
        portraitFile: biome.creature.portraitFile,
        x: creaturePos.x,
        z: creaturePos.z,
        accentColor: biome.creature.accentColor,
        wisdom,
        befriended: false,
      },
      exitKind,
      exitPos,
      puzzleKind,
      beacons,
      chimeSequence,
      wisps,
      puzzleSolved: false,
      portalActivated: false,
      props,
      foods,
      clues,
      secrets,
      waterPools,
      pathPoints,
      validated: false,
    };

    const check = validateLayoutReachability(layout);
    if (check.valid) {
      layout.validated = true;
      return layout;
    }
  }

  return generateStageLayoutFallback(stageIndex, playthroughSeed);
}

function generateStageLayoutFallback(stageIndex: number, playthroughSeed: number): StageLayout {
  const biome = BIOMES[stageIndex];
  const puzzleKind = biome.puzzleKind;
  const exitKind: 'portal' | 'den' = stageIndex === 4 ? 'den' : 'portal';
  const stageSeed = ((Math.imul(playthroughSeed ^ 0x27d4eb2d, 2654435761)) ^ Math.imul(stageIndex + 1, 7919)) >>> 0;
  const rng = mulberry32(stageSeed);
  const rot = rng() * Math.PI * 2;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const rotPt = (x: number, z: number): Vec2 => ({
    x: x * cosR - z * sinR,
    z: x * sinR + z * cosR,
  });

  const spawn = rotPt(0, 84);
  const spawnYaw = Math.atan2(-spawn.x, -spawn.z);
  const creaturePos = rotPt(-68, -16);
  const exitPos = rotPt(56, -74);
  const rawPositions =
    puzzleKind === 'constellation_rings'
      ? [
          { x: 42, z: 36 },
          { x: 34, z: 8 },
          { x: 30, z: -20 },
          { x: 42, z: -48 },
        ]
      : puzzleKind === 'crystal_chimes'
        ? [
            { x: 32, z: 12 },
            { x: 18, z: 2 },
            { x: 28, z: -6 },
          ]
        : [
            { x: 42, z: 36 },
            { x: 30, z: -12 },
            { x: 44, z: -48 },
          ];
  const positions = rawPositions.map((p) => rotPt(p.x, p.z));
  const targets =
    puzzleKind === 'spirit_lanterns' || puzzleKind === 'lunar_echo' || puzzleKind === 'crystal_chimes'
      ? positions.map(() => exitPos)
      : positions.map((_, idx) => positions[idx + 1] ?? exitPos);
  const stepCount = puzzleKind === 'starlight_beacons' ? 6 : puzzleKind === 'lunar_echo' ? 4 : 1;
  const beacons: StarlightBeacon[] = positions.map((pos, idx) => {
    const t = targets[idx];
    const lunarTargetPhase = puzzleKind === 'lunar_echo' ? idx + 1 : undefined;
    return {
      id: `beacon_${stageIndex}_${idx}`,
      index: idx,
      puzzleKind,
      label: puzzleNodeLabel(puzzleKind, idx),
      x: pos.x,
      z: pos.z,
      targetYaw: Math.atan2(t.x - pos.x, t.z - pos.z),
      stepCount,
      currentStep:
        puzzleKind === 'starlight_beacons'
          ? (idx % 3) + 1
          : puzzleKind === 'lunar_echo'
            ? ((idx + 2) % 4)
            : 1,
      lunarTargetPhase,
      targetPos: t,
      targetDist: Math.hypot(t.x - pos.x, t.z - pos.z),
      active: false,
      aligned: false,
    };
  });

  const wisps: SpiritWisp[] =
    puzzleKind === 'spirit_lanterns'
      ? beacons.slice(0, 3).map((b, idx) => {
          const offset = rotPt(-12, 9);
          return {
            id: `wisp_${stageIndex}_${idx}`,
            kind: 'forest_wisp' as const,
            pairedBeaconIndex: idx,
            x: b.x + offset.x,
            z: b.z + offset.z,
            collected: false,
            delivered: false,
          };
        })
      : [];

  const foods: PlacedFood[] = [
    rotPt(0, 48),
    rotPt(-34, 10),
    rotPt(32, -28),
    rotPt(-18, -46),
    rotPt(46, 8),
  ].map((pt, idx) => ({
    id: `food_${stageIndex}_${idx}`,
    name: biome.foodNames[idx % biome.foodNames.length],
    x: pt.x,
    z: pt.z,
    energyRestore: 34,
    eaten: false,
  }));

  const secrets: PlacedSecret[] = biome.secrets.map((spec, si) => {
    const pt = rotPt(-24 + si * 14, 34);
    return {
      id: `secret_${stageIndex}_${si}`,
      kind: spec.kind,
      name: spec.name,
      x: pt.x,
      z: pt.z,
      lore: spec.lore,
      energyRestore: 25,
      discovered: false,
    };
  });

  const poolPt = rotPt(10, 18);
  const waterPools: WaterPool[] = [{ x: poolPt.x, z: poolPt.z, radiusX: 6.5, radiusZ: 4.2, rotation: rot + 0.3 }];

  // Populate safe outer-ring props so even fallback feels lush and varied
  const props: PlacedProp[] = [];
  const allKinds = [...biome.massiveProps, ...biome.smallProps];
  for (let i = 0; i < 42; i++) {
    const ang = (i / 42) * Math.PI * 2 + rng() * 0.14;
    const rad = 96 + (i % 2) * 8;
    const pt = { x: Math.cos(ang) * rad, z: Math.sin(ang) * rad };
    const kind = allKinds[i % allKinds.length];
    const scale = 1.0 + rng() * 0.35;
    const radius = propRadius(kind, scale);
    if (
      dist2(pt, spawn) > radius + 12 &&
      dist2(pt, creaturePos) > radius + 8 &&
      dist2(pt, exitPos) > radius + 10 &&
      beacons.every((b) => dist2(pt, b) > radius + 8)
    ) {
      props.push({
        id: `prop_${stageIndex}_${props.length}`,
        kind,
        x: pt.x,
        z: pt.z,
        scale,
        rotation: rng() * Math.PI * 2,
        radius,
      });
    }
  }

  return {
    stageIndex,
    seed: stageSeed,
    arenaRadius: 118,
    spawn,
    spawnYaw,
    creature: {
      id: biome.creature.id,
      name: biome.creature.name,
      title: biome.creature.title,
      modelFile: biome.creature.modelFile,
      spriteFile: biome.creature.spriteFile,
      portraitFile: biome.creature.portraitFile,
      x: creaturePos.x,
      z: creaturePos.z,
      accentColor: biome.creature.accentColor,
      wisdom: biome.creature.wisdomPool[Math.floor(rng() * biome.creature.wisdomPool.length)],
      befriended: false,
    },
    exitKind,
    exitPos,
    puzzleKind,
    beacons,
    chimeSequence: [1, 0, 2],
    wisps,
    puzzleSolved: false,
    portalActivated: false,
    props,
    foods,
    clues: [],
    secrets,
    waterPools,
    pathPoints: [spawn, rotPt(0, 36), rotPt(6, -6)],
    validated: true,
  };
}
