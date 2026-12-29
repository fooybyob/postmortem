const API = 'https://api.chess.com/pub';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** chess.com's public game data. `ask(url)` answers { status, text } and rejects when there is no connection. */
export class ChessCom {
  constructor(ask, api = API) {
    Object.assign(this, { ask, api });
  }

  async get(path) {
    for (let attempt = 0; ; attempt++) {
      let answer;
      try {
        answer = await this.ask(`${this.api}${path}`);
      } catch {
        throw new Error("Couldn't reach chess.com. Check your internet connection and try again.");
      }
      const { status, text } = answer;
      if (status >= 200 && status < 300) {
        try {
          return JSON.parse(text);
        } catch {
          throw new Error("chess.com's answer could not be read. Check that you are not behind a Wi-Fi sign-in page, and try again.");
        }
      }
      if (status === 404) return null;
      if (status === 429 && attempt < 4) {
        await wait(2000 * 2 ** attempt);
        continue;
      }
      throw new Error(`chess.com answered with an error (${status}). Try again in a few minutes.`);
    }
  }

  async findPlayer(name) {
    if (!name.trim()) throw new Error('Type your chess.com username first.');
    const player = await this.get(`/player/${encodeURIComponent(name.trim().toLowerCase())}`);
    if (!player) throw new Error(`There is no chess.com account called "${name.trim()}".`);
    return player.username;
  }

  /** Months with games, oldest first, as "2026/12". */
  async monthsOf(name) {
    const data = await this.get(`/player/${encodeURIComponent(name.toLowerCase())}/games/archives`);
    return (data?.archives ?? []).map((url) => url.split('/').slice(-2).join('/')).filter((m) => /^\d{4}\/\d{2}$/.test(m));
  }

  async gamesIn(name, month) {
    return (await this.get(`/player/${encodeURIComponent(name.toLowerCase())}/games/${month}`))?.games ?? [];
  }
}
