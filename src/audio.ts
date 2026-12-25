import { createAudio, type AudioManager } from '@pillowfort/web-kit/audio';

export class WhisperAudio {
  private mgr: AudioManager;
  private preloadDone = false;
  private ambienceLoaded = false;
  private eatLoaded = false;
  private wantBgm = true;
  private bgmStarted = false;
  private fallbackPadNodes: OscillatorNode[] = [];
  private soundscapeStop: (() => void) | null = null;
  private currentBiome = 0;
  private soundscapeAccentTimer = 9.0;
  private stateListenerAttached = false;
  private paused = false;
  private stepCooldown = 0;
  private sloshCooldown = 0;
  private sloshStepParity = 0;
  private lastWalkInWater = false;
  private activeWalkSfx: 'dry' | 'water' = 'dry';
  private viscousNoiseBuffer: AudioBuffer | null = null;
  private viscousNoiseCtx: AudioContext | null = null;

  constructor() {
    this.mgr = createAudio({
      bgmVolume: 0.32, // Subtle, gentle enchanted soundbath
      sfxVolume: 0.95,
      muted: false,
      defaultSfxMinGapMs: 45,
    });
    // Explicitly ensure audio starts unmuted on every fresh game launch
    this.mgr.setMuted(false);
  }

  public async preload(): Promise<void> {
    try {
      const result = await this.mgr.load({
        ambience: 'assets/audio/whisperwild_ambience.mp3',
        eat: 'assets/audio/eat.wav',
      });
      this.ambienceLoaded = result.loaded.includes('ambience');
      this.eatLoaded = result.loaded.includes('eat');
    } catch {
      this.ambienceLoaded = false;
      this.eatLoaded = false;
    }
    this.preloadDone = true;
    this.tryStartBgm();
  }

  public setBiome(stageIndex: number): void {
    const next = Math.max(0, Math.min(4, stageIndex));
    if (this.currentBiome === next && this.soundscapeStop) return;
    this.currentBiome = next;
    this.restartSoundscape();
  }

  private stopSoundscape(): void {
    if (this.soundscapeStop) {
      this.soundscapeStop();
      this.soundscapeStop = null;
    }
  }

  private restartSoundscape(): void {
    this.stopSoundscape();
    const ctx = this.mgr.context;
    const bgmGain = this.mgr.bgmGain;
    if (!ctx || !bgmGain || ctx.state !== 'running' || this.paused) return;

    const now = ctx.currentTime;
    const layerGain = ctx.createGain();
    layerGain.gain.setValueAtTime(0.001, now);
    layerGain.gain.linearRampToValueAtTime(0.075, now + 1.8);
    layerGain.connect(bgmGain);

    const stoppables: Array<{ stop: () => void }> = [];

    // 1. Very soft filtered air cushion (looped pink-ish noise buffer)
    const noiseDur = 3.0;
    const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * noiseDur), ctx.sampleRate);
    const ch = noiseBuf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < ch.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.95 * b2 + w * 0.048;
      ch[i] = (b0 + b1 + b2) * 0.35;
    }
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    const windFreq =
      this.currentBiome === 1
        ? 360 // Cool moonlit air
        : this.currentBiome === 2 || this.currentBiome === 3
          ? 320 // Ethereal hushed air
          : 260; // Gentle woodland air
    windFilter.frequency.setValueAtTime(windFreq, now);
    windFilter.Q.setValueAtTime(1.1, now);

    // Slow LFO breathing on wind filter frequency
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.09, now);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(55, now);
    lfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);
    lfo.start(now);
    stoppables.push(lfo);

    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(this.currentBiome === 0 || this.currentBiome === 4 ? 0.16 : 0.12, now);
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(layerGain);
    windSrc.start(now);
    stoppables.push(windSrc);

    // 2. Very subtle biome harmonic shimmer (Stages 2, 3, 4)
    if (this.currentBiome === 1 || this.currentBiome === 2 || this.currentBiome === 3) {
      const freqs =
        this.currentBiome === 1
          ? [293.66, 440.0] // Moonlit silver fifth
          : this.currentBiome === 2
            ? [220.0, 329.63, 493.88] // Emerald crystalline hum
            : [261.63, 392.0, 587.33]; // Violet astral shimmer
      const humGain = ctx.createGain();
      humGain.gain.setValueAtTime(0.022, now);
      humGain.connect(layerGain);

      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now);
        osc.connect(humGain);
        osc.start(now);
        stoppables.push(osc);
      }
    }

    this.soundscapeStop = () => {
      try {
        const t = ctx.currentTime;
        layerGain.gain.cancelScheduledValues(t);
        layerGain.gain.setValueAtTime(layerGain.gain.value, t);
        layerGain.gain.linearRampToValueAtTime(0.0001, t + 0.35);
      } catch {
        // Ignore if context closed
      }
      for (const node of stoppables) {
        try {
          node.stop();
        } catch {
          // Ignore
        }
      }
    };
  }

  private playBiomeAmbientAccent(): void {
    if (this.paused || this.mgr.isMuted()) return;
    const ctx = this.mgr.context;
    const bgmGain = this.mgr.bgmGain;
    if (!ctx || !bgmGain || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    if (this.currentBiome === 0 || this.currentBiome === 4) {
      // Distant, whisper-soft singing-bowl swell (no bird sounds)
      const f = Math.random() < 0.5 ? 293.66 : 329.63;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0003, now);
      g.gain.linearRampToValueAtTime(0.013, now + 0.55);
      g.gain.exponentialRampToValueAtTime(0.0003, now + 2.4);
      osc.connect(g);
      g.connect(bgmGain);
      osc.start(now);
      osc.stop(now + 2.45);
    } else if (this.currentBiome === 1) {
      // Very faint moonlit glass shimmer
      const f = Math.random() < 0.5 ? 587.33 : 659.25;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0003, now);
      g.gain.linearRampToValueAtTime(0.012, now + 0.45);
      g.gain.exponentialRampToValueAtTime(0.0003, now + 1.9);
      osc.connect(g);
      g.connect(bgmGain);
      osc.start(now);
      osc.stop(now + 1.95);
    } else if (this.currentBiome === 2) {
      // Faint emerald crystal bowl overtone
      const pool = [440.0, 523.25, 659.25];
      const f = pool[Math.floor(Math.random() * pool.length)];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0003, now);
      g.gain.linearRampToValueAtTime(0.012, now + 0.35);
      g.gain.exponentialRampToValueAtTime(0.0003, now + 1.7);
      osc.connect(g);
      g.connect(bgmGain);
      osc.start(now);
      osc.stop(now + 1.75);
    } else {
      // Faint twilight astral resonance
      const pool = [523.25, 587.33, 783.99];
      const f = pool[Math.floor(Math.random() * pool.length)];
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0003, now);
      g.gain.linearRampToValueAtTime(0.012, now + 0.4);
      g.gain.exponentialRampToValueAtTime(0.0003, now + 1.6);
      osc.connect(g);
      g.connect(bgmGain);
      osc.start(now);
      osc.stop(now + 1.65);
    }
  }

  private attachStateListener(): void {
    const ctx = this.mgr.context;
    if (!ctx || this.stateListenerAttached) return;
    this.stateListenerAttached = true;
    ctx.addEventListener('statechange', () => {
      if (ctx.state === 'running' && !this.paused) {
        this.tryStartBgm();
      }
    });
  }

  private startFallbackPad(ctx: AudioContext, out: GainNode): void {
    if (this.fallbackPadNodes.length > 0) return;
    const now = ctx.currentTime;
    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.001, now);
    padGain.gain.linearRampToValueAtTime(0.055, now + 1.8);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    lp.connect(padGain);
    padGain.connect(out);

    // Gentle enchanted Dmaj9 drone pad as guaranteed fallback if MP3 fails to load/decode
    const freqs = [146.83, 220.0, 277.18, 329.63];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now);
      osc.connect(lp);
      osc.start(now);
      this.fallbackPadNodes.push(osc);
    }
  }

  private tryStartBgm(): void {
    if (!this.wantBgm || this.paused) return;
    const ctx = this.mgr.context;
    const bgmGain = this.mgr.bgmGain;
    if (!ctx || !bgmGain || ctx.state !== 'running') return;

    if (!this.soundscapeStop) {
      this.restartSoundscape();
    }

    if (this.bgmStarted) return;

    if (this.ambienceLoaded) {
      this.bgmStarted = true;
      this.mgr.playBgm('ambience', { loop: true, volume: 0.65, fadeMs: 900 });
    } else if (this.preloadDone) {
      this.bgmStarted = true;
      this.startFallbackPad(ctx, bgmGain);
    }
  }

  public unlockAndStartAmbience(): void {
    this.wantBgm = true;
    const unlockPromise = this.mgr.unlock();
    this.attachStateListener();

    const finish = () => {
      const ctx = this.mgr.context;
      if (!ctx) return;
      if (ctx.state !== 'running' && !this.paused) {
        void ctx
          .resume()
          .then(() => this.tryStartBgm())
          .catch(() => {});
      } else {
        this.tryStartBgm();
      }
    };

    void unlockPromise.then(finish).catch(() => {});
    finish();
  }

  public isRunning(): boolean {
    return this.mgr.context?.state === 'running' && this.bgmStarted;
  }

  public getDebugInfo(): {
    contextState: string;
    bgmStarted: boolean;
    ambienceLoaded: boolean;
    muted: boolean;
    paused: boolean;
    walkAudioMode: 'dry' | 'water';
  } {
    return {
      contextState: this.mgr.context?.state ?? 'uninitialized',
      bgmStarted: this.bgmStarted,
      ambienceLoaded: this.ambienceLoaded,
      muted: this.mgr.isMuted(),
      paused: this.paused,
      walkAudioMode: this.activeWalkSfx,
    };
  }

  public isMuted(): boolean {
    return this.mgr.isMuted();
  }

  public toggleMute(): boolean {
    const muted = this.mgr.toggleMute();
    if (!muted) {
      this.unlockAndStartAmbience();
    }
    return muted;
  }

  public setMuted(muted: boolean): void {
    this.mgr.setMuted(muted);
    if (!muted) {
      this.unlockAndStartAmbience();
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    const ctx = this.mgr.context;
    if (!ctx) return;
    if (paused) {
      if (ctx.state === 'running') {
        void ctx.suspend().catch(() => {});
      }
    } else {
      if (ctx.state !== 'running') {
        void ctx
          .resume()
          .then(() => this.tryStartBgm())
          .catch(() => {});
      } else {
        this.tryStartBgm();
      }
    }
  }

  public tick(dt: number): void {
    if (this.stepCooldown > 0) this.stepCooldown = Math.max(0, this.stepCooldown - dt);
    if (this.sloshCooldown > 0) this.sloshCooldown = Math.max(0, this.sloshCooldown - dt);
    if (!this.paused && !this.mgr.isMuted() && this.mgr.context?.state === 'running') {
      this.soundscapeAccentTimer -= dt;
      if (this.soundscapeAccentTimer <= 0) {
        this.soundscapeAccentTimer = 12.0 + Math.random() * 10.0;
        this.playBiomeAmbientAccent();
      }
    }
  }

  /**
   * Executes a synthesized SFX callback on the ready Web Audio SFX bus.
   * If AudioContext is suspended during a user gesture, resumes it first so
   * the very first action/click is never silently dropped.
   */
  private withReadyBus(play: (ctx: AudioContext, out: GainNode) => void): void {
    if (this.paused || this.mgr.isMuted()) return;
    if (!this.mgr.context) {
      this.unlockAndStartAmbience();
    }
    const ctx = this.mgr.context;
    const out = this.mgr.sfxGain;
    if (!ctx || !out) return;

    if (ctx.state === 'running') {
      this.tryStartBgm();
      play(ctx, out);
      return;
    }

    void ctx
      .resume()
      .then(() => {
        this.tryStartBgm();
        const readyOut = this.mgr.sfxGain;
        if (!this.paused && !this.mgr.isMuted() && ctx.state === 'running' && readyOut) {
          play(ctx, readyOut);
        }
      })
      .catch(() => {});
  }

  /**
   * Builds and caches a 2-second brown/pink-weighted noise buffer for viscous liquid synthesis
   * so rapid footsteps in water never allocate per-step buffers.
   */
  private getViscousNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.viscousNoiseBuffer && this.viscousNoiseCtx === ctx) {
      return this.viscousNoiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 2.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let brown = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + w * 0.032;
      b1 = 0.982 * b1 + w * 0.038;
      b2 = 0.945 * b2 + w * 0.052;
      brown = Math.max(-1, Math.min(1, brown * 0.97 + w * 0.085));
      ch[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2) * 0.42 + brown * 0.58));
    }
    this.viscousNoiseBuffer = buf;
    this.viscousNoiseCtx = ctx;
    return buf;
  }

  /**
   * Gentle paw step adapted to biome terrain (moss/earth, lunar dust, or crystal soil),
   * temporarily switching to rhythmic wet sloshing/squishing while moving through water/liquid pools.
   */
  public playWalkStep(inWater: boolean, biomeIndex = 0): void {
    if (inWater !== this.lastWalkInWater) {
      this.lastWalkInWater = inWater;
      if (inWater) {
        this.sloshCooldown = Math.min(this.sloshCooldown, 0.05);
      } else {
        this.stepCooldown = Math.min(this.stepCooldown, 0.05);
      }
    }

    if (inWater) {
      this.playWaterSlosh();
      return;
    }
    if (this.paused || this.mgr.isMuted()) return;
    if (this.stepCooldown > 0) return;
    this.stepCooldown = 0.26;
    this.activeWalkSfx = 'dry';

    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      // Soft filtered noise brush (moss/leaves/gravel)
      const dur = 0.1;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const env = Math.sin((i / data.length) * Math.PI);
        data[i] = (Math.random() * 2 - 1) * env * 0.72;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      const baseFreq = biomeIndex === 1 ? 920 : biomeIndex === 2 || biomeIndex === 3 ? 780 : 620;
      filter.frequency.setValueAtTime(baseFreq + Math.random() * 190, now);
      filter.Q.setValueAtTime(biomeIndex === 1 ? 1.8 : 1.2, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime(0.34, now + 0.018);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      noise.start(now);

      // Subtle warm paw thump
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140 + Math.random() * 24, now);
      osc.frequency.exponentialRampToValueAtTime(66, now + 0.07);
      const oGain = ctx.createGain();
      oGain.gain.setValueAtTime(0.001, now);
      oGain.gain.linearRampToValueAtTime(0.22, now + 0.012);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(oGain);
      oGain.connect(out);
      osc.start(now);
      osc.stop(now + 0.085);
    });
  }

  /**
   * Synthesized rhythmic wet sloshing and viscous liquid squishing while moving through
   * water/liquid pools: thick mud, wet clay, or heavy foam being squeezed at low-to-mid
   * pitch with soft gurgles and faint air bubbles, with no sharp splashes or echoes.
   */
  public playWaterSlosh(): void {
    if (this.paused || this.mgr.isMuted()) return;
    if (this.sloshCooldown > 0) return;

    this.sloshStepParity = 1 - this.sloshStepParity;
    const parity = this.sloshStepParity;
    // Alternating left/right paw rhythmic squish cadence
    this.sloshCooldown = parity === 0 ? 0.33 : 0.37;
    this.activeWalkSfx = 'water';

    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const dur = 0.28 + parity * 0.035 + Math.random() * 0.025;

      // Shared warm lowpass stage keeps everything thick, viscous, and free of sharp splashes
      const dampLp = ctx.createBiquadFilter();
      dampLp.type = 'lowpass';
      dampLp.frequency.setValueAtTime(820 + Math.random() * 70, now);
      dampLp.Q.setValueAtTime(0.75, now);
      dampLp.connect(out);

      // 1. Thick mud / wet clay / heavy foam squeeze noise (two-lobe press + suction release)
      const noiseBuf = this.getViscousNoiseBuffer(ctx);
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;
      const startOffset = Math.random() * 1.35;

      // Primary resonant squish formant (low-to-mid sweep)
      const squishBp = ctx.createBiquadFilter();
      squishBp.type = 'bandpass';
      const fStart = 185 + parity * 22 + Math.random() * 24;
      const fPeak = 400 + parity * 30 + Math.random() * 85;
      const fEnd = 155 + Math.random() * 32;
      squishBp.frequency.setValueAtTime(fStart, now);
      squishBp.frequency.exponentialRampToValueAtTime(fPeak, now + dur * 0.42);
      squishBp.frequency.exponentialRampToValueAtTime(fEnd, now + dur);
      squishBp.Q.setValueAtTime(3.4 + Math.random() * 0.7, now);

      // Soft gurgle LFO modulating the squish formant for organic wet wobble
      const gurgleLfo = ctx.createOscillator();
      gurgleLfo.type = 'sine';
      gurgleLfo.frequency.setValueAtTime(18 + Math.random() * 7, now);
      const gurgleDepth = ctx.createGain();
      gurgleDepth.gain.setValueAtTime(34 + Math.random() * 12, now);
      gurgleLfo.connect(gurgleDepth);
      gurgleDepth.connect(squishBp.frequency);
      gurgleLfo.start(now);
      gurgleLfo.stop(now + dur + 0.03);

      // Secondary clay-cavity downward squelch formant
      const clayBp = ctx.createBiquadFilter();
      clayBp.type = 'bandpass';
      clayBp.frequency.setValueAtTime(325 + Math.random() * 45, now);
      clayBp.frequency.exponentialRampToValueAtTime(150 + Math.random() * 25, now + dur);
      clayBp.Q.setValueAtTime(4.5, now);

      const squishGain = ctx.createGain();
      squishGain.gain.setValueAtTime(0.0008, now);
      // Soft rounded attack (no sharp splash), dip, then viscous suction swell and dry cutoff
      squishGain.gain.linearRampToValueAtTime(0.46, now + 0.042);
      squishGain.gain.linearRampToValueAtTime(0.24, now + dur * 0.46);
      squishGain.gain.linearRampToValueAtTime(0.38, now + dur * 0.68);
      squishGain.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      const clayGain = ctx.createGain();
      clayGain.gain.setValueAtTime(0.0008, now);
      clayGain.gain.linearRampToValueAtTime(0.28, now + 0.055);
      clayGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.92);

      noiseSrc.connect(squishBp);
      squishBp.connect(squishGain);
      squishGain.connect(dampLp);

      noiseSrc.connect(clayBp);
      clayBp.connect(clayGain);
      clayGain.connect(dampLp);

      noiseSrc.start(now, startOffset, dur + 0.02);

      // 2. Heavy viscous mud/clay suction body (low-to-mid pitch-bent triangle)
      const bodyOsc = ctx.createOscillator();
      bodyOsc.type = 'triangle';
      const bodyBase = 122 + parity * 12 + Math.random() * 14;
      bodyOsc.frequency.setValueAtTime(bodyBase, now);
      bodyOsc.frequency.exponentialRampToValueAtTime(84 + Math.random() * 10, now + dur * 0.36);
      bodyOsc.frequency.exponentialRampToValueAtTime(150 + Math.random() * 22, now + dur * 0.82);

      const bodyLp = ctx.createBiquadFilter();
      bodyLp.type = 'lowpass';
      bodyLp.frequency.setValueAtTime(340, now);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.0008, now);
      bodyGain.gain.linearRampToValueAtTime(0.16, now + 0.048);
      bodyGain.gain.linearRampToValueAtTime(0.11, now + dur * 0.65);
      bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + dur * 0.94);

      bodyOsc.connect(bodyLp);
      bodyLp.connect(bodyGain);
      bodyGain.connect(dampLp);
      bodyOsc.start(now);
      bodyOsc.stop(now + dur + 0.02);

      // 3. Soft gurgles & faint air bubbles escaping thick mud/foam (2-3 low-to-mid micro-chirps)
      const bubbleCount = parity === 0 ? 3 : 2;
      for (let i = 0; i < bubbleCount; i++) {
        const bStart = now + 0.055 + i * 0.072 + Math.random() * 0.022;
        const bDur = 0.04 + Math.random() * 0.02;
        if (bStart + bDur > now + dur + 0.01) break;

        const bOsc = ctx.createOscillator();
        bOsc.type = 'sine';
        const bLow = 195 + Math.random() * 85;
        const bHigh = bLow * (1.42 + Math.random() * 0.32); // Stays softly in low-to-mid range
        bOsc.frequency.setValueAtTime(bLow, bStart);
        bOsc.frequency.exponentialRampToValueAtTime(bHigh, bStart + bDur);

        const bGain = ctx.createGain();
        bGain.gain.setValueAtTime(0.0005, bStart);
        bGain.gain.linearRampToValueAtTime(0.052 + Math.random() * 0.024, bStart + bDur * 0.35);
        bGain.gain.exponentialRampToValueAtTime(0.0005, bStart + bDur);

        bOsc.connect(bGain);
        bGain.connect(dampLp);
        bOsc.start(bStart);
        bOsc.stop(bStart + bDur + 0.008);
      }
    });
  }

  /**
   * Natural crisp eating/munching sound effect (assets/audio/eat.wav).
   */
  public playEat(): void {
    this.withReadyBus((ctx, out) => {
      if (this.eatLoaded) {
        this.mgr.playSfx('eat', { volume: 0.92, rate: 1.0, jitter: 0.06, minGapMs: 120 });
        return;
      }

      // Fallback organic crunch if eat.wav failed to load
      const now = ctx.currentTime;
      for (let k = 0; k < 3; k++) {
        const start = now + k * 0.16;
        const dur = 0.09;
        const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          const env = Math.pow(1 - i / data.length, 2.0);
          data[i] = (Math.random() < 0.25 ? Math.random() * 2 - 1 : 0) * env;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(1100 + k * 140, start);
        filt.Q.setValueAtTime(1.6, start);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.42, start);
        g.gain.exponentialRampToValueAtTime(0.001, start + dur);
        src.connect(filt);
        filt.connect(g);
        g.connect(out);
        src.start(start);
      }
    });
  }

  /**
   * Tactile stone-turn slide + crystalline starlight chime when rotating a beacon.
   */
  public playBeaconRotate(aligned: boolean, alignedCount = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      // Stone mechanism turn
      const dur = 0.17;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const env = Math.sin((i / data.length) * Math.PI);
        data[i] = (Math.random() * 2 - 1) * env * 0.65;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.32, now + 0.03);
      ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
      noise.connect(lp);
      lp.connect(ng);
      ng.connect(out);
      noise.start(now);

      // Crystal chime (resonant harmonic triad when aligned)
      const basePitch = aligned ? 659.25 + alignedCount * 110 : 440 + Math.random() * 35;
      const notes = aligned ? [basePitch, basePitch * 1.25, basePitch * 1.5] : [basePitch];
      notes.forEach((freq, idx) => {
        const t = now + 0.03 + idx * 0.06;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(aligned ? 0.28 : 0.19, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t + (aligned ? 0.85 : 0.34));
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + (aligned ? 0.9 : 0.38));
      });
    });
  }

  /**
   * Shimmering starlight awakening chime when a dormant beacon lights up.
   */
  public playBeaconAwaken(beaconIndex = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      const base = 523.25 + beaconIndex * 90;
      const notes = [base, base * 1.25, base * 1.5, base * 2.0];
      notes.forEach((freq, i) => {
        const t = now + i * 0.065;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.9);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.95);
      });
    });
  }

  /**
   * Luminous swelling chord when the portal materializes into reality.
   */
  public playPortalMaterialize(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      const chord = [293.66, 440.0, 554.37, 659.25, 880.0, 1108.73]; // Radiant Dmaj9 swell
      chord.forEach((freq, i) => {
        const t = now + i * 0.085;
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq * 0.98, t);
        osc.frequency.exponentialRampToValueAtTime(freq, t + 0.35);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.14);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 1.55);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 1.6);
      });
    });
  }

  /**
   * Soft mystic bell whisper when discovering a waystone clue.
   */
  public playClueDiscover(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      [783.99, 1046.5].forEach((freq, i) => {
        const t = now + i * 0.075;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.2, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.55);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.6);
      });
    });
  }

  /**
   * Luminous creature discovery / befriending cue.
   */
  public playCreatureActivate(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      const chord = [587.33, 739.99, 880.0, 1174.66];
      chord.forEach((freq, i) => {
        const t = now + i * 0.085;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 1.15);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 1.2);
      });
    });
  }

  /**
   * Gentle shimmering portal transition cue.
   */
  public playPortalEnter(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      const freqs = [392.0, 493.88, 587.33, 783.99];
      freqs.forEach((f, idx) => {
        const t = now + idx * 0.06;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 1.12, t + 0.65);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.24, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.75);
      });
    });
  }

  /**
   * Cheerful warm den-discovery / sleep cue.
   */
  public playDenDiscover(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;

      const melody = [523.25, 659.25, 783.99, 987.77, 1046.5];
      melody.forEach((freq, i) => {
        const t = now + i * 0.1;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.26, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.95);
      });
    });
  }

  /**
   * Soft wooden tap for UI/camera toggle.
   */
  public playUiClick(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(320, now + 0.048);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.06);
    });
  }

  /**
   * Silver bell resonance when attuning a Lunar Echo Pillar (Stage 2).
   */
  public playLunarAttune(stepIndex = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const base = [440.0, 554.37, 659.25][stepIndex % 3];
      [base, base * 1.5, base * 2.0].forEach((freq, i) => {
        const t = now + i * 0.055;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.24 - i * 0.04, t + 0.025);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 1.15);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 1.2);
      });
    });
  }

  /**
   * Rising crystalline harmonic chime for Stage 3 Crystal Resonance Chimes.
   */
  public playCrystalChime(stepIndex = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const base = [523.25, 659.25, 783.99][stepIndex % 3];
      [base, base * 1.25, base * 2.0].forEach((freq, i) => {
        const t = now + i * 0.04;
        const osc = ctx.createOscillator();
        osc.type = i === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.26 - i * 0.05, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.95);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 1.0);
      });
    });
  }

  /**
   * Airy astral harp sweep when linking a Constellation Ring (Stage 4).
   */
  public playRingLink(stepIndex = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const roots = [493.88, 587.33, 659.25, 783.99];
      const base = roots[stepIndex % roots.length];
      [base, base * 1.25, base * 1.5].forEach((freq, i) => {
        const t = now + i * 0.05;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.04, t + 0.5);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.72);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.76);
      });
    });
  }

  /**
   * Warm golden hearth chord when kindling a Heartwood Spirit Lantern (Stage 5).
   */
  public playLanternKindle(count = 1): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const base = 392.0 + (count - 1) * 65;
      [base, base * 1.25, base * 1.5, base * 2.0].forEach((freq, i) => {
        const t = now + i * 0.06;
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.92);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.96);
      });
    });
  }

  /**
   * Shimmering ascending sparkle arpeggio when discovering a hidden secret.
   */
  public playSecretDiscover(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const notes = [659.25, 783.99, 987.77, 1318.51];
      notes.forEach((freq, i) => {
        const t = now + i * 0.065;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.72);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.76);
      });
    });
  }

  /**
   * Radiant celebratory golden harp-bell arpeggio when all secret relics unlock the bonus Golden Spirit Fox.
   */
  public playGoldenCreatureUnlock(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
      notes.forEach((freq, i) => {
        const t = now + i * 0.085;
        const osc = ctx.createOscillator();
        osc.type = i % 2 === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.24, t + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 1.35);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 1.4);
      });
    });
  }

  /**
   * Crisp electric arc crackle followed by soft distant lunar thunder (Stage 2).
   */
  public playLunarLightning(intensity = 1.0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const vol = Math.max(0.25, Math.min(1.0, intensity));

      const crackLen = Math.floor(ctx.sampleRate * 0.22);
      const crackBuf = ctx.createBuffer(1, crackLen, ctx.sampleRate);
      const crackCh = crackBuf.getChannelData(0);
      for (let i = 0; i < crackLen; i++) {
        const env = Math.exp(-i / (ctx.sampleRate * 0.055));
        crackCh[i] = (Math.random() * 2 - 1) * env * (Math.random() < 0.28 ? 1.0 : 0.35);
      }
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = crackBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.setValueAtTime(1.2, now);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.18 * vol, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      crackSrc.connect(bp);
      bp.connect(cg);
      cg.connect(out);
      crackSrc.start(now);

      const rumLen = Math.floor(ctx.sampleRate * 1.45);
      const rumBuf = ctx.createBuffer(1, rumLen, ctx.sampleRate);
      const rumCh = rumBuf.getChannelData(0);
      let lpState = 0;
      for (let i = 0; i < rumLen; i++) {
        const w = Math.random() * 2 - 1;
        lpState = lpState * 0.96 + w * 0.04;
        const t = i / ctx.sampleRate;
        const env = Math.min(1, t / 0.14) * Math.exp(-t * 1.85);
        rumCh[i] = lpState * env * 2.8;
      }
      const rumSrc = ctx.createBufferSource();
      rumSrc.buffer = rumBuf;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(145, now + 0.08);
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.001, now + 0.06);
      rg.gain.linearRampToValueAtTime(0.28 * vol, now + 0.22);
      rg.gain.exponentialRampToValueAtTime(0.0008, now + 1.48);
      rumSrc.connect(lp);
      lp.connect(rg);
      rg.connect(out);
      rumSrc.start(now + 0.06);
    });
  }

  /**
   * Nocturnal bioluminescent echo-bloom chime (Stage 3 Night Realm).
   */
  public playEchoBloom(index = 0): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const base = [440.0, 523.25, 659.25][index % 3];
      [base, base * 1.5, base * 2.0].forEach((freq, i) => {
        const t = now + i * 0.055;
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.03, t + 0.45);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22 - i * 0.04, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.85);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.9);
      });
    });
  }

  /**
   * Radiant warm thermal charge swell (Stage 4 Heat Vision Realm).
   */
  public playThermalCharge(): void {
    this.withReadyBus((ctx, out) => {
      const now = ctx.currentTime;
      const freqs = [293.66, 440.0, 587.33, 880.0];
      freqs.forEach((freq, i) => {
        const t = now + i * 0.045;
        const osc = ctx.createOscillator();
        osc.type = i < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq * 0.92, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.08, t + 0.55);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.20, t + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.65);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.7);
      });
    });
  }

  public dispose(): void {
    this.stopSoundscape();
    for (const osc of this.fallbackPadNodes) {
      try {
        osc.stop();
      } catch {
        // Already stopped
      }
    }
    this.fallbackPadNodes = [];
    this.viscousNoiseBuffer = null;
    this.viscousNoiseCtx = null;
    this.mgr.dispose();
  }
}
