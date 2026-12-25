import * as THREE from 'three';

export interface TouchJoystickVisual {
  active: boolean;
  originX: number;
  originY: number;
  knobX: number;
  knobY: number;
}

export interface InputCallbacks {
  onContextAction: () => void;
  onTogglePause: () => void;
  onSwitchCamera: () => void;
  onTriggerHint: () => void;
  onGroundClick: (worldPos: THREE.Vector3) => void;
  onPointerTurnTarget: (worldPos: THREE.Vector3) => void;
  onFirstGesture: () => void;
  onTouchJoystickChange: (state: TouchJoystickVisual) => void;
}

export class InputController {
  private keys = new Set<string>();
  private canvas: HTMLCanvasElement;
  private getCamera: () => THREE.PerspectiveCamera;
  private getGround: () => THREE.Object3D | null;
  private isGameplayActive: () => boolean;
  private cb: InputCallbacks;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private lastWheelSwitchMs = 0;
  private lastWheelHintMs = 0;

  // Touch drag state (continuous movement drag from unclaimed play area)
  private activeTouchId: number | null = null;
  private touchOriginX = 0;
  private touchOriginY = 0;
  private touchCurrX = 0;
  private touchCurrY = 0;
  private touchStartTime = 0;
  private touchMovedFar = false;
  public touchForward = 0; // -1..1
  public touchTurn = 0; // -1..1

  // Hardware gamepad polling state
  private prevPadAction = false;
  private prevPadPause = false;
  private prevPadCam = false;

  constructor(
    canvas: HTMLCanvasElement,
    getCamera: () => THREE.PerspectiveCamera,
    getGround: () => THREE.Object3D | null,
    isGameplayActive: () => boolean,
    cb: InputCallbacks
  ) {
    this.canvas = canvas;
    this.getCamera = getCamera;
    this.getGround = getGround;
    this.isGameplayActive = isGameplayActive;
    this.cb = cb;

    this.bindEvents();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: true });
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);

    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  public clearTouch(): void {
    this.activeTouchId = null;
    this.touchForward = 0;
    this.touchTurn = 0;
    this.touchMovedFar = false;
    this.cb.onTouchJoystickChange({
      active: false,
      originX: 0,
      originY: 0,
      knobX: 0,
      knobY: 0,
    });
  }

  private onBlur = (): void => {
    this.keys.clear();
    this.clearTouch();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    this.cb.onFirstGesture();
    if (e.code === 'KeyP') {
      e.preventDefault();
      this.cb.onTogglePause();
      return;
    }
    if (!this.isGameplayActive()) return;

    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight' ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }

    if (e.code === 'Space' && !e.repeat) {
      this.cb.onContextAction();
      return;
    }
    if ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.repeat) {
      this.cb.onSwitchCamera();
      return;
    }

    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private raycastGround(clientX: number, clientY: number): THREE.Vector3 | null {
    const ground = this.getGround();
    if (!ground) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.getCamera());
    const hits = this.raycaster.intersectObject(ground, false);
    return hits.length > 0 ? hits[0].point : null;
  }

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.isGameplayActive()) return;
    const now = performance.now();
    if (e.deltaY < 0) {
      if (now - this.lastWheelHintMs > 220) {
        this.lastWheelHintMs = now;
        this.cb.onTriggerHint();
      }
    } else if (e.deltaY > 0) {
      if (now - this.lastWheelSwitchMs > 260) {
        this.lastWheelSwitchMs = now;
        this.cb.onSwitchCamera();
      }
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.cb.onFirstGesture();
    if (e.pointerType === 'mouse') {
      if (e.button === 1) {
        e.preventDefault();
        this.cb.onTogglePause();
        return;
      }
      if (!this.isGameplayActive()) return;
      if (e.button === 2) {
        e.preventDefault();
        this.cb.onContextAction();
        return;
      }
      if (e.button === 0) {
        const pt = this.raycastGround(e.clientX, e.clientY);
        if (pt) this.cb.onGroundClick(pt);
      }
      return;
    }

    // Touch input: drag anywhere on unclaimed play area
    if (!this.isGameplayActive()) return;
    if (this.activeTouchId === null) {
      this.activeTouchId = e.pointerId;
      this.touchOriginX = e.clientX;
      this.touchOriginY = e.clientY;
      this.touchCurrX = e.clientX;
      this.touchCurrY = e.clientY;
      this.touchStartTime = performance.now();
      this.touchMovedFar = false;
      this.touchForward = 0;
      this.touchTurn = 0;
      this.cb.onTouchJoystickChange({
        active: true,
        originX: this.touchOriginX,
        originY: this.touchOriginY,
        knobX: 0,
        knobY: 0,
      });
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isGameplayActive()) return;

    if (e.pointerType === 'mouse') {
      // Only pointer-follow when cursor is over canvas and keyboard isn't steering
      if (e.target === this.canvas && !this.hasKeyboardSteering()) {
        const pt = this.raycastGround(e.clientX, e.clientY);
        if (pt) this.cb.onPointerTurnTarget(pt);
      }
      return;
    }

    if (this.activeTouchId === e.pointerId) {
      this.touchCurrX = e.clientX;
      this.touchCurrY = e.clientY;
      const dx = this.touchCurrX - this.touchOriginX;
      const dy = this.touchCurrY - this.touchOriginY;
      const dist = Math.hypot(dx, dy);
      if (dist > 14) this.touchMovedFar = true;

      const maxR = 56;
      const clampedR = Math.min(dist, maxR);
      const ang = Math.atan2(dy, dx);
      const knobX = Math.cos(ang) * clampedR;
      const knobY = Math.sin(ang) * clampedR;

      const norm = clampedR / maxR;
      const deadzone = 0.14;
      if (norm < deadzone) {
        this.touchForward = 0;
        this.touchTurn = 0;
      } else {
        const scaled = (norm - deadzone) / (1 - deadzone);
        this.touchForward = (-Math.sin(ang)) * scaled; // drag up = forward
        this.touchTurn = (-Math.cos(ang)) * scaled; // drag left = positive yaw (turn left)
      }

      this.cb.onTouchJoystickChange({
        active: true,
        originX: this.touchOriginX,
        originY: this.touchOriginY,
        knobX,
        knobY,
      });
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.activeTouchId === e.pointerId) {
      const elapsed = performance.now() - this.touchStartTime;
      const wasQuickTap = !this.touchMovedFar && elapsed < 280;
      const tapX = e.clientX;
      const tapY = e.clientY;
      this.clearTouch();

      // Direct tap on play area moves fox toward tapped target
      if (wasQuickTap && this.isGameplayActive()) {
        const pt = this.raycastGround(tapX, tapY);
        if (pt) this.cb.onGroundClick(pt);
      }
    }
  };

  public hasKeyboardSteering(): boolean {
    return (
      this.keys.has('ArrowUp') ||
      this.keys.has('ArrowDown') ||
      this.keys.has('ArrowLeft') ||
      this.keys.has('ArrowRight') ||
      this.keys.has('KeyW') ||
      this.keys.has('KeyS') ||
      this.keys.has('KeyA') ||
      this.keys.has('KeyD')
    );
  }

  /**
   * Returns { forward: -1..1, turn: -1..1 } combining keyboard, touch drag, and hardware gamepad.
   * Note: ArrowLeft / ArrowRight return turn ONLY (forward = 0).
   */
  public getMovementAxes(): { forward: number; turn: number; usingManual: boolean } {
    let forward = 0;
    let turn = 0;

    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) forward += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) forward -= 1;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) turn += 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) turn -= 1;

    // Touch drag
    if (Math.abs(this.touchForward) > 0.01 || Math.abs(this.touchTurn) > 0.01) {
      forward = Math.max(-1, Math.min(1, forward + this.touchForward));
      turn = Math.max(-1, Math.min(1, turn + this.touchTurn));
    }

    // Hardware gamepad fallback
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad) continue;
      const axX = Math.abs(pad.axes[0] ?? 0) > 0.18 ? pad.axes[0] : 0;
      const axY = Math.abs(pad.axes[1] ?? 0) > 0.18 ? pad.axes[1] : 0;
      const dUp = pad.buttons[12]?.pressed ? 1 : 0;
      const dDown = pad.buttons[13]?.pressed ? 1 : 0;
      const dLeft = pad.buttons[14]?.pressed ? 1 : 0;
      const dRight = pad.buttons[15]?.pressed ? 1 : 0;

      forward = Math.max(-1, Math.min(1, forward - axY + dUp - dDown));
      turn = Math.max(-1, Math.min(1, turn - axX + dLeft - dRight));

      const actPressed = Boolean(pad.buttons[0]?.pressed);
      if (actPressed && !this.prevPadAction && this.isGameplayActive()) {
        this.cb.onContextAction();
      }
      this.prevPadAction = actPressed;

      const pausePressed = Boolean(pad.buttons[9]?.pressed);
      if (pausePressed && !this.prevPadPause) {
        this.cb.onTogglePause();
      }
      this.prevPadPause = pausePressed;

      const camPressed = Boolean(pad.buttons[3]?.pressed);
      if (camPressed && !this.prevPadCam && this.isGameplayActive()) {
        this.cb.onSwitchCamera();
      }
      this.prevPadCam = camPressed;
      break;
    }

    const usingManual = Math.abs(forward) > 0.01 || Math.abs(turn) > 0.01;
    return { forward, turn, usingManual };
  }
}
