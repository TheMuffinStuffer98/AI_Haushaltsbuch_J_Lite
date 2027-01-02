// Bausteine, die mehrere Ansichten nutzen.
import { h } from './dom.js';
import { icon } from './icons.js';
import { app, money } from './ctx.js';
import { addDays, periodLabel, shiftPeriod } from '../core/dates.js';

const utc = (date) => new Date(`${date}T00:00:00Z`);
const format = (date, opts) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...opts }).format(utc(date));

export const shortDate = (date) => format(date, { day: 'numeric', month: 'short' });
export const longDate = (date) => format(date, { day: 'numeric', month: 'short', year: 'numeric' });
export function dayLabel(date) {
  if (date === app.today) return 'Heute';
  if (date === addDays(app.today, -1)) return 'Gestern';
  return format(date, { weekday: 'short', day: 'numeric', month: 'long', ...(date.slice(0, 4) !== app.today.slice(0, 4) && { year: 'numeric' }) });
}

export const byId = (list, id) => list.find((x) => x.id === id) || null;
export const category = (id) => byId(app.state.categories, id);
export const accountName = (id) => byId(app.state.accounts, id)?.name || 'Unbekanntes Konto';
export const personName = (id) => (id === 'me' ? 'Ich' : byId(app.state.people, id)?.name || 'Unbekannt');

export const activePeople = () => app.state.people.filter((p) => !p.archived);
export const activeAccounts = (keep) => app.state.accounts.filter((a) => !a.archived || a.id === keep);
export const accountOptions = (keep) => activeAccounts(keep).map((a) => [a.id, a.name]);
/** Zum Bezahlen und Empfangen: ohne Depot, außer es ist schon gewählt. */
export const payOptions = (keep) => activeAccounts(keep).filter((a) => a.type !== 'depot' || a.id === keep).map((a) => [a.id, a.name]);
export const firstSaving = (type, not) => activeAccounts().find((a) => a.type === type && a.id !== not) || null;
export const accountIcon = (type) => ({ bar: '💶', spar: '🐖', depot: '📈', kredit: '💳' }[type] || '🏦');
export const categoryOptions = (kind, keep) => app.state.categories
  .filter((c) => c.kind === kind && (!c.archived || c.id === keep))
  .map((c) => [c.id, `${c.icon} ${c.name}`]);

export function fundOptions(keep) {
  return [
    ['month', 'Monatsbudget'],
    ['reserve', 'Aus Rücklagen'],
    ...app.state.goals.filter((g) => !g.done || `goal:${g.id}` === keep).map((g) => [`goal:${g.id}`, `Aus Ziel: ${g.name}`])
  ];
}

export function card(title, ...kids) {
  const head = typeof title === 'string' ? h('h2', { text: title }) : title;
  return h('section', { class: 'card' }, head, ...kids);
}

export const cardHead = (title, label, onClick) => h('div', { class: 'card-head' },
  h('h2', { text: title }),
  label ? h('button', { type: 'button', class: 'btn link', onClick }, label) : null);

export const button = (label, onClick, kind = '') =>
  h('button', { type: 'button', class: `btn ${kind}`.trim(), onClick }, label);

/** Listenzeile; mit onClick oder href antippbar. */
export function row({ lead, title, sub, end, endSub, endClass, onClick, href }) {
  const tag = onClick ? 'button' : href ? 'a' : 'div';
  return h('li', null, h(tag, { class: 'row', type: onClick ? 'button' : null, href, onClick },
    lead ? h('span', { class: 'row-icon', 'aria-hidden': 'true' }, lead) : null,
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, title),
      sub ? h('span', { class: 'row-sub' }, sub) : null),
    end || endSub ? h('span', { class: `row-end ${endClass || ''}` },
      end ? h('span', null, end) : null,
      endSub ? h('span', { class: 'row-sub' }, endSub) : null) : null));
}

export const rows = (items) => h('ul', { class: 'rows' }, items);

export function empty(title, text, label, onClick) {
  return h('section', { class: 'card empty' },
    h('h2', { text: title }),
    h('p', { text }),
    label ? button(label, onClick, 'primary') : null);
}

export function meter(ratio, label, { neutral = false } = {}) {
  const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
  const level = neutral ? '' : ratio > 1 ? 'bad' : ratio >= 0.8 ? 'warn' : '';
  return h('div', { class: `meter ${level}`, role: 'img', 'aria-label': label || `${Math.round((ratio || 0) * 100)} %` },
    h('i', { vars: { '--w': `${pct}%` } }));
}

export const stat = (label, value, cls) => h('div', { class: 'stat' }, h('span', { text: label }), h('strong', { class: cls, text: value }));

export const amountClass = (cents) => (cents < 0 ? 'neg' : '');
export const signed = (cents) => money(cents, { sign: true });
export const percent = (ratio) => (ratio === null || ratio === undefined ? 'offen' : `${Math.round(ratio * 100)} %`);

export function monthStepper(key, onChange) {
  return h('div', { class: 'stepper' },
    h('button', { type: 'button', class: 'iconbtn boxed', 'aria-label': 'Vorheriger Monat', onClick: () => onChange(shiftPeriod(key, -1)) }, icon('left')),
    h('strong', { text: periodLabel(key) }),
    h('button', { type: 'button', class: 'iconbtn boxed', 'aria-label': 'Nächster Monat', onClick: () => onChange(shiftPeriod(key, 1)) }, icon('right')));
}

export const intervalLabel = (n) => ({ 1: 'monatlich', 2: 'alle 2 Monate', 3: 'vierteljährlich', 6: 'halbjährlich', 12: 'jährlich' }[n] || `alle ${n} Monate`);
