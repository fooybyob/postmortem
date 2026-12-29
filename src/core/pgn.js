import { Chess } from 'chess.js';

const RESULT = { '1-0': 'white', '0-1': 'black', '1/2-1/2': 'draw' };

export function linkToGame(text) {
  // Today's links say game/live/5. Older ones say live/game/5, or game/5 for a live game.
  const m = /chess\.com\/(?:[a-z-]+\/)*?(?:game\/(live|daily)|(live|daily)\/game|game)\/(\d+)(?![\w-])/i.exec(text);
  if (!m) return null;
  const kind = (m[1] ?? m[2] ?? 'live').toLowerCase();
  return { kind, number: m[3], id: `${kind}-${m[3]}` };
}

/** Some chess.com links and PGN files name a game by a long id instead of a number. */
export function uuidIn(text) {
  return /chess\.com\/\S*?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i.exec(text)?.[1].toLowerCase() ?? null;
}

export const looksLikePgn = (text) => /^\s*\[\w+\s+"/m.test(text) || /(^|[\s}])\d+\s*\.+\s*(\{[^}]*\}\s*)*([a-h][1-8x]|[NBRQK][a-hx1-8]|O-O|0-0)/.test(text);

/** "0:02:59.9" -> 179.9 */
export function clockSeconds(text) {
  return text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

export function baseSeconds(timeControl) {
  const m = /^(\d+)(?:\+\d+)?$/.exec(timeControl ?? '');
  return m ? Number(m[1]) : null;
}

/** Same groups chess.com uses: game length estimated as base + 40 increments. */
export function speedOf(timeControl) {
  if (/^1\/\d+$/.test(timeControl ?? '')) return 'daily';
  const m = /^(\d+)(?:\+(\d+))?$/.exec(timeControl ?? '');
  if (!m) return 'other';
  const estimate = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return estimate < 180 ? 'bullet' : estimate < 600 ? 'blitz' : 'rapid';
}

/** Undoes what copying from a web page or another program can do to a PGN. */
const clean = (text) => text
  .replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[\u00A0\u2007\u202F]/g, ' ')
  .replace(/(^|[\s"])½\s?[-–—−]\s?½(?=[\s"]|$)/g, '$11/2-1/2')
  .replace(/(^|[\s"])(1\/2|[01O])[–—−](?=[01O])/g, '$1$2-').replace(/(O-O)[–—−](?=O)/g, '$1-')
  .replace(/^(\s*\[\w+\s+")(.*)("\])/gm, (_, open, value, close) => open + value.replaceAll('\\"', "'") + close)
  .trim();

/** Reads one finished game. Throws a readable error when the text is not a legal game. */
export function readPgn(pgn) {
  const chess = new Chess();
  try {
    chess.loadPgn(clean(pgn));
  } catch (error) {
    const move = /Invalid move in PGN: (\S+)/.exec(error.message)?.[1];
    throw new Error(move ? `This doesn't read as a chess game: “${move}” is not a legal move there. Check that all of the text was copied.`
      : "This doesn't read as a chess game. Check that all of the text was copied.");
  }
  const headers = chess.getHeaders();
  const moves = chess.history({ verbose: true });
  const clocks = [...pgn.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((m) => clockSeconds(m[1]));
  return {
    headers,
    startFen: moves[0]?.before ?? chess.fen(),
    endFen: chess.fen(),
    moves,
    clocks: clocks.length === moves.length ? clocks : null, // side lines would shift the clocks
  };
}

/** Splits a file with several games in it: at the first tag after some moves, or at a new move 1 after a result. */
export function splitPgn(text) {
  const games = [[]];
  let moves = false;
  let ended = false;
  let comment = false;
  for (const line of clean(text).split('\n')) {
    const tag = /^\s*\[[A-Za-z]\w*\s+"/.test(line);
    if (!comment && ((tag && moves) || (ended && /^\s*1\s*\.(?!\.)/.test(line)))) {
      games.push([]);
      moves = false;
    }
    if (tag) ended = false;
    else if (line.trim()) {
      moves = true;
      comment = line.lastIndexOf('{') === line.lastIndexOf('}') ? comment : line.lastIndexOf('{') > line.lastIndexOf('}');
      ended = !comment && /(^|\s)(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(line);
    }
    games.at(-1).push(line);
  }
  return games.map((lines) => lines.join('\n').trim()).filter(Boolean);
}

const known = (value) => (value && !/^\?+$|^[?.]+$/.test(value) ? value : null);

function endTime(headers) {
  const date = known(headers.EndDate) ?? known(headers.UTCDate) ?? known(headers.Date);
  const m = /^(\d{4})\.(\d{2})\.(\d{2})$/.exec(date ?? '');
  if (!m) return null;
  const t = /^(\d{2}):(\d{2}):(\d{2})/.exec(headers.EndTime ?? headers.UTCTime ?? '') ?? [0, 12, 0, 0];
  return Date.UTC(+m[1], m[2] - 1, +m[3], +t[1], +t[2], +t[3]) / 1000;
}

/** Some files leave out the result of a game that ended on the board. */
function resultOnBoard(fen) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return chess.turn() === 'w' ? 'black' : 'white';
  return chess.isStalemate() || chess.isInsufficientMaterial() ? 'draw' : null;
}

export function gameFromPgn(pgn) {
  // Other kinds of chess often don't read at all, so look at the tag first.
  const variant = /^\s*\[Variant\s+"([^"]*)"/im.exec(pgn)?.[1];
  if (variant && !/^(standard|chess|from position)$/i.test(variant)) throw new Error('Only standard chess can be reviewed.');
  const { headers, moves, endFen } = readPgn(pgn);
  if (!moves.length) throw new Error('This game has no moves.');
  const winner = RESULT[headers.Result] ?? resultOnBoard(endFen);
  if (!winner) throw new Error('This game has no result yet. Only finished games can be added.');
  const link = linkToGame(`${headers.Link ?? ''} ${headers.Site ?? ''}`);
  const signature = signatureOf(headers.White, headers.Black, moves);
  return {
    id: link?.id ?? `pgn-${hash(signature + (headers.UTCDate ?? headers.Date ?? ''))}`,
    uuid: uuidIn(headers.Link ?? ''),
    url: link ? `https://www.chess.com/game/${link.kind}/${link.number}` : null,
    source: 'pasted',
    signature,
    white: { name: known(headers.White) ?? 'White', rating: Number(headers.WhiteElo) || null },
    black: { name: known(headers.Black) ?? 'Black', rating: Number(headers.BlackElo) || null },
    winner,
    ending: endingFromText(headers.Termination, moves.at(-1)),
    endedAt: endTime(headers),
    speed: speedOf(headers.TimeControl),
    timeControl: known(headers.TimeControl),
    rated: null,
    plies: moves.length,
    theirAccuracy: null,
    pgn,
  };
}

const API_ENDING = {
  checkmated: 'checkmate', resigned: 'resignation', timeout: 'time', abandoned: 'abandonment',
  stalemate: 'stalemate', agreed: 'agreement', repetition: 'repetition', insufficient: 'insufficient material',
  '50move': 'fifty-move rule', timevsinsufficient: 'time against insufficient material', aborted: 'aborted',
};

/** A game as chess.com's public data service returns it. */
export function gameFromApi(item) {
  const { moves } = readPgn(item.pgn);
  const loser = [item.white.result, item.black.result].find((r) => r !== 'win');
  const link = linkToGame(item.url);
  return {
    id: link?.id ?? item.uuid,
    uuid: item.uuid?.toLowerCase() ?? null,
    url: item.url,
    source: 'chess.com',
    signature: signatureOf(item.white.username, item.black.username, moves),
    white: { name: item.white.username, rating: item.white.rating ?? null },
    black: { name: item.black.username, rating: item.black.rating ?? null },
    winner: item.white.result === 'win' ? 'white' : item.black.result === 'win' ? 'black' : loser === 'aborted' ? null : 'draw',
    ending: API_ENDING[loser] ?? loser ?? null,
    endedAt: item.end_time,
    speed: item.time_class,
    timeControl: item.time_control,
    rated: item.rated,
    plies: moves.length,
    theirAccuracy: item.accuracies ?? null,
    pgn: item.pgn,
  };
}

export function signatureOf(white, black, moves) {
  return `${white}|${black}|${moves.map((m) => m.san).join(' ')}`.toLowerCase();
}

function endingFromText(termination, last) {
  if (last?.san.endsWith('#')) return 'checkmate';
  const t = (termination ?? '').toLowerCase();
  for (const [word, ending] of [
    ['checkmate', 'checkmate'], ['resign', 'resignation'], ['insufficient', 'insufficient material'], ['time', 'time'],
    ['abandon', 'abandonment'], ['stalemate', 'stalemate'], ['repetition', 'repetition'], ['agree', 'agreement'],
  ]) if (t.includes(word)) return ending;
  return null;
}

function hash(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}
