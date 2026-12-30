import { addDays, diffDays, periodLabel, periodOf, shiftPeriod } from './dates.js';
import { fmt } from './money.js';
import {
  accountBalance, balanceOpenSince, cardStatus, categoryStatus, goalStatus, personBalance, planFor, pots,
  realAvailable, suggestedReserve, summary, txOfPeriod, upcoming, weekly, budgetAmount,
} from './calc.js';

const ORDER = { bad: 0, warn: 1, info: 2, good: 3 };
const dayLabel = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}.`;
const percent = (x) => `${Math.round(x * 100)} %`;

/** Hinweise, nach Wichtigkeit sortiert. */
export function insights(state, today) {
  const out = [];
  const add = (id, level, title, text, link) => out.push({ id, level, title, text, link });
  const startDay = state.settings.startDay;
  const key = periodOf(today, startDay);
  const month = summary(state, key, today);

  // Budget insgesamt
  if (month.income > 0 && month.free < 0) {
    add('budget-over', 'bad', 'Budget überschritten', `Du liegst ${fmt(-month.free)} über dem, was diesen Monat verfügbar ist.`, '#/plan/budget');
  } else if (month.income > 0 && month.forecastFree !== null && month.forecastFree < 0) {
    add('budget-pace', 'warn', 'Tempo zu hoch', `Bei diesem Tempo fehlen am Monatsende etwa ${fmt(-month.forecastFree)}.`, '#/plan/budget');
  }

  // Kategorien
  const rows = categoryStatus(state, key);
  for (const row of rows) {
    if (row.budget <= 0) continue;
    const { name, id } = row.category;
    if (row.ratio > 1) {
      add(`cat-over-${id}`, 'warn', `${name} über Budget`, `${fmt(row.spent)} von ${fmt(row.budget)} ausgegeben.`, '#/plan/budget');
    } else if (row.ratio >= 0.8) {
      add(`cat-near-${id}`, 'info', `${name} fast ausgeschöpft`, `${percent(row.ratio)} des Budgets sind verbraucht.`, '#/plan/budget');
    }
  }

  // Fällige Fixkosten in den nächsten 7 Tagen, je Konto auf Deckung geprüft
  const due = upcoming(state, today, addDays(today, 6))
    .filter((u) => u.recurring.type === 'expense' && (u.recurring.split?.paidBy ?? 'me') === 'me');
  if (due.length) {
    const total = due.reduce((s, u) => s + u.amount, 0);
    const perAccount = new Map();
    for (const u of due) perAccount.set(u.recurring.accountId, (perAccount.get(u.recurring.accountId) ?? 0) + u.amount);
    let known = true;
    let short = 0;
    for (const [accountId, amount] of perAccount) {
      const balance = accountBalance(state, accountId, today);
      if (balance === null) known = false;
      else short += Math.max(0, amount - realAvailable(state, accountId, today));
    }
    const list = `${fmt(total)} in den nächsten 7 Tagen (zuerst ${due[0].recurring.name} am ${dayLabel(due[0].date)}).`;
    if (short > 0) add('due-soon', 'bad', 'Fixkosten nicht gedeckt', `${list} Es fehlen ${fmt(short)}.`, '#/plan/fixkosten');
    else add('due-soon', 'info', 'Fixkosten fällig', known ? `${list} Das ist gedeckt.` : list, '#/plan/fixkosten');
  }

  // Auffällig hohe Kategorien gegenüber den letzten 3 Perioden
  const previous = [1, 2, 3].map((i) => txOfPeriod(state, shiftPeriod(key, -i))).filter((items) => items.length);
  if (previous.length) {
    for (const row of rows) {
      const { id, name } = row.category;
      const average = previous.reduce((s, items) => s + items.filter((t) => t.categoryId === id).reduce((a, t) => a + budgetAmount(t), 0), 0) / previous.length;
      if (average > 0 && row.spent > average * 1.3 && row.spent - average >= 2000) {
        add(`cat-high-${id}`, 'info', `${name} höher als sonst`, `${fmt(row.spent)} statt im Schnitt ${fmt(Math.round(average))}.`, '#/analyse');
      }
    }
  }

  const needed = suggestedReserve(state, today);
  if (needed > planFor(state, key).reserve) {
    add('reserve-rate', 'warn', 'Jahreskosten nicht abgedeckt', `Für unregelmäßige Kosten solltest du ${fmt(needed)} im Monat zurücklegen.`, '#/plan/budget');
  }

  const pot = pots(state, today);
  if (pot.emergencyTarget > 0 && pot.reserve < pot.emergencyTarget) {
    add('emergency', 'info', 'Notgroschen unter Ziel', `${fmt(Math.max(0, pot.reserve))} von ${fmt(pot.emergencyTarget)} erreicht.`, '#/analyse');
  }

  if (month.fixedRatio !== null && month.fixedRatio > 0.5) {
    add('fixed-ratio', 'warn', 'Hohe Fixkostenquote', `${percent(month.fixedRatio)} deiner Einnahmen sind fest verplant.`, '#/plan/fixkosten');
  }

  // Sparquote der letzten abgeschlossenen Periode
  const lastKey = shiftPeriod(key, -1);
  const last = summary(state, lastKey, today);
  if (last.savingsRate !== null && txOfPeriod(state, lastKey).some((t) => t.type === 'expense')) {
    if (last.savingsRate >= 0.2) add('savings-rate', 'good', 'Gute Sparquote', `Im ${periodLabel(lastKey)} hast du ${percent(last.savingsRate)} nicht ausgegeben.`, '#/analyse');
    else if (last.savingsRate < 0.05) add('savings-rate', 'info', 'Kaum etwas übrig', `Im ${periodLabel(lastKey)} blieben nur ${percent(last.savingsRate)} übrig.`, '#/analyse');
  }

  for (const card of state.accounts.filter((a) => a.type === 'kredit')) {
    const open = cardStatus(state, card, today).open;
    const balance = accountBalance(state, card.debitAccount, today);
    if (balance !== null && open > 0 && open > balance) {
      add(`card-${card.id}`, 'bad', `${card.name}: Konto reicht nicht`, `Offen sind ${fmt(open)}, auf dem Konto liegen ${fmt(balance)}.`, '#/mehr/konten');
    }
  }

  const horizon = addDays(today, 30);
  for (const r of state.recurring) {
    if (!r.paused && r.cancelBy && r.cancelBy >= today && r.cancelBy <= horizon) {
      add(`cancel-${r.id}`, 'warn', 'Kündigungsfrist', `${r.name} bis ${dayLabel(r.cancelBy)} kündigen, falls du es nicht behalten willst.`, '#/plan/fixkosten');
    }
  }

  for (const goal of state.goals) {
    const status = goalStatus(state, goal, today);
    if (status.late) add(`goal-${goal.id}`, 'warn', `Ziel „${goal.name}“ im Verzug`, `Es fehlen noch ${fmt(status.left)}.`, '#/plan/ziele');
  }

  for (const person of state.people) {
    const balance = personBalance(state, person.id);
    const since = balance ? balanceOpenSince(state, person.id) : null;
    if (since && diffDays(since, today) > 30) {
      const text = balance > 0 ? `${person.name} schuldet dir ${fmt(balance)}.` : `Du schuldest ${person.name} ${fmt(-balance)}.`;
      add(`person-${person.id}`, 'info', 'Offener Ausgleich', text, '#/mehr/gemeinsam');
    }
  }

  const seen = new Map();
  const recent = addDays(today, -60);
  for (const t of state.tx) {
    if (t.type !== 'expense' || t.recurringId || !t.payee.trim() || t.date < recent) continue;
    const signature = `${t.date}|${t.amount}|${t.payee.trim().toLowerCase()}`;
    if (seen.get(signature) === 1) {
      add(`double-${t.id}`, 'warn', 'Doppelt gebucht?', `${t.payee}: ${fmt(t.amount)} steht am ${dayLabel(t.date)} mehrfach drin.`, '#/buchungen');
    }
    seen.set(signature, (seen.get(signature) ?? 0) + 1);
  }

  const lastBackup = state.settings.lastBackup?.slice(0, 10) ?? state.createdAt;
  if (state.tx.length && diffDays(lastBackup, today) > 30) {
    add('backup', 'warn', 'Zeit für ein Backup', state.settings.lastBackup ? 'Dein letztes Backup ist älter als 30 Tage.' : 'Du hast noch kein Backup angelegt.', '#/mehr/daten');
  }

  const week = weekly(state, today);
  if (week.streak >= 2) {
    add('streak', 'good', 'Gute Serie', `${week.streak} Wochen in Folge unter deinem Wochenbudget.`, '#/analyse');
  }

  return out.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
