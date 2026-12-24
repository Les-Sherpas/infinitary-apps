import SwiftUI
import XCTest
@testable import Infinitary
@testable import InfinitaryKit

/// INF-17253: the crew summary's side column held its labels to 66 points, so a longer one broke inside its word,
/// FORTSCHRI over TT for FORTSCHRITT. Each row's label now stands whole on one line beside its value in every language
/// the catalog has, and one the row has no room for at a large text size keeps to that line, short of its value.
@MainActor final class PhoneFactRowTests: XCTestCase {
    /// The rows of a program's summary, the most a summary shows, by their catalog messages.
    private static let messages = ["crewSummaryParts", "crewSummaryRunning", "uiTaskFactsTask", "uiTaskFactsProject", "uiTaskFactsNow", "uiTaskFactsProgress"]
    /// A row in the long press's preview, the narrowest a summary is drawn: its widest less the summary's side padding.
    private static let row = PhoneCrewSummary.hoverWidth - 40
    private static let gap: CGFloat = 10

    func testEveryLanguagesLabelsStandWholeBesideTheirValues() throws {
        let languages = Bundle.module.localizations.filter { $0 != "Base" }
        XCTAssertGreaterThan(languages.count, 1, "The catalog's languages reach the app")
        for language in languages {
            let labels = try labels(language)
            let drawn = try drawn(labels, at: .large)
            for (label, value) in zip(labels, drawn.values) {
                let words = try XCTUnwrap(drawn.labels[label], "\(language) draws \(label)")
                let whole = size(label, at: .large)
                XCTAssertEqual(words.height, whole.height, accuracy: 1, "\(language): \(label) stands on one line")
                XCTAssertGreaterThanOrEqual(words.width, whole.width - 1, "\(language): \(label) is cut")
                XCTAssertGreaterThanOrEqual(value.minX, words.minX + whole.width + Self.gap - 1, "\(language): \(label) runs into its value")
            }
            XCTAssertEqual(Set(drawn.values.map { $0.minX.rounded() }).count, 1, "\(language): every value starts at one edge")
        }
    }

    func testALabelWithNoRoomKeepsToOneLineShortOfItsValue() throws {
        for language in ["en", "de"] {
            let labels = try labels(language)
            let drawn = try drawn(labels, at: .accessibility3)
            XCTAssertTrue(labels.contains { size($0, at: .accessibility3).width > Self.row / 3 }, "\(language) has a label wider than its room")
            for (label, value) in zip(labels, drawn.values) {
                let words = try XCTUnwrap(drawn.labels[label], "\(language) draws \(label)")
                XCTAssertEqual(words.height, size(label, at: .accessibility3).height, accuracy: 1, "\(language): \(label) stands on one line")
                XCTAssertGreaterThanOrEqual(value.minX, words.maxX + Self.gap - 1, "\(language): \(label) runs into its value")
            }
        }
    }

    /// The shipped summary, for a joined computer that has not answered, so it draws the board row it was given.
    func testTheSummarysOwnRowsKeepTheirLabelsWholeAtTheLargestStandardSize() throws {
        let now = Date().timeIntervalSince1970 * 1000
        let row: [String: Any] = [
            "id": "t-1887", "key": "INF-1887", "projectId": "p-inf", "parentId": NSNull(), "kind": "work",
            "title": "Show the crewmate's checks on the phone", "status": "active", "activity": "running",
            "workPosture": ["state": "active", "reason": "turn"], "createdAt": now - 4 * 3_600_000, "blockedBy": [],
            "plan": ["at": now - 60_000, "items": [["label": "Port the facts", "short": "Port", "state": "done"],
                                                    ["label": "Draw the sheet", "short": "Draw", "state": "current"]]],
        ]
        let task = try JSONDecoder().decode(PhoneTask.self, from: JSONSerialization.data(withJSONObject: row))
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: "labels", deviceID: "labels", name: "Mac"),
                                      phone: try PhoneIdentity.loadOrCreate())
        let elements = try elements(PhoneCrewSummary(session: session, task: task, tasks: [task], preview: true)
            .font(PhoneFont.body).environment(\.dynamicTypeSize, .xxxLarge), width: PhoneCrewSummary.hoverWidth)
        for label in [PhoneMessages.uiTaskFactsTask(), PhoneMessages.uiTaskFactsNow(), PhoneMessages.uiTaskFactsProgress()] {
            let words = try XCTUnwrap(elements.first { Self.reads($0, label) }?.accessibilityFrame, "The summary draws \(label)")
            let whole = size(label, at: .xxxLarge)
            XCTAssertEqual(words.height, whole.height, accuracy: 1, "\(label) stands on one line")
            XCTAssertGreaterThanOrEqual(words.width, whole.width - 1, "\(label) is cut")
        }
    }

    private func labels(_ language: String) throws -> [String] {
        let words = try XCTUnwrap(Bundle.module.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)), "\(language)'s words")
        return Self.messages.map { words.localizedString(forKey: $0, value: nil, table: nil) }
    }

    /// Where a program's rows draw each label and, in their order, each value.
    private func drawn(_ labels: [String], at size: DynamicTypeSize) throws -> (labels: [String: CGRect], values: [CGRect]) {
        let elements = try elements(VStack(alignment: .leading, spacing: 6) {
            ForEach(labels.indices, id: \.self) { index in
                PhoneFactRow(label: labels[index], among: labels) { Text(verbatim: "INF-1887").accessibilityIdentifier("value-\(index)") }
            }
        }.font(PhoneFont.summary).environment(\.dynamicTypeSize, size), width: Self.row)
        let values = try labels.indices.map { index in
            try XCTUnwrap(elements.first { ($0 as? UIAccessibilityIdentification)?.accessibilityIdentifier == "value-\(index)" }?.accessibilityFrame)
        }
        let frames = labels.compactMap { label in elements.first { Self.reads($0, label) }.map { (label, $0.accessibilityFrame) } }
        return (Dictionary(frames) { first, _ in first }, values)
    }

    /// A label's own size on one line with all the room it wants.
    private func size(_ label: String, at size: DynamicTypeSize) -> CGSize {
        UIHostingController(rootView: PhoneFactLabel(text: label).fixedSize().environment(\.dynamicTypeSize, size))
            .sizeThatFits(in: CGSize(width: 2000, height: 200))
    }

    /// A label is drawn in capitals; assistive technology may be given it either way.
    private static func reads(_ element: NSObject, _ label: String) -> Bool {
        element.accessibilityLabel?.caseInsensitiveCompare(label) == .orderedSame
    }

    /// Every element SwiftUI gives assistive technology for `view` in a window this wide, whose frames are the ones drawn.
    private func elements(_ view: some View, width: CGFloat) throws -> [NSObject] {
        let host = UIHostingController(rootView: view.frame(maxHeight: .infinity, alignment: .top).ignoresSafeArea())
        let window = UIWindow(windowScene: try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first))
        window.frame = CGRect(x: 0, y: 0, width: width, height: 900)
        window.rootViewController = host
        window.makeKeyAndVisible()
        addTeardownBlock { @MainActor in window.isHidden = true; window.rootViewController = nil }
        host.view.layoutIfNeeded()
        var waiting: [NSObject] = [host.view], found: [NSObject] = []
        while let next = waiting.popLast() {
            found.append(next)
            waiting += (next.accessibilityElements ?? []).compactMap { $0 as? NSObject }
            waiting += (next as? UIView)?.subviews ?? []
        }
        return found
    }
}
