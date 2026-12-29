import XCTest

/// Uses the app like a person: finds things by what they say and taps them. Every test has its own archive.
@MainActor
final class UITests: XCTestCase {
    private var app: XCUIApplication!
    private var page: XCUIElement { app.webViews.firstMatch }

    override func setUp() async throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchEnvironment["POSTMORTEM_FOLDER"] = UUID().uuidString
        app.launchEnvironment["POSTMORTEM_OFFLINE"] = "1"
    }

    override func tearDown() async throws {
        picture("end")
        app.terminate()
    }

    // MARK: Helpers

    private func start(empty: Bool = false) {
        if empty { app.launchEnvironment["POSTMORTEM_EMPTY"] = "1" }
        app.launch()
        see(empty ? "Load my games" : "Game history", within: 40)
    }

    private func thing(_ words: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    @discardableResult
    private func see(_ words: String, within seconds: TimeInterval = 15, line: UInt = #line) -> XCUIElement {
        let found = thing(words)
        XCTAssertTrue(found.waitForExistence(timeout: seconds), "Did not see “\(words)”", line: line)
        return found
    }

    private func button(_ words: String, line: UInt = #line) -> XCUIElement {
        let found = page.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 15), "There is no button “\(words)”", line: line)
        return found
    }

    private func tap(_ words: String, line: UInt = #line) { button(words, line: line).tap() }

    private func square(_ name: String, line: UInt = #line) -> XCUIElement { button(name, line: line) }

    private func openFirstGame() {
        let row = page.buttons.matching(NSPredicate(format: "label CONTAINS 'fooybyob'")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 15), "The list has no games")
        row.tap()
        see("Accuracy", within: 60)
    }

    /// Adds a game to an empty archive by typing its moves.
    private func paste(_ moves: String) {
        tap("add a single game")
        let field = page.textViews.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText(moves)
        picture("typed")
        page.buttons.matching(NSPredicate(format: "label == 'Add'")).firstMatch.tap()
    }

    private func picture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = "\(self.name.split(separator: " ").last?.dropLast() ?? "test")-\(name)"
        shot.lifetime = .keepAlways
        add(shot)
    }

    // MARK: Tests

    func test01StartsWithTheArchive() {
        start()
        picture("games")
        let rows = page.buttons.matching(NSPredicate(format: "label CONTAINS 'fooybyob'"))
        XCTAssertGreaterThan(rows.count, 20)
        page.swipeUp(velocity: .fast)
        page.swipeUp(velocity: .fast)
        picture("scrolled")
    }

    func test02ReviewsAGameStepByStep() {
        start()
        openFirstGame()
        picture("report")
        tap("Start the review")
        see("e4", within: 10)
        tap("Next move")
        tap("Next move")
        tap("Previous move")
        picture("moves")
        tap("Next mistake")
        picture("mistake")
        tap("Turn the board")
        picture("turned")
        tap("Report")
        see("Accuracy")
        tap("Back to games")
        see("Game history")
    }

    func test03ShowsStatistics() {
        start()
        tap("Statistics")
        see("average accuracy")
        picture("top")
        for n in 1...5 {
            page.swipeUp()
            picture("part\(n)")
        }
        see("Openings")
    }

    func test04PractisesOwnMistakes() {
        start()
        tap("Practice")
        see("to move")
        picture("question")
        tap("Hint")
        tap("Show answer")
        see("The answer")
        picture("answer")
        tap("Next")
        see("to move")
        tap("Skip")
        see("to move")
    }

    /// The engine has to work inside the app: it reviews a new game and answers a move tried on the board.
    func test05AddsAndReviewsAGame() {
        start(empty: true)
        paste("1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0")
        see("Accuracy", within: 90)
        picture("report")
        tap("Start the review")
        tap("Next mistake")
        picture("mistake")

        tap("First move")
        see("Start of the game")
        tap("Next move")
        square("d7").tap()
        square("d5").tap()
        see("Trying your own line")
        see("Best answer", within: 40)
        picture("own-line")
        tap("Back to the game")
    }

    func test06KeepsGamesAfterClosing() {
        start(empty: true)
        paste("1. d4 d5 2. c4 dxc4 3. e3 b5 4. a4 c6 5. axb5 cxb5 6. Qf3 1-0")
        see("Accuracy", within: 90)
        app.terminate()
        app.launch()
        see("Game history", within: 30)
        see("1 game")
        picture("still-there")
    }

    func test07DragsAPiece() {
        start(empty: true)
        paste("1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0")
        see("Accuracy", within: 90)
        tap("Moves")
        let knight = square("g8").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let target = square("f6").coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        knight.press(forDuration: 0.1, thenDragTo: target)
        see("Trying your own line")
        see("Best answer", within: 40)
        picture("dragged")
    }

    func test13RefusesAnUnfinishedGame() {
        start(empty: true)
        paste("1. e4 e5 2. Nf3")
        see("Only finished games can be added")
        tap("Cancel")
        see("Load my games")
    }

    /// Drags from a point on the screen, without a fling at the end.
    private func drag(_ x: CGFloat, _ y: CGFloat, by dx: CGFloat, _ dy: CGFloat, speed: XCUIGestureVelocity = 400) {
        let from = page.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
        from.press(forDuration: 0.02, thenDragTo: from.withOffset(CGVector(dx: dx, dy: dy)), withVelocity: speed, thenHoldForDuration: 0.2)
        usleep(500_000)
    }

    /// Drags up from the middle of something and checks that it went along.
    private func scrolls(from thing: XCUIElement, _ what: String, line: UInt = #line) {
        let before = thing.frame
        drag(before.midX, before.midY, by: 0, -120)
        XCTAssertLessThan(thing.frame.midY, before.midY - 60, "Does not scroll from \(what)", line: line)
    }

    private func labelled(_ start: String) -> XCUIElement {
        page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH %@", start)).firstMatch
    }

    private func toTop(_ title: XCUIElement, line: UInt = #line) {
        for _ in 0..<25 where !(title.isHittable && title.frame.minY > 40) { page.swipeDown(velocity: .fast) }
        XCTAssertTrue(title.isHittable, "Does not scroll back to the top", line: line)
    }

    func test14Scrolls() {
        continueAfterFailure = true
        start()
        let height = page.frame.height
        let rows = page.buttons.matching(NSPredicate(format: "label CONTAINS 'fooybyob'"))
        let title = see("Game history")

        // Games: slowly from a row, which must not open it, then with a fling, and on to more games.
        scrolls(from: rows.element(boundBy: 3), "a game")
        XCTAssertTrue(page.buttons["Statistics"].exists, "The drag opened a game")
        toTop(title)
        page.swipeUp(velocity: .fast)
        XCTAssertFalse(title.isHittable, "A fling does not scroll")
        let more = button("Show more")
        for _ in 0..<40 where !more.isHittable { page.swipeUp(velocity: 5000) }
        XCTAssertTrue(more.isHittable, "Cannot reach the end of the list")
        let count = rows.count
        more.tap()
        sleep(1)
        XCTAssertGreaterThan(rows.count, count)
        scrolls(from: rows.element(boundBy: count), "a game that was added")
        picture("more-games")
        toTop(title)

        // The filters, sideways.
        let filter = labelled("Speed")
        let y = page.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Search'")).firstMatch.frame.midY
        drag(page.frame.width - 40, y, by: -250, 0)
        XCTAssertTrue(filter.isHittable, "The filters do not scroll sideways")
        picture("filters")
        drag(60, y, by: 280, 0)

        // Statistics, from every kind of thing.
        tap("Statistics")
        let top = see("average accuracy")
        scrolls(from: labelled("The line is the average"), "text")
        drag(200, height * 0.5, by: 0, -150)
        let results = labelled("As white:")
        let before = results.frame.minY
        drag(200, height * 0.45, by: 0, -100)
        XCTAssertLessThan(results.frame.minY, before - 50, "Does not scroll from a chart")
        for _ in 0..<5 where !results.isHittable || results.frame.midY > height * 0.7 { drag(20, height * 0.6, by: 0, -200) }
        scrolls(from: results, "a result bar")
        let opening = labelled("Queen's Pawn Game")
        for _ in 0..<8 where !opening.isHittable || opening.frame.midY > height * 0.8 { drag(20, height * 0.7, by: 0, -250) }
        let place = opening.frame.midY
        drag(opening.frame.midX, place, by: 0, 120)
        XCTAssertGreaterThan(opening.frame.midY, place + 60, "Does not scroll from the openings")
        picture("statistics")
        toTop(top)

        // Settings, to the end and back.
        tap("Settings")
        let account = see("chess.com account")
        let end = labelled("Not affiliated")
        for _ in 0..<8 where !end.isHittable { page.swipeUp() }
        XCTAssertTrue(end.isHittable, "Cannot reach the end of the settings")
        toTop(account)

        // The list keeps its place while a game is open.
        tap("Games")
        page.swipeUp()
        sleep(2)
        let row = (0..<30).map { rows.element(boundBy: $0) }.first { $0.frame.minY > height * 0.35 }!
        let (name, at) = (row.label, row.frame.minY)
        row.tap()
        see("Accuracy", within: 60)
        let last = button("Remove from archive")
        for _ in 0..<3 where !last.isHittable { page.swipeUp() }
        XCTAssertTrue(last.isHittable, "Cannot reach the end of the report")
        tap("Back to games")
        see("Load new games")
        sleep(1)
        XCTAssertEqual(page.buttons[name].firstMatch.frame.minY, at, accuracy: 3, "The list lost its place")
        toTop(title)

        // Moves: the line of moves to its end and back, long explanations, and a board that stays put.
        openFirstGame()
        tap("Start the review")
        let next = button("Next mistake")
        for n in 1...5 {
            next.tap()
            sleep(1)
            let follow = labelled("What can follow")
            guard follow.exists else { continue }
            drag(200, next.frame.minY - 50, by: 0, -120)
            XCTAssertTrue(follow.isHittable && follow.frame.maxY < next.frame.minY, "The end of explanation \(n) is out of reach")
            if n == 1 { picture("explanation") }
        }
        tap("First move")
        see("Start of the game")
        tap("Next move")
        sleep(1)
        let corner = square("a8")
        let line = corner.frame.minY + page.frame.width + 50
        let moves = page.buttons.matching(NSPredicate(format: "label CONTAINS 'Bf4'")).firstMatch
        XCTAssertTrue(moves.isHittable)
        for _ in 0..<15 { drag(330, line, by: -300, 0, speed: 2000) }
        XCTAssertFalse(moves.isHittable, "The moves do not scroll sideways")
        picture("last-moves")
        for _ in 0..<15 { drag(40, line, by: 300, 0, speed: 2000) }
        XCTAssertTrue(moves.isHittable, "The moves do not scroll back")
        let board = corner.frame
        drag(board.midX, board.midY + 150, by: 0, -200)
        XCTAssertEqual(corner.frame.minY, board.minY, accuracy: 1, "The board moved")

        // An own move: its last button can lie below the edge.
        tap("First move")
        see("Start of the game")
        tap("Next move")
        sleep(1)
        square("g8").tap()
        square("f6").tap()
        see("Best answer", within: 40)
        sleep(1)
        picture("own-move")
        drag(200, next.frame.minY - 40, by: 0, -120)
        let play = button("Play ")
        XCTAssertTrue(play.isHittable && play.frame.maxY <= next.frame.minY, "The last button of an own move is out of reach")
        picture("own-move-end")
        play.tap()
        tap("Back to games")

        // Practice: the answer has the longest text.
        tap("Practice")
        for _ in 0..<4 {
            tap("Show answer")
            let answer = labelled("In the game")
            _ = answer.waitForExistence(timeout: 10)
            let bottom = button("Next position").frame.minY
            drag(200, bottom - 40, by: 0, -120)
            XCTAssertLessThanOrEqual(answer.frame.maxY, bottom, "The end of the answer is out of reach")
            tap("Next position")
        }

        // Nothing stays shifted after the keyboard, or after the app was in the background.
        tap("Games")
        toTop(title)
        let home = title.frame.minY
        let search = labelled("Search")
        search.tap()
        search.typeText("a")
        let done = app.buttons["Done"].firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        done.tap()
        sleep(1)
        XCTAssertEqual(title.frame.minY, home, accuracy: 1, "The page stays shifted after the keyboard")
        XCTAssertEqual(page.buttons["Games"].frame.maxY, page.buttons["Settings"].frame.maxY)
        picture("after-keyboard")
        scrolls(from: rows.element(boundBy: 2), "the list after the keyboard")
        let kept = title.exists ? title.frame.minY : 0
        XCUIDevice.shared.press(.home)
        sleep(3)
        app.activate()
        sleep(1)
        if title.exists { XCTAssertEqual(title.frame.minY, kept, accuracy: 1, "The list moved in the background") }
        scrolls(from: rows.element(boundBy: 4), "the list after the background")
        toTop(title)
    }

    func test08SearchesAndFilters() {
        start()
        let search = page.descendants(matching: .any).matching(NSPredicate(format: "elementType == %d OR elementType == %d", XCUIElement.ElementType.searchField.rawValue, XCUIElement.ElementType.textField.rawValue)).firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        search.typeText("caro")
        see(" of ")
        picture("found")
        search.typeText("zzzz")
        see("No games match")
        tap("Clear the filters")
        see("Game history")
    }

    func test09SaysWhenThereIsNoConnection() {
        start()
        tap("Load new games")
        see("reach chess.com")
        picture("offline")
    }

    func test10ComesBackFromTheBackground() {
        start()
        openFirstGame()
        tap("Start the review")
        XCUIDevice.shared.press(.home)
        sleep(5)
        app.activate()
        tap("Next move")
        see("Next mistake")
        tap("Back to games")
        see("Game history")
    }

    func test11SettingsAndExport() {
        start()
        tap("Settings")
        see("chess.com account")
        picture("top")
        let export = button("Export all games")
        for _ in 0..<4 where !export.isHittable { page.swipeUp() }
        export.tap()
        // The first share sheet after a start can take several seconds in the simulator.
        let opened = app.otherElements["ActivityListView"].waitForExistence(timeout: 20) || app.navigationBars["UIActivityContentView"].exists
        picture("share-sheet")
        XCTAssertTrue(opened, "The share sheet did not open")
    }

    func test12OpensEveryScreenQuickly() {
        start()
        for _ in 0..<5 {
            for screen in ["Statistics", "Practice", "Settings", "Games"] { tap(screen) }
        }
        see("Game history")
    }

    /// The only test that uses the internet: loads the newest games from chess.com.
    func test20LoadsNewGames() {
        app.launchEnvironment["POSTMORTEM_OFFLINE"] = nil
        app.launch()
        see("Game history", within: 40)
        let done = page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'new game' OR label CONTAINS 'No new games'")).firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 90))
        picture("loaded")
        sleep(20)
        picture("reviewing")
    }
}
