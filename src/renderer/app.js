import { $, call, capital, fill, h, hideToast, phone, plural, toast } from './dom.js';
import { hideTip } from './charts.js';
import { gamesView } from './games.js';
import { gameView } from './game.js';
import { statsView } from './stats-view.js';
import { practiceView } from './practice.js';
import { settingsView } from './settings.js';
import { REVIEW_VERSION } from '../core/review.js';

export const store = { username: null, games: [], practice: {}, background: false, strength: 'standard' };
const views = { games: gamesView, game: gameView, stats: statsView, practice: practiceView, settings: settingsView };
const listeners = new Set();
let page = { name: 'games' };
let current = null;
let loading = null; // { text, mine } while games are being loaded, `mine` when this page asked for it
const scroll = {};

/** Games that still have to be reviewed, or reviewed again after an update. */
export const waiting = () => store.games.filter((g) => g.plies >= 2 && g.review?.version !== REVIEW_VERSION).length;

export async function refresh() {
  Object.assign(store, await call('state'));
}

export function go(name, options = {}) {
  scroll[page.name] = $('view').scrollTop;
  hideTip();
  hideToast();
  current?.leave?.();
  page = { name, ...options };
  draw();
  $('view').scrollTop = options.top ? 0 : name === 'game' ? 0 : scroll[name] ?? 0;
}

function draw() {
  current = views[page.name](page);
  $('view').dataset.page = page.name;
  fill($('view'), current.node);
  header();
  current.ready?.();
}

const ICONS = {
  games: 'M4 5h16v3H4zM4 10.5h16v3H4zM4 16h16v3H4z',
  stats: 'M4 20V11h4v9zM10 20V4h4v16zM16 20v-6h4v6z',
  practice: 'M12 3a9 9 0 1 0 9 9h-3a6 6 0 1 1-6-6zM12 9a3 3 0 1 0 3 3l6-6-3-3-5 6z',
  settings: 'M3 6h9v2H3zM16 6h5v2h-5zM13 4h2v6h-2zM3 11h3v2H3zM10 11h11v2H10zM7 9h2v6H7zM3 16h11v2H3zM18 16h3v2h-3zM15 14h2v6h-2z',
};

function header() {
  const tab = (name, label) => h('button.tab', { class: page.name === name || (name === 'games' && page.name === 'game') ? 'on' : '', title: label, 'aria-current': page.name === name ? 'page' : null, onclick: () => go(name) },
    h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: ICONS[name] })), h('span', label));
  const left = waiting();
  const nav = h('nav', { 'aria-label': 'Main' }, tab('games', 'Games'), tab('stats', 'Statistics'), tab('practice', 'Practice'), tab('settings', 'Settings'));
  const tools = [
    h('button.primary', { id: 'add', onclick: addDialog }, 'Add a game'),
    store.username && h('button.quiet', { id: 'sync', disabled: Boolean(loading), onclick: () => sync() }, 'Load new games'),
    h('div.status', loading ? loading.text : store.background && left ? `Reviewing games, ${left} left` : ''),
  ];
  if (phone) {
    fill($('top'), nav); // the tab bar; the rest stands above the list of games
    if ($('tools')) fill($('tools'), tools);
  } else fill($('top'), h('div.brand', h('img', { src: 'pieces/wN.svg', alt: '' }), h('span', 'Postmortem')), nav, tools);
  const start = document.querySelector('.welcome form button');
  if (!start) return;
  start.disabled = Boolean(loading);
  start.textContent = loading ? 'Loading…' : 'Load my games';
  document.querySelector('.welcome .loading').textContent = loading?.text ?? '';
}

export async function sync({ quiet = false } = {}) {
  if (loading) return;
  const run = { text: 'Asking chess.com…', mine: true };
  loading = run;
  header();
  const before = store.games.length;
  try {
    const { added } = await call('sync');
    if (loading !== run) return;
    await refresh();
    if (added) toast(`${plural(added, 'new game')} added.`);
    else if (!store.games.length) toast(`${store.username} has no finished games on chess.com yet.`);
    else if (!quiet) toast('No new games. chess.com can take up to a day to list the latest ones.');
  } catch (error) {
    if (loading !== run) return;
    await refresh().catch(() => {}); // what arrived before the error is kept
    if (!quiet) toast(error.message, 'bad');
  }
  if (loading !== run) return; // the username changed meanwhile, and that started a new load
  loading = null;
  // The list of games keeps itself up to date. Redrawing it would lose what is being typed.
  afterChange(before);
}

/** Shows new games on the page that is open. The list of games keeps itself up to date: redrawing it would lose what is being typed. */
function afterChange(before) {
  const welcoming = !before && store.games.length && ['games', 'practice', 'stats'].includes(page.name);
  if (welcoming || (page.name === 'stats' && store.games.length !== before)) draw();
  else header();
}

/** Saves the username and loads its games. Rejects when there is no such player. */
export async function changeUser(name) {
  await call('setUser', name);
  loading = null;
  await refresh();
  header();
  await sync();
}

export async function addDialog() {
  const box = $('dialog');
  const field = h('textarea', { id: 'paste', rows: 9, spellcheck: 'false', placeholder: 'https://www.chess.com/game/live/…   or   1. e4 e5 2. Nf3 …' });
  const problem = h('p.problem', { role: 'alert' });
  const submit = h('button.primary', { type: 'submit' }, 'Add');
  let open = true;
  box.addEventListener('close', () => { open = false; }, { once: true });
  const add = async (event) => {
    event.preventDefault();
    if (!field.value.trim() || submit.disabled) return;
    submit.disabled = true;
    submit.textContent = 'Adding…';
    problem.textContent = '';
    const stop = listen((e) => { if (e.type === 'adding') submit.textContent = `Adding ${e.done.toLocaleString()} of ${e.total.toLocaleString()}…`; });
    const before = store.games.length;
    try {
      const result = await call('addText', field.value);
      await refresh();
      if (open) {
        box.close();
        go(...(result.ids.length === 1 ? ['game', { id: result.ids[0] }] : ['games']));
      } else afterChange(before); // closed meanwhile: the games are added, but the page stays as it is
      const parts = [result.added && `${plural(result.added, 'game')} added`, result.known && `${plural(result.known, 'game')} already here`, result.errors.length && `${result.errors.length} could not be read`].filter(Boolean);
      toast(`${capital(parts.join(', '))}.`);
    } catch (error) {
      if (!open) toast(error.message, 'bad');
      problem.textContent = error.message;
      submit.disabled = false;
      submit.textContent = 'Add';
    } finally {
      stop();
    }
  };
  fill(box, h('form', { onsubmit: add },
    h('h2', 'Add a game'),
    h('label', { for: 'paste' }, `Paste a chess.com game link or the PGN text of a finished game.${phone ? '' : ' You can also drop a PGN file here.'}`),
    field, problem,
    h('div.actions',
      phone && h('button.quiet', { type: 'button', onclick: async () => { field.value = await call('readClipboard') || field.value; } }, 'Paste'),
      h('button.quiet', { type: 'button', onclick: () => box.close() }, 'Cancel'), submit)));
  box.showModal();
  if (phone) return; // reading the clipboard there asks for permission every time, so only on Paste
  try {
    const text = await call('readClipboard');
    if (!field.value && (/chess\.com\/\S*game\//.test(text) || /\[Event "/.test(text))) { field.value = text; field.select(); }
  } catch { /* an empty box is fine */ }
}

/** Views can follow what happens in the background while they are open. */
export function listen(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

window.app.onEvent(async (event) => {
  if (event.type === 'command') {
    await started;
    if (event.command === 'add') return $('dialog').open || addDialog();
    return store.username ? sync() : go('settings');
  }
  if (event.type === 'sync') {
    loading ??= {};
    loading.text = `Loading ${event.month.split('/').reverse().join('/')}, ${event.added} new so far`;
    header();
  }
  if (event.type === 'sync-end') {
    if (!loading?.mine) loading = null;
    header();
  }
  if (event.type === 'reviewed') {
    const i = store.games.findIndex((g) => g.id === event.id);
    if (i >= 0) store.games[i] = event.entry;
    header();
  }
  for (const fn of listeners) fn(event);
});

addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const text = e.dataTransfer.files[0] ? await e.dataTransfer.files[0].text() : e.dataTransfer.getData('text');
  if (!text) return;
  if (!$('dialog').open) await addDialog();
  $('paste').value = text;
});

/** Looks for new games when the app opens or comes back to the front. Being offline is fine. */
function lookForGames() {
  if (store.username && Date.now() - (store.lastLoaded ?? 0) > 10 * 60 * 1000) sync({ quiet: true });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) started.then(lookForGames); });

const started = refresh().then(() => {
  if (store.damaged.length) {
    toast(`${plural(store.damaged.length, 'file')} in the archive ${store.damaged.length === 1 ? 'was damaged and has' : 'were damaged and have'} been set aside.${store.username ? ' Games from chess.com are loaded again.' : ' Enter your username again in Settings.'}`, 'bad');
  }
  draw();
  lookForGames();
}).catch((error) => toast(error.message, 'bad'));
