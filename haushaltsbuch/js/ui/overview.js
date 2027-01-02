// Start: eine Frage, was kann ich noch ausgeben? Höchstens vier Blöcke.
import { h, nextId } from './dom.js';
import { icon } from './icons.js';
import { app, run, money, maskText, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { insights } from '../core/insights.js';
import { addDays, diffDays, periodLabel } from '../core/dates.js';
import { card, cardHead, row, rows, meter, shortDate, category, button, byId, percent, firstSaving, activeAccounts } from './common.js';
import { toInput } from '../core/money.js';
import { toast, openSheet } from './sheet.js';
import { txRow } from './bookings.js';
import { openAccount } from './more.js';
import { setSavingsDone, closeMonth } from '../core/actions.js';
import { selectEl, readMoney } from './form.js';
import { openEntry } from './entry.js';
import { openRecurring } from './recurring.js';
import { openSetup, openMove } from './onboarding.js';

const MAX_BUDGETS = 6;

export function overview() {
  const { state, today } = app;
  const env = calc.envelopes(state, currentPeriod(), today);
  const fresh = !state.tx.length && !state.recurring.length;
  const closing = calc.monthClose(state, today);
  return [
    fresh ? startCard() : null,
    heroCard(env, closing),
    closing ? closeCard(closing) : null,
    fresh && !env.rows.length ? null : budgetCard(env),
    recentCard(),
    dueCard(),
    insightCard()
  ];
}

function startCard() {
  return card('Einrichtung',
    h('p', { class: 'muted', text: 'Mit Gehalt und Fixkosten zeigt die Startseite, was diesen Monat noch verfügbar ist. Neue Ausgaben über das Plus unten.' }),
    h('div', { class: 'btnrow' },
      button('Gehalt und Miete eintragen', openSetup, 'primary'),
      button('Backup übernehmen', openMove)));
}

function heroCard(env, closing) {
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
      ? h('p', { class: 'small neg' }, `Die Budgets sind um ${money(-buffer)} höher als das verfügbare Geld. `, h('a', { class: 'inline-link', href: '#/plan/budget' }, 'Zum Plan'))
      : null,
    closing ? null : savingsTodo(month), // beim Monatsabschluss geht es schon ums Sparen
    balanceHint(month),
    month.ledger || month.income > 0 ? null : h('div', { class: 'stack' },
      h('p', { class: 'small', text: 'Für eine korrekte Berechnung fehlt noch das Gehalt.' }),
      app.state.tx.length || app.state.recurring.length ? button('Gehalt eintragen', openSetup) : null),
    h('div', { class: 'hero-links' },
      breakdown(env),
      h('a', { class: 'inline-link flow-link', href: '#/mehr/geldfluss', onClick: () => { app.view.flowMonth = null; app.view.flowPick = null; } }, 'Geldfluss ansehen')));
}

const monthName = (key) => periodLabel(key).split(' ')[0];

/* Monatsabschluss: den Rest des Vormonats aufs Tagesgeld oder ins Depot legen. */
function closeCard(close) {
  const { state, today, view } = app;
  // Auswahl übersteht das Neuzeichnen (z. B. Beträge verbergen)
  if (view.close?.key !== close.key) view.close = { key: close.key, amount: close.suggested, other: false, text: '', to: close.to };
  const pick = view.close;
  const targets = activeAccounts().filter((a) => a.type === 'spar' || a.type === 'depot');
  if (!targets.some((a) => a.id === pick.to)) pick.to = close.to;
  const current = monthName(currentPeriod());

  const question = h('p', {});
  const info = h('div', { class: 'stack close-info', 'aria-live': 'polite' });
  const inputId = nextId();
  const input = h('input', { id: inputId, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: pick.text,
    onInput: () => { pick.text = input.value; update(); } });
  const field = h('div', { class: 'field' }, h('label', { for: inputId }, 'Betrag'), input);
  const amountNow = () => {
    if (!pick.other) return pick.amount;
    const cents = readMoney(pick.text);
    return cents > 0 ? cents : null;
  };

  const chip = (label, onClick) => h('button', { type: 'button', class: 'chip', onClick }, label);
  const options = close.options.map((amount) => chip(money(amount, { round: amount % 100 === 0 }), () => {
    pick.amount = amount; pick.other = false; update();
  }));
  const other = chip('Anderer Betrag', () => {
    if (!pick.other && !pick.text && !state.settings.hideAmounts) { pick.text = toInput(pick.amount); input.value = pick.text; }
    pick.other = true; update(); input.focus();
  });
  const book = button('Umbuchung eintragen', () => finish(amountNow()), 'primary');

  function finish(amount) {
    if (amount === null) return;
    try {
      const undo = run((s) => closeMonth(s, close.key, { amount, from: close.from, to: pick.to }, today));
      view.close = null;
      toast(amount ? 'Umbuchung eingetragen.' : 'Abschluss übersprungen.', { action: 'Rückgängig', onAction: () => run(() => undo()) });
    } catch (err) {
      toast(err.message);
    }
  }

  function update() {
    const amount = amountNow();
    options.forEach((b, i) => b.setAttribute('aria-pressed', String(!pick.other && close.options[i] === pick.amount)));
    other.setAttribute('aria-pressed', String(pick.other));
    field.hidden = !pick.other;
    question.textContent = targets.find((a) => a.id === pick.to)?.type === 'depot' ? 'Ins Depot legen?' : 'Aufs Tagesgeld legen?';
    book.disabled = amount === null;
    if (amount === null) {
      info.replaceChildren(h('p', { class: 'small muted', text: 'Gib einen Betrag ein.' }));
      return;
    }
    const after = calc.afterMove(state, { amount, from: close.from, to: pick.to }, today);
    const extra = amount > close.rest ? `Davon ${money(amount - close.rest)} aus dem ${current}. ` : '';
    const left = after.free < 0 ? `Danach fehlen ${money(-after.free)}.` : `Danach verfügbar: ${money(after.free)}`;
    const warn = after.balance < 0 ? 'Das Girokonto wäre damit im Minus.'
      : after.buffer < 0 ? `Für die Budgets fehlen dann ${money(-after.buffer)}.` : null;
    info.replaceChildren(h('p', { text: extra + left }), warn ? h('p', { class: 'neg', text: warn }) : '');
  }

  const targetId = nextId();
  const select = targets.length > 1
    ? selectEl(targets.map((a) => [a.id, a.name]), pick.to, { id: targetId, onChange: () => { pick.to = select.value; update(); } })
    : null;
  update();

  return card(`Abschluss ${monthName(close.key)}`,
    h('p', { class: 'mid', text: `${money(close.rest, { round: close.rest % 100 === 0 })} übrig` }),
    question,
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Betrag wählen' }, options, other),
    field,
    select ? h('div', { class: 'field' }, h('label', { for: targetId }, 'Konto'), select) : null,
    info,
    close.incomePending > 0 ? h('p', { class: 'small warn-text', text: 'Das Gehalt ist noch nicht eingegangen. Am besten erst danach umbuchen.' }) : null,
    h('div', { class: 'btnrow' }, book, button('Diesmal nicht', () => finish(0))),
    h('p', { class: 'hint', text: 'Die Überweisung erfolgt separat bei der Bank.' }));
}

/** Sparrate, die noch aufs Tagesgeld muss und für die kein Dauerauftrag ansteht. */
function savingsTodo({ key, ledger }) {
  if (!ledger?.hasSavingAccount || ledger.heldOpen <= 0) return null;
  const giros = activeAccounts().filter((a) => a.type === 'giro');
  const from = giros.find((a) => a.id === app.state.settings.defaultAccount) || giros[0];
  const to = firstSaving('spar') || firstSaving('depot');
  const move = () => openEntry(null, { type: 'transfer', amount: ledger.heldOpen, accountId: from.id, toAccountId: to.id });
  const done = () => {
    run((s) => setSavingsDone(s, key, true));
    toast('Als erledigt vermerkt.', { action: 'Rückgängig', onAction: () => run((s) => setSavingsDone(s, key, false)) });
  };
  return h('div', { class: 'stack' },
    h('p', { text: `Noch ${money(ledger.heldOpen)} ${to.type === 'depot' ? 'ins Depot' : 'aufs Tagesgeld'}` }),
    h('div', { class: 'btnrow' }, button('Umbuchen', move, 'primary'), button('Schon erledigt', done)));
}

function balanceHint({ ledger }) {
  const giro = ledger ? null : activeAccounts().find((a) => a.type === 'giro' && a.opening === null);
  if (!giro) return null;
  return h('div', { class: 'stack' },
    h('p', { class: 'small', text: 'Mit dem Kontostand wird die Berechnung genauer.' }),
    button('Kontostand eintragen', () => openAccount(giro)));
}

function usageBar({ month, usedRatio }) {
  const days = diffDays(month.from, month.to) + 1;
  const pos = Math.max(0, Math.min(100, ((diffDays(month.from, app.today) + 0.5) / days) * 100));
  const used = percent(usedRatio);
  return h('div', null,
    h('div', { class: 'usage', role: 'img', 'aria-label': `${used} vom Geld für den Alltag ausgegeben, ${Math.round(pos)} % vom Monat sind vorbei` },
      h('div', { class: 'usage-track' }, h('i', { vars: { '--w': `${usedRatio * 100}%` } })),
      h('span', { class: 'usage-today', vars: { '--pos': `${pos}%` } })),
    h('p', { class: 'usage-key' }, h('span', { text: `${used} ausgegeben` }), h('span', { text: 'Markierung: heute' })));
}

function breakdown({ month, free, fixed }) {
  const line = (label, cents, cls) => h('li', { class: cls }, h('span', null, label), h('b', { text: money(cents) }));
  const forecast = month.forecastFree;
  const { ledger } = month;
  // Zeile mit Vorzeichen; Nullzeilen fallen weg.
  const term = (label, cents) => (cents ? line(`${cents < 0 ? '−' : '+'} ${label}`, Math.abs(cents)) : null);
  return h('details', { class: 'more' },
    h('summary', null, 'So setzt sich das zusammen'),
    h('ul', { class: 'calc' },
      ledger ? [
        ledger.cash ? line('Auf Girokonto und Bargeld', ledger.cash) : null,
        term('Einnahmen, die noch kommen', ledger.income),
        term('Vom Tagesgeld, geplant', ledger.pendingOut),
        term('Schon eingetragen, später im Monat', ledger.planned),
        term('Kreditkarte, noch nicht abgebucht', -ledger.cards),
        term('Fixkosten, noch fällig', -ledger.due),
        term(ledger.hasSavingAccount ? 'Sparrate, noch nicht umgebucht' : 'Zurückgelegt, liegt auf dem Girokonto', -ledger.held),
        term('Aus Erspartem bezahlt, noch nicht zurückgeholt', ledger.refund),
        term('Gemeinsame Kosten, noch offen', ledger.shared)
      ] : [
        line('Einnahmen', month.income),
        line('− Sparen und Rücklagen', month.savings + month.reserve),
        line('− Fixkosten', fixed),
        line('− Schon ausgegeben', month.spentVariable)
      ],
      line('= Noch zum Ausgeben', free, 'total')),
    ledger ? null : h('p', { class: 'small muted', text: 'Einschließlich Fixkosten, die noch fällig sind.' }),
    forecast === null || forecast === undefined ? null
      : h('p', { class: 'small muted', text: `Prognose zum Monatsende: ${money(forecast)}` }));
}

function budgetCard(env) {
  if (!env.rows.length) {
    return card('Budgets festlegen',
      h('p', { class: 'muted', text: 'Monatsbeträge für Lebensmittel, Freizeit und weitere Kategorien festlegen und den Rest jederzeit im Blick behalten.' }),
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

function budgetRow(r) {
  const { category: c, left, budget, open, ratio } = r;
  const over = left < 0;
  const bar = meter(ratio, `${percent(ratio)} vom Budget ausgegeben`);
  if (over) bar.classList.add('bad');
  return h('li', null, h('button', { type: 'button', class: 'row', onClick: () => openBudgetDetail(r) },
    h('span', { class: 'row-icon', 'aria-hidden': 'true' }, c.icon),
    h('span', { class: 'row-main' },
      h('span', { class: 'budget-line' },
        h('span', { class: 'row-title' }, c.name),
        h('strong', { class: `budget-left ${over ? 'neg' : ''}`, text: over ? `${money(-left)} über Budget` : `${money(left)} übrig` })),
      bar,
      h('span', { class: 'row-sub' }, `von ${money(budget, { round: budget % 100 === 0 })}${open ? `, ${money(open)} noch fällig` : ''}`))));
}

/** Was steckt in diesem Budget? Alle Buchungen des Monats, feste Zahlungen getrennt. */
function openBudgetDetail({ category: c, used, budget, left, outside }) {
  const list = calc.txOfPeriod(app.state, currentPeriod()).filter((t) => t.categoryId === c.id && t.type === 'expense').sort(newestFirst);
  const inBudget = list.filter((t) => c.group === 'fix' || !t.recurringId);
  const sheet = openSheet({
    title: `${c.icon} ${c.name}`,
    content: h('div', { class: 'stack' },
      h('p', { class: 'mid', text: left < 0 ? `${money(-left)} über Budget` : `${money(left)} übrig` }),
      h('p', { class: 'muted', text: `${money(used)} von ${money(budget)} ausgegeben` }),
      inBudget.length ? rows(inBudget.map((t) => txRow(t, () => sheet.close()))) : h('p', { text: 'Noch keine Buchungen in diesem Monat.' }),
      outside ? h('p', { class: 'hint', text: `Dazu ${money(outside)} feste Zahlungen. Sie zählen zu den Fixkosten, nicht zum Budget.` }) : null),
    buttons: [
      { label: 'Budget ändern', onClick: (s) => { s.close(); location.hash = '#/plan/budget'; } },
      { label: 'Ausgabe eintragen', kind: 'primary', onClick: (s) => { s.close(); openEntry(null, { categoryId: c.id }); } }
    ]
  });
}

const newestFirst = (a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0);

function recentCard() {
  const list = app.state.tx.filter((t) => t.date <= app.today).sort(newestFirst).slice(0, 4);
  if (!list.length) return null;
  return card(cardHead('Letzte Buchungen', 'Alle', () => { location.hash = '#/buchungen'; }), rows(list.map((t) => txRow(t))));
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
