import { fillNames } from '../core/explain.js';
import { RATINGS } from '../core/review.js';
import { expectedPoints, isMated, isMating } from '../core/score.js';
import { Board } from './board.js';
import { call, day, fill, h, plural } from './dom.js';
import { askEngine, badge, bubble } from './game.js';
import { go, store } from './app.js';
import { welcome } from './games.js';

const WORD = { blunder: 'blundered', mistake: 'made a mistake', miss: 'missed a chance' };

/** New positions first, then ones that went wrong, then the rest. Random within each group. */
export function order(list, history, random = Math.random) {
  const group = (m) => (!history[m.key] ? 0 : history[m.key].last ? 2 : 1);
  return list.map((m) => [group(m), random(), m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

export function practiceView() {
  if (!store.games.length) return { node: welcome() };
  const node = h('div.page', h('p.empty', 'Collecting your mistakes…'));
  let alive = true;
  let queue = [];
  let total = 0;
  let task = null;
  let attempt = 0;
  let counted = false;
  let solvedNow = 0;
  let doneNow = 0;
  const board = new Board({ onMove: (move) => answer(move) });
  const text = h('section.coach', { 'aria-live': 'polite' });
  const progress = h('p.faint');
  const foot = h('div.panel-foot');

  call('mistakes').then((list) => {
    if (!alive) return;
    total = list.length;
    queue = order(list, store.practice);
    if (!total) {
      fill(node, h('p.empty', store.username ? 'Nothing to practise yet. Your mistakes appear here once your games have been reviewed.' : 'Add your chess.com username in Settings, so the app knows which mistakes are yours.'));
      return;
    }
    fill(node, h('div.review', h('div.board-side', h('div.board-wrap', board.node)), h('div.panel', h('div.title', h('h1', 'Find the better move'), progress), text, foot)));
    next();
  }).catch((error) => fill(node, h('p.empty', error.message)));

  return { node, leave: () => { alive = false; } };

  function next() {
    task = queue.shift();
    attempt += 1;
    if (!task) {
      board.set({ fen: '8/8/8/8/8/8/8/K1k5 w - - 0 1', locked: true });
      fill(text, bubble(h('h2', 'That was all of them')));
      fill(foot, h('button.primary.big', { onclick: () => go('practice') }, 'Start again'));
      return;
    }
    counted = false;
    board.flip(task.color === 'b');
    ask(null);
  }

  function status() {
    const solved = Object.values(store.practice).filter((p) => p.solved).length;
    progress.textContent = doneNow
      ? `${solved.toLocaleString()} of ${plural(total, 'position')} solved. This round: ${solvedNow} of ${doneNow}`
      : `${plural(total, 'position')} from your own games, ${solved.toLocaleString()} solved so far`;
  }

  function ask(problem, hint) {
    status();
    board.set({ fen: task.fen, lastMove: task.lastMove, hint });
    fill(text, bubble(
      h('h2', h('span.side', { class: task.color === 'w' ? 'white' : 'black' }), `${task.color === 'w' ? 'White' : 'Black'} to move`),
      h('p', `You ${WORD[task.rating]} here with ${task.played} against ${task.opponent}, ${day(task.endedAt)}. What is better?`),
      problem && h('p.problem', problem)));
    fill(foot, h('div.actions',
        h('button.quiet', { onclick: () => { record(false); ask(null, task.best.uci.slice(0, 2)); } }, 'Hint'),
        h('button.quiet', { onclick: () => { record(false); reveal('The answer', false); } }, 'Show answer'),
        h('button.quiet', { onclick: next }, 'Skip')));
  }

  /** Only the first try at a position counts. */
  function record(solved) {
    if (counted) return;
    counted = true;
    doneNow += 1;
    if (solved) solvedNow += 1;
    const old = store.practice[task.key] ?? { tries: 0, solved: 0 };
    store.practice[task.key] = { tries: old.tries + 1, solved: old.solved + (solved ? 1 : 0), last: solved };
    call('practised', task.key, { solved });
  }

  async function answer(move) {
    const token = ++attempt;
    const uci = move.from + move.to + (move.promotion ?? '');
    if (move.san === task.played) {
      record(false);
      return ask(`${move.san} is the move you played in the game. Try something else.`);
    }
    if (uci === task.best.uci || move.san.endsWith('#')) {
      record(true);
      return reveal('That’s it', true, move);
    }
    board.set({ fen: move.after, lastMove: move, locked: true });
    fill(text, bubble(h('h2', move.san), h('p', 'Checking your move…')));
    for (const button of foot.querySelectorAll('button')) button.disabled = true;
    try {
      const before = await askEngine(task.fen);
      if (token !== attempt || !alive) return;
      const after = await askEngine(move.after);
      if (token !== attempt || !alive) return;
      const loss = expectedPoints(before.score) - (1 - expectedPoints(after.score));
      const walksIntoMate = isMating(after.score) && !isMated(before.score);
      if (loss <= 0.05 && !walksIntoMate) {
        record(true);
        return reveal('Good move', true, move);
      }
      record(false);
      const reply = after.line[0]?.san;
      ask(`${move.san} isn’t it${reply ? `: your opponent plays ${reply}` : ''}. Try again.`);
    } catch (error) {
      if (token === attempt && alive && error.message !== 'cancelled') ask(error.message);
    }
  }

  function reveal(title, solved, move) {
    attempt += 1;
    status();
    const same = move && move.san === task.best.san;
    board.set({ fen: move?.after ?? task.fen, lastMove: move ?? task.lastMove, arrows: same ? [] : [{ from: task.best.uci.slice(0, 2), to: task.best.uci.slice(2, 4) }].filter(() => !move), locked: true });
    fill(text, bubble(
      h('h2', solved && badge('best'), h('span', move ? `${title}: ${move.san}` : title)),
      h('p', same ? `${task.best.san} is the engine’s first choice.` : `The engine’s first choice is ${task.best.san}.`),
      h('p', h('b', `In the game, ${task.played} (${RATINGS[task.rating].label.toLowerCase()}): `), fillNames(task.why ?? '', 'you'))));
    fill(foot,
      h('button.primary.big', { id: 'next', onclick: next }, 'Next position'),
      h('div.actions', h('button.quiet', { onclick: () => go('game', { id: task.gameId, ply: task.ply + 1 }) }, 'Open the game')));
    foot.querySelector('#next').focus();
  }
}
