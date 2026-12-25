import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import { BIOMES, BiomeSpec, BONUS_GOLDEN_CREATURE } from './biomes';
import {
  BestiaryRecord,
  CameraMode,
  ContextTarget,
  GameHandle,
  GameScreen,
  GameStateSnapshot,
  StageLayout,
} from './types';
import {
  generateStageLayout,
  getTerrainHeight,
  isPointInWater,
  resolveFoxCollisions,
} from './worldGen';
import {
  AssetLibrary,
  buildStageScene,
  BuiltStageScene,
  createSkyDome,
  FoxRig,
  getBeaconEmitterHeight,
  getExitAnchorHeight,
} from './sceneBuilder';
import { WhisperAudio } from './audio';
import { InputController } from './input';
import { WhisperUi } from './ui';

const LUNAR_PHASE_NAMES = ['New Moon', 'Crescent Moon', 'Half Moon', 'Full Moon'];

class WhisperwildGame {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private colorGradePass: ShaderPass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private timer = new THREE.Timer();

  // Constant light rig (never added/removed mid-gameplay to prevent shader recompiles)
  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private creatureLight: THREE.PointLight;
  private exitLight: THREE.PointLight;
  private fog: THREE.FogExp2;

  private sky: ReturnType<typeof createSkyDome>;
  private assets = new AssetLibrary();
  private audio = new WhisperAudio();
  private ui: WhisperUi;
  private input: InputController;

  private foxRig!: FoxRig;
  private stageScene: BuiltStageScene | null = null;
  private layouts: StageLayout[] = [];
  private currentStage = 0;
  private playthroughSeed = 1;

  // Game state
  private screen: GameScreen = 'title';
  private cameraMode: CameraMode = 'third';
  private energy = 100;
  private readonly maxEnergy = 100;
  private score = 0;
  private bestiary: BestiaryRecord[] = [];
  private bonusCreatureUnlocked = false;
  private activeContext: ContextTarget | null = null;
  private portalMaterializeProgress = 0;
  private dormantHintShown = false;
  private dormantBeaconHintShown = false;
  private creatureVanishTimer = -1;

  // Stage-specific varied puzzle state
  private carryingWispId: string | null = null; // Stage 5 Golden Forest Wisp ONLY
  private constellationTimer = 0; // Stage 4 Timed Thermal Dash Circuit
  private readonly constellationDuration = 32.0;
  private wrongChimeCooldown = 0;
  private chimeDemoTimer = -1; // Stage 3 Musical Memory sequence demo playback
  private chimeDemoLastStep = -1;
  private envRT: THREE.WebGLRenderTarget | null = null;

  // Stage 2 Lunar Lightning state
  private lightningCooldown = 2.6;
  private lightningFlash = 0;
  private lightningStrikeTimer = 0;
  private lightningActiveIdx = -1;

  // Fox kinematics (Earth-normal gravity & smooth traversal)
  private foxX = 0;
  private foxY = 0;
  private foxZ = 0;
  private foxYaw = 0;
  private foxVelForward = 0;
  private foxVelTurn = 0;
  private gaitPhase = 0;
  private eatAnimTimer = 0;
  private readonly eatAnimDuration = 1.18;
  private foxInWater = false;
  private clickDest: THREE.Vector3 | null = null;
  private pointerTurnYaw: number | null = null;
  private destRing: THREE.Mesh;

  // Camera smoothing
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camYaw = 0;
  private camFocusY = 0;
  private camInitialized = false;
  private camDirTmp = new THREE.Vector3();

  // Temporary directional hint arrow (scroll up)
  private hintTimer = 0;
  private readonly hintDuration = 3.6;
  private lastHintTargetLabel: string | null = null;

  // Simulation time (freezes cleanly on pause!)
  private simTime = 0;
  private rafId = 0;
  private ready = false;

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.00;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene = new THREE.Scene();
    this.fog = new THREE.FogExp2('#295750', 0.0026);
    this.scene.fog = this.fog;

    this.bakeEnvironmentMap(BIOMES[0]);

    this.camera = new THREE.PerspectiveCamera(
      56,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.15,
      520
    );

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // Subdued, disciplined selective bloom so nothing blows out or looks overly neon
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(
        Math.max(1, Math.floor(window.innerWidth * 0.5)),
        Math.max(1, Math.floor(window.innerHeight * 0.5))
      ),
      0.11,
      0.32,
      0.94
    );
    this.composer.addPass(this.bloomPass);

    // Painterly filmic contrast, Stage 3 Psychedelic iridescent wave, and Stage 4 Dark/UV blacklight shader
    this.colorGradePass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uVignette: { value: 0.16 },
        uSaturation: { value: 1.04 },
        uUvMix: { value: 0.0 },
        uPsychedelicMix: { value: 0.0 },
        uTime: { value: 0.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uVignette;
        uniform float uSaturation;
        uniform float uUvMix;
        uniform float uPsychedelicMix;
        uniform float uTime;
        varying vec2 vUv;

        vec3 hueShift(vec3 c, float angle) {
          const vec3 k = vec3(0.57735, 0.57735, 0.57735);
          float cosA = cos(angle);
          return c * cosA + cross(k, c) * sin(angle) + k * dot(k, c) * (1.0 - cosA);
        }

        void main() {
          vec2 uv = vUv;
          if (uPsychedelicMix > 0.01) {
            float wave = sin(uv.y * 14.0 + uTime * 1.4) * 0.0014 * uPsychedelicMix;
            uv.x = clamp(uv.x + wave, 0.001, 0.999);
          }

          vec4 tex = texture2D(tDiffuse, uv);
          vec3 col = tex.rgb;
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);

          if (uPsychedelicMix > 0.01) {
            // Surreal, gently shifting iridescent hue drift (subdued & painterly, never blinding)
            float phase = sin(vUv.x * 5.0 + vUv.y * 3.5 + uTime * 0.65) * 0.55 + cos(luma * 4.2 - uTime * 0.45) * 0.35;
            vec3 shifted = hueShift(col, phase * 0.52);
            col = mix(col, shifted, uPsychedelicMix);
          }

          if (uUvMix > 0.01) {
            // Dark/UV blacklight grade: deep obsidian-indigo shadows with subtle
            // electric-violet, cyan-blue, and magenta UV fluorescence on bright/saturated accents
            float maxC = max(col.r, max(col.g, col.b));
            float minC = min(col.r, min(col.g, col.b));
            float chroma = maxC - minC;
            vec3 uvDark = pow(max(col, vec3(0.0)), vec3(1.22, 1.28, 1.06)) * vec3(0.68, 0.64, 0.94);
            uvDark += vec3(0.018, 0.010, 0.052) * (1.0 - smoothstep(0.0, 0.45, luma));
            float uvReact = smoothstep(0.24, 0.78, luma + chroma * 0.65);
            vec3 uvGlowTint = mix(
              vec3(0.56, 0.32, 0.98),
              vec3(0.22, 0.78, 0.96),
              clamp(col.g * 1.1 + col.b * 0.45 - col.r * 0.5, 0.0, 1.0)
            );
            uvGlowTint = mix(uvGlowTint, vec3(0.90, 0.28, 0.84), clamp((col.r - col.g) * 1.35, 0.0, 0.7));
            vec3 uvCol = mix(uvDark, max(uvDark, col * 0.82 + uvGlowTint * 0.24), uvReact * 0.68);
            col = mix(col, uvCol, uUvMix);
          }

          vec2 d = (vUv - 0.5) * 1.42;
          float vig = 1.0 - dot(d, d) * uVignette;
          col *= clamp(vig, 0.78, 1.0);
          gl_FragColor = vec4(col, tex.a);
        }
      `,
    });
    this.composer.addPass(this.colorGradePass);
    this.composer.addPass(new OutputPass());

    this.sky = createSkyDome();
    this.scene.add(this.sky.mesh);

    // Constant 3-point + 2 focal point lights
    this.hemiLight = new THREE.HemisphereLight('#bdf0e4', '#24422a', 1.40);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#f2d399', 2.35);
    this.sunLight.position.set(28, 52, 24);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.radius = 2.6;
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 165;
    const sc = 46;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.00025;
    this.sunLight.shadow.normalBias = 0.038;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight('#76d4c8', 0.65);
    this.rimLight.position.set(-26, 22, -30);
    this.scene.add(this.rimLight);

    // Subtle localized creature glow so targets stay atmospheric and never glare
    this.creatureLight = new THREE.PointLight('#76d8d4', 3.2, 10, 2.0);
    this.scene.add(this.creatureLight);

    this.exitLight = new THREE.PointLight('#7ef7ea', 0, 18, 1.8);
    this.scene.add(this.exitLight);

    // Click destination ring
    const destGeo = new THREE.RingGeometry(0.45, 0.62, 24);
    destGeo.rotateX(-Math.PI / 2);
    const destMat = new THREE.MeshBasicMaterial({
      color: '#ffe394',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    this.destRing = new THREE.Mesh(destGeo, destMat);
    this.destRing.visible = false;
    this.scene.add(this.destRing);

    // UI
    this.ui = new WhisperUi({
      onStart: () => this.startGame(),
      onResume: () => this.resume(),
      onRestart: () => this.startGame(),
      onTogglePause: () => this.togglePause(),
      onToggleMute: () => this.toggleMute(),
      onSwitchCamera: () => this.toggleCameraMode(),
      onContextAction: () => {
        this.performContextAction();
      },
      onToggleBestiary: () => this.toggleBestiary(),
    });
    this.ui.updateSpeaker(this.audio.isMuted());

    const unlockOnGesture = () => {
      this.audio.unlockAndStartAmbience();
    };
    window.addEventListener('pointerdown', unlockOnGesture, { capture: true, passive: true });
    window.addEventListener('mousedown', unlockOnGesture, { capture: true, passive: true });
    window.addEventListener('click', unlockOnGesture, { capture: true, passive: true });
    window.addEventListener('touchstart', unlockOnGesture, { capture: true, passive: true });
    window.addEventListener('touchend', unlockOnGesture, { capture: true, passive: true });
    window.addEventListener('keydown', unlockOnGesture, { capture: true, passive: true });

    this.input = new InputController(
      this.canvas,
      () => this.camera,
      () => this.stageScene?.groundMesh ?? null,
      () => this.screen === 'playing' && !this.ui.isBestiaryOpen(),
      {
        onContextAction: () => {
          this.performContextAction();
        },
        onTogglePause: () => this.togglePause(),
        onSwitchCamera: () => this.toggleCameraMode(),
        onTriggerHint: () => this.triggerHintArrow(),
        onGroundClick: (pt) => this.handleGroundClick(pt),
        onPointerTurnTarget: (pt) => this.handlePointerTurnTarget(pt),
        onFirstGesture: () => this.audio.unlockAndStartAmbience(),
        onTouchJoystickChange: (vis) => this.ui.setTouchJoystick(vis),
      }
    );

    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);

    this.registerWindowHandle();
    void this.boot();
  }

  private bakeEnvironmentMap(biome: BiomeSpec): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(biome.skyHorizon);

    // Rich gradient hemisphere sphere for physically plausible sky & ground IBL
    const envDomeGeo = new THREE.SphereGeometry(24, 24, 16);
    const envDomeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        uZenith: { value: new THREE.Color(biome.skyZenith) },
        uHorizon: { value: new THREE.Color(biome.skyHorizon) },
        uGround: { value: new THREE.Color(biome.groundBase) },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        varying vec3 vDir;
        void main() {
          float h = vDir.y;
          vec3 col = h >= 0.0
            ? mix(uHorizon * 1.15, uZenith * 1.1, pow(max(h, 1e-4), 0.55))
            : mix(uHorizon * 0.85, uGround * 0.65, pow(max(-h, 1e-4), 0.45));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(envDomeGeo, envDomeMat));

    const sunGeo = new THREE.SphereGeometry(3.2, 12, 8);
    const sunMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(biome.sunColor).multiplyScalar(2.4),
    });
    const sunOrb = new THREE.Mesh(sunGeo, sunMat);
    sunOrb.position.set(11, 13, 9);

    const auroraGeo = new THREE.SphereGeometry(4.5, 12, 8);
    const auroraMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(biome.auroraColor).multiplyScalar(1.4),
    });
    const auroraOrb = new THREE.Mesh(auroraGeo, auroraMat);
    auroraOrb.position.set(-10, 12, -10);

    envScene.add(sunOrb, auroraOrb);

    const nextRT = pmrem.fromScene(envScene, 0.035);
    if (this.envRT) {
      this.envRT.dispose();
    }
    this.envRT = nextRT;
    this.scene.environment = nextRT.texture;
    this.scene.environmentIntensity = 0.88;

    envDomeGeo.dispose();
    envDomeMat.dispose();
    sunGeo.dispose();
    sunMat.dispose();
    auroraGeo.dispose();
    auroraMat.dispose();
    pmrem.dispose();
  }

  private async boot(): Promise<void> {
    await Promise.all([
      this.assets.preloadAll(),
      this.audio.preload(),
    ]);

    this.foxRig = this.assets.buildFoxRig();
    this.scene.add(this.foxRig.root);

    this.generatePlaythrough(this.makeFreshSeed());
    this.loadStage(0, true);

    try {
      await this.renderer.compileAsync(this.scene, this.camera);
      this.composer.render();
    } catch {
      // Fallback if software context skips compileAsync
    }

    this.ready = true;
    this.ui.setReady();
    this.ui.setScreen('title');

    this.timer.reset();
    this.loop(performance.now());
  }

  private runCounter = 0;

  private makeFreshSeed(): number {
    this.runCounter = (this.runCounter + 1) >>> 0;
    let randBits = Math.floor(Math.random() * 0x7fffffff);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      randBits = buf[0] & 0x7fffffff;
    }
    let next = ((Date.now() & 0x7fffffff) ^ randBits ^ Math.imul(this.runCounter, 2654435761)) & 0x7fffffff;
    if (next === 0 || next === this.playthroughSeed) {
      next = ((this.playthroughSeed + 1013904223 + this.runCounter * 7919) & 0x7fffffff) || 1337;
    }
    return next;
  }

  private generatePlaythrough(seed: number): void {
    this.playthroughSeed = seed;
    this.layouts = [];
    for (let i = 0; i < BIOMES.length; i++) {
      this.layouts.push(generateStageLayout(i, seed));
    }
  }

  private loadStage(stageIndex: number, isTitlePreview = false): void {
    this.currentStage = Math.max(0, Math.min(BIOMES.length - 1, stageIndex));
    const layout = this.layouts[this.currentStage];
    const biome = BIOMES[this.currentStage];

    if (this.stageScene) {
      this.scene.remove(this.stageScene.group);
      this.stageScene.dispose();
      this.stageScene = null;
    }

    this.stageScene = buildStageScene(layout, this.assets);
    this.scene.add(this.stageScene.group);

    this.portalMaterializeProgress = layout.portalActivated ? 1 : 0;
    this.dormantHintShown = false;
    this.dormantBeaconHintShown = false;
    this.creatureVanishTimer = -1;
    this.carryingWispId = null;
    this.constellationTimer = 0;
    this.wrongChimeCooldown = 0;
    this.chimeDemoTimer = -1;
    this.chimeDemoLastStep = -1;
    this.lightningCooldown = 2.4;
    this.lightningFlash = 0;
    this.lightningStrikeTimer = 0;
    this.lightningActiveIdx = -1;
    this.hintTimer = 0;
    this.lastHintTargetLabel = null;
    this.ui.updateHintArrow({ visible: false, opacity: 0, angleDeg: 0, label: '' });
    if (this.foxRig) this.foxRig.carriedWisp.visible = false;

    // Refresh per-biome PMREM reflections for physically accurate water, crystal & foliage IBL
    this.bakeEnvironmentMap(biome);

    // Update sky, fog, lighting & post-processing uniforms without changing light counts
    this.sky.uniforms.uZenith.value.set(biome.skyZenith);
    this.sky.uniforms.uHorizon.value.set(biome.skyHorizon);
    this.sky.uniforms.uGround.value.set(biome.skyGround);
    this.sky.uniforms.uSunColor.value.set(biome.sunColor);
    this.sky.uniforms.uAuroraColor.value.set(biome.auroraColor);
    this.sky.uniforms.uStarIntensity.value =
      biome.atmosphereMode === 'psychedelic'
        ? 1.15
        : biome.atmosphereMode === 'ultraviolet'
          ? 1.10
          : biome.atmosphereMode === 'lightning'
            ? 0.95
            : 0.65;
    this.sky.uniforms.uStageIndex.value = this.currentStage;
    this.sky.uniforms.uLightningFlash.value = 0;

    this.colorGradePass.uniforms.uUvMix.value = biome.atmosphereMode === 'ultraviolet' ? 0.78 : 0.0;
    this.colorGradePass.uniforms.uPsychedelicMix.value = biome.atmosphereMode === 'psychedelic' ? 0.34 : 0.0;
    this.bloomPass.strength =
      biome.atmosphereMode === 'ultraviolet'
        ? 0.14
        : biome.atmosphereMode === 'psychedelic'
          ? 0.12
          : 0.10;

    this.fog.color.set(biome.fogColor);
    this.fog.density = biome.fogDensity;

    this.hemiLight.color.set(biome.hemiSky);
    this.hemiLight.groundColor.set(biome.hemiGround);
    this.hemiLight.intensity = biome.hemiIntensity;
    this.sunLight.color.set(biome.sunColor);
    this.sunLight.intensity = biome.sunIntensity;
    this.rimLight.color.set(biome.rimColor);
    this.rimLight.intensity = biome.rimIntensity;

    const cY = getTerrainHeight(layout.creature.x, layout.creature.z, layout.stageIndex, layout.seed);
    this.creatureLight.color.set(layout.creature.accentColor);
    this.creatureLight.position.set(layout.creature.x, cY + 2.2, layout.creature.z);
    this.creatureLight.intensity = layout.creature.befriended ? 0 : 3.2;

    const eY = getTerrainHeight(layout.exitPos.x, layout.exitPos.z, layout.stageIndex, layout.seed);
    this.exitLight.color.set(layout.exitKind === 'den' ? '#e6a856' : biome.waterGlow);
    this.exitLight.position.set(layout.exitPos.x, eY + 2.4, layout.exitPos.z);
    this.exitLight.intensity = layout.portalActivated ? 5.5 : 0;

    // Place fox at validated spawn with unobstructed opening sightline
    this.foxX = layout.spawn.x;
    this.foxZ = layout.spawn.z;
    this.foxY = getTerrainHeight(this.foxX, this.foxZ, layout.stageIndex, layout.seed);
    this.foxYaw = layout.spawnYaw;
    this.foxVelForward = 0;
    this.foxVelTurn = 0;
    this.eatAnimTimer = 0;
    this.clickDest = null;
    this.pointerTurnYaw = null;
    this.destRing.visible = false;
    this.foxInWater = isPointInWater(this.foxX, this.foxZ, layout.waterPools);

    this.syncFoxTransform();
    this.updateBeaconsVisual(1.0);
    this.camInitialized = false;
    this.updateCamera(1.0);
    this.audio.setBiome(this.currentStage);

    if (!isTitlePreview) {
      const trialName =
        layout.puzzleKind === 'starlight_beacons'
          ? 'Starlight Beacons'
          : layout.puzzleKind === 'lunar_echo'
            ? 'Lunar Phase Dials'
            : layout.puzzleKind === 'crystal_chimes'
              ? 'Prism Chime Melody'
              : layout.puzzleKind === 'constellation_rings'
                ? 'Timed Ultraviolet Ring Circuit'
                : 'Golden Wisps & Spirit Lanterns';
      this.ui.showBanner(
        `Stage ${this.currentStage + 1}: ${biome.name} (${biome.subtitle}) — Find and befriend ${layout.creature.name} to awaken the ${trialName}.`,
        6.5
      );
      this.evaluateContextTarget();
      this.syncHud();
    }
  }

  private getTotalSecretsProgress(): { found: number; total: number } {
    let found = 0;
    let total = 0;
    for (const l of this.layouts) {
      total += l.secrets.length;
      for (const s of l.secrets) {
        if (s.discovered) found++;
      }
    }
    return { found, total };
  }

  public startGame(customSeed?: number): void {
    if (!this.ready) return;
    this.audio.unlockAndStartAmbience();
    this.audio.setPaused(false);
    this.energy = this.maxEnergy;
    this.score = 0;
    this.bestiary = [];
    this.bonusCreatureUnlocked = false;
    this.cameraMode = 'third';
    this.screen = 'playing';
    this.generatePlaythrough(customSeed ?? this.makeFreshSeed());
    const secProg = this.getTotalSecretsProgress();
    this.ui.setBestiaryOpen(false, this.bestiary, secProg.found, secProg.total);
    this.loadStage(0, false);
    this.ui.setScreen('playing');
  }

  public pause(): void {
    if (this.screen !== 'playing') return;
    this.screen = 'paused';
    this.input.clearTouch();
    this.audio.setPaused(true);
    this.ui.setScreen('paused');
  }

  public resume(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'playing';
    const secProg = this.getTotalSecretsProgress();
    this.ui.setBestiaryOpen(false, this.bestiary, secProg.found, secProg.total);
    this.audio.setPaused(false);
    this.ui.setScreen('playing');
    this.timer.reset();
  }

  private togglePause(): void {
    if (this.screen === 'playing') this.pause();
    else if (this.screen === 'paused') this.resume();
  }

  private toggleBestiary(): void {
    this.audio.playUiClick();
    const open = !this.ui.isBestiaryOpen();
    const secProg = this.getTotalSecretsProgress();
    this.ui.setBestiaryOpen(open, this.bestiary, secProg.found, secProg.total);
  }

  public toggleMute(): boolean {
    const muted = this.audio.toggleMute();
    if (!muted) {
      this.audio.unlockAndStartAmbience();
      this.audio.playUiClick();
    }
    this.ui.updateSpeaker(muted);
    return muted;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.camInitialized = false;
    this.updateCamera(1.0);
    this.syncHud();
  }

  private toggleCameraMode(): void {
    this.audio.playUiClick();
    this.setCameraMode(this.cameraMode === 'third' ? 'first' : 'third');
  }

  private triggerHintArrow(): void {
    if (this.screen !== 'playing' || this.ui.isBestiaryOpen()) return;
    const target = this.getNextHintTarget();
    if (!target) return;
    this.hintTimer = this.hintDuration;
    this.lastHintTargetLabel = target.label;
    this.audio.playUiClick();
    this.updateHintArrowVisual(0);
  }

  private getNextHintTarget(): { x: number; z: number; label: string } | null {
    const layout = this.layouts[this.currentStage];
    if (!layout) return null;

    // 1. Undiscovered stage creature
    if (!layout.creature.befriended) {
      return {
        x: layout.creature.x,
        z: layout.creature.z,
        label: layout.creature.name,
      };
    }

    // 2. Current active puzzle target
    if (!layout.puzzleSolved) {
      if (layout.puzzleKind === 'crystal_chimes') {
        const stepPos = layout.beacons.filter((b) => b.aligned).length;
        const nextIdx = layout.chimeSequence[stepPos];
        const chime = nextIdx !== undefined ? layout.beacons[nextIdx] : undefined;
        if (chime && !chime.aligned) {
          return { x: chime.x, z: chime.z, label: chime.label };
        }
      } else if (layout.puzzleKind === 'spirit_lanterns') {
        if (!this.carryingWispId) {
          let nearestWisp: (typeof layout.wisps)[number] | null = null;
          let bestDist = Infinity;
          for (const w of layout.wisps) {
            if (w.collected || w.delivered) continue;
            const d = Math.hypot(w.x - this.foxX, w.z - this.foxZ);
            if (d < bestDist) {
              bestDist = d;
              nearestWisp = w;
            }
          }
          if (nearestWisp) {
            return { x: nearestWisp.x, z: nearestWisp.z, label: 'Golden Wisp' };
          }
        }
        let nearestLantern: (typeof layout.beacons)[number] | null = null;
        let bestDist = Infinity;
        for (const b of layout.beacons) {
          if (!b.active || b.aligned) continue;
          const d = Math.hypot(b.x - this.foxX, b.z - this.foxZ);
          if (d < bestDist) {
            bestDist = d;
            nearestLantern = b;
          }
        }
        if (nearestLantern) {
          return { x: nearestLantern.x, z: nearestLantern.z, label: nearestLantern.label };
        }
      } else if (layout.puzzleKind === 'lunar_echo') {
        let nearestDial: (typeof layout.beacons)[number] | null = null;
        let bestDist = Infinity;
        for (const b of layout.beacons) {
          if (!b.active || b.aligned) continue;
          const d = Math.hypot(b.x - this.foxX, b.z - this.foxZ);
          if (d < bestDist) {
            bestDist = d;
            nearestDial = b;
          }
        }
        if (nearestDial) {
          return { x: nearestDial.x, z: nearestDial.z, label: nearestDial.label };
        }
      } else {
        const activeNode =
          layout.beacons.find((b) => b.active && !b.aligned) ??
          layout.beacons.find((b) => !b.aligned);
        if (activeNode) {
          return { x: activeNode.x, z: activeNode.z, label: activeNode.label };
        }
      }
    }

    // 3. Awakened portal or final woodland den
    return {
      x: layout.exitPos.x,
      z: layout.exitPos.z,
      label: layout.exitKind === 'den' ? 'Woodland Den' : 'Portal',
    };
  }

  private updateHintArrowVisual(dt: number): void {
    if (this.hintTimer <= 0) {
      if (this.lastHintTargetLabel !== null) {
        this.lastHintTargetLabel = null;
        this.ui.updateHintArrow({ visible: false, opacity: 0, angleDeg: 0, label: '' });
      }
      return;
    }

    if (dt > 0) {
      this.hintTimer = Math.max(0, this.hintTimer - dt);
    }

    if (this.hintTimer <= 0) {
      this.lastHintTargetLabel = null;
      this.ui.updateHintArrow({ visible: false, opacity: 0, angleDeg: 0, label: '' });
      return;
    }

    const target = this.getNextHintTarget();
    if (!target) {
      this.hintTimer = 0;
      this.lastHintTargetLabel = null;
      this.ui.updateHintArrow({ visible: false, opacity: 0, angleDeg: 0, label: '' });
      return;
    }

    this.lastHintTargetLabel = target.label;
    const elapsed = this.hintDuration - this.hintTimer;
    const fadeIn = Math.min(1, 0.35 + (elapsed / 0.18) * 0.65);
    const fadeOutLinear = Math.min(1, this.hintTimer / 1.0);
    const fadeOut = fadeOutLinear * fadeOutLinear * (3 - 2 * fadeOutLinear);
    const opacity = Math.min(fadeIn, fadeOut);

    const dx = target.x - this.foxX;
    const dz = target.z - this.foxZ;
    const dist = Math.hypot(dx, dz);

    // Project camera forward/right onto the XZ plane so the arrow always matches screen orientation
    this.camera.getWorldDirection(this.camDirTmp);
    const fwdLen = Math.hypot(this.camDirTmp.x, this.camDirTmp.z);
    const fwdX = fwdLen > 1e-4 ? this.camDirTmp.x / fwdLen : Math.sin(this.foxYaw);
    const fwdZ = fwdLen > 1e-4 ? this.camDirTmp.z / fwdLen : Math.cos(this.foxYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const forwardDot = dx * fwdX + dz * fwdZ;
    const rightDot = dx * rightX + dz * rightZ;
    const angleDeg = (Math.atan2(rightDot, forwardDot) * 180) / Math.PI;

    this.ui.updateHintArrow({
      visible: true,
      opacity,
      angleDeg,
      label: `${target.label} · ${Math.max(1, Math.round(dist))}m`,
    });
  }

  private handleGroundClick(pt: THREE.Vector3): void {
    this.clickDest = pt.clone();
    this.pointerTurnYaw = null;
    this.destRing.position.set(pt.x, pt.y + 0.08, pt.z);
    this.destRing.visible = true;
  }

  private handlePointerTurnTarget(pt: THREE.Vector3): void {
    if (this.clickDest) return;
    const dx = pt.x - this.foxX;
    const dz = pt.z - this.foxZ;
    if (dx * dx + dz * dz > 1.2) {
      this.pointerTurnYaw = Math.atan2(dx, dz);
    }
  }

  private shortestAngleDiff(from: number, to: number): number {
    let d = (to - from) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  private discoverSecret(secretId: string): boolean {
    const layout = this.layouts[this.currentStage];
    if (!layout) return false;
    const sec = layout.secrets.find((s) => s.id === secretId && !s.discovered);
    if (!sec) return false;

    sec.discovered = true;
    this.score += 75;
    this.energy = Math.min(this.maxEnergy, this.energy + sec.energyRestore);
    this.audio.playSecretDiscover();

    const mesh = this.stageScene?.secretMeshes.get(sec.id);
    if (mesh) {
      const orb = mesh.getObjectByName('SecretOrb');
      if (orb) orb.visible = false;
      const ring = mesh.getObjectByName('SecretRing');
      if (ring) ring.visible = false;
    }

    const { found, total } = this.getTotalSecretsProgress();
    if (total > 0 && found >= total && !this.bonusCreatureUnlocked) {
      this.bonusCreatureUnlocked = true;
      this.score += 300;
      this.bestiary.push({
        stageIndex: -1,
        stageName: BONUS_GOLDEN_CREATURE.realmLabel,
        creatureId: BONUS_GOLDEN_CREATURE.id,
        creatureName: BONUS_GOLDEN_CREATURE.name,
        creatureTitle: BONUS_GOLDEN_CREATURE.title,
        portraitFile: BONUS_GOLDEN_CREATURE.portraitFile,
        wisdom: BONUS_GOLDEN_CREATURE.wisdom,
        accentColor: BONUS_GOLDEN_CREATURE.accentColor,
        isBonus: true,
      });
      this.audio.playGoldenCreatureUnlock();
      this.ui.showBonusToast(
        'Golden Guardian Unlocked!',
        `All ${total} secret relics found — ${BONUS_GOLDEN_CREATURE.name}, ${BONUS_GOLDEN_CREATURE.title}, has joined your Bestiary.`,
        7.0
      );
      if (this.ui.isBestiaryOpen()) {
        this.ui.setBestiaryOpen(true, this.bestiary, found, total);
      }
    } else {
      this.ui.showBanner(
        `Secret Relic Found (${found}/${total}) · ${sec.name}: ${sec.lore} (+${sec.energyRestore} Energy)`,
        7.2
      );
    }

    this.evaluateContextTarget();
    this.syncHud();
    return true;
  }

  private activatePuzzleNode(beaconId: string): boolean {
    const layout = this.layouts[this.currentStage];
    if (!layout) return false;
    const beacon = layout.beacons.find((b) => b.id === beaconId);
    if (!beacon || !beacon.active || beacon.aligned) return false;

    if (beacon.puzzleKind === 'starlight_beacons') {
      // Stage 1: Spatial Rotation — rotate starlight prism pedestal (6 discrete angles)
      beacon.currentStep = (beacon.currentStep + 1) % beacon.stepCount;
      beacon.aligned = beacon.currentStep === 0;
      const alignedCount = layout.beacons.filter((b) => b.aligned).length;
      this.audio.playBeaconRotate(beacon.aligned, alignedCount);
    } else if (beacon.puzzleKind === 'lunar_echo') {
      // Stage 2: Moon-Phase Dial Matching — cycle 4 moon phases until it matches the pillar's carved crest!
      const targetPhase = beacon.lunarTargetPhase ?? beacon.index + 1;
      beacon.currentStep = (beacon.currentStep + 1) % beacon.stepCount;
      if (beacon.currentStep === targetPhase) {
        beacon.aligned = true;
        this.audio.playLunarAttune(beacon.index + 1);
      } else {
        this.audio.playLunarAttune(0);
        this.ui.showBanner(
          `${beacon.label} shifted to ${LUNAR_PHASE_NAMES[beacon.currentStep]} — dial it to ${LUNAR_PHASE_NAMES[targetPhase]}!`,
          3.4
        );
      }
    } else if (beacon.puzzleKind === 'crystal_chimes') {
      // Stage 3 (Psychedelic Realm): Musical Memory Melody — ring the 3 color-coded chimes in the secret melody order!
      const stepPos = layout.beacons.filter((b) => b.aligned).length;
      const expectedIndex = layout.chimeSequence[stepPos] ?? stepPos;
      if (beacon.index !== expectedIndex) {
        if (this.wrongChimeCooldown <= 0) {
          this.wrongChimeCooldown = 1.6;
          this.audio.playUiClick();
          for (const ob of layout.beacons) ob.aligned = false;
          this.chimeDemoTimer = 0.0;
          this.chimeDemoLastStep = -1;
          const seqStr = layout.chimeSequence.map((i) => ['I', 'II', 'III'][i]).join(' → ');
          this.ui.showBanner(
            `Out of tune! Listen again and ring the Prism Melody in order: ${seqStr}.`,
            5.0
          );
        }
        return false;
      }
      beacon.currentStep = 0;
      beacon.aligned = true;
      this.audio.playCrystalChime(beacon.index);
    } else if (beacon.puzzleKind === 'constellation_rings') {
      // Stage 4 (Thermal Expanse): Timed Speed-Run Ring Circuit — dash through Ring I -> II -> III -> IV before timer cools!
      beacon.currentStep = 0;
      beacon.aligned = true;
      this.audio.playRingLink(beacon.index);
      if (beacon.index === 0) {
        this.constellationTimer = this.constellationDuration;
      } else {
        this.constellationTimer = Math.min(this.constellationDuration, this.constellationTimer + 5.0);
      }
    } else {
      // Stage 5: Wisp Shepherd — carry a Golden Forest Wisp to kindle each Spirit Lantern!
      if (!this.carryingWispId) {
        this.ui.showBanner(
          `${beacon.label} needs a Golden Forest Wisp! Find a drifting wisp nearby and carry it here.`,
          4.6
        );
        return false;
      }
      const wisp = layout.wisps.find((w) => w.id === this.carryingWispId);
      if (wisp) wisp.delivered = true;
      this.carryingWispId = null;
      this.foxRig.carriedWisp.visible = false;
      beacon.currentStep = 0;
      beacon.aligned = true;
      const alignedCount = layout.beacons.filter((b) => b.aligned).length;
      this.audio.playLanternKindle(alignedCount);
    }

    if (beacon.aligned) {
      const alignedCount = layout.beacons.filter((b) => b.aligned).length;
      const total = layout.beacons.length;

      if (beacon.puzzleKind === 'starlight_beacons' || beacon.puzzleKind === 'constellation_rings') {
        const nextBeacon = layout.beacons[beacon.index + 1];
        if (nextBeacon && !nextBeacon.active) {
          nextBeacon.active = true;
          this.dormantBeaconHintShown = false;
          this.score += 75;
          this.audio.playBeaconAwaken(nextBeacon.index);
          const nextMsg =
            beacon.puzzleKind === 'starlight_beacons'
              ? `Starlight beacon ${alignedCount}/${total} aligned! Follow its slender thread to the next starlight.`
              : `${beacon.label} linked (${alignedCount}/${total})! Sprint to ${nextBeacon.label} (${Math.ceil(this.constellationTimer)}s left)!`;
          this.ui.showBanner(nextMsg, 5.0);
        }
      } else if (beacon.puzzleKind === 'lunar_echo' && alignedCount < total) {
        this.score += 75;
        this.ui.showBanner(
          `${beacon.label} locked in (${alignedCount}/${total})! Match the remaining Lunar Phase Dials.`,
          4.8
        );
      } else if (beacon.puzzleKind === 'crystal_chimes' && alignedCount < total) {
        this.score += 75;
        const nextIdx = layout.chimeSequence[alignedCount] ?? alignedCount;
        const nextRoman = ['I', 'II', 'III'][nextIdx] ?? String(nextIdx + 1);
        this.ui.showBanner(
          `${beacon.label} harmonized (${alignedCount}/${total})! Next in the melody: Crystal Chime ${nextRoman}.`,
          4.8
        );
      } else if (beacon.puzzleKind === 'spirit_lanterns' && alignedCount < total) {
        this.score += 75;
        this.ui.showBanner(
          `${beacon.label} kindled (${alignedCount}/${total})! Gather another Golden Wisp to light the remaining lanterns.`,
          5.0
        );
      }

      if (alignedCount === total && !layout.puzzleSolved) {
        layout.puzzleSolved = true;
        layout.portalActivated = true;
        this.constellationTimer = 0;
        this.chimeDemoTimer = -1;
        this.portalMaterializeProgress = 0.01;
        this.score += 250;
        if (this.stageScene?.portalArchGroup) {
          this.stageScene.portalArchGroup.visible = true;
        }
        this.audio.playPortalMaterialize();
        const doneMsg =
          layout.exitKind === 'den'
            ? 'All three Spirit Lanterns glow warmly! Hearthlight awakens your cozy woodland den.'
            : layout.puzzleKind === 'lunar_echo'
              ? 'All Lunar Phase Dials aligned! The moonlit portal materializes.'
              : layout.puzzleKind === 'crystal_chimes'
                ? 'The Prism Melody rings in harmony! The surreal portal materializes.'
                : layout.puzzleKind === 'constellation_rings'
                  ? 'The Ultraviolet Ring Circuit is complete! The radiant portal materializes.'
                  : 'Starlight converges! The ancient portal materializes into reality.';
        this.ui.showBanner(doneMsg, 7.0);
      }
    }

    this.evaluateContextTarget();
    this.syncHud();
    return true;
  }

  public performContextAction(): boolean {
    if (this.screen !== 'playing' || !this.activeContext) return false;
    const layout = this.layouts[this.currentStage];
    const target = this.activeContext;

    if (
      target.verb === 'rotate' ||
      target.verb === 'attune' ||
      target.verb === 'chime' ||
      target.verb === 'link' ||
      target.verb === 'kindle'
    ) {
      return this.activatePuzzleNode(target.id);
    }

    if (target.verb === 'inspect') {
      return this.discoverSecret(target.id);
    }

    if (target.verb === 'eat') {
      const food = layout.foods.find((f) => f.id === target.id && !f.eaten);
      if (!food) return false;
      food.eaten = true;
      const mesh = this.stageScene?.foodMeshes.get(food.id);
      if (mesh) mesh.visible = false;
      // Face the food so the chomping animation is unmistakably visible!
      const fdx = food.x - this.foxX;
      const fdz = food.z - this.foxZ;
      if (fdx * fdx + fdz * fdz > 0.04) {
        this.foxYaw = Math.atan2(fdx, fdz);
      }
      this.eatAnimTimer = this.eatAnimDuration;
      this.energy = Math.min(this.maxEnergy, this.energy + food.energyRestore);
      this.score += 50;
      this.audio.playEat();
      this.ui.showBanner(`Foraged ${food.name} (+${food.energyRestore} Energy)`, 3.2);
      this.evaluateContextTarget();
      this.syncHud();
      return true;
    }

    if (target.verb === 'befriend') {
      if (layout.creature.befriended) return false;
      layout.creature.befriended = true;
      this.score += 200;
      this.audio.playCreatureActivate();

      this.creatureVanishTimer = 0;
      if (this.stageScene) {
        this.stageScene.creatureAmbientMotes.visible = false;
        this.stageScene.creatureBurst.visible = true;
        this.stageScene.creatureBurstSparkles.visible = true;
        this.stageScene.creatureVanishPoint.visible = true;
        this.stageScene.creatureVanishPoint.scale.setScalar(0.01);
        this.stageScene.creatureVanishPointMat.uniforms.uIntensity.value = 0;
      }

      const biome = BIOMES[this.currentStage];
      this.bestiary.push({
        stageIndex: this.currentStage,
        stageName: biome.name,
        creatureId: layout.creature.id,
        creatureName: layout.creature.name,
        creatureTitle: layout.creature.title,
        portraitFile: layout.creature.portraitFile,
        wisdom: layout.creature.wisdom,
        accentColor: layout.creature.accentColor,
      });

      // Awaken stage-specific puzzle nodes!
      if (
        layout.puzzleKind === 'spirit_lanterns' ||
        layout.puzzleKind === 'lunar_echo' ||
        layout.puzzleKind === 'crystal_chimes'
      ) {
        for (const b of layout.beacons) b.active = true;
      } else if (layout.beacons[0]) {
        layout.beacons[0].active = true;
      }

      if (layout.puzzleKind === 'crystal_chimes') {
        this.chimeDemoTimer = 0.0;
        this.chimeDemoLastStep = -1;
      }

      // Stage 5 ONLY: Awaken Golden Forest Wisps!
      if (this.stageScene && this.stageScene.wispMeshes.size > 0) {
        for (const [, wg] of this.stageScene.wispMeshes) {
          wg.visible = true;
        }
      }
      this.dormantBeaconHintShown = false;
      window.setTimeout(() => {
        this.audio.playBeaconAwaken(0);
      }, 420);

      const seqStr = layout.chimeSequence.map((i) => ['I', 'II', 'III'][i]).join(' → ');
      const awakenMsg =
        layout.puzzleKind === 'starlight_beacons'
          ? 'The first Starlight Beacon has awakened — rotate each beacon to align its light.'
          : layout.puzzleKind === 'lunar_echo'
            ? 'All three Lunar Phase Dials have awakened! Cycle each dial to match its carved moon crest.'
            : layout.puzzleKind === 'crystal_chimes'
              ? `The Prism Chimes sing a secret melody: ${seqStr}! Ring them in that exact order.`
              : layout.puzzleKind === 'constellation_rings'
                ? 'Aether Ring I has awakened! Dash through Ring I to start the timed 4-ring ultraviolet circuit.'
                : 'Three Golden Forest Wisps have awakened! Carry a wisp to each Spirit Lantern.';

      this.ui.showBanner(
        `${layout.creature.name}: “${layout.creature.wisdom}” — Added to Bestiary! ${awakenMsg}`,
        8.5
      );
      this.evaluateContextTarget();
      this.syncHud();
      return true;
    }

    if (target.verb === 'enter') {
      if (layout.exitKind !== 'portal' || !layout.portalActivated) return false;
      this.score += 150;
      this.audio.playPortalEnter();
      this.loadStage(this.currentStage + 1, false);
      return true;
    }

    if (target.verb === 'sleep') {
      if (layout.exitKind !== 'den' || !layout.portalActivated) return false;
      this.score += 300;
      this.audio.playDenDiscover();
      this.screen = 'complete';
      const secProg = this.getTotalSecretsProgress();
      this.ui.renderComplete(this.bestiary, secProg.found, secProg.total);
      this.ui.setScreen('complete');
      return true;
    }

    return false;
  }

  private evaluateContextTarget(): void {
    const layout = this.layouts[this.currentStage];
    if (!layout) {
      this.activeContext = null;
      return;
    }

    let best: ContextTarget | null = null;
    const consider = (cand: ContextTarget) => {
      if (!best || cand.distance < best.distance) best = cand;
    };

    const verbForKind =
      layout.puzzleKind === 'starlight_beacons'
        ? { verb: 'rotate' as const, label: 'Rotate' }
        : layout.puzzleKind === 'lunar_echo'
          ? { verb: 'attune' as const, label: 'Phase' }
          : layout.puzzleKind === 'crystal_chimes'
            ? { verb: 'chime' as const, label: 'Chime' }
            : layout.puzzleKind === 'constellation_rings'
              ? { verb: 'link' as const, label: 'Link' }
              : { verb: 'kindle' as const, label: 'Kindle' };

    for (const b of layout.beacons) {
      if (layout.puzzleSolved) continue;
      const db = Math.hypot(this.foxX - b.x, this.foxZ - b.z);
      if (db <= 4.6) {
        if (b.active && !b.aligned) {
          consider({
            verb: verbForKind.verb,
            label: verbForKind.label,
            id: b.id,
            distance: db,
            x: b.x,
            z: b.z,
          });
        } else if (!b.active && !this.dormantBeaconHintShown && this.screen === 'playing') {
          this.dormantBeaconHintShown = true;
          this.ui.showBanner(
            !layout.creature.befriended
              ? `${b.label} slumbers—befriend ${layout.creature.name} first to awaken it.`
              : `${b.label} awaits its turn—activate the glowing node first.`,
            5.0
          );
        }
      }
    }

    if (!layout.creature.befriended) {
      const d = Math.hypot(this.foxX - layout.creature.x, this.foxZ - layout.creature.z);
      if (d <= 4.6) {
        consider({
          verb: 'befriend',
          label: 'Befriend',
          id: layout.creature.id,
          distance: d,
          x: layout.creature.x,
          z: layout.creature.z,
        });
      }
    }

    const dExit = Math.hypot(this.foxX - layout.exitPos.x, this.foxZ - layout.exitPos.z);
    if (layout.portalActivated) {
      if (layout.exitKind === 'portal' && dExit <= 4.8) {
        consider({
          verb: 'enter',
          label: 'Enter',
          id: 'portal',
          distance: dExit,
          x: layout.exitPos.x,
          z: layout.exitPos.z,
        });
      } else if (layout.exitKind === 'den' && dExit <= 5.8) {
        consider({
          verb: 'sleep',
          label: 'Sleep',
          id: 'den',
          distance: dExit,
          x: layout.exitPos.x,
          z: layout.exitPos.z,
        });
      }
    } else if (dExit <= 6.2 && !this.dormantHintShown && this.screen === 'playing') {
      this.dormantHintShown = true;
      const hintMsg = !layout.creature.befriended
        ? `Befriend ${layout.creature.name} first to awaken this realm's trial.`
        : layout.exitKind === 'den'
          ? 'Your woodland den rests in shadow—bring Golden Forest Wisps to kindle all three Spirit Lanterns.'
          : 'A dormant portal shrine—complete this realm’s glowing trial to materialize the portal.';
      this.ui.showBanner(hintMsg, 5.5);
    }

    for (const sec of layout.secrets) {
      if (sec.discovered) continue;
      const ds = Math.hypot(this.foxX - sec.x, this.foxZ - sec.z);
      if (ds <= 3.8) {
        consider({
          verb: 'inspect',
          label: 'Collect',
          id: sec.id,
          distance: ds,
          x: sec.x,
          z: sec.z,
        });
      }
    }

    for (const f of layout.foods) {
      if (f.eaten) continue;
      const df = Math.hypot(this.foxX - f.x, this.foxZ - f.z);
      if (df <= 3.4) {
        consider({
          verb: 'eat',
          label: 'Eat',
          id: f.id,
          distance: df,
          x: f.x,
          z: f.z,
        });
      }
    }

    this.activeContext = best;
  }

  private updateBeaconsVisual(dt: number): void {
    if (!this.stageScene) return;
    const layout = this.layouts[this.currentStage];
    const pulse = 0.86 + Math.sin(this.simTime * 3.6) * 0.14;

    for (const bb of this.stageScene.beacons) {
      const b = bb.data;
      const emitterH = getBeaconEmitterHeight(b.puzzleKind);
      const by = getTerrainHeight(b.x, b.z, layout.stageIndex, layout.seed) + emitterH;

      // Exact 3D anchor height of the next target (next beacon crystal/head, or portal disc center / den hearth)
      const isTargetingNextBeacon =
        (b.puzzleKind === 'starlight_beacons' || b.puzzleKind === 'constellation_rings') &&
        b.index + 1 < layout.beacons.length;
      const targetAnchorH = isTargetingNextBeacon
        ? getBeaconEmitterHeight(b.puzzleKind)
        : getExitAnchorHeight(layout.exitKind);
      const ty =
        getTerrainHeight(b.targetPos.x, b.targetPos.z, layout.stageIndex, layout.seed) +
        targetAnchorH;

      const dx = b.targetPos.x - b.x;
      const dy = ty - by;
      const dz = b.targetPos.z - b.z;
      const horiz = Math.max(0.0001, Math.hypot(dx, dz));
      const exactYaw = Math.atan2(dx, dz);
      const exactPitch = -Math.atan2(dy, horiz);
      const exactLen = Math.hypot(horiz, dy);

      // YXZ order ensures yaw rotates around world Y first, then pitch tilts cleanly along the aimed azimuth!
      bb.beamGroup.rotation.order = 'YXZ';

      if (b.puzzleKind === 'starlight_beacons') {
        const desiredYaw = exactYaw + (b.currentStep / b.stepCount) * Math.PI * 2;
        const diff = this.shortestAngleDiff(bb.currentVisualYaw, desiredYaw);
        if (b.aligned && Math.abs(diff) < 0.005) {
          bb.currentVisualYaw = exactYaw;
        } else {
          bb.currentVisualYaw += diff * Math.min(1, dt * 8.5);
        }
        if (bb.head) bb.head.rotation.y = bb.currentVisualYaw;
        bb.beamGroup.rotation.y = bb.currentVisualYaw;
      } else {
        bb.currentVisualYaw = exactYaw;
        bb.beamGroup.rotation.y = exactYaw;
        if (bb.lunarPhaseMeshes.length === 4) {
          for (let pi = 0; pi < 4; pi++) {
            bb.lunarPhaseMeshes[pi].visible = pi === b.currentStep;
          }
        }
        if (bb.head) {
          if (b.puzzleKind === 'lunar_echo' || b.puzzleKind === 'crystal_chimes') {
            bb.head.rotation.y += dt * (b.aligned ? 1.5 : b.active ? 0.9 : 0.18);
          } else if (b.puzzleKind === 'constellation_rings') {
            bb.head.rotation.y = exactYaw;
          } else {
            bb.head.position.y = 1.75 + Math.sin(this.simTime * 2.6 + b.index) * 0.08;
          }
        }
      }

      if (!b.active) {
        bb.beamGroup.visible = false;
        bb.ringMat.opacity = 0.05;
        for (const m of bb.headEmissiveMats) {
          m.emissiveIntensity = 0.04;
        }
        continue;
      }

      // Highlight chime during Stage 3 musical memory demo playback
      let demoBoost = 0;
      if (
        b.puzzleKind === 'crystal_chimes' &&
        this.chimeDemoTimer >= 0 &&
        this.chimeDemoLastStep >= 0 &&
        this.chimeDemoLastStep < layout.chimeSequence.length &&
        layout.chimeSequence[this.chimeDemoLastStep] === b.index
      ) {
        demoBoost = 0.65;
      }

      for (const m of bb.headEmissiveMats) {
        if (b.puzzleKind === 'spirit_lanterns' && !b.aligned) {
          m.emissiveIntensity = (this.carryingWispId ? 0.34 : 0.10) * pulse;
        } else {
          m.emissiveIntensity = (b.aligned ? 0.68 : 0.40) * pulse + demoBoost;
        }
      }

      if (b.aligned) {
        bb.beamGroup.visible = true;
        bb.beamGroup.rotation.x = exactPitch;
        // Slender, delicate starlight threads (matching beamCoreGeo r=0.016, beamHaloGeo r=0.044)
        bb.beamCore.scale.set(1.0, 1.0, exactLen);
        bb.beamHalo.scale.set(1.0, 1.0, exactLen);
        (bb.beamCore.material as THREE.MeshBasicMaterial).opacity = (layout.puzzleSolved ? 0.56 : 0.48) * pulse;
        (bb.beamHalo.material as THREE.MeshBasicMaterial).opacity = (layout.puzzleSolved ? 0.16 : 0.12) * pulse;
        bb.ringMat.opacity = 0.34 * pulse;
      } else if (b.puzzleKind === 'starlight_beacons') {
        bb.beamGroup.visible = true;
        bb.beamGroup.rotation.x = 0;
        bb.beamCore.scale.set(0.85, 0.85, 18.0);
        bb.beamHalo.scale.set(0.85, 0.85, 18.0);
        (bb.beamCore.material as THREE.MeshBasicMaterial).opacity = 0.34 * pulse;
        (bb.beamHalo.material as THREE.MeshBasicMaterial).opacity = 0.09 * pulse;
        bb.ringMat.opacity = 0.26 * pulse;
      } else {
        bb.beamGroup.visible = false;
        bb.ringMat.opacity = (0.28 + demoBoost * 0.35) * pulse;
      }
    }

    if (layout.portalActivated) {
      if (this.portalMaterializeProgress < 1) {
        this.portalMaterializeProgress = Math.min(1, this.portalMaterializeProgress + dt * 0.75);
      }
      const ease = 1 - Math.pow(1 - this.portalMaterializeProgress, 3);
      if (this.stageScene.portalArchGroup) {
        this.stageScene.portalArchGroup.visible = true;
        this.stageScene.portalArchGroup.scale.setScalar(Math.max(0.01, ease));
      }
      if (this.stageScene.shrineRingMat) {
        this.stageScene.shrineRingMat.opacity = 0.36 * pulse;
      }
      this.exitLight.intensity = 5.5 * ease * pulse;
    } else {
      if (this.stageScene.portalArchGroup) {
        this.stageScene.portalArchGroup.visible = false;
      }
      if (this.stageScene.shrineRingMat) {
        this.stageScene.shrineRingMat.opacity = 0.08 + Math.sin(this.simTime * 1.6) * 0.03;
      }
      this.exitLight.intensity = 0;
    }
  }

  private updateLightning(dt: number, biome: BiomeSpec): void {
    if (!this.stageScene) return;
    const bolts = this.stageScene.lightningBolts;
    if (biome.atmosphereMode !== 'lightning' || bolts.length === 0) {
      if (this.lightningFlash > 0) {
        this.lightningFlash = 0;
        this.sky.uniforms.uLightningFlash.value = 0;
      }
      return;
    }

    if (this.lightningStrikeTimer > 0) {
      this.lightningStrikeTimer -= dt;
      const elapsed = 0.44 - this.lightningStrikeTimer;
      // Crisp double-flicker lightning envelope
      let flash = 0;
      if (elapsed < 0.09) {
        flash = 1.0 - elapsed / 0.09;
      } else if (elapsed > 0.14 && elapsed < 0.28) {
        flash = (1.0 - (elapsed - 0.14) / 0.14) * 0.85;
      } else if (elapsed >= 0.28) {
        flash = Math.max(0, 1.0 - (elapsed - 0.28) / 0.16) * 0.35;
      }
      this.lightningFlash = Math.max(0, Math.min(1, flash));

      const activeBolt = bolts[this.lightningActiveIdx];
      if (activeBolt) {
        activeBolt.group.visible = this.lightningFlash > 0.03;
        activeBolt.coreMat.opacity = Math.min(0.75, this.lightningFlash * 0.80);
        activeBolt.glowMat.opacity = this.lightningFlash * 0.36;
      }
      if (this.lightningStrikeTimer <= 0) {
        this.lightningStrikeTimer = 0;
        this.lightningFlash = 0;
        if (activeBolt) activeBolt.group.visible = false;
      }
    } else {
      this.lightningCooldown -= dt;
      if (this.lightningCooldown <= 0) {
        this.lightningCooldown = 4.6 + ((Math.sin(this.simTime * 1.7) * 0.5 + 0.5) * 3.8);
        this.lightningStrikeTimer = 0.44;
        this.lightningFlash = 1.0;
        this.lightningActiveIdx = (this.lightningActiveIdx + 1) % bolts.length;

        const layout = this.layouts[this.currentStage];
        const bolt = bolts[this.lightningActiveIdx];
        if (bolt && layout) {
          const offsetAng = this.foxYaw + (Math.sin(this.simTime * 3.1) * 0.95);
          const dist = 44 + (Math.cos(this.simTime * 2.3) * 0.5 + 0.5) * 42;
          let bx = this.foxX + Math.sin(offsetAng) * dist;
          let bz = this.foxZ + Math.cos(offsetAng) * dist;
          const r = Math.hypot(bx, bz);
          if (r > layout.arenaRadius - 6) {
            bx *= (layout.arenaRadius - 6) / r;
            bz *= (layout.arenaRadius - 6) / r;
          }
          const by = getTerrainHeight(bx, bz, layout.stageIndex, layout.seed);
          bolt.group.position.set(bx, by, bz);
          bolt.group.rotation.y = this.simTime * 1.3;
          bolt.group.visible = true;
          bolt.coreMat.opacity = 0.75;
          bolt.glowMat.opacity = 0.36;
        }
        if (this.screen === 'playing') {
          this.audio.playLunarLightning(0.75);
        }
      }
    }

    this.sky.uniforms.uLightningFlash.value = this.lightningFlash;
    this.sunLight.intensity = biome.sunIntensity + this.lightningFlash * 1.8;
    this.rimLight.intensity = biome.rimIntensity + this.lightningFlash * 1.2;
  }

  private stepSimulation(dt: number): void {
    if (this.screen === 'paused' || this.screen === 'complete') return;

    const layout = this.layouts[this.currentStage];
    const biome = BIOMES[this.currentStage];
    if (!layout || !biome || !this.stageScene) return;

    this.simTime += dt;
    if (this.wrongChimeCooldown > 0) this.wrongChimeCooldown = Math.max(0, this.wrongChimeCooldown - dt);
    this.audio.tick(dt);
    this.ui.tick(dt);

    // Stage 3 Musical Memory Melody demo playback
    if (this.chimeDemoTimer >= 0 && layout.puzzleKind === 'crystal_chimes' && !layout.puzzleSolved) {
      this.chimeDemoTimer += dt;
      const stepIdx = Math.floor(this.chimeDemoTimer / 0.85);
      if (stepIdx < layout.chimeSequence.length) {
        if (stepIdx !== this.chimeDemoLastStep) {
          this.chimeDemoLastStep = stepIdx;
          this.audio.playCrystalChime(layout.chimeSequence[stepIdx]);
        }
      } else {
        this.chimeDemoTimer = -1;
        this.chimeDemoLastStep = -1;
      }
    }

    // Update sky, god-rays, psychedelic/thermal shader, lightning, painterly water ripples, portal vortex
    this.sky.uniforms.uTime.value = this.simTime;
    this.colorGradePass.uniforms.uTime.value = this.simTime;
    if (this.stageScene.godRayMat) {
      this.stageScene.godRayMat.uniforms.uTime.value = this.simTime;
    }
    this.updateLightning(dt, biome);
    this.stageScene.waterShaderMat.uniforms.uTime.value = this.simTime;
    if (this.stageScene.portalVortexMat) {
      this.stageScene.portalVortexMat.uniforms.uTime.value = this.simTime;
    }

    this.stageScene.mistPlanes.forEach((m, idx) => {
      m.position.x += Math.sin(this.simTime * 0.14 + idx * 1.3) * dt * 0.52;
      m.position.z += Math.cos(this.simTime * 0.12 + idx * 1.1) * dt * 0.40;
    });

    if (this.stageScene.ambientFireflies) {
      const ffMat = this.stageScene.ambientFireflies.material as THREE.PointsMaterial;
      ffMat.opacity = 0.34 + Math.sin(this.simTime * 1.7) * 0.12;
      this.stageScene.ambientFireflies.position.y = Math.sin(this.simTime * 0.65) * 0.24;
    }

    for (const [id, fg] of this.stageScene.foodMeshes) {
      if (!fg.visible) continue;
      fg.rotation.y += dt * 0.9;
      const base = layout.foods.find((f) => f.id === id);
      if (base) {
        const gy = getTerrainHeight(base.x, base.z, layout.stageIndex, layout.seed);
        fg.position.y = gy + Math.sin(this.simTime * 2.4 + base.x) * 0.06;
      }
    }

    for (const [id, cg] of this.stageScene.clueMeshes) {
      const orb = cg.getObjectByName('ClueOrb');
      if (orb) {
        orb.rotation.y += dt * 1.3;
        orb.position.y = 1.66 + Math.sin(this.simTime * 2.2 + id.length) * 0.08;
      }
    }

    for (const [id, sg] of this.stageScene.secretMeshes) {
      const orb = sg.getObjectByName('SecretOrb');
      if (orb && orb.visible) {
        orb.rotation.y += dt * 1.6;
        orb.position.y += Math.sin(this.simTime * 2.6 + id.length) * dt * 0.14;
      }
    }

    // Animate Stage 5 Golden Forest Wisps
    for (const [wid, wg] of this.stageScene.wispMeshes) {
      if (!wg.visible) continue;
      const wData = layout.wisps.find((w) => w.id === wid);
      if (wData) {
        const wy = getTerrainHeight(wData.x, wData.z, layout.stageIndex, layout.seed);
        wg.position.y = wy + Math.sin(this.simTime * 2.8 + wData.x) * 0.22;
      }
    }

    if (this.foxRig.carriedWisp.visible) {
      this.foxRig.carriedWisp.position.set(
        Math.cos(this.simTime * 3.4) * 0.65,
        1.32 + Math.sin(this.simTime * 4.2) * 0.14,
        Math.sin(this.simTime * 3.4) * 0.65
      );
      this.foxRig.carriedWisp.rotation.y += dt * 2.8;
    }

    // Camera-facing cylindrical billboarding + rich per-creature continuous idle animations
    if (this.stageScene.creatureGroup.visible) {
      const sprite = this.stageScene.creatureSpriteMesh;
      const cx = this.camera.position.x - this.stageScene.creatureGroup.position.x;
      const cz = this.camera.position.z - this.stageScene.creatureGroup.position.z;
      sprite.rotation.y = Math.atan2(cx, cz);

      this.stageScene.creatureShaderMat.uniforms.uTime.value = this.simTime;

      const cid = layout.creature.id;
      const isVanishing = this.creatureVanishTimer >= 0;
      if (!isVanishing) {
        if (cid === 'owl') {
          // Starwing Moon Owl: gentle low mystical hover-perch bob + curious head-tilt sway
          const sway = Math.sin(this.simTime * 1.15) * 0.045 + Math.sin(this.simTime * 0.55) * 0.03;
          sprite.position.y = this.stageScene.creatureBaseHeight + Math.sin(this.simTime * 2.2) * 0.12;
          sprite.position.x = Math.sin(this.simTime * 0.85) * 0.08;
          sprite.rotation.z = sway;
        } else if (cid === 'sprite') {
          // Golden Starlight Sprite: lively figure-8 swooping hover dance + playful banking
          sprite.position.y = this.stageScene.creatureBaseHeight + Math.sin(this.simTime * 3.0) * 0.32 + Math.cos(this.simTime * 1.5) * 0.08;
          sprite.position.x = Math.sin(this.simTime * 1.5) * 0.30;
          sprite.position.z = Math.sin(this.simTime * 3.0) * 0.12;
          sprite.rotation.z = Math.cos(this.simTime * 1.5) * 0.095;
        } else if (cid === 'fairy') {
          // Glade Fairy seated on mushroom: firmly grounded while gently swaying & fluttering
          sprite.position.y = this.stageScene.creatureBaseHeight;
          sprite.position.x = 0;
          sprite.rotation.z = Math.sin(this.simTime * 1.35) * 0.022;
        } else if (cid === 'dragon') {
          // Jade Dragon: regal poised hover-breathe rise & gentle banking during wing-flexes
          sprite.position.y = this.stageScene.creatureBaseHeight + Math.sin(this.simTime * 1.85 - 0.4) * 0.09;
          sprite.position.x = Math.sin(this.simTime * 0.9) * 0.06;
          sprite.rotation.z = Math.sin(this.simTime * 1.15) * 0.026;
        } else {
          // Star-speckled Deer: hooves firmly grounded while ears, head, tail & starry coat animate in shader
          sprite.position.y = this.stageScene.creatureBaseHeight;
          sprite.position.x = 0;
          sprite.rotation.z = 0;
        }
      }

      if (this.stageScene.creatureAmbientMotes.visible) {
        this.stageScene.creatureAmbientMotes.rotation.y = this.simTime * 0.55;
        this.stageScene.creatureAmbientMotes.position.y = Math.sin(this.simTime * 1.8) * 0.14;
      }
    }

    if (this.creatureVanishTimer >= 0) {
      this.creatureVanishTimer += dt;
      const totalDur = 2.45;
      const collapseDur = 0.92;
      const t = Math.min(1, this.creatureVanishTimer / totalDur);
      const collapseT = Math.min(1, this.creatureVanishTimer / collapseDur);
      // Smooth ease-in-out curve for the creature softly shrinking into a bright point
      const smoothCollapse = collapseT * collapseT * (3 - 2 * collapseT);

      if (collapseT < 1) {
        this.stageScene.creatureShaderMat.uniforms.uVanish.value = smoothCollapse;
        const shrinkScale = Math.max(0.015, 1.0 - Math.pow(smoothCollapse, 1.35) * 0.985);
        this.stageScene.creatureSpriteMesh.scale.setScalar(shrinkScale);
        // Gently rise a touch as the creature gathers into a luminous pinpoint
        this.stageScene.creatureSpriteMesh.position.y =
          this.stageScene.creatureBaseHeight + smoothCollapse * 0.22;
      } else if (this.stageScene.creatureGroup.visible) {
        this.stageScene.creatureGroup.visible = false;
      }

      // Dedicated bright glowing point of light: blooms cleanly as creature converges, then softly fades out
      const vp = this.stageScene.creatureVanishPoint;
      const vpMat = this.stageScene.creatureVanishPointMat;
      vp.lookAt(this.camera.position);
      vpMat.uniforms.uTime.value = this.simTime;

      const pointRise = Math.min(1, this.creatureVanishTimer / 0.78);
      const pointHoldFade =
        this.creatureVanishTimer < 0.78
          ? pointRise * pointRise * (3 - 2 * pointRise)
          : Math.max(0, 1 - (this.creatureVanishTimer - 0.78) / 0.78);
      const pointCurve = pointHoldFade * pointHoldFade;

      if (pointCurve > 0.002) {
        vp.visible = true;
        vp.position.y =
          getTerrainHeight(layout.creature.x, layout.creature.z, layout.stageIndex, layout.seed) +
          this.stageScene.creatureBaseHeight +
          0.22;
        const vpScale = 0.28 + pointCurve * 1.15;
        vp.scale.setScalar(vpScale);
        vpMat.uniforms.uIntensity.value = pointCurve;
      } else {
        vp.visible = false;
      }

      // Soft warm starlight pulse on the point light (never harsh or blinding)
      this.creatureLight.intensity = 1.6 + pointCurve * 4.4;

      // Layer A: Subtle, very fine magic dust softly drifting outward & upward
      const drag = Math.exp(-1.25 * dt);
      const posAttr = this.stageScene.creatureBurst.geometry.attributes.position as THREE.BufferAttribute;
      const vels = this.stageScene.creatureBurstVelocities;
      for (let i = 0; i < posAttr.count; i++) {
        const ix = i * 3;
        vels[ix + 0] *= drag;
        vels[ix + 1] = vels[ix + 1] * drag + 0.14 * dt;
        vels[ix + 2] *= drag;
        const px = posAttr.getX(i);
        const py = posAttr.getY(i);
        const pz = posAttr.getZ(i);
        // Gentle whisper of slow fairy-dust curl
        const swirlX = -pz * 0.24;
        const swirlZ = px * 0.24;
        posAttr.setXYZ(
          i,
          px + (vels[ix + 0] + swirlX) * dt,
          py + vels[ix + 1] * dt,
          pz + (vels[ix + 2] + swirlZ) * dt
        );
      }
      posAttr.needsUpdate = true;
      const dustMat = this.stageScene.creatureBurst.material as THREE.PointsMaterial;
      const dustFadeIn = Math.min(1, t / 0.18);
      const dustFadeOut = Math.pow(Math.max(0, 1 - Math.max(0, t - 0.22) / 0.78), 1.45);
      dustMat.opacity = dustFadeIn * dustFadeOut * 0.68;
      dustMat.size = 0.068 * (1.0 - t * 0.45);

      // Layer B: Ultra-fine twinkling stardust pinpoints gently dispersing
      const spPos = this.stageScene.creatureBurstSparkles.geometry.attributes.position as THREE.BufferAttribute;
      const spVels = this.stageScene.creatureSparkleVelocities;
      const spDrag = Math.exp(-0.95 * dt);
      for (let i = 0; i < spPos.count; i++) {
        const ix = i * 3;
        spVels[ix + 0] *= spDrag;
        spVels[ix + 1] = spVels[ix + 1] * spDrag + 0.18 * dt;
        spVels[ix + 2] *= spDrag;
        spPos.setXYZ(
          i,
          spPos.getX(i) + spVels[ix + 0] * dt,
          spPos.getY(i) + spVels[ix + 1] * dt,
          spPos.getZ(i) + spVels[ix + 2] * dt
        );
      }
      spPos.needsUpdate = true;
      const spMat = this.stageScene.creatureBurstSparkles.material as THREE.PointsMaterial;
      const twinkle = 0.72 + 0.28 * Math.sin(this.simTime * 16.0);
      spMat.opacity = dustFadeIn * Math.pow(Math.max(0, 1 - t), 1.25) * 0.78 * twinkle;
      spMat.size = 0.046 * (1.0 - t * 0.35);

      if (t >= 1) {
        this.stageScene.creatureGroup.visible = false;
        this.stageScene.creatureBurst.visible = false;
        this.stageScene.creatureBurstSparkles.visible = false;
        this.stageScene.creatureVanishPoint.visible = false;
        this.creatureLight.intensity = 0;
        this.creatureVanishTimer = -1;
      }
    }

    // Stage 4 Timed Thermal Ring Circuit countdown (gently resets to Ring I if timer expires!)
    if (
      this.screen === 'playing' &&
      layout.puzzleKind === 'constellation_rings' &&
      !layout.puzzleSolved &&
      this.constellationTimer > 0
    ) {
      this.constellationTimer -= dt;
      if (this.constellationTimer <= 0) {
        this.constellationTimer = 0;
        for (let i = 0; i < layout.beacons.length; i++) {
          layout.beacons[i].aligned = false;
          layout.beacons[i].active = i === 0;
        }
        this.ui.showBanner(
          'Your ultraviolet dash faded—pass through Aether Ring I again to start a fresh timed run!',
          5.2
        );
      }
    }

    this.updateBeaconsVisual(dt);

    if (this.screen === 'title') {
      const ang = this.simTime * 0.18;
      this.camera.position.set(
        this.foxX + Math.sin(ang) * 7.2,
        this.foxY + 3.1,
        this.foxZ + Math.cos(ang) * 7.2
      );
      this.camera.lookAt(this.foxX, this.foxY + 1.0, this.foxZ);
      this.animateFox(dt, 0, 0);
      return;
    }

    // --- Playing simulation (Earth-normal gravity & nimble traversal across expanded realms) ---
    const axes = this.input.getMovementAxes();
    if (axes.usingManual) {
      this.clickDest = null;
      this.pointerTurnYaw = null;
      this.destRing.visible = false;
    }

    const energyFactor = this.energy < 10 ? 0.72 : 1.0;
    const maxWalkSpeed = 9.2 * energyFactor;
    const maxTurnSpeed = 2.5;

    let targetForward = axes.forward * maxWalkSpeed;
    let targetTurn = axes.turn * maxTurnSpeed;

    if (this.clickDest) {
      const dx = this.clickDest.x - this.foxX;
      const dz = this.clickDest.z - this.foxZ;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.65) {
        this.clickDest = null;
        this.destRing.visible = false;
      } else {
        const desiredYaw = Math.atan2(dx, dz);
        const diff = this.shortestAngleDiff(this.foxYaw, desiredYaw);
        targetTurn = Math.max(-maxTurnSpeed, Math.min(maxTurnSpeed, diff * 4.0));
        const align = Math.max(0.15, Math.cos(Math.min(Math.PI * 0.5, Math.abs(diff))));
        targetForward = Math.min(maxWalkSpeed, dist * 2.5) * align;
      }
    } else if (!axes.usingManual && this.pointerTurnYaw !== null) {
      const diff = this.shortestAngleDiff(this.foxYaw, this.pointerTurnYaw);
      if (Math.abs(diff) > 0.04) {
        targetTurn = Math.max(-maxTurnSpeed, Math.min(maxTurnSpeed, diff * 3.8));
      } else {
        this.pointerTurnYaw = null;
      }
    }

    const accelK = 1 - Math.exp(-9.5 * dt);
    this.foxVelForward += (targetForward - this.foxVelForward) * accelK;
    this.foxVelTurn += (targetTurn - this.foxVelTurn) * accelK;
    if (Math.abs(this.foxVelForward) < 0.02 && Math.abs(targetForward) < 0.01) {
      this.foxVelForward = 0;
    }
    if (Math.abs(this.foxVelTurn) < 0.01 && Math.abs(targetTurn) < 0.01) {
      this.foxVelTurn = 0;
    }

    this.foxYaw += this.foxVelTurn * dt;

    if (Math.abs(this.foxVelForward) > 0.001) {
      const candX = this.foxX + Math.sin(this.foxYaw) * this.foxVelForward * dt;
      const candZ = this.foxZ + Math.cos(this.foxYaw) * this.foxVelForward * dt;
      const resolved = resolveFoxCollisions(candX, candZ, layout);

      this.foxX = resolved.x;
      this.foxZ = resolved.z;

      this.energy = Math.max(5, this.energy - Math.abs(this.foxVelForward) * 0.08 * dt);
    }

    this.foxY = getTerrainHeight(this.foxX, this.foxZ, layout.stageIndex, layout.seed);
    this.foxInWater = isPointInWater(this.foxX, this.foxZ, layout.waterPools);

    const isMoving = Math.abs(this.foxVelForward) > 0.45;
    if (isMoving) {
      this.audio.playWalkStep(this.foxInWater, this.currentStage);
    }

    // Stage 5 ONLY: Golden Forest Wisp pickup on proximity
    if (
      layout.creature.befriended &&
      !layout.puzzleSolved &&
      layout.puzzleKind === 'spirit_lanterns' &&
      !this.carryingWispId
    ) {
      for (const w of layout.wisps) {
        if (w.collected || w.delivered) continue;
        if (Math.hypot(this.foxX - w.x, this.foxZ - w.z) > 2.9) continue;
        w.collected = true;
        this.carryingWispId = w.id;
        const wg = this.stageScene.wispMeshes.get(w.id);
        if (wg) wg.visible = false;
        this.foxRig.carriedWispMat.color.set('#f2dea0');
        this.foxRig.carriedWispMat.emissive.set('#d99b38');
        this.foxRig.carriedWisp.visible = true;
        this.audio.playBeaconAwaken(1);
        this.ui.showBanner(
          'Golden Forest Wisp gathered! Carry its warm glow to an unlit Spirit Lantern.',
          4.8
        );
        break;
      }
    }

    // Step-on / pass-through auto-trigger for Stage 3 Crystal Chimes & Stage 4 Timed Ring Circuit
    if (
      !layout.puzzleSolved &&
      (layout.puzzleKind === 'crystal_chimes' || layout.puzzleKind === 'constellation_rings')
    ) {
      const triggerRadius = layout.puzzleKind === 'constellation_rings' ? 2.6 : 2.3;
      for (const b of layout.beacons) {
        if (b.active && !b.aligned && Math.hypot(this.foxX - b.x, this.foxZ - b.z) <= triggerRadius) {
          this.activatePuzzleNode(b.id);
          break;
        }
      }
    }

    for (const sec of layout.secrets) {
      if (sec.discovered) continue;
      if (Math.hypot(this.foxX - sec.x, this.foxZ - sec.z) <= 2.2) {
        this.discoverSecret(sec.id);
      }
    }

    for (const clue of layout.clues) {
      if (clue.discovered) continue;
      if (Math.hypot(this.foxX - clue.x, this.foxZ - clue.z) <= 4.6) {
        clue.discovered = true;
        this.score += 25;
        this.audio.playClueDiscover();
        this.ui.showBanner(clue.text, 6.2);
      }
    }

    this.sunLight.position.set(this.foxX + 28, this.foxY + 52, this.foxZ + 24);
    this.sunLight.target.position.set(this.foxX, this.foxY, this.foxZ);

    this.syncFoxTransform();
    this.animateFox(dt, this.foxVelForward, this.foxVelTurn);
    this.updateCamera(dt);
    this.updateHintArrowVisual(dt);
    this.evaluateContextTarget();
    this.syncHud();
  }

  private syncFoxTransform(): void {
    this.foxRig.root.position.set(this.foxX, this.foxY, this.foxZ);
    this.foxRig.root.rotation.y = this.foxYaw;
    this.foxRig.root.visible = this.cameraMode === 'third';
  }

  private animateFox(dt: number, forwardSpeed: number, turnSpeed: number): void {
    const moveMag = Math.abs(forwardSpeed);
    const turnMag = Math.abs(turnSpeed);
    const activeCycle = Math.max(moveMag * 1.45, turnMag * 3.4);

    if (activeCycle > 0.12) {
      this.gaitPhase += dt * (4.2 + activeCycle * 1.25);
    }

    if (this.eatAnimTimer > 0) {
      this.eatAnimTimer = Math.max(0, this.eatAnimTimer - dt);
    }
    const isEating = this.eatAnimTimer > 0;
    const eatU = isEating ? 1 - this.eatAnimTimer / this.eatAnimDuration : 0;
    // Smooth plateau envelope so the fox stays dipped down across 3 unmistakable wide chomps!
    const eatEnv = isEating
      ? Math.min(1, Math.sin(eatU * Math.PI) * 1.45)
      : 0;
    // 3 bold chomp bites: opens wide (0 -> 1) then snaps shut crisply
    const chompWave = isEating ? Math.pow(Math.abs(Math.sin(eatU * Math.PI * 3.0)), 0.72) : 0;

    const strideAmp = Math.min(0.54, moveMag * 0.08 + turnMag * 0.16);
    const s1 = Math.sin(this.gaitPhase) * strideAmp;
    const s2 = Math.sin(this.gaitPhase + Math.PI) * strideAmp;

    if (this.foxRig.legs.fl) this.foxRig.legs.fl.rotation.x = s1;
    if (this.foxRig.legs.br) this.foxRig.legs.br.rotation.x = s1;
    if (this.foxRig.legs.fr) this.foxRig.legs.fr.rotation.x = s2;
    if (this.foxRig.legs.bl) this.foxRig.legs.bl.rotation.x = s2;

    if (this.foxRig.body) {
      const eatBounce = isEating ? -eatEnv * 0.10 + chompWave * 0.035 : 0;
      this.foxRig.body.position.y = 0.60 + Math.abs(Math.sin(this.gaitPhase)) * strideAmp * 0.11 + eatBounce;
      this.foxRig.body.rotation.x = eatEnv * 0.22;
    }
    if (this.foxRig.tail) {
      const eatWag = isEating ? Math.sin(eatU * Math.PI * 8.0) * 0.34 * eatEnv : 0;
      this.foxRig.tail.rotation.y = Math.sin(this.simTime * 3.2 + this.gaitPhase * 0.4) * 0.24 - turnSpeed * 0.10 + eatWag;
      this.foxRig.tail.rotation.x = Math.sin(this.simTime * 2.1 + this.gaitPhase * 0.5) * 0.06 + eatEnv * 0.14;
    }
    if (this.foxRig.head) {
      this.foxRig.head.rotation.y = Math.max(-0.30, Math.min(0.30, turnSpeed * 0.15));
      // Clear head dip down toward berries + energetic chomp-nod on each bite
      this.foxRig.head.rotation.x = eatEnv * (0.56 + chompWave * 0.24);
      this.foxRig.head.position.y = 0.9295 - eatEnv * 0.16;
    }
    if (this.foxRig.jaw) {
      // Obvious, clearly visible wide lower-jaw chomping motion (~36 degrees open & snap shut!)
      this.foxRig.jaw.rotation.x = eatEnv * chompWave * 0.64;
    }
  }

  private updateCamera(dt: number): void {
    const sinY = Math.sin(this.foxYaw);
    const cosY = Math.cos(this.foxYaw);

    if (this.cameraMode === 'first') {
      const eyeX = this.foxX + sinY * 0.45;
      const eyeY = this.foxY + 1.02;
      const eyeZ = this.foxZ + cosY * 0.45;
      const lookX = eyeX + sinY * 6.0;
      const lookY = eyeY - 0.12;
      const lookZ = eyeZ + cosY * 6.0;

      this.camPos.set(eyeX, eyeY, eyeZ);
      this.camLook.set(lookX, lookY, lookZ);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camInitialized = true;
      return;
    }

    const followDist = 6.1;
    const followHeight = 2.75;
    const lookAhead = 2.2;

    if (!this.camInitialized) {
      this.camYaw = this.foxYaw;
      this.camFocusY = this.foxY;
      this.camInitialized = true;
    } else {
      const kYaw = 1 - Math.exp(-8.5 * dt);
      const kY = 1 - Math.exp(-8.0 * dt);
      this.camYaw += this.shortestAngleDiff(this.camYaw, this.foxYaw) * kYaw;
      this.camFocusY += (this.foxY - this.camFocusY) * kY;
    }

    const camSin = Math.sin(this.camYaw);
    const camCos = Math.cos(this.camYaw);
    this.camPos.set(
      this.foxX - camSin * followDist,
      this.camFocusY + followHeight,
      this.foxZ - camCos * followDist
    );
    this.camLook.set(
      this.foxX + camSin * lookAhead,
      this.camFocusY + 1.15,
      this.foxZ + camCos * lookAhead
    );

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private syncHud(): void {
    const layout = this.layouts[this.currentStage];
    const biome = BIOMES[this.currentStage];
    if (!layout || !biome) return;

    this.ui.updateHud({
      stageNumber: this.currentStage + 1,
      stageName: biome.name,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      cameraMode: this.cameraMode,
      bestiaryCount: this.bestiary.length,
      bonusUnlocked: this.bonusCreatureUnlocked,
      contextTarget: this.activeContext,
    });
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    this.timer.update(now);
    const dt = Math.min(0.05, Math.max(0, this.timer.getDelta()));
    this.stepSimulation(dt);
    this.composer.render();
  };

  private onResize = (): void => {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    cancelAnimationFrame(this.rafId);
  };

  private getStateSnapshot(): GameStateSnapshot {
    const layout = this.layouts[this.currentStage];
    const biome = BIOMES[this.currentStage];
    const uniqueProps = layout ? Array.from(new Set(layout.props.map((p) => p.kind))) : [];
    const beaconsActive = layout ? layout.beacons.filter((b) => b.active).length : 0;
    const beaconsAligned = layout ? layout.beacons.filter((b) => b.aligned).length : 0;
    const audioDbg = this.audio.getDebugInfo();
    const secProg = this.getTotalSecretsProgress();
    return {
      screen: this.screen,
      stageIndex: this.currentStage,
      stageNumber: this.currentStage + 1,
      stageName: biome?.name ?? '',
      puzzleKind: layout?.puzzleKind ?? 'starlight_beacons',
      score: this.score,
      lives: 1,
      energy: Math.round(this.energy),
      maxEnergy: this.maxEnergy,
      cameraMode: this.cameraMode,
      muted: this.audio.isMuted(),
      paused: this.screen === 'paused',
      seed: this.playthroughSeed,
      player: {
        x: Number(this.foxX.toFixed(2)),
        y: Number(this.foxY.toFixed(2)),
        z: Number(this.foxZ.toFixed(2)),
        yaw: Number(this.foxYaw.toFixed(2)),
        speed: Number(this.foxVelForward.toFixed(2)),
        inWater: this.foxInWater,
      },
      creatureBefriended: layout?.creature.befriended ?? false,
      bestiaryCount: this.bestiary.length,
      activeVerb: this.activeContext?.verb ?? null,
      activeVerbLabel: this.activeContext?.label ?? null,
      layoutValidated: layout?.validated ?? false,
      creaturePos: layout ? { x: Number(layout.creature.x.toFixed(2)), z: Number(layout.creature.z.toFixed(2)) } : { x: 0, z: 0 },
      exitPos: layout ? { x: Number(layout.exitPos.x.toFixed(2)), z: Number(layout.exitPos.z.toFixed(2)) } : { x: 0, z: 0 },
      exitKind: layout?.exitKind ?? 'portal',
      beaconsActive,
      beaconsAligned,
      beaconCount: layout?.beacons.length ?? 0,
      puzzleSolved: layout?.puzzleSolved ?? false,
      portalActivated: layout?.portalActivated ?? false,
      arenaRadius: layout?.arenaRadius ?? 118,
      propCount: layout?.props.length ?? 0,
      propKinds: uniqueProps,
      foodRemaining: layout ? layout.foods.filter((f) => !f.eaten).length : 0,
      secretsFound: layout ? layout.secrets.filter((s) => s.discovered).length : 0,
      secretCount: layout?.secrets.length ?? 0,
      totalSecretsFound: secProg.found,
      totalSecretCount: secProg.total,
      bonusCreatureUnlocked: this.bonusCreatureUnlocked,
      carryingWisp: this.carryingWispId !== null,
      constellationTimeLeft: Number(this.constellationTimer.toFixed(1)),
      audioContextState: audioDbg.contextState,
      bgmStarted: audioDbg.bgmStarted,
      walkAudioMode: audioDbg.walkAudioMode,
      hintActive: this.hintTimer > 0,
      hintTimeLeft: Number(this.hintTimer.toFixed(2)),
      hintTargetLabel: this.hintTimer > 0 ? this.lastHintTargetLabel : null,
    };
  }

  private registerWindowHandle(): void {
    const self = this;
    const handle: GameHandle = {
      get state(): GameStateSnapshot {
        return self.getStateSnapshot();
      },
      sim(seconds: number): void {
        const steps = Math.max(1, Math.round(seconds * 60));
        const stepDt = seconds / steps;
        for (let i = 0; i < steps; i++) {
          self.stepSimulation(stepDt);
        }
      },
      pause(): void {
        self.pause();
      },
      resume(): void {
        self.resume();
      },
      startGame(seed?: number): void {
        self.startGame(seed);
      },
      setCameraMode(mode: CameraMode): void {
        self.setCameraMode(mode);
      },
      toggleMute(): boolean {
        return self.toggleMute();
      },
      performContextAction(): boolean {
        return self.performContextAction();
      },
      moveToTarget(target: 'creature' | 'exit' | 'food' | 'clue' | 'beacon' | 'wisp' | 'secret' | 'water'): void {
        const layout = self.layouts[self.currentStage];
        if (!layout) return;
        let tx = self.foxX;
        let tz = self.foxZ;
        if (target === 'creature') {
          tx = layout.creature.x - 1.8;
          tz = layout.creature.z - 1.2;
        } else if (target === 'exit') {
          if (layout.exitKind === 'den') {
            const frontYaw = Math.atan2(-layout.exitPos.x, -layout.exitPos.z);
            tx = layout.exitPos.x + Math.sin(frontYaw) * 5.2;
            tz = layout.exitPos.z + Math.cos(frontYaw) * 5.2;
            self.foxYaw = frontYaw + Math.PI;
          } else {
            tx = layout.exitPos.x - 1.8;
            tz = layout.exitPos.z - 1.2;
          }
        } else if (target === 'wisp') {
          const w = layout.wisps.find((x) => !x.collected && !x.delivered);
          if (w) {
            tx = w.x;
            tz = w.z;
          }
        } else if (target === 'beacon') {
          let b =
            layout.beacons.find((x) => x.active && !x.aligned) ??
            layout.beacons.find((x) => !x.aligned) ??
            layout.beacons[0];
          if (layout.puzzleKind === 'crystal_chimes') {
            const stepPos = layout.beacons.filter((x) => x.aligned).length;
            const nextIdx = layout.chimeSequence[stepPos];
            if (nextIdx !== undefined && layout.beacons[nextIdx]) {
              b = layout.beacons[nextIdx];
            }
          }
          if (b) {
            tx = b.x - 1.8;
            tz = b.z - 1.2;
          }
        } else if (target === 'food') {
          const f = layout.foods.find((x) => !x.eaten);
          if (f) {
            tx = f.x;
            tz = f.z;
          }
        } else if (target === 'clue') {
          const c = layout.clues[0];
          if (c) {
            tx = c.x;
            tz = c.z;
          }
        } else if (target === 'secret') {
          const s = layout.secrets.find((x) => !x.discovered) ?? layout.secrets[0];
          if (s) {
            tx = s.x - 1.2;
            tz = s.z - 0.8;
          }
        } else if (target === 'water') {
          const pool = layout.waterPools[0];
          if (pool) {
            tx = pool.x;
            tz = pool.z;
          }
        }
        const resolved = resolveFoxCollisions(tx, tz, layout);
        self.foxX = resolved.x;
        self.foxZ = resolved.z;
        self.foxY = getTerrainHeight(self.foxX, self.foxZ, layout.stageIndex, layout.seed);
        self.foxInWater = isPointInWater(self.foxX, self.foxZ, layout.waterPools);
        self.syncFoxTransform();
        self.camInitialized = false;
        self.updateCamera(1.0);
        self.evaluateContextTarget();
        self.syncHud();
      },
      goToStage(stageIndex: number): void {
        if (self.screen !== 'playing') self.startGame();
        self.loadStage(stageIndex, false);
      },
      getBestiary(): BestiaryRecord[] {
        return [...self.bestiary];
      },
    };
    window.game = handle;
  }
}

new WhisperwildGame();
