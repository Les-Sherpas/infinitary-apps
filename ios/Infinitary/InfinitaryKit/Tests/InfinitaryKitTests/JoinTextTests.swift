import Foundation
import Testing
@testable import InfinitaryKit

/// #2117: the in-app scanner read the App Store code Get the app shows as a damaged join link. Both kits read the same
/// list (`Fixtures/JoinTexts.json`; the Android kit's `JoinTextTest`), so both phones sort every text alike.
struct JoinTextTests {
    private struct Entry: Decodable { let text: String; let read: String; let `is`: String }
    private struct List: Decodable { let texts: [Entry] }

    private func list() throws -> [Entry] {
        let url = Bundle.module.url(forResource: "JoinTexts", withExtension: "json", subdirectory: "Fixtures")!
        return try JSONDecoder().decode(List.self, from: Data(contentsOf: url)).texts
    }

    private func name(_ read: JoinText) -> String {
        switch read { case .link: "link"; case .download: "download"; case .other: "other" }
    }

    @Test func readsEveryTextAPersonCanMeet() throws {
        for entry in try list() {
            #expect(name(JoinText(entry.text)) == entry.read, "\(entry.is)")
        }
    }

    @Test func theCodeGetTheAppShowsIsTheAppsDownloadNotADamagedLink() {
        #expect(JoinText("https://apps.apple.com/app/infinitary/id6838484382") == .download)
    }

    /// Formal verification, property test: every text JoinLink accepts reaches it, so the scanner and Paste its link
    /// offer every link they offered before. Cases vary the desktop's own link by the ways a scan or a paste changes it.
    @Test func everyLinkJoinLinkAcceptsIsStillOffered() throws {
        let link = try JoinTextCases.homeLink()
        var accepted = 0, refused = 0
        for text in JoinTextCases.texts(from: link, count: 4000, seed: 2117) {
            guard (try? JoinLink(text)) != nil else { refused += 1; continue }
            accepted += 1
            #expect(JoinText(text) == .link, "\(text.debugDescription)")
        }
        #expect(accepted > 100 && refused > 100, "accepted \(accepted), refused \(refused)")
    }
}

/// The property test's cases, made the same way as the Android kit's `JoinTextCases`.
enum JoinTextCases {
    static func homeLink() throws -> String {
        struct Home: Decodable { let link: String }
        let url = Bundle.module.url(forResource: "home", withExtension: "json", subdirectory: "Fixtures")!
        return try JSONDecoder().decode(Home.self, from: Data(contentsOf: url)).link
    }

    /// SplitMix64, so a seed gives the same cases on every run and on both kits.
    struct Seeded {
        var state: UInt64
        mutating func next() -> UInt64 {
            state &+= 0x9E37_79B9_7F4A_7C15
            var z = state
            z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
            z = (z ^ (z >> 27)) &* 0x94D1_33A6_2CE1_14EB
            return z ^ (z >> 31)
        }
        mutating func below(_ bound: Int) -> Int { Int(next() % UInt64(bound)) }
    }

    static let spaces: [Character] = [" ", "\n", "\t"]
    static let marks: [Character] = [":", "/", "?", "=", "&", "%", ".", "I", "j", "0"]

    static func texts(from link: String, count: Int, seed: UInt64) -> [String] {
        var random = Seeded(state: seed)
        return (0..<count).map { _ in
            var text = Array(link)
            for _ in 0..<random.below(3) {
                switch random.below(6) {
                case 0:
                    let at = random.below(11)
                    if at < text.count { text[at] = Character(text[at].isUppercase ? text[at].lowercased() : text[at].uppercased()) }
                case 1: text.insert(spaces[random.below(spaces.count)], at: 0)
                case 2: text.append(spaces[random.below(spaces.count)])
                case 3: text = Array(text.prefix(random.below(text.count + 1)))
                case 4:
                    guard !text.isEmpty else { break }
                    let at = random.below(text.count), mark = marks[random.below(marks.count)]
                    text[at] = mark
                default: text = Array("https" + String(text.drop { $0 != ":" }))
                }
            }
            return String(text)
        }
    }
}
