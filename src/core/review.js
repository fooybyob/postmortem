import { Chess } from 'chess.js';
import { PIECE_VALUE, captureGain, loosePieces, passTurn, playLine, positionKey, toUci } from './position.js';
import { expectedPoints, flip, gameAccuracy, isMating, winPercent } from './score.js';
import { baseSeconds } from './pgn.js';
import { explain } from './explain.js';

export const REVIEW_VERSION = 3;

/** Label, chess notation mark, and whether it counts as an error. */
export const RATINGS = {
  brilliant: { label: 'Brilliant', mark: '!!' },
  great: { label: 'Great', mark: '!' },
  best: { label: 'Best', mark: '' },
  excellent: { label: 'Excellent', mark: '' },
  good: { label: 'Good', mark: '' },
  book: { label: 'Book', mark: '' },
  forced: { label: 'Only move', mark: '' },
  inaccuracy: { label: 'Inaccuracy', mark: '?!' },
  miss: { label: 'Missed chance', mark: '?', error: true },
  mistake: { label: 'Mistake', mark: '?', error: true },
  blunder: { label: 'Blunder', mark: '??', error: true },
};
export const isError = (rating) => Boolean(RATINGS[rating]?.error);

/** The score of a finished position from the side to move, or null when play goes on. */
export function finalScore(fen) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { mate: 0 };
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { cp: 0 };
  return null;
}

/** Why a game that reached its last position is drawn by the rules about repeating and progress. */
export function drawnByRule(positions) {
  const last = positions.at(-1);
  if (finalScore(last)) return null;
  if (positions.filter((fen) => positionKey(fen) === positionKey(last)).length >= 3) return 'repetition';
  return Number(last.split(' ')[4]) >= 100 ? 'fifty' : null;
}

/** chess.com's published cut-offs for expected points lost. */
export function rateByLoss(loss) {
  if (loss <= 0.0005) return 'best';
  if (loss <= 0.02) return 'excellent';
  if (loss <= 0.05) return 'good';
  if (loss <= 0.1) return 'inaccuracy';
  if (loss <= 0.2) return 'mistake';
  return 'blunder';
}

/** Opening / middlegame / endgame, by what is left on the board. */
export function phaseOf(fen, moveNumber) {
  let pieces = 0;
  let material = 0;
  for (const c of fen.split(' ')[0]) {
    const type = c.toLowerCase();
    if (!'nbrq'.includes(type)) continue;
    pieces += 1;
    material += PIECE_VALUE[type];
  }
  if (pieces <= 6 || material <= 26) return 'endgame';
  return moveNumber <= 10 && pieces >= 11 ? 'opening' : 'middlegame';
}

/** A real piece sacrifice: the opponent can take a piece for less than it is worth. */
function sacrifices(move) {
  const takenFirst = move.captured ? PIECE_VALUE[move.captured] : 0;
  const nowLoose = loosePieces(move.after);
  if (!nowLoose.length) return false;
  const before = passTurn(move.before);
  const wasLoose = before ? new Set(loosePieces(before).map((p) => p.square)) : null;
  return nowLoose.some((p) => {
    if (p.gain - takenFirst < 2) return false;
    if (p.square === move.to) return !wasLoose?.has(move.from); // moving a lost piece is no sacrifice
    return wasLoose ? !wasLoose.has(p.square) : false;
  });
}

function specialRating({ move, lossNow, before, after, secondBest, previous }) {
  if (lossNow > 0.02) return null;
  const alternative = secondBest ? expectedPoints(secondBest) : null;
  if (after >= 0.5 && (alternative === null || alternative < 0.9) && !move.promotion && sacrifices(move)) return 'brilliant';
  const recapture = previous?.captured && previous.to === move.to;
  const freePiece = move.captured && captureGain(move) >= 2;
  if (lossNow <= 0.0005 && alternative !== null && before - alternative >= 0.15 && before >= 0.45 && !recapture && !freePiece) return 'great';
  return null;
}

/**
 * Turns engine output into a review.
 * `evals[i]` belongs to the position before move i (the last one to the final position) and is
 * { lines: [{ score, pv }] } seen from the side to move, best line first.
 */
export async function buildReview({ moves, clocks, timeControl, evals, book, pause = async () => {} }) {
  const start = moves[0].before;
  const positions = [start, ...moves.map((m) => m.after)];
  const drawn = drawnByRule(positions);
  const scoreAt = (i) => (drawn && i === moves.length ? { cp: 0 } : finalScore(positions[i]) ?? evals[i].lines[0].score);
  const scores = positions.map((_, i) => scoreAt(i)); // side to move
  const white = scores.map((s, i) => (positions[i].split(' ')[1] === 'w' ? s : flip(s)));
  const base = baseSeconds(timeControl);

  const out = [];
  let inBook = true;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const [best, second] = evals[i].lines;
    const playedBest = best.pv[0] === toUci(move);
    const before = expectedPoints(scores[i]);
    const after = 1 - expectedPoints(scores[i + 1]);
    const loss = playedBest || move.san.endsWith('#') ? 0 : Math.max(0, before - after);

    // Named traps are in the opening list too; a blunder or a checkmate is worth more than its name.
    inBook = inBook && positionKey(move.after) in book && loss <= 0.2 && !move.san.endsWith('#');

    const legal = new Chess(move.before).moves().length;
    let rating;
    if (inBook) rating = 'book';
    else if (move.san.endsWith('#')) rating = 'best';
    else if (legal === 1) rating = 'forced';
    else {
      rating = specialRating({ move, lossNow: loss, before, after, secondBest: second?.score, previous: moves[i - 1] }) ?? rateByLoss(loss);
      if (isError(rating) && i > 0) {
        const gift = Math.max(0, expectedPoints(scores[i - 1]) - (1 - before));
        const heldBefore = 1 - expectedPoints(scores[i - 1]);
        // The opponent erred, and this move only hands the chance back without ending up worse than before it.
        if (gift >= 0.1 && !out[i - 1].forced && after >= heldBefore - 0.05) rating = 'miss';
      }
      const quickMate = isMating(scores[i]) && scores[i].mate <= 3;
      const mateGone = !isMating(flip(scores[i + 1]));
      if (quickMate && mateGone && !isError(rating)) rating = 'miss';
      // Walking into a very short mate matters even when the position was already bad.
      const theirs = scores[i + 1];
      const wasMated = scores[i].mate !== undefined && scores[i].mate < 0;
      if (theirs.mate > 0 && theirs.mate <= 2 && !wasMated && !isError(rating)) rating = 'mistake';
    }

    const bestLine = playLine(move.before, best.pv, 8);
    const over = drawn && i === moves.length - 1 ? drawn : null;
    const reply = over ? [] : playLine(move.after, evals[i + 1]?.lines[0]?.pv ?? [], 8);
    const item = {
      san: move.san,
      uci: toUci(move),
      color: move.color,
      score: white[i + 1],
      rating,
      forced: legal === 1 || undefined,
      loss: round(loss, 4),
      phase: phaseOf(move.before, Number(move.before.split(' ')[5])),
      best: { uci: best.pv[0], san: bestLine[0]?.san ?? null },
      line: bestLine.map((m) => m.san),
      reply: reply.map((m) => m.san),
    };
    if (isError(rating)) Object.assign(item, { fen: move.before, previous: i ? squaresOf(moves[i - 1]) : null }); // for practice
    if (clocks) {
      item.clock = clocks[i];
      if (base) item.lowClock = clocks[i] <= base * 0.1;
    }
    item.why = explain({ move, item, previous: moves[i - 1], scoreBefore: scores[i], scoreAfter: flip(scores[i + 1]), bestLine, reply, drawn: over });
    out.push(item);
    await pause();
  }

  const accuracy = gameAccuracy(white.map(winPercent), start.split(' ')[1]);
  return {
    version: REVIEW_VERSION,
    startScore: white[0],
    accuracy: { white: round(accuracy.white, 1), black: round(accuracy.black, 1) },
    moves: out,
    summary: { white: summarize(out, white, 'w'), black: summarize(out, white, 'b') },
  };
}

/** The numbers the statistics page needs, small enough to keep for every game. */
function summarize(moves, white, color) {
  const chances = white.map((s) => (color === 'w' ? expectedPoints(s) : expectedPoints(flip(s))));
  const mine = moves.filter((m) => m.color === color);
  // Once a game is decided there is little left to lose, so those moves would make a phase or a low clock look harmless.
  const open = moves.filter((m, i) => m.color === color && chances[i] >= 0.1 && chances[i] <= 0.9);
  const tally = (list) => ({ moves: list.length, errors: list.filter((m) => isError(m.rating)).length });
  const phases = {};
  for (const phase of ['opening', 'middlegame', 'endgame']) {
    const list = open.filter((m) => m.phase === phase);
    if (list.length) phases[phase] = tally(list);
  }
  const timed = open.filter((m) => m.lowClock !== undefined);
  const counts = {};
  for (const m of mine) counts[m.rating] = (counts[m.rating] ?? 0) + 1;
  return {
    counts,
    phases,
    clock: timed.length ? { low: tally(timed.filter((m) => m.lowClock)), normal: tally(timed.filter((m) => !m.lowClock)) } : null,
    // Held for two positions in a row, so one stray evaluation does not count.
    wasWinning: heldFor(chances, (c) => c >= 0.8),
    wasLosing: heldFor(chances, (c) => c <= 0.2),
    lastChance: round(chances.at(-1), 3),
  };
}

const squaresOf = ({ from, to }) => ({ from, to });
const heldFor = (xs, test) => xs.some((x, i) => i > 0 && test(x) && test(xs[i - 1]));
const round = (x, digits) => (x === null ? null : Number(x.toFixed(digits)));
