import XCTest

/// The cards-copy part (scripts/phone-test-plan.ts): its test and the steps only it takes.
extension PhoneJourney {
    /// Outside request #501: a card held a ready-to-send block of text, and its author expected one press to copy that
    /// exact block without selecting it by hand (docs/card-authoring.md, "Text to take out"). Data: the phone home's
    /// `copy-card`, a first mate's card on the test home's real core whose body holds a terminal's commands in one block
    /// marked `data-inf-copy` of several lines, a blank line, an indented line and a tabbed one, beside words outside the
    /// block. The runner reads no pasteboard, since iOS asks before another app reads it, so the copy is proved where a
    /// person would use it: pasted from the card's reply field's own menu. Completion: the block draws Copy, and after one
    /// tap on it the field pasted from the clipboard holds exactly the fixture's block text. It fails when the phone draws
    /// no Copy, its tap puts nothing on the clipboard, or the copy loses a line, a blank line or an indent, takes the
    /// Copy word or the words outside the block with it.
    func testCardBlockCopy() async throws {
        try await launchJoined()
        let fixture = try await home("copy-card")
        let title = try XCTUnwrap(fixture["title"] as? String)
        let text = try XCTUnwrap(fixture["text"] as? String)
        XCTAssertTrue(cardHeading(title).waitForPresence(timeout: 10), app.debugDescription)
        waitForShownBodyRevealed()

        let copy = app.webViews.matching(identifier: "card-body").firstMatch.buttons["Copy"]
        XCTAssertTrue(copy.waitForPresence(timeout: 10), "The block to take out drew no Copy\n\(app.debugDescription)")
        reveal(copy)
        picture("card-block-copy")
        tapOnPhone(copy)

        let reply = keyboardInput("card-reply")
        revealForProbe(reply, in: app.scrollViews["card-scroll"].firstMatch)
        focusForPhoneTyping(reply, in: app)
        // A second tap where the first put the caret opens the field's menu.
        tapOnPhone(reply)
        let paste = app.menuItems["Paste"]
        XCTAssertTrue(paste.waitForPresence(timeout: 10), "Copy left nothing to paste in the card's field\n\(app.debugDescription)")
        tapOnPhone(paste)
        let pasted = NSPredicate { [reply] _, _ in reply.value as? String == text }
        XCTAssertEqual(waitForPhonePredicate(pasted, object: nil, timeout: 10), .completed,
                       "The card's field pasted \(String(reflecting: reply.value as? String ?? "nothing")), not the block's \(String(reflecting: text))")
        picture("card-block-copy-pasted")
        try await dismissKeyboardForProbe()
    }
}
