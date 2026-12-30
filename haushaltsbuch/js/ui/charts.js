// Gruppiertes Balkendiagramm als SVG: eine Achse, Antippen zeigt Werte, Tabelle aufklappbar.
import { h, svg } from './dom.js';
import { money, app } from './ctx.js';

const W = 340;
const H = 180;
const LEFT = 40;
const BOTTOM = 20;
const TOP = 8;

function niceMax(value) {
  const step = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 10].map((f) => f * step).find((m) => m >= value);
}

const axisLabel = (cents) => {
  if (app.state.settings.hideAmounts) return '';
  const euro = cents / 100;
  return euro >= 1000 ? `${(euro / 1000).toLocaleString('de-DE')} T` : euro.toLocaleString('de-DE');
};

function bar(x, y, width, height, cls) {
  const r = Math.min(4, width / 2, height);
  return svg('path', { class: cls, d: `M${x} ${y + height}V${y + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${y + height}z` });
}

/** series: [{label}] (max. 3), points: [{label, long, values:[cents]}] */
export function barChart(series, points, title) {
  const max = niceMax(Math.max(100, ...points.flatMap((p) => p.values)));
  const plotH = H - TOP - BOTTOM;
  const slot = (W - LEFT) / points.length;
  const width = Math.min(24, (slot - 6 - 2 * (series.length - 1)) / series.length);
  const out = h('p', { class: 'small', 'aria-live': 'polite' });
  const groups = [];

  function select(i) {
    groups.forEach((g, j) => g.classList.toggle('sel', i === j));
    out.textContent = `${points[i].long}: ${series.map((s, k) => `${s.label} ${money(points[i].values[k])}`).join(', ')}`;
  }

  const root = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title}. Werte stehen in der Tabelle darunter.` });
  for (const f of [0, 0.5, 1]) {
    const y = TOP + plotH * (1 - f);
    root.append(
      svg('line', { class: 'grid', x1: LEFT, x2: W, y1: y, y2: y }),
      svg('text', { x: LEFT - 4, y: y + 4, 'text-anchor': 'end' }, axisLabel(max * f)));
  }
  points.forEach((p, i) => {
    const x0 = LEFT + slot * i;
    const start = x0 + (slot - (width * series.length + 2 * (series.length - 1))) / 2;
    const g = svg('g', { onClick: () => select(i) }, svg('rect', { class: 'hit', x: x0, y: TOP, width: slot, height: plotH }));
    p.values.forEach((v, k) => {
      const height = (Math.max(0, v) / max) * plotH;
      if (height > 0) g.append(bar(start + k * (width + 2), TOP + plotH - height, width, height, `f${k + 1}`));
    });
    if (points.length <= 6 || i % 2 === (points.length - 1) % 2) {
      g.append(svg('text', { x: x0 + slot / 2, y: H - 6, 'text-anchor': 'middle' }, p.label));
    }
    groups.push(g);
    root.append(g);
  });
  select(points.length - 1);

  const table = h('table', null,
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Monat'), series.map((s) => h('th', { scope: 'col' }, s.label)))),
    h('tbody', null, points.map((p) => h('tr', null, h('th', { scope: 'row' }, p.long), p.values.map((v) => h('td', null, money(v, { round: true })))))));

  return h('div', null,
    h('ul', { class: 'legend' }, series.map((s, i) => h('li', null, h('span', { class: `sw c${i + 1}`, 'aria-hidden': 'true' }), s.label))),
    root, out,
    h('details', { class: 'more' }, h('summary', null, 'Als Tabelle'), h('div', { class: 'table-wrap' }, table)));
}
