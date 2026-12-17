import XCTest

/// The talk-drafts part's steps on the first mate's computer's update (scripts/phone-test-plan.ts).
extension PhoneJourney {
    /// INF-14651's plan, part 2 (docs/ios.md, "Updating the computer"): the line under the message box and the
    /// computer's row say "Version … is available. Checked 3h ago.", Check for updates sits beside Update and asks the
    /// computer, a failed check keeps the known update, and Update confirms with counts in the open and the names in a
    /// closed list (the captain: "this gigantic text blob is bad UX that needs improvement"), with 0, 1, 3 and 25 running tasks.
    func homeUpdateChecks() async throws {
        let available = "Version 0.7.2-alpha.590 is available. Checked 3h ago."
        _ = try await home("home-update", body: homeUpdateFixture(tasks: 1, checkedAgo: 3 * 3600))
        let line = app.staticTexts["home-update-line"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", available), object: line, timeout: 20),
                       .completed, app.debugDescription)
        XCTAssertFalse(app.buttons["home-update-check"].exists, "Check for updates stays on the computer's row")
        picture("home-update-line")
        for count in [0, 1, 3, 25] {
            _ = try await home("home-update", body: homeUpdateFixture(tasks: count, checkedAgo: 3 * 3600))
            let update = app.buttons["home-update"]
            XCTAssertTrue(update.waitForPresence(timeout: 20), app.debugDescription)
            waitForSteadyTarget(update)
            tapOnPhone(update, repeatDiscarded: false)
            let confirm = app.buttons["home-update-confirm"].firstMatch
            XCTAssertTrue(confirm.waitForPresence(timeout: 10), app.debugDescription)
            XCTAssertEqual(app.staticTexts["home-update-confirm-title"].label, "Update Test Mac mini to 0.7.2-alpha.590?")
            let lines = app.descendants(matching: .any).matching(identifier: "home-update-stops-line").allElementsBoundByIndex.map(\.label)
            XCTAssertEqual(lines.first.map { $0.replacingOccurrences(of: "•, ", with: "").replacingOccurrences(of: "• ", with: "") },
                           count == 0 ? "No crewmate is running work there now."
                               : count == 1 ? "1 running task finishes what it is running, for up to 2 minutes, then carries on after the restart."
                               : "\(count) running tasks finish what they are running, for up to 2 minutes, then carry on after the restart.",
                           lines.joined(separator: " | "))
            XCTAssertTrue(lines.contains { $0.hasSuffix("MacBook Pro and Studio PC follow by themselves after.") }, lines.joined(separator: " | "))
            XCTAssertEqual(lines.count, count == 0 ? 3 : 4, lines.joined(separator: " | "))
            XCTAssertEqual(app.buttons["home-update-stops-toggle"].exists, count > 0, app.debugDescription)
            picture("home-update-confirm-\(count)")
            if count == 25 {
                tapOnPhone(app.buttons["home-update-stops-toggle"], repeatDiscarded: false)
                let list = app.descendants(matching: .any)["home-update-stops-list"]
                XCTAssertTrue(list.waitForPresence(timeout: 10), app.debugDescription)
                XCTAssertLessThanOrEqual(list.frame.height, 201, "The names scroll inside a box of capped height")
                XCTAssertTrue(confirm.isHittable, "The buttons stay right under the list")
                picture("home-update-confirm-25-open")
            }
            let notNow = app.buttons["home-update-not-now"]
            tapOnPhone(notNow, repeatDiscarded: false)
            XCTAssertTrue(confirm.waitForAbsence(timeout: 10), app.debugDescription)
        }
        // Each round's Update checked first and the test home answered with a newer checkedAt, so the row starts from a
        // fresh fixture checked 3h ago, which the phone's reads reach before Check is pressed.
        _ = try await home("home-update", body: homeUpdateFixture(tasks: 1, checkedAgo: 3 * 3600))
        computerDetails(repeatDiscarded: false)
        let status = app.staticTexts["home-update-status"]
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", available), object: status, timeout: 20),
                       .completed, app.debugDescription)
        for _ in 0..<6 where !status.isHittable { app.swipeUp() }
        let check = app.buttons["home-update-check"]
        XCTAssertTrue(check.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(check.label, "Check for updates")
        picture("home-update-row")
        tapOnPhone(check, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", "Version 0.7.2-alpha.590 is available. Checked just now."),
                                             object: status, timeout: 20), .completed, app.debugDescription)
        let checked = try await home("home-update-state", method: "GET")
        XCTAssertEqual((checked["asks"] as? [String] ?? []).filter { $0 != "inf:home-update:status" }, ["inf:home-update:check"], "\(checked)")
        picture("home-update-checked")
        // The release source cannot be reached: the check's answer keeps the checkedAt the phone read, so it failed.
        _ = try await home("home-update", body: homeUpdateFixture(tasks: 1, checkedAgo: 3 * 3600, checkFails: true))
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@", available), object: status, timeout: 20),
                       .completed, app.debugDescription)
        tapOnPhone(check, repeatDiscarded: false)
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@",
                                                         "Updates could not be checked on Test Mac mini. Version 0.7.2-alpha.590 is still available."),
                                             object: status, timeout: 20), .completed, app.debugDescription)
        let asked = try await home("home-update-state", method: "GET")
        XCTAssertTrue((asked["asks"] as? [String] ?? []).contains("inf:home-update:check"), "\(asked)")
        XCTAssertTrue(app.buttons["home-update"].exists, "A failed check keeps Update")
        picture("home-update-check-failed")
        // The captain's choice on the saving line: while the computer saves work, the row counts the tasks it waits on
        // and keeps their names closed under Running tasks.
        _ = try await home("home-update", body: homeUpdateFixture(tasks: 3, checkedAgo: 3 * 3600, saving: true))
        XCTAssertEqual(waitForPhonePredicate(NSPredicate(format: "label == %@",
                                                         "Saving work on Test Mac mini. Waiting for 3 running tasks to finish what they are running."),
                                             object: status, timeout: 20), .completed, app.debugDescription)
        let waiting = app.buttons["home-update-stops-toggle"]
        XCTAssertTrue(waiting.waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertEqual(waiting.label, "Running tasks (3)")
        XCTAssertFalse(app.staticTexts[Self.runningTasks()[0]].exists, "The names wait closed")
        picture("home-update-saving-row")
        tapOnPhone(waiting, repeatDiscarded: false)
        XCTAssertTrue(app.descendants(matching: .any)["home-update-stops-list"].waitForPresence(timeout: 10), app.debugDescription)
        XCTAssertTrue(app.staticTexts[Self.runningTasks()[0]].exists, app.debugDescription)
        picture("home-update-saving-row-open")
        closeComputerDetails(repeatDiscarded: false)
    }

    /// The computer's answer as src/shared/homeUpdate.ts shapes it: a newer version offered, `tasks` running tasks whose
    /// work finishes first, seven background jobs of two of them, and two computers that follow by themselves.
    /// `checkFails` marks the release source unreachable (tests/helpers/phoneHome.ts).
    /// `saving` puts the computer at saving its crew's work, waiting on those tasks.
    func homeUpdateFixture(tasks count: Int, checkedAgo seconds: Double, checkFails: Bool = false, saving: Bool = false) -> String {
        let tasks = Array(Self.runningTasks().prefix(count))
        let jobsBy: [[String: Any]] = count == 0 ? [] : [["task": tasks[0], "jobs": 4]] + (count > 1 ? [["task": tasks[1], "jobs": 3]] : [])
        var update: [String: Any] = [
            "version": "0.7.2-alpha.585", "channel": "alpha", "offered": "0.7.2-alpha.590", "step": saving ? "saving" : "offered",
            "waitingFor": saving ? tasks : [], "problem": NSNull(),
            "stops": ["tasks": tasks, "jobs": jobsBy.reduce(0) { $0 + ($1["jobs"] as? Int ?? 0) }, "jobsBy": jobsBy],
            "checkedAt": ((Date().timeIntervalSince1970 - seconds) * 1000).rounded(),
            "followers": [
                ["id": "device-macbook", "name": "MacBook Pro", "step": "same"],
                ["id": "device-studio", "name": "Studio PC", "step": "away"],
            ],
        ]
        if checkFails { update["checkFails"] = true }
        let data = try! JSONSerialization.data(withJSONObject: update)
        return String(decoding: data, as: UTF8.self)
    }

    /// Running tasks' titles as a busy first mate's computer lists them: two long ones, then short ones, since the test
    /// home takes a control request of at most 1024 bytes (tests/helpers/phoneControlBody.ts) and 25 titles must fit.
    /// A function, not a stored property: scripts/affected-phone.ts reads a stored property as global setup and then
    /// selects every phone part for any wait helper edit.
    static func runningTasks() -> [String] {
        [
            "Add in-app reporting for generated content on phones",
            "Repo rule: a private benchmark sitting on the builds, all tests",
            "Fix the footer", "Plan the release", "Tidy the docs", "Sort the inbox", "Fix sign-in", "Trim the logs",
            "Name the batch", "Read the board", "Check the PC", "Move the card", "Test the phone", "Draw the chart",
            "Fix the menu", "Keep the draft", "Pick a theme", "Fix the badge", "Load the feed", "Wire the alert",
            "Bump the deps", "Fix the caret", "Seal the push", "Ship alpha 590", "Add a tab",
        ]
    }
}
