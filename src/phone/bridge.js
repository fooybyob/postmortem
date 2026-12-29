import book from '../assets/openings.json';
import { isChesscomPage, libraryActions } from '../app/actions.js';
import { Archive } from '../app/archive.js';
import { ChessCom } from '../app/chesscom.js';
import { Library } from '../app/library.js';
import { EnginePool } from '../app/pool.js';

/** Asks the Swift part. Rejects with its message. */
const phone = (action, values = {}) => window.webkit.messageHandlers.phone.postMessage({ action, ...values });

const files = {
  all: (folder) => phone('all', { folder }),
  read: (name) => phone('read', { name }),
  write: (name, text) => phone('write', { name, text }),
  remove: (name) => phone('remove', { name }),
  setAside: (name) => phone('setAside', { name }),
};

/** Stockfish in a web worker. */
function startEngine({ onLine, onDead }) {
  const worker = new Worker('engine/stockfish-19-lite-single.js');
  worker.onmessage = ({ data }) => { for (const line of String(data).split('\n')) onLine(line.trim()); };
  worker.onerror = (event) => {
    event.preventDefault();
    worker.terminate();
    onDead();
  };
  return { send: (command) => worker.postMessage(command), stop: () => worker.terminate() };
}

/** One position in a hundred takes twenty times as long as the rest. A phone stops there a little earlier. */
const limit = (depth) => (depth > 15 ? 8_000_000 : 2_000_000);

const listeners = [];
const archive = new Archive(files);
const library = new Library({
  archive,
  pool: new EnginePool(2, startEngine, limit), // a phone has two fast cores
  live: new EnginePool(1, startEngine, limit),
  book,
  site: new ChessCom((url) => phone('get', { url })),
  tell: (event) => {
    const copy = structuredClone(event);
    for (const listener of listeners) listener(copy);
  },
});
const ready = archive.open().then(() => library.work());

const actions = {
  ...libraryActions(library),
  readClipboard: () => phone('paste'),
  copy: (text) => phone('copy', { text: String(text) }),
  openOnChesscom: (url) => (isChesscomPage(url) ? phone('open', { url }) : null),
  exportAll: async () => phone('share', { name: 'my-chess-games.pgn', text: await archive.exportPgn() }),
};

window.app = {
  phone: true,
  onEvent: (listener) => listeners.push(listener),
  /** Copies what goes in and out, so the page and the library never share an object. */
  call: async (name, ...args) => {
    try {
      await ready;
      return { value: structuredClone(await actions[name](...structuredClone(args))) };
    } catch (error) {
      return { error: error.message };
    }
  },
};
