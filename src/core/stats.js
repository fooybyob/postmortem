import { isError } from './review.js';

const DAY = 86400;

/** The user's side in a game, or null when they did not play it. */
export function sideOf(game, username) {
  const me = username?.toLowerCase();
  if (!me) return null;
  return game.white.name.toLowerCase() === me ? 'white' : game.black.name.toLowerCase() === me ? 'black' : null;
}

export function outcome(game, side) {
  if (!game.winner) return null;
  return game.winner === 'draw' ? 'draw' : game.winner === side ? 'win' : 'loss';
}

/** The user's finished games as flat rows, oldest first. */
export function rowsFor(games, username, { speed = 'all', color = 'all', days = 0 } = {}, now = Date.now() / 1000) {
  const rows = [];
  for (const game of games) {
    const side = sideOf(game, username);
    const result = side && outcome(game, side);
    if (!result) continue;
    if (speed !== 'all' && game.speed !== speed) continue;
    if (color !== 'all' && side !== color) continue;
    if (days && !(game.endedAt >= now - days * DAY)) continue;
    rows.push({
      id: game.id, game, side, result, speed: game.speed, at: game.endedAt, rating: game[side].rating, ending: game.ending,
      opening: game.opening?.name ?? null, accuracy: game.review?.accuracy[side] ?? null, summary: game.review?.summary[side] ?? null,
    });
  }
  return rows.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

export function record(rows) {
  const r = { games: rows.length, win: 0, draw: 0, loss: 0 };
  for (const row of rows) r[row.result] += 1;
  r.winRate = rows.length ? (100 * r.win) / rows.length : null;
  return r;
}

export const average = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

const groupBy = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const k = key(row);
    if (k == null) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(row);
  }
  return groups;
};

/** Average of the last `size` games at every point. */
export function rolling(values, size) {
  return values.map((_, i) => average(values.slice(Math.max(0, i - size + 1), i + 1)));
}

export function statistics(rows) {
  const reviewed = rows.filter((r) => r.summary && r.accuracy !== null);
  const blunders = reviewed.map((r) => r.summary.counts.blunder ?? 0);

  const phases = ['opening', 'middlegame', 'endgame'].map((phase) => {
    const list = reviewed.map((r) => r.summary.phases[phase]).filter(Boolean);
    const moves = sum(list, 'moves');
    return { phase, moves, errors: sum(list, 'errors'), games: list.length, rate: moves ? (100 * sum(list, 'errors')) / moves : null };
  });

  const timed = reviewed.map((r) => r.summary.clock).filter(Boolean);
  const pace = (key) => {
    const list = timed.map((c) => c[key]);
    const moves = sum(list, 'moves');
    return { moves, errors: sum(list, 'errors'), rate: moves ? (100 * sum(list, 'errors')) / moves : null };
  };

  const losses = rows.filter((r) => r.result === 'loss');
  const winning = reviewed.filter((r) => r.summary.wasWinning);
  const losing = reviewed.filter((r) => r.summary.wasLosing);
  const lostOnTime = losses.filter((r) => r.ending === 'time');

  const openings = [...groupBy(rows, (r) => (r.opening ? `${r.side}|${r.opening.split(':')[0]}` : null))].map(([key, list]) => {
    const [side, name] = key.split('|');
    const known = list.filter((r) => r.accuracy !== null);
    return { side, name, ...record(list), accuracy: average(known.map((r) => r.accuracy)) };
  }).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));

  return {
    record: record(rows),
    reviewed: reviewed.length,
    accuracy: average(reviewed.map((r) => r.accuracy)),
    blundersPerGame: average(blunders),
    cleanGames: reviewed.filter((r) => !Object.keys(r.summary.counts).some(isError)).length,
    accuracyOverTime: reviewed.map((r) => ({ id: r.id, at: r.at, value: r.accuracy, game: r.game })),
    ratingOverTime: rows.filter((r) => r.rating && r.at).map((r) => ({ id: r.id, at: r.at, value: r.rating, game: r.game, speed: r.speed })),
    byColor: ['white', 'black'].map((side) => ({ key: side, ...record(rows.filter((r) => r.side === side)) })),
    bySpeed: [...groupBy(rows, (r) => r.speed)].map(([key, list]) => ({ key, ...record(list) })).sort((a, b) => b.games - a.games),
    openings,
    phases,
    clock: timed.length ? { games: timed.length, low: pace('low'), normal: pace('normal') } : null,
    lossesBy: [...groupBy(losses, (r) => r.ending ?? 'other')].map(([ending, list]) => ({ ending, games: list.length })).sort((a, b) => b.games - a.games),
    lostOnTime: { games: lostOnTime.length, losses: losses.length, whileAhead: lostOnTime.filter((r) => r.summary?.lastChance >= 0.8).length, reviewed: lostOnTime.filter((r) => r.summary).length },
    conversion: { winning: winning.length, won: winning.filter((r) => r.result === 'win').length, losing: losing.length, saved: losing.filter((r) => r.result !== 'loss').length },
  };
}

const sum = (list, key) => list.reduce((total, item) => total + item[key], 0);
