// Mehr: Dein Geld, Analyse, Konten, Gemeinsames, Projekte, Kategorien, Einstellungen.
import { h } from './dom.js';
import { app, money, run } from './ctx.js';
import * as calc from '../core/calc.js';
import { confirmDialog, toast } from './sheet.js';
import { formSheet, FieldError, toggle, selectEl, wrapField } from './form.js';
import {
  card, cardHead, row, rows, empty, meter, button, accountOptions, amountClass, percent, longDate, shortDate, stat, activePeople
} from './common.js';
import {
  saveAccount, setBalance, deleteAccount,saveCategory, deleteCategory, saveProject, deleteProject, savePerson, deletePerson, settle
} from '../core/actions.js';
import { dataView } from './data.js';
import { analysis } from './analysis.js';
import { ocrReady, loadOcr } from './offline.js';

const ACCOUNT_TYPES = [['giro', 'Girokonto'], ['spar', 'Sparkonto'], ['kredit', 'Kreditkarte']];

export const PAGES = {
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
  const icons = { analyse: '📊', gemeinsam: '👥', projekte: '📦', kategorien: '🏷️', einstellungen: '⚙️', daten: '💾' };
  return [
    moneyCard(),
    peopleCard(),
    h('section', { class: 'card', 'aria-label': 'Weitere Bereiche' },
      rows(Object.entries(icons).map(([id, lead]) => row({ lead, title: PAGES[id][0], href: `#/mehr/${id}` }))))
  ];
}

/* Konten mit Stand, offene Karten, Gespartes und Rücklagen */
function moneyCard() {
  const { state, today } = app;
  const accounts = state.accounts.filter((a) => !a.archived).map((acc) => {
    if (acc.type === 'kredit') {
      const status = calc.cardStatus(state, acc, today);
      return row({
        lead: '💳', title: acc.name,
        sub: status.byMonth.length
          ? status.byMonth.map((m) => `${money(m.amount)} am ${shortDate(m.date)}`).join(', ')
          : 'Nichts offen',
        end: money(status.open), endSub: 'offen', onClick: () => openAccount(acc)
      });
    }
    const balance = calc.accountBalance(state, acc, today);
    const unknown = balance === null || balance === undefined;
    const real = unknown ? null : calc.realAvailable(state, acc, today);
    return row({
      lead: acc.type === 'bar' ? '💶' : acc.type === 'spar' ? '🐖' : '🏦',
      title: acc.name,
      sub: unknown ? 'Tippe, um den Stand einzutragen' : null,
      end: unknown ? 'Kein Stand' : money(balance),
      endSub: !unknown && real !== null && real !== balance ? `${money(real)} nach Karte` : null,
      endClass: unknown ? 'muted' : amountClass(balance),
      onClick: () => openAccount(acc)
    });
  });
  const pots = calc.pots(state, today);
  const pot = (lead, title, value) => row({ lead, title, end: money(value), endClass: amountClass(value), href: '#/plan/ziele' });
  return card(cardHead('Dein Geld', 'Konten verwalten', () => { location.hash = '#/mehr/konten'; }),
    rows([...accounts, pot('🎯', 'Gespart', pots.savings), pot('🛟', 'Rücklagen', pots.reserve)]));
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
      lead: isCard ? '💳' : a.type === 'bar' ? '💶' : a.type === 'spar' ? '🐖' : '🏦',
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
  formSheet({
    title: acc ? 'Konto bearbeiten' : 'Neues Konto',
    fields: [
      { key: 'name', label: 'Name', type: 'text', value: acc?.name, required: true, maxlength: 40 },
      { key: 'type', label: 'Art', type: 'select', value: acc?.type || 'giro', options: locked ? [['bar', 'Bargeld']] : ACCOUNT_TYPES },
      { key: 'balance', label: 'Aktueller Kontostand', type: 'money', value: current === null ? null : Math.abs(current),
        show: notCard, hint: 'Was heute wirklich da ist. Leer lassen, wenn du keinen Stand führen willst.' },
      { key: 'negative', type: 'check', label: 'Der Stand ist im Minus', value: (current ?? 0) < 0, show: notCard },
      { key: 'cut', label: 'Abrechnung ab Tag', type: 'int', range: [1, 31], value: String(acc?.cut ?? 1), show: isCard,
        hint: 'Umsätze ab diesem Tag zählen zum nächsten Monat.' },
      { key: 'offset', label: 'Abbuchung', type: 'select', value: String(acc?.offset ?? 1), show: isCard,
        options: [['0', 'im selben Monat'], ['1', 'im Folgemonat'], ['2', 'zwei Monate später'], ['3', 'drei Monate später']] },
      { key: 'debitDay', label: 'Abbuchungstag', type: 'int', range: [1, 28], value: String(acc?.debitDay ?? 28), show: isCard },
      { key: 'debitAccount', label: 'Abgebucht von', type: 'select', show: isCard,
        options: accountOptions(acc?.debitAccount).filter(([id]) => app.state.accounts.find((a) => a.id === id)?.type !== 'kredit'),
        value: acc?.debitAccount || giro?.id },
      ...(acc && !locked ? [{ key: 'archived', type: 'check', label: 'Ausblenden', value: acc.archived }] : [])
    ],
    extra: acc && !locked ? [deleteButton(acc.name, 'Hat das Konto Buchungen, wird es nur ausgeblendet.', (s) => deleteAccount(s, acc.id))] : [],
    submit: (v) => {
      const data = { ...(acc || {}), name: v.name, type: v.type, archived: v.archived || false };
      if (v.type === 'kredit') {
        Object.assign(data, { opening: null, openingDate: null, cut: v.cut || 1, offset: Number(v.offset), debitDay: v.debitDay || 28, debitAccount: v.debitAccount });
      }
      const target = v.type === 'kredit' || v.balance === null ? null : v.negative ? -v.balance : v.balance;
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
    return [empty('Noch keine Person', 'Leg an, mit wem du Kosten teilst. Beim Erfassen kannst du dann „Gemeinsam bezahlt“ wählen. Nur du siehst das.', 'Person anlegen', () => openPerson())];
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
      { key: 'accountId', label: 'Konto', type: 'select', options: accountOptions(), value: app.state.settings.defaultAccount }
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
  const days = Array.from({ length: 28 }, (_, i) => [i + 1, `am ${i + 1}.`]);
  const payAccounts = accountOptions(s.defaultAccount);
  return [
    card('Budgetmonat',
      select('Der Monat beginnt', 'startDay', days, Number),
      h('p', { class: 'hint', text: 'Stell hier deinen Gehaltstag ein. Ab dem 16. zählt der Zeitraum zum Folgemonat. Ändert sich dein Zahltag und liegt er ab dem 16., ändere zuerst den Monatsbeginn und dann den Zahltag beim Gehalt.' })),
    card('Erfassen',
      select('Standardkonto', 'defaultAccount', payAccounts),
      select('Bargeld abheben von', 'withdrawAccount', accountOptions(s.withdrawAccount).filter(([id]) => id !== 'bar')),
      toggle('Spracheingabe', s.voice, (on) => set({ voice: on })).el,
      h('p', { class: 'hint', text: window.webkitSpeechRecognition ? 'Safari kann den Ton zur Erkennung an Apple senden.' : 'Dieser Browser unterstützt keine Spracheingabe.' })),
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
