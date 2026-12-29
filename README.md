# Postmortem

A personal archive and engine review for finished chess.com games. Runs on your own Mac and iPhone, with no account, password or limit.

Not affiliated with, or endorsed by, chess.com. It reads finished games through chess.com's public data API.

This repository holds the source only. Build the apps with the steps under "Work on the code".

## Use

Open **Postmortem**. It looks for new games each time it opens. **Add a game** takes a chess.com link or the PGN text of any finished game (on chess.com: Share, then copy the PGN).

- **Games**: the archive, with search and filters. Click a game for its review. Arrow keys step through it, `N` jumps to your next mistake, `F` turns the board. Move a piece to try your own idea.
- **Statistics**: accuracy, rating, results, openings, time trouble.
- **Practice**: your own mistakes as puzzles.

Your games are plain files in `~/Library/Application Support/Postmortem/archive`. Copy that folder to back everything up.

## iPhone

The same app in one column, with its own archive in the Files app under Postmortem. The two archives are separate; both load your games from chess.com. Reviews run while the app is open.

First run `npm install` and `npm run build`, which make the pages and the engine files that the Xcode project needs.

Try it on the Mac: open `iphone/Postmortem.xcodeproj` in Xcode, pick an iPhone simulator at the top and press Run.

Put it on your own iPhone:

1. In Xcode, Settings, Accounts: sign in with your Apple ID. A free one is enough.
2. Click the blue Postmortem project, then the Postmortem target, Signing & Capabilities, and choose your name as Team. If Xcode says the bundle identifier is taken, change it to anything of your own.
3. Connect the iPhone, turn on Developer Mode when it asks (Settings, Privacy & Security), pick it at the top and press Run.
4. The first time, allow it on the iPhone under Settings, General, VPN & Device Management.

With a free Apple ID the app opens for 7 days. Press Run again to renew it; your games stay. Xcode has to support your iPhone's iOS version: iOS 27.3 needs Xcode 27.3.

## Work on the code

Needs Node 22.12 or newer.

    npm install
    npm start            # run it
    npm test             # tests
    npm run build        # the screens for both apps, iPhone ones into iphone/web
    npm run package:mac  # build Postmortem.app into dist/ (add "-- x64" for an Intel Mac)

    src/core      chess logic: reading games, rating moves, explanations, statistics
    src/app       the library: archive, reviews, loading from chess.com
    src/main      the Mac app around it: files, engine processes, menus
    src/phone     the iPhone page: how it reaches files and the engine, and its layout
    iphone        the Xcode project and its UI tests. `iphone/starter-archive` can hold games to begin with; most UI tests expect some there
    src/renderer  the screens

## How moves are rated

Cut-offs for expected points lost are the ones chess.com publishes. Winning chances and accuracy use Lichess's published formulas. Brilliant, great and missed chance are this app's own rules, so they can differ from chess.com.

## Credits

[Stockfish](https://stockfishchess.org) 19 (GPL-3.0) through [stockfish.js](https://github.com/nmrugg/stockfish.js), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), [chess-openings](https://github.com/lichess-org/chess-openings) (CC0), pieces by Colin M.L. Burnett (GPLv2+).

## Licence

Postmortem is free software under the [GNU General Public License, version 3](LICENSE) or later, because it includes Stockfish. It comes without any warranty.
