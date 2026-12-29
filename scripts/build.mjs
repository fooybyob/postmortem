import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

function start(folder) {
  fs.rmSync(at(folder), { recursive: true, force: true });
  fs.mkdirSync(at(folder), { recursive: true });
  fs.cpSync(at('src/assets/pieces'), at(`${folder}/pieces`), { recursive: true });
  fs.copyFileSync(at('src/renderer/style.css'), at(`${folder}/style.css`));
}

// The Mac window
start('out');
fs.copyFileSync(at('src/renderer/index.html'), at('out/index.html'));
await build({ entryPoints: [at('src/renderer/app.js')], outfile: at('out/app.js'), bundle: true, format: 'iife', target: 'chrome140', logLevel: 'warning' });

// The iPhone app's pages, inside its Xcode project
const phone = 'iphone/web';
start(phone);
for (const name of ['index.html', 'phone.css']) fs.copyFileSync(at(`src/phone/${name}`), at(`${phone}/${name}`));
fs.mkdirSync(at(`${phone}/engine`));
for (const type of ['js', 'wasm']) fs.copyFileSync(at(`node_modules/stockfish/bin/stockfish-19-lite-single.${type}`), at(`${phone}/engine/stockfish-19-lite-single.${type}`));
await build({ entryPoints: [at('src/phone/main.js')], outfile: at(`${phone}/app.js`), bundle: true, format: 'iife', target: 'safari17', logLevel: 'warning' });

// The Xcode project copies this folder into the app. Empty means the app starts without games.
fs.mkdirSync(at('iphone/starter-archive'), { recursive: true });
