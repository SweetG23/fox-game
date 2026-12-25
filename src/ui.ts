import { BIOMES, BONUS_GOLDEN_CREATURE } from './biomes';
import { BestiaryRecord, CameraMode, ContextTarget, GameScreen } from './types';
import { TouchJoystickVisual } from './input';

export interface UiHandlers {
  onStart: () => void;
  onResume: () => void;
  onRestart: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onSwitchCamera: () => void;
  onContextAction: () => void;
  onToggleBestiary: () => void;
}

const ROMAN_STAGES = ['I', 'II', 'III', 'IV', 'V'];

const MYSTIC_SEAL_SVG = `<svg viewBox="0 0 64 64" width="54" height="54" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
  <circle cx="32" cy="32" r="24" stroke-dasharray="4 4" opacity="0.6"></circle>
  <circle cx="32" cy="32" r="15" opacity="0.45"></circle>
  <polygon points="32,8 37,26 55,32 37,38 32,56 27,38 9,32 27,26" fill="currentColor" fill-opacity="0.14"></polygon>
  <circle cx="32" cy="32" r="3.5" fill="currentColor"></circle>
</svg>`;

const GOLDEN_SILHOUETTE_SVG = `<svg viewBox="0 0 64 64" width="54" height="54" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
  <circle cx="32" cy="32" r="26" stroke-dasharray="3 3" opacity="0.55"></circle>
  <path d="M21 15 L27 25 L37 25 L43 15 L44 31 L39 40 L32 45 L25 40 L20 31 Z" fill="currentColor" fill-opacity="0.18" stroke-linejoin="round"></path>
  <circle cx="27.5" cy="31.5" r="1.8" fill="currentColor"></circle>
  <circle cx="36.5" cy="31.5" r="1.8" fill="currentColor"></circle>
  <polygon points="32,48 34,53 39,54 34,56 32,61 30,56 25,54 30,53" fill="currentColor" fill-opacity="0.7"></polygon>
</svg>`;

const SPEAKER_ON_SVG = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon>
  <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
  <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
</svg>`;

const SPEAKER_OFF_SVG = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"></polygon>
  <line x1="23" y1="9" x2="17" y2="15"></line>
  <line x1="17" y1="9" x2="23" y2="15"></line>
</svg>`;

export class WhisperUi {
  private titleOverlay: HTMLElement;
  private startBtn: HTMLButtonElement;
  private hudRoot: HTMLElement;
  private stageBadge: HTMLElement;
  private energyFill: HTMLElement;
  private energyText: HTMLElement;
  private clueBanner: HTMLElement;
  private clueText: HTMLElement;
  private bonusToast: HTMLElement;
  private bonusToastTitle: HTMLElement;
  private bonusToastSub: HTMLElement;
  private actionBtn: HTMLButtonElement;
  private actionLabel: HTMLElement;
  private actionHint: HTMLElement;
  private navBestiaryLabel: HTMLElement;
  private navViewLabel: HTMLElement;
  private hintArrowIndicator: HTMLElement;
  private hintArrowSvg: HTMLElement;
  private hintArrowLabel: HTMLElement;
  private speakerBtn: HTMLButtonElement;
  private pauseOverlay: HTMLElement;
  private bestiaryModal: HTMLElement;
  private bestiaryList: HTMLElement;
  private bestiaryProgress: HTMLElement;
  private completeOverlay: HTMLElement;
  private completeList: HTMLElement;
  private touchJoyBase: HTMLElement;
  private touchJoyKnob: HTMLElement;

  private clueTimer = 0;
  private bonusToastTimer = 0;
  private isCoarsePointer = false;

  constructor(handlers: UiHandlers) {
    this.isCoarsePointer =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(pointer: coarse)').matches;

    this.titleOverlay = document.getElementById('title-overlay')!;
    this.startBtn = document.getElementById('start-btn') as HTMLButtonElement;
    this.hudRoot = document.getElementById('hud-root')!;
    this.stageBadge = document.getElementById('stage-badge')!;
    this.energyFill = document.getElementById('energy-fill')!;
    this.energyText = document.getElementById('energy-text')!;
    this.clueBanner = document.getElementById('clue-banner')!;
    this.clueText = document.getElementById('clue-text')!;
    this.bonusToast = document.getElementById('bonus-toast')!;
    this.bonusToastTitle = document.getElementById('bonus-toast-title')!;
    this.bonusToastSub = document.getElementById('bonus-toast-sub')!;
    this.actionBtn = document.getElementById('context-action-btn') as HTMLButtonElement;
    this.actionLabel = document.getElementById('context-action-label')!;
    this.actionHint = document.getElementById('context-action-hint')!;
    this.navBestiaryLabel = document.getElementById('nav-bestiary-label')!;
    this.navViewLabel = document.getElementById('nav-view-label')!;
    this.hintArrowIndicator = document.getElementById('hint-arrow-indicator')!;
    this.hintArrowSvg = document.getElementById('hint-arrow-svg')!;
    this.hintArrowLabel = document.getElementById('hint-arrow-label')!;
    this.speakerBtn = document.getElementById('speaker-btn') as HTMLButtonElement;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.bestiaryModal = document.getElementById('bestiary-modal')!;
    this.bestiaryList = document.getElementById('bestiary-list')!;
    this.bestiaryProgress = document.getElementById('bestiary-progress')!;
    this.completeOverlay = document.getElementById('complete-overlay')!;
    this.completeList = document.getElementById('complete-list')!;
    this.touchJoyBase = document.getElementById('touch-joy-base')!;
    this.touchJoyKnob = document.getElementById('touch-joy-knob')!;

    this.startBtn.addEventListener('click', () => handlers.onStart());
    document.getElementById('resume-btn')!.addEventListener('click', () => handlers.onResume());
    document.getElementById('restart-btn')!.addEventListener('click', () => handlers.onRestart());
    document.getElementById('complete-restart-btn')!.addEventListener('click', () => handlers.onRestart());
    document.getElementById('nav-pause-btn')!.addEventListener('click', () => handlers.onTogglePause());
    document.getElementById('nav-view-btn')!.addEventListener('click', () => handlers.onSwitchCamera());
    document.getElementById('nav-bestiary-btn')!.addEventListener('click', () => handlers.onToggleBestiary());
    document.getElementById('pause-bestiary-btn')!.addEventListener('click', () => handlers.onToggleBestiary());
    document.getElementById('bestiary-close-btn')!.addEventListener('click', () => handlers.onToggleBestiary());
    this.actionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onContextAction();
    });
    this.speakerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      handlers.onToggleMute();
    });

    if (this.isCoarsePointer) {
      const touchLegendHtml =
        '<span class="ctrl-item"><span class="ctrl-keys"><kbd class="kbd-key">Drag</kbd></span><span class="ctrl-label">Move</span></span>' +
        '<span class="ctrl-item"><span class="ctrl-keys"><kbd class="kbd-key">Tap</kbd></span><span class="ctrl-label">Go / Act</span></span>';
      document.querySelectorAll('.controls-legend-bar').forEach((el) => {
        el.innerHTML = touchLegendHtml;
      });
    }

    // Warm browser image cache for Bestiary portraits so cards display immediately upon opening
    if (typeof Image !== 'undefined') {
      const urls = [...BIOMES.map((b) => b.creature.portraitFile), BONUS_GOLDEN_CREATURE.portraitFile];
      for (const url of urls) {
        const pre = new Image();
        pre.src = url;
      }
    }
  }

  public setReady(): void {
    this.startBtn.disabled = false;
    this.startBtn.dataset.gate = 'ready';
    this.startBtn.textContent = 'START';
  }

  public setScreen(screen: GameScreen): void {
    this.titleOverlay.classList.toggle('hidden', screen !== 'title');
    this.hudRoot.classList.toggle('hidden', screen === 'title' || screen === 'complete');
    this.pauseOverlay.classList.toggle('hidden', screen !== 'paused');
    this.completeOverlay.classList.toggle('hidden', screen !== 'complete');
    if (screen !== 'playing') {
      this.setTouchJoystick({ active: false, originX: 0, originY: 0, knobX: 0, knobY: 0 });
    }
  }

  public updateHud(opts: {
    stageNumber: number;
    stageName: string;
    energy: number;
    maxEnergy: number;
    cameraMode: CameraMode;
    bestiaryCount: number;
    bonusUnlocked: boolean;
    contextTarget: ContextTarget | null;
  }): void {
    this.stageBadge.textContent = `Stage ${opts.stageNumber}/5 · ${opts.stageName}`;
    const pct = Math.max(0, Math.min(100, Math.round((opts.energy / opts.maxEnergy) * 100)));
    this.energyFill.style.width = `${pct}%`;
    this.energyText.textContent = `${pct}%`;

    const mainCount = opts.bonusUnlocked ? Math.max(0, opts.bestiaryCount - 1) : opts.bestiaryCount;
    this.navBestiaryLabel.textContent = opts.bonusUnlocked
      ? `Bestiary (${mainCount}/5 ★)`
      : `Bestiary (${mainCount}/5)`;
    this.navViewLabel.textContent = opts.cameraMode === 'third' ? '3rd View' : '1st View';

    if (opts.contextTarget) {
      this.actionBtn.classList.remove('hidden');
      this.actionLabel.textContent = opts.contextTarget.label;
      this.actionHint.textContent = this.isCoarsePointer ? 'Tap' : 'Space';
    } else {
      this.actionBtn.classList.add('hidden');
    }
  }

  public updateHintArrow(opts: {
    visible: boolean;
    opacity: number;
    angleDeg: number;
    label: string;
  }): void {
    if (!opts.visible || opts.opacity <= 0.005) {
      this.hintArrowIndicator.classList.add('hidden');
      this.hintArrowIndicator.style.opacity = '0';
      this.hintArrowIndicator.setAttribute('aria-hidden', 'true');
      return;
    }
    this.hintArrowIndicator.classList.remove('hidden');
    this.hintArrowIndicator.style.opacity = opts.opacity.toFixed(3);
    this.hintArrowIndicator.setAttribute('aria-hidden', 'false');
    this.hintArrowSvg.style.transform = `rotate(${opts.angleDeg.toFixed(1)}deg)`;
    this.hintArrowLabel.textContent = opts.label;
  }

  public showBanner(text: string, durationSec = 5.5): void {
    if (this.bonusToastTimer > 0) {
      // Do not cover the celebratory golden unlock toast
      return;
    }
    this.clueText.textContent = text;
    this.clueBanner.classList.remove('hidden');
    this.clueTimer = durationSec;
  }

  public showBonusToast(title: string, subtitle: string, durationSec = 6.8): void {
    this.clueTimer = 0;
    this.clueBanner.classList.add('hidden');
    this.bonusToastTitle.textContent = title;
    this.bonusToastSub.textContent = subtitle;
    this.bonusToast.classList.remove('hidden');
    this.bonusToastTimer = durationSec;
  }

  public tick(dt: number): void {
    if (this.clueTimer > 0) {
      this.clueTimer -= dt;
      if (this.clueTimer <= 0) {
        this.clueBanner.classList.add('hidden');
      }
    }
    if (this.bonusToastTimer > 0) {
      this.bonusToastTimer -= dt;
      if (this.bonusToastTimer <= 0) {
        this.bonusToast.classList.add('hidden');
      }
    }
  }

  public updateSpeaker(muted: boolean): void {
    this.speakerBtn.innerHTML = muted ? SPEAKER_OFF_SVG : SPEAKER_ON_SVG;
    this.speakerBtn.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    this.speakerBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.speakerBtn.classList.toggle('is-muted', muted);
  }

  public setTouchJoystick(vis: TouchJoystickVisual): void {
    if (!vis.active) {
      this.touchJoyBase.classList.add('hidden');
      return;
    }
    this.touchJoyBase.classList.remove('hidden');
    this.touchJoyBase.style.left = `${vis.originX}px`;
    this.touchJoyBase.style.top = `${vis.originY}px`;
    this.touchJoyKnob.style.transform = `translate(calc(-50% + ${vis.knobX}px), calc(-50% + ${vis.knobY}px))`;
  }

  public setBestiaryOpen(
    open: boolean,
    records: BestiaryRecord[],
    secretsFound = 0,
    totalSecrets = BIOMES.length
  ): void {
    this.bestiaryModal.classList.toggle('hidden', !open);
    if (open) {
      const mainCount = records.filter((r) => !r.isBonus).length;
      const hasBonus = records.some((r) => r.isBonus);
      this.bestiaryProgress.textContent = hasBonus
        ? `${mainCount} / ${BIOMES.length} Guardians · ★ Golden Unlocked`
        : `${mainCount} / ${BIOMES.length} Guardians · ${secretsFound} / ${totalSecrets} Secrets`;
      this.renderBestiaryInto(this.bestiaryList, records, secretsFound, totalSecrets);
    }
  }

  public isBestiaryOpen(): boolean {
    return !this.bestiaryModal.classList.contains('hidden');
  }

  public renderComplete(
    records: BestiaryRecord[],
    secretsFound = 0,
    totalSecrets = BIOMES.length
  ): void {
    this.renderBestiaryInto(this.completeList, records, secretsFound, totalSecrets);
  }

  private renderBestiaryInto(
    container: HTMLElement,
    records: BestiaryRecord[],
    secretsFound: number,
    totalSecrets: number
  ): void {
    container.innerHTML = '';
    const byStage = new Map<number, BestiaryRecord>();
    let bonusRec: BestiaryRecord | undefined;
    for (const r of records) {
      if (r.isBonus) bonusRec = r;
      else byStage.set(r.stageIndex, r);
    }

    for (const biome of BIOMES) {
      const rec = byStage.get(biome.index);
      const card = document.createElement('article');
      card.className = `bestiary-card ${rec ? 'is-discovered' : 'is-locked'}`;
      card.style.setProperty('--card-accent', biome.creature.accentColor);

      const portraitWrap = document.createElement('div');
      portraitWrap.className = 'bestiary-portrait-wrap';

      const crest = document.createElement('span');
      crest.className = 'bestiary-stage-crest';
      crest.textContent = ROMAN_STAGES[biome.index] ?? String(biome.index + 1);

      if (rec) {
        const img = document.createElement('img');
        img.src = rec.portraitFile || biome.creature.portraitFile;
        img.alt = `${rec.creatureName}, ${rec.creatureTitle}`;
        img.loading = 'eager';
        const vignette = document.createElement('div');
        vignette.className = 'bestiary-portrait-vignette';
        portraitWrap.appendChild(img);
        portraitWrap.appendChild(vignette);
      } else {
        const lockedArt = document.createElement('div');
        lockedArt.className = 'bestiary-locked-art';
        lockedArt.innerHTML = `${MYSTIC_SEAL_SVG}<span class="bestiary-locked-caption">Unmet Spirit</span>`;
        portraitWrap.appendChild(lockedArt);
      }
      portraitWrap.appendChild(crest);

      const body = document.createElement('div');
      body.className = 'bestiary-body';

      const head = document.createElement('div');
      head.className = 'bestiary-card-head';

      const nameEl = document.createElement('span');
      nameEl.className = 'bestiary-name';
      nameEl.textContent = rec ? rec.creatureName : '???';

      const metaEl = document.createElement('span');
      metaEl.className = 'bestiary-meta';
      metaEl.textContent = rec ? rec.creatureTitle : `Stage ${biome.index + 1} · ${biome.name}`;

      head.appendChild(nameEl);
      head.appendChild(metaEl);
      body.appendChild(head);

      if (rec) {
        const realmEl = document.createElement('span');
        realmEl.className = 'bestiary-realm';
        realmEl.textContent = `${rec.stageName} · Stage ${rec.stageIndex + 1}`;
        body.appendChild(realmEl);

        const quote = document.createElement('p');
        quote.className = 'bestiary-wisdom';
        quote.textContent = `“${rec.wisdom}”`;
        body.appendChild(quote);
      } else {
        const hint = document.createElement('p');
        hint.className = 'bestiary-wisdom';
        hint.textContent = `Explore ${biome.name} to befriend this guardian.`;
        body.appendChild(hint);
      }

      card.appendChild(portraitWrap);
      card.appendChild(body);
      container.appendChild(card);
    }

    // 6th Card: Bonus Golden Creature (unlocked when all secret relics across all stages are collected)
    const bonusCard = document.createElement('article');
    bonusCard.className = `bestiary-card is-bonus ${bonusRec ? 'is-discovered' : 'is-locked'}`;
    bonusCard.style.setProperty('--card-accent', BONUS_GOLDEN_CREATURE.accentColor);

    const bonusPortrait = document.createElement('div');
    bonusPortrait.className = 'bestiary-portrait-wrap';

    const bonusCrest = document.createElement('span');
    bonusCrest.className = 'bestiary-stage-crest';
    bonusCrest.textContent = '★';

    if (bonusRec) {
      const img = document.createElement('img');
      img.src = bonusRec.portraitFile || BONUS_GOLDEN_CREATURE.portraitFile;
      img.alt = `${bonusRec.creatureName}, ${bonusRec.creatureTitle}`;
      img.loading = 'eager';
      const vignette = document.createElement('div');
      vignette.className = 'bestiary-portrait-vignette';
      bonusPortrait.appendChild(img);
      bonusPortrait.appendChild(vignette);
    } else {
      const lockedArt = document.createElement('div');
      lockedArt.className = 'bestiary-locked-art';
      lockedArt.innerHTML = `${GOLDEN_SILHOUETTE_SVG}<span class="bestiary-locked-caption">Golden Spirit</span>`;
      bonusPortrait.appendChild(lockedArt);
    }
    bonusPortrait.appendChild(bonusCrest);

    const bonusBody = document.createElement('div');
    bonusBody.className = 'bestiary-body';

    const bonusHead = document.createElement('div');
    bonusHead.className = 'bestiary-card-head';

    const bonusName = document.createElement('span');
    bonusName.className = 'bestiary-name';
    bonusName.textContent = bonusRec ? bonusRec.creatureName : '???';

    const bonusMeta = document.createElement('span');
    bonusMeta.className = 'bestiary-meta';
    bonusMeta.textContent = bonusRec ? bonusRec.creatureTitle : 'Bonus Golden Guardian';

    bonusHead.appendChild(bonusName);
    bonusHead.appendChild(bonusMeta);
    bonusBody.appendChild(bonusHead);

    if (bonusRec) {
      const realmEl = document.createElement('span');
      realmEl.className = 'bestiary-realm';
      realmEl.textContent = BONUS_GOLDEN_CREATURE.realmLabel;
      bonusBody.appendChild(realmEl);

      const quote = document.createElement('p');
      quote.className = 'bestiary-wisdom';
      quote.textContent = `“${bonusRec.wisdom}”`;
      bonusBody.appendChild(quote);
    } else {
      const hint = document.createElement('p');
      hint.className = 'bestiary-wisdom';
      hint.textContent = `Collect all ${totalSecrets} secret relics across the realms to unlock (${secretsFound}/${totalSecrets}).`;
      bonusBody.appendChild(hint);
    }

    bonusCard.appendChild(bonusPortrait);
    bonusCard.appendChild(bonusBody);
    container.appendChild(bonusCard);
  }
}
