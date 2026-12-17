/** The card a finished run gets, and the list of best times in the pause menu. */

import { difficultyStyle } from '../hill/format';
import type { RunInfo } from '../hill/types';
import type { Gear } from './rider';
import { escapeHtml, formatGap, formatTimer } from './rideText';
import type { RunFinish, TimeStore } from './runTimes';

const SHOWN_MS = 12_000;

export class FinishCard {
  readonly element = document.createElement('div');
  private timer = 0;

  constructor(actions: { again: (runId: string) => void; replay: () => void }) {
    this.element.className = 'ride-finish';
    this.element.hidden = true;
    this.element.setAttribute('role', 'status');
    this.element.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if (!button) return;
      event.stopPropagation();
      this.hide();
      if (button.dataset.finish === 'again') actions.again(this.element.dataset.run ?? '');
      else if (button.dataset.finish === 'replay') actions.replay();
    });
  }

  show({ run, seconds, splits, before, best, topKmh, averageKmh }: RunFinish): void {
    const gap = before ? seconds - before.seconds : null;
    const verdict = best
      ? before
        ? `New best${Math.abs(gap!) < 0.05 ? '' : `, ${formatGap(gap!)} s`}`
        : 'First time on this run'
      : gap !== null
        ? Math.abs(gap) < 0.05
          ? 'Level with your best'
          : `${formatGap(gap)} s to your best, ${formatTimer(before!.seconds)}`
        : 'Not kept: the tuner is changed';
    const splitGap = (s: number, i: number) => {
      if (!before) return '';
      const text = formatGap(s - before.marks[(i + 1) * 5]);
      return `<em class="${text.startsWith('+') ? 'is-behind' : text.startsWith('±') ? '' : 'is-ahead'}">${text}</em>`;
    };
    this.element.dataset.run = run.id;
    this.element.innerHTML = `
      <button type="button" class="finish-close" data-finish="close" aria-label="Close">✕</button>
      <span class="finish-run">${escapeHtml(run.name)}</span>
      <strong class="finish-time">${formatTimer(seconds)}</strong>
      <span class="finish-verdict${best ? ' is-best' : ''}">${verdict}</span>
      <span class="finish-splits">${splits
        .map((s, i) => `<span><i>${['¼', '½', '¾'][i]}</i>${formatTimer(s)}${splitGap(s, i)}</span>`)
        .join('')}</span>
      <span class="finish-speeds">Top ${Math.round(topKmh)} km/h · average ${Math.round(averageKmh)} km/h</span>
      <span class="finish-actions"><button type="button" data-finish="again">Again from the top</button><button type="button" data-finish="replay">Replay</button></span>`;
    this.element.hidden = false;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), SHOWN_MS);
  }

  hide(): void {
    window.clearTimeout(this.timer);
    this.element.hidden = true;
  }
}

/** The runs to list: those with a time first, then the longest of each name. */
export function timesRows(runs: readonly RunInfo[], store: TimeStore): Array<{ run: RunInfo; board: number | null; skis: number | null }> {
  const seen = new Set<string>();
  return [...runs]
    .map((run) => ({ run, board: store.get(run.id, 'board')?.seconds ?? null, skis: store.get(run.id, 'skis')?.seconds ?? null }))
    .sort((a, b) => Number(b.board !== null || b.skis !== null) - Number(a.board !== null || a.skis !== null) || b.run.lengthM - a.run.lengthM)
    .filter(({ run, board, skis }) => {
      if (board === null && skis === null && (!run.name || run.lengthM < 80 || seen.has(run.displayName))) return false;
      seen.add(run.displayName);
      return true;
    });
}

/** Writes the list into `list`; `data-top` on a button is the run to ride from its top. */
export function writeTimes(list: HTMLElement, runs: readonly RunInfo[], store: TimeStore, gear: Gear): void {
  const time = (seconds: number | null, own: boolean) =>
    `<span class="times-time${own ? ' is-own' : ''}">${seconds === null ? '–' : formatTimer(seconds)}</span>`;
  list.innerHTML = `
    <div class="times-row times-head"><span>Run</span><span>Board</span><span>Skis</span><span></span></div>
    ${timesRows(runs, store)
      .map(({ run, board, skis }) => `<div class="times-row">
        <span class="times-run"><i style="background:${difficultyStyle(run.difficulty).color}"></i>${escapeHtml(run.displayName)}</span>
        ${time(board, gear === 'board')}${time(skis, gear === 'skis')}
        <button type="button" data-top="${escapeHtml(run.id)}" aria-label="Ride ${escapeHtml(run.displayName)} from the top">Ride</button></div>`)
      .join('')}`;
}
