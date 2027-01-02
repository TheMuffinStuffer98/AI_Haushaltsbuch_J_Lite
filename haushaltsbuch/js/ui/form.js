// Formulare: Felder mit Fehlermeldung am Feld, Eingaben bleiben bei Fehlern erhalten.
import { h, nextId } from './dom.js';
import { openSheet } from './sheet.js';
import { parseMoney, toInput } from '../core/money.js';

/** "12,50+3" wird addiert. Leer -> null, ungültig -> NaN. */
export function readMoney(text) {
  const raw = String(text).trim();
  if (!raw) return null;
  let sum = 0;
  for (const part of raw.split('+')) {
    const cents = parseMoney(part.trim());
    if (cents === null) return NaN;
    sum += cents;
  }
  return sum;
}

export function wrapField(label, control, { hint, id } = {}) {
  const error = h('p', { class: 'field-error', id: `${id}-err`, hidden: true });
  const el = h('div', { class: 'field' },
    label ? h('label', { for: id }, label) : null,
    control,
    hint ? h('p', { class: 'hint', text: hint }) : null,
    error);
  const setError = (msg) => {
    error.textContent = msg || '';
    error.hidden = !msg;
    el.classList.toggle('invalid', Boolean(msg));
    const input = el.querySelector('input,select,textarea');
    if (input) {
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      if (msg) input.setAttribute('aria-describedby', error.id);
    }
  };
  return { el, setError };
}

export function segmented(options, value, onChange, label) {
  let current = value;
  const el = h('div', { class: 'seg', role: 'group', 'aria-label': label });
  const buttons = options.map(([val, text]) => h('button', {
    type: 'button', 'aria-pressed': String(val === current),
    onClick: () => { set(val); onChange?.(val); }
  }, text));
  function set(val) {
    current = val;
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === val)));
  }
  el.append(...buttons);
  return { el, get: () => current, set };
}

export function setOptions(el, options, value) {
  el.replaceChildren(...options.map(([val, text]) => h('option', { value: val }, text)));
  el.value = value ?? '';
  if (el.selectedIndex < 0 && options.length) el.selectedIndex = 0;
}

export function selectEl(options, value, props = {}) {
  const el = h('select', props);
  setOptions(el, options, value);
  return el;
}

export function toggle(label, checked, onChange) {
  const input = h('input', { type: 'checkbox', checked: Boolean(checked), onChange: () => onChange?.(input.checked) });
  return { el: h('label', { class: 'check' }, input, h('span', null, label)), input };
}

function buildField(def, onInput) {
  const id = nextId('fld');
  if (def.type === 'check') {
    const t = toggle(def.label, def.value, onInput);
    const wrap = wrapField(null, t.el, { hint: def.hint, id });
    return { ...wrap, raw: () => t.input.checked, value: () => t.input.checked };
  }
  if (def.type === 'seg') {
    const s = segmented(def.options, def.value ?? def.options[0][0], onInput, def.label);
    const wrap = wrapField(def.label, s.el, { hint: def.hint, id });
    return { ...wrap, raw: s.get, value: s.get };
  }
  if (def.type === 'select') {
    const sel = selectEl(def.options, def.value, { id, onChange: onInput });
    const wrap = wrapField(def.label, sel, { hint: def.hint, id });
    return { ...wrap, raw: () => sel.value, value: () => sel.value };
  }
  const isMoney = def.type === 'money';
  const initial = isMoney ? (def.value === null || def.value === undefined ? '' : toInput(def.value)) : (def.value ?? '');
  const input = h(def.type === 'textarea' ? 'textarea' : 'input', {
    id,
    type: def.type === 'textarea' ? null : (def.type === 'date' || def.type === 'password' ? def.type : 'text'),
    inputmode: isMoney ? 'decimal' : def.type === 'int' ? 'numeric' : null,
    autocomplete: def.type === 'password' ? 'new-password' : 'off',
    maxlength: def.maxlength,
    placeholder: def.placeholder ?? (isMoney ? '0,00' : null),
    class: def.type === 'emoji' ? 'emoji-input' : null,
    rows: def.type === 'textarea' ? 2 : null,
    onInput
  });
  input.value = initial;
  const wrap = wrapField(def.label, input, { hint: def.hint, id });
  const value = () => {
    const text = input.value.trim();
    if (def.required && !text) throw new FieldError(def.key, 'Bitte ausfüllen.');
    if (isMoney) {
      const cents = readMoney(text);
      if (Number.isNaN(cents)) throw new FieldError(def.key, 'Das ist kein Betrag. Beispiel: 12,50');
      if (def.positive && cents !== null && cents <= 0) throw new FieldError(def.key, 'Der Betrag muss größer als 0 sein.');
      return cents;
    }
    if (def.type === 'int') {
      if (!text) return null;
      const n = Number(text);
      const [min, max] = def.range || [0, 1e9];
      if (!Number.isInteger(n) || n < min || n > max) throw new FieldError(def.key, `Bitte eine Zahl von ${min} bis ${max}.`);
      return n;
    }
    if (def.type === 'date') return text || null;
    return def.type === 'password' ? input.value : text;
  };
  return { ...wrap, raw: () => input.value, value };
}

export class FieldError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

/**
 * Baut ein Formular ohne Sheet.
 * defs: {key,type,label,value,options,hint,required,positive,show(raw)} oder ein fertiger DOM-Knoten.
 */
export function buildForm(defs, { onChange } = {}) {
  const fields = new Map();
  const el = h('form', { class: 'form', novalidate: true, onSubmit: (e) => e.preventDefault() });
  const raw = () => Object.fromEntries([...fields].map(([k, f]) => [k, f.raw()]));
  const refresh = () => {
    const values = raw();
    for (const def of defs) {
      if (def.show) fields.get(def.key).el.hidden = !def.show(values);
    }
  };
  const changed = () => { refresh(); onChange?.(raw()); };
  for (const def of defs) {
    if (def instanceof Node) { el.append(def); continue; }
    const field = buildField(def, changed);
    fields.set(def.key, field);
    el.append(field.el);
  }
  refresh();
  const initial = JSON.stringify(raw());

  /** Werte lesen; zeigt Fehler am Feld und gibt dann null zurück. */
  function read() {
    const values = {};
    let first = null;
    for (const [key, field] of fields) {
      field.setError('');
      if (field.el.hidden) continue;
      try {
        values[key] = field.value();
      } catch (err) {
        field.setError(err.message);
        first ||= field;
      }
    }
    first?.el.querySelector('input,select,textarea')?.focus();
    return first ? null : values;
  }

  function fail(key, message) {
    const field = fields.get(key);
    if (!field) return false;
    field.setError(message);
    field.el.querySelector('input,select,textarea')?.focus();
    return true;
  }

  return { el, read, fail, raw, dirty: () => JSON.stringify(raw()) !== initial };
}

/** Sheet mit Formular. submit(values) darf werfen; Rückgabe false hält das Sheet offen. */
export function formSheet({ title, fields, submit, saveLabel = 'Speichern', extra = [], intro }) {
  const form = buildForm(fields);
  let busy = false;
  const save = async (sheet) => {
    if (busy) return;
    sheet.setError('');
    const values = form.read();
    if (!values) return;
    busy = true;
    try {
      if (await submit(values, form) !== false) sheet.close();
    } catch (err) {
      if (!(err.field && form.fail(err.field, err.message))) sheet.setError(err.message);
    } finally {
      busy = false;
    }
  };
  const content = h('div', null, intro ? h('p', { class: 'hint', text: intro }) : null, form.el);
  const sheet = openSheet({
    title, content, isDirty: form.dirty,
    buttons: [...extra, { label: saveLabel, kind: 'primary', onClick: save }]
  });
  form.el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(sheet); }
  });
  return { sheet, form };
}
