/**
 * What the player is asking for, from keys or from thumbs. On a touch screen the left
 * thumb steers from wherever it lands (push up to tuck, down to brake) and the right
 * one has Jump, Boost and Grab.
 */

import type { RideInput } from './riding';

const STICK_PX = 58;

export interface ControlHandlers {
  onJumpDown: () => void;
  onJumpUp: () => void;
  /** The player moved between touch and keys. */
  onTouchChange: (touch: boolean) => void;
}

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

  constructor(root: HTMLElement, handlers: ControlHandlers) {
    this.handlers = handlers;
    this.root = root;
    const zone = root.querySelector<HTMLElement>('.touch-zone')!;
    this.stick = root.querySelector<HTMLElement>('.touch-stick')!;
    zone.addEventListener('pointerdown', this.stickDown);
    zone.addEventListener('pointermove', this.stickMove);
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) zone.addEventListener(end, this.stickUp);
    root.querySelectorAll<HTMLElement>('[data-touch]').forEach((button) => {
      const name = button.dataset.touch!;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        this.held.set(name, event.pointerId);
        button.classList.add('is-held');
        if (name === 'jump') this.handlers.onJumpDown();
      });
      const release = (event: PointerEvent) => {
        if (this.held.get(name) !== event.pointerId) return;
        this.held.delete(name);
        button.classList.remove('is-held');
        if (name === 'jump') this.handlers.onJumpUp();
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    });
    root.addEventListener('pointerdown', (event) => this.setTouch(event.pointerType === 'touch'), { capture: true });
    this.setTouch(window.matchMedia('(pointer: coarse)').matches);
  }

  private setTouch(touch: boolean): void {
    this.root.classList.toggle('is-touch', touch);
    if (touch === this.touch) return;
    this.touch = touch;
    this.handlers.onTouchChange(touch);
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
