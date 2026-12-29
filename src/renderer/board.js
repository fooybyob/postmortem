import { Chess } from 'chess.js';
import { PIECE_NAME } from '../core/position.js';
import { h } from './dom.js';

const FILES = 'abcdefgh';

/** The outline of an arrow along straight legs that meet at right angles. */
function outline(points) {
  const half = 0.08; // of a square, like all sizes here
  const legs = points.slice(1).map(([x, y], i) => {
    const [px, py] = points[i];
    const length = Math.hypot(x - px, y - py);
    return { x: px, y: py, length, ux: (x - px) / length, uy: (y - py) / length };
  });
  const at = (leg, along, side) => `${(leg.x + leg.ux * along - leg.uy * side).toFixed(3)},${(leg.y + leg.uy * along + leg.ux * side).toFixed(3)}`;
  const [first, last] = [legs[0], legs.at(-1)];
  const neck = last.length - 0.4;
  // At a corner one side of the arrow is longer than the other by its width.
  const turn = legs.length > 1 ? Math.sign(first.ux * last.uy - first.uy * last.ux) : 0;
  const edge = (side) => [at(first, 0.25, side), turn && at(first, first.length - turn * side, side), at(last, neck, side)].filter(Boolean);
  return [...edge(half), at(last, neck, 0.24), at(last, last.length - 0.05, 0), at(last, neck, -0.24), ...edge(-half).reverse()].join(' ');
}

/** A chess board that shows a position and, when `onMove` is set, lets the user move the side to play. */
export class Board {
  constructor({ onMove } = {}) {
    this.onMove = onMove;
    this.flipped = false;
    this.squares = h('div.squares');
    this.arrows = h('svg.arrows', { viewBox: '0 0 8 8', 'aria-hidden': 'true' });
    this.node = h('div.board', { role: 'group', 'aria-label': 'Chess board' }, this.squares, this.arrows);
    this.squares.addEventListener('pointerdown', (e) => this.press(e));
  }

  set({ fen, lastMove, arrows = [], mark, hint, locked = false }) {
    Object.assign(this, { fen, lastMove, arrowList: arrows, mark, hint, locked });
    this.selected = null;
    this.picker?.remove();
    this.chess = new Chess(fen);
    this.render();
  }

  flip(on = !this.flipped) {
    this.flipped = on;
    this.picker?.remove();
    if (this.fen) this.render();
  }

  place(square) {
    const x = FILES.indexOf(square[0]);
    const y = 8 - Number(square[1]);
    return this.flipped ? [7 - x, 7 - y] : [x, y];
  }

  render() {
    const targets = this.selected ? this.chess.moves({ square: this.selected, verbose: true }).map((m) => m.to) : [];
    const check = this.chess.inCheck() ? this.chess.findPiece({ type: 'k', color: this.chess.turn() })[0] : null;
    const cells = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const file = this.flipped ? 7 - col : col;
        const rank = this.flipped ? row + 1 : 8 - row;
        const square = FILES[file] + rank;
        const piece = this.chess.get(square);
        const cell = h('button.sq', {
          class: [
            this.chess.squareColor(square),
            this.lastMove && (square === this.lastMove.from || square === this.lastMove.to) && 'last',
            square === this.selected && 'selected',
            square === this.hint && 'hint',
            square === check && 'check',
            targets.includes(square) && (piece ? 'take' : 'go'),
          ].filter(Boolean).join(' '),
          tabindex: this.onMove && !this.locked ? 0 : -1,
          'data-square': square,
          'aria-label': piece ? `${square}, ${piece.color === 'w' ? 'white' : 'black'} ${PIECE_NAME[piece.type]}` : square,
          onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.pick(square); } },
        });
        if (piece) cell.append(h('img', { src: `pieces/${piece.color}${piece.type.toUpperCase()}.svg`, alt: '', draggable: 'false' }));
        if (col === 0) cell.append(h('span.rank', String(rank)));
        if (row === 7) cell.append(h('span.file', FILES[file]));
        if (this.mark?.square === square) cell.append(h('span.badge', { class: this.mark.rating }, this.mark.text));
        cells.push(cell);
      }
    }
    const focused = this.squares.contains(document.activeElement) && document.activeElement.dataset.square;
    this.squares.replaceChildren(...cells);
    if (focused) this.squares.querySelector(`[data-square="${focused}"]`).focus();
    this.arrows.replaceChildren(...this.arrowList.map((a) => this.arrow(a)));
  }

  /** An arrow between two squares. A knight's goes two squares along and then one to the side, like the move. */
  arrow({ from, to, kind = '' }) {
    const [start, end] = [this.place(from), this.place(to)].map((spot) => spot.map((v) => v + 0.5));
    const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
    const knight = Math.abs(dx * dy) === 2;
    const corner = Math.abs(dx) > Math.abs(dy) ? [end[0], start[1]] : [start[0], end[1]];
    return h('polygon.arrow', { class: kind, points: outline(knight ? [start, corner, end] : [start, end]) });
  }

  squareAt(x, y) {
    return document.elementFromPoint(x, y)?.closest('.sq')?.dataset.square ?? null;
  }

  press(event) {
    if (!this.onMove || this.locked || event.button) return;
    const square = event.target.closest('.sq')?.dataset.square;
    if (!square) return;
    event.preventDefault();
    const piece = this.chess.get(square);
    const mine = piece?.color === this.chess.turn();
    if (!mine) return this.pick(square);
    const already = this.selected === square;
    this.squares.setPointerCapture(event.pointerId); // drawing replaces the square under the finger
    this.selected = square;
    this.render();

    const image = this.squares.querySelector(`[data-square="${square}"] img`);
    const start = [event.clientX, event.clientY];
    let dragging = false;
    const move = (e) => {
      const [dx, dy] = [e.clientX - start[0], e.clientY - start[1]];
      if (!dragging && Math.hypot(dx, dy) < 4) return;
      dragging = true;
      image.classList.add('drag');
      image.style.transform = `translate(${dx}px, ${dy}px)`;
    };
    const up = (e) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!dragging) {
        if (already) { this.selected = null; this.render(); }
        return;
      }
      image.classList.remove('drag');
      image.style.transform = '';
      const target = e.type === 'pointerup' ? this.squareAt(e.clientX, e.clientY) : null;
      if (target && target !== square) this.pick(target, true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  pick(square, dropped = false) {
    if (!this.onMove || this.locked) return;
    const options = this.selected ? this.chess.moves({ square: this.selected, verbose: true }).filter((m) => m.to === square) : [];
    if (options.length > 1) return this.askPromotion(options);
    if (options.length === 1) return this.onMove(options[0]);
    const mine = this.chess.get(square)?.color === this.chess.turn();
    this.selected = mine && !dropped && this.selected !== square ? square : dropped ? this.selected : null;
    this.render();
  }

  askPromotion(options) {
    const box = h('div.promotion', { role: 'group', 'aria-label': 'Promote to' },
      ['q', 'r', 'b', 'n'].map((type) => {
        const move = options.find((m) => m.promotion === type);
        return h('button', { 'aria-label': PIECE_NAME[type], onclick: () => { box.remove(); this.onMove(move); } },
          h('img', { src: `pieces/${move.color}${type.toUpperCase()}.svg`, alt: '' }));
      }),
      h('button.quiet', { onclick: () => { box.remove(); this.selected = null; this.render(); } }, 'Cancel'));
    this.picker = box;
    this.node.append(box);
    box.querySelector('button').focus();
  }
}
