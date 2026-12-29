import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Archive } from '../src/app/archive.js';
import { ChessCom } from '../src/app/chesscom.js';
import { Library } from '../src/app/library.js';
import { Files } from '../src/main/files.js';
import { gameFromPgn } from '../src/core/pgn.js';
import { record, rolling, rowsFor, statistics } from '../src/core/stats.js';

const pgn = (headers = {}, moves = '1. e4 e5 2. Nf3') =>
  Object.entries({ White: 'Me', Black: 'Bob', Result: '1-0', UTCDate: '2026.01.02', ...headers }).map(([k, v]) => `[${k} "${v}"]`).join('\n') + `\n\n${moves} ${headers.Result ?? '1-0'}`;
const open = async (root) => {
  const archive = new Archive(new Files(root));
  await archive.open();
  return archive;
};

test('games survive a restart and are never stored twice', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  let archive = await open(root);
  const linked = gameFromPgn(pgn({ Link: 'https://www.chess.com/game/live/7' }));
  assert.equal((await archive.add(linked)).added, true);
  assert.equal((await archive.add(gameFromPgn(pgn()))).added, false, 'same game without its link');
  assert.equal((await archive.add(gameFromPgn(pgn({ Link: 'https://www.chess.com/game/live/8' })))).added, true, 'another game with the same moves');
  assert.equal((await archive.add(gameFromPgn(pgn({ UTCDate: '2026.03.02' })))).added, true, 'same moves months later');
  await archive.add({ ...linked, theirAccuracy: { white: 90, black: 80 } });
  await archive.savePractice('live-7:0', { solved: true });
  await fs.writeFile(path.join(root, 'games', 'broken.json'), '{ half a fi');

  archive = await open(root);
  assert.equal(archive.games.size, 3);
  assert.deepEqual(archive.games.get('live-7').theirAccuracy, { white: 90, black: 80 });
  assert.equal(archive.practice['live-7:0'].solved, 1);
  assert.deepEqual(archive.damaged, ['games/broken.json']);
  assert.equal(await fs.readFile(path.join(root, 'games', 'broken.json.damaged'), 'utf8'), '{ half a fi');
  assert.equal((await archive.exportPgn()).match(/\[White /g).length, 3);
  await archive.remove('live-7');
  assert.equal((await open(root)).games.size, 2);
  await fs.rm(root, { recursive: true });
});

test('statistics', () => {
  const game = (id, white, winner, extra = {}) => ({
    id, white: { name: white ? 'Me' : 'Bob', rating: 500 }, black: { name: white ? 'Bob' : 'Me', rating: 500 }, winner,
    speed: 'blitz', endedAt: 1000 + Number(id), ending: 'time', opening: { name: 'Caro-Kann Defense: Advance' }, review: null, ...extra,
  });
  const side = { counts: { blunder: 2 }, phases: { opening: { moves: 10, errors: 1, blunders: 1 } }, clock: { low: { moves: 4, errors: 1 }, normal: { moves: 6, errors: 0 } }, wasWinning: true, wasLosing: false, lastChance: 0.9 };
  const review = { accuracy: { white: 80, black: 60 }, summary: { white: side, black: side } };
  const games = [game('1', true, 'white'), game('2', true, 'black', { review }), game('3', false, 'draw'), game('4', true, null), { ...game('5', true, 'white'), white: { name: 'Zed' } }];
  const rows = rowsFor(games, 'me');
  assert.deepEqual(rows.map((r) => r.result), ['win', 'loss', 'draw']); // no result and other people's games are left out
  assert.equal(record(rows).games, 3);
  const s = statistics(rows);
  assert.equal(s.reviewed, 1);
  assert.equal(s.accuracy, 80);
  assert.equal(s.blundersPerGame, 2);
  assert.equal(s.phases[0].rate, 10);
  assert.equal(s.clock.low.rate, 25);
  assert.deepEqual(s.conversion, { winning: 1, won: 0, losing: 0, saved: 0 });
  assert.equal(s.lostOnTime.whileAhead, 1);
  assert.equal(s.openings[0].name, 'Caro-Kann Defense');
  assert.equal(rowsFor(games, 'me', { color: 'black' }).length, 1);
  assert.equal(rowsFor(games, null).length, 0);
  assert.deepEqual(rolling([1, 2, 3], 2), [1, 1.5, 2.5]);
});

test('damaged files are kept, reported once, and games are looked for again', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  let archive = await open(root);
  await archive.add(gameFromPgn(pgn({ Link: 'https://www.chess.com/game/live/7' })));
  await archive.saveSettings({ username: 'Me', finished: { me: ['2026/01'] }, lastLoaded: 5 });
  await archive.savePractice('live-7:0', { solved: true });
  await fs.writeFile(path.join(root, 'games', 'odd.json'), '{"id":"odd","white":null}');
  await fs.writeFile(path.join(root, 'reviews', 'live-7.json'), '{"version":2}');
  await fs.writeFile(path.join(root, 'practice.json'), '{"live-7:0":');
  archive = await open(root);
  assert.deepEqual(archive.damaged.toSorted(), ['games/odd.json', 'practice.json', 'reviews/live-7.json']);
  assert.deepEqual(archive.settings, { username: 'Me', finished: {}, lastLoaded: null });
  assert.equal(archive.games.get('live-7').review, null);
  await archive.savePractice('live-7:1', { solved: false });
  assert.equal(await fs.readFile(path.join(root, 'practice.json.damaged'), 'utf8'), '{"live-7:0":');
  await fs.writeFile(path.join(root, 'settings.json'), '');
  assert.deepEqual((await open(root)).settings, {});
  assert.deepEqual((await open(root)).damaged, []);
  await fs.rm(root, { recursive: true });
});

test('many answers saved at once all arrive', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  const archive = await open(root);
  await Promise.all(Array.from({ length: 40 }, (_, i) => archive.savePractice(`a:${i}`, { solved: true })));
  assert.equal(Object.keys((await open(root)).practice).length, 40);
  await fs.rm(root, { recursive: true });
});

/** A stand-in for chess.com. `months` is { name: { month: [game numbers] } }. */
async function withChesscom(months, run) {
  const real = globalThis.fetch;
  const asked = [];
  const state = { slow: null };
  globalThis.fetch = async (url) => {
    const [, name, month] = /player\/(\w+)(?:\/games\/(.+))?$/.exec(url);
    asked.push(`${name} ${month ?? ''}`.trim());
    if (state.slow && month !== 'archives') await state.slow;
    const json = !month ? { username: name } : month === 'archives' ? { archives: Object.keys(months[name]).map((m) => `x/${m}`) }
      : { games: months[name][month].map((n) => ({
          url: `https://www.chess.com/game/live/${n}`, uuid: `u${n}`, rules: 'chess', time_class: 'blitz', time_control: '300', end_time: 1000 + n,
          pgn: pgn({ White: name, Round: String(n) }, n % 2 ? '1. d4 d5' : '1. e4 e5'), white: { username: name, result: 'win' }, black: { username: `b${n}`, result: 'resigned' },
        })) };
    return new Response(JSON.stringify(json));
  };
  try {
    await run({ asked, state });
  } finally {
    globalThis.fetch = real;
  }
}
const ask = async (url) => {
  const response = await fetch(url);
  return { status: response.status, text: await response.text() };
};
const library = async (root, tell) => new Library({ archive: await open(root), pool: { cancel() {} }, live: {}, book: {}, site: new ChessCom(ask), tell });

test('a removed game stays away until it is added again by hand', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  await withChesscom({ ann: { '2025/01': [1, 2] } }, async () => {
    const lib = await library(root);
    await lib.setUser('ann');
    assert.equal((await lib.sync()).added, 2);
    await lib.remove('live-1');
    assert.equal((await lib.sync(true)).added, 0);
    assert.deepEqual((await lib.addText('https://www.chess.com/game/live/1')).ids, ['live-1']);
    assert.equal(lib.archive.games.size, 2);
  });
  await fs.rm(root, { recursive: true });
});

test('changing the username while games load does not skip months of either player', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  await withChesscom({ ann: { '2025/01': [1], '2025/02': [2] }, bob: { '2025/01': [3], '2025/02': [4] } }, async ({ state }) => {
    const lib = await library(root);
    await lib.setUser('ann');
    let go;
    state.slow = new Promise((r) => { go = r; });
    const first = lib.sync();
    await new Promise((r) => setTimeout(r, 20));
    const change = lib.setUser('bob');
    await new Promise((r) => setTimeout(r, 20));
    state.slow = null;
    go();
    await change;
    await first;
    await lib.sync();
    assert.ok(lib.archive.games.has('live-3') && lib.archive.games.has('live-4'));
    await lib.setUser('ann');
    await lib.sync();
    assert.equal(lib.archive.games.size, 4);
  });
  await fs.rm(root, { recursive: true });
});

test('an answer that is not from chess.com is explained', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<html>Sign in to the Wi-Fi</html>');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  try {
    const lib = await library(root);
    await assert.rejects(lib.setUser('ann'), /Wi-Fi sign-in page/);
    await assert.rejects(lib.setUser('  '), /Type your chess.com username/);
  } finally {
    globalThis.fetch = real;
  }
  await fs.rm(root, { recursive: true });
});

test('a removed game that was pasted without its link stays away too', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  await withChesscom({ ann: { '2025/01': [1] } }, async () => {
    const lib = await library(root);
    const { ids } = await lib.addText(pgn({ White: 'ann', Black: 'b1' }, '1. d4 d5'));
    await lib.remove(ids[0]);
    await lib.setUser('ann');
    assert.equal((await lib.sync(true)).added, 0);
    assert.deepEqual((await lib.addText('https://www.chess.com/game/live/1')).ids, ['live-1']);
  });
  await fs.rm(root, { recursive: true });
});

test('games that arrived before an error are announced', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  await withChesscom({ ann: { '2025/01': [1], '2025/02': [2] } }, async () => {
    const works = globalThis.fetch;
    globalThis.fetch = async (url) => (url.endsWith('2025/01') ? new Response('', { status: 500 }) : works(url));
    const events = [];
    const lib = await library(root, (e) => events.push(e.type));
    await lib.setUser('ann');
    await assert.rejects(lib.sync(), /error \(500\)/);
    assert.equal(lib.archive.games.size, 1);
    assert.ok(events.includes('games'));
    globalThis.fetch = works;
    assert.equal((await lib.sync()).added, 1);
  });
  await fs.rm(root, { recursive: true });
});

test('the game opened last is reviewed first', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-'));
  const jobs = [];
  const lib = new Library({ archive: await open(root), pool: { analyse: (job) => { jobs.push(job); return new Promise(() => {}); }, setPriority: (group, priority) => jobs.push({ group, priority }) }, live: {}, book: {} });
  const { ids } = await lib.addText(`${pgn({ Date: '1' })}\n\n${pgn({ UTCDate: '2025.01.01' }, '1. d4 d5')}`);
  for (const id of ids) void lib.review(id);
  await new Promise((r) => setTimeout(r, 50));
  const level = (id) => jobs.findLast((j) => j.group === id).priority;
  assert.ok(level(ids[1]) < level(ids[0]));
  void lib.review(ids[0]);
  assert.ok(level(ids[0]) < level(ids[1]));
  await fs.rm(root, { recursive: true });
});
