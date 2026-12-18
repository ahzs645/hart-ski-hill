/**
 * What the player is asking for, from keys or from thumbs. On a touch screen the left
 * thumb steers from wherever it lands (push up to tuck, down to brake) and the right
 * one has Jump, Boost and Grab. Dragging the view itself looks around.
 */

import type { RideInput } from './riding';

const STICK_PX = 58;
/** Looking around: radians a pixel of drag, how far up and down, and how long a look is kept once let go, seconds. */
const LOOK_RATE = 0.006;
const LOOK_PITCH = [-0.35, 0.9] as const;
const LOOK_KEPT_S = 0.8;

export interface ControlHandlers {
  onJumpDown: () => void;
  onJumpUp: (cancelled: boolean) => void;
  /** The player moved between touch and keys. */
  onTouchChange: (touch: boolean) => void;
}

export type ThumbButton = 'jump' | 'boost' | 'grab';
export type ThumbPhase = 'down' | 'up' | 'cancel';

/** Thumb travel to steering: still near the middle, finer for small moves. */
export function stickToInput(dx: number, dy: number): { steer: number; tuck: boolean; brake: boolean } {
  const x = Math.max(-1, Math.min(1, dx / STICK_PX));
  const y = Math.max(-1, Math.min(1, dy / STICK_PX));
  const past = Math.max(0, Math.abs(x) - 0.14) / 0.86;
  return { steer: Math.sign(x) * past ** 1.3, tuck: y < -0.5, brake: y > 0.5 };
}

export class RideControls {
  touch = false;
  private readonly keys = new Set<string>();
  private readonly root: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly handlers: ControlHandlers;
  private stickPointer: number | null = null;
  private origin = { x: 0, y: 0 };
  private thumb = { steer: 0, tuck: false, brake: false };
  private readonly held = new Map<string, number>();
  /** Where the player is looking away from the camera's own view: round, and up over the rider. */
  readonly look = { yaw: 0, pitch: 0 };
  private lookPointer: number | null = null;
  private lookFrom = { x: 0, y: 0 };
  private lookIdle = Infinity;

  constructor(root: HTMLElement, handlers: ControlHandlers) {
    this.handlers = handlers;
    this.root = root;
    const zone = root.querySelector<HTMLElement>('.touch-zone')!;
    this.stick = root.querySelector<HTMLElement>('.touch-stick')!;
    zone.addEventListener('pointerdown', this.stickDown);
    zone.addEventListener('pointermove', this.stickMove);
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) zone.addEventListener(end, this.stickUp);
    root.querySelectorAll<HTMLElement>('[data-touch]').forEach((button) => {
      const name = button.dataset.touch;
      if (name !== 'boost' && name !== 'grab' && name !== 'jump') return;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.press(name, 'down', event.pointerId);
        button.classList.add('is-held');
      });
      const release = (event: PointerEvent) => {
        if (this.held.get(name) !== event.pointerId) return;
        this.press(name, event.type === 'pointerup' ? 'up' : 'cancel', event.pointerId);
        button.classList.remove('is-held');
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    });
    root.addEventListener('pointerdown', (event) => this.setTouch(event.pointerType === 'touch'), { capture: true });
    root.addEventListener('pointerdown', this.lookDown);
    root.addEventListener('pointermove', this.lookMove);
    for (const end of ['pointerup', 'pointercancel'] as const) root.addEventListener(end, this.lookUp);
    this.setTouch(window.matchMedia('(pointer: coarse)').matches);
  }

  /** A host button has no pointer in the canvas. Keep holds independent of steering and each other. */
  press(name: ThumbButton, phase: ThumbPhase, pointer = -1): void {
    if (phase === 'down') {
      if (this.held.has(name)) return;
      this.held.set(name, pointer);
      if (name === 'jump') this.handlers.onJumpDown();
    } else if (this.held.get(name) === pointer) {
      this.held.delete(name);
      if (name === 'jump') this.handlers.onJumpUp(phase === 'cancel');
    }
  }

  private setTouch(touch: boolean): void {
    this.root.classList.toggle('is-touch', touch);
    if (touch === this.touch) return;
    this.touch = touch;
    this.handlers.onTouchChange(touch);
  }

  private readonly lookDown = (event: PointerEvent): void => {
    const target = event.target as HTMLElement;
    if (this.lookPointer !== null || target.closest('button, input, select, label, a, .touch-zone, .ride-pause, .ride-tuner')) return;
    this.lookPointer = event.pointerId;
    this.lookFrom = { x: event.clientX, y: event.clientY };
  };

  private readonly lookMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointer) return;
    this.look.yaw -= (event.clientX - this.lookFrom.x) * LOOK_RATE;
    this.look.pitch = Math.max(LOOK_PITCH[0], Math.min(LOOK_PITCH[1], this.look.pitch + (event.clientY - this.lookFrom.y) * LOOK_RATE));
    this.lookFrom = { x: event.clientX, y: event.clientY };
    this.lookIdle = 0;
  };

  private readonly lookUp = (event: PointerEvent): void => {
    if (event.pointerId === this.lookPointer) this.lookPointer = null;
  };

  /** Lets a look go back to the camera's own view a moment after the drag ends. */
  easeLook(dt: number): void {
    if (this.lookPointer !== null) return;
    this.lookIdle += dt;
    if (this.lookIdle < LOOK_KEPT_S) return;
    // The short way round.
    this.look.yaw = Math.atan2(Math.sin(this.look.yaw), Math.cos(this.look.yaw));
    const left = Math.exp(-5 * dt);
    this.look.yaw = Math.abs(this.look.yaw) < 1e-3 ? 0 : this.look.yaw * left;
    this.look.pitch = Math.abs(this.look.pitch) < 1e-3 ? 0 : this.look.pitch * left;
  }

  private readonly stickDown = (event: PointerEvent): void => {
    if (this.stickPointer !== null) return;
    event.preventDefault();
    const zone = event.currentTarget as HTMLElement;
    zone.setPointerCapture(event.pointerId);
    this.stickPointer = event.pointerId;
    const box = zone.getBoundingClientRect();
    this.origin = { x: event.clientX, y: event.clientY };
    this.stick.style.left = `${event.clientX - box.left}px`;
    this.stick.style.top = `${event.clientY - box.top}px`;
    this.stick.classList.add('is-held');
  };

  private readonly stickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointer) return;
    const dx = event.clientX - this.origin.x;
    const dy = event.clientY - this.origin.y;
    this.thumb = stickToInput(dx, dy);
    const far = Math.max(1, Math.hypot(dx, dy) / STICK_PX);
    this.stick.style.setProperty('--x', `${dx / far}px`);
    this.stick.style.setProperty('--y', `${dy / far}px`);
  };

  private readonly stickUp = (event: PointerEvent): void => {
    if (event.pointerId === this.stickPointer) this.centreStick();
  };

  private centreStick(): void {
    this.stickPointer = null;
    this.thumb = { steer: 0, tuck: false, brake: false };
    this.stick.classList.remove('is-held');
    for (const name of ['left', 'top', '--x', '--y']) this.stick.style.removeProperty(name);
  }

  keyDown(code: string): void {
    this.setTouch(false);
    this.keys.add(code);
  }

  keyUp(code: string): void {
    this.keys.delete(code);
  }

  has(...codes: string[]): boolean {
    return codes.some((code) => this.keys.has(code));
  }

  clear(): void {
    this.keys.clear();
    this.lookPointer = null;
    this.held.clear();
    this.root.querySelectorAll('[data-touch].is-held').forEach((button) => button.classList.remove('is-held'));
    this.centreStick();
  }

  /** Anything that means "get moving". */
  get wantsToMove(): boolean {
    const { steer, tuck, brake } = this.read();
    return steer !== 0 || tuck || brake;
  }

  read(): RideInput {
    const keySteer = (this.has('KeyD', 'ArrowRight') ? 1 : 0) - (this.has('KeyA', 'ArrowLeft') ? 1 : 0);
    return {
      steer: keySteer || this.thumb.steer,
      tuck: this.has('KeyW', 'ArrowUp') || this.thumb.tuck,
      brake: this.has('KeyS', 'ArrowDown') || this.thumb.brake,
      boost: this.has('KeyE', 'KeyB') || this.held.has('boost'),
      grab: this.has('ShiftLeft', 'ShiftRight', 'KeyJ', 'KeyK') || this.held.has('grab'),
    };
  }
}
