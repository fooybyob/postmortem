import { Chess } from 'chess.js';
import { fillNames } from '../core/explain.js';
import { readPgn } from '../core/pgn.js';
import { playLine } from '../core/position.js';
import { RATINGS, REVIEW_VERSION, isError } from '../core/review.js';
import { expectedPoints, flip, formatScore } from '../core/score.js';
import { sideOf } from '../core/stats.js';
import { Board } from './board.js';
import { gameGraph } from './charts.js';
import { call, capital, day, fill, h, percent, phone, toast } from './dom.js';
import { go, listen, refresh, store } from './app.js';

const clockText = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}` : `${Math.floor(s / 60)}`) + `:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const squaresOf = (uci) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
const ARTICLE = { brilliant: 'brilliant', great: 'a great move', best: 'best', excellent: 'excellent', good: 'good', book: 'a book move', forced: 'the only move', inaccuracy: 'an inaccuracy', miss: 'a missed chance', mistake: 'a mistake', blunder: 'a blunder' };
export const markFor = (rating) => RATINGS[rating].mark;
/** Shown in round badges. Chess notation where it has a sign, plain signs elsewhere. */
export const SYMBOL = { brilliant: '!!', great: '!', best: '✓', excellent: '+', good: '•', book: 'B', forced: '→', inaccuracy: '?!', miss: '?', mistake: '?', blunder: '??' };
export const badge = (rating) => h('span.symbol', { class: rating }, SYMBOL[rating]);
/** A speech bubble from the knight. */
export const bubble = (...content) => [h('img.avatar', { src: 'pieces/bN.svg', alt: '' }), h('div.bubble', content)];
export const forWhite = (fen, score) => (fen.split(' ')[1] === 'w' ? score : flip(score));

/** Scores from White's side, best line and moves for a position the user is trying out. */
export async function askEngine(fen) {
  const answer = await call('ask', fen);
  const [best] = answer.lines;
  return { final: answer.final, score: best.score, white: forWhite(fen, best.score), line: playLine(fen, best.pv, 6) };
}

export function gameView({ id, ply: startPly }) {
  const node = h('div.page', h('p.empty', 'Opening the game…'));
  const stops = [];
  let alive = true;
  const leave = () => { alive = false; stops.forEach((stop) => stop()); };

  call('open', id).then((data) => { if (alive) open(data); }).catch((error) => fill(node, h('p.empty', error.message)));
  return { node, leave };

  function open({ game, review }) {
    const { moves, clocks, startFen } = readPgn(game.pgn);
    const fens = [startFen, ...moves.map((m) => m.after)];
    const side = sideOf(game, store.username);
    let ply = Math.min(startPly ?? 0, moves.length);
    let trial = null; // { from: ply, moves: [...], answer }
    let asked = 0;
    let graph = null;

    const board = new Board({ onMove: (move) => (trial || moves[ply]?.san !== move.san ? tryMove(move) : step(ply + 1)) });
    if (side === 'black') board.flip(true);
    const evalFill = h('div.fill');
    const evalText = h('span');
    const evalBar = h('div.evalbar', evalFill, evalText);
    const [top, bottom] = [h('div.player'), h('div.player')];
    let tab = 'report';
    const tabs = h('div.tabs', { role: 'tablist' });
    const coach = h('section.coach', { 'aria-live': 'polite' });
    const moveList = h('div.moves');
    const extras = h('div');
    const graphBox = h('div.graph-box');
    const summary = h('div.review-state');

    const winnerText = game.winner === 'draw' ? 'Draw' : game.winner ? `${game[game.winner].name} won` : 'No result';
    const button = (label, title, icon, onclick) => h('button', { 'aria-label': label, title, onclick }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: icon })));
    const start = h('button.primary.big', { id: 'start', class: 'on-report', onclick: () => (ply ? show('moves') : step(1)) });
    const report = h('div.scroller.on-report', extras);
    const analysis = h('div.scroller.on-moves', moveList);
    fill(node, h('div.review',
      h('div.board-side', top, h('div.board-wrap', evalBar, board.node), bottom),
      h('div.panel',
        tabs,
        h('div.title.on-report', h('h1', winnerText + (game.ending && game.winner ? ` ${game.ending === 'time' ? 'on' : 'by'} ${game.ending}` : '')),
          h('p.faint', [game.opening?.name, `${capital(game.speed)}, ${day(game.endedAt)}`].filter(Boolean).join(' · '))),
        coach, summary, graphBox, report, analysis,
        h('div.panel-foot',
          start,
          h('button.primary.big', { id: 'next-error', class: 'on-moves', title: 'Next mistake (N)', onclick: () => nextError() }, 'Next mistake'),
          h('div.controls',
            button('First move', 'First move (↑)', 'M5 5h3v14H5zM19 5v14L9 12z', () => step(0)),
            button('Previous move', 'Previous move (←)', 'M16 5v14L6 12z', () => back()),
            button('Next move', 'Next move (→)', 'M8 5v14l10-7z', () => step(ply + 1)),
            button('Last move', 'Last move (↓)', 'M5 5v14l10-7zM16 5h3v14h-3z', () => step(moves.length)),
            button('Turn the board', 'Turn the board (F)', 'M7 4 3 8h3v9h2V8h3zM17 20l4-4h-3V7h-2v9h-3z', () => turn()))))));

    function turn() {
      board.flip();
      players();
      evalBar.classList.toggle('flipped', board.flipped);
    }

    function show(name) {
      tab = name;
      node.firstChild.dataset.tab = name;
      fill(tabs, phone && h('button.back', { 'aria-label': 'Back to games', onclick: () => go('games') }, h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, h('path', { d: 'M15.5 4 7.5 12l8 8 2-2-6-6 6-6z' }))), [['report', 'Report'], ['moves', 'Moves']].map(([key, label]) => h('button', { role: 'tab', 'aria-selected': String(key === tab), onclick: () => pickTab(key) }, label)));
      start.textContent = ply ? 'Back to the moves' : 'Start the review';
      if (!trial) drawCoach();
    }

    function pickTab(key) {
      if (key === 'moves') return ply || trial || tab === key ? show('moves') : step(1);
      if (trial) step(trial.from);
      show('report');
    }
    evalBar.classList.toggle('flipped', board.flipped);

    drawMoves();
    drawReview();
    step(ply);
    if (review?.version !== REVIEW_VERSION && moves.length > 1) startReview();

    const keys = (e) => {
      if (document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
      const action = { ArrowLeft: back, ArrowRight: () => step(ply + 1), ArrowUp: () => step(0), ArrowDown: () => step(moves.length), n: nextError, f: turn }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!action) return;
      e.preventDefault();
      action();
    };
    addEventListener('keydown', keys);
    stops.push(() => removeEventListener('keydown', keys));

    async function startReview(again = false) {
      const bar = h('div.progress', h('div'));
      const text = h('p', 'Reviewing this game…');
      fill(summary, h('div.working', text, bar));
      const stop = listen((e) => {
        if (e.type === 'progress' && e.id === id) {
          bar.firstChild.style.width = `${(100 * e.done) / e.total}%`;
          text.textContent = `Reviewing this game, ${Math.max(0, e.done - 1)} of ${e.total - 1} moves`;
        }
      });
      stops.push(stop);
      try {
        ({ review } = await call('review', id, again));
        if (!alive) return;
        drawReview();
        drawMoves();
        if (trial) return drawTrial();
        const open = tab;
        step(ply);
        show(open);
      } catch (error) {
        if (!alive) return;
        fill(summary, h('div.working', h('p', error.message === 'cancelled' ? 'The review was stopped.' : error.message), h('button.primary', { onclick: () => startReview(again) }, 'Try again')));
      } finally {
        stop();
      }
    }

    function drawReview() {
      if (!review) return fill(extras, tools());
      const theirs = game.theirAccuracy;
      fill(summary);
      const chances = [expectedPoints(review.startScore), ...review.moves.map((m) => expectedPoints(m.score))];
      graph = gameGraph({
        chances, moves: review.moves, onPick: (i) => step(i),
        labels: (i) => (i ? [`${moveNumber(i - 1)} ${moves[i - 1].san}`, `${RATINGS[review.moves[i - 1].rating].label}, ${formatScore(review.moves[i - 1].score)}`] : ['Start']),
      });
      fill(graphBox, graph.node);
      graph.go(ply);

      const kinds = Object.keys(RATINGS).filter((r) => review.summary.white.counts[r] || review.summary.black.counts[r]);
      fill(extras, 
        h('table.counts',
          h('thead', h('tr', h('td'), h('th', { scope: 'col', class: side === 'white' ? 'me' : '' }, game.white.name), h('td'), h('th', { scope: 'col', class: side === 'black' ? 'me' : '' }, game.black.name))),
          h('tbody',
            h('tr.accuracies', h('th', { scope: 'row' }, 'Accuracy'), h('td', h('span.acc.white', review.accuracy.white?.toFixed(1) ?? '–')), h('td'), h('td', h('span.acc.black', review.accuracy.black?.toFixed(1) ?? '–'))),
            theirs && h('tr.theirs', h('th', { scope: 'row' }, 'On chess.com'), h('td', theirs.white.toFixed(1)), h('td'), h('td', theirs.black.toFixed(1))),
            kinds.map((r) => h('tr', { class: `c-${r}` }, h('th', { scope: 'row' }, RATINGS[r].label), h('td', String(review.summary.white.counts[r] ?? 0)), h('td', h('span.symbol', { class: r }, SYMBOL[r])), h('td', String(review.summary.black.counts[r] ?? 0)))))),
        tools());
    }

    function tools() {
      return h('div.tools',
        game.url && h('button.link', { onclick: () => call('openOnChesscom', game.url) }, 'Open on chess.com'),
        h('button.link', { onclick: async () => { await call('copy', game.pgn); toast('PGN copied.'); } }, 'Copy PGN'),
        review && h('button.link', { onclick: () => startReview(true) }, 'Review again'),
        h('button.link.danger', { onclick: remove }, 'Remove from archive'));
    }

    async function remove(event) {
      const button = event.currentTarget;
      if (!button.dataset.sure) {
        button.dataset.sure = '1';
        button.textContent = `${phone ? 'Tap' : 'Click'} again to remove it`;
        setTimeout(() => { delete button.dataset.sure; button.textContent = 'Remove from archive'; }, 4000);
        return;
      }
      await call('remove', id);
      await refresh();
      go('games');
      toast('Game removed.');
    }

    function moveNumber(i) {
      const parts = moves[i].before.split(' ');
      return parts[1] === 'w' ? `${parts[5]}.` : `${parts[5]}…`;
    }

    function drawMoves() {
      const cells = [];
      moves.forEach((m, i) => {
        if (m.color === 'w' || i === 0) cells.push(h('span.num', `${m.before.split(' ')[5]}.`));
        if (m.color === 'b' && i === 0) cells.push(h('span'));
        const rating = review?.moves[i].rating;
        cells.push(h('button.move', { class: rating ?? '', 'data-ply': i + 1, title: rating ? RATINGS[rating].label : '', onclick: () => step(i + 1) },
          rating && markFor(rating) && badge(rating), h('span', m.san), clocks && h('time', clockText(clocks[i]))));
      });
      fill(moveList, cells);
    }

    function players() {
      const line = (box, color) => {
        let left = null;
        if (clocks) for (let i = 0; i < ply; i++) if (moves[i].color === color[0]) left = clocks[i];
        fill(box, h('span.side', { class: color }), h('strong', game[color].name), game[color].rating && h('span.faint', String(game[color].rating)), left !== null && h('time', clockText(left)));
      };
      line(top, board.flipped ? 'white' : 'black');
      line(bottom, board.flipped ? 'black' : 'white');
    }

    function showScore(score) {
      evalBar.classList.toggle('unknown', !score);
      if (!score) { evalText.textContent = ''; evalFill.style.setProperty('--share', '50%'); return; }
      evalFill.style.setProperty('--share', `${100 * expectedPoints(score)}%`);
      evalText.textContent = formatScore(score).replace(/(\d\d)\.\d$/, '$1'); // the bar is narrow
      evalBar.setAttribute('aria-label', `Evaluation ${formatScore(score)}`);
    }

    function step(to) {
      trial = null;
      asked += 1;
      ply = Math.max(0, Math.min(moves.length, to));
      show(ply || tab === 'moves' ? 'moves' : 'report'); // the start of the game belongs to the moves too
      const last = moves[ply - 1];
      const m = review?.moves[ply - 1];
      const arrows = [];
      if (m && (isError(m.rating) || m.rating === 'inaccuracy') && m.best.uci) arrows.push(squaresOf(m.best.uci));
      board.set({ fen: fens[ply], lastMove: last, arrows, mark: m ? { square: last.to, rating: m.rating, text: SYMBOL[m.rating] } : null });
      showScore(review ? (ply ? m.score : review.startScore) : null);
      players();
      graph?.go(ply);
      moveList.querySelector('.on')?.classList.remove('on');
      const cell = moveList.querySelector(`[data-ply="${ply}"]`);
      if (cell) {
        cell.classList.add('on');
        keepInView(cell);
      } else analysis.scrollTo(0, 0);
    }

    function keepInView(cell) {
      const [box, row] = [analysis.getBoundingClientRect(), cell.getBoundingClientRect()];
      if (row.top < box.top + row.height || row.bottom > box.bottom - row.height) analysis.scrollTop += (row.top + row.bottom - box.top - box.bottom) / 2;
      analysis.scrollLeft += (row.left + row.right - box.left - box.right) / 2; // on a phone the moves are one line
    }

    function back() {
      if (!trial) return step(ply - 1);
      trial.moves.pop();
      trial.moves.length ? think() : step(trial.from);
    }

    function nextError() {
      if (!review) return;
      const mine = (m) => (!side || m.color === side[0]) && isError(m.rating);
      const from = trial ? trial.from : ply;
      let i = review.moves.findIndex((m, k) => k >= from && mine(m));
      if (i < 0) i = review.moves.findIndex(mine);
      if (i < 0) return toast(side ? 'You made no mistakes in this game.' : 'No mistakes in this game.');
      step(i + 1);
    }

    function drawCoach() {
      if (tab === 'report') {
        const best = review && turningPoint();
        fill(coach, bubble(
          h('p', moves.length < 2 ? 'This game is too short to review.' : !review ? 'Looking at every move with the engine.' : best ? ['The biggest swing was ', h('button.link', { onclick: () => step(best.i + 1) }, `${moveNumber(best.i)} ${best.m.san}`), '. Let’s go through it.'] : `A clean game. Step through it with the ${phone ? 'arrows' : 'arrow keys'}.`)));
        return;
      }
      if (!ply) {
        fill(coach, bubble(h('h2', h('span', 'Start of the game'), review && h('span.value', formatScore(review.startScore))), h('p', 'Step forward to see the first move.')));
        return;
      }
      const i = ply - 1;
      const m = review?.moves[i];
      if (!m) {
        fill(coach, bubble(h('h2', `${moveNumber(i)} ${moves[i].san}`), moves.length > 1 && h('p', 'The rating appears when the review is done.')));
        return;
      }
      const mover = m.color === 'w' ? 'white' : 'black';
      const who = side ? (side === mover ? 'you' : 'them') : 'neutral';
      const text = m.why && fillNames(m.why, who, game[mover].name, game[mover === 'white' ? 'black' : 'white'].name);
      const poor = isError(m.rating) || m.rating === 'inaccuracy';
      fill(coach, bubble(
        h('h2', badge(m.rating), h('span', `${m.san} is ${ARTICLE[m.rating]}`), h('span.value', formatScore(m.score))),
        text && h('p', text),
        poor && m.line.length ? lineOf('Best', moves[i].before, m.line, i) : null,
        poor && m.reply.length ? lineOf('What can follow', moves[i].after, m.reply, i + 1) : null));
    }

    function turningPoint() {
      let best = null;
      review.moves.forEach((m, i) => { if (isError(m.rating) && (!best || m.loss > best.m.loss)) best = { m, i }; });
      return best;
    }

    /** An engine line whose moves can be clicked to see them on the board. */
    function lineOf(label, fen, sans, from) {
      const chess = new Chess(fen);
      const played = [];
      const buttons = sans.slice(0, 6).map((san) => {
        played.push(chess.move(san));
        const upTo = played.slice();
        return h('button.link', { onclick: () => { trial = { from, moves: upTo, engine: true }; think(); } }, san);
      });
      return h('div.line', h('span', label), buttons);
    }

    function tryMove(move) {
      trial ??= { from: ply, moves: [] };
      trial.engine = false;
      trial.moves.push(move);
      think();
    }

    async function think() {
      const token = ++asked;
      trial.answer = null;
      show('moves');
      drawTrial();
      const last = trial.moves.at(-1);
      try {
        const answer = await askEngine(last.after);
        if (token !== asked || !alive) return;
        trial.answer = answer;
      } catch (error) {
        if (token !== asked || !alive || error.message === 'cancelled') return;
        trial.answer = { error: error.message };
      }
      drawTrial();
    }

    function drawTrial() {
      const { answer } = trial;
      const last = trial.moves.at(-1);
      const next = answer?.line?.[0];
      board.set({ fen: last.after, lastMove: last, arrows: next ? [{ from: next.from, to: next.to }] : [] });
      showScore(answer?.white ?? null);
      moveList.querySelector('.on')?.classList.remove('on');
      const chess = new Chess(last.after);
      const ending = chess.isCheckmate() ? 'Checkmate.' : chess.isDraw() ? 'This position is a draw.' : null;
      fill(coach, bubble(
        h('h2', h('span', trial.engine ? 'Following the engine' : 'Trying your own line'), answer?.white && h('span.value', formatScore(answer.white))),
        h('p', h('b', trial.moves.map((m) => m.san).join(' '))),
        h('p', ending ?? answer?.error ?? (answer ? `Best answer: ${answer.line.map((m) => m.san).join(' ')}` : 'Thinking…')),
        h('div.actions.start',
          h('button.primary', { onclick: () => step(trial.from) }, 'Back to the game'),
          h('button.quiet', { onclick: back }, 'Take back'),
          next && h('button.quiet', { onclick: () => tryMove(next) }, `Play ${next.san}`))));
    }
  }
}
