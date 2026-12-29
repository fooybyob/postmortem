/** What a window may ask for on every device. The device adds its own: clipboard, links and export. */
export const libraryActions = (library) => ({
  state: () => library.state(),
  setUser: (name) => library.setUser(String(name)),
  sync: () => library.sync(),
  addText: (text) => library.addText(String(text)),
  open: (id) => library.open(id),
  review: (id, again) => library.review(id, { again: Boolean(again) }).then(() => library.open(id)),
  setBackground: (on) => library.setBackground(Boolean(on)),
  setStrength: (strength) => library.archive.saveSettings({ strength }),
  remove: (id) => library.remove(id),
  ask: (fen) => library.ask(fen),
  mistakes: () => library.mistakes(),
  practised: (key, result) => library.archive.savePractice(key, result),
});

export const isChesscomPage = (url) => /^https:\/\/www\.chess\.com\//.test(url);
