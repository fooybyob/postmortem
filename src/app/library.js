import { gameFromApi, gameFromPgn, linkToGame, looksLikePgn, readPgn, splitPgn, uuidIn } from '../core/pgn.js';
import { REVIEW_VERSION, buildReview, finalScore, isError } from '../core/review.js';
import { sideOf } from '../core/stats.js';
import { positionKey, toUci } from '../core/position.js';

export const DEPTHS = { quick: 11, standard: 14, deep: 18 };
const breathe = () => new Promise((r) => setTimeout(r));

/** Whether a removed game is this one. A game pasted without its link is known only by its players and moves. */
const sameGame = (removed, game) => removed.id === game.id || Boolean(removed.uuid && removed.uuid === game.uuid)
  || Boolean(!removed.uuid && removed.id.startsWith('pgn-') && game.signature && removed.signature === game.signature);

/** Everything the app can do with games. The window talks only to this. */
export class Library {
  /** `tell` hears about everything that happens. `site` is chess.com. */
  constructor({ archive, pool, live, book, site, tell = () => {} }) {
    Object.assign(this, { archive, pool, live, book, site, tell });
    this.running = new Map(); // game id -> { promise, done, total }
    this.batchSize = 2;
    this.failed = new Set();
    this.urgent = 0;
    this.practice = new Map(); // game id -> its practice positions
  }

  get depth() {
    return DEPTHS[this.archive.settings.strength] ?? DEPTHS.standard;
  }

  state() {
    const { username = null, strength = 'standard', background = false, lastLoaded = null } = this.archive.settings;
    return { username, strength, background, lastLoaded, games: this.archive.list(), practice: this.archive.practice, damaged: this.archive.damaged };
  }

  async setUser(name) {
    const username = await this.site.findPlayer(name);
    if (username !== this.archive.settings.username) {
      this.syncing = null; // a load for the previous name stops by itself
      this.practice.clear();
      await this.archive.saveSettings({ username, lastLoaded: null });
    }
    return username;
  }

  /** Loads new finished games. Past months that were read in full are not asked for again. */
  sync(full = false) {
    if (this.syncing) return this.syncing;
    const run = this.#sync(full).finally(() => {
      if (this.syncing !== run) return;
      this.syncing = null;
      this.tell({ type: 'sync-end' });
    });
    this.syncing = run;
    return run;
  }

  async #sync(full) {
    const { username } = this.archive.settings;
    const changed = () => this.archive.settings.username !== username;
    if (!username) throw new Error('Add your chess.com username first.');
    const now = new Date();
    const thisMonth = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const months = await this.site.monthsOf(username);
    const finished = new Set(this.archive.settings.finished?.[username.toLowerCase()]);
    const wanted = months.filter((m) => full || !finished.has(m)).reverse();
    const total = { added: 0, seen: 0, skipped: 0 };
    try {
      for (const [i, month] of wanted.entries()) {
        if (changed()) return total;
        this.tell({ type: 'sync', month, step: i + 1, of: wanted.length, added: total.added });
        let clean = true;
        for (const item of await this.site.gamesIn(username, month)) {
          if (changed()) return total;
          if (item.rules !== 'chess' || !item.pgn) {
            total.skipped += 1;
            continue;
          }
          try {
            const game = gameFromApi(item);
            if (this.#removed(game)) continue;
            const { added } = await this.add(game);
            total.seen += 1;
            if (added) total.added += 1;
          } catch {
            total.skipped += 1;
            clean = false;
          }
          await breathe();
        }
        // The month right after may still receive late games, so only settle older ones.
        if (clean && month < thisMonth && now.getUTCDate() > 2) finished.add(month);
      }
    } finally {
      // Games that arrived before an error are there to see.
      if (total.added) this.tell({ type: 'games' });
      this.work();
    }
    if (changed()) return total;
    await this.archive.saveSettings({ finished: { ...this.archive.settings.finished, [username.toLowerCase()]: [...finished] }, lastLoaded: Date.now() });
    return total;
  }

  add(game) {
    return this.archive.add({ ...game, opening: this.archive.find(game) ? undefined : this.#openingOf(game.pgn) });
  }

  /** Games the user removed stay away until they add them again themselves. */
  #removed(game) {
    if (this.asked && (this.asked.id === game.id || (this.asked.uuid && this.asked.uuid === game.uuid))) return false;
    return (this.archive.settings.removed ?? []).some((r) => sameGame(r, game));
  }

  async #welcomeBack(game) {
    if (!this.#removed(game)) return;
    await this.archive.saveSettings({ removed: this.archive.settings.removed.filter((r) => !sameGame(r, game)) });
  }

  #openingOf(pgn) {
    let found = null;
    for (const move of readPgn(pgn).moves) {
      const entry = this.book[positionKey(move.after)];
      if (entry === undefined) break;
      if (entry) found = { eco: entry[0], name: entry[1] };
    }
    return found;
  }

  /** Accepts a chess.com link, one PGN, or a file with many. */
  async addText(text) {
    const link = linkToGame(text) ?? (uuidIn(text) ? { uuid: uuidIn(text) } : null);
    if (link && !looksLikePgn(text)) return this.#addLink(link);
    if (!looksLikePgn(text)) throw new Error('Paste a chess.com game link, or the PGN text of a finished game.');
    const result = { added: 0, known: 0, ids: [], errors: [] };
    const pgns = splitPgn(text);
    for (const [i, pgn] of pgns.entries()) {
      if (i && i % 50 === 0) this.tell({ type: 'adding', done: i, total: pgns.length });
      try {
        const game = gameFromPgn(pgn);
        await this.#welcomeBack(game);
        const { added, id } = await this.add(game);
        result[added ? 'added' : 'known'] += 1;
        result.ids.push(id);
      } catch (error) {
        result.errors.push(error.message);
      }
      await breathe();
    }
    if (!result.ids.length) throw new Error(result.errors[0]);
    this.tell({ type: 'games' });
    this.work();
    return result;
  }

  async #addLink(link) {
    const known = () => this.archive.find({ id: link.id, uuid: link.uuid })?.id;
    if (known()) return { added: 0, known: 1, ids: [known()], errors: [] };
    if (this.archive.settings.username) {
      await this.#welcomeBack(link);
      this.asked = link;
      try {
        await this.sync();
        if (!known()) await this.sync(true);
      } finally {
        this.asked = null;
      }
      if (known()) return { added: 1, known: 0, ids: [known()], errors: [] };
    }
    throw new Error(
      `That game isn't among ${this.archive.settings.username ? `${this.archive.settings.username}'s` : 'your'} finished games yet. ` +
      'chess.com can take up to a day to list a new game. To add it now, open it on chess.com, choose Share, copy the PGN and paste it here.',
    );
  }

  async open(id) {
    const game = await this.archive.game(id);
    if (!game) throw new Error('This game is no longer in the archive.');
    return { game, review: await this.archive.review(id) };
  }

  /** Reviews a game now: the one asked for last goes first, ahead of anything in the background. */
  review(id, { urgent = true, again = false } = {}) {
    const existing = this.running.get(id);
    if (existing) {
      if (urgent) this.pool.setPriority(id, --this.urgent);
      return existing.promise;
    }
    const entry = { done: 0, total: 1 };
    entry.promise = this.#review(id, urgent ? --this.urgent : 5, again, entry).finally(() => this.running.delete(id));
    this.running.set(id, entry);
    return entry.promise;
  }

  async #review(id, priority, again, entry) {
    const game = await this.archive.game(id);
    if (!game) throw new Error('This game is no longer in the archive.');
    const depth = this.depth;
    if (!again) {
      const old = await this.archive.review(id);
      if (old?.version === REVIEW_VERSION && old.depth >= depth) return old;
    }
    const { moves, clocks, startFen } = readPgn(game.pgn);
    const ucis = moves.map(toUci);
    entry.total = moves.length + 1;
    const evals = await Promise.all([startFen, ...moves.map((m) => m.after)].map(async (fen, i) => {
      const result = finalScore(fen)
        ? null
        : await this.pool.analyse({ fen: startFen, moves: ucis.slice(0, i), depth, priority, group: id });
      entry.done += 1;
      this.tell({ type: 'progress', id, done: entry.done, total: entry.total });
      return result;
    })).catch((error) => {
      this.pool.cancel(id);
      throw error;
    });
    const review = await buildReview({ moves, clocks, timeControl: game.timeControl, evals, book: this.book, pause: breathe });
    review.depth = depth;
    review.at = Date.now();
    if (!this.archive.games.has(id)) throw new Error('This game is no longer in the archive.');
    await this.archive.saveReview(id, review);
    this.practice.delete(id);
    this.tell({ type: 'reviewed', id, entry: this.archive.games.get(id) });
    return review;
  }

  needsReview(game) {
    return game.plies >= 2 && !this.failed.has(game.id) && !(game.review?.version === REVIEW_VERSION);
  }

  async setBackground(on) {
    await this.archive.saveSettings({ background: on });
    if (on) {
      this.failed.clear();
      this.work();
    } else {
      for (const id of this.background ?? []) this.pool.cancel(id);
    }
    this.tell({ type: 'background', on });
  }

  /** Keeps a couple of games under review for as long as the background switch is on. */
  work() {
    this.background ??= new Set();
    if (!this.archive.settings.background) return;
    for (const game of this.archive.list()) {
      if (this.background.size >= this.batchSize) break;
      if (!this.needsReview(game) || this.running.has(game.id)) continue;
      this.background.add(game.id);
      this.review(game.id, { urgent: false })
        .catch((error) => { if (error.message !== 'cancelled') this.failed.add(game.id); })
        .finally(() => {
          this.background.delete(game.id);
          this.work();
        });
    }
  }

  async remove(id) {
    this.pool.cancel(id);
    const game = this.archive.games.get(id);
    this.practice.delete(id);
    await this.archive.remove(id);
    if (game) await this.archive.saveSettings({ removed: [...(this.archive.settings.removed ?? []), { id, uuid: game.uuid, signature: game.signature }] });
    this.tell({ type: 'games' });
  }

  /** A quick answer about one position, for trying out moves and for practice. */
  async ask(fen) {
    const final = finalScore(fen);
    if (final) return { final: true, lines: [{ score: final, pv: [] }] };
    this.live.cancel('ask');
    return this.live.analyse({ fen, depth: 15, priority: 0, group: 'ask' });
  }

  /** The user's own errors, with the position just before each. */
  mistakes() {
    this.collecting ??= this.#mistakes().finally(() => { this.collecting = null; });
    return this.collecting;
  }

  async #mistakes() {
    const found = [];
    for (const game of this.archive.list()) {
      const side = sideOf(game, this.archive.settings.username);
      if (!side || game.review?.version !== REVIEW_VERSION) continue;
      if (!this.practice.has(game.id)) this.practice.set(game.id, await this.#mistakesIn(game, side));
      found.push(...this.practice.get(game.id));
    }
    return found;
  }

  async #mistakesIn(game, side) {
    const review = await this.archive.review(game.id);
    const found = [];
    review?.moves.forEach((m, i) => {
      if (m.color !== side[0] || !isError(m.rating) || !m.best.san || m.loss <= 0.05) return; // too close to be a fair question
      found.push({
        key: `${game.id}:${i}`, gameId: game.id, ply: i, fen: m.fen, color: m.color, rating: m.rating, loss: m.loss,
        played: m.san, best: m.best, line: m.line, why: m.why, lastMove: m.previous,
        opponent: game[side === 'white' ? 'black' : 'white'].name, endedAt: game.endedAt,
      });
    });
    return found;
  }
}
