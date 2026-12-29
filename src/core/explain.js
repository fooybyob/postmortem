import { PIECE_NAME, PIECE_VALUE, captureGain, exchangeGain, finishTrades, forkTargets, loosePieces, materialBalance, other } from './position.js';
import { isMated, isMating } from './score.js';
import { Chess } from 'chess.js';

/*
 * Plain-language reasons, built only from facts on the board and the engine's own lines.
 * Sentences use {You}/{you}/{your}/{They}/{they}/{their} so the page can fill in the right names.
 * When nothing concrete is found, the text only says how the evaluation moved.
 */

const count = (n) => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][n] ?? String(n);
const inMoves = (n) => (n === 1 ? 'in one move' : `in ${count(n)} moves`);
const at = (piece) => `${PIECE_NAME[piece.type]} on ${piece.square}`;

/** How many of each piece a side has. */
function pieces(fen, color) {
  const held = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  for (const c of fen.split(' ')[0]) {
    const type = c.toLowerCase();
    if (type in held && (c === type) === (color === 'b')) held[type] += 1;
  }
  return held;
}

/** The pieces a side has fewer of in `after`, most valuable first. */
function gone(before, after, color) {
  const [a, b] = [pieces(before, color), pieces(after, color)];
  return Object.keys(a).flatMap((type) => Array(Math.max(0, a[type] - b[type])).fill(type));
}

const list = (words) => (words.length < 2 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
function named(types) {
  const groups = [...new Set(types)].map((type) => [type, types.filter((t) => t === type).length]);
  return list(groups.map(([type, n]) => (n === 1 ? `a ${PIECE_NAME[type]}` : `${count(n)} ${PIECE_NAME[type]}s`)));
}

/** What changed hands, seen by the side that gave more: "a knight", "a rook for a bishop", "two pawns". */
function describeTrade(before, after, loser, points) {
  const lost = gone(before, after, loser);
  const paid = gone(before, after, other(loser));
  // Equal pieces cancel out, and so do a knight and a bishop.
  for (const same of [(a, b) => a === b, (a, b) => PIECE_VALUE[a] === PIECE_VALUE[b]]) {
    for (const type of [...lost]) {
      const twin = paid.findIndex((t) => same(t, type));
      if (twin < 0) continue;
      paid.splice(twin, 1);
      lost.splice(lost.indexOf(type), 1);
    }
  }
  const value = (types) => types.reduce((sum, t) => sum + PIECE_VALUE[t], 0);
  const promoted = value(lost) - value(paid) !== points;
  if (promoted || !lost.length || lost.length + paid.length > 3) return `material worth ${points === 1 ? 'a pawn' : `${count(points)} pawns`}`;
  return named(lost) + (paid.length ? ` for ${named(paid)}` : '');
}

/**
 * Material `color` has gained by the end of a line, and what it was. An engine line can stop in the
 * middle of a trade, so its end and the last two positions that do not follow a capture must agree;
 * the smallest gain counts.
 */
function settled(fen, line, color) {
  const ends = [];
  for (let i = line.length - 1, quiet = 0; i >= 0 && quiet < 2; i--) {
    if (!line[i].captured) quiet += 1;
    else if (i < line.length - 1) continue;
    const end = finishTrades(line[i].after);
    const change = materialBalance(end) - materialBalance(fen);
    ends.push({ end, gain: color === 'w' ? change : -change });
  }
  if (!ends.length) return { gain: 0, least: 0, most: 0 };
  const gains = ends.map((e) => e.gain);
  const [least, most] = [Math.min(...gains), Math.max(...gains)];
  if (least < 0 !== most < 0 || least > 0 !== most > 0) return { gain: 0, least, most };
  return { ...ends.reduce((a, b) => (Math.abs(b.gain) < Math.abs(a.gain) ? b : a)), least, most };
}

function forkText(move) {
  if (!move || exchangeGain(move.after, move.to) > 0) return null; // the forking piece just gets taken
  const targets = forkTargets(move.after, move.to);
  if (targets.length < 2) return null;
  const [a, b] = targets;
  return `${PIECE_NAME[a.type]} and ${PIECE_NAME[b.type]}`;
}

function winsSomething(move) {
  if (!move?.captured) return null;
  const gain = captureGain(move);
  return gain >= 1 ? gain : null;
}

function describeLoss({ move, scoreBefore, scoreAfter, bestLine, reply, drawn }) {
  const best = bestLine[0];
  const answer = reply[0];

  if (new Chess(move.after).isStalemate()) {
    return `This is stalemate: {they} had no legal move, so the game ends in a draw.`;
  }
  if (drawn === 'repetition') return `This repeats the position for the third time, so the game is a draw.`;
  if (drawn) return `That makes fifty moves each without a capture or a pawn move, so the game is a draw.`;
  if (isMated(scoreAfter) && !isMated(scoreBefore)) {
    const n = Math.abs(scoreAfter.mate);
    return `This lets {them} force checkmate ${inMoves(n)}${answer ? `, starting with ${answer.san}` : ''}.`;
  }
  if (isMating(scoreBefore) && !isMating(scoreAfter) && best) {
    return scoreBefore.mate === 1
      ? `{You} had checkmate in one move: ${best.san}.`
      : `{You} had a forced checkmate ${inMoves(scoreBefore.mate)}, starting with ${best.san}.`;
  }

  // The engine's own reply takes something for free.
  const lost = settled(move.after, reply, answer?.color).gain;
  const gained = settled(move.before, bestLine, move.color);
  const played = settled(move.before, [move, ...reply], move.color); // counts what this move itself took
  const taken = winsSomething(answer);
  const took = move.captured ? captureGain(move) : 0; // below zero when this capture itself was a bad trade
  // Not to blame when the best line gives up the same material, or when this move won as much first.
  if (taken >= 2 && (answer.to === move.to ? !move.captured || took < 0 : taken - took >= 2) && (answer.to === move.to || !(gained.gain <= -2 && lost + gained.gain < 2))) {
    const type = answer.captured;
    const piece = { type, square: answer.to };
    const movedThere = answer.to === move.to;
    const defended = new Chess(move.after).isAttacked(answer.to, move.color);
    const threatened = loosePieces(move.after).length > 1;
    if (movedThere && move.captured) return `This capture loses material: ${answer.san} takes back, and {you} {come} out behind.`;
    if (defended && !movedThere) return `{Your} ${at(piece)} can be won with ${answer.san}: it is attacked by something worth less, or more times than it is defended.`;
    if (defended) return `The ${at(piece)} can be won with ${answer.san}, even though it is defended.`;
    const rest = `and ${answer.san} takes it for free.${threatened ? ' It is not the only piece in danger.' : ''}`;
    return movedThere ? `{Your} ${at(piece)} is undefended there, ${rest}` : `This leaves {your} ${at(piece)} undefended, ${rest}`;
  }

  const fork = forkText(answer);
  if (fork && lost >= 1) {
    return `This allows ${answer.san}, which attacks {your} ${fork} at the same time.`;
  }

  // Something better was on offer.
  const missed = winsSomething(best);
  const small = missed === 1 && lost >= 2; // a missed pawn is not the story when a piece goes
  if (missed >= 1 && !small && !(move.captured && move.to === best.to) && played.gain < missed) {
    const defended = new Chess(best.before).isAttacked(best.to, best.captured && move.color === 'w' ? 'b' : 'w');
    const free = !defended && missed >= PIECE_VALUE[best.captured];
    return `{You} could have won ${free ? 'a free' : 'the'} ${PIECE_NAME[best.captured]} on ${best.to} with ${best.san}${gained.gain >= missed + 2 ? ', and more after that' : ''}.`;
  }
  const missedFork = forkText(best);
  if (missedFork && gained.gain >= 1) {
    return `{You} missed ${best.san}, which attacks {their} ${missedFork} at the same time.`;
  }

  // No single tactic, but the engine's lines show material changing hands.
  if (gained.least - played.most < 1) return null; // the same material goes either way
  if (played.gain <= -1 && -played.gain >= gained.gain && answer) {
    return `After ${answer.san}, {you} {lose} ${describeTrade(move.before, played.end, move.color, -played.gain)} within a few moves.`;
  }
  if (gained.gain >= 1 && best) {
    if (played.gain >= 1) return `${best.san} would have won more material within a few moves.`;
    return `${best.san} would have won ${describeTrade(move.before, gained.end, other(move.color), gained.gain)} within a few moves.`;
  }
  return null;
}

function describeSwing(before, after) {
  const word = (s) => {
    if (isMating(s)) return 'winning';
    if (isMated(s)) return 'lost';
    if (s.cp >= 300) return 'winning';
    if (s.cp >= 100) return 'better';
    if (s.cp > -100) return 'about even';
    if (s.cp > -300) return 'worse';
    return 'losing';
  };
  const [a, b] = [word(before), word(after)];
  if (a === b) return `The position is still ${a} for {you}, just not as good as it was.`;
  return `The position goes from ${a} to ${b} for {you}.`;
}

export function explain({ move, item, previous, scoreBefore, scoreAfter, bestLine, reply, drawn }) {
  switch (item.rating) {
    case 'inaccuracy':
    case 'miss':
    case 'mistake':
    case 'blunder':
      return describeLoss({ move, scoreBefore, scoreAfter, bestLine, reply, drawn }) ?? describeSwing(scoreBefore, scoreAfter);
    case 'brilliant':
      return `{You} {give} up material, and it works: the engine finds nothing better.`;
    case 'great':
      return `The only strong move here. Everything else was clearly worse.`;
    case 'forced':
      return `This was the only legal move.`;
    case 'book':
      return `A known opening move.`;
    default: {
      if (move.san.endsWith('#')) return 'Checkmate.';
      if (previous?.captured && previous.to === move.to) return null; // taking back, not winning
      const won = winsSomething(move) - (previous?.captured ? PIECE_VALUE[previous.captured] : 0);
      if (won >= 2 && settled(move.before, [move, ...reply], move.color).least >= 1) return `This wins {their} ${PIECE_NAME[move.captured]}.`;
      return null;
    }
  }
}

/** Fills in who is who. `mover` is 'you', 'them' (your opponent) or 'neutral' (neither player is you). */
export function fillNames(text, mover, moverName, otherName) {
  const words = mover === 'you'
    ? { You: 'You', you: 'you', your: 'your', Your: 'Your', they: 'your opponent', them: 'your opponent', their: "your opponent's", lose: 'lose', give: 'give', come: 'come' }
    : {
        You: mover === 'them' ? 'Your opponent' : moverName,
        you: mover === 'them' ? 'your opponent' : moverName,
        your: mover === 'them' ? "your opponent's" : `${moverName}'s`,
        Your: mover === 'them' ? "Your opponent's" : `${moverName}'s`,
        they: mover === 'them' ? 'you' : otherName,
        them: mover === 'them' ? 'you' : otherName,
        their: mover === 'them' ? 'your' : `${otherName}'s`,
        lose: 'loses', give: 'gives', come: 'comes',
      };
  return text.replace(/\{(\w+)\}/g, (_, key) => words[key] ?? key);
}
