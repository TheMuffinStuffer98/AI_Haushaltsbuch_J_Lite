// Geldfluss eines Monats: links woher, rechts wohin. Zahlen kommen aus calc.moneyFlow,
// hier liegt nur die Geometrie (layout, ohne DOM prüfbar) und das Zeichnen als SVG.
import { h, svg } from './dom.js';
import { app, money, currentPeriod } from './ctx.js';
import * as calc from '../core/calc.js';
import { card, empty, button, monthStepper } from './common.js';
import { openEntry } from './entry.js';
import { periodLabel } from '../core/dates.js';

const MAX_BUDGETS = 7;
const NODE = 10;       // Breite der Balken
const GAP = 6;         // Abstand zwischen zwei Zielen
const TAP = 44;        // Mindesthöhe eines Ziels
const MIN_BAR = 2;
const MIN_FONT = 12;
const PAD = 2;
const LINE = 1.2;

const short = (cents) => money(cents, { round: cents % 100 === 0 });

/** Geschätzte Textbreite; eher zu groß als zu klein. */
export function textWidth(text, size, bold = false) {
  let em = 0;
  for (const c of String(text)) {
    if (/[ .,:;'|!ijlI()]/.test(c)) em += 0.32;
    else if (/[frt\-]/.test(c)) em += 0.42;
    else if (/[mwMW%]/.test(c)) em += 0.92;
    else if (/[0-9€•]/.test(c)) em += 0.64;
    else if (/[A-ZÄÖÜ]/.test(c)) em += 0.72;
    else if (c.codePointAt(0) > 0x2000) em += 1.25;
    else em += 0.58;
  }
  return em * size * (bold ? 1.07 : 1);
}

function cut(text, max, size, bold) {
  if (textWidth(text, size, bold) <= max) return text;
  const chars = [...text];
  while (chars.length && textWidth(`${chars.join('')}…`, size, bold) > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}

/** Schrift bis 12px verkleinern, bis der Text passt. */
const fitSize = (text, max, size, bold) => {
  const width = textWidth(text, size, bold);
  return width <= max ? size : Math.max(MIN_FONT, Math.floor((size * max * 10) / width) / 10);
};

/** Name auf höchstens maxLines Zeilen umbrechen, den Rest kürzen. */
function nameLines(name, max, fontSize, maxLines) {
  const words = String(name).split(/\s+/).filter(Boolean);
  const longest = words.reduce((a, b) => (textWidth(b, fontSize, true) > textWidth(a, fontSize, true) ? b : a), '');
  const size = fitSize(longest, max, fontSize, true);
  const out = [];
  while (words.length && out.length < maxLines) {
    let line = words.shift();
    while (words.length && textWidth(`${line} ${words[0]}`, size, true) <= max) line += ` ${words.shift()}`;
    if (out.length === maxLines - 1 && words.length) line = `${line} ${words.splice(0).join(' ')}`;
    out.push({ text: cut(line, max, size, true), size, bold: true, cls: 'name' });
  }
  return out;
}

/** Passt "a von b" nicht in eine Zeile, werden es zwei. */
function valueLines(parts, max, fontSize, cls) {
  const joined = parts.join(' ');
  const list = textWidth(joined, fontSize) <= max ? [joined] : parts;
  return list.map((text) => {
    const size = fitSize(text, max, fontSize, false);
    return { text: cut(text, max, size, false), size, bold: false, cls };
  });
}

/** Was unter dem Namen eines Ziels steht, als Teile für den Umbruch. */
export function useParts(u, format = short) {
  if (u.kind === 'budget' && u.budget > 0) {
    return u.over ? [format(u.amount - u.budget), 'über Budget'] : [format(u.done), `von ${format(u.budget)}`];
  }
  if (u.kind === 'free' || u.kind === 'gap' || u.done >= u.amount) return [format(u.amount)];
  if (u.done === 0) return [format(u.amount), 'geplant'];
  return [format(u.done), `von ${format(u.amount)}`];
}

/** Höchstens sieben Budgets einzeln, der Rest als "Weitere". */
export function foldBudgets(uses) {
  const budgets = uses.filter((u) => u.kind === 'budget');
  if (budgets.length <= MAX_BUDGETS) return uses;
  const rest = budgets.slice(MAX_BUDGETS);
  const total = (key) => rest.reduce((s, u) => s + (u[key] || 0), 0);
  const more = {
    id: 'rest', label: 'Weitere', kind: 'budget', amount: total('amount'), done: total('done'), budget: 0, over: false,
    items: rest
  };
  const out = uses.filter((u) => !rest.includes(u));
  out.splice(out.indexOf(budgets[MAX_BUDGETS - 1]) + 1, 0, more);
  return out;
}

const round = (n) => Math.round(n * 100) / 100;

/** Gebogenes Band der Höhe height von (x0, y0) nach (x1, y1). */
function ribbon(x0, y0, x1, y1, height) {
  const c = round((x0 + x1) / 2);
  const [a, b, e, f] = [round(y0), round(y1), round(y1 + height), round(y0 + height)];
  return `M${round(x0)} ${a}C${c} ${a} ${c} ${b} ${round(x1)} ${b}V${e}C${c} ${e} ${c} ${f} ${round(x0)} ${f}Z`;
}

const sumOf = (list, key) => list.reduce((s, x) => s + x[key], 0);

/**
 * Reine Geometrie, 1 Einheit = 1 px. Liefert Balken, Bänder und Textzeilen.
 * Jedes Ziel bekommt einen eigenen Streifen, der mindestens so hoch ist wie sein Text.
 */
export function layout(flow, width, fontSize, format = short) {
  const uses = foldBudgets(flow.uses);
  const total = flow.total;
  if (!total || !(width > 0)) return null;

  const rightBand = Math.max(36, Math.round(width * 0.17));
  const free = width - (NODE + 4) - 2 - NODE - rightBand - NODE - 6;
  const leftText = Math.floor(free * 0.43);
  const rightText = free - leftText;
  const midX = NODE + 4 + leftText + 2;
  const targetX = midX + NODE + rightBand;
  const leftX = NODE + 4;
  const rightX = targetX + NODE + 6;

  const blockHeight = (lines) => lines.reduce((s, l) => s + l.size * LINE, 0);
  const left = flow.sources.map((item) => {
    const lines = [...nameLines(item.label, leftText, fontSize, 3), ...valueLines([format(item.amount)], leftText, fontSize, 'value')];
    return { item, lines, textH: blockHeight(lines), min: blockHeight(lines) + 4 };
  });
  const right = uses.map((item) => {
    const lines = [...nameLines(item.label, rightText, fontSize, 2), ...valueLines(useParts(item, format), rightText, fontSize, 'value')];
    return { item, lines, textH: blockHeight(lines), min: Math.max(TAP, blockHeight(lines) + 6) };
  });

  const flowHeight = Math.max(200, fontSize * 16, 0.55 * sumOf(right, 'min'));
  const scale = flowHeight / total;
  const prepare = (list) => {
    for (const n of list) {
      n.barH = Math.max(MIN_BAR, n.item.amount * scale);
      n.slotH = Math.max(n.min, n.barH);
    }
    return sumOf(list, 'slotH') + GAP * Math.max(0, list.length - 1);
  };
  const leftH = prepare(left);
  const rightH = prepare(right);
  const midH = Math.max(sumOf(left, 'barH'), sumOf(right, 'barH'));
  const height = Math.ceil(Math.max(leftH, rightH, midH)) + 2 * PAD;
  const midY = (height - midH) / 2;

  const place = (list, colH, nodeX, textX) => {
    let y = (height - colH) / 2;
    let inner = midY + (midH - sumOf(list, 'barH')) / 2;
    for (const n of list) {
      n.slot = { y: round(y), h: round(n.slotH) };
      n.node = { x: nodeX, y: round(y + (n.slotH - n.barH) / 2), w: NODE, h: round(n.barH) };
      n.midY = inner;
      let line = y + (n.slotH - n.textH) / 2;
      for (const l of n.lines) {
        l.x = textX;
        l.top = round(line);
        l.y = round(line + l.size * 0.92); // Grundlinie
        line += l.size * LINE;
      }
      y += n.slotH + GAP;
      inner += n.barH;
    }
  };
  place(left, leftH, 0, leftX);
  place(right, rightH, targetX, rightX);

  for (const n of left) n.bands = [{ part: 'in', d: ribbon(NODE, n.node.y, midX, n.midY, n.barH) }];
  for (const n of right) {
    // Erledigt oben und kräftig, der Rest blass darunter
    const done = n.barH * Math.max(0, Math.min(1, n.item.done / n.item.amount));
    const part = (name, offset, h2) => (h2 > 0 ? { part: name, d: ribbon(midX + NODE, n.midY + offset, targetX, n.node.y + offset, h2) } : null);
    n.bands = [part('done', 0, done), part('open', done, n.barH - done)].filter(Boolean);
  }

  const strip = ({ item, lines, slot, node, bands }) => ({ item, lines, slot, node, bands });
  return {
    width, height,
    leftText, rightText,
    mid: { x: midX, y: round(midY), w: NODE, h: round(midH) },
    hitX: midX + NODE,
    sources: left.map(strip),
    targets: right.map(strip)
  };
}

/* ---------- Ansicht ---------- */

let lastWidth = 0;

const guessWidth = () => Math.min(document.documentElement.clientWidth || 390, 640) - 56;
const svgFont = () => Math.max(MIN_FONT, (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) * 0.8);

export function flowView() {
  const { state, today, view } = app;
  const key = view.flowMonth || currentPeriod();
  const flow = calc.moneyFlow(state, key, today);
  const stepper = monthStepper(key, (next) => { view.flowMonth = next; view.flowPick = null; app.render(); });
  if (!flow.total) {
    return [stepper, empty('Keine Daten für diesen Monat',
      'Die Übersicht erscheint, sobald Einnahmen, Budgets oder Ausgaben für diesen Monat eingetragen sind.',
      'Zum Plan', () => { location.hash = '#/plan/budget'; })];
  }
  return [stepper, chartCard(flow, key)];
}

const words = (u) => useParts(u).join(' ');

function detailText(u, past) {
  if (u.kind === 'free') return `${u.label}: ${money(u.amount)}`;
  if (u.kind === 'gap') return `${u.label}: ${money(u.amount)}. Der Monat begann mit einem Minus auf dem Konto.`;
  const doneWord = u.kind === 'saving' ? 'zurückgelegt' : 'ausgegeben';
  const open = u.amount - u.done;
  const parts = [`${money(u.done)} ${doneWord}`];
  if (!past && open > 0) parts.push(`${money(open)} noch geplant`);
  const budget = u.budget > 0 ? ` Budget: ${money(u.budget)}.` : '';
  const over = u.over ? ` ${money(u.amount - u.budget)} über Budget.` : '';
  const inside = u.items ? ` Enthalten: ${u.items.map((i) => (i.over ? `${i.label} (über Budget)` : i.label)).join(', ')}.` : '';
  return `${u.label}: ${parts.join(', ')}.${budget}${over}${inside}`;
}

function chartCard(flow, key) {
  const { view } = app;
  const box = h('div', { class: 'flow-box' });
  const detail = h('div', { class: 'flow-detail', 'aria-live': 'polite' });
  const uses = foldBudgets(flow.uses);
  let groups = [];

  function show() {
    groups.forEach(({ id, el }) => {
      el.classList.toggle('sel', id === view.flowPick);
      el.setAttribute('aria-pressed', String(id === view.flowPick));
    });
    box.classList.toggle('picked', groups.some((g) => g.id === view.flowPick));
    const u = uses.find((x) => x.id === view.flowPick);
    const canAdd = u && u.kind === 'budget' && !u.items && key === currentPeriod();
    detail.replaceChildren(...(u ? [
      h('p', { text: detailText(u, flow.past) }),
      canAdd ? button('Ausgabe eintragen', () => openEntry(null, { categoryId: u.id }), 'link') : ''
    ] : [h('p', { class: 'muted', text: 'Posten antippen für Details.' })]));
  }

  function draw(width) {
    const font = svgFont();
    const plan = layout(flow, width, font);
    if (!plan) return;
    const focused = groups.find((g) => g.el === document.activeElement)?.id;
    const text = (l) => svg('text', { class: l.cls, x: l.x, y: l.y, 'font-size': l.size }, l.text);
    const bands = (n, kind) => n.bands.map((b) => svg('path', { class: `band k-${kind} ${b.part}`, d: b.d }));
    const rect = (r, cls) => svg('rect', { class: cls, x: r.x, y: r.y, width: r.w, height: r.h, rx: 2 });
    const pick = (id) => { view.flowPick = view.flowPick === id ? null : id; show(); };

    const root = svg('svg', {
      class: 'flow', viewBox: `0 0 ${plan.width} ${plan.height}`, width: plan.width, height: plan.height, role: 'group',
      'aria-label': `Geldfluss ${periodLabel(key)}: ${money(flow.total)} verteilt auf ${plan.targets.length} ${plan.targets.length === 1 ? 'Ziel' : 'Ziele'}. Alle Werte stehen auch in der Tabelle darunter.`
    });
    // Erst alle Bänder und Balken, dann die Beschriftung darüber
    for (const n of plan.sources) root.append(...bands(n, n.item.kind || 'source'), rect(n.node, `node k-${n.item.kind || 'source'}`));
    root.append(rect(plan.mid, 'node k-source'));
    groups = plan.targets.map((n) => {
      const id = n.item.id;
      const el = svg('g', {
        class: 'target', role: 'button', tabindex: 0, 'aria-label': `${n.item.label}, ${words(n.item)}`,
        onClick: () => pick(id),
        onKeydown: (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          pick(id);
        }
      },
      svg('rect', { class: 'hit', x: plan.hitX, y: n.slot.y, width: plan.width - plan.hitX, height: n.slot.h, rx: 8 }),
      bands(n, n.item.kind), rect(n.node, `node k-${n.item.kind}`), n.lines.map(text));
      root.append(el);
      return { id, el };
    });
    for (const n of plan.sources) root.append(...n.lines.map(text));
    box.replaceChildren(root);
    show();
    if (focused !== undefined) groups.find((g) => g.id === focused)?.el.focus({ preventScroll: true });
  }

  // Sofort mit der zuletzt gemessenen Breite zeichnen (damit nichts springt), dann nachmessen.
  let drawn = lastWidth || guessWidth();
  draw(drawn);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (!width) return;
      lastWidth = width;
      if (width !== drawn) { drawn = width; draw(width); }
    }).observe(box);
  }

  const table = (heads, lines) => h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, heads.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, lines.map(([name, ...cells]) => h('tr', null, h('th', { scope: 'row' }, name), cells.map((c) => h('td', null, c)))))));

  const node = card(h('h2', { class: 'sr', text: 'Woher und wohin' }),
    h('ul', { class: 'legend' },
      h('li', null, h('span', { class: 'sw flow-strong', 'aria-hidden': 'true' }), flow.past ? 'Ausgegeben' : 'Bereits gebucht'),
      flow.past ? null : h('li', null, h('span', { class: 'sw flow-pale', 'aria-hidden': 'true' }), 'Geplant')),
    box,
    detail,
    h('details', { class: 'more' }, h('summary', null, 'Als Tabelle'),
      table(['Woher', 'Betrag'], flow.sources.map((s) => [s.label, money(s.amount)])),
      table(['Wohin', 'Betrag', 'Erledigt'], flow.uses.map((u) => [u.label, money(u.amount), u.kind === 'free' ? '' : money(u.done)]))));
  node.classList.add('flow-card');
  return node;
}
