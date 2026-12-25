import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { BIOMES, BiomeSpec } from './biomes';
import { PlacedProp, PropKind, PuzzleKind, StageLayout, StarlightBeacon } from './types';
import { getTerrainHeight } from './worldGen';

export function getBeaconEmitterHeight(kind: PuzzleKind): number {
  switch (kind) {
    case 'starlight_beacons':
      return 1.88;
    case 'lunar_echo':
      return 2.02;
    case 'crystal_chimes':
      return 1.55;
    case 'constellation_rings':
      return 1.78;
    case 'spirit_lanterns':
      return 1.75;
  }
}

export function getExitAnchorHeight(exitKind: 'portal' | 'den'): number {
  return exitKind === 'portal' ? 2.15 : 1.15;
}

export interface FoxRig {
  root: THREE.Group;
  body: THREE.Object3D | null;
  head: THREE.Object3D | null;
  jaw: THREE.Object3D | null;
  tail: THREE.Object3D | null;
  carriedWisp: THREE.Group;
  carriedWispMat: THREE.MeshStandardMaterial;
  legs: {
    fl: THREE.Object3D | null;
    fr: THREE.Object3D | null;
    bl: THREE.Object3D | null;
    br: THREE.Object3D | null;
  };
}

export interface BuiltBeacon {
  data: StarlightBeacon;
  root: THREE.Group;
  head: THREE.Object3D | null;
  headEmissiveMats: THREE.MeshStandardMaterial[];
  lunarPhaseMeshes: THREE.Object3D[];
  beamGroup: THREE.Group;
  beamCore: THREE.Mesh;
  beamHalo: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  currentVisualYaw: number;
}

export interface LightningBoltVisual {
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  impactMesh: THREE.Mesh;
}

export interface BuiltStageScene {
  group: THREE.Group;
  groundMesh: THREE.Mesh;
  creatureGroup: THREE.Group;
  creatureSpriteMesh: THREE.Mesh;
  creatureShaderMat: THREE.ShaderMaterial;
  creatureBaseHeight: number;
  creatureAmbientMotes: THREE.Points;
  creatureWings: THREE.Object3D[];
  creatureBurst: THREE.Points;
  creatureBurstVelocities: Float32Array;
  creatureBurstSparkles: THREE.Points;
  creatureSparkleVelocities: Float32Array;
  creatureVanishPoint: THREE.Mesh;
  creatureVanishPointMat: THREE.ShaderMaterial;
  exitGroup: THREE.Group;
  portalArchGroup: THREE.Group | null;
  portalVortexMat: THREE.ShaderMaterial | null;
  shrineRingMat: THREE.MeshBasicMaterial | null;
  beacons: BuiltBeacon[];
  wispMeshes: Map<string, THREE.Group>;
  waterShaderMat: THREE.ShaderMaterial;
  foodMeshes: Map<string, THREE.Group>;
  clueMeshes: Map<string, THREE.Group>;
  secretMeshes: Map<string, THREE.Group>;
  mistPlanes: THREE.Mesh[];
  godRayMat: THREE.ShaderMaterial | null;
  lightningBolts: LightningBoltVisual[];
  ambientFireflies: THREE.Points | null;
  dispose: () => void;
}

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function createFoliagePbrMaps(): { normalMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 256;
  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = '#505050';
  hCtx.fillRect(0, 0, size, size);

  // Deterministic overlapping organic leaf clusters for heightfield
  let s = 0x4f1bbcdc;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  for (let i = 0; i < 420; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 6 + rand() * 14;
    const ry = rx * (0.42 + rand() * 0.32);
    const ang = rand() * Math.PI * 2;
    const bright = Math.floor(110 + rand() * 135);

    // Tile across edges for seamless wrapping
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px < -rx * 2 || px > size + rx * 2 || py < -rx * 2 || py > size + rx * 2) continue;
        hCtx.save();
        hCtx.translate(px, py);
        hCtx.rotate(ang);
        const grad = hCtx.createRadialGradient(0, 0, 1, 0, 0, rx);
        grad.addColorStop(0, `rgb(${bright},${bright},${bright})`);
        grad.addColorStop(0.7, `rgb(${Math.floor(bright * 0.72)},${Math.floor(bright * 0.72)},${Math.floor(bright * 0.72)})`);
        grad.addColorStop(1, 'rgba(40,40,40,0)');
        hCtx.fillStyle = grad;
        hCtx.beginPath();
        hCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        hCtx.fill();
        hCtx.restore();
      }
    }
  }

  const hData = hCtx.getImageData(0, 0, size, size).data;

  // Convert heightfield to tangent-space normal map + roughness map
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const sampleH = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return hData[(wy * size + wx) * 4] / 255;
  };

  const strength = 3.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = sampleH(x - 1, y);
      const hR = sampleH(x + 1, y);
      const hU = sampleH(x, y - 1);
      const hD = sampleH(x, y + 1);
      const hC = sampleH(x, y);

      const dx = (hL - hR) * strength;
      const dy = (hU - hD) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      nImg.data[idx + 0] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      // Leaves slightly glossier on top ridges, rougher in crevices
      const rough = Math.round((0.92 - hC * 0.34) * 255);
      rImg.data[idx + 0] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  for (const t of [normalMap, roughnessMap]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
    t.anisotropy = 4;
  }
  return { normalMap, roughnessMap };
}

function createWaterTextures(): { normalMap: THREE.CanvasTexture; alphaMap: THREE.CanvasTexture } {
  const size = 256;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const waveH = (u: number, v: number) => {
    const t = Math.PI * 2;
    return (
      Math.sin((u * 3 + v * 2) * t) * 0.28 +
      Math.cos((u * 5 - v * 4) * t) * 0.22 +
      Math.sin((u * 8 + v * 7) * t) * 0.14 +
      Math.cos((u * 13 - v * 11) * t) * 0.08 +
      Math.sin((u * 2 - v * 6) * t) * 0.18
    );
  };

  const eps = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dhdx = (waveH(u + eps, v) - waveH(u - eps, v)) * 1.45;
      const dhdy = (waveH(u, v + eps) - waveH(u, v - eps)) * 1.45;
      const invLen = 1 / Math.hypot(-dhdx, -dhdy, 1);
      const idx = (y * size + x) * 4;
      nImg.data[idx + 0] = Math.round((-dhdx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dhdy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(3.5, 3.5);
  normalMap.anisotropy = 4;

  // Soft circular shoreline fade alpha map
  const aCanvas = document.createElement('canvas');
  aCanvas.width = 256;
  aCanvas.height = 256;
  const aCtx = aCanvas.getContext('2d')!;
  const grad = aCtx.createRadialGradient(128, 128, 72, 128, 128, 126);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.72, '#efefef');
  grad.addColorStop(0.90, '#787878');
  grad.addColorStop(1.0, '#000000');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, 0, 256, 256);

  const alphaMap = new THREE.CanvasTexture(aCanvas);
  alphaMap.wrapS = THREE.ClampToEdgeWrapping;
  alphaMap.wrapT = THREE.ClampToEdgeWrapping;

  return { normalMap, alphaMap };
}

function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.22)');
  g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFurBrushstrokeMaps(): {
  normalMap: THREE.CanvasTexture;
  detailMap: THREE.CanvasTexture;
} {
  const size = 256;
  const hCanvas = document.createElement('canvas');
  hCanvas.width = size;
  hCanvas.height = size;
  const hCtx = hCanvas.getContext('2d')!;
  hCtx.fillStyle = '#7e7e7e';
  hCtx.fillRect(0, 0, size, size);

  const dCanvas = document.createElement('canvas');
  dCanvas.width = size;
  dCanvas.height = size;
  const dCtx = dCanvas.getContext('2d')!;
  dCtx.fillStyle = '#f2efea';
  dCtx.fillRect(0, 0, size, size);

  let s = 0x7a2f19d3;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Seamless directional fine fur brushstrokes flowing horizontally along U
  for (let i = 0; i < 1600; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const len = 10 + rand() * 24;
    const thick = 0.9 + rand() * 1.9;
    const ang = (rand() - 0.5) * 0.22;
    const bright = Math.floor(85 + rand() * 160);
    const tone = Math.floor(214 + rand() * 41);

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = cx + ox;
        const py = cy + oy;
        if (px < -len || px > size + len || py < -len || py > size + len) continue;
        hCtx.save();
        hCtx.translate(px, py);
        hCtx.rotate(ang);
        hCtx.fillStyle = `rgba(${bright},${bright},${bright},0.48)`;
        hCtx.beginPath();
        hCtx.ellipse(0, 0, len * 0.5, thick, 0, 0, Math.PI * 2);
        hCtx.fill();
        hCtx.restore();

        dCtx.save();
        dCtx.translate(px, py);
        dCtx.rotate(ang);
        dCtx.fillStyle = `rgba(${tone},${Math.max(200, tone - 3)},${Math.max(194, tone - 7)},0.28)`;
        dCtx.beginPath();
        dCtx.ellipse(0, 0, len * 0.5, thick * 0.9, 0, 0, Math.PI * 2);
        dCtx.fill();
        dCtx.restore();
      }
    }
  }

  const hData = hCtx.getImageData(0, 0, size, size).data;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const sampleH = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return hData[(wy * size + wx) * 4] / 255;
  };

  const strength = 2.4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (sampleH(x - 1, y) - sampleH(x + 1, y)) * strength;
      const dy = (sampleH(x, y - 1) - sampleH(x, y + 1)) * strength;
      const invLen = 1.0 / Math.hypot(dx, dy, 1.0);
      const idx = (y * size + x) * 4;
      nImg.data[idx + 0] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(nCanvas);
  const detailMap = new THREE.CanvasTexture(dCanvas);
  detailMap.colorSpace = THREE.SRGBColorSpace;
  for (const t of [normalMap, detailMap]) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(2.4, 2.4);
    t.anisotropy = 4;
  }
  return { normalMap, detailMap };
}

export class AssetLibrary {
  private loader = new GLTFLoader();
  private texLoader = new THREE.TextureLoader();
  private cache = new Map<string, THREE.Group>();
  private creatureTextures = new Map<string, THREE.Texture>();
  public textures!: {
    ground: PbrTextureSet;
    lunarGround: THREE.Texture;
    crystalGround: THREE.Texture;
    astralGround: THREE.Texture;
    bark: PbrTextureSet;
    stone: PbrTextureSet;
    foliageNormal: THREE.CanvasTexture;
    foliageRoughness: THREE.CanvasTexture;
    waterNormal: THREE.CanvasTexture;
    waterAlpha: THREE.CanvasTexture;
    softGlow: THREE.CanvasTexture;
    furNormal: THREE.CanvasTexture;
    furDetail: THREE.CanvasTexture;
  };

  private async loadPbrSet(stem: string, repeatX: number, repeatY: number): Promise<PbrTextureSet> {
    const [map, normalMap, roughnessMap] = await Promise.all([
      this.texLoader.loadAsync(`assets/textures/${stem}.png`),
      this.texLoader.loadAsync(`assets/textures/${stem}_normal.png`),
      this.texLoader.loadAsync(`assets/textures/${stem}_roughness.png`),
    ]);

    map.colorSpace = THREE.SRGBColorSpace;
    for (const t of [map, normalMap, roughnessMap]) {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, repeatY);
      t.anisotropy = 8;
    }
    return { map, normalMap, roughnessMap };
  }

  private async loadColorTexture(path: string, repeatX: number, repeatY: number): Promise<THREE.Texture> {
    const tex = await this.texLoader.loadAsync(path);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    return tex;
  }

  public async preloadAll(): Promise<void> {
    const modelPaths = [
      'assets/models/fox.glb',
      'assets/models/fox_den.glb',
      'assets/models/starlight_beacon.glb',
      'assets/models/prop_gnarled_tree.glb',
      'assets/models/prop_glow_mushroom_grove.glb',
      'assets/models/prop_ruin_arch.glb',
    ];

    const creatureSpritePaths = [
      'assets/creatures/fairy.png',
      'assets/creatures/owl.png',
      'assets/creatures/dragon.png',
      'assets/creatures/deer.png',
      'assets/creatures/sprite.png',
    ];

    const foliage = createFoliagePbrMaps();
    const water = createWaterTextures();
    const softGlow = createSoftGlowTexture();
    const furMaps = createFurBrushstrokeMaps();

    const [, , ground, lunarGround, crystalGround, astralGround, bark, stone] = await Promise.all([
      Promise.all(
        modelPaths.map(async (p) => {
          const gltf = await this.loader.loadAsync(p);
          gltf.scene.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
              if (obj.material instanceof THREE.MeshStandardMaterial) {
                obj.material.envMapIntensity = Math.min(obj.material.envMapIntensity, 0.30);
              }
            }
          });
          this.cache.set(p, gltf.scene);
        })
      ),
      Promise.all(
        creatureSpritePaths.map(async (p) => {
          const tex = await this.texLoader.loadAsync(p);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.anisotropy = 8;
          this.creatureTextures.set(p, tex);
        })
      ),
      this.loadPbrSet('moss_ground', 18, 18),
      this.loadColorTexture('assets/textures/lunar_ground.png', 16, 16),
      this.loadColorTexture('assets/textures/crystal_ground.png', 16, 16),
      this.loadColorTexture('assets/textures/astral_ground.png', 16, 16),
      this.loadPbrSet('ancient_bark', 2, 3),
      this.loadPbrSet('mossy_stone', 2, 2),
    ]);

    this.textures = {
      ground,
      lunarGround,
      crystalGround,
      astralGround,
      bark,
      stone,
      foliageNormal: foliage.normalMap,
      foliageRoughness: foliage.roughnessMap,
      waterNormal: water.normalMap,
      waterAlpha: water.alphaMap,
      softGlow,
      furNormal: furMaps.normalMap,
      furDetail: furMaps.detailMap,
    };

    // Painterly storybook velvet-fur shading on the fox (matching title card fox)
    const foxScene = this.cache.get('assets/models/fox.glb');
    if (foxScene) {
      foxScene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          if (m.name.includes('FoxFur')) {
            m.map = furMaps.detailMap;
            m.normalMap = furMaps.normalMap;
            m.normalScale.set(0.55, 0.55);
            m.roughness = 0.86;
            m.metalness = 0.0;
            m.envMapIntensity = 0.28;
            m.customProgramCacheKey = () => 'fox_painterly_fur_v1';
            m.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader.replace(
                '#include <dithering_fragment>',
                `
                  vec3 fN = normalize( vNormal );
                  vec3 fV = normalize( vViewPosition );
                  float fNdotV = clamp( dot( fN, fV ), 0.0, 1.0 );
                  float fRim = pow( 1.0 - fNdotV, 2.5 );
                  float fUp = clamp( fN.y * 0.5 + 0.5, 0.0, 1.0 );
                  vec3 warmRim = vec3( 0.96, 0.68, 0.38 );
                  vec3 coolRim = vec3( 0.42, 0.82, 0.80 );
                  vec3 furSheen = mix( coolRim, warmRim, fUp );
                  outgoingLight += diffuseColor.rgb * 0.10 + furSheen * fRim * ( 0.18 + 0.16 * diffuseColor.rgb );
                  #include <dithering_fragment>
                `
              );
            };
            m.needsUpdate = true;
          }
        }
      });
    }

    // Painterly storybook fantasy bark & foliage treatment on gnarled trees
    const treeScene = this.cache.get('assets/models/prop_gnarled_tree.glb');
    if (treeScene) {
      treeScene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          if (m.name.includes('TreeBark')) {
            m.map = bark.map;
            m.normalMap = bark.normalMap;
            m.normalScale.set(0.62, 0.62);
            m.roughnessMap = null;
            m.roughness = 0.94;
            m.metalness = 0.0;
            m.envMapIntensity = 0.20;
            m.color.set('#f5eadc');
            m.needsUpdate = true;
          } else if (m.name.includes('TreeLeaf')) {
            m.normalMap = foliage.normalMap;
            m.normalScale.set(0.42, 0.42);
            m.roughnessMap = null;
            m.roughness = 0.90;
            m.metalness = 0.0;
            m.envMapIntensity = 0.20;
            m.needsUpdate = true;
          }
        }
      });
    }

    // Soften ruin arch stonework for a matte storybook fantasy look
    const archScene = this.cache.get('assets/models/prop_ruin_arch.glb');
    if (archScene) {
      archScene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial && !m.name.includes('Rune')) {
            m.normalMap = stone.normalMap;
            m.normalScale.set(0.62, 0.62);
            m.roughnessMap = null;
            m.roughness = 0.90;
            m.metalness = 0.02;
            m.envMapIntensity = 0.22;
            m.needsUpdate = true;
          }
        }
      });
    }
    // Rich tactile normal maps on the sculpted earthy woodland fox den
    const denScene = this.cache.get('assets/models/fox_den.glb');
    if (denScene) {
      denScene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          if (m.name.includes('DenEarth')) {
            m.normalMap = ground.normalMap;
            m.normalScale.set(0.88, 0.88);
            m.roughness = 0.96;
            m.metalness = 0.0;
            m.envMapIntensity = 0.14;
            m.needsUpdate = true;
          } else if (m.name.includes('DenMoss')) {
            m.normalMap = ground.normalMap;
            m.normalScale.set(0.72, 0.72);
            m.roughness = 0.95;
            m.metalness = 0.0;
            m.envMapIntensity = 0.14;
            m.needsUpdate = true;
          } else if (m.name.includes('DenStone')) {
            m.normalMap = stone.normalMap;
            m.normalScale.set(0.82, 0.82);
            m.roughness = 0.92;
            m.envMapIntensity = 0.16;
            m.needsUpdate = true;
          } else if (m.name.includes('DenWood')) {
            m.normalMap = bark.normalMap;
            m.normalScale.set(0.82, 0.82);
            m.roughness = 0.93;
            m.envMapIntensity = 0.15;
            m.needsUpdate = true;
          }
        }
      });
    }
  }

  public getCreatureTexture(path: string): THREE.Texture | null {
    return this.creatureTextures.get(path) ?? null;
  }

  public cloneModel(path: string): THREE.Group {
    const orig = this.cache.get(path);
    if (!orig) return new THREE.Group();
    return orig.clone(true);
  }

  public buildFoxRig(): FoxRig {
    const root = new THREE.Group();
    const model = this.cloneModel('assets/models/fox.glb');
    const box = new THREE.Box3().setFromObject(model);
    model.position.x -= (box.min.x + box.max.x) * 0.5;
    model.position.y -= box.min.y;
    root.add(model);

    // Grounded soft contact shadow blob beneath fox
    const shadowGeo = new THREE.PlaneGeometry(1.42, 1.98);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      uniforms: { uOpacity: { value: 0.44 } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float d = length((vUv - 0.5) * 2.0);
          float alpha = (1.0 - smoothstep(0.16, 1.0, d)) * uOpacity;
          gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
        }
      `,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.y = 0.04;
    root.add(shadowMesh);

    // Orbiting carried wisp indicator (Stage 5 Golden Forest Wisp) — subtle subdued glow
    const carriedWisp = new THREE.Group();
    const carriedWispMat = new THREE.MeshStandardMaterial({
      color: '#f2dea0',
      emissive: new THREE.Color('#d99b38'),
      emissiveIntensity: 0.55,
      roughness: 0.24,
    });
    const wispCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 14, 12),
      carriedWispMat
    );
    carriedWisp.add(wispCore);
    carriedWisp.position.set(0.65, 1.35, 0.25);
    carriedWisp.visible = false;
    root.add(carriedWisp);

    return {
      root,
      body: model.getObjectByName('FoxBody') ?? null,
      head: model.getObjectByName('FoxHead') ?? null,
      jaw: model.getObjectByName('FoxJaw') ?? null,
      tail: model.getObjectByName('FoxTail') ?? null,
      carriedWisp,
      carriedWispMat,
      legs: {
        fl: model.getObjectByName('Leg_FL') ?? null,
        fr: model.getObjectByName('Leg_FR') ?? null,
        bl: model.getObjectByName('Leg_BL') ?? null,
        br: model.getObjectByName('Leg_BR') ?? null,
      },
    };
  }
}

export function createSkyDome(): {
  mesh: THREE.Mesh;
  uniforms: {
    uZenith: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uGround: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uAuroraColor: { value: THREE.Color };
    uTime: { value: number };
    uStarIntensity: { value: number };
    uStageIndex: { value: number };
    uLightningFlash: { value: number };
  };
} {
  const uniforms = {
    uZenith: { value: new THREE.Color('#0f2c52') },
    uHorizon: { value: new THREE.Color('#7ad4bd') },
    uGround: { value: new THREE.Color('#1b3b2c') },
    uSunColor: { value: new THREE.Color('#ffe09e') },
    uAuroraColor: { value: new THREE.Color('#7af7e0') },
    uTime: { value: 0 },
    uStarIntensity: { value: 0.75 },
    uStageIndex: { value: 0 },
    uLightningFlash: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uHorizon;
      uniform vec3 uGround;
      uniform vec3 uSunColor;
      uniform vec3 uAuroraColor;
      uniform float uTime;
      uniform float uStarIntensity;
      uniform float uStageIndex;
      uniform float uLightningFlash;
      varying vec3 vWorldDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float hash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash2(i);
        float b = hash2(i + vec2(1.0, 0.0));
        float c = hash2(i + vec2(0.0, 1.0));
        float d = hash2(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = p * 2.04 + vec2(13.2, 7.8);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, -1.0, 1.0);
        vec3 col = h >= 0.0
          ? mix(uHorizon, uZenith, pow(max(h, 1e-4), 0.44))
          : mix(uHorizon, uGround, pow(max(-h, 1e-4), 0.42));

        // Subtle atmospheric horizon band (subdued, no harsh glare)
        float horizonBand = exp(-abs(h - 0.03) * 9.0);
        col += mix(uHorizon, uSunColor, 0.40) * horizonBand * 0.13;

        // Soft atmospheric sun/moon glow + delicate crepuscular shafts
        vec3 sunDir = normalize(vec3(0.46, 0.32, 0.38));
        float sunDot = max(dot(d, sunDir), 0.0);
        col += uSunColor * pow(sunDot, 7.0) * 0.18;
        col += uSunColor * smoothstep(0.992, 0.9985, sunDot) * 0.44;

        if (h > -0.02) {
          vec3 rayRel = normalize(d - sunDir * dot(d, sunDir) + vec3(1e-4));
          float rayAng = atan(rayRel.y, rayRel.x + rayRel.z);
          float shafts = pow(0.5 + 0.5 * sin(rayAng * 14.0 + uTime * 0.12), 3.0)
            * (0.65 + 0.35 * sin(rayAng * 6.0 - uTime * 0.07));
          float rayMask = pow(sunDot, 2.2) * smoothstep(-0.02, 0.14, h) * (1.0 - smoothstep(0.55, 0.92, h));
          col += uSunColor * shafts * rayMask * 0.11;
        }

        // Bizarre Psychedelic Swirling Iridescent Sky for Stage 3 (Prismveil Mirage)
        if (uStageIndex > 1.5 && uStageIndex < 2.5 && h > -0.10) {
          float azP = atan(d.z, d.x);
          vec2 pUv = vec2(azP * 2.4, h * 4.2);
          float wA = fbm(pUv + vec2(uTime * 0.06, -uTime * 0.04));
          float wB = fbm(pUv * 1.7 + vec2(wA * 2.8 - uTime * 0.05, wA * 2.2 + uTime * 0.07));
          float swirl = sin(azP * 5.0 + wB * 7.6 + h * 7.0 - uTime * 0.32) * 0.5 + 0.5;
          float ripple = cos(h * 12.0 - wA * 6.8 + azP * 2.5 + uTime * 0.24) * 0.5 + 0.5;
          vec3 psyA = vec3(0.68, 0.18, 0.64); // psychedelic magenta-violet
          vec3 psyB = vec3(0.12, 0.68, 0.62); // electric teal
          vec3 psyC = vec3(0.82, 0.56, 0.16); // surreal saffron-amber
          vec3 psyD = vec3(0.36, 0.16, 0.74); // deep cosmic indigo
          vec3 psyCol = mix(mix(psyD, psyA, swirl), mix(psyB, psyC, ripple), smoothstep(0.22, 0.78, wB));
          float skyMask = smoothstep(-0.08, 0.10, h);
          col = mix(col, psyCol, skyMask * 0.78);
        }

        // Painterly aurora / cosmic nebula curtains
        if (h > 0.04) {
          float az = atan(d.z, d.x);
          float n1 = fbm(vec2(az * 1.9, h * 3.2));
          float wave1 = sin(az * 2.5 + uTime * 0.09 + n1 * 2.6);
          float band1 = exp(-pow((h - (0.34 + wave1 * 0.12)) * 4.8, 2.0));
          float wave2 = cos(az * 3.4 - uTime * 0.07 + n1 * 2.1);
          float band2 = exp(-pow((h - (0.50 + wave2 * 0.10)) * 6.0, 2.0));
          float shimmer = 0.55 + 0.45 * sin(az * 8.0 - uTime * 0.32 + h * 11.0);
          float auroraStrength = (uStageIndex > 1.5 && uStageIndex < 2.5) ? 0.24 : 0.18;
          col += uAuroraColor * (band1 + band2 * 0.65) * shimmer * auroraStrength * smoothstep(0.04, 0.20, h);
        }

        // Grand celestial wonders per realm
        if (uStageIndex > 0.5 && uStageIndex < 1.5) {
          // Stage 2 (Moon Storm): Giant Glowing Blue-Emerald Earth + electric storm horizon
          vec3 earthDir = normalize(vec3(-0.48, 0.40, -0.58));
          float ed = dot(d, earthDir);
          float earthDisc = smoothstep(0.980, 0.983, ed);
          float earthAtmo = smoothstep(0.968, 0.983, ed) * (1.0 - earthDisc);
          float cloudSwirl = fbm(d.xy * 18.0 + vec2(uTime * 0.01, 0.0));
          vec3 earthCol = mix(vec3(0.12, 0.40, 0.84), vec3(0.22, 0.68, 0.50), smoothstep(0.44, 0.64, cloudSwirl));
          earthCol = mix(earthCol, vec3(0.86, 0.90, 0.94), smoothstep(0.60, 0.78, cloudSwirl) * 0.58);
          col = mix(col, earthCol, earthDisc * 0.92);
          col += vec3(0.38, 0.66, 0.88) * earthAtmo * 0.34;
        } else if (uStageIndex > 1.5 && uStageIndex < 2.5) {
          // Stage 3 (Psychedelic Realm): 8 distinct small moons at low-to-mid elevations all around the sky!
          vec3 mDirs[8];
          mDirs[0] = normalize(vec3( 0.42, 0.22, -0.88));
          mDirs[1] = normalize(vec3(-0.52, 0.26, -0.81));
          mDirs[2] = normalize(vec3( 0.84, 0.19, -0.50));
          mDirs[3] = normalize(vec3( 0.78, 0.25,  0.57));
          mDirs[4] = normalize(vec3( 0.18, 0.21,  0.96));
          mDirs[5] = normalize(vec3(-0.46, 0.24,  0.85));
          mDirs[6] = normalize(vec3(-0.88, 0.18,  0.44));
          mDirs[7] = normalize(vec3(-0.86, 0.28, -0.42));

          float mSizes[8];
          mSizes[0] = 0.9962;
          mSizes[1] = 0.9974;
          mSizes[2] = 0.9978;
          mSizes[3] = 0.9966;
          mSizes[4] = 0.9975;
          mSizes[5] = 0.9964;
          mSizes[6] = 0.9980;
          mSizes[7] = 0.9970;

          vec3 mTints[8];
          mTints[0] = vec3(0.92, 0.76, 0.96); // lavender moon
          mTints[1] = vec3(0.64, 0.92, 0.86); // mint-teal moon
          mTints[2] = vec3(0.95, 0.80, 0.62); // warm peach-gold moon
          mTints[3] = vec3(0.90, 0.64, 0.78); // rose-quartz moon
          mTints[4] = vec3(0.76, 0.84, 0.96); // pale periwinkle moon
          mTints[5] = vec3(0.84, 0.90, 0.66); // chartreuse-ivory moon
          mTints[6] = vec3(0.94, 0.72, 0.62); // coral moon
          mTints[7] = vec3(0.70, 0.90, 0.95); // opal-cyan moon

          for (int mi = 0; mi < 8; mi++) {
            float md = dot(d, mDirs[mi]);
            float edge = mSizes[mi];
            float mDisc = smoothstep(edge - 0.0014, edge + 0.0008, md);
            float mHalo = smoothstep(edge - 0.022, edge, md) * (1.0 - mDisc);
            if (mDisc > 0.001 || mHalo > 0.001) {
              float mCrater = fbm(d.xy * 34.0 + vec2(float(mi) * 5.7, float(mi) * 3.1));
              vec3 mCol = mTints[mi] * (0.76 + 0.28 * mCrater);
              col = mix(col, mCol, mDisc * 0.95);
              col += mTints[mi] * mHalo * 0.26;
            }
          }
        } else if (uStageIndex > 2.5 && uStageIndex < 3.5) {
          // Stage 4 (Dark Ultraviolet Realm): Obsidian Blacklight Eclipse Corona & UV Ring
          vec3 cDir = normalize(vec3(-0.44, 0.42, -0.54));
          float cd = dot(d, cDir);
          float core = smoothstep(0.988, 0.991, cd);
          float corona = smoothstep(0.968, 0.989, cd) * (1.0 - core);
          float flare = fbm(d.xy * 14.0 + vec2(uTime * 0.08, -uTime * 0.05));
          col = mix(col, vec3(0.03, 0.015, 0.08), core * 0.92);
          col += mix(vec3(0.56, 0.22, 0.95), vec3(0.18, 0.74, 0.96), flare) * corona * 0.62;
          col += vec3(0.45, 0.16, 0.82) * pow(max(cd, 0.0), 14.0) * 0.24;
        }

        // Soft layered painterly twilight/storm clouds
        if (h > 0.01) {
          vec2 cloudUv = d.xz / (h + 0.24) * 1.35 + vec2(uTime * 0.009, -uTime * 0.004);
          float c1 = fbm(cloudUv);
          float c2 = fbm(cloudUv * 1.9 + vec2(4.2, 1.7));
          float cloudMask = smoothstep(0.44, 0.78, c1 * 0.68 + c2 * 0.32) * smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.58, 0.95, h));
          vec3 cloudCol = mix(uHorizon * 1.12, uSunColor, pow(sunDot, 2.8) * 0.48 + 0.18);
          cloudCol += vec3(0.65, 0.78, 0.92) * uLightningFlash * 0.85;
          col = mix(col, cloudCol, cloudMask * 0.34);
        }

        // Crisp pinprick twinkling stars & constellations
        if (h > 0.05) {
          vec3 grid = d * 124.0;
          vec3 cell = floor(grid);
          vec3 f = fract(grid) - 0.5;
          float starCell = hash(cell);
          float dist = length(f);
          float dotMask = 1.0 - smoothstep(0.04, 0.16, dist);
          float twinkle = 0.60 + 0.40 * sin(uTime * 2.1 + starCell * 48.0);
          float threshold = (uStageIndex > 1.5 && uStageIndex < 2.5) ? 0.966 : 0.974;
          float star = smoothstep(threshold, 0.996, starCell) * dotMask * smoothstep(0.05, 0.30, h) * twinkle * uStarIntensity;
          col += vec3(0.92, 0.94, 0.98) * star * 0.88;
        }

        // Stage 2 Lunar Lightning full-sky electric sheet flash (subdued)
        if (uLightningFlash > 0.001) {
          float flashBand = smoothstep(-0.05, 0.45, h) * (1.0 - smoothstep(0.55, 1.0, h) * 0.4);
          col += vec3(0.62, 0.78, 0.95) * uLightningFlash * flashBand * 0.42;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(360, 44, 30), mat);
  return { mesh, uniforms };
}

interface StageMaterialBank {
  bark: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  leafA: THREE.MeshStandardMaterial;
  leafB: THREE.MeshStandardMaterial;
  leafC: THREE.MeshStandardMaterial;
  lanternGlow: THREE.MeshStandardMaterial;
  mushCap: THREE.MeshStandardMaterial;
  mushStem: THREE.MeshStandardMaterial;
  crystal: THREE.MeshStandardMaterial;
  arch: THREE.MeshStandardMaterial;
  pillar: THREE.MeshStandardMaterial;
  petal: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function createStageMaterials(biome: BiomeSpec, assets: AssetLibrary): StageMaterialBank {
  const bark = new THREE.MeshStandardMaterial({
    map: assets.textures.bark.map,
    normalMap: assets.textures.bark.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.20,
    color: biome.index === 4 ? '#d9c0a5' : '#d4d9d0',
  });

  const stoneTint =
    biome.index === 1
      ? '#889cc2'
      : biome.index === 2
        ? '#5b397a'
        : biome.index === 3
          ? '#191433'
          : biome.index === 4
            ? '#7d7a6c'
            : '#6a7d6d';
  const stone = new THREE.MeshStandardMaterial({
    map: assets.textures.stone.map,
    normalMap: assets.textures.stone.normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.18,
    color: stoneTint,
  });

  const leafColors =
    biome.index === 4
      ? ['#548c42', '#7d9e44', '#bf8e42']
      : biome.index === 2
        ? ['#2d6b75', '#6b3b87', '#3ca699']
        : biome.index === 3
          ? ['#1c1442', '#4b1f82', '#1d6e8f']
          : ['#348a5b', '#4aad73', '#62ba85'];

  const leafA = new THREE.MeshStandardMaterial({
    normalMap: assets.textures.foliageNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: leafColors[0],
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.20,
  });
  const leafB = new THREE.MeshStandardMaterial({
    normalMap: assets.textures.foliageNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: leafColors[1],
    emissive: biome.index === 2 ? new THREE.Color('#285966') : biome.index === 3 ? new THREE.Color('#5b1fa8') : new THREE.Color('#000000'),
    emissiveIntensity: biome.index === 2 ? 0.10 : biome.index === 3 ? 0.18 : 0.0,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.20,
  });
  const leafC = new THREE.MeshStandardMaterial({
    normalMap: assets.textures.foliageNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: leafColors[2],
    emissive: biome.index === 2 ? new THREE.Color('#2c8c80') : biome.index === 3 ? new THREE.Color('#1e88b8') : new THREE.Color('#000000'),
    emissiveIntensity: biome.index === 2 ? 0.12 : biome.index === 3 ? 0.20 : 0.0,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.20,
  });

  const lanternGlow = new THREE.MeshStandardMaterial({
    color: '#edd49f',
    emissive: new THREE.Color('#d99b42'),
    emissiveIntensity: 0.52,
    roughness: 0.30,
  });

  const mushCap = new THREE.MeshStandardMaterial({
    color: biome.index === 4 ? '#c47b35' : biome.index === 3 ? '#b838d9' : '#36b5ab',
    emissive: new THREE.Color(biome.index === 4 ? '#99571c' : biome.index === 3 ? '#8f22b8' : '#248f96'),
    emissiveIntensity: biome.index === 2 ? 0.24 : biome.index === 3 ? 0.32 : 0.14,
    roughness: 0.58,
    envMapIntensity: 0.24,
  });

  const mushStem = new THREE.MeshStandardMaterial({
    color: biome.index === 3 ? '#2d1d54' : '#dfd2ba',
    roughness: 0.84,
    envMapIntensity: 0.20,
  });

  const cColor =
    biome.index === 1 ? '#78a8e0' : biome.index === 2 ? '#4bc7b8' : biome.index === 3 ? '#28c7f0' : '#4ec4ae';
  const crystal = new THREE.MeshPhysicalMaterial({
    color: cColor,
    emissive: new THREE.Color(biome.index === 2 ? '#6e349e' : biome.index === 3 ? '#1ea8e8' : cColor),
    emissiveIntensity: biome.index === 2 ? 0.28 : biome.index === 3 ? 0.42 : 0.16,
    roughness: 0.26,
    metalness: 0.08,
    clearcoat: 0.36,
    clearcoatRoughness: 0.24,
    ior: 1.48,
    reflectivity: 0.52,
    envMapIntensity: 0.48,
  });

  const arch = new THREE.MeshStandardMaterial({
    map: assets.textures.stone.map,
    normalMap: assets.textures.stone.normalMap,
    normalScale: new THREE.Vector2(0.65, 0.65),
    color:
      biome.index === 1
        ? '#92a8cf'
        : biome.index === 2
          ? '#754091'
          : biome.index === 3
            ? '#23184a'
            : '#8c7a62',
    emissive: biome.index === 3 ? new THREE.Color('#190a3b') : new THREE.Color('#000000'),
    emissiveIntensity: biome.index === 3 ? 0.12 : 0.0,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.22,
  });

  const pillar = new THREE.MeshStandardMaterial({
    map: assets.textures.stone.map,
    normalMap: assets.textures.stone.normalMap,
    normalScale: new THREE.Vector2(0.62, 0.62),
    color:
      biome.index === 1
        ? '#7a94c2'
        : biome.index === 2
          ? '#347d8c'
          : biome.index === 3
            ? '#1f1742'
            : '#7c826c',
    roughness: 0.86,
    envMapIntensity: 0.24,
  });

  const petalColor = biome.index === 3 ? '#b638e6' : biome.index === 2 ? '#c4529e' : '#46ad92';
  const petal = new THREE.MeshStandardMaterial({
    color: petalColor,
    emissive: new THREE.Color(biome.index === 3 ? '#9424cc' : petalColor),
    emissiveIntensity: biome.index === 2 ? 0.22 : biome.index === 3 ? 0.36 : 0.12,
    roughness: 0.56,
    envMapIntensity: 0.22,
  });

  const all = [bark, stone, leafA, leafB, leafC, lanternGlow, mushCap, mushStem, crystal, arch, pillar, petal];
  return {
    bark,
    stone,
    leafA,
    leafB,
    leafC,
    lanternGlow,
    mushCap,
    mushStem,
    crystal,
    arch,
    pillar,
    petal,
    dispose: () => {
      for (const m of all) m.dispose();
    },
  };
}

function tintClonedModel(
  model: THREE.Object3D,
  baseTintHex: string,
  glowTintHex?: string,
  glowEmissiveIntensity = 0
): void {
  const baseTint = new THREE.Color(baseTintHex);
  const glowEm = glowTintHex ? new THREE.Color(glowTintHex) : null;
  model.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.material instanceof THREE.MeshStandardMaterial) {
      const m = obj.material.clone();
      const isGlowPart =
        m.name.includes('Cap') ||
        m.name.includes('Crystal') ||
        m.name.includes('Rune');
      if (isGlowPart && glowEm) {
        m.color.multiply(glowEm);
        m.emissive.copy(glowEm);
        m.emissiveIntensity = glowEmissiveIntensity;
      } else {
        m.color.multiply(baseTint);
        m.emissiveIntensity = Math.min(m.emissiveIntensity, 0.04);
      }
      obj.material = m;
    }
  });
}

function buildProceduralProp(
  prop: PlacedProp,
  mats: StageMaterialBank,
  assets: AssetLibrary,
  biome: BiomeSpec
): THREE.Group {
  const g = new THREE.Group();
  const kind: PropKind = prop.kind;

  // ── STAGE 1: WHISPERING GLADE (Enchanted Earth Forest) ──────────────────
  if (kind === 'ancient_tree') {
    // Massive 1: Towering sculpted Blender gnarled storybook ancient tree (.glb, ~16-24u tall)
    const model = assets.cloneModel('assets/models/prop_gnarled_tree.glb');
    g.add(model);
  } else if (kind === 'moss_boulder') {
    // Massive 2: Broad, smooth rounded mossy granite boulder formation (~6-9u tall)
    const mainBoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(3.6, 2), mats.stone);
    mainBoulder.scale.set(1.38, 0.95, 1.18);
    mainBoulder.position.set(0, 2.2, 0);
    mainBoulder.rotation.set(0.14, 0.45, -0.10);
    mainBoulder.castShadow = true;
    mainBoulder.receiveShadow = true;
    g.add(mainBoulder);

    const upperShoulder = new THREE.Mesh(new THREE.DodecahedronGeometry(2.55, 2), mats.stone);
    upperShoulder.scale.set(1.25, 0.92, 1.08);
    upperShoulder.position.set(-0.9, 4.4, 0.35);
    upperShoulder.rotation.set(-0.18, 1.15, 0.16);
    upperShoulder.castShadow = true;
    upperShoulder.receiveShadow = true;
    g.add(upperShoulder);

    const sideRockA = new THREE.Mesh(new THREE.DodecahedronGeometry(2.35, 2), mats.stone);
    sideRockA.scale.set(1.22, 0.85, 1.05);
    sideRockA.position.set(2.55, 1.65, 1.15);
    sideRockA.rotation.set(-0.20, 0.72, 0.14);
    sideRockA.castShadow = true;
    sideRockA.receiveShadow = true;
    g.add(sideRockA);

    const sideRockB = new THREE.Mesh(new THREE.DodecahedronGeometry(2.05, 2), mats.stone);
    sideRockB.scale.set(1.12, 0.78, 1.18);
    sideRockB.position.set(-2.45, 1.45, -1.25);
    sideRockB.rotation.set(0.22, -0.82, 0.12);
    sideRockB.castShadow = true;
    sideRockB.receiveShadow = true;
    g.add(sideRockB);

    // Organic mossy caps hugging the rounded boulder ledges
    const mossCap1 = new THREE.Mesh(new THREE.SphereGeometry(2.15, 14, 10), mats.leafA);
    mossCap1.scale.set(1.32, 0.28, 1.10);
    mossCap1.position.set(-0.85, 6.25, 0.35);
    mossCap1.receiveShadow = true;
    g.add(mossCap1);

    const mossCap2 = new THREE.Mesh(new THREE.SphereGeometry(1.75, 14, 10), mats.leafB);
    mossCap2.scale.set(1.22, 0.26, 1.02);
    mossCap2.position.set(2.45, 3.2, 1.05);
    mossCap2.receiveShadow = true;
    g.add(mossCap2);
  } else if (kind === 'forest_mushroom') {
    // Small 1: Compact woodland toadstool mushroom cluster (~1.1-1.5u tall)
    const model = assets.cloneModel('assets/models/prop_glow_mushroom_grove.glb');
    model.scale.set(0.46, 0.48, 0.46);
    g.add(model);
  } else if (kind === 'fern_bush') {
    // Small 2: Soft rounded woodland fern & leafy bush (~0.8-1.2u tall)
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2 + (i % 2) * 0.22;
      const frond = new THREE.Mesh(
        new THREE.SphereGeometry(0.42, 10, 8),
        i % 2 === 0 ? mats.leafA : mats.leafB
      );
      frond.scale.set(0.78, 1.38, 0.30);
      frond.position.set(Math.cos(ang) * 0.52, 0.42 + (i % 2) * 0.10, Math.sin(ang) * 0.52);
      frond.rotation.order = 'YXZ';
      frond.rotation.y = -ang + Math.PI * 0.5;
      frond.rotation.x = 0.72 + (i % 2) * 0.12;
      frond.castShadow = true;
      frond.receiveShadow = true;
      g.add(frond);
    }
    const crown = new THREE.Mesh(new THREE.SphereGeometry(0.50, 12, 10), mats.leafC);
    crown.scale.set(1.22, 0.72, 1.22);
    crown.position.y = 0.38;
    crown.castShadow = true;
    crown.receiveShadow = true;
    g.add(crown);

  // ── STAGE 2: SILVERMOON HOLLOW (Massive Lunar Columns & Stepped Pyramids) ─
  } else if (kind === 'lunar_column') {
    // Massive 1: Towering fluted silver-basalt moon column (~15-20u tall)
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.3, 4.2), mats.stone);
    plinth.position.y = 0.65;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.05, 1.1, 16), mats.arch);
    baseRing.position.y = 1.85;
    baseRing.castShadow = true;
    baseRing.receiveShadow = true;
    g.add(baseRing);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.22, 1.48, 12.6, 12), mats.pillar);
    shaft.position.y = 8.6;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    g.add(shaft);

    for (const bandY of [5.4, 9.6, 13.8]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.42, 0.14, 8, 18), mats.stone);
      band.rotation.x = Math.PI * 0.5;
      band.position.y = bandY;
      g.add(band);
    }

    const capital = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 1.30, 1.35, 12), mats.arch);
    capital.position.y = 15.45;
    capital.castShadow = true;
    g.add(capital);

    const abacus = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.65, 3.8), mats.stone);
    abacus.position.y = 16.45;
    abacus.castShadow = true;
    g.add(abacus);
  } else if (kind === 'lunar_pyramid') {
    // Massive 2: Monumental 4-sided stepped silver-basalt lunar pyramid (~13-17u tall)
    const tiers = [
      { w: 9.6, h: 2.3, y: 1.15 },
      { w: 7.4, h: 2.4, y: 3.50 },
      { w: 5.3, h: 2.4, y: 5.90 },
      { w: 3.3, h: 2.3, y: 8.25 },
    ];
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti];
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(t.w, t.h, t.w),
        ti % 2 === 0 ? mats.stone : mats.arch
      );
      block.position.y = t.y;
      block.castShadow = true;
      block.receiveShadow = true;
      g.add(block);
    }
    const capSlab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 2.4), mats.pillar);
    capSlab.position.y = 9.95;
    capSlab.castShadow = true;
    capSlab.receiveShadow = true;
    g.add(capSlab);
    const moonDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.05, 0.35, 18), mats.crystal);
    moonDisc.position.y = 10.68;
    g.add(moonDisc);
  } else if (kind === 'moon_pebble_cairn') {
    // Small 1: Compact stacked smooth lunar river-pebble cairn (~0.9-1.3u tall)
    const baseStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.62, 2), mats.stone);
    baseStone.scale.set(1.25, 0.55, 1.10);
    baseStone.position.y = 0.28;
    baseStone.castShadow = true;
    baseStone.receiveShadow = true;
    g.add(baseStone);

    const midStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.44, 2), mats.stone);
    midStone.scale.set(1.15, 0.58, 1.02);
    midStone.position.set(0.06, 0.68, -0.04);
    midStone.rotation.y = 0.8;
    midStone.castShadow = true;
    midStone.receiveShadow = true;
    g.add(midStone);

    const topStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 2), mats.pillar);
    topStone.scale.set(1.05, 0.68, 0.95);
    topStone.position.set(-0.03, 1.02, 0.03);
    topStone.castShadow = true;
    g.add(topStone);
  } else if (kind === 'lunar_crystal_tuft') {
    // Small 2: Smooth miniature lunar crater basin cradling softly glowing rounded moonstone orbs (zero spikes!)
    const craterRim = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.22, 12, 22), mats.stone);
    craterRim.rotation.x = Math.PI * 0.5;
    craterRim.scale.set(1.08, 1.0, 0.62);
    craterRim.position.y = 0.16;
    craterRim.castShadow = true;
    craterRim.receiveShadow = true;
    g.add(craterRim);

    const basin = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.82, 0.18, 16), mats.arch);
    basin.position.y = 0.09;
    basin.receiveShadow = true;
    g.add(basin);

    const orbs = [
      { x: 0.0, z: 0.02, r: 0.28, sy: 0.72, y: 0.26 },
      { x: 0.28, z: -0.14, r: 0.19, sy: 0.76, y: 0.22 },
      { x: -0.24, z: -0.18, r: 0.17, sy: 0.80, y: 0.21 },
    ];
    for (const o of orbs) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(o.r, 14, 10), mats.crystal);
      orb.scale.set(1.05, o.sy, 0.98);
      orb.position.set(o.x, o.y, o.z);
      orb.castShadow = true;
      g.add(orb);
    }

  // ── STAGE 3: PRISMVEIL MIRAGE (One Massive Monolith Crystal & Columns) ──
  } else if (kind === 'prism_crystal') {
    // Massive 1: Single monumental faceted crystal monolith rising from a smooth dark stone cradle (~18-22u tall)
    const cradle = new THREE.Mesh(new THREE.DodecahedronGeometry(2.65, 2), mats.stone);
    cradle.scale.set(1.18, 0.44, 1.12);
    cradle.position.y = 0.74;
    cradle.castShadow = true;
    cradle.receiveShadow = true;
    g.add(cradle);

    const singleCrystal = new THREE.Group();
    const shaftH = 12.6;
    const tipH = 5.6;
    const baseR = 2.55;
    const shoulderR = 2.05;

    const bodyGeo = new THREE.CylinderGeometry(shoulderR, baseR, shaftH, 6).toNonIndexed();
    bodyGeo.computeVertexNormals();
    const body = new THREE.Mesh(bodyGeo, mats.crystal);
    body.position.y = shaftH * 0.5;
    body.castShadow = true;
    body.receiveShadow = true;

    const tipGeo = new THREE.ConeGeometry(shoulderR, tipH, 6).toNonIndexed();
    tipGeo.computeVertexNormals();
    const tip = new THREE.Mesh(tipGeo, mats.crystal);
    tip.position.y = shaftH + tipH * 0.5;
    tip.castShadow = true;

    singleCrystal.add(body, tip);
    singleCrystal.position.set(0, 0.42, 0);
    singleCrystal.rotation.set(0.05, 0.30, -0.04);
    g.add(singleCrystal);
  } else if (kind === 'mirage_column') {
    // Massive 2: Surreal stacked & twisted psychedelic monolith column with floating stone rings (~15-20u tall)
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.75, 1.4, 8), mats.stone);
    plinth.position.y = 0.7;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    for (let seg = 0; seg < 6; seg++) {
      const segY = 2.4 + seg * 2.25;
      const rad = 1.55 - seg * 0.08;
      const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(rad * 0.92, rad, 2.05, 7),
        seg % 2 === 0 ? mats.arch : mats.pillar
      );
      drum.position.set(Math.sin(seg * 1.15) * 0.36, segY, Math.cos(seg * 1.15) * 0.36);
      drum.rotation.y = seg * 0.42;
      drum.rotation.z = (seg % 2 === 0 ? 1 : -1) * 0.05;
      drum.castShadow = true;
      drum.receiveShadow = true;
      g.add(drum);
    }

    const crownOrb = new THREE.Mesh(new THREE.SphereGeometry(1.12, 16, 12), mats.crystal);
    crownOrb.position.y = 15.6;
    g.add(crownOrb);
  } else if (kind === 'nocturne_bulb') {
    // Small 1: Compact surreal psychedelic pod cluster (~0.8-1.2u tall)
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, 0.24, 12), mats.leafA);
    pad.position.y = 0.12;
    pad.receiveShadow = true;
    g.add(pad);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + 0.4;
      const rad = i === 0 ? 0.08 : 0.38;
      const h = i === 0 ? 0.88 : 0.62;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, h, 8), mats.leafB);
      stem.position.set(Math.cos(ang) * rad, h * 0.5, Math.sin(ang) * rad);
      g.add(stem);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(i === 0 ? 0.28 : 0.21, 10, 8), mats.petal);
      bulb.scale.set(1.0, 1.24, 1.0);
      bulb.position.set(Math.cos(ang) * rad, h + 0.16, Math.sin(ang) * rad);
      g.add(bulb);
    }
  } else if (kind === 'star_reed_clump') {
    // Small 2: Clump of slender prismatic reeds (~1.1-1.6u tall)
    for (let i = 0; i < 7; i++) {
      const ang = (i / 7) * Math.PI * 2;
      const rad = 0.18 + (i % 3) * 0.16;
      const h = 1.05 + (i % 3) * 0.28;
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.07, h, 8), mats.leafB);
      stalk.position.set(Math.cos(ang) * rad, h * 0.5, Math.sin(ang) * rad);
      stalk.rotation.z = Math.cos(ang) * 0.16;
      stalk.rotation.x = Math.sin(ang) * 0.16;
      g.add(stalk);

      const bud = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), mats.crystal);
      bud.scale.set(1.0, 1.22, 1.0);
      bud.position.set(Math.cos(ang) * (rad + 0.08), h + 0.08, Math.sin(ang) * (rad + 0.08));
      g.add(bud);
    }

  // ── STAGE 4: THERMAL EXPANSE (Massive Obsidian Pyramids & Volcanic Arches)
  } else if (kind === 'thermal_pyramid') {
    // Massive 1: Colossal stepped obsidian ziggurat with flat altar capstone (~11-14u tall)
    const tiers = [
      { w: 9.8, h: 2.5, y: 1.25 },
      { w: 7.6, h: 2.6, y: 3.80 },
      { w: 5.5, h: 2.6, y: 6.40 },
      { w: 3.6, h: 2.4, y: 8.90 },
    ];
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti];
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(t.w, t.h, t.w),
        ti % 2 === 0 ? mats.stone : mats.pillar
      );
      block.position.y = t.y;
      block.castShadow = true;
      block.receiveShadow = true;
      g.add(block);

      // Subtle warm thermal seam trim between tiers
      const seam = new THREE.Mesh(new THREE.BoxGeometry(t.w * 0.88, 0.16, t.w * 0.88), mats.petal);
      seam.position.y = t.y + t.h * 0.5 + 0.08;
      g.add(seam);
    }
    const capSlab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.2, 2.6), mats.arch);
    capSlab.position.y = 10.75;
    capSlab.castShadow = true;
    capSlab.receiveShadow = true;
    g.add(capSlab);
    const crownRing = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.16, 10, 20), mats.crystal);
    crownRing.rotation.x = Math.PI * 0.5;
    crownRing.position.y = 11.50;
    g.add(crownRing);
  } else if (kind === 'thermal_arch') {
    // Massive 2: Monumental weathered obsidian-basalt volcanic archway (~14-18u tall, non-crystal!)
    for (const side of [-1, 1]) {
      const px = side * 3.1;
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.4, 2.75), mats.stone);
      plinth.position.set(px, 0.7, 0);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      g.add(plinth);

      const lowerPier = new THREE.Mesh(new THREE.BoxGeometry(2.05, 5.2, 2.05), mats.pillar);
      lowerPier.position.set(px, 3.9, 0);
      lowerPier.castShadow = true;
      lowerPier.receiveShadow = true;
      g.add(lowerPier);

      const warmBand = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.24, 2.22), mats.petal);
      warmBand.position.set(px, 6.62, 0);
      g.add(warmBand);

      const upperPier = new THREE.Mesh(new THREE.BoxGeometry(1.75, 4.4, 1.75), mats.arch);
      upperPier.position.set(px * 0.96, 8.95, 0);
      upperPier.rotation.z = side * 0.08;
      upperPier.castShadow = true;
      upperPier.receiveShadow = true;
      g.add(upperPier);
    }

    // Curved segmented obsidian-basalt arch span & carved volcanic keystone
    const archSegs = 7;
    for (let ai = 0; ai < archSegs; ai++) {
      const t = ai / (archSegs - 1);
      const ang = -Math.PI * 0.44 + t * Math.PI * 0.88;
      const ax = Math.sin(ang) * 3.05;
      const ay = 10.6 + Math.cos(ang) * 3.15;
      const isKey = ai === Math.floor(archSegs / 2);
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(isKey ? 1.85 : 1.55, isKey ? 2.15 : 1.65, isKey ? 2.15 : 1.85),
        isKey ? mats.stone : mats.arch
      );
      block.position.set(ax, ay, 0);
      block.rotation.z = -ang;
      block.castShadow = true;
      block.receiveShadow = true;
      g.add(block);
    }

    const crownVein = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.26, 2.26), mats.petal);
    crownVein.position.set(0, 14.3, 0);
    g.add(crownVein);
  } else if (kind === 'ember_vent') {
    // Small 1: Compact smooth thermal fumarole vent mound (~0.8-1.1u tall)
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.88, 0.78, 14), mats.stone);
    cone.position.y = 0.39;
    cone.castShadow = true;
    cone.receiveShadow = true;
    g.add(cone);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 8, 16), mats.pillar);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.y = 0.76;
    g.add(rim);
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), mats.crystal);
    core.scale.set(1.0, 0.46, 1.0);
    core.position.y = 0.72;
    g.add(core);
  } else if (kind === 'solar_blossom') {
    // Small 2: Heat-blooming caldera rosette with soft rounded petals (~0.8-1.2u tall)
    const calyx = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.44, 0.34, 10), mats.stone);
    calyx.position.y = 0.17;
    g.add(calyx);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const pet = new THREE.Mesh(new THREE.SphereGeometry(0.34, 8, 6), mats.petal);
      pet.scale.set(0.92, 1.32, 0.28);
      pet.position.set(Math.cos(ang) * 0.46, 0.42, Math.sin(ang) * 0.46);
      pet.rotation.order = 'YXZ';
      pet.rotation.y = -ang + Math.PI * 0.5;
      pet.rotation.x = 0.96;
      g.add(pet);
    }
    const heart = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), mats.crystal);
    heart.position.y = 0.52;
    g.add(heart);

  // ── STAGE 5: ELDERWOOD SANCTUARY (Massive Ancient Columns & Mossy Pyramids)
  } else if (kind === 'sanctuary_column') {
    // Massive 1: Monumental weathered ancient temple stone column with mossy capital (~15-21u tall)
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.4, 4.4), mats.stone);
    plinth.position.y = 0.7;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const baseStep = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 2.10, 1.2, 14), mats.arch);
    baseStep.position.y = 1.95;
    baseStep.castShadow = true;
    g.add(baseStep);

    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.26, 1.54, 12.8, 12), mats.pillar);
    shaft.position.y = 8.8;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    g.add(shaft);

    // Carved capital & mossy crown cushion
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(2.25, 1.32, 1.45, 12), mats.arch);
    cap.position.y = 15.8;
    cap.castShadow = true;
    g.add(cap);

    const slab = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.72, 4.0), mats.stone);
    slab.position.y = 16.85;
    slab.castShadow = true;
    g.add(slab);

    const mossTop = new THREE.Mesh(new THREE.SphereGeometry(1.95, 12, 8), mats.leafA);
    mossTop.scale.set(1.15, 0.30, 1.15);
    mossTop.position.y = 17.35;
    g.add(mossTop);
  } else if (kind === 'sanctuary_pyramid') {
    // Massive 2: Colossal moss-draped ancient twilight stepped stone ziggurat (~11-14u tall)
    const tiers = [
      { w: 9.8, h: 2.4, y: 1.20 },
      { w: 7.5, h: 2.5, y: 3.65 },
      { w: 5.4, h: 2.4, y: 6.10 },
      { w: 3.4, h: 2.3, y: 8.45 },
    ];
    for (let ti = 0; ti < tiers.length; ti++) {
      const t = tiers[ti];
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(t.w, t.h, t.w),
        ti % 2 === 0 ? mats.stone : mats.arch
      );
      block.position.y = t.y;
      block.castShadow = true;
      block.receiveShadow = true;
      g.add(block);

      const mossRim = new THREE.Mesh(new THREE.BoxGeometry(t.w * 0.96, 0.24, t.w * 0.96), mats.leafA);
      mossRim.position.y = t.y + t.h * 0.5 + 0.10;
      mossRim.receiveShadow = true;
      g.add(mossRim);
    }
    const capSlab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 2.4), mats.pillar);
    capSlab.position.y = 10.15;
    capSlab.castShadow = true;
    capSlab.receiveShadow = true;
    g.add(capSlab);
    const mossDome = new THREE.Mesh(new THREE.SphereGeometry(1.35, 14, 10), mats.leafB);
    mossDome.scale.set(1.05, 0.42, 1.05);
    mossDome.position.y = 10.72;
    g.add(mossDome);
  } else if (kind === 'firefly_stump') {
    // Small 1: Compact mossy hollow twilight stump with warm shelf fungi (~0.9-1.2u tall)
    const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.66, 0.92, 12), mats.bark);
    stump.position.y = 0.46;
    stump.castShadow = true;
    stump.receiveShadow = true;
    g.add(stump);
    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.50, 10, 8), mats.leafB);
    moss.scale.set(1.18, 0.32, 1.18);
    moss.position.y = 0.92;
    g.add(moss);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + 0.5;
      const shelf = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), mats.mushCap);
      shelf.scale.set(1.2, 0.35, 0.95);
      shelf.position.set(Math.cos(ang) * 0.52, 0.38 + i * 0.18, Math.sin(ang) * 0.52);
      g.add(shelf);
    }
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), mats.lanternGlow);
    spark.position.set(0.18, 1.28, 0.10);
    g.add(spark);
  } else {
    // Small 2: lantern_post — Cozy carved wooden twilight trail lantern post (~2.7u tall)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.19, 2.65, 10), mats.bark);
    post.position.y = 1.32;
    post.castShadow = true;
    g.add(post);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.85, 8), mats.bark);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(0.38, 2.48, 0);
    g.add(arm);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), mats.stone);
    cap.position.set(0.76, 2.30, 0);
    g.add(cap);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), mats.lanternGlow);
    lamp.position.set(0.76, 2.08, 0);
    g.add(lamp);
  }

  g.scale.setScalar(prop.scale);
  g.rotation.y = prop.rotation;
  return g;
}

function distToPath(x: number, z: number, pts: Array<{ x: number; z: number }>): number {
  let best = 999;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const len2 = Math.max(1e-4, abx * abx + abz * abz);
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

function buildMountainRing(biome: BiomeSpec, seed: number): { mesh: THREE.Group; disposables: Array<{ dispose: () => void }> } {
  const ringGroup = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const layers = [
    { innerR: 120, outerR: 196, minH: 20, ampH: 30, segs: 88, fogMix: 0.45, glowMix: 0.32, freqOff: 0.0 },
    { innerR: 174, outerR: 280, minH: 34, ampH: 46, segs: 76, fogMix: 0.68, glowMix: 0.58, freqOff: 2.3 },
  ];

  for (const layer of layers) {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const lowCol = new THREE.Color(biome.groundBase).lerp(new THREE.Color(biome.fogColor), layer.fogMix);
    const peakCol = new THREE.Color(biome.skyHorizon).lerp(new THREE.Color(biome.auroraColor), layer.glowMix);
    const tmp = new THREE.Color();

    for (let i = 0; i <= layer.segs; i++) {
      const ang = (i / layer.segs) * Math.PI * 2;
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);

      const ridge =
        Math.sin(ang * 3 + seed * 0.01 + layer.freqOff) * 0.44 +
        Math.cos(ang * 7 - seed * 0.02 + layer.freqOff) * 0.30 +
        Math.sin(ang * 13 + biome.index * 1.5 + layer.freqOff) * 0.16 +
        0.65;
      const peakH = layer.minH + Math.max(0, ridge) * layer.ampH;

      positions.push(cos * layer.innerR, 1.5, sin * layer.innerR);
      colors.push(lowCol.r, lowCol.g, lowCol.b);

      const midR = (layer.innerR + layer.outerR) * 0.46;
      positions.push(cos * midR, peakH, sin * midR);
      tmp.copy(lowCol).lerp(peakCol, Math.min(1, peakH / (layer.minH + layer.ampH * 1.15)));
      colors.push(tmp.r, tmp.g, tmp.b);

      positions.push(cos * layer.outerR, -8.0, sin * layer.outerR);
      colors.push(lowCol.r * 0.62, lowCol.g * 0.62, lowCol.b * 0.62);
    }

    for (let i = 0; i < layer.segs; i++) {
      const a = i * 3;
      const b = (i + 1) * 3;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      indices.push(a + 1, a + 2, b + 1, a + 2, b + 2, b + 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.04,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    ringGroup.add(mesh);
    disposables.push(geo, mat);
  }

  return { mesh: ringGroup, disposables };
}

export function buildStageScene(
  layout: StageLayout,
  assets: AssetLibrary
): BuiltStageScene {
  const biome = BIOMES[layout.stageIndex];
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const stageMats = createStageMaterials(biome, assets);
  disposables.push(stageMats);

  // 1. Expanded Planetary Terrain (236x236, 152x152 resolution) with Planet-Specific Texture & Slope/Elevation Coloring
  const arenaR = layout.arenaRadius;
  const terrainGeo = new THREE.PlaneGeometry(arenaR * 2, arenaR * 2, 152, 152);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);

  const baseCol = new THREE.Color(biome.groundBase).multiplyScalar(1.38);
  const accentCol = new THREE.Color(biome.groundAccent).multiplyScalar(1.38);
  const ridgeCol = new THREE.Color(biome.groundRidge).multiplyScalar(1.25);
  const pathCol = new THREE.Color(biome.pathColor).multiplyScalar(1.32);
  const canyonGlow = new THREE.Color(biome.waterGlow).multiplyScalar(0.85);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const h = getTerrainHeight(vx, vz, layout.stageIndex, layout.seed);
    posAttr.setY(i, h);

    // Elevation & planetary feature coloring
    const hillFactor = Math.max(0, Math.min(1, (h + 2.0) / 5.2));
    tmpCol.copy(baseCol).lerp(accentCol, hillFactor * 0.78);

    if (h > 1.5) {
      tmpCol.lerp(ridgeCol, Math.min(0.65, (h - 1.5) * 0.22));
    } else if (h < -1.1 && (layout.stageIndex === 2 || layout.stageIndex === 3)) {
      // Subtle glowing mineral canyon / astral basin floor tint
      tmpCol.lerp(canyonGlow, Math.min(0.32, (-1.1 - h) * 0.22));
    }

    const dp = distToPath(vx, vz, layout.pathPoints);
    if (dp < 3.8) {
      const pf = (1 - dp / 3.8) * 0.52;
      tmpCol.lerp(pathCol, pf);
    }

    colors[i * 3 + 0] = Math.min(1.0, tmpCol.r);
    colors[i * 3 + 1] = Math.min(1.0, tmpCol.g);
    colors[i * 3 + 2] = Math.min(1.0, tmpCol.b);
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const groundMap =
    layout.stageIndex === 1
      ? assets.textures.lunarGround
      : layout.stageIndex === 2
        ? assets.textures.crystalGround
        : layout.stageIndex === 3
          ? assets.textures.astralGround
          : assets.textures.ground.map;

  // Painterly matte storybook terrain — soft roughness, zero wet-plastic specular,
  // plus dual-scale rotated UV blending to eliminate visible tiling grid stripes!
  const groundMat = new THREE.MeshStandardMaterial({
    map: groundMap,
    normalMap: assets.textures.ground.normalMap,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.12,
    vertexColors: true,
  });
  groundMat.customProgramCacheKey = () => 'storybook-terrain-v1';
  groundMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;
        float terrainSoftNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453);
          float b = fract(sin(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7))) * 43758.5453);
          float c = fract(sin(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
          float d = fract(sin(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7))) * 43758.5453);
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec2 uvA = vMapUv;
          mat2 rotMat = mat2(0.7986, -0.6018, 0.6018, 0.7986);
          vec2 uvB = rotMat * (vMapUv * 0.47) + vec2(0.37, 0.61);
          float blendN = terrainSoftNoise(vTerrainWorldPos.xz * 0.065);
          vec4 sampleA = texture2D(map, uvA);
          vec4 sampleB = texture2D(map, uvB);
          vec4 sampledDiffuseColor = mix(sampleA, sampleB, 0.38 + blendN * 0.28);
          // Soft painterly warm/cool storybook brushwork wash across the meadow
          float macroBrush = terrainSoftNoise(vTerrainWorldPos.xz * 0.032 + vec2(5.2, 1.9));
          vec3 painterlyWash = mix(vec3(0.90, 0.96, 1.02), vec3(1.09, 1.04, 0.92), macroBrush);
          diffuseColor *= sampledDiffuseColor;
          diffuseColor.rgb *= painterlyWash;
        #endif`
      );
  };

  const groundMesh = new THREE.Mesh(terrainGeo, groundMat);
  groundMesh.receiveShadow = true;
  group.add(groundMesh);
  disposables.push(terrainGeo, groundMat);

  // 1b. Distant Fantasy Mountain Silhouette Ring
  const mountains = buildMountainRing(biome, layout.seed);
  group.add(mountains.mesh);
  disposables.push(...mountains.disposables);

  // 2. Stylized Painterly Fantasy Water Pools (soft animated ripples, luminous shallow shore & matte mossy stones)
  const shoreStoneGeo = new THREE.DodecahedronGeometry(0.46, 1);
  const waterShaderMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uDeepColor: { value: new THREE.Color(biome.waterColor) },
      uShallowColor: { value: new THREE.Color(biome.waterGlow).lerp(new THREE.Color(biome.waterColor), 0.45) },
      uFoamColor: { value: new THREE.Color(biome.waterGlow).lerp(new THREE.Color('#ffffff'), 0.42) },
      uSkyTint: { value: new THREE.Color(biome.skyHorizon) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyTint;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Soft organic shoreline wobble so ponds never look like rigid circles
        float ang = atan(p.y, p.x);
        float edgeWobble = sin(ang * 3.0 + 0.7) * 0.055 + cos(ang * 5.0 - 1.2) * 0.035;
        float dist = clamp(r + edgeWobble, 0.0, 1.0);

        // Painterly drifting water ripples
        float w1 = sin(vWorldPos.x * 1.45 + vWorldPos.z * 0.95 + uTime * 1.15);
        float w2 = cos(vWorldPos.x * 0.85 - vWorldPos.z * 1.55 - uTime * 0.85);
        float concentric = sin(dist * 14.0 - uTime * 1.55);
        float ripple = (w1 * 0.4 + w2 * 0.35 + concentric * 0.25) * 0.5 + 0.5;

        // Deep-to-shallow storybook gradient + gentle sky shimmer
        vec3 col = mix(uDeepColor, uShallowColor, smoothstep(0.20, 0.86, dist));
        col = mix(col, uSkyTint * 1.12, smoothstep(0.68, 0.96, ripple) * 0.26);

        // Soft hand-painted shoreline foam rim
        float foamBand = smoothstep(0.76, 0.90, dist) * (1.0 - smoothstep(0.92, 1.0, dist));
        col = mix(col, uFoamColor, foamBand * (0.48 + 0.32 * ripple));

        // Translucent shoreline fade
        float alpha = (1.0 - smoothstep(0.78, 1.0, dist)) * 0.86;
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  disposables.push(shoreStoneGeo, waterShaderMat);

  for (const pool of layout.waterPools) {
    const waterGeo = new THREE.CircleGeometry(1.0, 48);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(waterGeo, waterShaderMat);
    const wy = getTerrainHeight(pool.x, pool.z, layout.stageIndex, layout.seed) + 0.14;
    waterMesh.position.set(pool.x, wy, pool.z);
    waterMesh.scale.set(pool.radiusX, 1, pool.radiusZ);
    waterMesh.rotation.y = pool.rotation;
    group.add(waterMesh);
    disposables.push(waterGeo);

    for (let s = 0; s < 6; s++) {
      const sang = (s / 6) * Math.PI * 2 + pool.rotation + 0.3;
      const sx = pool.x + Math.cos(sang) * pool.radiusX * 0.94;
      const sz = pool.z + Math.sin(sang) * pool.radiusZ * 0.94;
      const sy = getTerrainHeight(sx, sz, layout.stageIndex, layout.seed);
      const st = new THREE.Mesh(shoreStoneGeo, stageMats.stone);
      st.position.set(sx, sy + 0.04, sz);
      st.scale.set(1.12 + (s % 2) * 0.36, 0.42, 0.92);
      st.rotation.y = sang;
      st.castShadow = true;
      st.receiveShadow = true;
      group.add(st);
    }
  }

  // 3. Meaningful Biome Landmarks & Storybook Trees
  for (const prop of layout.props) {
    const meshGroup = buildProceduralProp(prop, stageMats, assets, biome);
    const py = getTerrainHeight(prop.x, prop.z, layout.stageIndex, layout.seed);
    meshGroup.position.set(prop.x, py - 0.10, prop.z);
    group.add(meshGroup);
  }

  // 4. Foraging Food Clusters (painterly woodland berries nestled on small leafy sprigs)
  const foodMeshes = new Map<string, THREE.Group>();
  const foodGeo = new THREE.SphereGeometry(0.22, 12, 10);
  const foodLeafGeo = new THREE.SphereGeometry(0.18, 8, 6);
  foodLeafGeo.scale(1.4, 0.22, 0.75);
  const foodMat = new THREE.MeshStandardMaterial({
    color: biome.foodColor,
    emissive: new THREE.Color(biome.foodColor),
    emissiveIntensity: 0.08,
    roughness: 0.56,
    envMapIntensity: 0.18,
  });
  disposables.push(foodGeo, foodLeafGeo, foodMat);

  for (const f of layout.foods) {
    const fg = new THREE.Group();
    for (let li = 0; li < 3; li++) {
      const lang = (li / 3) * Math.PI * 2 + 0.4;
      const leaf = new THREE.Mesh(foodLeafGeo, stageMats.leafA);
      leaf.position.set(Math.cos(lang) * 0.26, 0.08, Math.sin(lang) * 0.26);
      leaf.rotation.y = -lang;
      leaf.receiveShadow = true;
      fg.add(leaf);
    }
    const berry1 = new THREE.Mesh(foodGeo, foodMat);
    berry1.position.set(0, 0.24, 0);
    berry1.castShadow = true;
    const berry2 = new THREE.Mesh(foodGeo, foodMat);
    berry2.scale.setScalar(0.76);
    berry2.position.set(0.20, 0.18, 0.11);
    const berry3 = new THREE.Mesh(foodGeo, foodMat);
    berry3.scale.setScalar(0.70);
    berry3.position.set(-0.17, 0.17, -0.11);
    fg.add(berry1, berry2, berry3);
    const fy = getTerrainHeight(f.x, f.z, layout.stageIndex, layout.seed);
    fg.position.set(f.x, fy, f.z);
    fg.visible = !f.eaten;
    group.add(fg);
    foodMeshes.set(f.id, fg);
  }

  // 5. Clue Waystones omitted; build tasteful grounded Golden Secret Relics for layout.secrets
  const clueMeshes = new Map<string, THREE.Group>();
  const secretMeshes = new Map<string, THREE.Group>();
  if (layout.secrets.length > 0) {
    const relicBaseGeo = new THREE.CylinderGeometry(0.46, 0.62, 0.24, 8);
    const relicBaseMat = new THREE.MeshStandardMaterial({
      color: '#5a635c',
      roughness: 0.88,
      metalness: 0.08,
    });
    const relicGemGeo = new THREE.OctahedronGeometry(0.32, 0);
    const relicGemMat = new THREE.MeshStandardMaterial({
      color: '#ffd97a',
      emissive: new THREE.Color('#e09b28'),
      emissiveIntensity: 0.72,
      roughness: 0.18,
      metalness: 0.65,
    });
    const relicRingGeo = new THREE.RingGeometry(0.76, 0.96, 28);
    relicRingGeo.rotateX(-Math.PI / 2);
    const relicRingMat = new THREE.MeshBasicMaterial({
      color: '#f7cc6a',
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
    });
    disposables.push(relicBaseGeo, relicBaseMat, relicGemGeo, relicGemMat, relicRingGeo, relicRingMat);

    for (const sec of layout.secrets) {
      const sg = new THREE.Group();
      const base = new THREE.Mesh(relicBaseGeo, relicBaseMat);
      base.position.y = 0.12;
      base.castShadow = true;
      base.receiveShadow = true;

      const orb = new THREE.Mesh(relicGemGeo, relicGemMat);
      orb.name = 'SecretOrb';
      orb.position.y = 0.86;
      orb.castShadow = true;
      orb.visible = !sec.discovered;

      const ring = new THREE.Mesh(relicRingGeo, relicRingMat);
      ring.name = 'SecretRing';
      ring.position.y = 0.08;
      ring.visible = !sec.discovered;

      sg.add(base, orb, ring);
      const sy = getTerrainHeight(sec.x, sec.z, layout.stageIndex, layout.seed);
      sg.position.set(sec.x, sy, sec.z);
      group.add(sg);
      secretMeshes.set(sec.id, sg);
    }
  }

  // 5c. Stage 5 ONLY: Golden Forest Wisps (subtle subdued glow)
  const wispMeshes = new Map<string, THREE.Group>();
  if (layout.wisps.length > 0) {
    const wispCoreMat = new THREE.MeshStandardMaterial({
      color: '#f2dea0',
      emissive: new THREE.Color('#d99c38'),
      emissiveIntensity: 0.62,
      roughness: 0.22,
    });
    const wispRingMat = new THREE.MeshBasicMaterial({
      color: '#e0c272',
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
    });
    const wispGeo = new THREE.SphereGeometry(0.30, 14, 12);
    const wispGroundGeo = new THREE.RingGeometry(0.68, 0.86, 24);
    wispGroundGeo.rotateX(-Math.PI / 2);
    disposables.push(wispCoreMat, wispRingMat, wispGeo, wispGroundGeo);

    for (const w of layout.wisps) {
      const wg = new THREE.Group();
      const core = new THREE.Mesh(wispGeo, wispCoreMat);
      core.position.y = 1.32;
      const gRing = new THREE.Mesh(wispGroundGeo, wispRingMat);
      gRing.position.y = 0.10;
      wg.add(core, gRing);
      const wy = getTerrainHeight(w.x, w.z, layout.stageIndex, layout.seed);
      wg.position.set(w.x, wy, w.z);
      wg.visible = false; // Awakens when Solis is befriended!
      group.add(wg);
      wispMeshes.set(w.id, wg);
    }
  }

  // 6. Stage-Specific Puzzle Nodes & Delicate Slender Light Threads (thin & subdued!)
  const beacons: BuiltBeacon[] = [];
  const beamCoreGeo = new THREE.CylinderGeometry(0.016, 0.016, 1.0, 8, 1, true);
  beamCoreGeo.rotateX(Math.PI / 2);
  beamCoreGeo.translate(0, 0, 0.5);

  const beamHaloGeo = new THREE.CylinderGeometry(0.044, 0.044, 1.0, 8, 1, true);
  beamHaloGeo.rotateX(Math.PI / 2);
  beamHaloGeo.translate(0, 0, 0.5);

  const beaconRingGeo = new THREE.RingGeometry(1.08, 1.24, 28);
  beaconRingGeo.rotateX(-Math.PI / 2);
  disposables.push(beamCoreGeo, beamHaloGeo, beaconRingGeo);

  const chimeColors = ['#a878d9', '#4cc4b4', '#d9b55c'];

  for (const b of layout.beacons) {
    const bRoot = new THREE.Group();
    let head: THREE.Object3D | null = null;
    const headEmissiveMats: THREE.MeshStandardMaterial[] = [];
    const lunarPhaseMeshes: THREE.Object3D[] = [];

    if (b.puzzleKind === 'starlight_beacons') {
      // Stage 1: Classic rotating Starlight Beacon (.glb)
      const model = assets.cloneModel('assets/models/starlight_beacon.glb');
      const bBox = new THREE.Box3().setFromObject(model);
      model.position.y -= bBox.min.y;
      bRoot.add(model);

      head = model.getObjectByName('BeaconHead') ?? null;
      if (head) {
        head.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
            const cloned = obj.material.clone();
            if (cloned.emissive && (cloned.emissiveIntensity > 0.05 || cloned.color.getHex() > 0x999999)) {
              cloned.emissive = new THREE.Color(biome.beamColor);
              cloned.emissiveIntensity = b.active ? 0.52 : 0.0;
              headEmissiveMats.push(cloned);
            }
            obj.material = cloned;
            disposables.push(cloned);
          }
        });
      }
    } else if (b.puzzleKind === 'lunar_echo') {
      // Stage 2: Lunar Phase Dial Pillar — match carved target crest (1=Crescent, 2=Half, 3=Full)!
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.82, 1.48, 16), stageMats.stone);
      ped.position.y = 0.74;
      ped.castShadow = true;
      ped.receiveShadow = true;
      bRoot.add(ped);

      const targetMat = new THREE.MeshStandardMaterial({
        color: '#9ec0e8',
        emissive: new THREE.Color('#6492cc'),
        emissiveIntensity: 0.36,
        roughness: 0.30,
      });
      disposables.push(targetMat);
      const targetCount = b.lunarTargetPhase ?? b.index + 1;
      for (let t = 0; t < targetCount; t++) {
        const pip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), targetMat);
        const ang = (t - (targetCount - 1) * 0.5) * 0.45;
        pip.position.set(Math.sin(ang) * 0.66, 1.15, Math.cos(ang) * 0.66);
        bRoot.add(pip);
      }

      const headGroup = new THREE.Group();
      headGroup.position.y = 2.02;
      const moonMat = new THREE.MeshStandardMaterial({
        color: '#d4e2f2',
        emissive: new THREE.Color('#86b0e0'),
        emissiveIntensity: b.active ? 0.48 : 0.04,
        roughness: 0.28,
      });
      const darkMoonMat = new THREE.MeshStandardMaterial({
        color: '#1e2b45',
        roughness: 0.78,
      });
      disposables.push(moonMat, darkMoonMat);
      headEmissiveMats.push(moonMat);

      // 4 distinct visual moon phase meshes (0=New, 1=Crescent, 2=Half, 3=Full)
      const p0 = new THREE.Mesh(new THREE.SphereGeometry(0.36, 16, 12), darkMoonMat);
      const p1 = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.10, 10, 20, Math.PI * 1.15), moonMat);
      p1.rotation.z = Math.PI * 0.45;
      const p2 = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12, 0, Math.PI), moonMat);
      const p3 = new THREE.Mesh(new THREE.SphereGeometry(0.40, 16, 12), moonMat);
      lunarPhaseMeshes.push(p0, p1, p2, p3);
      for (let pi = 0; pi < lunarPhaseMeshes.length; pi++) {
        lunarPhaseMeshes[pi].visible = pi === b.currentStep;
        headGroup.add(lunarPhaseMeshes[pi]);
      }

      bRoot.add(headGroup);
      head = headGroup;
    } else if (b.puzzleKind === 'crystal_chimes') {
      // Stage 3: Psychedelic Musical Memory Prism Chimes (distinct colors & 1/2/3 harmonic tubes!)
      const dais = new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.72, 0.24, 18), stageMats.stone);
      dais.position.y = 0.12;
      dais.receiveShadow = true;
      bRoot.add(dais);

      const chimeCol = chimeColors[b.index % chimeColors.length];
      const chimeMat = new THREE.MeshStandardMaterial({
        color: chimeCol,
        emissive: new THREE.Color(chimeCol),
        emissiveIntensity: b.active ? 0.46 : 0.05,
        roughness: 0.24,
        metalness: 0.20,
      });
      disposables.push(chimeMat);
      headEmissiveMats.push(chimeMat);

      const headGroup = new THREE.Group();
      headGroup.position.y = 1.55;
      const chimeCount = b.index + 1;
      for (let c = 0; c < chimeCount; c++) {
        const ang = (c / chimeCount) * Math.PI * 2;
        const rad = chimeCount === 1 ? 0 : 0.46;
        const chime = new THREE.Mesh(new THREE.CapsuleGeometry(0.20, 0.72 + c * 0.24, 8, 14), chimeMat);
        chime.position.set(Math.cos(ang) * rad, 0.18 + c * 0.12, Math.sin(ang) * rad);
        headGroup.add(chime);
      }
      bRoot.add(headGroup);
      head = headGroup;
    } else if (b.puzzleKind === 'constellation_rings') {
      // Stage 4: Aether Constellation Ring Gate (timed dash-through circuit!)
      const base = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.58, 0.20, 18), stageMats.stone);
      base.position.y = 0.10;
      base.receiveShadow = true;
      bRoot.add(base);

      const ringMat = new THREE.MeshStandardMaterial({
        color: '#9e7aff',
        emissive: new THREE.Color('#6f3dff'),
        emissiveIntensity: b.active ? 0.58 : 0.08,
        roughness: 0.24,
      });
      disposables.push(ringMat);
      headEmissiveMats.push(ringMat);

      const headGroup = new THREE.Group();
      headGroup.position.y = 1.78;
      const outerGate = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.10, 12, 32), ringMat);
      headGroup.add(outerGate);
      for (let s = 0; s <= b.index; s++) {
        const ang = Math.PI * 0.5 + (s - b.index * 0.5) * 0.36;
        const star = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), ringMat);
        star.position.set(Math.cos(ang) * 1.48, Math.sin(ang) * 1.48, 0);
        headGroup.add(star);
      }
      bRoot.add(headGroup);
      head = headGroup;
    } else {
      // Stage 5: Heartwood Spirit Lantern (kindled by carrying a Golden Forest Wisp!)
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.64, 1.38, 10), stageMats.bark);
      ped.position.y = 0.69;
      ped.castShadow = true;
      ped.receiveShadow = true;
      bRoot.add(ped);

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.62, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
        stageMats.stone
      );
      cap.position.y = 2.12;
      bRoot.add(cap);

      const flameMat = new THREE.MeshStandardMaterial({
        color: '#edd498',
        emissive: new THREE.Color('#d99838'),
        emissiveIntensity: b.aligned ? 0.62 : 0.06,
        roughness: 0.26,
      });
      disposables.push(flameMat);
      headEmissiveMats.push(flameMat);

      const headGroup = new THREE.Group();
      headGroup.position.y = 1.75;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), flameMat);
      headGroup.add(orb);
      bRoot.add(headGroup);
      head = headGroup;
    }

    const nodeColor = b.puzzleKind === 'crystal_chimes' ? chimeColors[b.index % chimeColors.length] : biome.beamColor;

    const bRingMat = new THREE.MeshBasicMaterial({
      color: nodeColor,
      transparent: true,
      opacity: b.active ? 0.24 : 0.05,
      side: THREE.DoubleSide,
    });
    const bRing = new THREE.Mesh(beaconRingGeo, bRingMat);
    bRing.position.y = 0.09;
    bRoot.add(bRing);

    const beamGroup = new THREE.Group();
    beamGroup.position.set(0, getBeaconEmitterHeight(b.puzzleKind), 0);
    beamGroup.rotation.order = 'YXZ';
    beamGroup.visible = b.active;

    const coreMat = new THREE.MeshBasicMaterial({
      color: nodeColor,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: nodeColor,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const beamCore = new THREE.Mesh(beamCoreGeo, coreMat);
    const beamHalo = new THREE.Mesh(beamHaloGeo, haloMat);
    beamGroup.add(beamCore, beamHalo);
    bRoot.add(beamGroup);

    const initialYaw =
      b.puzzleKind === 'starlight_beacons'
        ? b.targetYaw + (b.currentStep / b.stepCount) * Math.PI * 2
        : b.targetYaw;
    if (head) head.rotation.y = initialYaw;
    beamGroup.rotation.y = initialYaw;

    const by = getTerrainHeight(b.x, b.z, layout.stageIndex, layout.seed);
    bRoot.position.set(b.x, by, b.z);
    group.add(bRoot);

    disposables.push(bRingMat, coreMat, haloMat);
    beacons.push({
      data: b,
      root: bRoot,
      head,
      headEmissiveMats,
      lunarPhaseMeshes,
      beamGroup,
      beamCore,
      beamHalo,
      ringMat: bRingMat,
      currentVisualYaw: initialYaw,
    });
  }

  // 7. Single Mystical Creature — Animated Painterly 2.5D Cutout (anatomical shader idle motion + soft shadow)
  const creatureGroup = new THREE.Group();
  const creatureTex = assets.getCreatureTexture(layout.creature.spriteFile);
  const creatureHeightMap: Record<string, { size: number; hoverY: number; typeId: number }> = {
    fairy: { size: 2.85, hoverY: 0.02, typeId: 0 },
    owl: { size: 2.65, hoverY: 0.28, typeId: 1 },
    dragon: { size: 3.35, hoverY: 0.08, typeId: 2 },
    deer: { size: 3.55, hoverY: 0.02, typeId: 3 },
    sprite: { size: 2.55, hoverY: 0.78, typeId: 4 },
  };
  const cSpec = creatureHeightMap[layout.creature.id] ?? { size: 3.0, hoverY: 0.1, typeId: 0 };
  const creatureBaseHeight = cSpec.size * 0.5 + cSpec.hoverY;

  const spriteGeo = new THREE.PlaneGeometry(cSpec.size, cSpec.size, 32, 32);
  const creatureShaderMat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: creatureTex },
      uTime: { value: 0 },
      uCreatureType: { value: cSpec.typeId },
      uVanish: { value: 0 },
      uColor: { value: new THREE.Color('#eceae4') },
      uAccent: { value: new THREE.Color(layout.creature.accentColor) },
      uFogColor: { value: new THREE.Color(biome.fogColor) },
      uFogDensity: { value: biome.fogDensity },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uCreatureType;
      uniform float uVanish;
      varying vec2 vUv;
      varying float vFogDepth;
      varying float vShimmer;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float t = uTime;
        vShimmer = 0.0;

        if (uCreatureType < 0.5) {
          // 0: Sylphie (Glade Fairy seated on mushroom)
          // Out-of-phase upper/lower gossamer wing flutters, curious head tilt, flowing hair sway, playful dangling legs
          float upperMask = smoothstep(0.36, 0.50, uv.y);
          float upperWing = smoothstep(0.46, 0.14, uv.x) * smoothstep(0.58, 0.74, uv.y);
          float lowerWing = smoothstep(0.46, 0.16, uv.x) * smoothstep(0.44, 0.54, uv.y) * (1.0 - smoothstep(0.60, 0.70, uv.y));
          float flapU = sin(t * 11.8) * 0.72 + sin(t * 23.6 + 0.4) * 0.28;
          float flapL = sin(t * 11.8 - 0.85) * 0.75 + sin(t * 23.6 - 0.3) * 0.25;
          pos.z += (flapU * 0.44 * upperWing) + (flapL * 0.34 * lowerWing);
          pos.y += (flapU * 0.11 * upperWing) + (flapL * 0.08 * lowerWing);
          pos.x += (0.48 - uv.x) * (abs(flapU) * 0.07 * upperWing + abs(flapL) * 0.05 * lowerWing);

          // Gentle breathing & torso sway (mushroom below uv.y=0.36 stays grounded)
          float breathe = sin(t * 2.1);
          pos.y += breathe * 0.045 * upperMask;
          pos.x += sin(t * 1.45 + uv.y * 2.4) * 0.032 * upperMask;

          // Curious head tilt & flowing hair breeze
          float headMask = smoothstep(0.64, 0.78, uv.y) * smoothstep(0.36, 0.48, uv.x) * (1.0 - smoothstep(0.60, 0.72, uv.x));
          float headTilt = sin(t * 1.25) * 0.09 + sin(t * 0.58) * 0.06;
          vec2 hRel = uv - vec2(0.52, 0.72);
          pos.x += (-hRel.y * headTilt) * 1.6 * headMask;
          pos.y += (hRel.x * headTilt) * 1.6 * headMask + sin(t * 2.1 + 0.6) * 0.03 * headMask;

          // Playful gentle swinging of her dangling feet on the right
          float legMask = smoothstep(0.58, 0.72, uv.x) * (1.0 - smoothstep(0.24, 0.40, uv.y));
          float legSwing = sin(t * 2.6 + 0.5) * 0.075;
          pos.x += legSwing * legMask;
          pos.z += cos(t * 2.6 + 0.5) * 0.065 * legMask;

          vShimmer = clamp(upperWing * (0.5 + 0.5 * flapU) + lowerWing * (0.5 + 0.5 * flapL), 0.0, 1.0);
        } else if (uCreatureType < 1.5) {
          // 1: Noctis (Starwing Moon Owl)
          // Lifelike curious owl head-tilt, ear-tuft twitches, folded-wing feather ruffle/shrug, tail balance-bob & chest breathing
          float bodyMask = smoothstep(0.26, 0.44, uv.y) * (1.0 - smoothstep(0.72, 0.86, uv.y));
          float breathe = sin(t * 2.2);
          pos.x += (uv.x - 0.50) * breathe * 0.042 * bodyMask;
          pos.y += breathe * 0.045 * bodyMask;

          // Curious periodic owl head-tilt (rotates head cleanly around neck pivot ~(0.44, 0.72))
          float headMask = smoothstep(0.62, 0.74, uv.y) * (1.0 - smoothstep(0.56, 0.70, uv.x));
          float tiltWave = sin(t * 1.05) + 0.42 * sin(t * 2.1 + 0.6);
          float headAngle = clamp(tiltWave, -1.0, 1.0) * 0.16;
          vec2 headRel = uv - vec2(0.43, 0.71);
          pos.x += (-headRel.y * headAngle) * 1.85 * headMask;
          pos.y += (headRel.x * headAngle) * 1.85 * headMask;
          pos.z += sin(t * 1.35) * 0.06 * headMask;

          // Subtle alert ear-tuft twitch every ~3.4s
          float tuftMask = smoothstep(0.80, 0.90, uv.y);
          float tuftPulse = pow(max(0.0, sin(t * 1.85)), 14.0) * sin(t * 22.0);
          pos.y += tuftPulse * 0.055 * tuftMask;
          pos.x += sign(uv.x - 0.43) * tuftPulse * 0.045 * tuftMask;

          // Folded right-flank wing feather shrug & starry ruffle
          float wingMask = smoothstep(0.44, 0.64, uv.x) * smoothstep(0.24, 0.48, uv.y) * (1.0 - smoothstep(0.66, 0.78, uv.y));
          float shrug = pow(max(0.0, sin(t * 1.25 - 0.7)), 4.0);
          float flutter = sin(t * 5.2 + uv.y * 8.0) * 0.035 + shrug * 0.14;
          pos.x += flutter * wingMask;
          pos.z += (flutter * 1.2 + shrug * 0.16) * wingMask;
          pos.y += shrug * 0.07 * wingMask;

          // Tail feathers balance-bob at bottom-right
          float tailMask = smoothstep(0.60, 0.78, uv.x) * (1.0 - smoothstep(0.22, 0.38, uv.y));
          pos.y += sin(t * 2.2 + 1.1) * 0.075 * tailMask;
          pos.x += cos(t * 1.6) * 0.05 * tailMask;

          vShimmer = wingMask * (0.35 + 0.65 * (0.5 + 0.5 * sin(t * 3.6 + uv.x * 14.0 - uv.y * 10.0)));
        } else if (uCreatureType < 2.5) {
          // 2: Vesper (Perched Jade Dragon)
          // Majestic rhythmic wing flaps with periodic deep stretch, sinuous traveling-wave tail swish, regal head-bob & deep breathing
          float bodyMask = smoothstep(0.28, 0.46, uv.y) * (1.0 - smoothstep(0.72, 0.88, uv.y));
          float breathe = sin(t * 1.85);
          pos.x += (uv.x - 0.46) * breathe * 0.068 * bodyMask;
          pos.y += breathe * 0.068 * bodyMask;

          // Left & right spread emerald wings with periodic deep stretch
          float leftWing = smoothstep(0.36, 0.14, uv.x) * smoothstep(0.38, 0.66, uv.y);
          float rightWing = smoothstep(0.56, 0.86, uv.x) * smoothstep(0.32, 0.68, uv.y);
          float wings = clamp(leftWing + rightWing, 0.0, 1.0);
          float deepStretch = pow(max(0.0, sin(t * 0.65)), 6.0) * 0.45;
          float wFlap = sin(t * 2.4 - 0.55) * 0.82 + deepStretch;
          pos.y += wFlap * 0.28 * wings;
          pos.z += (wFlap * 0.46 + 0.06) * wings;
          pos.x += (uv.x - 0.48) * deepStretch * 0.14 * wings;

          // Regal head bob, neck sway & curious tilt
          float headMask = smoothstep(0.60, 0.78, uv.y) * smoothstep(0.60, 0.44, uv.x) * smoothstep(0.24, 0.36, uv.x);
          float headTilt = sin(t * 1.35) * 0.11;
          vec2 hRel = uv - vec2(0.44, 0.72);
          pos.x += (-hRel.y * headTilt) * 1.5 * headMask + sin(t * 1.2) * 0.065 * headMask;
          pos.y += (hRel.x * headTilt) * 1.5 * headMask + sin(t * 1.85 + 0.65) * 0.10 * headMask;

          // Sinuous traveling-wave tail swish across the coiled tail
          float tailMask = (1.0 - smoothstep(0.16, 0.38, uv.y)) * smoothstep(0.28, 0.44, uv.x);
          float tailWave = sin(t * 3.1 - uv.x * 7.5);
          pos.x += tailWave * 0.20 * tailMask;
          pos.y += cos(t * 3.1 - uv.x * 6.0) * 0.095 * tailMask;
          pos.z += sin(t * 2.3 + uv.x * 5.0) * 0.14 * tailMask;

          vShimmer = clamp(wings * 0.45 * (0.5 + 0.5 * wFlap) + tailMask * 0.18, 0.0, 1.0);
        } else if (uCreatureType < 3.5) {
          // 3: Aurelia (Star-Speckled Deer)
          // Grounded hooves, crisp periodic alternating ear twitches, graceful head/antler tilt, cute tail flick & twinkling starlight coat
          float groundMask = smoothstep(0.16, 0.40, uv.y);
          float breathe = sin(t * 1.75);
          pos.y += breathe * 0.052 * groundMask;
          pos.x += (uv.x - 0.52) * breathe * 0.036 * groundMask;

          // Graceful head & antler tilt / alert look-around
          float headMask = smoothstep(0.52, 0.70, uv.y) * smoothstep(0.58, 0.36, uv.x);
          float headAngle = sin(t * 1.05) * 0.10 + sin(t * 0.48) * 0.06;
          vec2 hRel = uv - vec2(0.36, 0.64);
          pos.x += (-hRel.y * headAngle) * 1.7 * headMask + sin(t * 1.15) * 0.08 * headMask;
          pos.y += (hRel.x * headAngle) * 1.7 * headMask + sin(t * 1.75 + 0.5) * 0.085 * headMask;
          pos.z += sin(t * 1.45) * 0.09 * headMask;

          // Crisp periodic alternating ear twitches (left ear ~x=0.25, right ear ~x=0.44, y=0.72..0.80)
          float leftEar = smoothstep(0.32, 0.21, uv.x) * smoothstep(0.68, 0.75, uv.y) * (1.0 - smoothstep(0.79, 0.85, uv.y));
          float rightEar = smoothstep(0.37, 0.44, uv.x) * (1.0 - smoothstep(0.49, 0.54, uv.x)) * smoothstep(0.68, 0.75, uv.y) * (1.0 - smoothstep(0.79, 0.85, uv.y));
          float twitchL = pow(max(0.0, sin(t * 1.35)), 18.0) * sin(t * 28.0);
          float twitchR = pow(max(0.0, sin(t * 1.35 + 1.9)), 18.0) * sin(t * 28.0);
          pos.y += (twitchL * 0.08 * leftEar) + (twitchR * 0.08 * rightEar);
          pos.x += (-twitchL * 0.06 * leftEar) + (twitchR * 0.06 * rightEar);

          // Cute quick periodic tail flick on right rump (~x=0.73..0.82, y=0.40..0.54)
          float tailMask = smoothstep(0.70, 0.78, uv.x) * smoothstep(0.36, 0.44, uv.y) * (1.0 - smoothstep(0.52, 0.60, uv.y));
          float tailFlick = pow(max(0.0, sin(t * 1.65 + 0.8)), 12.0) * sin(t * 20.0);
          pos.y += tailFlick * 0.09 * tailMask;
          pos.x += tailFlick * 0.07 * tailMask;

          // Twinkling starlight constellation ripple across flank
          float coatMask = smoothstep(0.32, 0.48, uv.x) * (1.0 - smoothstep(0.74, 0.84, uv.x)) * smoothstep(0.34, 0.48, uv.y) * (1.0 - smoothstep(0.62, 0.74, uv.y));
          vShimmer = coatMask * (0.45 + 0.55 * (0.5 + 0.5 * sin(t * 4.2 + uv.x * 18.0 + uv.y * 14.0)));
        } else {
          // 4: Solis (Golden Starlight Sprite)
          // Lively double-harmonic butterfly wing-flaps, flowing hair & beckoning hand wave, buoyant mid-air leg flutter
          float wingMask = smoothstep(0.54, 0.22, uv.x) * smoothstep(0.42, 0.64, uv.y);
          float flap = sin(t * 10.6) * 0.76 + sin(t * 21.2 + 0.4) * 0.24;
          pos.z += flap * 0.48 * wingMask;
          pos.y += flap * 0.18 * wingMask;
          pos.x += (0.50 - uv.x) * abs(flap) * 0.08 * wingMask;

          // Flowing golden hair & playful beckoning hand on the right
          float handHairMask = smoothstep(0.48, 0.64, uv.x) * smoothstep(0.40, 0.68, uv.y);
          pos.y += sin(t * 3.8 + uv.x * 6.0) * 0.085 * handHairMask;
          pos.x += cos(t * 2.9 + uv.y * 5.0) * 0.055 * handHairMask;

          // Buoyant mid-air leg sway/kick
          float legMask = (1.0 - smoothstep(0.30, 0.44, uv.y)) * smoothstep(0.24, 0.40, uv.x);
          pos.x += sin(t * 3.4 + uv.y * 5.0) * 0.095 * legMask;
          pos.z += cos(t * 3.4) * 0.08 * legMask;

          vShimmer = wingMask * (0.55 + 0.45 * flap);
        }

        // Soft inward spiral convergence toward the glowing heart point on vanish
        if (uVanish > 0.001) {
          vec2 center = vec2(0.5, 0.52);
          vec2 rel = uv - center;
          float angle = uVanish * uVanish * 1.15;
          float ca = cos(angle);
          float sa = sin(angle);
          vec2 rotated = vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
          float pull = uVanish * uVanish * 0.82;
          pos.xy = mix(pos.xy, vec2(rotated.x, rotated.y) * (1.0 - pull), uVanish * 0.75);
        }

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uVanish;
      uniform vec3 uColor;
      uniform vec3 uAccent;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec2 vUv;
      varying float vFogDepth;
      varying float vShimmer;

      void main() {
        vec4 tex = texture2D(uMap, vUv);
        if (tex.a < 0.08) discard;

        vec3 col = tex.rgb * uColor;
        // Subtle iridescent shimmer on fluttering wings / starry coat
        col += uAccent * vShimmer * 0.16;

        float alpha = tex.a;
        if (uVanish > 0.001) {
          // Softly bloom into pure warm starlight as the creature collapses into a bright point
          float glowMix = smoothstep(0.08, 0.78, uVanish);
          vec3 starCore = mix(uAccent, vec3(1.0, 0.98, 0.92), 0.72) * (1.35 + glowMix * 0.95);
          col = mix(col, starCore, glowMix);
          // Smooth, soft edge-inward feathering right at the end of collapse
          float radial = length((vUv - vec2(0.5, 0.52)) * 2.0);
          float softShrinkAlpha = 1.0 - smoothstep(0.45, 1.0, uVanish + radial * uVanish * 0.35);
          alpha *= softShrinkAlpha;
        }

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const creatureSpriteMesh = new THREE.Mesh(spriteGeo, creatureShaderMat);
  creatureSpriteMesh.position.y = creatureBaseHeight;
  creatureGroup.add(creatureSpriteMesh);
  disposables.push(spriteGeo, creatureShaderMat);

  // Soft grounded contact shadow beneath the painterly creature
  const cShadowGeo = new THREE.PlaneGeometry(cSpec.size * 0.78, cSpec.size * 0.78);
  cShadowGeo.rotateX(-Math.PI / 2);
  const cShadowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    uniforms: { uOpacity: { value: 0.42 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float alpha = (1.0 - smoothstep(0.15, 1.0, d)) * uOpacity;
        gl_FragColor = vec4(0.02, 0.03, 0.06, alpha);
      }
    `,
  });
  const cShadow = new THREE.Mesh(cShadowGeo, cShadowMat);
  cShadow.position.y = 0.05;
  creatureGroup.add(cShadow);
  disposables.push(cShadowGeo, cShadowMat);

  const cRingGeo = new THREE.RingGeometry(1.02, 1.18, 28);
  cRingGeo.rotateX(-Math.PI / 2);
  const cRingMat = new THREE.MeshBasicMaterial({
    color: layout.creature.accentColor,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
  });
  const cRing = new THREE.Mesh(cRingGeo, cRingMat);
  cRing.position.y = 0.08;
  creatureGroup.add(cRing);
  disposables.push(cRingGeo, cRingMat);

  // Delicate ambient orbiting stardust motes around the living creature
  const moteCount = 12;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const ang = (i / moteCount) * Math.PI * 2;
    const rad = 0.85 + (i % 3) * 0.35;
    motePos[i * 3 + 0] = Math.cos(ang) * rad;
    motePos[i * 3 + 1] = 0.55 + (i % 4) * 0.55 + cSpec.hoverY * 0.5;
    motePos[i * 3 + 2] = Math.sin(ang) * rad;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: layout.creature.accentColor,
    map: assets.textures.softGlow,
    size: 0.16,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const creatureAmbientMotes = new THREE.Points(moteGeo, moteMat);
  creatureGroup.add(creatureAmbientMotes);
  disposables.push(moteGeo, moteMat);

  const creatureY = getTerrainHeight(layout.creature.x, layout.creature.z, layout.stageIndex, layout.seed);
  creatureGroup.position.set(layout.creature.x, creatureY, layout.creature.z);
  creatureGroup.visible = !layout.creature.befriended;
  group.add(creatureGroup);

  const creatureWings: THREE.Object3D[] = [];

  // Subtle, very fine magic dust + bright glowing starlight point when the fox activates/befriends the creature
  const creatureAccentCol = new THREE.Color(layout.creature.accentColor);
  const goldDustCol = new THREE.Color('#fff0c4');
  const pearlDustCol = new THREE.Color('#fffdf7');
  const tmpDustCol = new THREE.Color();

  // Layer A: 120 very fine, delicate drifting magic dust motes
  const burstCount = 120;
  const burstPos = new Float32Array(burstCount * 3);
  const burstColors = new Float32Array(burstCount * 3);
  const creatureBurstVelocities = new Float32Array(burstCount * 3);
  for (let i = 0; i < burstCount; i++) {
    const phi = Math.acos(1 - (2 * (i + 0.5)) / burstCount);
    const theta = Math.PI * (1 + Math.sqrt(5)) * i;
    const dirX = Math.sin(phi) * Math.cos(theta);
    const dirY = Math.cos(phi);
    const dirZ = Math.sin(phi) * Math.sin(theta);

    const startR = 0.08 + (i % 7) * 0.08;
    burstPos[i * 3 + 0] = dirX * startR;
    burstPos[i * 3 + 1] = creatureBaseHeight + 0.18 + dirY * (0.14 + (i % 5) * 0.09);
    burstPos[i * 3 + 2] = dirZ * startR;

    const speed = 0.42 + (i % 6) * 0.15;
    creatureBurstVelocities[i * 3 + 0] = dirX * speed;
    creatureBurstVelocities[i * 3 + 1] = dirY * speed * 0.55 + 0.34;
    creatureBurstVelocities[i * 3 + 2] = dirZ * speed;

    const mixKind = i % 3;
    if (mixKind === 0) tmpDustCol.copy(creatureAccentCol).lerp(pearlDustCol, 0.35);
    else if (mixKind === 1) tmpDustCol.copy(goldDustCol);
    else tmpDustCol.copy(pearlDustCol);
    burstColors[i * 3 + 0] = tmpDustCol.r;
    burstColors[i * 3 + 1] = tmpDustCol.g;
    burstColors[i * 3 + 2] = tmpDustCol.b;
  }
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(burstPos, 3));
  burstGeo.setAttribute('color', new THREE.BufferAttribute(burstColors, 3));
  const burstMat = new THREE.PointsMaterial({
    vertexColors: true,
    map: assets.textures.softGlow,
    size: 0.068,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const creatureBurst = new THREE.Points(burstGeo, burstMat);
  creatureBurst.position.set(layout.creature.x, creatureY, layout.creature.z);
  creatureBurst.visible = false;
  group.add(creatureBurst);
  disposables.push(burstGeo, burstMat);

  // Layer B: 72 ultra-fine twinkling stardust pinpoints gently rising & dispersing
  const sparkleCount = 72;
  const sparklePos = new Float32Array(sparkleCount * 3);
  const sparkleColors = new Float32Array(sparkleCount * 3);
  const creatureSparkleVelocities = new Float32Array(sparkleCount * 3);
  for (let i = 0; i < sparkleCount; i++) {
    const ang = (i / sparkleCount) * Math.PI * 2 + (i % 4) * 0.37;
    const rad = 0.06 + (i % 6) * 0.06;
    sparklePos[i * 3 + 0] = Math.cos(ang) * rad;
    sparklePos[i * 3 + 1] = creatureBaseHeight + 0.20 + ((i % 9) - 4) * 0.08;
    sparklePos[i * 3 + 2] = Math.sin(ang) * rad;

    const spd = 0.55 + (i % 5) * 0.16;
    creatureSparkleVelocities[i * 3 + 0] = Math.cos(ang) * spd;
    creatureSparkleVelocities[i * 3 + 1] = 0.45 + (i % 5) * 0.18;
    creatureSparkleVelocities[i * 3 + 2] = Math.sin(ang) * spd;

    tmpDustCol.copy(i % 2 === 0 ? pearlDustCol : goldDustCol);
    sparkleColors[i * 3 + 0] = tmpDustCol.r;
    sparkleColors[i * 3 + 1] = tmpDustCol.g;
    sparkleColors[i * 3 + 2] = tmpDustCol.b;
  }
  const sparkleGeo = new THREE.BufferGeometry();
  sparkleGeo.setAttribute('position', new THREE.BufferAttribute(sparklePos, 3));
  sparkleGeo.setAttribute('color', new THREE.BufferAttribute(sparkleColors, 3));
  const sparkleMat = new THREE.PointsMaterial({
    vertexColors: true,
    map: assets.textures.softGlow,
    size: 0.046,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const creatureBurstSparkles = new THREE.Points(sparkleGeo, sparkleMat);
  creatureBurstSparkles.position.set(layout.creature.x, creatureY, layout.creature.z);
  creatureBurstSparkles.visible = false;
  group.add(creatureBurstSparkles);
  disposables.push(sparkleGeo, sparkleMat);

  // Layer C: Bright glowing starlight pinpoint that the creature softly collapses into
  const vanishPointGeo = new THREE.PlaneGeometry(1.4, 1.4);
  const creatureVanishPointMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uAccent: { value: new THREE.Color(layout.creature.accentColor) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uAccent;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Crisp bright starlight pinpoint + soft halo + delicate 4-point star glint
        float core = exp(-r * r * 26.0);
        float halo = exp(-r * r * 5.2) * 0.55;
        float crossH = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 3.8);
        float crossV = exp(-abs(p.x) * 18.0) * exp(-abs(p.y) * 3.8);
        float twinkle = 0.88 + 0.12 * sin(uTime * 14.0);
        float star = (crossH + crossV) * 0.42 * twinkle;

        vec3 col = mix(uAccent, vec3(1.0, 0.99, 0.94), clamp(core * 1.15 + star * 0.5, 0.0, 1.0));
        float lum = (core * 1.65 + halo + star) * uIntensity;
        gl_FragColor = vec4(col * lum, clamp(lum, 0.0, 1.0));
      }
    `,
  });
  const creatureVanishPoint = new THREE.Mesh(vanishPointGeo, creatureVanishPointMat);
  creatureVanishPoint.position.set(layout.creature.x, creatureY + creatureBaseHeight + 0.22, layout.creature.z);
  creatureVanishPoint.visible = false;
  group.add(creatureVanishPoint);
  disposables.push(vanishPointGeo, creatureVanishPointMat);

  // 8. Exit Landmark
  const exitGroup = new THREE.Group();
  let portalArchGroup: THREE.Group | null = null;
  let portalVortexMat: THREE.ShaderMaterial | null = null;
  let shrineRingMat: THREE.MeshBasicMaterial | null = null;
  const exitY = getTerrainHeight(layout.exitPos.x, layout.exitPos.z, layout.stageIndex, layout.seed);

  if (layout.exitKind === 'portal') {
    // Simple, thin vertical swirling disc portal (subdued glow)
    portalArchGroup = new THREE.Group();

    const vortexGeo = new THREE.CircleGeometry(2.05, 56);
    portalVortexMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color(biome.waterGlow) },
        uColorB: { value: new THREE.Color(biome.creature.accentColor) },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);

          // Crisp layered counter-rotating spiral vortex arms
          float swirlA = sin(ang * 4.0 + r * 10.5 - uTime * 3.1) * 0.5 + 0.5;
          float swirlB = sin(ang * 7.0 - r * 7.0 + uTime * 2.0) * 0.5 + 0.5;
          float spiral = pow(swirlA * 0.72 + swirlB * 0.28, 1.35);

          // Deep cosmic vortex troughs contrasting with subdued swirling arms
          vec3 deepVoid = mix(uColorA, uColorB, 0.5) * 0.20;
          vec3 armCol = mix(uColorA, uColorB, swirlA);
          vec3 col = mix(deepVoid, armCol * 0.76, spiral);

          // Gentle inner heart and subtle outer rim
          float core = exp(-r * r * 11.0);
          float rim = smoothstep(0.76, 0.91, r) * (1.0 - smoothstep(0.91, 1.0, r));
          float edgeFade = 1.0 - smoothstep(0.78, 1.0, r);

          col += vec3(0.78, 0.88, 0.94) * (core * 0.28 + rim * 0.20);
          float alpha = edgeFade * (0.54 + 0.32 * spiral + core * 0.16) + rim * 0.34;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.84));
        }
      `,
    });

    const vortex = new THREE.Mesh(vortexGeo, portalVortexMat);
    vortex.position.set(0, getExitAnchorHeight('portal'), 0);
    portalArchGroup.add(vortex);

    portalArchGroup.visible = layout.portalActivated;
    portalArchGroup.scale.setScalar(layout.portalActivated ? 1.0 : 0.01);
    exitGroup.add(portalArchGroup);
    disposables.push(vortexGeo, portalVortexMat);
  } else {
    const denModel = assets.cloneModel('assets/models/fox_den.glb');
    const dBox = new THREE.Box3().setFromObject(denModel);
    denModel.position.y -= dBox.min.y;
    exitGroup.add(denModel);

    const sRingGeo = new THREE.RingGeometry(2.75, 3.05, 32);
    sRingGeo.rotateX(-Math.PI / 2);
    shrineRingMat = new THREE.MeshBasicMaterial({
      color: '#e0b970',
      transparent: true,
      opacity: layout.portalActivated ? 0.34 : 0.08,
      side: THREE.DoubleSide,
    });
    const sRing = new THREE.Mesh(sRingGeo, shrineRingMat);
    sRing.position.y = 0.12;
    exitGroup.add(sRing);
    disposables.push(sRingGeo, shrineRingMat);
  }

  exitGroup.position.set(layout.exitPos.x, exitY, layout.exitPos.z);
  exitGroup.rotation.y = Math.atan2(-layout.exitPos.x, -layout.exitPos.z);
  group.add(exitGroup);

  // 9. Soft Passing Ground Mist Billows
  const mistPlanes: THREE.Mesh[] = [];
  const mistGeo = new THREE.PlaneGeometry(36, 7.2);
  const mistMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(biome.mistColor) },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float d = length(p * vec2(1.0, 1.2));
        float soft = pow(max(0.0, 1.0 - smoothstep(0.15, 1.0, d)), 1.8);
        gl_FragColor = vec4(uColor, soft * 0.07);
      }
    `,
  });
  disposables.push(mistGeo, mistMat);

  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(mistGeo, mistMat);
    const ang = (i / 8) * Math.PI * 2;
    const rad = 28 + (i % 3) * 24;
    m.position.set(Math.cos(ang) * rad, 2.8 + (i % 2) * 1.1, Math.sin(ang) * rad);
    m.rotation.y = ang + Math.PI * 0.5;
    group.add(m);
    mistPlanes.push(m);
  }

  // 10. Subtle Volumetric God-Ray Light Shafts slanting down across the landscape
  const godRayGeo = new THREE.CylinderGeometry(2.4, 7.6, 56, 12, 1, true);
  const godRayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: {
        value: new THREE.Color(
          biome.atmosphereMode === 'psychedelic'
            ? '#a67ae8'
            : biome.atmosphereMode === 'ultraviolet'
              ? '#6a38e0'
              : biome.sunColor
        ),
      },
      uOpacity: {
        value:
          biome.atmosphereMode === 'psychedelic'
            ? 0.036
            : biome.atmosphereMode === 'ultraviolet'
              ? 0.042
              : 0.032,
      },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalDir = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      void main() {
        float edgeFade = pow(abs(dot(vNormalDir, vViewDir)), 1.65);
        float vertFade = smoothstep(0.0, 0.28, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));
        float shimmer = 0.78 + 0.22 * sin(vUv.x * 18.84 + uTime * 0.45);
        float alpha = edgeFade * vertFade * shimmer * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  disposables.push(godRayGeo, godRayMat);

  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 + 0.35;
    const rad = 22 + (i % 3) * 28;
    const rx = Math.cos(ang) * rad;
    const rz = Math.sin(ang) * rad;
    const ry = getTerrainHeight(rx, rz, layout.stageIndex, layout.seed);
    const shaft = new THREE.Mesh(godRayGeo, godRayMat);
    shaft.position.set(rx, ry + 24, rz);
    shaft.rotation.z = -0.24;
    shaft.rotation.x = 0.14;
    group.add(shaft);
  }

  // 11. Stage 2 Lunar Storm: Reusable 3D Jagged Branching Lightning Bolts + Crater Impact Flash
  const lightningBolts: LightningBoltVisual[] = [];
  if (biome.atmosphereMode === 'lightning') {
    const impactGeo = new THREE.CircleGeometry(7.5, 24);
    impactGeo.rotateX(-Math.PI / 2);
    disposables.push(impactGeo);

    for (let bi = 0; bi < 3; bi++) {
      const boltGroup = new THREE.Group();
      const coreMat = new THREE.MeshBasicMaterial({
        color: '#e8f2ff',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const glowMat = new THREE.MeshBasicMaterial({
        color: '#7ab4e8',
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      disposables.push(coreMat, glowMat);

      // Build jagged main trunk from y=88 down to y=0 + 2 side forks
      const segCount = 11;
      let px = 0;
      let pz = 0;
      const pts: THREE.Vector3[] = [new THREE.Vector3(0, 88, 0)];
      for (let s = 1; s <= segCount; s++) {
        const t = s / segCount;
        const y = 88 * (1 - t);
        const jitter = s === segCount ? 0 : (1 - t * 0.45) * 4.2;
        px += Math.sin(bi * 7.3 + s * 3.1) * jitter;
        pz += Math.cos(bi * 5.1 + s * 2.7) * jitter;
        pts.push(new THREE.Vector3(px, y, pz));
      }

      const addBoltSegment = (a: THREE.Vector3, b: THREE.Vector3, coreR: number, glowR: number) => {
        const dir = new THREE.Vector3().subVectors(b, a);
        const len = dir.length();
        if (len < 0.01) return;
        const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        const quat = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir.clone().normalize()
        );
        const cGeo = new THREE.CylinderGeometry(coreR * 0.85, coreR, len, 6, 1, true);
        const gGeo = new THREE.CylinderGeometry(glowR * 0.85, glowR, len, 6, 1, true);
        disposables.push(cGeo, gGeo);

        const cMesh = new THREE.Mesh(cGeo, coreMat);
        cMesh.position.copy(mid);
        cMesh.quaternion.copy(quat);
        const gMesh = new THREE.Mesh(gGeo, glowMat);
        gMesh.position.copy(mid);
        gMesh.quaternion.copy(quat);
        boltGroup.add(cMesh, gMesh);
      };

      for (let s = 0; s < pts.length - 1; s++) {
        const taper = 1.0 - (s / pts.length) * 0.35;
        addBoltSegment(pts[s], pts[s + 1], 0.16 * taper, 0.56 * taper);
        if (s === 3 || s === 6) {
          const branchStart = pts[s];
          const sign = s === 3 ? 1 : -1;
          const bMid = new THREE.Vector3(
            branchStart.x + sign * (4.5 + bi * 1.4),
            branchStart.y - 10,
            branchStart.z - sign * 3.2
          );
          const bEnd = new THREE.Vector3(
            bMid.x + sign * 5.2,
            bMid.y - 11,
            bMid.z + sign * 2.6
          );
          addBoltSegment(branchStart, bMid, 0.10, 0.34);
          addBoltSegment(bMid, bEnd, 0.07, 0.22);
        }
      }

      const impactMesh = new THREE.Mesh(impactGeo, glowMat);
      impactMesh.position.set(pts[pts.length - 1].x, 0.35, pts[pts.length - 1].z);
      boltGroup.add(impactMesh);
      boltGroup.visible = false;
      group.add(boltGroup);

      lightningBolts.push({ group: boltGroup, coreMat, glowMat, impactMesh });
    }
  }

  return {
    group,
    groundMesh,
    creatureGroup,
    creatureSpriteMesh,
    creatureShaderMat,
    creatureBaseHeight,
    creatureAmbientMotes,
    creatureWings,
    creatureBurst,
    creatureBurstVelocities,
    creatureBurstSparkles,
    creatureSparkleVelocities,
    creatureVanishPoint,
    creatureVanishPointMat,
    exitGroup,
    portalArchGroup,
    portalVortexMat,
    shrineRingMat,
    beacons,
    wispMeshes,
    waterShaderMat,
    foodMeshes,
    clueMeshes,
    secretMeshes,
    mistPlanes,
    godRayMat,
    lightningBolts,
    ambientFireflies: null,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
