import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Chess } from 'chess.js';
import { baseSeconds, clockSeconds, gameFromApi, gameFromPgn, linkToGame, looksLikePgn, readPgn, speedOf, splitPgn, uuidIn } from '../src/core/pgn.js';
import { captureGain, exchangeGain, forkTargets, loosePieces, materialBalance, passTurn } from '../src/core/position.js';
import { expectedPoints, flip, formatScore, gameAccuracy, moveAccuracy, winPercent } from '../src/core/score.js';
import { buildReview, drawnByRule, finalScore, phaseOf, rateByLoss } from '../src/core/review.js';
import { fillNames } from '../src/core/explain.js';

const book = JSON.parse(fs.readFileSync(new URL('../src/assets/openings.json', import.meta.url)));
const pgn = (moves, headers = {}) =>
  Object.entries({ White: 'Ann', Black: 'Bob', Result: '1-0', Date: '2026.01.02', ...headers }).map(([k, v]) => `[${k} "${v}"]`).join('\n') + `\n\n${moves} ${headers.Result ?? '1-0'}`;

/** Review one move: scores before and after are given from the mover's side. */
async function rate(fen, san, { before, after, best, second, reply = [], previous }) {
  const chess = new Chess(fen);
  const move = chess.move(san);
  const uci = move.from + move.to + (move.promotion ?? '');
  const line = [];
  const c = new Chess(fen);
  for (const s of best ?? [san]) { const m = c.move(s); line.push(m.from + m.to + (m.promotion ?? '')); }
  const answers = [];
  const d = new Chess(move.after);
  for (const s of reply) { const m = d.move(s); answers.push(m.from + m.to + (m.promotion ?? '')); }
  const evals = [
    { lines: [{ score: before, pv: line }, ...(second ? [{ score: second, pv: [] }] : [])] },
    { lines: [{ score: flip(after), pv: answers }] },
  ];
  void uci; void previous;
  const review = await buildReview({ moves: [move], clocks: null, timeControl: null, evals, book: {} });
  return { ...review.moves[0], text: review.moves[0].why && fillNames(review.moves[0].why, 'you') };
}

test('links in every shape chess.com uses', () => {
  assert.equal(linkToGame('https://www.chess.com/game/live/123456').id, 'live-123456');
  assert.equal(linkToGame('look https://www.chess.com/analysis/game/live/99?tab=review').id, 'live-99');
  assert.equal(linkToGame('chess.com/game/daily/77').id, 'daily-77');
  assert.equal(linkToGame('https://www.chess.com/live/game/5').id, 'live-5');
  assert.equal(linkToGame('https://www.chess.com/game/6').id, 'live-6');
  assert.equal(linkToGame('https://www.chess.com/daily/game/7').id, 'daily-7');
  assert.equal(linkToGame('https://example.com/game'), null);
});

test('clocks, time controls and speeds', () => {
  assert.equal(clockSeconds('0:02:59.9'), 179.9);
  assert.equal(clockSeconds('1:00:00'), 3600);
  assert.equal(baseSeconds('120+1'), 120);
  assert.equal(baseSeconds('1/86400'), null);
  assert.deepEqual(['60', '120+1', '300', '600', '1/86400', undefined].map(speedOf), ['bullet', 'bullet', 'blitz', 'rapid', 'daily', 'other']);
});

test('clocks are dropped when they do not line up with the moves', () => {
  assert.deepEqual(readPgn(pgn('1. e4 {[%clk 0:05:00]} e5 {[%clk 0:04:59]}')).clocks, [300, 299]);
  assert.equal(readPgn(pgn('1. e4 {[%clk 0:05:00]} e5')).clocks, null);
});

test('pasted games: bad, unfinished and unusual input', () => {
  assert.throws(() => gameFromPgn(pgn('1. e4 e4')), /doesn't read as a chess game/);
  assert.throws(() => gameFromPgn(pgn('1. e4 e5', { Result: '*' })), /Only finished games/);
  const game = gameFromPgn(pgn('1. f3 e5 2. g4 Qh4#', { Result: '0-1' }));
  assert.equal(game.winner, 'black');
  assert.equal(game.ending, 'checkmate');
  assert.equal(game.id, gameFromPgn(pgn('1. f3 e5 2. g4 Qh4#', { Result: '0-1' })).id);
  assert.equal(gameFromPgn(pgn('1. e4', { Link: 'https://www.chess.com/game/live/42' })).id, 'live-42');
});

test('a file with several games is split', () => {
  assert.equal(splitPgn(`${pgn('1. e4 e5')}\n\n${pgn('1. d4 d5')}\n`).length, 2);
});

test('an aborted game has no winner and no draw', () => {
  const game = gameFromApi({ url: 'https://www.chess.com/game/live/1', pgn: pgn('1. e4 e5'), white: { username: 'a', result: 'aborted' }, black: { username: 'b', result: 'aborted' } });
  assert.equal(game.winner, null);
});

test('exchanges', () => {
  // Knight on e5 attacked by a rook, defended by a pawn: taking loses the exchange.
  assert.equal(exchangeGain('4k3/8/3p4/4n3/8/8/8/4RK2 w - - 0 1', 'e5'), 0);
  assert.equal(exchangeGain('4k3/8/8/4n3/8/8/8/4RK2 w - - 0 1', 'e5'), 3);
  // A pinned attacker cannot take.
  assert.equal(exchangeGain('4r2k/8/8/8/3n4/8/4N3/4K3 w - - 0 1', 'd4'), 0);
  assert.equal(loosePieces('4k3/8/8/4n3/8/8/8/4RK2 w - - 0 1')[0].square, 'e5');
  assert.equal(materialBalance('4k3/8/8/4n3/8/8/8/4RK2 w - - 0 1'), 2);
  assert.equal(passTurn('4k3/8/8/8/8/8/8/4RK2 b - - 0 1'), null);
});

test('forks', () => {
  const chess = new Chess('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1');
  const move = chess.move('Nc7+');
  assert.deepEqual(forkTargets(move.after, 'c7').map((t) => t.type), ['k', 'r']);
  assert.equal(captureGain(new Chess('4k3/8/8/4n3/8/8/8/4RK2 w - - 0 1').move('Rxe5+')), 3);
});

test('scores', () => {
  assert.equal(winPercent({ cp: 0 }), 50);
  assert.ok(Math.abs(winPercent({ cp: 100 }) - 59.1) < 0.1);
  assert.equal(expectedPoints({ mate: 3 }), 1);
  assert.equal(expectedPoints({ mate: 0 }), 0);
  assert.equal(expectedPoints(flip({ mate: 0 })), 1);
  assert.deepEqual(flip(flip({ mate: 0 })), { mate: 0 });
  assert.equal(formatScore({ cp: -130 }), '-1.3');
  assert.equal(formatScore({ mate: -2 }), '-M2');
});

test('accuracy follows Lichess', () => {
  assert.equal(moveAccuracy(50, 60), 100);
  assert.ok(Math.abs(moveAccuracy(60, 50) - (103.1668 * Math.exp(-0.4354415) - 3.1669 + 1)) < 0.01);
  const flat = gameAccuracy([50, 50, 50, 50, 50]);
  assert.equal(flat.white, 100);
  const oneSided = gameAccuracy([50, 50, 80, 80, 80, 80]); // Black drops 30 points once
  assert.equal(oneSided.white, 100);
  assert.ok(oneSided.black < 60);
  assert.deepEqual(gameAccuracy([50]), { white: null, black: null });
  assert.equal(gameAccuracy([50, 40]).black, null);
});

test('published cut-offs', () => {
  assert.deepEqual([0, 0.02, 0.05, 0.1, 0.2, 0.21].map(rateByLoss), ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']);
});

test('finished positions', () => {
  assert.deepEqual(finalScore('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'), { mate: 0 });
  assert.deepEqual(finalScore('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1'), { cp: 0 });
  assert.equal(finalScore(new Chess().fen()), null);
  assert.equal(phaseOf('4k3/8/8/8/8/8/8/4RK2 w - - 0 50', 50), 'endgame');
  assert.equal(phaseOf(new Chess().fen(), 1), 'opening');
});

test('hanging a piece is named', async () => {
  const m = await rate('4k3/8/8/2b5/8/4N3/8/4K2R w - - 0 1', 'Rh7', { before: { cp: 300 }, after: { cp: -50 }, best: ['Nc4'], second: { cp: 200 }, reply: ['Bxe3'] });
  assert.equal(m.rating, 'blunder');
  assert.equal(m.text, 'This leaves your knight on e3 undefended, and Bxe3 takes it for free.');
});

test('a piece that hangs either way is not blamed on this move', async () => {
  const m = await rate('4k3/8/8/2b5/8/4N3/8/4K2R w - - 0 1', 'Rh7', { before: { cp: 300 }, after: { cp: -50 }, best: ['Rg1', 'Bxe3', 'Rg3'], reply: ['Bxe3', 'Rg7'] });
  assert.doesNotMatch(m.text, /undefended/);
});

test('stalemate, missed mate and allowed mate', async () => {
  const stale = await rate('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'Qf7', { before: { mate: 1 }, after: { cp: 0 }, best: ['Qf8#'], second: { mate: 2 } });
  assert.equal(stale.rating, 'blunder');
  assert.match(stale.text, /stalemate/);
  const missed = await rate('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'Qf2', { before: { mate: 1 }, after: { cp: 990 }, best: ['Qf8#'], reply: ['Kg8'] });
  assert.equal(missed.rating, 'miss');
  assert.equal(missed.text, 'You had checkmate in one move: Qf8#.');
  const allowed = await rate('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g4', { before: { cp: -50 }, after: { mate: -1 }, best: ['e4'], reply: ['Qh4#'] });
  assert.equal(allowed.rating, 'blunder');
  assert.equal(allowed.text, 'This lets your opponent force checkmate in one move, starting with Qh4#.');
});

test('walking into mate from a bad position is still marked', async () => {
  const m = await rate('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g4', { before: { cp: -900 }, after: { mate: -1 }, best: ['e4'], reply: ['Qh4#'] });
  assert.equal(m.rating, 'mistake');
});

test('delivering mate is always best', async () => {
  const m = await rate('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'Qf8#', { before: { mate: 1 }, after: { mate: 'given' } });
  assert.equal(m.rating, 'best');
  assert.equal(m.text, 'Checkmate.');
});

test('a fork the reply allows is named', async () => {
  const m = await rate('4k3/8/8/8/3n4/8/P7/R3K2N w - - 0 1', 'a3', { before: { cp: 300 }, after: { cp: -100 }, best: ['Kd2'], reply: ['Nc2+', 'Kd2', 'Nxa1', 'Kc3'] });
  assert.equal(m.text, 'This allows Nc2+, which attacks your king and rook at the same time.');
});

test('a free capture that was missed is named', async () => {
  const m = await rate('4k3/8/8/4n3/8/8/8/4RK2 w - - 0 1', 'Kf2', { before: { cp: 600 }, after: { cp: 100 }, best: ['Rxe5+'], reply: ['Kd7'] });
  assert.equal(m.text, 'You could have won a free knight on e5 with Rxe5+.');
});

test('the only legal move is never an error', async () => {
  const m = await rate('7k/8/8/8/8/8/6q1/7K w - - 0 1', 'Kxg2', { before: { cp: 0 }, after: { cp: -400 } });
  assert.equal(m.rating, 'forced');
});

test('sacrifices: a real one is brilliant, moving a lost piece is not', async () => {
  // Rxe5 gives a rook for a knight that is defended by a pawn.
  const fen = '6k1/5ppp/3p4/4n3/8/8/5PPP/4R1K1 w - - 0 1';
  const real = await rate(fen, 'Rxe5', { before: { cp: 200 }, after: { cp: 200 }, second: { cp: 0 } });
  assert.equal(real.rating, 'brilliant');
  const losing = await rate(fen, 'Rxe5', { before: { cp: -300 }, after: { cp: -300 }, second: { cp: -400 } });
  assert.notEqual(losing.rating, 'brilliant');
});

test('castling, en passant and promotion go through a whole review', async () => {
  const moves = readPgn(pgn('1. e4 a6 2. e5 d5 3. exd6 b5 4. dxc7 Bb7 5. cxb8=Q Qxb8 6. Nf3 e6 7. Be2 Be7 8. O-O Nf6')).moves;
  const evals = [moves[0].before, ...moves.map((m) => m.after)].map((fen) => {
    const m = new Chess(fen).moves({ verbose: true })[0];
    return { lines: [{ score: { cp: 0 }, pv: [m.from + m.to + (m.promotion ?? '')] }] };
  });
  const review = await buildReview({ moves, clocks: null, timeControl: '300', evals, book });
  assert.equal(review.moves.length, 16);
  assert.equal(review.accuracy.white, 100);
  assert.equal(review.moves[8].uci, 'c7b8q');
  assert.equal(review.moves[0].rating, 'book');
});

test('every sentence template is filled for every viewpoint', () => {
  for (const who of ['you', 'them', 'neutral']) {
    const text = fillNames('{You} {you} {your} {Your} {they} {them} {their} {lose} {give} {come}', who, 'Ann', 'Bob');
    assert.doesNotMatch(text, /[{}]|undefined/);
  }
});

test("a blunder inside a named opening is still a blunder", async () => {
  const { moves } = readPgn(pgn('1. f3 e5 2. g4 Qh4#', { Result: '0-1' }));
  const at = (cp, uci) => ({ lines: [{ score: cp, pv: [uci] }] });
  const evals = [at({ cp: 20 }, 'e2e4'), at({ cp: 60 }, 'e7e5'), at({ cp: -60 }, 'e2e4'), at({ mate: 1 }, 'd8h4'), null];
  const review = await buildReview({ moves, clocks: null, timeControl: null, evals, book });
  assert.deepEqual(review.moves.map((m) => m.rating), ['book', 'book', 'blunder', 'best']);
});

test('a long id is not mistaken for a game number', () => {
  const link = 'https://www.chess.com/game/live/66dad674-e52e-11f1-af33-2b31e401000f';
  assert.equal(linkToGame(link), null);
  assert.equal(uuidIn(link), '66dad674-e52e-11f1-af33-2b31e401000f');
  const game = gameFromPgn(pgn('1. e4 e5', { Link: link }));
  assert.match(game.id, /^pgn-/);
  assert.equal(game.uuid, uuidIn(link));
});

test('a line that stops in the middle of a trade does not count as winning material', async () => {
  // Rxe5 takes a defended knight; the engine line ends before d6xe5 is played.
  const m = await rate('4k3/p7/3p4/4n3/8/8/7P/4RK2 w - - 0 1', 'h3', { before: { cp: 200 }, after: { cp: 0 }, best: ['Kf2', 'a6', 'Rxe5+'], reply: ['a6'] });
  assert.doesNotMatch(m.text, /within a few moves/);
});

test('files other programs write', () => {
  const setUp = '[White "Ann"]\n[Black "Bob"]\n[Variant "From Position"]\n[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 20"]\n[Result "1-0"]\n20... Kd7 21. e4 1-0';
  assert.ok(looksLikePgn('20... Kd7 21. e4 1-0'));
  assert.equal(gameFromPgn(setUp).plies, 2);
  assert.ok(looksLikePgn('{A quick one} 1. e4 e5 1-0'));
  assert.ok(looksLikePgn('1. {why not} e4 e5 1-0'));
  assert.ok(!looksLikePgn('see you at 1. or later'));
  assert.equal(splitPgn(`${setUp}\n${setUp}\n\n\n1`.replace(/\n\n\n1$/, '')).length, 2, 'no empty line between the games');
  assert.equal(gameFromPgn('1. f3 e5 2. g4 Qh4#').winner, 'black');
  assert.equal(gameFromPgn(`\uFEFF${pgn('1. e4 e5')}`).plies, 2);
  assert.throws(() => gameFromPgn(pgn('1. e4 e5 2. Ke3')), /“Ke3” is not a legal move there/);
});

test('repetition and fifty quiet moves are draws', async () => {
  const { moves } = readPgn(pgn('1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8', { Result: '1/2-1/2' }));
  const positions = [moves[0].before, ...moves.map((m) => m.after)];
  assert.equal(drawnByRule(positions), 'repetition');
  assert.equal(drawnByRule(positions.slice(0, -1)), null);
  assert.equal(drawnByRule(['4k3/8/8/8/8/8/8/4RK2 w - - 100 90']), 'fifty');
  // Black is far ahead, and gives it away with the last repetition.
  const evals = positions.map((fen, i) => ({ lines: [{ score: { cp: i % 2 ? 800 : -800 }, pv: ['a2a3'] }] }));
  const last = (await buildReview({ moves, clocks: null, timeControl: null, evals, book: {} })).moves.at(-1);
  assert.deepEqual(last.score, { cp: 0 });
  assert.equal(last.rating, 'blunder');
  assert.match(last.why, /third time/);
});

test('trades are named by what really changed hands', async () => {
  const exchange = await rate('4k3/8/8/8/1b6/8/3P3P/4K1R1 w - - 0 1', 'h3', { before: { cp: 100 }, after: { cp: -200 }, best: ['Kf2'], reply: ['Bxd2+', 'Kxd2', 'Kd7'] });
  assert.doesNotMatch(exchange.text ?? '', /rook/);
  // The rook goes for a bishop: Black plays Bc3+ and takes a1, the king takes back.
  const rook = await rate('4k3/8/8/b7/8/8/8/R1K4B w - - 0 1', 'Kb1', { before: { cp: 300 }, after: { cp: 0 }, best: ['Kc2'], reply: ['Bc3', 'Bg2', 'Bxa1', 'Kxa1', 'Kd7', 'Kb1', 'Kd6'] });
  assert.match(rook.text, /you lose a rook for a bishop within a few moves/);
});

test('a better way to take the same piece is not called winning it', async () => {
  // Both captures win the knight.
  const m = await rate('4k3/8/8/4n3/3P4/8/8/4RK2 w - - 0 1', 'dxe5', { before: { cp: 900 }, after: { cp: 300 }, best: ['Rxe5+', 'Kd7', 'Kf2', 'Kd6'], reply: ['Ke7', 'Kf2', 'Ke6'] });
  assert.doesNotMatch(m.text, /won|lose/);
});

test('statistics by phase and clock leave decided positions out', async () => {
  const { moves } = readPgn(pgn('1. Nf3 Nf6 2. Ng1 Ng8 3. Nc3 Nc6'));
  const evals = [0, 0, 0, 0, 2000, -2000, 2000].map((cp) => ({ lines: [{ score: { cp }, pv: ['a2a3'] }] }));
  const at = (timeControl, clocks) => buildReview({ moves, clocks, timeControl, evals, book: {} });
  const { summary } = await at('300', [300, 300, 20, 300, 10, 10]);
  assert.equal(summary.white.phases.opening.moves, 2);
  assert.deepEqual(summary.white.clock.low.moves, 1);
  assert.equal((await at('1/86400', [300, 300, 20, 300, 10, 10])).summary.white.clock, null);
});

test('an even trade is not called losing material', async () => {
  const fen = '3rk3/8/8/8/8/8/8/3RK2R w - - 0 1';
  const even = await rate(fen, 'Rxd8+', { before: { cp: 500 }, after: { cp: 100 }, best: ['Rf1'], reply: ['Kxd8'] });
  assert.doesNotMatch(even.text, /loses material|come out behind|for free/);
  const bad = await rate('3rk3/3n4/8/8/8/8/8/3RK3 w - - 0 1', 'Rxd7', { before: { cp: -100 }, after: { cp: -600 }, best: ['Ra1'], reply: ['Kxd7'] });
  assert.match(bad.text, /This capture loses material: Kxd7/);
});

test('taking back elsewhere is not called winning a piece', async () => {
  const { moves } = readPgn(pgn('1. e4 d5 2. exd5 Nf6 3. Nc3 Nxd5 4. Nxd5 Qxd5 5. Qf3 a6 6. Qxd5'));
  const evals = [...moves.map((m) => ({ lines: [{ score: { cp: 0 }, pv: [m.from + m.to] }] })), { lines: [{ score: { cp: 0 }, pv: ['a7a6'] }] }];
  const why = (await buildReview({ moves, clocks: null, timeControl: null, evals, book: {} })).moves.map((m) => m.why);
  assert.equal(why[6], null); // Nxd5 only takes back what was lost
  assert.match(why[10], /This wins \{their\} queen/);
});

test('text changed by copying still reads', () => {
  assert.equal(gameFromPgn('1.\u00A0e4\u00A0e5 2.\u00A0Nf3 1–0').winner, 'white');
  assert.equal(gameFromPgn('1. e4 e5 ½–½').winner, 'draw');
  assert.equal(gameFromPgn(pgn('1. e4 e5', { White: 'Ann \\"Ace\\" Lee' })).white.name, "Ann 'Ace' Lee");
  assert.equal(splitPgn('1. e4 e5 1-0\n\n1. d4 d5\n2. c4 0-1\n1. c4 *').length, 3);
  assert.throws(() => gameFromPgn(pgn('1. e4 e5', { Variant: 'Chess960', SetUp: '1', FEN: 'bqnbnrkr/pppppppp/8/8/8/8/PPPPPPPP/BQNBNRKR w HFhf - 0 1' })), /Only standard chess/);
});

test('notes inside a game do not split it', () => {
  const text = '1. e4 e5 {My plan was to go for 1-0\n1. first I attack\n[Note "x"]\n2. then win} 2. Qh5 Nc6 1-0';
  assert.equal(splitPgn(text).length, 1);
  assert.equal(gameFromPgn(splitPgn(`${text}\n\n1. d4 d5 0-1`)[0]).plies, 4);
});
