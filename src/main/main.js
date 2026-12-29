import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, screen, shell } from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isChesscomPage, libraryActions } from '../app/actions.js';
import { Archive } from '../app/archive.js';
import { ChessCom } from '../app/chesscom.js';
import { Library } from '../app/library.js';
import { EnginePool } from '../app/pool.js';
import { startEngine } from './engine.js';
import { Files } from './files.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
if (process.env.POSTMORTEM_DATA) app.setPath('userData', process.env.POSTMORTEM_DATA);

let window = null;
let library = null;
const pools = [];

/** First start only: unpack the starter archive that came with the app, if there is one. */
async function unpackStarter(target) {
  const starter = path.join(process.env.POSTMORTEM_STARTER ?? process.resourcesPath, 'starter-archive');
  try {
    await fs.access(path.join(target, 'settings.json'));
    return;
  } catch { /* nothing here yet */ }
  try {
    await fs.access(starter);
  } catch {
    return;
  }
  await fs.cp(starter, target, { recursive: true, force: false, filter: (src) => path.basename(src) !== 'settings.json' });
  await fs.copyFile(path.join(starter, 'settings.json'), path.join(target, 'settings.json'));
}

async function ask(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Postmortem/1.0 (personal game archive)' }, signal: AbortSignal.timeout(30000) });
  return { status: response.status, text: await response.text() };
}

async function start() {
  const folder = path.join(app.getPath('userData'), 'archive');
  await fs.mkdir(folder, { recursive: true });
  await unpackStarter(folder);
  const archive = new Archive(new Files(folder));
  await archive.open();
  const cores = os.cpus().length;
  const pool = new EnginePool(Math.min(8, Math.max(1, cores - 2)), startEngine);
  const live = new EnginePool(1, startEngine);
  pools.push(pool, live);
  const book = JSON.parse(await fs.readFile(path.join(root, 'src/assets/openings.json'), 'utf8'));
  library = new Library({ archive, pool, live, book, site: new ChessCom(ask, process.env.POSTMORTEM_API), tell: (event) => window?.webContents.send('event', event) });
  Object.assign(actions, libraryActions(library));
}

const actions = {
  readClipboard: () => clipboard.readText(),
  copy: (text) => clipboard.writeText(String(text)),
  showFolder: () => shell.openPath(library.archive.files.root),
  openOnChesscom: (url) => (isChesscomPage(url) ? shell.openExternal(url) : null),
  exportAll: async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(window, { defaultPath: 'my-chess-games.pgn', filters: [{ name: 'PGN', extensions: ['pgn'] }] });
    if (canceled) return null;
    await fs.writeFile(filePath, await library.archive.exportPgn());
    return filePath;
  },
};

ipcMain.handle('call', async (event, name, ...args) => {
  if (event.senderFrame !== window?.webContents.mainFrame || !Object.hasOwn(actions, name)) return { error: 'Unknown request.' };
  try {
    return { value: await actions[name](...args) };
  } catch (error) {
    if (error.message !== 'cancelled') console.error(name, error);
    return { error: error.message };
  }
});

function menu() {
  const tell = (command) => () => {
    if (!library) return;
    const send = () => window.webContents.send('event', { type: 'command', command });
    if (window) return send();
    openWindow(); // on a Mac the app stays open without one
    window.webContents.once('did-finish-load', send);
  };
  const mac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add a Game…', accelerator: 'CmdOrCtrl+N', click: tell('add') },
        { label: 'Load New Games', accelerator: 'CmdOrCtrl+R', click: tell('sync') },
        { type: 'separator' },
        { label: 'Export All Games…', click: () => actions.exportAll().catch((e) => dialog.showErrorBox('Export failed', e.message)) },
        { label: mac ? 'Show Archive in Finder' : 'Show Archive Folder', click: () => actions.showFolder() },
        { type: 'separator' },
        { role: mac ? 'close' : 'quit' },
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
}

/** Where the window was last time, unless that is on a screen that is gone. */
function lastPlace() {
  const { x, y, width, height } = library.archive.settings.window ?? {};
  if (![x, y, width, height].every(Number.isInteger)) return { width: 1240, height: 820 };
  const seen = screen.getAllDisplays().some(({ workArea: a }) => x + width > a.x + 100 && x < a.x + a.width - 100 && y >= a.y - 20 && y < a.y + a.height - 100);
  return seen ? { x, y, width, height } : { width, height };
}

function openWindow() {
  window = new BrowserWindow({
    ...lastPlace(),
    minWidth: 860,
    minHeight: 600,
    title: 'Postmortem',
    backgroundColor: '#312f2c',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  let timer;
  const remember = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (window) library.archive.saveSettings({ window: window.getNormalBounds() }).catch((error) => console.error('window', error));
    }, 400);
  };
  window.on('resize', remember);
  window.on('move', remember);
  window.on('closed', () => { window = null; });
  window.loadFile(path.join(root, 'out', 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return library && openWindow();
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => { if (!window && library) openWindow(); });
  app.on('will-quit', () => pools.forEach((pool) => pool.close()));
  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark';
    menu();
    await start();
    openWindow();
    library.work();
  }).catch((error) => {
    dialog.showErrorBox('Postmortem could not start', String(error?.message ?? error));
    app.quit();
  });
}
