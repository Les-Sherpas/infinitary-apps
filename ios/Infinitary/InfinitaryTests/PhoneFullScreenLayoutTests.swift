import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// The captain's full-screen cards (`docs/ios.md`, "Reading a card nearly full screen"): on an upright iPhone the
/// pager's pill stands at the left of the bottom row beside a narrower message box, and once reading steps the row aside
/// the card runs to 8 points above the screen's edge while the row stands past it. The frames come from the shipped
/// layout drawn at an iPhone 16 Pro's 393 by 852 points, its room the screen less the 59-point top and 34-point bottom
/// safe areas, the room the workspace gives the layout.
@MainActor final class PhoneFullScreenLayoutTests: XCTestCase {
    @MainActor @Observable final class Frames {
        var stage = CGRect.zero
        var composer = CGRect.zero
        var pager = CGRect.zero
    }

    private let width: CGFloat = 393, room: CGFloat = 852 - 59 - 34, bottomSafe: CGFloat = 34
    /// A one-line message box with its 8-point gaps above and below, and the pill's chevrons around a count.
    private let boxHeight: CGFloat = 64, standardPill = CGSize(width: 120, height: 48)
    /// What the workspace hands the layout as the row's travel: the row and the bottom safe area, less the card's
    /// 8 points (`PhoneMessageContext.chromeSpan`).
    private var span: CGFloat { boxHeight + bottomSafe - 8 }

    private func drawn(hidden: Bool, ride: CGFloat = 0, slides: Bool = true, size: CGSize? = nil, span: CGFloat? = nil,
                       pill: CGSize? = nil, call: Bool = false) async throws -> Frames {
        let frames = Frames()
        let pill = pill ?? standardPill
        let width = size?.width ?? self.width, room = size?.height ?? self.room
        let view = PhonePagesLayout(pages: .column, besideRow: true, call: call, chromeHidden: hidden, chromeRide: ride,
                                    chromeSpan: span ?? self.span, slides: slides) {
            Color.clear
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { frames.stage = $0 }
                .layoutValue(key: PhonePagesRole.self, value: .stage)
            Color.clear.frame(height: boxHeight)
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { frames.composer = $0 }
                .layoutValue(key: PhonePagesRole.self, value: .composer)
            Color.clear.frame(width: pill.width, height: pill.height)
                .onGeometryChange(for: CGRect.self, of: { $0.frame(in: .global) }) { frames.pager = $0 }
                .layoutValue(key: PhonePagesRole.self, value: .pager)
        }.frame(width: width, height: room).ignoresSafeArea()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: width, height: room)
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        var deadline = PhoneWaitDeadline(10)
        while frames.composer.isEmpty || frames.stage.isEmpty || frames.pager.isEmpty {
            if deadline.expired() { throw PhoneError.refused("The layout never placed the stage, the box and the pill.") }
            try await Task.sleep(for: .seconds(PhoneWaitDeadline.tick))
        }
        return frames
    }

    func testThePillStandsBesideANarrowerBoxAtRest() async throws {
        let rest = try await drawn(hidden: false)
        XCTAssertEqual(rest.pager.minX, 16, accuracy: 0.5, "The pill keeps the 16-point gutter")
        XCTAssertEqual(rest.pager.maxY, room - 8, accuracy: 0.5, "The pill sits 8 points above the room's foot")
        // The box keeps its own 16-point gutters, so its capsule starts 8 points after the pill.
        XCTAssertEqual(rest.composer.minX + 16, rest.pager.maxX + 8, accuracy: 0.5)
        XCTAssertEqual(rest.composer.maxX, width, accuracy: 0.5)
        XCTAssertEqual(rest.composer.maxY, room, accuracy: 0.5)
        XCTAssertEqual(rest.stage.minY, 0, accuracy: 0.5)
        XCTAssertEqual(rest.stage.maxY, room - boxHeight, accuracy: 0.5, "The card ends where the row starts")
    }

    func testReadingRunsTheCardTo8PointsAboveTheScreensEdge() async throws {
        let hidden = try await drawn(hidden: true)
        XCTAssertEqual(hidden.stage.maxY, room + bottomSafe - 8, accuracy: 0.5, "The card reaches 8 points above the edge")
        XCTAssertGreaterThanOrEqual(hidden.composer.minY, room + bottomSafe - 0.5, "The box stands past the screen's edge")
        XCTAssertGreaterThanOrEqual(hidden.pager.minY, room + bottomSafe - 0.5, "The pill stands past the screen's edge")
        XCTAssertEqual(hidden.composer.minX + 16, hidden.pager.maxX + 8, accuracy: 0.5, "The row keeps its shape aside")
    }

    func testTheRowRidesBackInAtTheEndOfTheWords() async throws {
        let rest = try await drawn(hidden: false)
        let halfway = try await drawn(hidden: true, ride: 0.5)
        let back = try await drawn(hidden: true, ride: 1)
        let away = try await drawn(hidden: true)
        XCTAssertEqual(back.composer.minY, rest.composer.minY, accuracy: 0.5, "Ridden all the way in, the box is in place")
        XCTAssertEqual(back.pager.minY, rest.pager.minY, accuracy: 0.5)
        XCTAssertEqual(halfway.composer.minY, (rest.composer.minY + away.composer.minY) / 2, accuracy: 0.5,
                       "The row follows the ride")
        XCTAssertEqual(back.stage.maxY, away.stage.maxY, accuracy: 0.5, "The card's frame stays still as the row rides")
    }

    func testWithReduceMotionTheRowStaysWhereItIs() async throws {
        let rest = try await drawn(hidden: false)
        let still = try await drawn(hidden: true, slides: false)
        XCTAssertEqual(still.composer.minY, rest.composer.minY, accuracy: 0.5, "The row fades in place instead")
        XCTAssertEqual(still.pager.minY, rest.pager.minY, accuracy: 0.5)
        XCTAssertEqual(still.stage.maxY, room + bottomSafe - 8, accuracy: 0.5)
    }

    /// The plan: an iPhone on its side takes the same rule. Drawn at the same phone on its side, 852 by 393 points, its
    /// room less the 21-point bottom safe area, the pill and the box share the row and hiding runs the card past it.
    func testOnItsSideThePhoneKeepsTheRow() async throws {
        let size = CGSize(width: 852 - 2 * 59, height: 393 - 21)
        let sideSpan = boxHeight + 21 - 8
        let rest = try await drawn(hidden: false, size: size, span: sideSpan)
        XCTAssertEqual(rest.pager.minX, 16, accuracy: 0.5, "The pill keeps the 16-point gutter on its side")
        XCTAssertEqual(rest.composer.minX + 16, rest.pager.maxX + 8, accuracy: 0.5, "The box starts 8 points after the pill")
        XCTAssertEqual(rest.composer.maxY, size.height, accuracy: 0.5)
        let hidden = try await drawn(hidden: true, size: size, span: sideSpan)
        XCTAssertEqual(hidden.stage.maxY, rest.stage.maxY + sideSpan, accuracy: 0.5, "Hidden, the card runs the row's room further")
        XCTAssertGreaterThanOrEqual(hidden.composer.minY, size.height, "Hidden, the row stands past the room's foot")
    }

    /// Android's least box widths on the iPhone: 104 points for the box's capsule beside the pill, 200 during a call.
    /// Where the pill leaves less, as a pill grown by a large text size on a 320-point phone, the pager stands above a
    /// whole-width box under the card rather than crushing the box.
    func testAPillTooWideLeavesThePagerAboveAWholeWidthBox() async throws {
        let narrow = CGSize(width: 320, height: 568 - 20)
        // 320 less the 16-point gutters leaves 288: a 200-point pill and 8 points leave the capsule 80, under 104.
        let crowded = try await drawn(hidden: false, size: narrow, pill: CGSize(width: 200, height: 48))
        XCTAssertEqual(crowded.composer.minX, 0, accuracy: 0.5, "The box takes the whole width")
        XCTAssertEqual(crowded.composer.maxX, 320, accuracy: 0.5)
        XCTAssertLessThanOrEqual(crowded.pager.maxY, crowded.composer.minY + 0.5, "The pager stands above the box")
        XCTAssertLessThanOrEqual(crowded.stage.maxY, crowded.pager.minY + 0.5, "The card ends above the pager")
        // A 176-point pill leaves exactly 104: the row holds.
        let fits = try await drawn(hidden: false, size: narrow, pill: CGSize(width: 176, height: 48))
        XCTAssertEqual(fits.composer.minX + 16, fits.pager.maxX + 8, accuracy: 0.5, "At 104 points the box stands beside the pill")
        // During a call the same phone keeps 200 points for the call's row, so the standard pill leaves too little.
        let call = try await drawn(hidden: false, size: narrow, call: true)
        XCTAssertEqual(call.composer.minX, 0, accuracy: 0.5, "During a call the box takes the whole width")
        XCTAssertLessThanOrEqual(call.pager.maxY, call.composer.minY + 0.5)
    }

    /// Panels on an iPhone 16 Pro, 393 by 852 points: a 59-point window top, the 54-point bar that leaves with reading and
    /// a 39-point foot, which leave the column 700 points.
    private func panelsTop(line: CGFloat = 0) -> PhonePanelsTop {
        var top = PhonePanelsTop()
        top.read(CGSize(width: 393, height: 700 - line), top: 113 + line, barAside: false)
        return top
    }

    /// The plan's scope, "Panels too: a panel is one long page": 40 points of reading step the bar aside. A line under
    /// the bar that comes or goes moves the page's top by its own height, which is not the reader scrolling back.
    func testReadingAPanelsPageStepsTheBarAsideAndALineLeavingDoesNotBringItBack() {
        let context = PhoneMessageContext()
        context.panelsReadable = true
        for offset in stride(from: 0.0, through: 30, by: 10) { context.panelsScrolled(offset: offset, travel: 900, inset: 133) }
        XCTAssertFalse(context.panelsBarHidden, "30 points are under the 40 that hide")
        for offset in stride(from: 40.0, through: 200, by: 10) { context.panelsScrolled(offset: offset, travel: 900, inset: 133) }
        XCTAssertTrue(context.panelsBarHidden)
        context.panelsScrolled(offset: 170, travel: 880, inset: 113)
        XCTAssertTrue(context.panelsBarHidden, "The page's top moved, not the reader")
        context.panelsScrolled(offset: 145, travel: 880, inset: 113)
        XCTAssertFalse(context.panelsBarHidden, "25 points up is the reader")
    }

    /// The plan: the words do not move while the edges move, so the page keeps its top margin, and a panel that fills its
    /// rail its room, as the bar leaves and all the way through its return.
    func testThePanelsPageKeepsItsTopAndRoomAsTheBarMoves() {
        var top = panelsTop()
        XCTAssertEqual(top.margin, 113); XCTAssertEqual(top.room, 700)
        top.read(CGSize(width: 393, height: 754), top: 59, barAside: true)
        XCTAssertEqual(top.margin, 113, "The bar's 54 points stay the page's margin"); XCTAssertEqual(top.room, 700)
        top.read(CGSize(width: 393, height: 727), top: 86, barAside: false)
        XCTAssertEqual(top.margin, 113, "Halfway back, the page holds"); XCTAssertEqual(top.room, 700)
        top.read(CGSize(width: 393, height: 700), top: 113, barAside: false)
        XCTAssertEqual(top.margin, 113); XCTAssertEqual(top.room, 700)
    }

    /// The reach line, 20 points under the bar, takes its room from the page while it shows and gives it back once it leaves.
    func testALineUnderThePanelsBarTakesAndGivesBackItsRoom() {
        var top = panelsTop()
        top.read(CGSize(width: 393, height: 680), top: 133, barAside: false)
        XCTAssertEqual(top.margin, 133); XCTAssertEqual(top.room, 680)
        top.read(CGSize(width: 393, height: 700), top: 113, barAside: false)
        XCTAssertEqual(top.margin, 113); XCTAssertEqual(top.room, 700)
    }

    /// The line leaves while the bar is aside: the next drag with the bar back gives its room to the page.
    func testALineThatLeftWhileTheBarWasAsideGivesItsRoomBackAtTheNextDrag() {
        var top = panelsTop(line: 20)
        top.read(CGSize(width: 393, height: 754), top: 59, barAside: true)
        top.read(CGSize(width: 393, height: 700), top: 113, barAside: false)
        top.dragBegan()
        XCTAssertEqual(top.margin, 113); XCTAssertEqual(top.room, 700)
    }

    /// Turning the phone is a new layout, so the page takes the new top even while the bar is aside.
    func testTurningThePhoneTakesTheNewTop() {
        var top = panelsTop()
        top.read(CGSize(width: 734, height: 340), top: 32, barAside: true)
        XCTAssertEqual(top.margin, 32); XCTAssertEqual(top.room, 340)
    }
}
