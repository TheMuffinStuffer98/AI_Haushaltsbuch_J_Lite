import * as store from './store.js';
import { emptyState } from './core/model.js';
import { materialize } from './core/actions.js';
import { today } from './core/dates.js';
import { h, clear } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { app, persist } from './ui/ctx.js';
import { sheetOpen } from './ui/sheet.js';
import { overview } from './ui/overview.js';
import { bookings } from './ui/bookings.js';
import { plan } from './ui/plan.js';
import { more, PAGES } from './ui/more.js';
import { openEntry } from './ui/entry.js';
import { openSetup, showMigrationReport } from './ui/onboarding.js';
import { rescueView, keepRaw } from './ui/data.js';
import { scheduleOcr } from './ui/offline.js';

const view = document.getElementById('view');
const top = document.getElementById('top');
const tabbar = document.getElementById('tabbar');
const banners = document.getElementById('banners');

const TABS = [['uebersicht', 'Start', 'home', overview], ['buchungen', 'Buchungen', 'list', bookings], null,
  ['plan', 'Plan', 'plan', plan], ['mehr', 'Mehr', 'more', more]];
const lightScheme = window.matchMedia('(prefers-color-scheme: light)');

let route = '';
let waitingWorker = null;

function parseRoute() {
  const [tab, sub] = location.hash.replace(/^#\/?/, '').split('/');
  // Alte Adresse der Analyse: liegt jetzt unter Mehr.
  if (tab === 'analyse') return { tab: 'mehr', sub: 'analyse' };
  const known = TABS.some((t) => t && t[0] === tab);
  return { tab: known ? tab : 'uebersicht', sub };
}

function render() {
  if (!app.state) return;
  const { tab, sub } = parseRoute();
  const key = `${tab}/${sub || ''}`;
  const scroll = key === route ? window.scrollY : 0;
  const focusId = document.activeElement?.id;
  const [, label, , show] = TABS.find((t) => t && t[0] === tab);
  const title = tab === 'mehr' ? PAGES[sub]?.[0] || label : label;

  applySettings();
  drawTop(title, tab === 'mehr' && Boolean(PAGES[sub]));
  drawTabs(tab);
  drawBanners();

  let nodes;
  try {
    nodes = show(sub);
  } catch (err) {
    console.error(err);
    nodes = [h('section', { class: 'card' }, h('h2', { text: 'Diese Ansicht lässt sich nicht anzeigen' }),
      h('p', { text: err.message }), h('a', { class: 'btn', href: '#/mehr/daten' }, 'Daten sichern'))];
  }
  // Höhe kurz festhalten, damit die Seite beim Neuzeichnen nicht springt.
  view.style.setProperty('min-height', `${view.offsetHeight}px`);
  clear(view).append(...nodes.flat().filter(Boolean));
  if (!sheetOpen()) {
    window.scrollTo(0, scroll);
    if (focusId && key === route) document.getElementById(focusId)?.focus({ preventScroll: true });
  }
  view.style.removeProperty('min-height');
  if (key !== route && route && !sheetOpen()) view.focus({ preventScroll: true });
  route = key;
  document.title = 'Haushaltsbuch';
}

function applySettings() {
  const { theme } = app.state.settings;
  const root = document.documentElement;
  root.dataset.theme = theme;
  const light = theme === 'light' || (theme === 'auto' && lightScheme.matches);
  document.querySelector('meta[name="theme-color"]').content = light ? '#F4F5F9' : '#0D1016';
}

function drawTop(title, back) {
  const hidden = app.state.settings.hideAmounts;
  clear(top).append(
    back ? h('a', { class: 'iconbtn', href: '#/mehr', 'aria-label': 'Zurück' }, icon('back')) : '',
    h('h1', { text: title }),
    h('button', {
      type: 'button', id: 'eye', class: 'iconbtn', 'aria-label': hidden ? 'Beträge zeigen' : 'Beträge verbergen',
      onClick: () => { app.state.settings.hideAmounts = !hidden; persist(); render(); }
    }, icon(hidden ? 'eyeOff' : 'eye')));
}

function drawTabs(current) {
  tabbar.hidden = false;
  clear(tabbar).append(h('ul', null, TABS.map((tab) => h('li', null, tab
    ? h('a', { href: `#/${tab[0]}`, 'aria-current': tab[0] === current ? 'page' : null }, icon(tab[2]), h('span', { text: tab[1] }))
    : h('button', { type: 'button', class: 'add', 'aria-label': 'Buchung erfassen', onClick: () => openEntry() },
      h('span', { class: 'plus' }, icon('plus')))))));
}

function drawBanners() {
  clear(banners);
  if (app.saveError) {
    banners.append(h('div', { class: 'banner error', role: 'alert' },
      h('span', { text: `Nicht gespeichert! Deine letzte Änderung ist noch nicht sicher. ${app.saveError}` }),
      h('button', { type: 'button', class: 'btn primary', onClick: () => persist() }, 'Erneut versuchen'),
      h('a', { class: 'btn', href: '#/mehr/daten' }, 'Backup sichern')));
  }
  if (waitingWorker) {
    banners.append(h('div', { class: 'banner', role: 'status' },
      h('span', { text: 'Neue Version verfügbar' }),
      h('button', { type: 'button', class: 'btn', onClick: () => waitingWorker.postMessage({ type: 'SKIP_WAITING' }) }, 'Aktualisieren')));
  }
}

/** Fällige Termine buchen und speichern. true, wenn sich etwas geändert hat. */
function catchUp() {
  const before = JSON.stringify(app.state);
  try {
    materialize(app.state, app.today);
  } catch (err) {
    console.error(err);
    Object.assign(app.state, JSON.parse(before));
    return false;
  }
  persist();
  return JSON.stringify(app.state) !== before;
}

function start() {
  catchUp();
  window.addEventListener('hashchange', render);
  lightScheme.addEventListener('change', () => { if (app.state) applySettings(); });
  render();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !app.state) return;
    const now = today();
    const newDay = now !== app.today;
    app.today = now;
    if (catchUp() || newDay) render();
  });
  Promise.resolve(store.requestPersist()).catch(() => {});
  store.prunePhotos(app.state).catch((err) => console.warn('Aufräumen der Fotos:', err));
  scheduleOcr();
}

async function boot() {
  app.render = render;
  let result;
  try {
    result = await store.loadState();
  } catch (err) {
    result = { status: 'corrupt', error: err.message || String(err) };
  }
  if (result.status === 'corrupt') {
    keepRaw(result.raw ?? null);
    clear(top).append(h('h1', { text: 'Haushaltsbuch' }));
    clear(view).append(...rescueView(result.error?.message || result.error, (state) => {
      app.state = state;
      location.hash = '#/uebersicht';
      start();
    }).filter(Boolean));
    return;
  }
  app.state = result.state || emptyState(app.today);
  start();
  if (result.status === 'migrated') {
    persist();
    showMigrationReport(result.report);
  } else if (!app.state.settings.onboarded && !app.state.tx.length && !app.state.recurring.length) {
    persist();
    openSetup();
  }
}

function registerWorker() {
  if (!('serviceWorker' in navigator)) return;
  const wasControlled = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!wasControlled || reloaded) return;
    reloaded = true;
    location.reload();
  });
  const offer = (worker) => { waitingWorker = worker; if (app.state) drawBanners(); };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
  }).catch((err) => console.warn('Service Worker nicht registriert:', err));
}

boot().catch((err) => {
  console.error(err);
  clear(view).append(h('p', { text: `Die App konnte nicht starten: ${err.message}` }));
});
registerWorker();
