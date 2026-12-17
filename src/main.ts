import './styles.css';
import { loadHill } from './hill/loadHill';
import { openAtOf } from './openAt';
import { SkiHillApp } from './ui/app';

const fileUrl = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, document.baseURI).href;
/** Which package under public/hills: `?hill=<id>`, or the first hill this app was made for. */
const HILL = /^[a-z0-9-]+$/.test(new URLSearchParams(location.search).get('hill') ?? '')
  ? new URLSearchParams(location.search).get('hill')!
  : 'hart-highlands';

const rootEl = (() => {
  const el = document.getElementById('app');
  if (!el) throw new Error('Missing #app element');
  return el;
})();

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function showLoading(): void {
  rootEl.innerHTML = `
    <div class="boot">
      <div class="boot-card">
        <span class="boot-spinner" aria-hidden="true"></span>
        <h1>${HILL === 'hart-highlands' ? 'Hart Highlands Ski Hill' : escapeHtml(HILL)}</h1>
        <p>Loading terrain, trails and lifts…</p>
      </div>
    </div>`;
}

async function start(): Promise<void> {
  showLoading();
  try {
    const hill = await loadHill((file) => fileUrl(`hills/${HILL}/${file}`));
    rootEl.innerHTML = '';
    new SkiHillApp(rootEl, hill, openAtOf(location.search), MUSIC_FILES.map((name) => fileUrl(`music/${encodeURIComponent(name)}`)));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    rootEl.innerHTML = `
      <div class="boot">
        <div class="boot-card boot-error">
          <h1>Could not load the hill</h1>
          <p>${escapeHtml(message)}</p>
          <button type="button" class="btn btn-primary" id="retry-boot">Try again</button>
        </div>
      </div>`;
    document.getElementById('retry-boot')?.addEventListener('click', () => {
      void start();
    });
  }
}

void start();
