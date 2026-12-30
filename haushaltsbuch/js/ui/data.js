// Daten & Backup, Wiederherstellen, Schnappschüsse und Rettungsansicht.
import * as store from '../store.js';
import { h, clear, nextId } from './dom.js';
import { app, run } from './ctx.js';
import { openSheet, confirmDialog, toast } from './sheet.js';
import { wrapField, formSheet, FieldError } from './form.js';
import { card, row, rows, button, longDate } from './common.js';
import { materialize } from '../core/actions.js';
import { exportBackup, importBackup, encrypt, toCSV } from '../core/backup.js';

const OLD_KEY = 'assistent.v1';

function hasOldData() {
  try {
    return localStorage.getItem(OLD_KEY) !== null;
  } catch {
    return false;
  }
}

function oldDataCard() {
  if (!hasOldData()) return null;
  return card('Daten der alten App',
    h('p', { class: 'muted', text: 'Die alte App hat ihre Daten noch auf diesem Gerät liegen. Wenn alles richtig übernommen ist, kannst du sie entfernen.' }),
    button('Daten der alten App löschen', async () => {
      const ok = await confirmDialog({
        title: 'Alte Daten löschen?', ok: 'Löschen', danger: true,
        text: 'Auch Notizen, Termine und Kontakte aus der alten App sind dann endgültig weg. Deine Buchungen hier bleiben.'
      });
      if (!ok) return;
      localStorage.removeItem(OLD_KEY);
      toast('Alte Daten gelöscht.', { ms: 3000 });
      app.render();
    }, 'danger'));
}

function download(file) {
  const url = URL.createObjectURL(file);
  const link = h('a', { href: url, download: file.name, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Muss direkt im Klick aufgerufen werden, sonst lehnt Safari das Teilen ab. */
async function handOver(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
    }
  }
  download(file);
  return true;
}

export function dataView() {
  const last = app.state.settings.lastBackup;
  const snapshots = h('div', null, h('p', { class: 'muted', text: 'Lädt …' }));
  fillSnapshots(snapshots);
  return [
    card('Sichern',
      h('p', { class: 'muted', text: last ? `Letztes Backup: ${longDate(last.slice(0, 10))}.` : 'Du hast noch kein Backup. Löschst du die App vom Home-Bildschirm oder die Safari-Daten, ist sonst alles weg.' }),
      h('div', { class: 'btnrow' },
        button('Backup erstellen', openBackup, 'primary'),
        button('Als CSV exportieren', exportCsv)),
      h('p', { class: 'hint', text: 'Leg die Datei in „Dateien“ oder iCloud Drive ab, nie in einen öffentlichen Ordner.' })),
    card('Wiederherstellen',
      h('p', { class: 'muted', text: 'Ersetzt alle Daten durch den Inhalt einer Backup-Datei. Vorher siehst du, was drin ist.' }),
      restoreButton()),
    card('Schnappschüsse', h('p', { class: 'hint', text: 'Automatische Zwischenstände auf diesem Gerät. Sie ersetzen kein Backup.' }), snapshots),
    oldDataCard(),
    card('Alles löschen',
      h('p', { class: 'muted', text: 'Entfernt alle Buchungen, Fotos und Einstellungen von diesem Gerät.' }),
      button('Alles löschen', openWipe, 'danger'))
  ];
}

/** Nur Fotos, die noch zu einer Buchung gehören. */
async function usedPhotos() {
  const used = new Set(app.state.tx.map((t) => t.photoId));
  return Object.fromEntries(Object.entries(await store.allPhotos()).filter(([id]) => used.has(id)));
}

function openBackup() {
  formSheet({
    title: 'Backup erstellen',
    intro: 'Mit Passwort wird die Datei verschlüsselt. Ohne das Passwort kommt niemand mehr an die Daten, auch du nicht.',
    fields: [
      { key: 'password', label: 'Passwort (optional)', type: 'password' },
      { key: 'repeat', label: 'Passwort wiederholen', type: 'password' }
    ],
    saveLabel: 'Datei erstellen',
    submit: async (v) => {
      if (v.password !== v.repeat) throw new FieldError('repeat', 'Die Passwörter stimmen nicht überein.');
      let text = exportBackup(app.state, await usedPhotos());
      if (v.password) text = await encrypt(text, v.password);
      offerFile(new File([text], `haushaltsbuch-${app.today}.json`, { type: 'application/json' }), true);
    }
  });
}

function offerFile(file, isBackup) {
  openSheet({
    title: 'Datei ist fertig',
    content: h('p', { text: `${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB)` }),
    buttons: [{
      label: 'Datei sichern', kind: 'primary', onClick: async (sheet) => {
        if (!await handOver(file)) return;
        sheet.close();
        if (isBackup) run((s) => { s.settings.lastBackup = app.today; });
      }
    }]
  });
}

function exportCsv() {
  offerFile(new File([toCSV(app.state)], `haushaltsbuch-${app.today}.csv`, { type: 'text/csv' }), false);
}

/* Wiederherstellen */
export function restoreButton(afterRestore) {
  const input = h('input', { type: 'file', accept: '.json,application/json,.txt', class: 'sr', tabindex: '-1', 'aria-hidden': 'true' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      openRestore(await file.text(), afterRestore);
    } catch (err) {
      toast(`Die Datei ließ sich nicht lesen. ${err.message}`);
    }
  });
  return h('div', { class: 'btnrow' },
    button('Backup-Datei wählen', () => input.click()),
    button('Text einfügen', () => openPaste(afterRestore)), input);
}

/** Die alte App gibt ihr Backup als Text aus, nicht als Datei. */
export function openPaste(afterRestore) {
  formSheet({
    title: 'Backup-Text einfügen',
    intro: 'In der alten App auf „Backup kopieren / teilen“ tippen, „Kopieren“ wählen und den Text hier einfügen.',
    fields: [{ key: 'text', label: 'Backup-Text', type: 'textarea', required: true }],
    saveLabel: 'Prüfen',
    submit: async ({ text }) => {
      try {
        previewRestore(await importBackup(text.trim()), afterRestore);
      } catch (err) {
        if (err.code !== 'PASSWORD') throw err;
        openRestore(text.trim(), afterRestore);
      }
    }
  });
}

async function openRestore(text, afterRestore, password) {
  let result;
  try {
    result = await importBackup(text, password);
  } catch (err) {
    if (password === undefined && err.code === 'PASSWORD') {
      formSheet({
        title: 'Passwort eingeben',
        intro: 'Diese Datei ist verschlüsselt.',
        fields: [{ key: 'password', label: 'Passwort', type: 'password', required: true }],
        saveLabel: 'Öffnen',
        submit: async (v) => {
          const opened = await importBackup(text, v.password);
          previewRestore(opened, afterRestore);
        }
      });
      return;
    }
    openSheet({
      title: 'Das hat nicht geklappt',
      content: h('p', { text: err.message || 'Die Datei ist kein gültiges Backup.' }),
      buttons: [{ label: 'OK', kind: 'primary', onClick: (s) => s.close() }]
    });
    return;
  }
  previewRestore(result, afterRestore);
}

function previewRestore(result, afterRestore) {
  const state = result.state;
  const photos = result.photos || {};
  const dates = state.tx.map((t) => t.date).sort();
  openSheet({
    title: 'Backup gefunden',
    content: h('div', null,
      h('p', { class: 'mid', text: `${state.tx.length} Buchungen` }),
      h('p', { text: dates.length ? `Vom ${longDate(dates[0])} bis ${longDate(dates.at(-1))}.` : 'Noch ohne Buchungen.' }),
      h('p', { text: `${state.recurring.length} regelmäßige Einträge, ${state.accounts.length} Konten, ${Object.keys(photos).length} Fotos.` }),
      h('p', { class: 'warn-text', text: 'Beim Wiederherstellen werden die Daten auf diesem Gerät ersetzt.' })),
    buttons: [
      { label: 'Abbrechen', onClick: (s) => s.close() },
      {
        label: 'Wiederherstellen', kind: 'primary', onClick: async (sheet) => {
          try {
            await store.replaceAll(state, photos);
            sheet.close();
            if (afterRestore) afterRestore(state);
            else adopt(state);
          } catch (err) {
            sheet.setError(err.message || 'Speichern hat nicht geklappt.');
          }
        }
      }
    ]
  });
}

/** Neuen Stand übernehmen (nach Wiederherstellen). */
export function adopt(state) {
  app.state = state;
  run((s) => materialize(s, app.today)); // ältere Stände holen fällige Termine nach
  toast('Wiederhergestellt.', { ms: 3000 });
  location.hash = '#/uebersicht';
  app.render();
}

/* Schnappschüsse */
export async function fillSnapshots(host, afterRestore) {
  let list = [];
  try {
    list = await store.listSnapshots();
  } catch (err) {
    clear(host).append(h('p', { class: 'field-error', text: `Schnappschüsse nicht lesbar: ${err.message}` }));
    return;
  }
  clear(host);
  if (!list.length) { host.append(h('p', { class: 'muted', text: 'Noch keine vorhanden.' })); return; }
  host.append(rows(list.map((snap) => {
    const label = new Date(snap.createdAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    const what = snap.kind === 'daily' ? 'vor den Änderungen des Tages' : 'vor einer Wiederherstellung';
    return row({ lead: '🕘', title: label, sub: `${snap.count} Buchungen, ${what}`, onClick: () => restoreSnapshot(snap.id, label, afterRestore) });
  })));
}

async function restoreSnapshot(id, label, afterRestore) {
  try {
    const state = await store.loadSnapshot(id);
    const ok = await confirmDialog({
      title: 'Zu diesem Stand zurück?', ok: 'Zurücksetzen', danger: true,
      text: `${label}: ${state.tx.length} Buchungen. Alles, was danach kam, geht verloren.`
    });
    if (!ok) return;
    // replaceAll hebt auch die Schreibsperre der Rettungsansicht auf; die Fotos bleiben erhalten.
    await store.replaceAll(state, await store.allPhotos());
    if (afterRestore) afterRestore(state);
    else adopt(state);
  } catch (err) {
    toast(`Der Schnappschuss ließ sich nicht laden. ${err.message}`);
  }
}

function openWipe() {
  const id = nextId();
  const input = h('input', { id, type: 'text', autocomplete: 'off', autocapitalize: 'characters' });
  const field = wrapField('Tippe LÖSCHEN zur Bestätigung', input, { id });
  openSheet({
    title: 'Wirklich alles löschen?',
    content: h('div', null,
      h('p', { text: 'Das lässt sich nicht rückgängig machen. Ohne Backup-Datei sind die Daten weg, auch die der alten App.' }),
      field.el),
    buttons: [
      { label: 'Abbrechen', onClick: (s) => s.close() },
      {
        label: 'Alles löschen', kind: 'danger', onClick: async (sheet) => {
          if (input.value.trim().toLocaleUpperCase('de') !== 'LÖSCHEN') { field.setError('Bitte genau LÖSCHEN eintippen.'); return; }
          try {
            await store.wipe();
            localStorage.removeItem(OLD_KEY);
            location.hash = '';
            location.reload();
          } catch (err) {
            sheet.setError(err.message || 'Löschen hat nicht geklappt.');
          }
        }
      }
    ]
  });
}

/** Ansicht bei beschädigten Daten: retten, nie leer weiterlaufen. */
export function rescueView(error, done) {
  const snapshots = h('div', null, h('p', { class: 'muted', text: 'Lädt …' }));
  fillSnapshots(snapshots, done);
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  return [
    card('Deine Daten sind beschädigt',
      h('p', { text: 'Ich ändere nichts, bis du einen Stand wiederhergestellt hast.' }),
      error ? h('p', { class: 'small muted', text: String(error) }) : null),
    card('Schnappschuss laden', snapshots),
    card('Backup-Datei laden', restoreButton(done)),
    card('Rohdaten sichern',
      h('p', { class: 'muted', text: 'Kopiert alles, was noch da ist. So lässt es sich später reparieren.' }),
      button('Rohdaten kopieren', async () => {
        try {
          const raw = await rawData();
          try {
            await navigator.clipboard.writeText(raw);
            status.textContent = 'Kopiert.';
          } catch {
            download(new File([raw], 'haushaltsbuch-rohdaten.txt', { type: 'text/plain' }));
            status.textContent = 'Als Datei gespeichert.';
          }
        } catch (err) {
          status.textContent = `Das ging nicht: ${err.message}`;
        }
      }),
      status)
  ];
}

let corruptRaw = null;
export function keepRaw(value) { corruptRaw = value; }
async function rawData() {
  const value = corruptRaw ?? localStorage.getItem(OLD_KEY);
  if (value === null || value === undefined) throw new Error('Keine Rohdaten gefunden.');
  return typeof value === 'string' ? value : JSON.stringify(value);
}
