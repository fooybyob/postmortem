// Turns the lichess-org/chess-openings TSV files (CC0) into one lookup: position -> [ECO, name].
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { positionKey } from '../src/core/position.js';

const dir = process.argv[2];
const book = {};
for (const letter of 'abcde') {
  const rows = fs.readFileSync(path.join(dir, `${letter}.tsv`), 'utf8').trim().split('\n').slice(1);
  for (const row of rows) {
    const [eco, name, pgn] = row.split('\t');
    const chess = new Chess();
    for (const san of pgn.replace(/\d+\.+/g, ' ').trim().split(/\s+/)) {
      chess.move(san);
      const key = positionKey(chess.fen());
      book[key] ??= 0; // on the way to a named line: still book, but no name of its own
    }
    book[positionKey(chess.fen())] = [eco, name];
  }
}
fs.writeFileSync(new URL('../src/assets/openings.json', import.meta.url), JSON.stringify(book));
console.log(Object.keys(book).length, 'positions');
