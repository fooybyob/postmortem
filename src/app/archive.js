const safeName = (id) => id.replace(/[^\w-]/g, '_');

const nameOf = (folder, id) => `${folder}/${safeName(id)}.json`;

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isSide = (x) => isObject(x) && typeof x.name === 'string';
const isGame = (x) => isObject(x) && typeof x.id === 'string' && typeof x.pgn === 'string' && isSide(x.white) && isSide(x.black) && Number.isInteger(x.plies);
const isSummary = (x) => isObject(x) && isObject(x.counts) && isObject(x.phases);
const isReview = (x) => isObject(x) && isObject(x.accuracy) && Array.isArray(x.moves) && isObject(x.summary) && isSummary(x.summary.white) && isSummary(x.summary.black);
const isPractice = (x) => isObject(x) && Object.values(x).every(isObject);

/** Undefined when the text is not JSON, null when there is no text. */
function parse(text) {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The archive on disk:
 *   games/<id>.json     one finished game, with its PGN
 *   reviews/<id>.json   its review
 *   practice.json, settings.json
 */
export class Archive {
  /** `files` reads and writes the folder: all(folder), read(name), write(name, text), remove(name), setAside(name). */
  constructor(files) {
    this.files = files;
    this.writing = Promise.resolve();
    this.games = new Map(); // id -> game without the PGN, plus the review's headline numbers
  }

  async open() {
    this.damaged = [];
    this.settings = await this.check('settings.json', await this.files.read('settings.json'), isObject) ?? {};
    // Without this file the next start would look like the first one.
    if (this.damaged.length) await this.saveSettings({});
    this.practice = await this.check('practice.json', await this.files.read('practice.json'), isPractice) ?? {};
    const reviews = new Map((await this.files.all('reviews')).map(({ name, text }) => [name, text]));
    for (const { name, text } of await this.files.all('games')) {
      const game = await this.check(`games/${name}`, text, isGame);
      if (!game) continue;
      const review = await this.check(nameOf('reviews', game.id), reviews.get(`${safeName(game.id)}.json`) ?? null, isReview);
      this.games.set(game.id, this.entry(game, review));
    }
    // A lost game may still be on chess.com, so let the next load go through every month again.
    if (this.damaged.some((name) => name.startsWith('games'))) await this.saveSettings({ finished: {}, lastLoaded: null });
  }

  /** What a file holds, or null. A damaged one is set aside and reported, so nothing writes over it. */
  async check(name, text, valid) {
    const data = parse(text);
    if (data === null && text === null) return null;
    if (data !== undefined && valid(data)) return data;
    await this.files.setAside(name);
    this.damaged.push(name);
    return null;
  }

  /** Writes one file at a time, always with the newest data. */
  save(name, data) {
    const write = () => this.files.write(name, JSON.stringify(data()));
    this.writing = this.writing.then(write, write);
    return this.writing;
  }

  entry({ pgn, ...game }, review) {
    return { ...game, review: review ? headline(review) : null };
  }

  /** The stored game that is the same as this one, if any. */
  find(game) {
    if (this.games.has(game.id)) return this.games.get(game.id);
    if (!game.signature) return [...this.games.values()].find((g) => game.uuid && g.uuid === game.uuid) ?? null;
    const linked = (g) => !g.id.startsWith('pgn-');
    for (const known of this.games.values()) {
      if (game.uuid && known.uuid === game.uuid) return known;
      if (known.signature !== game.signature) continue;
      if (linked(known) && linked(game)) continue; // two real games with the same moves
      if (!known.endedAt || !game.endedAt || Math.abs(known.endedAt - game.endedAt) < 2 * 86400) return known;
    }
    return null;
  }

  async add(game) {
    const known = this.find(game);
    if (known) {
      // chess.com adds its own accuracy later, once a game has been reviewed there.
      if (game.theirAccuracy && !known.theirAccuracy) {
        const stored = await this.game(known.id);
        await this.files.write(nameOf('games', known.id), JSON.stringify({ ...stored, theirAccuracy: game.theirAccuracy }));
        known.theirAccuracy = game.theirAccuracy;
      }
      return { added: false, id: known.id };
    }
    await this.files.write(nameOf('games', game.id), JSON.stringify(game));
    this.games.set(game.id, this.entry(game, null));
    return { added: true, id: game.id };
  }

  async game(id) {
    return parse(await this.files.read(nameOf('games', id))) ?? null;
  }

  async review(id) {
    return parse(await this.files.read(nameOf('reviews', id))) ?? null;
  }

  async saveReview(id, review) {
    await this.files.write(nameOf('reviews', id), JSON.stringify(review));
    this.games.get(id).review = headline(review);
  }

  async remove(id) {
    await this.files.remove(nameOf('games', id));
    await this.files.remove(nameOf('reviews', id));
    this.games.delete(id);
  }

  async saveSettings(changes) {
    Object.assign(this.settings, changes);
    await this.save('settings.json', () => this.settings);
  }

  async savePractice(key, result) {
    const old = this.practice[key] ?? { tries: 0, solved: 0 };
    this.practice[key] = { tries: old.tries + 1, solved: old.solved + (result.solved ? 1 : 0), last: result.solved, at: Date.now() };
    await this.save('practice.json', () => this.practice);
  }

  list() {
    return [...this.games.values()].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0));
  }

  async exportPgn() {
    const parts = [];
    for (const { id } of this.list()) parts.push((await this.game(id)).pgn.trim());
    return parts.join('\n\n\n') + '\n';
  }
}

const headline = ({ version, depth, accuracy, summary }) => ({ version, depth, accuracy, summary });
