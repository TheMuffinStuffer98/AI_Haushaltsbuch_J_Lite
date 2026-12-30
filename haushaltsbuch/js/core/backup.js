// Backup-Datei erzeugen und lesen, optional verschlüsselt; CSV-Export.
import { today as localToday } from './dates.js';
import { validateState } from './model.js';
import { PHOTO_PATTERN, isV1, migrateV1 } from './migrate.js';

const ITERATIONS = 600000;

export function exportBackup(state, photos = {}) {
  return JSON.stringify({ app: 'haushaltsbuch', schema: 2, exportedAt: new Date().toISOString(), state, photos });
}

function toBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function passwordError(message) {
  return Object.assign(new Error(message), { code: 'PASSWORD' });
}

/** Klartext -> Inhalt der verschlüsselten Backup-Datei. */
export async function encrypt(text, password) {
  if (!password) throw passwordError('Bitte gib ein Passwort ein.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITERATIONS);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return JSON.stringify({
    app: 'haushaltsbuch',
    encrypted: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: toBase64(salt) },
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(data)),
  });
}

/** Inhalt einer verschlüsselten Datei (Text oder Objekt) -> Klartext. */
export async function decrypt(content, password) {
  const file = typeof content === 'string' ? JSON.parse(content) : content;
  if (!password) throw passwordError('Dieses Backup ist verschlüsselt. Bitte gib das Passwort ein.');
  const iterations = file?.kdf?.iterations;
  let salt;
  let iv;
  let data;
  try {
    salt = fromBase64(file.kdf.salt);
    iv = fromBase64(file.iv);
    data = fromBase64(file.data);
  } catch {
    throw new Error('Die Backup-Datei ist beschädigt.');
  }
  // Obergrenze, damit eine manipulierte Datei die App nicht lahmlegt
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 5_000_000) throw new Error('Die Backup-Datei ist beschädigt.');
  const key = await deriveKey(password, salt, iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(plain);
  } catch {
    throw passwordError('Falsches Passwort oder beschädigte Datei.');
  }
}

function parseJson(text) {
  try {
    return JSON.parse(String(text).replace(/^\uFEFF/, '').trim());
  } catch {
    throw new Error('Das ist keine gültige Backup-Datei.');
  }
}

/** -> { state, photos, report? } */
export async function importBackup(text, password, today = localToday()) {
  let file = parseJson(text);
  if (file?.app === 'haushaltsbuch' && file.encrypted) file = parseJson(await decrypt(file, password));
  if (isV1(file)) return migrateV1(file, today);
  if (file?.app !== 'haushaltsbuch' || !file.state) throw new Error('Das ist keine gültige Backup-Datei.');
  if (file.schema > 2) throw new Error('Das Backup stammt aus einer neueren App-Version. Bitte aktualisiere die App zuerst.');

  const state = validateState(file.state);
  const photos = {};
  let rejected = 0;
  for (const [id, url] of Object.entries(file.photos ?? {})) {
    if (/^[A-Za-z0-9_-]+$/.test(id) && id !== '__proto__' && typeof url === 'string' && PHOTO_PATTERN.test(url)) photos[id] = url;
    else rejected++;
  }
  return rejected ? { state, photos, report: { rejectedPhotos: rejected } } : { state, photos };
}

/* ---------- CSV ---------- */

const TYPE_LABELS = { expense: 'Ausgabe', income: 'Einnahme', transfer: 'Umbuchung', settlement: 'Ausgleich' };

/** Nutzertext: Formeln entschärfen und bei Bedarf quoten. */
function textCell(value) {
  let s = String(value ?? '');
  if (/^\s*[=+\-@]|^[\t\r]/.test(s)) s = `'${s}`;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const amountCell = (cents) => (cents / 100).toFixed(2).replace('.', ',');

export function toCSV(state) {
  const nameOf = (items) => new Map(items.map((x) => [x.id, x.name]));
  const accounts = nameOf(state.accounts);
  const categories = nameOf(state.categories);
  const projects = nameOf(state.projects);
  const goals = nameOf(state.goals);
  const people = nameOf(state.people);
  const fundLabel = (fund) => (fund === 'reserve' ? 'Rücklagen' : fund === 'month' ? 'Monat' : `Ziel: ${goals.get(fund.slice(5)) ?? 'gelöscht'}`);

  const header = ['Datum', 'Art', 'Betrag', 'Mein Anteil', 'Konto', 'Zielkonto', 'Kategorie', 'Empfänger', 'Notiz', 'Topf', 'Projekt', 'Person'];
  const rows = [...state.tx]
    .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created)
    .map((t) => {
      const sign = t.type === 'expense' || (t.type === 'settlement' && t.direction === 'out') ? -1 : 1;
      const share = t.type === 'expense' ? (t.split ? t.split.shares.me : t.amount) : null;
      return [
        t.date,
        TYPE_LABELS[t.type],
        amountCell(sign * t.amount),
        share === null ? '' : amountCell(-share),
        textCell(accounts.get(t.accountId)),
        textCell(accounts.get(t.toAccountId)),
        textCell(categories.get(t.categoryId)),
        textCell(t.payee),
        textCell(t.note),
        textCell(t.type === 'expense' ? fundLabel(t.fund) : ''),
        textCell(projects.get(t.projectId)),
        textCell(people.get(t.type === 'settlement' ? t.personId : t.split?.paidBy)),
      ].join(';');
    });
  return `\uFEFF${[header.join(';'), ...rows].join('\r\n')}\r\n`;
}
