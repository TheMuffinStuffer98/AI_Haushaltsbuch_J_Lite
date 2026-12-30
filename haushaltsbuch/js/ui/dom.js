// Kleine DOM-Helfer. Text landet immer über textContent im Dokument, nie als HTML.
const SVG_NS = 'http://www.w3.org/2000/svg';

function apply(el, props) {
  for (const [key, val] of Object.entries(props || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === 'class') el.setAttribute('class', val);
    else if (key === 'text') el.textContent = val;
    else if (key === 'vars') {
      for (const [n, v] of Object.entries(val)) el.style.setProperty(n, v);
    } else if (key.startsWith('on')) el.addEventListener(key.slice(2).toLowerCase(), val);
    else if (key === 'value' || key === 'checked' || key === 'selected' || key === 'disabled') el[key] = val;
    else el.setAttribute(key, val === true ? '' : val);
  }
}

function append(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  apply(el, props);
  return append(el, kids);
}

export function svg(tag, props, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  apply(el, props);
  return append(el, kids);
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

let seq = 0;
export const nextId = (prefix = 'f') => `${prefix}${++seq}`;
