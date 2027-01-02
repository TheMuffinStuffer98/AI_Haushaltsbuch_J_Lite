import { h, clear } from './dom.js';
import { app, money, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { fmt } from '../core/money.js';
import {
  row, rows, empty, monthStepper, dayLabel, category, accountName, personName, byId, signed
} from './common.js';
import { openEntry } from './entry.js';

const PAGE = 150;

export function bookings() {
  const { state, view } = app;
  const key = view.bookingsMonth || currentPeriod();
  const list = h('div', { class: 'stack', 'aria-live': 'polite' });
  let limit = PAGE;

  const search = h('input', {
    id: 'search', type: 'search', placeholder: 'Suchen in allen Monaten', 'aria-label': 'Buchungen durchsuchen',
    autocomplete: 'off', value: view.query,
    onInput: () => { view.query = search.value; limit = PAGE; draw(); }
  });
  const filter = h('select', { 'aria-label': 'Filter', onChange: () => { view.filter = filter.value; draw(); } }, filterOptions());
  filter.value = view.filter;
  if (filter.selectedIndex < 0) { view.filter = 'all'; filter.value = 'all'; }

  function draw() {
    clear(list);
    const q = view.query.trim().toLocaleLowerCase('de');
    const base = q ? state.tx : calc.txOfPeriod(state, key);
    const hits = base.filter((t) => matches(t, view.filter) && (!q || haystack(t).includes(q)))
      .sort((a, b) => b.date.localeCompare(a.date) || String(b.created || '').localeCompare(String(a.created || '')));

    if (!hits.length) {
      list.append(q || view.filter !== 'all'
        ? empty('Nichts gefunden', 'Ändere die Suche oder setz den Filter zurück.', 'Zurücksetzen', () => { view.query = ''; view.filter = 'all'; app.render(); })
        : empty('Noch keine Buchungen', 'In diesem Monat ist noch nichts erfasst.', 'Buchung erfassen', () => openEntry()));
      return;
    }
    const days = new Map();
    for (const t of hits.slice(0, limit)) {
      if (!days.has(t.date)) days.set(t.date, []);
      days.get(t.date).push(t);
    }
    for (const [date, items] of days) {
      const total = hits.filter((t) => t.date === date).reduce((s, t) => s + daySign(t), 0);
      list.append(h('section', { class: 'card' },
        h('div', { class: 'pair' }, h('h3', { text: dayLabel(date) }), total ? h('h3', { text: signed(total) }) : null),
        rows(items.map((t) => txRow(t)))));
    }
    if (hits.length > limit) {
      list.append(h('button', { type: 'button', class: 'btn block', onClick: () => { limit += PAGE; draw(); } }, `Weitere anzeigen (${hits.length - limit})`));
    }
  }
  draw();

  return [
    monthStepper(key, (next) => { view.bookingsMonth = next; view.query = ''; app.render(); }),
    search,
    filter,
    list
  ];
}

const daySign = (t) => (t.type === 'income' ? t.amount : t.type === 'expense' ? -(t.split ? t.split.shares.me || 0 : t.amount) : 0);

function filterOptions() {
  const { state } = app;
  const opt = (value, text) => h('option', { value }, text);
  const group = (label, items) => (items.length ? h('optgroup', { label }, items) : null);
  return [
    opt('all', 'Alle Buchungen'), opt('type:expense', 'Nur Ausgaben'), opt('type:income', 'Nur Einnahmen'),
    opt('type:transfer', 'Nur Umbuchungen'), opt('shared', 'Gemeinsame'), opt('pot', 'Aus Rücklagen oder Zielen'),
    group('Kategorie', state.categories.map((c) => opt(`cat:${c.id}`, `${c.icon} ${c.name}`))),
    group('Konto', state.accounts.map((a) => opt(`acc:${a.id}`, a.name))),
    group('Projekt', state.projects.map((p) => opt(`pro:${p.id}`, p.name)))
  ].filter(Boolean);
}

function matches(t, filter) {
  if (filter === 'all') return true;
  if (filter === 'shared') return Boolean(t.split) || t.type === 'settlement';
  if (filter === 'pot') return Boolean(t.fund) && t.fund !== 'month';
  const [kind, id] = [filter.slice(0, filter.indexOf(':')), filter.slice(filter.indexOf(':') + 1)];
  if (kind === 'type') return t.type === id;
  if (kind === 'cat') return t.categoryId === id;
  if (kind === 'acc') return t.accountId === id || t.toAccountId === id;
  return t.projectId === id;
}

function haystack(t) {
  return [t.payee, t.note, category(t.categoryId)?.name, fmt(t.amount), t.type === 'settlement' ? personName(t.personId) : '']
    .join(' ').toLocaleLowerCase('de');
}

export function txRow(t, before = null) {
  const onClick = () => { before?.(); openEntry(t); };
  if (t.type === 'transfer') {
    return row({ lead: '↔️', title: `${accountName(t.accountId)} → ${accountName(t.toAccountId)}`, sub: ['Umbuchung', t.note].filter(Boolean).join(' · '), end: money(t.amount), onClick });
  }
  if (t.type === 'settlement') {
    return row({ lead: '🤝', title: `Ausgleich mit ${personName(t.personId)}`, sub: t.direction === 'in' ? 'erhalten' : 'bezahlt', end: money(t.amount), onClick });
  }
  const c = category(t.categoryId);
  const tags = [
    t.payee ? c?.name : null,
    t.fund === 'reserve' ? 'aus Rücklagen' : t.fund?.startsWith('goal:') ? `aus Ziel ${byId(app.state.goals, t.fund.slice(5))?.name || ''}` : null,
    t.split ? (t.split.paidBy === 'me' ? 'geteilt' : `${personName(t.split.paidBy)} hat bezahlt`) : null,
    t.recurringId ? 'automatisch' : null,
    t.photoId ? 'mit Bon' : null,
    t.date > app.today ? 'geplant' : null,
    t.note || null
  ].filter(Boolean);
  const mine = t.split ? t.split.shares.me || 0 : null;
  return row({
    lead: c?.icon || '•',
    title: t.payee || c?.name || 'Buchung',
    sub: tags.join(' · '),
    end: t.type === 'income' ? signed(t.amount) : money(t.amount),
    endSub: mine !== null ? `mein Anteil ${money(mine)}` : null,
    endClass: t.type === 'income' ? 'pos' : '',
    onClick
  });
}
