import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// The crew summary's footer is one row that never wraps (INF-2528). A branch name longer than the row made the whole
/// summary wider than its sheet or its long press's preview, which then cut off both of its sides. The model's name now
/// gives way first, no narrower than its label, then the branch ends in an ellipsis, as the Mac's preview does. A pull
/// request's number is never what gives way (INF-17238).
/// Hosts the shipped summary for a joined computer that has not answered, so it draws the board row it was given.
@MainActor final class PhoneSummaryFooterTests: XCTestCase {
    /// A branch name of the crew's own shape, longer than the row.
    static let branch = "inf/continue-key-reminder-for-controls-inside-a-030e"

    /// The task as the board row carries it: its branch, its model and its checks running for 3h 02m, or what the test
    /// puts in their place.
    private func task(tier: String = "high", delivery: [String: Any] = [:]) throws -> PhoneTask {
        let now = Date().timeIntervalSince1970 * 1000
        let row: [String: Any] = [
            "id": "t-4608", "key": "INF-4608", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Continue: Key reminder for controls inside a panel's page", "status": "active", "activity": "running",
            "workPosture": ["state": "active", "reason": "turn"], "createdAt": now - 4 * 3_600_000, "blockedBy": [],
            "model": "anthropic/claude-opus-5-5", "modelLabel": "Claude Opus 5.5", "tier": tier,
            "delivery": ["mode": "queue-pr", "changeLabel": Self.branch, "headSha": "c0ffee1", "ci": "pending",
                         "ciAt": now - 60_000, "ciStartedAt": now - (3 * 60 + 2) * 60_000].merging(delivery) { $1 },
        ]
        return try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row))
    }

    /// The summary as a long press's preview at its widest hosts it, the narrowest it is drawn on an iPhone or an iPad.
    private func preview(_ task: PhoneTask) throws -> UIHostingController<some View> {
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: "footer", deviceID: "footer", name: "Mac"),
                                      phone: try PhoneIdentity.loadOrCreate())
        return UIHostingController(rootView: PhoneCrewSummary(session: session, task: task, tasks: [task], preview: true)
            .font(PhoneFont.body))
    }

    func testALongBranchKeepsTheSummaryInsideItsWidth() throws {
        let shown = try task()
        let footer = try XCTUnwrap(PhoneTaskFacts(shown, modelName: { _ in shown.modelLabel ?? "" }).delivery?.change)
        XCTAssertEqual(footer.label, Self.branch, "The task reaches the footer with its branch")
        let width = PhoneCrewSummary.hoverWidth
        let host = try preview(shown)
        let drawn = host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
        let pixel = 1 / max(1, host.traitCollection.displayScale)
        XCTAssertLessThanOrEqual(drawn.width, width + pixel, "The summary is drawn \(drawn.width) points wide in a \(width)-point preview")
    }

    /// Checks that failed after 3h 02m, beside the level with the longest name in English.
    func testAPullRequestsNumberStaysWholeBesideFailedChecks() throws {
        let finished = Date().timeIntervalSince1970 * 1000 - 60_000
        let shown = try task(tier: "premium", delivery: ["changeLabel": "#612", "prNumber": 612, "ci": "red",
                                                         "ciStartedAt": finished - (3 * 60 + 2) * 60_000, "ciFinishedAt": finished])
        let host = try preview(shown)
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.frame = CGRect(x: 0, y: 0, width: PhoneCrewSummary.hoverWidth, height: 600)
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        host.view.layoutIfNeeded()
        let pixel = 1 / max(1, host.traitCollection.displayScale)
        for (id, words) in [("crew-summary-change", "#612"), ("crew-summary-checks", "failed after 3h 02m")] {
            let element = try XCTUnwrap(element(id, in: host.view), "The footer draws \(id)")
            XCTAssertEqual(element.accessibilityLabel, words)
            let whole = UIHostingController(rootView: Text(words).font(PhoneFont.summary)).sizeThatFits(in: CGSize(width: 1000, height: 100)).width
            XCTAssertGreaterThanOrEqual(element.accessibilityFrame.width, whole - pixel, "\(words) is cut to \(element.accessibilityFrame.width) of its \(whole) points")
        }
    }

    /// The element SwiftUI gives assistive technology for the view with this identifier, whose frame is the one drawn.
    private func element(_ identifier: String, in view: UIView) -> NSObject? {
        var waiting: [NSObject] = [view]
        while let next = waiting.popLast() {
            if (next as? UIAccessibilityIdentification)?.accessibilityIdentifier == identifier { return next }
            waiting += (next.accessibilityElements ?? []).compactMap { $0 as? NSObject }
            waiting += (next as? UIView)?.subviews ?? []
        }
        return nil
    }
}
