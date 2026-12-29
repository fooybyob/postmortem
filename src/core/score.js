// Scores are { cp } or { mate }. "mate: 0" means the side the score is seen from has been checkmated.

export const flip = (s) => (s.mate !== undefined ? { mate: s.mate === 0 ? 'given' : s.mate === 'given' ? 0 : -s.mate } : { cp: -s.cp });

export const isMating = (s) => s.mate === 'given' || s.mate > 0;
export const isMated = (s) => s.mate === 0 || s.mate < 0;

/** Lichess's published curve. https://lichess.org/page/accuracy */
const curve = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Winning chances from 0 to 100 as Lichess's accuracy uses them: a forced mate counts like +10. */
export function winPercent(s) {
  if (s.mate !== undefined) return curve(isMating(s) ? 1000 : -1000);
  return curve(clamp(s.cp, -1000, 1000));
}

/** Expected points from 0 to 1, used to rate moves: a forced mate counts as the full point. */
export function expectedPoints(s) {
  if (s.mate !== undefined) return isMating(s) ? 1 : 0;
  return winPercent(s) / 100;
}

export function moveAccuracy(before, after) {
  if (after >= before) return 100;
  return clamp(103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 3.166924740191411 + 1, 0, 100);
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const deviation = (xs) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

/**
 * Lichess's game accuracy: the average of a volatility-weighted mean and a harmonic mean.
 * `whiteWin` holds White's winning chances for every position, the starting one included.
 */
export function gameAccuracy(whiteWin, startColor = 'w') {
  const result = { white: null, black: null };
  if (whiteWin.length < 2) return result;
  const size = clamp(Math.floor((whiteWin.length - 1) / 10), 2, 8);
  const windows = Array(Math.max(0, Math.min(size, whiteWin.length) - 2)).fill(whiteWin.slice(0, size));
  for (let i = 0; i + size <= whiteWin.length; i++) windows.push(whiteWin.slice(i, i + size));
  const weights = windows.map((w) => clamp(deviation(w), 0.5, 12));

  const moves = { white: [], black: [] };
  for (let i = 0; i + 1 < whiteWin.length; i++) {
    const white = (i % 2 === 0) === (startColor === 'w');
    const [before, after] = white ? [whiteWin[i], whiteWin[i + 1]] : [100 - whiteWin[i], 100 - whiteWin[i + 1]];
    moves[white ? 'white' : 'black'].push([moveAccuracy(before, after), weights[i]]);
  }
  for (const side of ['white', 'black']) {
    const list = moves[side];
    if (!list.length) continue;
    const weighted = list.reduce((sum, [a, w]) => sum + a * w, 0) / list.reduce((sum, [, w]) => sum + w, 0);
    const harmonic = list.length / list.reduce((sum, [a]) => sum + 1 / Math.max(1, a), 0);
    result[side] = (weighted + harmonic) / 2;
  }
  return result;
}

/** A score seen from White's side, as text. */
export function formatScore(s) {
  if (s.mate === 'given') return '1-0';
  if (s.mate === 0) return '0-1';
  if (s.mate !== undefined) return `${s.mate < 0 ? '-' : ''}M${Math.abs(s.mate)}`;
  return `${s.cp > 0 ? '+' : ''}${(s.cp / 100).toFixed(1)}`;
}
