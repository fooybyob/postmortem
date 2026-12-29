import { call, h, phone, plural, toast } from './dom.js';
import { changeUser, go, store, waiting } from './app.js';

export function settingsView() {
  const name = h('input', { id: 'account', value: store.username ?? '', autocomplete: 'off', spellcheck: 'false' });
  const save = h('button.primary', 'Save and load games');
  const left = waiting();
  const strengths = [['quick', 'Quick', 'Good for finding hanging pieces.'], ['standard', 'Standard', 'The balance most games need.'], ['deep', 'Deep', 'Several times slower, a little sharper.']];
  return {
    node: h('div.page.settings',
      h('h1.page-title', 'Settings'),
      h('section', h('h2', 'chess.com account'),
        h('form', {
          onsubmit: async (e) => {
            e.preventDefault();
            save.disabled = true;
            save.textContent = 'Loading…';
            await changeUser(name.value).catch((error) => toast(error.message, 'bad'));
            save.disabled = false;
            save.textContent = 'Save and load games';
          },
        }, h('label', { for: 'account' }, 'Username'), name, save),
        h('p.faint', 'Only your public finished games are read. The app never asks for a password.')),
      h('section', h('h2', 'Reviews'),
        h('label.check', h('input', { id: 'background', type: 'checkbox', checked: store.background, onchange: async (e) => { store.background = e.target.checked; await call('setBackground', store.background); go('settings'); } }),
          'Review games in the background', left ? h('span.faint', `${plural(left, 'game')} to go`) : h('span.faint', 'All games are reviewed')),
        h('fieldset', h('legend', 'How hard the engine looks at new reviews'), strengths.map(([key, label, note]) => h('label.check',
          h('input', { type: 'radio', name: 'strength', value: key, checked: store.strength === key, onchange: async () => { store.strength = key; await call('setStrength', key); } }), label, h('span.faint', note))))),
      h('section', h('h2', 'Your archive'),
        h('p', `${plural(store.games.length, 'game')}, kept as plain files on this ${phone ? 'iPhone. You can copy them in the Files app, under Postmortem' : 'computer'}.`),
        h('div.actions.start', !phone && h('button.quiet', { onclick: () => call('showFolder') }, 'Show the files'),
          h('button.quiet', { onclick: async () => { try { const path = await call('exportAll'); if (path) toast('Games exported.'); } catch (error) { toast(error.message, 'bad'); } } }, 'Export all games'))),
      h('section', h('h2', 'How moves are rated'),
        h('p', 'Each move is compared with the engine’s best by how much of your chance to win it gives away: up to 2% is excellent, up to 5% good, up to 10% an inaccuracy, up to 20% a mistake, and more is a blunder. These are the limits chess.com publishes.'),
        h('p', 'Brilliant (a sacrifice that works), great (the only strong move) and missed chance (letting the opponent’s error go) are this app’s own rules. So is calling it a mistake when a move allows checkmate in one or two. They will not always agree with chess.com.'),
        h('p', 'Accuracy uses the formula Lichess publishes, so the number differs from chess.com’s. Where chess.com has its own number for a game, you see both.')),
      h('section', h('h2', 'About'),
        h('p.faint', 'Not affiliated with chess.com. Engine: Stockfish 19 (GPL-3.0) by the Stockfish developers, built for JavaScript by Nathan Rugg. Rules of chess: chess.js by Jeff Hlywa. Opening names: lichess-org/chess-openings. Pieces: Colin M.L. Burnett (GPLv2+).'))),
  };
}
