// Builds Postmortem.app. Usage: node scripts/package-mac.mjs [arm64|x64] [folder with starter-archive]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const root = fileURLToPath(new URL('..', import.meta.url));
const [arch = 'arm64', starter] = process.argv.slice(2);
const platform = process.env.TRY_ON_LINUX ? 'linux' : 'darwin'; // the same files in a Linux build, for testing
execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { stdio: 'inherit' });

const keep = [/^\/package\.json$/, /^\/(src|src\/(main|app|core|assets)|out|node_modules)(\/|$)/];
const drop = [/^\/src\/(renderer|phone|assets\/pieces)/, /^\/node_modules\/stockfish\/bin\/(?!stockfish-19-lite-single\.)/, /^\/node_modules\/\.bin/];
const [out] = await packager({
  dir: root,
  out: path.join(root, 'dist'),
  overwrite: true,
  platform,
  arch,
  name: 'Postmortem',
  appBundleId: 'local.postmortem.app',
  appCategoryType: 'public.app-category.board-games',
  icon: path.join(root, 'assets-src/icon.icns'),
  asar: false,
  prune: true,
  ignore: (file) => Boolean(file) && (!keep.some((r) => r.test(file)) || drop.some((r) => r.test(file))),
  extraResource: starter ? [path.join(starter, 'starter-archive')] : [],
});
if (platform === 'darwin') {
  const dir = path.join(out, 'Postmortem.app/Contents/Frameworks/Electron Framework.framework/Versions/A/Resources');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.lproj') && !/^(en|en_GB|el)\.lproj$/.test(f)) fs.rmSync(path.join(dir, f), { recursive: true });
}
if (process.platform === 'darwin' && platform === 'darwin') {
  // Seals the app again after the changes above. Without an Apple account it is signed for this computer only.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', path.join(out, 'Postmortem.app')], { stdio: 'inherit' });
}
console.log(out);
