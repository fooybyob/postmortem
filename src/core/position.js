import { Chess } from 'chess.js';

export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
export const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export const other = (color) => (color === 'w' ? 'b' : 'w');

/** Board, side to move, castling and en passant: what makes two positions the same. */
export const positionKey = (fen) => fen.split(' ').slice(0, 4).join(' ');

export function parseUci(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

export const toUci = (move) => move.from + move.to + (move.promotion ?? '');

/** Plays engine moves from a position. Stops at the first one that does not fit. */
export function playLine(fen, uciMoves, limit = Infinity) {
  const chess = new Chess(fen);
  const moves = [];
  for (const uci of uciMoves.slice(0, limit)) {
    try {
      moves.push(chess.move(parseUci(uci)));
    } catch {
      break;
    }
  }
  return moves;
}

/** Material on the board in pawns, White minus Black. */
export function materialBalance(fen) {
  let total = 0;
  for (const c of fen.split(' ')[0]) {
    const value = PIECE_VALUE[c.toLowerCase()];
    if (!value || value === 100) continue;
    total += c === c.toLowerCase() ? -value : value;
  }
  return total;
}

/** The same position with the other side to move, or null when that is not a legal position. */
export function passTurn(fen) {
  const parts = fen.split(' ');
  const chess = new Chess(fen);
  if (chess.inCheck()) return null;
  parts[1] = other(parts[1]);
  parts[3] = '-';
  return parts.join(' ');
}

const gainOf = (move) =>
  (move.captured ? PIECE_VALUE[move.captured] : 0) + (move.promotion ? PIECE_VALUE[move.promotion] - 1 : 0);

/** Material the side to move wins by capturing on `square`, if both sides trade there sensibly. */
export function exchangeGain(fen, square) {
  const chess = new Chess(fen);
  const target = chess.get(square);
  if (!target || target.color === chess.turn() || target.type === 'k') return 0;
  const take = bestTake(chess, square);
  if (!take) return 0;
  chess.move(take);
  return Math.max(0, gainOf(take) - exchangeGain(chess.fen(), square));
}

/** What a particular capture nets once the other side has recaptured sensibly. */
export function captureGain(move) {
  return gainOf(move) - exchangeGain(move.after, move.to);
}

/** Plays the best capture on the board, and the sensible takes on that square after it. */
export function finishTrades(fen) {
  const chess = new Chess(fen);
  let best = null;
  for (const move of chess.moves({ verbose: true })) {
    if (!move.captured && !move.promotion) continue;
    const gain = captureGain(move);
    if (gain > 0 && (!best || gain > best.gain)) best = { move, gain };
  }
  if (!best) return fen;
  chess.move(best.move);
  while (exchangeGain(chess.fen(), best.move.to) > 0) chess.move(bestTake(chess, best.move.to));
  return chess.fen();
}

/** The cheapest piece takes first; among promotions, the best one. */
const bestTake = (chess, square) =>
  legalCaptures(chess, square).sort((a, b) => PIECE_VALUE[a.piece] - PIECE_VALUE[b.piece] || gainOf(b) - gainOf(a))[0];

function legalCaptures(chess, square) {
  const from = chess.attackers(square, chess.turn());
  return from.flatMap((sq) => chess.moves({ square: sq, verbose: true }).filter((m) => m.to === square));
}

/** Pieces of the side not to move that can be won outright, most valuable first. */
export function loosePieces(fen, minGain = 2) {
  const chess = new Chess(fen);
  const enemy = other(chess.turn());
  const found = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.color !== enemy || cell.type === 'k' || cell.type === 'p') continue;
      if (!chess.isAttacked(cell.square, chess.turn())) continue;
      const gain = exchangeGain(fen, cell.square);
      if (gain >= minGain) found.push({ square: cell.square, type: cell.type, gain });
    }
  }
  return found.sort((a, b) => b.gain - a.gain);
}

/** Enemy pieces that a piece just moved to `square` attacks and that are worth attacking. */
export function forkTargets(fenAfter, square) {
  const chess = new Chess(fenAfter);
  const piece = chess.get(square);
  if (!piece) return [];
  const targets = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.color === piece.color) continue;
      if (!chess.attackers(cell.square, piece.color).includes(square)) continue;
      const defended = chess.isAttacked(cell.square, cell.color);
      if (cell.type === 'k' || PIECE_VALUE[cell.type] > PIECE_VALUE[piece.type] || (!defended && cell.type !== 'p')) {
        targets.push({ square: cell.square, type: cell.type });
      }
    }
  }
  return targets.sort((a, b) => PIECE_VALUE[b.type] - PIECE_VALUE[a.type]);
}
