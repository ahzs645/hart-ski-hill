/** The replay's controls along the bottom: play, a line to move along, how fast, which camera, a picture, and out. */

import { formatTimer } from './rideText';

export const REPLAY_RATES = [0.25, 0.5, 1, 2] as const;
const RATE_NAMES: Record<number, string> = { 0.25: '¼×', 0.5: '½×', 1: '1×', 2: '2×' };

export interface ReplayBarActions {
  play: () => void;
  seek: (share: number) => void;
  rate: (rate: number) => void;
  camera: () => void;
  photo: () => void;
  exit: () => void;
}

export class ReplayBar {
  readonly element = document.createElement('div');
  private readonly line: HTMLInputElement;
  private readonly playButton: HTMLButtonElement;
  private readonly time: HTMLElement;
  private readonly camera: HTMLElement;

  constructor(actions: ReplayBarActions) {
    this.element.className = 'ride-replay-bar';
    this.element.hidden = true;
    this.element.setAttribute('role', 'group');
    this.element.setAttribute('aria-label', 'Replay');
    this.element.innerHTML = `
      <div class="replay-line">
        <button type="button" data-replay="play" class="replay-play" aria-label="Pause the replay"></button>
        <input type="range" min="0" max="1" step="0.0005" value="0" aria-label="Place in the replay" />
        <span class="replay-time"></span>
      </div>
      <div class="replay-choices">
        <span class="replay-rates" role="group" aria-label="Speed">
          ${REPLAY_RATES.map((rate) => `<button type="button" data-rate="${rate}" aria-pressed="false">${RATE_NAMES[rate]}</button>`).join('')}
        </span>
        <button type="button" data-replay="camera" title="Next camera (C)"><span class="replay-camera"></span></button>
        <button type="button" data-replay="photo" title="Take a picture (O)">Photo</button>
        <button type="button" data-replay="exit" title="Back to the ride (P)">Done</button>
      </div>`;
    this.line = this.element.querySelector('input')!;
    this.playButton = this.element.querySelector('[data-replay="play"]')!;
    this.time = this.element.querySelector('.replay-time')!;
    this.camera = this.element.querySelector('.replay-camera')!;
    this.line.addEventListener('input', () => actions.seek(Number(this.line.value)));
    this.element.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if (!button) return;
      event.stopPropagation();
      // The keys go on steering the replay, not the button last pressed.
      button.blur();
      if (button.dataset.rate) actions.rate(Number(button.dataset.rate));
      else actions[button.dataset.replay as 'play' | 'camera' | 'photo' | 'exit']();
    });
  }

  show({ share, seconds, total, playing, rate, camera }: {
    share: number;
    seconds: number;
    total: number;
    playing: boolean;
    rate: number;
    camera: string;
  }): void {
    this.line.value = String(share);
    this.line.style.setProperty('--done', `${share * 100}%`);
    this.time.textContent = `${formatTimer(seconds)} / ${formatTimer(total)}`;
    this.playButton.classList.toggle('is-playing', playing);
    this.playButton.setAttribute('aria-label', playing ? 'Pause the replay' : 'Play the replay');
    this.camera.textContent = camera;
    this.element.querySelectorAll<HTMLButtonElement>('[data-rate]').forEach((button) => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.rate) === rate));
    });
  }
}
