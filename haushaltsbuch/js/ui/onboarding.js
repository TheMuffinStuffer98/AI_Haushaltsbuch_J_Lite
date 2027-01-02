// Ersteinrichtung und Bericht nach der Übernahme der alten App.
import { h } from './dom.js';
import { app, run } from './ctx.js';
import { adopt, restoreButton } from './data.js';
import { openSheet } from './sheet.js';
import { formSheet, FieldError, readMoney } from './form.js';
import { saveRecurring, saveAccount, setBalance, setPlan, setSavingsDone, materialize } from '../core/actions.js';
import { planFor, accountBalance } from '../core/calc.js';
import { addDays, periodOf, periodRange, START_LAST_WORKDAY } from '../core/dates.js';

export function markOnboarded() {
  if (!app.state.settings.onboarded) run((s) => { s.settings.onboarded = true; });
}

const findCategory = (state, kind, name) =>
  state.categories.find((c) => c.kind === kind && c.name === name)?.id
  || state.categories.find((c) => c.kind === kind && !c.archived)?.id;

/** Der Tag mit dieser Nummer innerhalb der Periode (am Monatsende gekappt). */
function dayInRange(day, from, to) {
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const lastOfMonth = addDays(d, 1).slice(8) === '01';
    if (Number(d.slice(8)) === day || (lastOfMonth && Number(d.slice(8)) < day)) return d;
  }
  return from;
}

export function openSetup() {
  const account = app.state.accounts.find((a) => a.type === 'giro');
  const hasIncome = app.state.recurring.some((r) => r.type === 'income');
  const current = accountBalance(app.state, account, app.today);
  const spar = app.state.accounts.find((a) => a.type === 'spar' && !a.archived);
  const saved = spar ? accountBalance(app.state, spar, app.today) : null;
  formSheet({
    title: 'Kurz einrichten',
    intro: 'Alle Angaben sind freiwillig und später änderbar. Ein vorhandenes Backup lässt sich nach „Überspringen“ auf der Startseite übernehmen.',
    saveLabel: 'Fertig',
    extra: [{ label: 'Überspringen', onClick: (s) => { markOnboarded(); s.close(); } }],
    fields: [
      ...(hasIncome ? [] : [
        { key: 'salary', label: 'Gehalt netto pro Monat', type: 'money' },
        { key: 'lastWorkday', type: 'check', label: 'Gehalt kommt am letzten Werktag', value: false },
        { key: 'payday', label: 'Zahltag (Tag im Monat)', type: 'int', range: [1, 31], value: '1', show: (v) => !v.lastWorkday }
      ]),
      { key: 'balance', label: 'Aktueller Kontostand', type: 'money', value: current === null ? null : Math.abs(current) },
      { key: 'negative', type: 'check', label: 'Das Konto ist im Minus', value: (current ?? 0) < 0 },
      { key: 'tagesgeld', label: 'Tagesgeld (falls vorhanden)', type: 'money', value: saved },
      { key: 'savings', label: 'Sparrate pro Monat', type: 'money' },
      { key: 'done', type: 'check', label: 'Sparrate für diesen Monat ist schon überwiesen', show: (v) => readMoney(v.savings) > 0 },
      { key: 'rent', label: 'Miete pro Monat (am 1.)', type: 'money' },
      { key: 'rentOpen', type: 'check', label: 'Miete ist noch nicht vom Konto abgebucht', show: (v) => readMoney(v.rent) > 0 }
    ],
    submit: (v) => {
      if (v.salary && !v.lastWorkday && !v.payday) throw new FieldError('payday', 'Wann kommt das Gehalt?');
      run((s) => {
        const today = app.today;
        const fresh = !s.tx.length;
        // Der Budgetmonat läuft von Gehalt zu Gehalt.
        if (v.salary && v.lastWorkday) s.settings.startDay = START_LAST_WORKDAY;
        else if (fresh && v.salary) s.settings.startDay = Math.min(v.payday, 28);
        const key = periodOf(today, s.settings.startDay);
        const { from, to } = periodRange(key, s.settings.startDay);
        if (fresh) s.plan.start = key;
        const monthly = (type, name, amount, day, categoryName, rule = null) => saveRecurring(s, {
          type, name, amount, interval: 1, rule, start: rule ? from : dayInRange(day, from, to), accountId: account.id,
          categoryId: findCategory(s, type, categoryName), fund: 'month'
        }, today);
        if (v.salary) monthly('income', 'Gehalt', v.salary, v.payday, 'Gehalt', v.lastWorkday ? 'lastWorkday' : null);
        const rent = v.rent && monthly('expense', 'Miete', v.rent, 1, 'Miete');
        if (v.savings) setPlan(s, key, { ...planFor(s, key), savings: v.savings });
        if (v.done) setSavingsDone(s, key, true);
        materialize(s, today);
        // Nach materialize: heute Gebuchtes steckt schon im eingegebenen Stand.
        // Hat die Bank die gebuchte Miete noch nicht abgezogen, geht sie hier vom Stand ab.
        const rentDue = v.rentOpen && s.tx.some((t) => t.recurringId === rent.id) ? v.rent : 0;
        if (v.balance !== null) setBalance(s, account.id, (v.negative ? -v.balance : v.balance) - rentDue, today);
        if (v.tagesgeld !== null && v.tagesgeld !== saved) {
          const id = spar?.id || saveAccount(s, { name: 'Tagesgeld', type: 'spar' }).id;
          setBalance(s, id, v.tagesgeld, today);
        }
        s.settings.onboarded = true;
      });
    }
  });
}

/** Umzug von der alten App oder einem anderen Gerät. */
export function openMove() {
  const sheet = openSheet({
    title: 'Daten mitnehmen',
    content: h('div', null,
      h('p', { text: 'Hol dein Backup als Datei oder als kopierten Text. Vor dem Übernehmen siehst du, was drin ist.' }),
      restoreButton((state) => { sheet.close(); adopt(state); markOnboarded(); })),
    buttons: [{ label: 'Schließen', onClick: (s) => s.close() }]
  });
}

const DROPPED_LABELS = { notes: 'Notizen', reminders: 'Erinnerungen', events: 'Termine', contacts: 'Kontakte' };

export function showMigrationReport(report = {}) {
  const lines = [
    `${report.entries || 0} Buchungen übernommen`,
    report.recurring ? `${report.recurring} Fixkosten übernommen` : null,
    report.extras ? `${report.extras} Zusatzeinnahmen übernommen` : null,
    report.photos ? `${report.photos} Bonfotos übernommen` : null,
    report.skipped ? `${report.skipped} Einträge ohne gültigen Betrag übersprungen` : null
  ].filter(Boolean);
  const dropped = Object.entries(report.dropped || {}).filter(([, n]) => n > 0)
    .map(([name, n]) => `${DROPPED_LABELS[name] || name}: ${n}`);
  if (dropped.length) lines.push(`Nicht mehr Teil der App (${dropped.join(', ')})`);
  lines.push(...(report.notes || []));
  openSheet({
    title: 'Deine Daten sind übernommen',
    content: h('div', null,
      h('p', { text: 'Die alten Daten bleiben unverändert auf dem Gerät liegen. Prüf kurz, ob Kontostände und Fixkosten stimmen.' }),
      h('ul', null, lines.map((l) => h('li', { text: l })))),
    buttons: [{ label: 'Alles klar', kind: 'primary', onClick: (s) => s.close() }],
    onClose: markOnboarded
  });
}
