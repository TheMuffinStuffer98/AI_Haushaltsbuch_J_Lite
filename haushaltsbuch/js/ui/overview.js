// Start: eine Frage, was kann ich noch ausgeben? Höchstens vier Blöcke.
import { h } from './dom.js';
import { icon } from './icons.js';
import { app, money, maskText, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { insights } from '../core/insights.js';
import { addDays, diffDays } from '../core/dates.js';
import { card, cardHead, row, rows, meter, shortDate, category, button, byId, percent } from './common.js';
import { openEntry } from './entry.js';
import { openRecurring } from './recurring.js';
import { openSetup, openMove } from './onboarding.js';

const MAX_BUDGETS = 6;

export function overview() {
  const { state, today } = app;
  const env = calc.envelopes(state, currentPeriod(), today);
  const fresh = !state.tx.length && !state.recurring.length;
  return [
    fresh ? startCard() : null,
    heroCard(env),
    fresh && !env.rows.length ? null : budgetCard(env),
    dueCard(),
    insightCard()
  ];
}

function startCard() {
  return card('Leg los',
    h('p', { class: 'muted', text: 'Trag Gehalt und Fixkosten ein, dann siehst du hier, was du noch ausgeben kannst. Ausgaben erfasst du mit dem ＋ unten.' }),
    h('div', { class: 'btnrow' },
      button('Gehalt und Miete eintragen', openSetup, 'primary'),
      button('Backup übernehmen', openMove)));
}

function heroCard(env) {
  const { month, free, inBudgets, buffer } = env;
  const until = shortDate(month.to);
  return h('section', { class: 'card hero' },
    h('h2', { text: 'Noch zum Ausgeben' }),
    h('p', { class: `big ${free < 0 ? 'neg' : ''}`, text: money(free) }),
    h('p', { class: 'hero-sub', text: free < 0
      ? `Dir fehlen ${money(-free)} bis ${until}`
      : `${money(month.perDay)} pro Tag bis ${until}` }),
    usageBar(env),
    h('div', { class: 'split' },
      h('div', { class: 'stat' }, h('span', { text: 'In Budgets' }), h('strong', { text: money(inBudgets) })),
      h('div', { class: 'stat' }, h('span', { text: 'Nicht verplant' }), h('strong', { class: buffer < 0 ? 'neg' : null, text: money(buffer) }))),
    buffer < 0 && env.budgetTotal > 0
      ? h('p', { class: 'small neg' }, `Deine Budgets sind um ${money(-buffer)} zu hoch. `, h('a', { class: 'inline-link', href: '#/plan/budget' }, 'Zum Plan'))
      : null,
    month.income > 0 ? null : h('div', { class: 'stack' },
      h('p', { class: 'small', text: 'Ohne Einnahmen stimmt die Zahl noch nicht. Trag dein Gehalt ein.' }),
      app.state.tx.length || app.state.recurring.length ? button('Gehalt eintragen', openSetup) : null),
    breakdown(env));
}

function usageBar({ month, usedRatio }) {
  const days = diffDays(month.from, month.to) + 1;
  const pos = Math.max(0, Math.min(100, ((diffDays(month.from, app.today) + 0.5) / days) * 100));
  const used = percent(usedRatio);
  return h('div', null,
    h('div', { class: 'usage', role: 'img', 'aria-label': `${used} vom Geld für den Alltag ausgegeben, ${Math.round(pos)} % vom Monat sind vorbei` },
      h('div', { class: 'usage-track' }, h('i', { vars: { '--w': `${usedRatio * 100}%` } })),
      h('span', { class: 'usage-today', vars: { '--pos': `${pos}%` } })),
    h('p', { class: 'usage-key' }, h('span', { text: `${used} ausgegeben` }), h('span', { text: 'Strich: heute' })));
}

function breakdown({ month, free, fixed }) {
  const line = (label, cents, cls) => h('li', { class: cls }, h('span', null, label), h('b', { text: money(cents) }));
  const forecast = month.forecastFree;
  return h('details', { class: 'more' },
    h('summary', null, 'So setzt sich das zusammen'),
    h('ul', { class: 'calc' },
      line('Einnahmen', month.income),
      line('− Sparen und Rücklagen', month.savings + month.reserve),
      line('− Fixkosten', fixed),
      line('− Schon ausgegeben', month.spentVariable),
      line('= Noch zum Ausgeben', free, 'total')),
    h('p', { class: 'small muted', text: 'Fixkosten zählen mit, auch wenn sie erst noch abgebucht werden.' }),
    forecast === null || forecast === undefined ? null
      : h('p', { class: 'small muted', text: `Wenn du so weitermachst, ${forecast < 0 ? `fehlen am Ende ${money(-forecast)}` : `bleiben am Ende ${money(forecast)}`}.` }));
}

function budgetCard(env) {
  if (!env.rows.length) {
    return card('Budgets festlegen',
      h('p', { class: 'muted', text: 'Reserviere Geld für Lebensmittel, Freizeit und so weiter. Dann siehst du hier, was wo noch drin ist.' }),
      button('Budgets festlegen', () => { location.hash = '#/plan/budget'; }, 'primary'));
  }
  // Fixkosten-Budgets nur, solange noch etwas offen oder drüber ist. Am meisten verbraucht zuerst.
  const list = env.rows
    .filter((r) => r.category.group !== 'fix' || r.left !== 0)
    .sort((a, b) => a.left / a.budget - b.left / b.budget);
  if (!list.length) return null;
  const rest = list.slice(MAX_BUDGETS);
  return card(cardHead('Deine Budgets', 'Ändern', () => { location.hash = '#/plan/budget'; }),
    rows(list.slice(0, MAX_BUDGETS).map(budgetRow)),
    rest.length ? h('details', { class: 'more' },
      h('summary', null, `${rest.length} ${rest.length === 1 ? 'weiteres Budget' : 'weitere Budgets'}`),
      rows(rest.map(budgetRow))) : null);
}

function budgetRow({ category: c, left, budget, upcoming, ratio }) {
  const over = left < 0;
  const bar = meter(ratio, `${percent(ratio)} vom Budget ausgegeben`);
  if (over) bar.classList.add('bad');
  return h('li', null, h('button', { type: 'button', class: 'row', onClick: () => openEntry(null, { categoryId: c.id }) },
    h('span', { class: 'row-icon', 'aria-hidden': 'true' }, c.icon),
    h('span', { class: 'row-main' },
      h('span', { class: 'budget-line' },
        h('span', { class: 'row-title' }, c.name),
        h('strong', { class: `budget-left ${over ? 'neg' : ''}`, text: over ? `${money(-left)} drüber` : `noch ${money(left)}` })),
      bar,
      h('span', { class: 'row-sub' }, `von ${money(budget, { round: budget % 100 === 0 })}${upcoming ? `, ${money(upcoming)} noch fällig` : ''}`))));
}

function dueCard() {
  const list = calc.upcoming(app.state, addDays(app.today, 1), addDays(app.today, 14))
    .filter((u) => u.recurring.type === 'expense')
    .slice(0, 3);
  if (!list.length) return null;
  return card(cardHead('Als Nächstes fällig', 'Alle', () => { location.hash = '#/plan/fixkosten'; }),
    rows(list.map(({ recurring: r, date, amount, myAmount }) => row({
      lead: category(r.categoryId)?.icon || '🔁',
      title: r.name,
      sub: shortDate(date),
      end: money(myAmount),
      endSub: myAmount !== amount ? `von ${money(amount)}` : null,
      onClick: () => openRecurring(byId(app.state.recurring, r.id))
    }))));
}

const LEVEL_ICON = { good: 'check', info: 'info', warn: 'alert', bad: 'alert' };
const LEVEL_WORD = { good: 'Gut', info: 'Info', warn: 'Achtung', bad: 'Dringend' };
// Diese Hinweise stehen schon oben bei der großen Zahl und den Budgets.
const SHOWN_ABOVE = /^(cat-over-|cat-near-|budget-over$)/;

function note(n) {
  return h('details', { class: `lv-${n.level}` },
    h('summary', null, icon(LEVEL_ICON[n.level] || 'info'), h('span', { class: 'sr', text: `${LEVEL_WORD[n.level] || ''}: ` }), h('span', null, maskText(n.title))),
    h('p', { text: maskText(n.text) }),
    n.link ? h('a', { href: n.link.startsWith('#') ? n.link : `#/${n.link}` }, 'Ansehen') : null);
}

function insightCard() {
  const [first, ...rest] = insights(app.state, app.today).filter((n) => !SHOWN_ABOVE.test(n.id));
  if (!first) return null;
  return h('section', { class: 'card notes', 'aria-label': 'Hinweise' },
    note(first),
    rest.length ? h('details', { class: 'more' },
      h('summary', null, `${rest.length} ${rest.length === 1 ? 'weiterer Hinweis' : 'weitere Hinweise'}`),
      rest.map(note)) : null);
}
