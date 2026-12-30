import { h, clear } from './dom.js';
import { app, money, maskText, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { periodLabel } from '../core/dates.js';
import { segmented, readMoney, wrapField } from './form.js';
import { card, row, rows, meter, empty, stat, percent, button } from './common.js';
import { barChart } from './charts.js';
import { openEntry } from './entry.js';

export function analysis() {
  const { state, today, view } = app;
  if (!state.tx.length) {
    return [affordCard(), empty('Noch nichts auszuwerten', 'Sobald du ein paar Ausgaben erfasst hast, siehst du hier, wohin dein Geld geht.', 'Ausgabe erfassen', () => openEntry())];
  }
  const key = currentPeriod();
  const sum = calc.summary(state, key, today);

  const seg = segmented([[6, '6 Monate'], [12, '12 Monate']], view.trendMonths, (n) => { view.trendMonths = n; app.render(); }, 'Zeitraum');
  const points = calc.trend(state, view.trendMonths, today).map((t) => ({
    label: periodLabel(t.key).slice(0, 3),
    long: periodLabel(t.key),
    values: [t.income, t.spent, t.saved]
  }));

  return [
    affordCard(),
    card('Verlauf', seg.el, barChart([{ label: 'Einnahmen' }, { label: 'Ausgaben' }, { label: 'Gespart' }], points, 'Verlauf der letzten Monate')),
    categoryCard(key),
    weekCard(),
    ruleCard(key),
    card('Quoten diesen Monat',
      h('div', { class: 'stats' },
        stat('Sparquote', percent(sum.savingsRate)),
        stat('Fixkostenquote', percent(sum.fixedRatio))),
      h('p', { class: 'hint', text: 'Sparquote: was von den Einnahmen übrig bleibt, gut sind ab 20 %. Fixkostenquote: was fest abgeht, gut sind unter 50 %.' })),
    reserveCard(),
    payeeCard(key)
  ];
}

function categoryCard(key) {
  const list = calc.categoryStatus(app.state, key).filter((s) => s.spent > 0).sort((a, b) => b.spent - a.spent);
  if (!list.length) return card('Kategorien', h('p', { class: 'muted', text: 'Diesen Monat noch keine Ausgaben.' }));
  const max = list[0].spent;
  const total = list.reduce((a, s) => a + s.spent, 0);
  return card(`Kategorien im ${periodLabel(key)}`,
    rows(list.map((s) => h('li', null, h('button', {
      type: 'button', class: 'row', onClick: () => {
        app.view.filter = `cat:${s.category.id}`;
        app.view.bookingsMonth = key;
        app.view.query = '';
        location.hash = '#/buchungen';
      }
    },
    h('span', { class: 'row-icon', 'aria-hidden': 'true' }, s.category.icon),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, s.category.name),
      h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { vars: { '--w': `${(s.spent / max) * 100}%` } }))),
    h('span', { class: 'row-end' }, h('span', null, money(s.spent)), h('span', { class: 'row-sub' }, percent(s.spent / total))))))));
}

function ruleCard(key) {
  if (!calc.incomeOf(app.state, key)) {
    return card('50/30/20', h('p', { class: 'muted', text: 'Dafür brauche ich deine Einnahmen. Trag dein Gehalt unter Plan bei Fixkosten & Abos ein.' }));
  }
  const g = calc.groupShares(app.state, key);
  const parts = [
    ['Notwendiges', (g.fix || 0) + (g.bedarf || 0), 0.5],
    ['Wünsche', g.wunsch || 0, 0.3],
    ['Sparen', g.sparen || 0, 0.2]
  ];
  return card('50/30/20',
    h('div', { class: 'stack' }, parts.map(([label, share, target]) => h('div', { class: 'stack' },
      h('div', { class: 'pair' }, h('span', null, label), h('b', { text: `${percent(share)} (Richtwert ${percent(target)})` })),
      h('div', { class: 'meter', role: 'img', 'aria-label': `${label} ${percent(share)}` }, h('i', { vars: { '--w': `${Math.min(1, share) * 100}%` } }))))),
    h('p', { class: 'hint', text: 'Faustregel 50/30/20: Anteile an deinen Einnahmen in diesem Monat.' }));
}

function reserveCard() {
  const pots = calc.pots(app.state, app.today);
  const goal = app.state.settings.essentialsMonths;
  const months = pots.rangeMonths;
  if (months === null || months === undefined || !Number.isFinite(months)) {
    return card('Notgroschen', h('p', { class: 'muted', text: 'Dafür brauche ich Fixkosten oder einen abgeschlossenen Monat mit Ausgaben.' }));
  }
  const shown = Math.max(0, months).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  return card('Notgroschen',
    h('p', { class: 'mid', text: `${shown} Monate` }),
    meter(Math.max(0, months) / goal, `${shown} von ${goal} Monaten`, { neutral: true }),
    h('p', { class: 'small muted', text: `Rücklagen ${money(pots.reserve)}, Ziel ${money(pots.emergencyTarget)} für ${goal} Monate. Notwendige Ausgaben im Schnitt ${money(pots.essentialsAvg)}.` }));
}

function payeeCard(key) {
  const top = calc.topPayees(app.state, key);
  if (!top?.length) return null;
  return card('Top-Empfänger', rows(top.slice(0, 5).map((t) => row({
    lead: '🏪',
    title: t.payee,
    sub: t.count ? `${t.count} ${t.count === 1 ? 'Buchung' : 'Buchungen'}` : null,
    end: money(t.amount)
  }))));
}

function weekCard() {
  const w = calc.weekly(app.state, app.today);
  if (!w.thisWeek && !w.lastWeek) return null;
  return card('Deine Woche',
    h('div', { class: 'stats' },
      stat('Diese Woche', money(w.thisWeek)),
      stat('Letzte Woche', money(w.lastWeek)),
      w.weekBudget ? stat('Wochenbudget', money(w.weekBudget)) : null),
    w.streak > 1 ? h('p', { class: 'small muted', text: `${w.streak} Wochen am Stück unter Budget.` }) : null,
    w.top?.length ? rows(w.top.slice(0, 3).map((t) => row({ lead: t.category.icon, title: t.category.name, end: money(t.amount) }))) : null);
}

function affordCard() {
  const input = h('input', { id: 'afford', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '199,00' });
  const out = h('div', { class: 'stack', 'aria-live': 'polite' });
  const field = wrapField('Preis in Euro', h('div', { class: 'with-btn' }, input, button('Prüfen', check, 'primary')), { id: 'afford' });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') check(); });
  function check() {
    const amount = readMoney(input.value);
    clear(out);
    if (!amount || amount < 0) { field.setError('Bitte einen Betrag eingeben, zum Beispiel 199.'); return; }
    field.setError('');
    const res = calc.affordability(app.state, amount, app.today);
    const word = { ja: 'Ja', knapp: 'Knapp', nein: 'Nein' }[res.verdict] || res.verdict;
    out.append(
      h('p', { class: `mid ${res.verdict === 'nein' ? 'neg' : res.verdict === 'knapp' ? 'warn-text' : 'pos'}`, text: word }),
      h('p', { text: maskText(res.text.replace(/^(Ja|Knapp|Nein)\. /, '')) }));
  }
  return card('Kann ich mir das leisten?', field.el, out);
}
