import { rolling, rowsFor, sideOf, statistics } from '../core/stats.js';
import { bars, resultBars, trend } from './charts.js';
import { capital, fill, h, percent, phone, plural } from './dom.js';
import { go, store } from './app.js';
import { select, speeds, welcome } from './games.js';

const filter = { speed: 'all', color: 'all', days: '0' };

export function statsView() {
  if (!store.games.length) return { node: welcome() };
  if (!store.username) return { node: h('div.page', h('p.empty', 'Statistics need to know which player you are. Add your chess.com username in ', h('button.link', { onclick: () => go('settings') }, 'Settings'), '.')) };
  const body = h('div.stats');
  const set = (key) => (value) => { filter[key] = value; draw(); };
  const draw = () => fill(body, content());
  draw();
  return {
    node: h('div.page',
      h('h1.page-title', 'Statistics'),
      h('div.filters',
        select('s-speed', 'Speed', filter.speed, [['all', 'All'], ...speeds().map((s) => [s, capital(s)])], set('speed')),
        select('s-color', 'Colour', filter.color, [['all', 'Both'], ['white', 'White'], ['black', 'Black']], set('color')),
        select('s-days', 'Period', filter.days, [['0', 'All time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']], set('days'))),
      body),
  };
}

const card = (title, note, ...content) => h('section.card', h('h2', title), note && h('p.faint', note), content);
const tile = (value, label) => h('div.tile', h('strong', value), h('span', label));
const open = (p) => go('game', { id: p.id });
const per100 = (v) => v.toFixed(1);

function content() {
  const rows = rowsFor(store.games, store.username, { ...filter, days: Number(filter.days) });
  if (!rows.length) {
    const any = store.games.some((g) => sideOf(g, store.username));
    return [h('p.empty', any ? 'No games match these filters.' : `None of the games here were played by ${store.username}.`)];
  }
  const s = statistics(rows);
  const out = [];

  out.push(h('div.tiles',
    tile(s.record.games.toLocaleString(), s.record.games === 1 ? 'game' : 'games'),
    tile(percent(s.record.winRate), 'won'),
    tile(percent(s.accuracy, 1), 'average accuracy'),
    tile(s.blundersPerGame == null ? '–' : s.blundersPerGame.toFixed(1), 'blunders per game')));
  if (s.reviewed < rows.length) out.push(h('p.note', s.reviewed
    ? `Accuracy, blunders, clock and phase numbers use the ${s.reviewed} of ${plural(rows.length, 'game')} reviewed so far.`
    : 'Accuracy, blunders, clock and phase numbers appear once games have been reviewed.'));

  if (s.accuracyOverTime.length >= 3) {
    const values = s.accuracyOverTime.map((p) => p.value);
    out.push(card('Accuracy', `The line is the average of the last 10 games. Each dot is one game; ${phone ? 'tap' : 'click'} it to open the game.`,
      trend({ points: s.accuracyOverTime, smooth: rolling(values, 10), max: 100, format: (v) => percent(v, v % 1 ? 1 : 0), label: 'Accuracy per game', onPick: open })));
  }

  const ratingSpeed = filter.speed === 'all' ? s.bySpeed[0]?.key : filter.speed;
  const rating = s.ratingOverTime.filter((p) => p.speed === ratingSpeed);
  if (rating.length >= 3) out.push(card(`${capital(ratingSpeed)} rating`, `After each of ${plural(rating.length, 'game')}, oldest to newest.`,
    trend({ points: rating, dots: false, format: (v) => String(Math.round(v)), label: `${ratingSpeed} rating`, onPick: open })));

  const groups = [
    ...(filter.color === 'all' ? s.byColor.filter((r) => r.games).map((r) => ({ ...r, label: `As ${r.key}` })) : []),
    ...(filter.speed === 'all' && s.bySpeed.length > 1 ? s.bySpeed.map((r) => ({ ...r, label: capital(r.key) })) : []),
  ];
  out.push(card('Results', null, resultBars(groups.length ? groups : [{ ...s.record, label: 'All' }])));

  const phases = s.phases.filter((p) => p.moves);
  const column = [];
  if (phases.length) column.push(card('Where mistakes happen', 'Mistakes, blunders and missed chances per 100 of your moves, while the game was still open (a 10 to 90% chance to win).',
    bars(phases.map((p) => ({ label: capital(p.phase), value: p.rate, note: `${p.moves.toLocaleString()} moves` })), per100)));

  if (s.lossesBy.length) column.push(card('How you lose', null,
    bars(s.lossesBy.slice(0, 5).map((l) => ({ label: capital(l.ending), value: l.games, tone: 'loss' })), String)));
  if (column.length) out.push(h('div.column', column));

  if (s.clock) {
    const { low, normal } = s.clock;
    const t = s.lostOnTime;
    out.push(card('Time trouble', 'Mistakes per 100 moves with less than a tenth of your starting time left, compared with the rest. Only while the game was still open.',
      low.moves < 20 ? h('p', 'Too few moves with a low clock to compare yet.')
        : bars([{ label: 'Clock low', value: low.rate, note: `${low.moves.toLocaleString()} moves`, tone: 'strong' }, { label: 'Enough time', value: normal.rate, note: `${normal.moves.toLocaleString()} moves` }], per100),
      t.games > 0 && h('p', `${t.games} of your ${plural(t.losses, 'loss', 'losses')} ${t.games === 1 ? 'was' : 'were'} on time${t.whileAhead ? `. ${t.reviewed < t.games ? `Of the ${t.reviewed} reviewed, ${t.whileAhead}` : t.whileAhead} ${t.whileAhead === 1 ? 'was' : 'were'} lost from a winning position` : ''}.`)));
  }

  const c = s.conversion;
  if (c.winning || c.losing) out.push(card('Holding on', `From ${plural(s.reviewed, 'reviewed game')}. Winning means at least an 80% chance, losing at most 20%.`,
    h('div.pair',
      h('div', h('strong', c.winning ? percent((100 * c.won) / c.winning) : '–'), h('span', `of winning positions won (${c.won} of ${c.winning})`)),
      h('div', h('strong', c.losing ? percent((100 * c.saved) / c.losing) : '–'), h('span', `of losing positions saved (${c.saved} of ${c.losing})`)))));

  const openings = s.openings.filter((o) => o.games >= 3).slice(0, 12);
  if (openings.length) out.push(h('section.card.wide', h('h2', 'Openings'), h('p.faint', 'Openings you have played at least three times.'),
    h('table', h('thead', h('tr', ['Opening', 'You play', 'Games', 'Won', 'Accuracy'].map((t) => h('th', t)))),
      h('tbody', openings.map((o) => h('tr', h('td', o.name), h('td', capital(o.side)), h('td', String(o.games)), h('td', percent(o.winRate)), h('td', percent(o.accuracy, 1))))))));
  return out;
}
