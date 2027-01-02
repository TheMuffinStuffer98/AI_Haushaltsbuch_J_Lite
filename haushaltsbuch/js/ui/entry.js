// Erfassen und Bearbeiten von Buchungen.
import * as store from '../store.js';
import { h, clear, nextId } from './dom.js';
import { icon } from './icons.js';
import { app, run, money, currentPeriod } from './ctx.js';
import { openSheet, toast } from './sheet.js';
import { segmented, selectEl, setOptions, toggle, wrapField, readMoney, formSheet } from './form.js';
import {
  byId, button, accountOptions, payOptions, firstSaving, accountName, fundOptions, shortDate, personName, activeAccounts
} from './common.js';
import { toInput } from '../core/money.js';
import { uid } from '../core/model.js';
import { addTx, updateTx, deleteTx } from '../core/actions.js';
import { parseQuick, guessCategory, mergeReceipts, parseReceipt } from '../core/quick.js';
import { splitShares, pctByIncome, envelopes, budgetAmount } from '../core/calc.js';
import { addDays, periodOf } from '../core/dates.js';

export function removeTx(id) {
  const photoId = byId(app.state.tx, id)?.photoId;
  const undo = run((s) => deleteTx(s, id));
  toast('Buchung gelöscht.', {
    action: 'Rückgängig',
    onAction: () => run(() => undo()),
    // Das Foto erst entfernen, wenn Rückgängig nicht mehr möglich ist.
    onExpire: () => {
      if (photoId && !app.state.tx.some((t) => t.photoId === photoId)) store.deletePhoto(photoId).catch(() => {});
    }
  });
}

export function openEntry(tx = null, preset = {}) {
  if (tx?.type === 'settlement') return openSettlementEdit(tx);
  const { state } = app;
  const base = tx || preset;
  const draft = {
    type: base.type || 'expense',
    categoryId: base.categoryId || null,
    // Eine vorgegebene Kategorie darf der Empfänger-Vorschlag nicht überschreiben.
    categoryTouched: Boolean(tx || preset.categoryId),
    photo: null,          // neues Foto (dataURL)
    photoRemoved: false
  };

  // Felder
  const ids = { amount: nextId(), payee: nextId(), date: nextId(), account: nextId(), to: nextId(), quick: nextId() };
  const amount = h('input', { id: ids.amount, class: 'amount-input', type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0,00', value: base.amount ? toInput(base.amount) : '' });
  const payee = h('input', { id: ids.payee, type: 'text', autocomplete: 'off', maxlength: 80, value: base.payee || '' });
  const date = h('input', { id: ids.date, type: 'date', value: base.date || app.today });
  const defaultAccount = base.accountId || state.settings.defaultAccount;
  // Ausgaben und Einnahmen ohne Depot, Umbuchungen mit allen Konten.
  const optionsFor = (kind) => (kind === 'transfer' ? accountOptions : payOptions)(base.accountId);
  const account = selectEl(optionsFor(draft.type), defaultAccount, { id: ids.account });
  const fallbackTo = base.toAccountId
    || (firstSaving('spar', account.value) || activeAccounts().find((a) => a.id !== account.value))?.id || '';
  function fillAccounts() {
    setOptions(account, optionsFor(draft.type), account.value || state.settings.defaultAccount);
  }
  const toAccount = selectEl(accountOptions(base.toAccountId), fallbackTo, { id: ids.to });
  const fund = selectEl(fundOptions(base.fund), base.fund || 'month', { id: nextId() });
  const project = selectEl([['', 'Kein Projekt'], ...state.projects.filter((p) => !p.closed || p.id === base.projectId).map((p) => [p.id, `${p.icon} ${p.name}`])],
    base.projectId || '', { id: nextId() });
  const note = h('textarea', { id: nextId(), rows: 2, maxlength: 500 });
  note.value = base.note || '';

  const f = {
    amount: wrapField('Betrag in Euro', amount, { id: ids.amount }),
    payee: wrapField('Empfänger', payee, { id: ids.payee }),
    date: wrapField('Datum', date, { id: ids.date }),
    account: wrapField('Konto', account, { id: ids.account }),
    to: wrapField('Auf Konto', toAccount, { id: ids.to }),
    fund: wrapField('Aus welchem Topf?', fund, { id: fund.id }),
    project: wrapField('Projekt', project, { id: project.id }),
    note: wrapField('Notiz', note, { id: note.id })
  };

  const type = segmented([['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Umbuchung']], draft.type, (val) => {
    draft.type = val;
    draft.categoryId = null;
    draft.categoryTouched = false;
    refresh();
  }, 'Art der Buchung');

  const tiles = h('div', { class: 'tiles', role: 'group', 'aria-label': 'Kategorie' });
  const tilesField = wrapField(null, tiles, { id: nextId() });
  const after = h('p', { class: 'after', 'aria-live': 'polite', hidden: true });
  const chips = h('div', { class: 'chips' });
  const share = shareSection(tx || preset, () => readMoney(amount.value));
  const photo = photoSection(tx, draft, applyReceipt, () => {
    content.scrollIntoView({ block: 'start' });
    drawSummary();
  });

  /* Datum als Heute / Gestern / Anderes */
  const yesterday = addDays(app.today, -1);
  const dateMode = () => (date.value === app.today ? 'today' : date.value === yesterday ? 'yesterday' : 'other');
  const days = segmented([['today', 'Heute'], ['yesterday', 'Gestern'], ['other', 'Anderes']], dateMode(), (mode) => {
    if (mode !== 'other') date.value = mode === 'today' ? app.today : yesterday;
    f.date.el.hidden = mode !== 'other';
    if (mode === 'other') date.focus();
  }, 'Datum');
  function syncDate() {
    days.set(dateMode());
    f.date.el.hidden = dateMode() !== 'other';
  }
  syncDate();

  const quick = tx ? null : quickSection(ids.quick, (text) => {
    const result = text.trim() ? parseQuick(text, state, app.today) : null;
    if (!result) return null;
    fill(result);
    return [money(result.amount), result.payee, byId(state.categories, result.categoryId)?.name, result.date === app.today ? null : shortDate(result.date)]
      .filter(Boolean).join(', ');
  });

  const hasExtras = Boolean(tx && (tx.split || (tx.fund && tx.fund !== 'month') || tx.projectId || tx.note || tx.photoId
    || (tx.type !== 'transfer' && tx.accountId && tx.accountId !== state.settings.defaultAccount)));
  const summary = h('span', { class: 'summary-sub' });
  const accountSlot = h('div');
  const transferSlot = h('div', { class: 'stack' });
  const details = h('details', { class: 'more options', open: hasExtras },
    h('summary', null, h('span', null, 'Mehr Optionen'), summary),
    h('div', { class: 'stack' }, accountSlot, share.el, f.fund.el, state.projects.length ? f.project.el : null, f.note.el, photo.el));

  function drawTiles() {
    clear(tiles);
    // Häufig genutzte zuerst.
    const since = addDays(app.today, -60);
    const uses = new Map();
    for (const t of state.tx) {
      if (t.type === draft.type && t.date >= since) uses.set(t.categoryId, (uses.get(t.categoryId) || 0) + 1);
    }
    const cats = state.categories.filter((c) => c.kind === draft.type && (!c.archived || c.id === draft.categoryId))
      .sort((a, b) => (uses.get(b.id) || 0) - (uses.get(a.id) || 0));
    tiles.append(...cats.map((c) => h('button', {
      type: 'button', class: 'tile', 'aria-pressed': String(c.id === draft.categoryId),
      onClick: () => { draft.categoryId = c.id; draft.categoryTouched = true; tilesField.setError(''); drawTiles(); }
    }, h('span', { class: 'tile-icon', 'aria-hidden': 'true' }, c.icon), h('span', null, c.name))));
    drawAfter();
  }

  /** Unter der Kategorie: was nach dieser Ausgabe noch im Budget ist. */
  function drawAfter() {
    after.hidden = true;
    if (draft.type !== 'expense' || !draft.categoryId || fund.value !== 'month' || !date.value) return;
    const key = currentPeriod();
    const inMonth = (d) => periodOf(d, state.settings.startDay) === key;
    if (!inMonth(date.value)) return;
    const budget = envelopes(state, key, app.today).rows.find((r) => r.category.id === draft.categoryId);
    if (!budget) return;
    // Beim Bearbeiten steckt die alte Buchung schon drin: erst herausrechnen.
    let left = budget.left;
    if (tx && tx.categoryId === draft.categoryId && inMonth(tx.date)) left += budgetAmount(tx);
    const cents = readMoney(amount.value);
    const entered = cents > 0;
    if (entered) {
      let mine = cents;
      try {
        const split = share.read(cents);
        if (split) mine = split.shares.me || 0;
      } catch {
        return; // Aufteilung noch unvollständig
      }
      left -= mine;
    }
    const name = budget.category.name;
    after.textContent = left < 0
      ? `${money(-left)} über dem Budget für ${name}`
      : `${entered ? 'Danach noch' : 'Noch'} ${money(left)} in ${name}`;
    after.classList.toggle('neg', left < 0);
    after.hidden = false;
  }

  /** Was unter "Mehr Optionen" gesetzt ist, bleibt auch zugeklappt sichtbar. */
  function drawSummary() {
    const kind = draft.type;
    const split = kind === 'expense' && share.on();
    const payer = split ? share.payer() : 'me';
    summary.textContent = [
      kind === 'transfer' ? null : payer !== 'me' ? `${personName(payer)} zahlt` : accountName(account.value),
      split ? 'geteilt' : null,
      kind === 'expense' && fund.value !== 'month' ? fund.selectedOptions[0]?.textContent : null,
      kind !== 'transfer' && project.value ? project.selectedOptions[0]?.textContent : null,
      note.value.trim() ? 'Notiz' : null,
      photo.has() ? 'Foto' : null
    ].filter(Boolean).join(' · ');
  }

  function sync() {
    drawAfter();
    drawSummary();
  }

  function drawChips() {
    clear(chips);
    const seen = new Set();
    const recent = [...state.tx]
      .filter((t) => t.type === draft.type && t.payee)
      .sort((a, b) => (b.date + (b.created || '')).localeCompare(a.date + (a.created || '')));
    for (const t of recent) {
      if (seen.size >= 6) break;
      seen.add(t.payee);
    }
    chips.append(...[...seen].map((name) => h('button', {
      type: 'button', class: 'chip',
      onClick: () => { payee.value = name; suggestCategory(); }
    }, name)));
  }

  function suggestCategory() {
    if (draft.categoryTouched || draft.type === 'transfer' || !payee.value.trim()) return;
    const id = guessCategory(payee.value, state, draft.type);
    // Der Sammeltopf ist kein Treffer: dann lieber selbst wählen lassen.
    if (id && id !== 'sonstiges' && id !== 'einnahme-sonstige') { draft.categoryId = id; drawTiles(); }
  }
  payee.addEventListener('change', suggestCategory);

  function refresh() {
    const isTransfer = draft.type === 'transfer';
    fillAccounts();
    tilesField.el.hidden = isTransfer;
    f.payee.el.hidden = isTransfer;
    chips.hidden = isTransfer;
    f.to.el.hidden = !isTransfer;
    f.account.el.querySelector('label').textContent = isTransfer ? 'Von Konto' : 'Konto';
    // Beim Umbuchen sind beide Konten Pflicht und stehen oben, sonst unter "Mehr Optionen".
    if (isTransfer) transferSlot.append(f.account.el, f.to.el);
    else accountSlot.append(f.account.el);
    share.el.hidden = draft.type !== 'expense';
    f.fund.el.hidden = draft.type !== 'expense';
    f.project.el.hidden = isTransfer;
    drawTiles();
    drawChips();
    drawSummary();
  }

  function fill(result) {
    if (result.type && result.type !== draft.type) {
      draft.type = result.type;
      type.set(result.type);
      draft.categoryId = null;
      fillAccounts();
    }
    if (result.amount) amount.value = toInput(result.amount);
    if (result.payee !== undefined && result.payee !== null) payee.value = result.payee;
    if (result.categoryId) draft.categoryId = result.categoryId;
    if (result.date) date.value = result.date;
    if (result.accountId) account.value = result.accountId;
    if (result.toAccountId) toAccount.value = result.toAccountId;
    if (result.fund) fund.value = result.fund;
    if (result.shared && share.enable()) details.open = true;
    syncDate();
    refresh();
  }

  function applyReceipt(r) {
    // Nur leere Felder füllen, Datum vom Bon darf das Standarddatum ersetzen.
    if (r.amount && !amount.value.trim()) amount.value = toInput(r.amount);
    if (r.payee && !payee.value.trim()) payee.value = r.payee;
    if (r.categoryId && !draft.categoryId) draft.categoryId = r.categoryId;
    if (r.date && !tx) date.value = r.date;
    syncDate();
    drawTiles();
    drawSummary();
    return !r.amount ? 'Kein Betrag erkannt. Bitte von Hand eintragen.'
      : r.sure ? 'Ausgelesen. Bitte Betrag und Datum kurz prüfen.'
        : 'Betrag nicht eindeutig lesbar. Bitte mit dem Bon vergleichen.';
  }

  type.el.classList.add('compact');
  // Betrag und Foto-Knopf nebeneinander, Beschriftung und Fehlermeldung bleiben am Feld.
  const amountRow = h('div', { class: 'with-btn' });
  amount.replaceWith(amountRow);
  amountRow.append(amount,
    h('button', { type: 'button', class: 'iconbtn boxed tall', 'aria-label': 'Bonfoto aufnehmen oder wählen', onClick: () => photo.pick() }, icon('camera')));

  const content = h('div', { class: 'stack' },
    quick?.el, type.el, h('div', null, f.amount.el, photo.status), h('div', null, tilesField.el, after), f.payee.el, chips,
    h('div', { class: 'stack' }, days.el, f.date.el), transferSlot, details,
    tx?.recurringId && byId(state.recurring, tx.recurringId)
      ? h('p', { class: 'hint', text: `Automatisch gebucht aus „${byId(state.recurring, tx.recurringId).name}“. Änderungen hier gelten nur für diese Buchung.` })
      : null);

  const snapshot = () => JSON.stringify([type.get(), amount.value, payee.value, date.value, account.value, toAccount.value,
    fund.value, project.value, note.value, draft.categoryId, share.state(), draft.photo ? 1 : 0, draft.photoRemoved, quick?.value() || '']);
  refresh();
  const initial = snapshot();
  for (const event of ['input', 'change', 'click']) content.addEventListener(event, sync);

  let busy = false;
  async function save(sheet) {
    if (busy) return;
    // Gerade erst diktiert: erst übernehmen, dann zeigen lassen.
    if (quick?.pending()) { quick.apply(); return; }
    [...Object.values(f), tilesField].forEach((x) => x.setError(''));
    sheet.setError('');
    const fail = (field, msg, input) => { field.setError(msg); input?.focus(); };
    const cents = readMoney(amount.value);
    if (cents === null || Number.isNaN(cents) || cents <= 0) return fail(f.amount, 'Bitte einen Betrag eingeben, zum Beispiel 12,50.', amount);
    if (!date.value) { syncDate(); return fail(f.date, 'Bitte ein Datum wählen.', date); }
    const kind = type.get();
    if (kind === 'transfer' && account.value === toAccount.value) return fail(f.to, 'Bitte zwei verschiedene Konten wählen.', toAccount);
    if (kind !== 'transfer' && !draft.categoryId) return fail(tilesField, 'Bitte eine Kategorie wählen.', tiles.querySelector('button'));

    let split = null;
    if (kind === 'expense') {
      try { split = share.read(cents); } catch (err) { details.open = true; sheet.setError(err.message); return; }
    }
    const data = {
      type: kind,
      amount: cents,
      date: date.value,
      accountId: split && split.paidBy !== 'me' ? null : account.value,
      toAccountId: kind === 'transfer' ? toAccount.value : null,
      categoryId: kind === 'transfer' ? null : draft.categoryId,
      payee: kind === 'transfer' ? '' : payee.value.trim(),
      note: note.value.trim(),
      fund: kind === 'expense' ? fund.value : 'month',
      split,
      projectId: kind === 'transfer' ? null : project.value || null,
      photoId: tx?.photoId || null
    };
    busy = true;
    try {
      const oldPhoto = tx?.photoId;
      if (draft.photo) {
        data.photoId = uid();
        await store.putPhoto(data.photoId, draft.photo);
      } else if (draft.photoRemoved) data.photoId = null;
      run((s) => (tx ? updateTx(s, tx.id, data) : addTx(s, data)));
      if (oldPhoto && oldPhoto !== data.photoId) store.deletePhoto(oldPhoto).catch(() => {});
      sheet.close();
      if (!tx) toast(`${money(cents)} gespeichert.`, { ms: 2500 });
    } catch (err) {
      sheet.setError(err.message || 'Speichern hat nicht geklappt.');
    } finally {
      busy = false;
    }
  }

  const buttons = [];
  if (tx) {
    buttons.push({ label: 'Löschen', kind: 'danger', onClick: (s) => { s.close(); removeTx(tx.id); } });
  }
  buttons.push({ label: 'Speichern', kind: 'primary', onClick: save });
  const sheet = openSheet({ title: tx ? 'Buchung bearbeiten' : 'Neue Buchung', content, buttons, isDirty: () => snapshot() !== initial });
  content.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (quick && e.target.id === ids.quick) quick.apply();
    else save(sheet);
  });
  if (!tx) amount.focus();
  return sheet;
}

/* Eine Zeile für alles: getippt, über die Tastatur diktiert oder mit eigenem Mikrofonknopf */
function quickSection(id, parse) {
  const input = h('input', { id, type: 'text', autocomplete: 'off', placeholder: 'z. B. 23,50 Rewe gestern', enterkeyhint: 'go' });
  const Recognition = window.webkitSpeechRecognition;
  const voice = app.state.settings.voice && Recognition;
  const info = h('p', { class: 'hint', 'aria-live': 'polite' });
  let mic = null;
  if (voice) {
    let rec = null;
    mic = h('button', { type: 'button', class: 'iconbtn boxed', 'aria-label': 'Spracheingabe', 'aria-pressed': 'false' }, icon('mic'));
    mic.addEventListener('click', () => {
      if (rec) { rec.stop(); return; }
      rec = new Recognition();
      rec.lang = 'de-DE';
      rec.interimResults = false;
      rec.onresult = (e) => { input.value = e.results[0][0].transcript; apply(); };
      rec.onerror = () => { info.textContent = 'Aufnahme nicht möglich. Bitte das Mikrofon der Tastatur nutzen.'; };
      rec.onend = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); };
      mic.setAttribute('aria-pressed', 'true');
      rec.start();
    });
  }
  const IDLE = 'Betrag, Ort und Tag nennen. Zum Diktieren das Mikrofon der Tastatur antippen.';
  info.textContent = IDLE;
  let timer = null;
  let applied = '';
  function apply() {
    clearTimeout(timer);
    timer = null;
    applied = input.value;
    const found = applied.trim() ? parse(applied) : null;
    info.textContent = found ? `Erkannt: ${found}` : applied.trim() ? 'Noch kein Betrag erkannt.' : IDLE;
  }
  // Beim Diktieren kommt der Text stückweise: kurz warten, dann selbst übernehmen.
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(apply, 500); });
  const wrap = wrapField('Diktieren oder tippen', h('div', { class: 'with-btn' }, input, mic), { id });
  const el = h('div', null, wrap.el, info);
  return { el, apply, pending: () => input.value !== applied, value: () => input.value };
}

/* Gemeinsame Kosten */
function shareSection(source, getAmount) {
  const old = source.split || null;
  const people = app.state.people.filter((p) => !p.archived || old?.shares[p.id] !== undefined);
  const el = h('div', { class: 'stack' });
  if (!people.length) {
    el.append(h('p', { class: 'hint', text: 'Zum Teilen zuerst unter Mehr, Gemeinsame Kosten eine Person anlegen.' }));
    return { el, read: () => old, enable: () => false, state: () => null, on: () => Boolean(old), payer: () => old?.paidBy || 'me' };
  }
  const oldOthers = old ? Object.keys(old.shares).filter((k) => k !== 'me') : [];
  const on = toggle('Gemeinsam bezahlt', Boolean(old), () => draw());
  const selected = new Set(oldOthers.length ? oldOthers : [people[0].id]);
  const paidBy = selectEl([['me', 'Ich'], ...people.map((p) => [p.id, p.name])], old?.paidBy || 'me', { id: nextId() });
  const method = selectEl([
    ...(old ? [['keep', 'Wie bisher']] : []),
    ['default', 'Standard'], ['half', '50/50 bzw. gleich'], ['percent', 'Prozent'], ['income', 'Nach Einkommen']
  ], old ? 'keep' : 'default', { id: nextId() });
  const myPct = h('input', { id: nextId(), type: 'text', inputmode: 'numeric', value: '50' });
  const mine = h('input', { id: nextId(), type: 'text', inputmode: 'decimal' });
  const theirs = h('input', { id: nextId(), type: 'text', inputmode: 'decimal' });
  const preview = h('p', { class: 'hint', 'aria-live': 'polite' });
  const pctField = wrapField('Mein Anteil in Prozent', myPct, { id: myPct.id });
  const incomeBox = h('div', { class: 'stack' },
    wrapField('Mein Einkommen', mine, { id: mine.id }).el,
    wrapField('Einkommen der anderen Person', theirs, { id: theirs.id }).el);
  const who = h('div', null, people.map((p) => toggle(`Mit ${p.name}`, selected.has(p.id), () => {
    selected[selected.has(p.id) ? 'delete' : 'add'](p.id);
    draw();
  }).el));
  const box = h('div', { class: 'stack' },
    people.length > 1 ? who : null,
    wrapField('Bezahlt hat', paidBy, { id: paidBy.id }).el,
    wrapField('Aufteilung', method, { id: method.id }).el,
    pctField.el, incomeBox, preview);
  el.append(on.el, box);

  function percentages(total) {
    const others = [...selected];
    if (!others.length) throw new Error('Wähle mindestens eine Person zum Teilen.');
    const rest = (myShare) => Object.fromEntries([['me', myShare], ...others.map((id) => [id, (100 - myShare) / others.length])]);
    switch (method.value) {
      case 'keep': {
        const keys = ['me', ...others];
        return Object.fromEntries(keys.map((k) => [k, ((old.shares[k] || 0) / total) * 100]));
      }
      case 'half': return rest(100 / (others.length + 1));
      case 'percent': {
        const p = Number(myPct.value.replace(',', '.'));
        if (!(p >= 0 && p <= 100)) throw new Error('Der Anteil muss zwischen 0 und 100 Prozent liegen.');
        return rest(p);
      }
      case 'income': {
        const a = readMoney(mine.value);
        const b = readMoney(theirs.value);
        if (others.length !== 1) throw new Error('Nach Einkommen geht nur mit genau einer Person.');
        if (!(a > 0) || !(b > 0)) throw new Error('Bitte beide Einkommen eintragen.');
        return rest(pctByIncome(a, b));
      }
      default: return rest(byId(people, others[0])?.defaultMyPct ?? 50);
    }
  }

  function read(total) {
    if (!on.input.checked) return null;
    const unchanged = method.value === 'keep' && total === source.amount && oldOthers.length === selected.size && oldOthers.every((k) => selected.has(k));
    const shares = unchanged ? { ...old.shares } : splitShares(total, percentages(method.value === 'keep' ? source.amount : total));
    const payer = paidBy.value;
    if (payer !== 'me' && !(payer in shares)) throw new Error(`${personName(payer)} zahlt, ist aber nicht beim Teilen ausgewählt.`);
    return { paidBy: payer, shares };
  }

  function draw() {
    box.hidden = !on.input.checked;
    pctField.el.hidden = method.value !== 'percent';
    incomeBox.hidden = method.value !== 'income';
    preview.textContent = '';
    const total = getAmount();
    if (!on.input.checked || !(total > 0)) return;
    try {
      const split = read(total);
      preview.textContent = Object.entries(split.shares).map(([k, v]) => `${personName(k)}: ${money(v)}`).join(', ');
    } catch (err) {
      preview.textContent = err.message;
    }
  }
  [paidBy, method, myPct, mine, theirs].forEach((x) => x.addEventListener('input', draw));
  el.addEventListener('focusin', draw);
  draw();

  return {
    el,
    read,
    enable: () => { on.input.checked = true; draw(); return true; },
    on: () => on.input.checked,
    payer: () => paidBy.value,
    state: () => [on.input.checked, paidBy.value, method.value, myPct.value, mine.value, theirs.value, [...selected]]
  };
}

/* Bonfoto */
function photoSection(tx, draft, applyReceipt, onChosen) {
  const preview = h('img', { class: 'photo', alt: 'Bonfoto' });
  const frame = h('button', { type: 'button', class: 'photo-frame', hidden: true, 'aria-label': 'Bonfoto vergrößern oder verkleinern', onClick: () => frame.classList.toggle('zoomed') }, preview);
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', accept: 'image/*', class: 'sr', tabindex: '-1', 'aria-hidden': 'true' });
  let file = null;
  let current = null;
  const pick = button('Foto wählen', () => input.click());
  const read = button('Erneut auslesen', recognize);
  const remove = button('Foto entfernen', () => {
    draft.photo = null;
    draft.photoRemoved = true;
    file = null;
    show(null);
  }, 'danger');

  function show(src) {
    current = src;
    frame.hidden = !src;
    frame.classList.remove('zoomed');
    remove.hidden = !src;
    read.hidden = !src;
    if (src) preview.src = src;
    else preview.removeAttribute('src');
  }

  input.addEventListener('change', async () => {
    const chosen = input.files?.[0];
    input.value = '';
    if (!chosen) return;
    onChosen();
    status.textContent = 'Foto wird vorbereitet …';
    try {
      const ocr = await import('../ocr.js');
      draft.photo = await ocr.shrinkPhoto(chosen);
      draft.photoRemoved = false;
      file = chosen;
      show(draft.photo);
      await recognize();
    } catch (err) {
      status.textContent = `Das Foto ließ sich nicht laden. ${err.message || ''}`;
    }
  });

  async function recognize() {
    read.disabled = true;
    status.textContent = 'Bon wird gelesen …';
    try {
      const ocr = await import('../ocr.js');
      const source = file || await (await fetch(current)).blob();
      const reads = [];
      await ocr.recognize(source, (msg) => { status.textContent = msg; }, (text) => {
        reads.push(parseReceipt(text, app.state, app.today));
        return mergeReceipts(reads).sure;
      });
      status.textContent = applyReceipt(mergeReceipts(reads));
    } catch (err) {
      status.textContent = `Der Bon ließ sich nicht lesen. ${err.message || ''}`;
    } finally {
      read.disabled = false;
    }
  }

  show(null);
  if (tx?.photoId) {
    store.getPhoto(tx.photoId).then((url) => { if (url && !draft.photo && !draft.photoRemoved) show(url); }).catch(() => {});
  }
  const el = h('div', { class: 'stack' }, h('h3', { text: 'Bonfoto' }), frame, h('div', { class: 'btnrow' }, pick, read, remove), input);
  return { el, status, pick: () => input.click(), has: () => Boolean(draft.photo || (tx?.photoId && !draft.photoRemoved)) };
}

function openSettlementEdit(tx) {
  formSheet({
    title: 'Ausgleich bearbeiten',
    intro: `${tx.direction === 'in' ? 'Erhalten von' : 'Bezahlt an'} ${personName(tx.personId)}.`,
    fields: [
      { key: 'amount', label: 'Betrag in Euro', type: 'money', value: tx.amount, required: true, positive: true },
      { key: 'date', label: 'Datum', type: 'date', value: tx.date, required: true },
      { key: 'accountId', label: 'Konto', type: 'select', options: payOptions(tx.accountId), value: tx.accountId },
      { key: 'note', label: 'Notiz', type: 'text', value: tx.note }
    ],
    extra: [{ label: 'Löschen', kind: 'danger', onClick: (s) => { s.close(); removeTx(tx.id); } }],
    submit: (v) => { run((s) => updateTx(s, tx.id, v)); }
  });
}

