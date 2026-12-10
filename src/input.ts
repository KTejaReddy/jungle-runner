export type InputAction = 'left' | 'right' | 'jump' | 'slide' | 'pause';

interface BufferedAction {
  action: Exclude<InputAction, 'pause'>;
  expiresAt: number;
}

const BUFFER_WINDOW_MS = 180;
const SWIPE_THRESHOLD_PX = 28;

export class InputManager {
  private onAction: (action: InputAction) => void;
  private onFirstGesture: () => void;
  private buffer: BufferedAction | null = null;
  private touchStartX = 0;
  private touchStartY = 0;
  private touchTracking = false;
  private prevPadAxes = { x: 0, y: 0 };
  private prevPadButtons = new Set<number>();
  private keydownHandler: (e: KeyboardEvent) => void;
  private touchStartHandler: (e: TouchEvent) => void;
  private touchMoveHandler: (e: TouchEvent) => void;
  private touchEndHandler: () => void;
  private pointerDownHandler: () => void;

  constructor(
    target: HTMLElement,
    onAction: (action: InputAction) => void,
    onFirstGesture: () => void
  ) {
    this.onAction = onAction;
    this.onFirstGesture = onFirstGesture;

    this.keydownHandler = (e: KeyboardEvent) => {
      this.onFirstGesture();
      if (e.repeat) return;
      switch (e.code) {
        case 'ArrowLeft':
        case 'KeyA':
          e.preventDefault();
          this.dispatch('left');
          break;
        case 'ArrowRight':
        case 'KeyD':
          e.preventDefault();
          this.dispatch('right');
          break;
        case 'ArrowUp':
        case 'Space':
        case 'KeyW':
          e.preventDefault();
          this.dispatch('jump');
          break;
        case 'ArrowDown':
        case 'KeyS':
          e.preventDefault();
          this.dispatch('slide');
          break;
        case 'Escape':
        case 'KeyP':
          e.preventDefault();
          this.onAction('pause');
          break;
      }
    };

    this.touchStartHandler = (e: TouchEvent) => {
      this.onFirstGesture();
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      this.touchStartX = t.clientX;
      this.touchStartY = t.clientY;
      this.touchTracking = true;
    };

    this.touchMoveHandler = (e: TouchEvent) => {
      if (!this.touchTracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - this.touchStartX;
      const dy = t.clientY - this.touchStartY;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (ax < SWIPE_THRESHOLD_PX && ay < SWIPE_THRESHOLD_PX) return;

      this.touchTracking = false;
      if (ax > ay) {
        this.dispatch(dx < 0 ? 'left' : 'right');
      } else {
        this.dispatch(dy < 0 ? 'jump' : 'slide');
      }
    };

    this.touchEndHandler = () => {
      this.touchTracking = false;
    };

    this.pointerDownHandler = () => {
      this.onFirstGesture();
    };

    window.addEventListener('keydown', this.keydownHandler);
    target.addEventListener('touchstart', this.touchStartHandler, { passive: true });
    target.addEventListener('touchmove', this.touchMoveHandler, { passive: true });
    target.addEventListener('touchend', this.touchEndHandler, { passive: true });
    window.addEventListener('pointerdown', this.pointerDownHandler, { passive: true });
  }

  private dispatch(action: Exclude<InputAction, 'pause'>): void {
    this.buffer = {
      action,
      expiresAt: performance.now() + BUFFER_WINDOW_MS,
    };
    this.onAction(action);
  }

  public consumeBuffered(allowed: (a: Exclude<InputAction, 'pause'>) => boolean): Exclude<InputAction, 'pause'> | null {
    if (!this.buffer) return null;
    if (performance.now() > this.buffer.expiresAt) {
      this.buffer = null;
      return null;
    }
    if (allowed(this.buffer.action)) {
      const act = this.buffer.action;
      this.buffer = null;
      return act;
    }
    return null;
  }

  public clearBuffer(): void {
    this.buffer = null;
  }

  public pollGamepad(): void {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (!pad) continue;
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const dead = 0.5;
      if (ax < -dead && this.prevPadAxes.x >= -dead) this.dispatch('left');
      if (ax > dead && this.prevPadAxes.x <= dead) this.dispatch('right');
      if (ay < -dead && this.prevPadAxes.y >= -dead) this.dispatch('jump');
      if (ay > dead && this.prevPadAxes.y <= dead) this.dispatch('slide');
      this.prevPadAxes.x = ax;
      this.prevPadAxes.y = ay;

      const btnAction: [number, InputAction][] = [
        [0, 'jump'],  // A / Cross
        [1, 'slide'], // B / Circle
        [12, 'jump'], // D-pad Up
        [13, 'slide'],// D-pad Down
        [14, 'left'], // D-pad Left
        [15, 'right'],// D-pad Right
        [9, 'pause'], // Start
      ];
      for (const [idx, act] of btnAction) {
        const pressed = Boolean(pad.buttons[idx]?.pressed);
        const wasPressed = this.prevPadButtons.has(idx);
        if (pressed && !wasPressed) {
          if (act === 'pause') this.onAction('pause');
          else this.dispatch(act);
        }
        if (pressed) this.prevPadButtons.add(idx);
        else this.prevPadButtons.delete(idx);
      }
      break;
    }
  }

  public dispose(target: HTMLElement): void {
    window.removeEventListener('keydown', this.keydownHandler);
    target.removeEventListener('touchstart', this.touchStartHandler);
    target.removeEventListener('touchmove', this.touchMoveHandler);
    target.removeEventListener('touchend', this.touchEndHandler);
    window.removeEventListener('pointerdown', this.pointerDownHandler);
  }
}
