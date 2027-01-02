// Gemeinsamer Zustand der Oberfläche: state, Ändern + Speichern, Geldanzeige.
import * as store from '../store.js';
import { fmt } from '../core/money.js';
import { today, periodOf } from '../core/dates.js';

export const app = {
  state: null,
  today: today(),
  saveError: null,
  render: () => {},
  // Merker der Ansichten (bleiben beim Neuzeichnen erhalten)
  view: { bookingsMonth: null, planMonth: null, flowMonth: null, flowPick: null, close: null, query: '', filter: 'all', trendMonths: 6 }
};

export const currentPeriod = () => periodOf(app.today, app.state.settings.startDay);

export function money(cents, opts) {
  if (app.state?.settings.hideAmounts) return '••• €';
  return fmt(cents, opts);
}

/** Beträge in fertigen Texten aus dem Kern ausblenden. */
export function maskText(text) {
  if (!app.state?.settings.hideAmounts) return text;
  return String(text).replace(/[-−+]?\d[\d.]*(,\d+)?\s?€/g, '••• €');
}

export async function persist() {
  try {
    await store.save(app.state);
    if (app.saveError) {
      app.saveError = null;
      app.render();
    }
  } catch (err) {
    app.saveError = err?.message || 'Unbekannter Fehler';
    app.render();
  }
}

/** Aktion auf den Stand anwenden, speichern, neu zeichnen. Bei Fehler bleibt der Stand unverändert. */
export function run(action) {
  const backup = structuredClone(app.state);
  let result;
  try {
    result = action(app.state);
  } catch (err) {
    // An Ort und Stelle zurücksetzen, damit "Rückgängig" weiter auf denselben Stand zeigt.
    Object.assign(app.state, backup);
    throw err;
  }
  persist();
  app.render();
  return result;
}
