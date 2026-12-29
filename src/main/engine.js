import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const enginePath = path.join(path.dirname(createRequire(import.meta.url).resolve('stockfish/package.json')), 'bin', 'stockfish-19-lite-single.js');

/** Stockfish in a process of its own. */
export function startEngine({ onLine, onDead }) {
  const child = spawn(process.execPath, [enginePath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  child.on('error', onDead);
  child.on('exit', onDead);
  child.stdin.on('error', () => {});
  let rest = '';
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) onLine(line.trim());
  });
  return { send: (command) => child.stdin.write(`${command}\n`), stop: () => child.kill() };
}
