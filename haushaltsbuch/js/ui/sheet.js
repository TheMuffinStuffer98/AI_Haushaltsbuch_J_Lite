// Sheets (auf <dialog>), Rückfragen und kurze Meldungen.
import { h, nextId } from './dom.js';
import { icon } from './icons.js';

const stack = [];
let scrollY = 0;

function lock() {
  if (stack.length) return;
  scrollY = window.scrollY;
  document.body.style.setProperty('top', `-${scrollY}px`);
  document.documentElement.classList.add('locked');
}

function unlock() {
  if (stack.length) return;
  document.documentElement.classList.remove('locked');
  document.body.style.removeProperty('top');
  window.scrollTo(0, scrollY);
}

function trackViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    const root = document.documentElement.style;
    root.setProperty('--vvh', `${vv.height}px`);
    root.setProperty('--kb', `${Math.max(0, window.innerHeight - vv.height - vv.offsetTop)}px`);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
}
trackViewport();

/**
 * buttons: [{label, kind:'primary'|'danger'|'plain', onClick(sheet)}]
 * isDirty: fragt vor dem Schließen nach, wenn true.
 */
export function openSheet({ title, content, buttons = [], isDirty, onClose, small = false }) {
  const titleId = nextId('sheet');
  const opener = document.activeElement;
  const errorBox = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const body = h('div', { class: 'sheet-body' }, content);
  const sheet = { body, close, requestClose, setError };

  const grip = h('button', { type: 'button', class: 'grip', 'aria-label': 'Schließen', onClick: () => requestClose() });
  const head = h('header', { class: 'sheet-head' },
    h('h2', { id: titleId, text: title }),
    h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Schließen', onClick: () => requestClose() }, icon('close')));
  const foot = buttons.length || !small ? h('footer', { class: 'sheet-foot' },
    errorBox,
    h('div', { class: 'btnrow' }, buttons.map((b) =>
      h('button', { type: 'button', class: `btn ${b.kind || 'plain'}`, onClick: () => b.onClick(sheet) }, b.label)))) : null;

  const dialog = h('dialog', { class: small ? 'sheet small' : 'sheet', 'aria-labelledby': titleId },
    h('div', { class: 'sheet-inner' }, small ? null : grip, head, body, foot));

  let downOnBackdrop = false;
  dialog.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === dialog; });
  dialog.addEventListener('click', (e) => { if (downOnBackdrop && e.target === dialog) requestClose(); });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); requestClose(); });
  // Browser dürfen "cancel" beim zweiten Escape überspringen: Sheet trotzdem sauber abräumen.
  dialog.addEventListener('close', () => cleanup());

  let startY = null;
  grip.addEventListener('pointerdown', (e) => { startY = e.clientY; });
  grip.addEventListener('pointerup', (e) => {
    if (startY !== null && e.clientY - startY > 40) requestClose();
    startY = null;
  });

  let done = false;
  function cleanup() {
    if (done) return;
    done = true;
    stack.splice(stack.indexOf(sheet), 1);
    dialog.remove();
    unlock();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    else if (!stack.length) document.getElementById('view')?.focus({ preventScroll: true });
    onClose?.();
  }

  function close() {
    if (done) return;
    dialog.close();
    cleanup();
  }

  async function requestClose() {
    if (isDirty?.()) {
      const ok = await confirmDialog({
        title: 'Eingaben verwerfen?', text: 'Deine Änderungen sind noch nicht gespeichert.', ok: 'Verwerfen', danger: true
      });
      if (!ok) return;
    }
    close();
  }

  function setError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  lock();
  stack.push(sheet);
  document.body.append(dialog);
  dialog.showModal();
  return sheet;
}

export const sheetOpen = () => stack.length > 0;

export function confirmDialog({ title, text, ok = 'OK', cancel = 'Abbrechen', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    openSheet({
      title,
      small: true,
      content: h('p', { text }),
      buttons: [
        { label: cancel, onClick: (s) => s.close() },
        { label: ok, kind: danger ? 'danger' : 'primary', onClick: (s) => { answer = true; s.close(); } }
      ],
      onClose: () => resolve(answer)
    });
  });
}

let toastTimer;
let toastExpire = null;
/** onExpire läuft, sobald die Aktion nicht mehr angeboten wird (Zeit um oder neue Meldung). */
export function toast(message, { action, onAction, onExpire, ms = 6000 } = {}) {
  const host = document.getElementById('toast');
  clearTimeout(toastTimer);
  const expire = () => {
    const fn = toastExpire;
    toastExpire = null;
    fn?.();
  };
  const hide = () => host.replaceChildren();
  expire();
  toastExpire = onExpire || null;
  host.replaceChildren(h('div', { class: 'toast' },
    h('span', { text: message }),
    action ? h('button', { type: 'button', class: 'btn plain', onClick: () => { toastExpire = null; hide(); onAction(); } }, action) : null));
  toastTimer = setTimeout(() => { hide(); expire(); }, ms);
}
