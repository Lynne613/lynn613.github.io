// Small DOM helpers. No inline styles or scripts (the page's CSP forbids them); sizes are set through the CSSOM.
const SVG = 'http://www.w3.org/2000/svg';

/** h('button.btn.primary', {onclick}, 'text', child...) */
export function h(spec, attrs = {}, ...children) {
  if (typeof attrs !== 'object' || attrs === null || attrs instanceof Node || Array.isArray(attrs)) { children.unshift(attrs); attrs = {}; }
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'text') el.textContent = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function icon(name, label) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'icon');
  if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); } else svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `icons/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

/** Vietnamese text, marked for screen readers and fonts. */
export const vi = (text, cls = '') => h(`span${cls ? '.' + cls.split(' ').join('.') : ''}`, { lang: 'vi' }, text);

export function bar(fraction) {
  const fill = h('i');
  fill.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
  return h('div.bar', { role: 'presentation' }, fill);
}

/** Replaces the page and moves focus to its first heading, so screen readers hear the new screen. */
export function mount(root, node, { focus = true } = {}) {
  root.replaceChildren(node);
  if (focus) {
    const target = node.querySelector('[data-focus]') ?? node.querySelector('h1, h2');
    if (target) { target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
  }
  window.scrollTo(0, 0);
}

let live;
/** Says something politely to screen readers. */
export function announce(text) {
  live ??= document.getElementById('live');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => { live.textContent = text; });
}

/** A modal dialog; resolves with the value of the button pressed (or null). */
export function ask(title, body, buttons) {
  return new Promise(resolve => {
    const dialog = h('dialog', { 'aria-labelledby': 'dlg-title' },
      h('div.stack', h('h2', { id: 'dlg-title' }, title), body,
        h('div.row', buttons.map(b => h(`button.btn${b.primary ? '.primary' : ''}${b.danger ? '.danger' : ''}`, {
          type: 'button', onclick: () => { dialog.close(); resolve(b.value); },
        }, b.label)))));
    dialog.addEventListener('cancel', () => resolve(null));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function fmtDate(time) {
  const d = new Date(time);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/** True on phones and tablets, where single-key shortcuts and typed answers are off by default. */
export const touchFirst = () => matchMedia('(pointer: coarse)').matches;
