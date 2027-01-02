import { h } from './dom.js';
import { app, money, run, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { openSheet, confirmDialog, toast } from './sheet.js';
import { buildForm, formSheet, readMoney } from './form.js';
import {
  card, cardHead, row, rows, empty, meter, button, category, stat, amountClass, signed, percent, activeAccounts,
  monthStepper, intervalLabel, shortDate, longDate, accountName
} from './common.js';
import { openRecurring, RULE_LABEL } from './recurring.js';
import { openAccount } from './more.js';
import { setPlan, setOverride, adjustPot, saveGoal, allocate, deleteGoal } from '../core/actions.js';
import { periodLabel, addDays } from '../core/dates.js';

const SEGMENTS = [['budget', 'Budget'], ['fixkosten', 'Fixkosten & Abos'], ['ziele', 'Ziele']];

export function plan(sub) {
  const active = SEGMENTS.some(([id]) => id === sub) ? sub : 'budget';
  const nav = h('nav', { class: 'seg', 'aria-label': 'Plan' }, SEGMENTS.map(([id, label]) => h('button', {
    type: 'button', 'aria-pressed': String(id === active), onClick: () => { location.replace(`#/plan/${id}`); }
  }, label)));
  const body = active === 'budget' ? budgetView() : active === 'fixkosten' ? recurringView() : goalView();
  return [nav, ...body];
}

/* Budget: eine Rechnung von oben nach unten, darunter die Budgets. */
function budgetView() {
  const { state, today, view } = app;
  const key = view.planMonth || currentPeriod();
  const env = calc.envelopes(state, key, today);
  const { month, toAssign } = env;
  const all = calc.categoryStatus(state, key);
  const active = all.filter((s) => s.budget || s.spent || s.upcoming);
  const idle = all.filter((s) => !active.includes(s) && !s.category.archived);
  const line = (label, cents, cls) => h('li', { class: cls }, h('span', null, label), h('b', { text: money(cents) }));

  return [
    monthStepper(key, (next) => { view.planMonth = next; app.render(); }),
    card('Dein Monat',
      h('p', { class: 'muted', text: 'Feste Zahlungen laufen über die Fixkosten, alles andere über die Budgets.' }),
      h('ul', { class: 'calc' },
        line('Einnahmen', month.income),
        line('− Sparen', month.savings),
        line('− Rücklagen', month.reserve),
        line('− Fixkosten', env.fixedOutside),
        line('− Budgets', env.budgetTotal),
        line('= Noch zu verteilen', toAssign, `total ${toAssign < 0 ? 'neg' : ''}`)),
      toAssign < 0 ? h('p', { class: 'small neg', text: 'Die Planung übersteigt die Einnahmen.' }) : null,
      month.ledger ? h('p', { class: `small ${env.buffer < 0 ? 'neg' : 'muted'}`, text: env.buffer < 0
        ? `Laut Kontostand sind ${money(-env.buffer)} nicht gedeckt.`
        : `Laut Kontostand aktuell nicht verplant: ${money(env.buffer)}` }) : null,
      h('div', { class: 'btnrow' },
        button('Budgetplan ändern', () => openBudget(key), 'primary'),
        button('Nur diesen Monat', () => openOverride(key)))),
    active.length
      ? card('Budgets',
        h('p', { class: 'hint', text: 'Zum Ändern antippen.' }),
        rows(active.map((s) => budgetRow(key, s))),
        idle.length ? h('details', { class: 'more' }, h('summary', null, 'Weitere Kategorien'), rows(idle.map((s) => budgetRow(key, s)))) : null)
      : empty('Noch kein Budget', 'Lege je Kategorie einen Monatsbetrag fest. Nach dem ersten abgeschlossenen Monat gibt es Vorschläge.', 'Budget anlegen', () => openBudget(key))
  ];
}

function budgetRow(key, s) {
  const info = [
    s.budget ? (s.left < 0 ? `${money(-s.left)} über Budget` : `${money(s.left)} übrig`) : null,
    s.used ? `${money(s.used)} ausgegeben` : null,
    s.open ? `${money(s.open)} noch fällig` : null,
    s.outside ? `${money(s.outside)} Fixkosten` : null
  ].filter(Boolean).join(' · ');
  const bar = s.budget ? meter(s.ratio, `${percent(s.ratio)} vom Budget`, { neutral: s.category.group === 'fix' && s.left >= 0 }) : null;
  if (s.left < 0) bar.classList.add('bad');
  return h('li', null, h('button', { type: 'button', class: 'row', onClick: () => openCategoryBudget(key, s.category) },
    h('span', { class: 'row-icon', 'aria-hidden': 'true' }, s.category.icon),
    h('span', { class: 'row-main' },
      h('span', { class: 'budget-line' },
        h('span', { class: 'row-title' }, s.category.name),
        h('strong', { class: s.budget ? 'budget-left' : 'budget-left muted', text: s.budget ? money(s.budget) : 'kein Budget' })),
      bar,
      info ? h('span', { class: `row-sub ${s.left < 0 ? 'neg' : ''}` }, info) : null)));
}

/** Ändert nur den Betrag dieser einen Kategorie. */
function openCategoryBudget(key, cat) {
  const planned = versionFor(key);
  formSheet({
    title: `${cat.icon} ${cat.name}`,
    intro: `Gilt ab ${periodLabel(key)} bis zur nächsten Änderung. Leer heißt: kein Budget.`,
    fields: [{ key: 'amount', label: 'Budget pro Monat', type: 'money', value: planned.budgets[cat.id] ?? null }],
    submit: (v) => {
      const budgets = { ...planned.budgets };
      if (v.amount > 0) budgets[cat.id] = v.amount;
      else delete budgets[cat.id];
      run((s) => setPlan(s, key, { savings: planned.savings, reserve: planned.reserve, budgets }));
    }
  });
}

/** Plan ohne die Abweichung einzelner Monate. */
function versionFor(key) {
  const version = app.state.plan.versions.filter((v) => v.from <= key).at(-1);
  return { savings: version?.savings ?? 0, reserve: version?.reserve ?? 0, budgets: { ...version?.budgets } };
}

function openBudget(key) {
  const { state, today } = app;
  const planned = versionFor(key);
  const cats = state.categories.filter((c) => c.kind === 'expense' && !c.archived);
  const recommended = calc.suggestedReserve(state, today);
  const info = h('p', { class: 'mid', 'aria-live': 'polite' });

  const form = buildForm([
    h('p', { class: 'hint', text: `Gilt ab ${periodLabel(key)} bis zur nächsten Änderung. Leer heißt: kein Budget.` }),
    h('p', { class: 'hint', hidden: !state.plan.overrides?.[key], text: `Für ${periodLabel(key)} gilt außerdem, was du unter „Nur diesen Monat“ eingetragen hast.` }),
    { key: 'savings', label: 'Sparen pro Monat', type: 'money', value: planned.savings },
    { key: 'reserve', label: 'Rücklagen pro Monat', type: 'money', value: planned.reserve,
      hint: recommended ? `Empfohlen für unregelmäßige Kosten: ${money(recommended)}` : 'Geld für seltene Kosten und Notfälle.' },
    info,
    h('button', { type: 'button', class: 'btn block', onClick: suggest }, 'Vorschlag aus den letzten 3 Monaten übernehmen'),
    ...cats.map((c) => ({ key: `b:${c.id}`, label: `${c.icon} ${c.name}`, type: 'money', value: planned.budgets?.[c.id] ?? null }))
  ], { onChange: update });

  /** Der Plan mit den Eingaben aus dem Formular. */
  function withInput(values) {
    const budgets = { ...planned.budgets };
    for (const c of cats) {
      if (values[`b:${c.id}`] > 0) budgets[c.id] = values[`b:${c.id}`];
      else delete budgets[c.id];
    }
    return { savings: values.savings || 0, reserve: values.reserve || 0, budgets };
  }

  // Vorschau: den Kern auf einer Kopie rechnen lassen.
  function update() {
    const values = Object.fromEntries(Object.entries(form.raw()).map(([k, v]) => [k, readMoney(v) || 0]));
    const draft = structuredClone(state);
    setPlan(draft, key, withInput(values));
    const rest = calc.envelopes(draft, key, today).toAssign;
    info.textContent = `${money(rest)} noch zu verteilen`;
    info.className = `mid ${amountClass(rest)}`;
  }

  function suggest() {
    const values = calc.suggestBudgets(state, today);
    const entries = Object.entries(values || {});
    if (!entries.length) { sheet.setError('Vorschläge gibt es nach dem ersten abgeschlossenen Monat mit Buchungen.'); return; }
    sheet.setError('');
    const inputs = [...form.el.querySelectorAll('input')];
    for (const [catId, cents] of entries) {
      const index = cats.findIndex((c) => c.id === catId);
      // Die ersten zwei Eingaben sind Spar- und Rücklagenrate.
      if (index >= 0) inputs[index + 2].value = (cents / 100).toFixed(2).replace('.', ',');
    }
    update();
  }

  update();
  const sheet = openSheet({
    title: 'Budgetplan', content: form.el, isDirty: form.dirty,
    buttons: [{
      label: 'Speichern', kind: 'primary', onClick: (s) => {
        const v = form.read();
        if (!v) return;
        try {
          run((st) => setPlan(st, key, withInput(v)));
          s.close();
        } catch (err) { s.setError(err.message); }
      }
    }]
  });
}

function openOverride(key) {
  const override = app.state.plan.overrides?.[key] || {};
  const planned = versionFor(key);
  formSheet({
    title: `Nur ${periodLabel(key)}`,
    intro: 'Abweichende Raten für diesen einen Monat. Leer heißt: wie im Plan.',
    fields: [
      { key: 'savings', label: 'Sparrate', type: 'money', value: override.savings, placeholder: `wie Plan: ${money(planned.savings)}` },
      { key: 'reserve', label: 'Rücklagenrate', type: 'money', value: override.reserve, placeholder: `wie Plan: ${money(planned.reserve)}` }
    ],
    submit: (v) => { run((s) => setOverride(s, key, { savings: v.savings, reserve: v.reserve })); }
  });
}

/* Fixkosten & Abos */
function recurringView() {
  const { state } = app;
  const add = button('Neu anlegen', () => openRecurring(), 'primary');
  if (!state.recurring.length) {
    return [empty('Noch nichts Regelmäßiges', 'Miete, Abos, Versicherungen und Gehalt einmal eintragen, gebucht wird automatisch.', 'Ersten Eintrag anlegen', () => openRecurring())];
  }
  const monthly = calc.recurringMonthly(state, app.today);
  const recommended = calc.suggestedReserve(state, app.today);
  const next = new Map();
  for (const item of calc.upcoming(state, addDays(app.today, 1), addDays(app.today, 370))) {
    if (!next.has(item.recurring.id)) next.set(item.recurring.id, item.date);
  }
  const item = (r) => {
    const end = r.end && r.end < app.today;
    const sub = [
      r.rule ? `${intervalLabel(r.interval)}, ${RULE_LABEL[r.rule].replace(/^(Letzte|Erste)r /, (m, word) => `am ${word.toLowerCase()}n `)}` : intervalLabel(r.interval),
      r.paused ? 'pausiert' : end ? 'beendet' : next.get(r.id) ? `nächste ${shortDate(next.get(r.id))}` : null,
      r.type === 'transfer' ? `${accountName(r.accountId)} → ${accountName(r.toAccountId)}` : null,
      r.fund === 'reserve' ? 'aus Rücklagen' : null,
      r.split ? 'geteilt' : null,
      r.cancelBy ? `kündigen bis ${longDate(r.cancelBy)}` : null
    ].filter(Boolean).join(' · ');
    return row({
      lead: r.type === 'transfer' ? '↔️' : category(r.categoryId)?.icon || '🔁',
      title: r.name, sub,
      end: r.type === 'income' ? signed(r.amount) : money(r.amount),
      endSub: r.interval > 1 ? `${money(Math.round(r.amount / r.interval))} je Monat` : null,
      endClass: r.type === 'income' ? 'pos' : '',
      onClick: () => openRecurring(r)
    });
  };
  const groups = [['income', 'Einnahmen'], ['expense', 'Fixkosten und Abos'], ['transfer', 'Umbuchungen']];
  return [
    card('Auf den Monat gerechnet',
      h('div', { class: 'stats' },
        stat('Einnahmen', money(monthly.income)),
        stat('Fixkosten', money(monthly.fixed)),
        stat('Fixkosten im Jahr', money(monthly.yearly)),
        recommended ? stat('Empfohlene Rücklage', money(recommended)) : null),
      add),
    ...groups.map(([type, label]) => {
      const list = state.recurring.filter((r) => r.type === type).sort((a, b) => Number(a.paused) - Number(b.paused) || a.name.localeCompare(b.name, 'de'));
      return list.length ? card(label, rows(list.map(item))) : null;
    })
  ];
}

/* Ziele und Töpfe */
function goalView() {
  const { state, today } = app;
  const pots = calc.pots(state, today);
  const list = [...state.goals].sort((a, b) => Number(a.done) - Number(b.done));
  // Mit Tagesgeld-Stand wird Gespartes dort geändert, nicht abgeglichen.
  const spar = activeAccounts().filter((a) => a.type === 'spar');
  const openSavings = pots.linked
    ? () => openAccount(spar.find((a) => a.opening !== null) || spar[0])
    : () => openPot('savings', 'Gespart', pots.savings);
  return [
    card('Töpfe',
      rows([
        row({ lead: '🐖', title: 'Gespart', sub: `${money(pots.unallocated)} noch keinem Ziel zugeordnet`, end: money(pots.savings), endClass: amountClass(pots.savings), onClick: openSavings }),
        row({ lead: '🛟', title: 'Rücklagen', sub: 'Für seltene Kosten und Notfälle', end: money(pots.reserve), endClass: amountClass(pots.reserve), onClick: () => openPot('reserve', 'Rücklagen', pots.reserve) })
      ]),
      h('p', { class: 'hint', text: pots.linked ? 'Gespartes kommt aus deinem Tagesgeld.' : 'Stimmt ein Topf nicht mit deinem Konto überein? Antippen und abgleichen.' })),
    ...(list.length ? list.map(goalCard) : [empty('Noch keine Ziele', 'Urlaub, neues Handy, Führerschein: leg ein Ziel an und verteile dein Gespartes darauf.', null)]),
    button('Neues Ziel', () => openGoal(), 'primary block')
  ];
}

function openPot(pot, label, current) {
  const { linked } = calc.pots(app.state, app.today);
  formSheet({
    title: `${label} abgleichen`,
    intro: linked
      ? `Laut App: ${money(current)}. Rücklagen sind ein Teil des Tagesgelds. Gewünschten Anteil eintragen.`
      : `Laut App: ${money(current)}. Tatsächlichen Stand eintragen, die Differenz wird als Korrektur vermerkt.`,
    fields: [
      { key: 'target', label: 'Tatsächlicher Stand in Euro', type: 'money', value: Math.abs(current), required: true },
      ...(linked ? [] : [{ key: 'negative', type: 'check', label: 'Der Stand ist im Minus', value: current < 0 }])
    ],
    saveLabel: 'Abgleichen',
    submit: (v) => { run((s) => adjustPot(s, pot, v.negative ? -v.target : v.target, app.today)); }
  });
}

function goalCard(goal) {
  const s = calc.goalStatus(app.state, goal, app.today);
  const info = [
    goal.done ? 'Erledigt' : s.left > 0 ? `${money(s.left)} fehlen` : 'Erreicht',
    goal.deadline ? `bis ${longDate(goal.deadline)}` : null,
    !goal.done && s.perMonth > 0 ? `${money(s.perMonth)} pro Monat nötig` : null,
    s.late && !goal.done ? 'im Verzug' : null
  ].filter(Boolean).join(' · ');
  return card(cardHead(`${goal.icon} ${goal.name}`, 'Bearbeiten', () => openGoal(goal)),
    h('div', { class: 'pair' }, h('span', { class: 'mid', text: money(s.saved) }), h('span', { class: 'muted', text: `von ${money(goal.target)}` })),
    meter(s.ratio, `${percent(s.ratio)} erreicht`, { neutral: true }),
    h('p', { class: 'small muted', text: info }),
    goal.done ? null : h('div', { class: 'btnrow' },
      button('Einzahlen', () => openAllocate(goal, 1), 'primary'),
      s.saved > 0 ? button('Entnehmen', () => openAllocate(goal, -1)) : null));
}

function openAllocate(goal, sign) {
  const pots = calc.pots(app.state, app.today);
  formSheet({
    title: `${sign > 0 ? 'Einzahlen in' : 'Entnehmen aus'} ${goal.name}`,
    intro: sign > 0 ? `${money(pots.unallocated)} vom Gesparten sind noch frei.` : null,
    fields: [
      { key: 'amount', label: 'Betrag in Euro', type: 'money', required: true, positive: true },
      { key: 'date', label: 'Datum', type: 'date', value: app.today, required: true }
    ],
    submit: (v) => {
      run((s) => allocate(s, goal.id, sign * v.amount, v.date));
      toast(sign > 0 ? 'Eingezahlt.' : 'Entnommen.', { ms: 2500 });
    }
  });
}

function openGoal(goal = null) {
  formSheet({
    title: goal ? 'Ziel bearbeiten' : 'Neues Ziel',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: goal?.name, required: true, maxlength: 60 },
      { key: 'icon', label: 'Emoji', type: 'emoji', value: goal?.icon || '🎯', required: true, maxlength: 8 },
      { key: 'target', label: 'Zielbetrag in Euro', type: 'money', value: goal?.target, required: true, positive: true },
      { key: 'deadline', label: 'Bis wann? (optional)', type: 'date', value: goal?.deadline },
      ...(goal ? [{ key: 'done', type: 'check', label: 'Erledigt', value: goal.done }] : [])
    ],
    extra: goal ? [{
      label: 'Löschen', kind: 'danger', onClick: async (sheet) => {
        if (!await confirmDialog({ title: `„${goal.name}“ löschen?`, text: 'Das eingezahlte Geld wird wieder frei.', ok: 'Löschen', danger: true })) return;
        try { run((s) => deleteGoal(s, goal.id)); sheet.close(); } catch (err) { sheet.setError(err.message); }
      }
    }] : [],
    submit: (v) => { run((s) => saveGoal(s, { ...(goal || {}), ...v, done: v.done || false })); }
  });
}

