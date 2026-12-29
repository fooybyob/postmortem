import { outcome, sideOf } from '../core/stats.js';
import { call, capital, day, fill, h, percent, phone, plural, toast } from './dom.js';
import { addDialog, changeUser, go, listen, refresh, store, waiting } from './app.js';

const filter = { text: '', result: 'all', color: 'all', speed: 'all' };
let shown = 100;
/** "120+1" -> "2 | 1" */
function clockLabel(control) {
  const m = /^(\d+)(?:\+(\d+))?$/.exec(control ?? '');
  if (!m) {
    const days = Number(/^1\/(\d+)$/.exec(control ?? '')?.[1]) / 86400;
    return days ? `${plural(days, 'day')} a move` : '';
  }
  if (m[2]) return `${m[1] % 60 ? `${m[1]} sec` : m[1] / 60} | ${m[2]}`;
  return m[1] % 60 ? `${m[1]} sec` : `${m[1] / 60} min`;
}
const RESULT = { win: 'Won', loss: 'Lost', draw: 'Drawn' };

export function select(id, label, value, options, onchange) {
  return h('label.pick', label, h('select', { id, onchange: (e) => onchange(e.target.value) }, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))));
}
export const speeds = () => ['blitz', 'rapid', 'bullet', 'daily', 'other'].filter((s) => store.games.some((g) => g.speed === s));

export function welcome() {
  const field = h('input', { id: 'username', autocomplete: 'off', spellcheck: 'false', placeholder: 'Your chess.com username', value: store.username ?? '' });
  const button = h('button.primary', 'Load my games');
  return h('section.welcome',
    h('h1', 'Every game you have played, reviewed'),
    h('p', `Enter your chess.com username to load your finished games. No password is needed, and everything is kept on this ${phone ? 'iPhone' : 'computer'}.`),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!field.value.trim()) return field.focus();
        button.disabled = true;
        button.textContent = 'Loading…';
        await changeUser(field.value).catch((error) => toast(error.message, 'bad'));
        button.disabled = false;
        button.textContent = 'Load my games';
      },
    }, field, button),
    h('p.loading', { 'aria-live': 'polite' }),
    h('p', 'Or ', h('button.link', { onclick: addDialog }, 'add a single game'), ' from a link or PGN.'));
}

export function gamesView() {
  if (!store.games.length) return { node: welcome() };
  const list = h('div.list', { role: 'list' });
  const count = h('div.count');
  const banner = h('div');
  const cells = new Map();

  const matching = () => store.games.filter((g) => {
    const side = sideOf(g, store.username);
    if (filter.color !== 'all' && side !== filter.color) return false;
    if (filter.speed !== 'all' && g.speed !== filter.speed) return false;
    if (filter.result !== 'all' && (!side || outcome(g, side) !== filter.result)) return false;
    const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = `${g.white.name} ${g.black.name} ${g.opening?.name ?? ''} ${g.ending ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  const score = (g) => {
    if (!g.review) return g.plies < 2 ? h('span.faint', 'Too short') : h('span.open', 'Review');
    const side = sideOf(g, store.username);
    return ['white', 'black'].map((c) => h('span', { class: c === side ? 'me' : 'faint' }, g.review.accuracy[c]?.toFixed(1) ?? '–'));
  };
  const blunders = (g) => {
    const side = sideOf(g, store.username);
    return g.review && side ? String(g.review.summary[side].counts.blunder ?? 0) : '–';
  };

  const row = (g) => {
    const side = sideOf(g, store.username);
    const result = side && outcome(g, side);
    const cell = h('span.score', score(g));
    const errors = h('span.num', blunders(g));
    cells.set(g.id, { cell, errors });
    const points = (c) => (!g.winner ? '–' : g.winner === 'draw' ? '½' : g.winner === c ? '1' : '0');
    const player = (c) => h('span', h('span.side', { class: c }), h('span', { class: c === side ? 'me' : '' }, g[c].name), g[c].rating && h('span.faint', `(${g[c].rating})`));
    return h('div', { role: 'listitem' }, h('button.game-row', { onclick: () => go('game', { id: g.id }) },
      h('span.speed', h('b', g.speed === 'other' ? '–' : capital(g.speed)), h('span.faint', clockLabel(g.timeControl))),
      h('span.players', player('white'), player('black')),
      h('span.points', h('span', points('white')), h('span', points('black'))),
      h('span.result', { class: result ?? 'none', title: result ? RESULT[result] : 'No result', 'aria-label': result ? RESULT[result] : 'No result' }, { win: '+', loss: '−', draw: '=' }[result] ?? '·'),
      h('span.opening', g.opening?.name ?? 'Unusual opening'),
      cell, errors,
      h('span.num', String(Math.ceil(g.plies / 2))),
      h('span.when', day(g.endedAt))));
  };

  const draw = () => {
    const games = matching();
    cells.clear();
    count.textContent = games.length === store.games.length ? plural(games.length, 'game') : `${games.length} of ${plural(store.games.length, 'game')}`;
    fill(list, games.slice(0, shown).map(row),
      ...(games.length > shown ? [h('button.quiet.more', { onclick: () => { shown += 200; draw(); } }, `Show more (${games.length - shown} left)`)] : []),
      ...(games.length ? [] : [h('p.empty', 'No games match. ', h('button.link', { onclick: () => { Object.assign(filter, { text: '', result: 'all', color: 'all', speed: 'all' }); go('games', { top: true }); } }, 'Clear the filters'))]));
  };

  const drawBanner = () => {
    const left = waiting();
    fill(banner, (left && !store.background ? [h('div.banner',
      h('span', `${plural(left, 'game')} not reviewed yet. Reviewing runs in the background and fills in your statistics.`),
      h('button.primary', { onclick: async () => { store.background = true; await call('setBackground', true); go('games'); } }, left === 1 ? 'Review it' : 'Review them all'))] : []));
  };

  const set = (key) => (value) => { filter[key] = value; shown = 100; draw(); };
  draw();
  drawBanner();
  const stop = listen((event) => {
    if (event.type === 'games') refresh().then(() => { draw(); drawBanner(); });
    if (event.type !== 'reviewed') return;
    const known = cells.get(event.id);
    if (known) { fill(known.cell, score(event.entry)); known.errors.textContent = blunders(event.entry); }
    drawBanner();
  });
  return {
    leave: stop,
    node: h('div.page',
      h('h1.page-title', 'Game history'),
      phone && h('div', { id: 'tools' }),
      banner,
      h('div.filters',
        h('input', { id: 'search', type: 'search', 'aria-label': 'Search games', placeholder: 'Search opponent or opening', value: filter.text, oninput: (e) => set('text')(e.target.value) }),
        select('f-result', 'Result', filter.result, [['all', 'All'], ['win', 'Won'], ['loss', 'Lost'], ['draw', 'Drawn']], set('result')),
        select('f-color', 'Colour', filter.color, [['all', 'Both'], ['white', 'White'], ['black', 'Black']], set('color')),
        select('f-speed', 'Speed', filter.speed, [['all', 'All'], ...speeds().map((s) => [s, capital(s)])], set('speed')),
        count),
      h('div.list-box', h('div.game-row.head', { 'aria-hidden': 'true' }, ['Speed', 'Players', 'Result', '', 'Opening', 'Accuracy', 'Blunders', 'Moves', 'Date'].map((t) => h('span', t))), list)),
  };
}
