const SVG = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'g', 'path', 'line', 'circle', 'rect', 'text', 'polyline', 'polygon', 'defs', 'marker', 'title']);

/** h('div.card', { onclick }, child, [children]). Text is always set as text, never as markup. */
export function h(spec, ...rest) {
  const [tag, ...classes] = spec.split('.');
  const svg = SVG_TAGS.has(tag);
  const node = svg ? document.createElementNS(SVG, tag) : document.createElement(tag || 'div');
  if (classes.length) node.setAttribute('class', classes.join(' '));
  const props = rest[0] && typeof rest[0] === 'object' && !Array.isArray(rest[0]) && !(rest[0] instanceof Node) ? rest.shift() : {};
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.classList.add(...String(value).split(' ').filter(Boolean));
    else if (key === 'style') for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    else if (key === 'value' || key === 'checked') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of rest.flat(Infinity)) if (child != null && child !== false) node.append(child);
  return node;
}

/** Replaces everything inside a node. Empty values are skipped. */
export function fill(node, ...children) {
  node.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false));
}

/** True in the iPhone app. */
export const phone = Boolean(window.app.phone);

export const $ = (id) => document.getElementById(id);

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const day = (seconds) => (seconds ? dateFormat.format(seconds * 1000) : 'No date');
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const percent = (x, digits = 0) => (x == null ? '–' : `${x.toFixed(digits)}%`);
export const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Asks the main process. Rejects with a message that can be shown as it is. */
export async function call(name, ...args) {
  const { value, error } = await window.app.call(name, ...args);
  if (error) throw new Error(error);
  return value;
}

let timer;
export const hideToast = () => { $('toast').className = ''; };
export function toast(text, kind = '') {
  const box = $('toast');
  box.textContent = text;
  box.className = `show ${kind}`;
  clearTimeout(timer);
  timer = setTimeout(() => { box.className = ''; }, kind === 'bad' ? 9000 : 4500);
}
