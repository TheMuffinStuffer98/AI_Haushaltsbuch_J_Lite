// Mehr: Dein Geld, Analyse, Konten, Gemeinsames, Projekte, Kategorien, Einstellungen.
import { h } from './dom.js';
import { app, money, run } from './ctx.js';
import * as calc from '../core/calc.js';
import { START_LAST_WORKDAY } from '../core/dates.js';
import { confirmDialog, toast } from './sheet.js';
import { formSheet, FieldError, toggle, selectEl, wrapField } from './form.js';
import {
  card, cardHead, row, rows, empty, meter, button, accountOptions, payOptions, accountIcon, amountClass, percent, longDate, shortDate, stat, activePeople
} from './common.js';
import {
  saveAccount, setBalance, deleteAccount,saveCategory, deleteCategory, saveProject, deleteProject, savePerson, deletePerson, settle
} from '../core/actions.js';
import { dataView } from './data.js';
import { analysis } from './analysis.js';
import { flowView } from './flow.js';
import { ocrReady, loadOcr } from './offline.js';

const ACCOUNT_TYPES = [['giro', 'Girokonto'], ['spar', 'Tagesgeld / Sparkonto'], ['depot', 'Depot'], ['kredit', 'Kreditkarte']];

export const PAGES = {
  geldfluss: ['Geldfluss', flowView],
  analyse: ['Analyse', analysis],
  gemeinsam: ['Gemeinsame Kosten', sharedView],
  projekte: ['Projekte', projectsView],
  kategorien: ['Kategorien', categoriesView],
  einstellungen: ['Einstellungen', settingsView],
  daten: ['Daten & Backup', dataView],
  konten: ['Konten & Karten', accountsView] // erreichbar über "Dein Geld"
};

export function more(sub) {
  if (PAGES[sub]) return PAGES[sub][1]();
  const icons = { geldfluss: '🌊', analyse: '📊', gemeinsam: '👥', projekte: '📦', kategorien: '🏷️', einstellungen: '⚙️', daten: '💾' };
  return [
    moneyCard(),
    peopleCard(),
    h('section', { class: 'card', 'aria-label': 'Weitere Bereiche' },
      rows(Object.entries(icons).map(([id, lead]) => row({ lead, title: PAGES[id][0], href: `#/mehr/${id}` }))))
  ];
}

/* Alles Geld nach Alltag, Erspartem und Depot, darunter die Summe */
function moneyCard() {
  const { state, today } = app;
  const item = (acc) => {
    if (acc.type === 'kredit') {
      const status = calc.cardStatus(state, acc, today);
      return row({
        lead: accountIcon(acc.type), title: acc.name,
        sub: status.byMonth.length
          ? status.byMonth.map((m) => `${money(m.amount)} am ${shortDate(m.date)}`).join(', ')
          : 'Nichts offen',
        end: money(status.open), endSub: 'offen', onClick: () => openAccount(acc)
      });
    }
    const balance = calc.accountBalance(state, acc, today);
    const unknown = balance === null;
    const real = unknown ? null : calc.realAvailable(state, acc, today);
    return row({
      lead: accountIcon(acc.type),
      title: acc.name,
      sub: unknown ? 'Tippe, um den Stand einzutragen' : null,
      end: unknown ? 'Kein Stand' : money(balance),
      endSub: !unknown && real !== balance ? `${money(real)} nach Karte` : null,
      endClass: unknown ? 'muted' : amountClass(balance),
      onClick: () => openAccount(acc)
    });
  };
  const active = state.accounts.filter((a) => !a.archived);
  const group = (title, list) => (list.length ? [h('h3', { text: title }), rows(list)] : null);
  const of = (...types) => active.filter((a) => types.includes(a.type)).map(item);
  // Ohne Tagesgeld-Stand sind Gespartes und Rücklagen nur im Plan geführt: dann auch hier zeigen.
  const pots = calc.pots(state, today);
  const pot = (lead, title, value) => row({ lead, title, end: money(value), endClass: amountClass(value), href: '#/plan/ziele' });
  const { total } = calc.wealth(state, today);
  return card(cardHead('Dein Geld', 'Konten verwalten', () => { location.hash = '#/mehr/konten'; }),
    group('Alltag', of('giro', 'bar', 'kredit')),
    group('Erspartes', of('spar')),
    group('Depot', of('depot')),
    group('Zurückgelegt', pots.linked ? [] : [pot('🎯', 'Gespart', pots.savings), pot('🛟', 'Rücklagen', pots.reserve)]),
    h('ul', { class: 'calc' }, h('li', { class: 'total' }, h('span', null, 'Gesamt'), h('b', { class: amountClass(total), text: money(total) }))),
    active.some((a) => a.type !== 'kredit' && calc.accountBalance(state, a, today) === null)
      ? h('p', { class: 'hint', text: 'Konten ohne Stand zählen nicht mit.' }) : null);
}

function peopleCard() {
  if (!activePeople().length) return null;
  return card(cardHead('Gemeinsam', 'Details', () => { location.hash = '#/mehr/gemeinsam'; }),
    rows(activePeople().map((p) => {
      const bal = calc.personBalance(app.state, p.id);
      return row({
        lead: '👥', title: p.name,
        sub: bal > 0 ? 'schuldet dir' : bal < 0 ? 'bekommt von dir' : 'ausgeglichen',
        end: money(Math.abs(bal)), onClick: () => openSettle(p)
      });
    })));
}

/* Löschen mit Rückfrage; Fehler aus dem Kern erscheinen im Sheet. */
const deleteButton = (name, text, action) => ({
  label: 'Löschen', kind: 'danger', onClick: async (sheet) => {
    if (!await confirmDialog({ title: `„${name}“ löschen?`, text, ok: 'Löschen', danger: true })) return;
    try { run(action); sheet.close(); } catch (err) { sheet.setError(err.message); }
  }
});

/* Konten & Karten */
function accountsView() {
  const { state, today } = app;
  const item = (a) => {
    const isCard = a.type === 'kredit';
    const value = isCard ? calc.cardStatus(state, a, today).open : calc.accountBalance(state, a, today);
    return row({
      lead: accountIcon(a.type),
      title: a.name,
      sub: [ACCOUNT_TYPES.find(([t]) => t === a.type)?.[1] || 'Bargeld',a.archived ? 'ausgeblendet' : null].filter(Boolean).join(' · '),
      end: value === null || value === undefined ? 'Kein Stand' : money(value),
      endSub: isCard ? 'offen' : null,
      endClass: !isCard && value !== null ? amountClass(value) : '',
      onClick: () => openAccount(a)
    });
  };
  return [card('Deine Konten', rows(state.accounts.map(item))), button('Konto oder Karte anlegen', () => openAccount(), 'primary block')];
}

export function openAccount(acc = null) {
  const giro = app.state.accounts.find((a) => a.type === 'giro');
  const isCard = (v) => v.type === 'kredit';
  const notCard = (v) => v.type !== 'kredit';
  const locked = acc?.id === 'bar';
  const current = acc ? calc.accountBalance(app.state, acc, app.today) : null;
  const amount = current === null ? null : Math.abs(current);
  const isDepot = (v) => v.type === 'depot';
  formSheet({
    title: acc ? 'Konto bearbeiten' : 'Neues Konto',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: acc?.name, required: true, maxlength: 40 },
      { key: 'type', label: 'Art', type: 'select', value: acc?.type || 'giro', options: locked ? [['bar', 'Bargeld']] : ACCOUNT_TYPES },
      { key: 'balance', label: 'Aktueller Kontostand', type: 'money', value: amount,
        show: (v) => notCard(v) && !isDepot(v), hint: 'Was heute wirklich da ist. Leer lassen, wenn du keinen Stand führen willst.' },
      { key: 'worth', label: 'Aktueller Depotwert', type: 'money', value: amount,
        show: isDepot, hint: 'Kursänderungen werden nicht automatisch übernommen. Den Wert gelegentlich aktualisieren.' },
      // Erspartes ist nie im Minus. Nur ein schon vorhandenes Minus bleibt sichtbar.
      { key: 'negative', type: 'check', label: 'Der Stand ist im Minus', value: (current ?? 0) < 0,
        show: (v) => v.type === 'giro' || v.type === 'bar' || (notCard(v) && current < 0) },
      { key: 'cut', label: 'Abrechnung ab Tag', type: 'int', range: [1, 31], value: String(acc?.cut ?? 1), show: isCard,
        hint: 'Umsätze ab diesem Tag zählen zum nächsten Monat.' },
      { key: 'offset', label: 'Abbuchung', type: 'select', value: String(acc?.offset ?? 1), show: isCard,
        options: [['0', 'im selben Monat'], ['1', 'im Folgemonat'], ['2', 'zwei Monate später'], ['3', 'drei Monate später']] },
      { key: 'debitDay', label: 'Abbuchungstag', type: 'int', range: [1, 28], value: String(acc?.debitDay ?? 28), show: isCard },
      { key: 'debitAccount', label: 'Abgebucht von', type: 'select', show: isCard,
        options: payOptions(acc?.debitAccount).filter(([id]) => app.state.accounts.find((a) => a.id === id)?.type !== 'kredit'),
        value: acc?.debitAccount || giro?.id },
      ...(acc && !locked ? [{ key: 'archived', type: 'check', label: 'Ausblenden', value: acc.archived }] : [])
    ],
    extra: acc && !locked ? [deleteButton(acc.name, 'Hat das Konto Buchungen, wird es nur ausgeblendet.', (s) => deleteAccount(s, acc.id))] : [],
    submit: (v) => {
      const data = { ...(acc || {}), name: v.name, type: v.type, archived: v.archived || false };
      if (v.type === 'kredit') {
        Object.assign(data, { opening: null, openingDate: null, cut: v.cut || 1, offset: Number(v.offset), debitDay: v.debitDay || 28, debitAccount: v.debitAccount });
      }
      const entered = (v.type === 'depot' ? v.worth : v.balance) ?? null;
      const target = v.type === 'kredit' || entered === null ? null : v.negative ? -entered : entered;
      if (v.type !== 'kredit' && target === null) Object.assign(data, { opening: null, openingDate: null });
      run((s) => {
        const saved = saveAccount(s, data);
        // Unverändert lassen, wenn niemand den Stand angefasst hat.
        if (target !== null && target !== current) setBalance(s, saved.id, target, app.today);
      });
    }
  });
}

/* Gemeinsame Kosten */
function sharedView() {
  const { state } = app;
  const people = activePeople();
  if (!people.length) {
    return [empty('Noch keine Person', 'Nach dem Anlegen lassen sich Ausgaben beim Erfassen als „Gemeinsam bezahlt“ aufteilen. Die Daten bleiben auf diesem Gerät.', 'Person anlegen', () => openPerson())];
  }
  return [
    ...people.map((p) => {
      const bal = calc.personBalance(state, p.id);
      return card(p.name,
        h('p', { class: 'mid', text: money(Math.abs(bal)) }),
        h('p', { class: 'muted', text: bal > 0 ? `${p.name} schuldet dir` : bal < 0 ? `Du schuldest ${p.name}` : 'Ihr seid ausgeglichen' }),
        h('p', { class: 'small muted', text: `Standard: du ${p.defaultMyPct} %, ${p.name} ${100 - p.defaultMyPct} %` }),
        h('div', { class: 'btnrow' },
          button('Ausgleichen', () => openSettle(p), 'primary'),
          button('Buchungen', () => { Object.assign(app.view, { filter: 'shared', query: '' }); location.hash = '#/buchungen'; }),
          button('Bearbeiten', () => openPerson(p))));
    }),
    button('Person anlegen', () => openPerson(), 'block')
  ];
}

function openPerson(person = null) {
  formSheet({
    title: person ? 'Person bearbeiten' : 'Neue Person',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: person?.name, required: true, maxlength: 40 },
      { key: 'defaultMyPct', label: 'Mein Anteil normalerweise (Prozent)', type: 'int', range: [0, 100], value: String(person?.defaultMyPct ?? 50), required: true }
    ],
    extra: person ? [deleteButton(person.name, 'Das geht erst, wenn nichts mehr offen ist. Alte Buchungen bleiben erhalten.', (s) => deletePerson(s, person.id))] : [],
    submit: (v) => { run((s) => savePerson(s, { ...(person || {}), name: v.name, defaultMyPct: v.defaultMyPct ?? 50 })); }
  });
}

export function openSettle(person) {
  const bal = calc.personBalance(app.state, person.id);
  formSheet({
    title: `Ausgleichen mit ${person.name}`,
    intro: bal ? `Offen: ${money(Math.abs(bal))}, ${bal > 0 ? `${person.name} schuldet dir` : `du schuldest ${person.name}`}.` : 'Gerade ist nichts offen.',
    fields: [
      { key: 'direction', type: 'seg', label: 'Richtung', value: bal < 0 ? 'out' : 'in', options: [['in', 'Ich bekomme Geld'], ['out', 'Ich zahle']] },
      { key: 'amount', label: 'Betrag in Euro', type: 'money', value: Math.abs(bal) || null, required: true, positive: true },
      { key: 'date', label: 'Datum', type: 'date', value: app.today, required: true },
      { key: 'accountId', label: 'Konto', type: 'select', options: payOptions(), value: app.state.settings.defaultAccount }
    ],
    saveLabel: 'Ausgleichen',
    submit: (v) => {
      run((s) => settle(s, person.id, { direction: v.direction, amount: v.amount, date: v.date, accountId: v.accountId }, app.today));
      toast('Ausgleich gebucht.', { ms: 2500 });
    }
  });
}

/* Projekte */
function projectsView() {
  const { state } = app;
  if (!state.projects.length) {
    return [empty('Noch kein Projekt', 'Sammle alle Ausgaben für etwas Bestimmtes, zum Beispiel „Umzug“, mit eigenem Budget.', 'Projekt anlegen', () => openProject())];
  }
  const item = (p) => {
    const st = calc.projectStatus(state, p, app.today);
    const spent = st.spent || 0;
    const left = p.budget ? p.budget - spent : null;
    return card(`${p.icon} ${p.name}`,
      h('div', { class: 'stats' },
        stat('Ausgegeben', money(spent)),
        p.budget ? stat('Budget', money(p.budget)) : null,
        p.budget ? stat(left < 0 ? 'Drüber' : 'Übrig', money(Math.abs(left)), left < 0 ? 'neg' : '') : null),
      p.budget ? meter(spent / p.budget, `${percent(spent / p.budget)} vom Budget`) : null,
      p.closed || p.start || p.end ? h('p', { class: 'small muted', text: [p.closed ? 'Abgeschlossen' : null, p.start ? `ab ${longDate(p.start)}` : null, p.end ? `bis ${longDate(p.end)}` : null].filter(Boolean).join(' · ') }) : null,
      h('div', { class: 'btnrow' },
        button('Buchungen', () => { Object.assign(app.view, { filter: `pro:${p.id}`, query: '', bookingsMonth: null }); location.hash = '#/buchungen'; }),
        button('Bearbeiten', () => openProject(p))));
  };
  return [...[...state.projects].sort((a, b) => Number(a.closed) - Number(b.closed)).map(item), button('Projekt anlegen', () => openProject(), 'primary block')];
}

function openProject(project = null) {
  formSheet({
    title: project ? 'Projekt bearbeiten' : 'Neues Projekt',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: project?.name, required: true, maxlength: 60, placeholder: 'Umzug' },
      { key: 'icon', label: 'Emoji', type: 'emoji', value: project?.icon || '📦', required: true, maxlength: 8 },
      { key: 'budget', label: 'Budget in Euro', type: 'money', value: project?.budget || null },
      { key: 'start', label: 'Start (optional)', type: 'date', value: project?.start },
      { key: 'end', label: 'Ende (optional)', type: 'date', value: project?.end },
      ...(project ? [{ key: 'closed', type: 'check', label: 'Abgeschlossen', value: project.closed }] : [])
    ],
    extra: project ? [deleteButton(project.name, 'Die Buchungen bleiben erhalten.', (s) => deleteProject(s, project.id))] : [],
    submit: (v) => {
      if (v.start && v.end && v.end < v.start) throw new FieldError('end', 'Liegt vor dem Start.');
      run((s) => saveProject(s, { ...(project || {}), ...v, budget: v.budget || 0, closed: v.closed || false }));
    }
  });
}

/* Kategorien */
const GROUPS = [['fix', 'Fixkosten'], ['bedarf', 'Bedarf'], ['wunsch', 'Wunsch']];

function categoriesView() {
  const item = (c) => row({
    lead: c.icon, title: c.name,
    sub: [c.kind === 'expense' ? GROUPS.find(([g]) => g === c.group)?.[1] : null, c.archived ? 'ausgeblendet' : null].filter(Boolean).join(' · '),
    onClick: () => openCategory(c)
  });
  const list = (kind, title) => card(title, rows(app.state.categories.filter((c) => c.kind === kind)
    .sort((a, b) => Number(a.archived) - Number(b.archived)).map(item)));
  return [list('expense', 'Ausgaben'), list('income', 'Einnahmen'), button('Neue Kategorie', () => openCategory(), 'primary block')];
}

function openCategory(cat = null) {
  formSheet({
    title: cat ? 'Kategorie bearbeiten' : 'Neue Kategorie',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: cat?.name, required: true, maxlength: 40 },
      { key: 'icon', label: 'Emoji', type: 'emoji', value: cat?.icon || '🏷️', required: true, maxlength: 8 },
      ...(cat ? [] : [{ key: 'kind', type: 'seg', label: 'Art', value: 'expense', options: [['expense', 'Ausgabe'], ['income', 'Einnahme']] }]),
      { key: 'group', type: 'seg', label: 'Gruppe', value: cat?.group || 'wunsch', options: GROUPS, show: (v) => (cat?.kind || v.kind) === 'expense',
        hint: 'Wird für 50/30/20 und den Notgroschen gebraucht.' },
      ...(cat ? [{ key: 'archived', type: 'check', label: 'Ausblenden', value: cat.archived }] : [])
    ],
    extra: cat ? [deleteButton(cat.name, 'Hat die Kategorie Buchungen, wird sie nur ausgeblendet.', (s) => deleteCategory(s, cat.id))] : [],
    submit: (v) => {
      const kind = cat?.kind || v.kind;
      const data = { ...(cat || {}), name: v.name, icon: v.icon, kind, archived: v.archived || false };
      if (kind === 'expense') data.group = v.group;
      else delete data.group;
      run((s) => saveCategory(s, data));
    }
  });
}

/* Einstellungen */
function settingsView() {
  const s = app.state.settings;
  const set = (patch) => run((st) => { Object.assign(st.settings, patch); });
  const select = (label, key, options, parse = (v) => v) => {
    const id = `set-${key}`;
    const el = selectEl(options.map(([v, t]) => [String(v), t]), String(s[key]), { id, onChange: () => set({ [key]: parse(el.value) }) });
    return wrapField(label, el, { id }).el;
  };
  const days = [...Array.from({ length: 28 }, (_, i) => [i + 1, `am ${i + 1}.`]), [START_LAST_WORKDAY, 'am letzten Werktag des Vormonats']];
  const payAccounts = payOptions(s.defaultAccount);
  return [
    card('Budgetmonat',
      select('Der Monat beginnt', 'startDay', days, (v) => (v === START_LAST_WORKDAY ? v : Number(v))),
      h('p', { class: 'hint', text: 'Am besten der Tag des Gehaltseingangs. Ab dem 16. zählt der Zeitraum zum Folgemonat.' })),
    card('Erfassen',
      select('Standardkonto', 'defaultAccount', payAccounts),
      select('Bargeld abheben von', 'withdrawAccount', payOptions(s.withdrawAccount).filter(([id]) => id !== 'bar')),
      toggle('Mikrofonknopf anzeigen', s.voice, (on) => set({ voice: on })).el,
      h('p', { class: 'hint', text: window.webkitSpeechRecognition ? 'Zeigt einen eigenen Mikrofonknopf beim Erfassen. Die Aufnahme kann zur Erkennung an Apple gesendet werden. Das Diktat über die Tastatur funktioniert immer.' : 'Dieser Browser bietet keinen eigenen Mikrofonknopf. Das Diktat über die Tastatur funktioniert trotzdem.' })),
    offlineCard(),
    card('Anzeige',
      select('Farbschema', 'theme', [['dark', 'Dunkel'], ['light', 'Hell'], ['auto', 'Wie das System']]),
      toggle('Beträge verbergen', s.hideAmounts, (on) => set({ hideAmounts: on })).el),
    card('Notgroschen',
      select('Ziel', 'essentialsMonths', [1, 2, 3, 4, 5, 6, 9, 12].map((n) => [n, `${n} ${n === 1 ? 'Monat' : 'Monate'} notwendige Ausgaben`]), Number))
  ];
}

function offlineCard() {
  const READY = 'Bereit. Bons lassen sich auch ohne Netz auslesen.';
  const status = h('p', { class: 'hint', 'aria-live': 'polite', text: ocrReady() ? READY : 'Noch nicht offline verfügbar. Dafür werden einmalig einige MB geladen.' });
  const load = button(ocrReady() ? 'Erneut laden' : 'Für offline laden', async () => {
    load.disabled = true;
    status.textContent = 'Lädt …';
    try {
      status.textContent = await loadOcr() ? READY : 'Geladen, aber noch nicht dauerhaft gespeichert. Öffne die App neu und versuch es noch einmal.';
    } catch (err) {
      status.textContent = `Das hat nicht geklappt. ${err.message}`;
    } finally {
      load.disabled = false;
    }
  });
  return card('Bonerkennung', status, load);
}
