// Fixkosten, Abos und regelmäßige Einnahmen bearbeiten.
import { app, run } from './ctx.js';
import { confirmDialog, toast } from './sheet.js';
import { formSheet, FieldError } from './form.js';
import { accountOptions, payOptions, firstSaving, categoryOptions, fundOptions, activeAccounts, intervalLabel, byId, longDate } from './common.js';
import { saveRecurring, deleteRecurring, skipNext, materialize } from '../core/actions.js';
import { addDays, START_LAST_WORKDAY } from '../core/dates.js';

export const RULE_LABEL = { lastWorkday: 'Letzter Werktag', firstWorkday: 'Erster Werktag', lastDay: 'Letzter Tag' };
const monthEnd = (rule) => rule === 'lastWorkday' || rule === 'lastDay';

export function openRecurring(rec = null, preset = {}) {
  const { state, today } = app;
  const r = rec || preset;
  const split = r.split || null;
  const partner = split ? Object.keys(split.pct).find((k) => k !== 'me') : '';
  const people = state.people.filter((p) => !p.archived || p.id === partner);
  const isType =(...types) => (v) => types.includes(v.type);
  const fallbackAccount = r.accountId || state.settings.defaultAccount;

  const fields = [
    { key: 'type', type: 'seg', label: 'Art', value: r.type || 'expense', options: [['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']] },
    { key: 'name', label: 'Name', type: 'text', value: r.name, required: true, maxlength: 60, placeholder: 'Miete, Netflix, Gehalt' },
    { key: 'amount', label: 'Betrag in Euro', type: 'money', value: r.amount, required: true, positive: true,
      hint: rec ? 'Ein neuer Betrag gilt nur für künftige Buchungen.' : null },
    { key: 'interval', label: 'Wie oft', type: 'select', value: String(r.interval || 1), options: [1, 2, 3, 6, 12].map((n) => [String(n), intervalLabel(n)]) },
    { key: 'rule', label: 'Tag im Monat', type: 'select', value: r.rule || '', options: [['', 'Immer am selben Tag'], ...Object.entries(RULE_LABEL).map(([id, text]) => [id, text])] },
    { key: 'opensMonth', type: 'check', label: 'Zählt als Geld für den nächsten Monat', value: !rec?.rule || state.settings.startDay === START_LAST_WORKDAY,
      show: (v) => v.type === 'income' && monthEnd(v.rule), hint: 'Der Budgetmonat beginnt dann mit dem letzten Werktag des Vormonats.' },
    { key: 'start', label: 'Ab wann', type: 'date', value: rec ? r.start : r.start ?? today, hint: 'Erster Termin. Ohne Datum wird nichts automatisch gebucht.' },
    { key: 'end', label: 'Letzter Termin (optional)', type: 'date', value: r.end },
    { key: 'accountId', label: 'Konto', type: 'select', options: payOptions(r.type === 'transfer' ? null : r.accountId), value: fallbackAccount,
      show: isType('expense', 'income') },
    { key: 'fromId', label: 'Von Konto', type: 'select', options: accountOptions(r.accountId), value: fallbackAccount, show: isType('transfer') },
    { key: 'toAccountId', label: 'Auf Konto', type: 'select', options: accountOptions(r.toAccountId),
      value: r.toAccountId || (firstSaving('spar', fallbackAccount) || activeAccounts().find((a) => a.id !== fallbackAccount))?.id, show: isType('transfer') },
    { key: 'expenseCat', label: 'Kategorie', type: 'select', options: categoryOptions('expense', r.categoryId), value: r.categoryId, show: isType('expense') },
    { key: 'incomeCat', label: 'Kategorie', type: 'select', options: categoryOptions('income', r.categoryId), value: r.categoryId, show: isType('income') },
    { key: 'fund', label: 'Aus welchem Topf?', type: 'select', options: fundOptions(r.fund), value: r.fund || 'month', show: isType('expense'),
      hint: 'Aus Rücklagen heißt: zählt nicht gegen das Monatsbudget.' },
    { key: 'cancelBy', label: 'Kündigen bis (optional)', type: 'date', value: r.cancelBy, show: isType('expense'), hint: 'Erinnerung 30 Tage vorher.' },
    ...(people.length ? [
      { key: 'partner', label: 'Teilen mit', type: 'select', value: partner, options: [['', 'Nicht teilen'], ...people.map((p) => [p.id, p.name])], show: isType('expense') },
      { key: 'myPct', label: 'Mein Anteil in Prozent', type: 'int', range: [0, 100],
        value: split ? String(Math.round(split.pct.me)) : String(people[0].defaultMyPct), show: (v) => v.type === 'expense' && v.partner !== '' },
      { key: 'paidBy', label: 'Wer zahlt?', type: 'select', value: split?.paidBy === 'me' || !split ? 'me' : 'other',
        options: [['me', 'Ich'], ['other', 'Die andere Person']], show: (v) => v.type === 'expense' && v.partner !== '' }
    ] : []),
    { key: 'note', label: 'Notiz', type: 'text', value: r.note },
    { key: 'paused', type: 'check', label: 'Pausiert', value: r.paused, hint: 'Pausierte Einträge buchen nichts.' },
    ...(!rec ? [{ key: 'backfill', type: 'check', label: 'Vergangene Termine nachbuchen', value: false }] : [])
  ];

  const extra = [];
  if (rec) {
    extra.push({
      label: 'Löschen', kind: 'danger', onClick: async (sheet) => {
        if (!await confirmDialog({ title: `„${rec.name}“ löschen?`, text: 'Bereits gebuchte Termine bleiben erhalten.', ok: 'Löschen', danger: true })) return;
        run((s) => deleteRecurring(s, rec.id));
        sheet.close();
      }
    });
    if (rec.start && !rec.paused) {
      extra.push({
        label: 'Nächsten Termin auslassen', onClick: async (sheet) => {
          if (!await confirmDialog({ title: 'Termin auslassen?', text: 'Der nächste Termin wird einmal nicht gebucht.', ok: 'Auslassen' })) return;
          try {
            const skipped = run((s) => skipNext(s, rec.id));
            sheet.close();
            toast(`Termin am ${longDate(skipped)} wird ausgelassen.`);
          } catch (err) { sheet.setError(err.message); }
        }
      });
    }
  }

  formSheet({
    title: rec ? 'Regelmäßige Buchung' : 'Neue regelmäßige Buchung',
    intro: rec?.bookedUntil ? `Zuletzt gebucht bis ${longDate(rec.bookedUntil)}.` : null,
    fields, extra,
    submit: (v) => {
      const accountId = v.type === 'transfer' ? v.fromId : v.accountId;
      if (v.type === 'transfer' && accountId === v.toAccountId) throw new FieldError('toAccountId', 'Bitte zwei verschiedene Konten wählen.');
      if (v.end && v.start && v.end < v.start) throw new FieldError('end', 'Liegt vor dem ersten Termin.');
      let nextSplit = null;
      if (v.type === 'expense' && v.partner && byId(state.people, v.partner)) {
        const myPct = v.myPct ?? 50;
        nextSplit = { paidBy: v.paidBy === 'me' ? 'me' : v.partner, pct: { me: myPct, [v.partner]: 100 - myPct } };
        // Aufteilungen mit mehreren Personen bleiben erhalten, solange nichts geändert wurde.
        if (split && v.partner === partner && myPct === Math.round(split.pct.me) && Object.keys(split.pct).length > 2) {
          nextSplit.pct = split.pct;
        }
      }
      const data = {
        ...(rec || {}),
        type: v.type,
        name: v.name,
        amount: v.amount,
        interval: Number(v.interval),
        rule: v.rule || null,
        start: v.start,
        end: v.end,
        accountId,
        toAccountId: v.type === 'transfer' ? v.toAccountId : null,
        categoryId: v.type === 'expense' ? v.expenseCat : v.type === 'income' ? v.incomeCat : null,
        fund: v.type === 'expense' ? v.fund : 'month',
        cancelBy: v.type === 'expense' ? v.cancelBy : null,
        split: nextSplit,
        note: v.note,
        paused: v.paused
      };
      if (!rec) data.bookedUntil = v.backfill ? null : addDays(today, -1);
      const opens = v.type === 'income' && monthEnd(v.rule) ? v.opensMonth : null;
      run((s) => {
        // Zuerst der Monatsbeginn, damit der laufende Monat nicht doppelt gebucht wird
        if (opens) s.settings.startDay = START_LAST_WORKDAY;
        else if (opens === false && s.settings.startDay === START_LAST_WORKDAY) s.settings.startDay = 1;
        saveRecurring(s, data, app.today); materialize(s, app.today); });
    }
  });
}
