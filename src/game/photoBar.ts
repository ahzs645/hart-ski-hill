/** The photograph's controls, the drags and wheel that move its camera, and the picture saved to a file. */

import { PHOTO_LENS, type PhotoCamera } from './photoCamera';

export interface PhotoBarActions {
  take: () => void;
  exit: () => void;
  /** The camera has moved. */
  moved: () => void;
}

export class PhotoBar {
  readonly element = document.createElement('div');
  private readonly lens: HTMLInputElement;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private readonly root: HTMLElement;
  private readonly actions: PhotoBarActions;
  private camera: PhotoCamera | null = null;

  constructor(root: HTMLElement, actions: PhotoBarActions) {
    this.root = root;
    this.actions = actions;
    this.element.className = 'ride-photo-bar';
    this.element.hidden = true;
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Photo');
    this.element.innerHTML = `
      <span class="photo-help photo-help-keys">Drag to go round · scroll to come closer · <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> <kbd>Q</kbd><kbd>E</kbd> to move</span>
      <span class="photo-help photo-help-touch">Drag to go round · pinch to come closer</span>
      <label class="photo-lens"><span>Lens</span>
        <input type="range" min="${PHOTO_LENS.least}" max="${PHOTO_LENS.most}" step="1" aria-label="Lens, wide to long" /></label>
      <button type="button" data-photo="take" class="photo-take" title="Save the picture (Space)">Save picture</button>
      <button type="button" data-photo="exit" title="Back (O)">Done</button>`;
    this.lens = this.element.querySelector('input')!;
    // To the right is closer: a longer lens.
    this.lens.addEventListener('input', () => {
      this.camera?.lens(PHOTO_LENS.least + PHOTO_LENS.most - Number(this.lens.value));
      actions.moved();
    });
    this.element.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if (!button) return;
      event.stopPropagation();
      button.blur();
      actions[button.dataset.photo as 'take' | 'exit']();
    });
  }

  open(camera: PhotoCamera): void {
    this.camera = camera;
    this.lens.value = String(PHOTO_LENS.least + PHOTO_LENS.most - camera.fovDegrees);
    this.element.hidden = false;
    this.root.addEventListener('pointerdown', this.down);
    this.root.addEventListener('pointermove', this.move);
    this.root.addEventListener('pointerup', this.up);
    this.root.addEventListener('pointercancel', this.up);
    this.root.addEventListener('wheel', this.wheel, { passive: false });
  }

  close(): void {
    this.camera = null;
    this.element.hidden = true;
    this.pointers.clear();
    this.root.removeEventListener('pointerdown', this.down);
    this.root.removeEventListener('pointermove', this.move);
    this.root.removeEventListener('pointerup', this.up);
    this.root.removeEventListener('pointercancel', this.up);
    this.root.removeEventListener('wheel', this.wheel);
  }

  private readonly down = (event: PointerEvent): void => {
    if ((event.target as HTMLElement).closest('button, input, label, a')) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };

  private readonly up = (event: PointerEvent): void => {
    this.pointers.delete(event.pointerId);
  };

  private readonly move = (event: PointerEvent): void => {
    const from = this.pointers.get(event.pointerId);
    if (!from || !this.camera) return;
    const spread = () => {
      const [a, b] = [...this.pointers.values()];
      return Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
    };
    const before = this.pointers.size === 2 ? spread() : 0;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.pointers.size === 1) this.camera.turn(event.clientX - from.x, event.clientY - from.y);
    else if (before) this.camera.closer(before / spread());
    this.actions.moved();
  };

  private readonly wheel = (event: WheelEvent): void => {
    if (!this.camera) return;
    event.preventDefault();
    this.camera.closer(Math.exp(Math.max(-80, Math.min(80, event.deltaY)) * 0.002));
    this.actions.moved();
  };
}

/** A picture of `canvas` as it is now, with who its map and ground are from along the foot, as a PNG. */
export function pictureOf(canvas: HTMLCanvasElement, credit: string): Promise<Blob | null> {
  const picture = document.createElement('canvas');
  picture.width = canvas.width;
  picture.height = canvas.height;
  const ctx = picture.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(canvas, 0, 0);
  const size = Math.max(11, Math.round(picture.height / 70));
  ctx.font = `500 ${size}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = size * 0.4;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillText(credit, picture.width - size, picture.height - size);
  return new Promise((resolve) => picture.toBlob(resolve, 'image/png'));
}

/** Hands the browser a file to save. */
export function saveFile(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
