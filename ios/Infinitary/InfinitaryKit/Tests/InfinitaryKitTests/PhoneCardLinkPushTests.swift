import Foundation
import Testing
@testable import InfinitaryKit

/// INF-14427, the captain's ask that the author sees other people's votes and notes in the app: a shared card's count
/// follows each vote or note the computer pushes, numbered like any other change, as Android's PhoneCardLinksTest reads it.
@MainActor @Suite struct PhoneCardLinkPushTests {
    /// A first mate's computer that counts what came in from links; the sample home answers every other read.
    final class Computer: PhoneSocket, @unchecked Sendable {
        private let home = PhoneSampleHome(), socket: PhoneSampleSocket
        init() { socket = home.connect() }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
            if frame["t"] as? String == "hello" {
                say(["t": "welcome", "epoch": "links", "seq": 0, "catchUp": "reload", "access": "full",
                     "protocolVersion": PhoneContract.version, "changes": [PhoneContract.cardLinkInput]])
            } else if frame["channel"] as? String == PhoneRequest.cardLinkCounts.rawValue {
                say(["t": "result", "id": frame["id"] ?? 0, "ok": true,
                     "value": ["cards": [["cardId": "c-1", "votes": 1, "notes": 0, "revision": 1797616361012]]]])
            } else { try await socket.send(message) }
        }
        func say(_ frame: [String: Any]) {
            socket.deliver(String(decoding: (try? JSONSerialization.data(withJSONObject: frame)) ?? Data(), as: UTF8.self))
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { socket.sendPing(pongReceiveHandler: pongReceiveHandler) }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    @Test func aSharedCardsCountFollowsTheComputersNumberedPush() async throws {
        let computer = Computer()
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        session.start()
        defer { session.stop() }
        let first = PhoneCardLinkCount(cardId: "c-1", votes: 1, notes: 0, revision: 1797616361012)
        var deadline = ContinuousClock.now + .seconds(20)
        while session.cardLinkCounts["c-1"] != first {
            try #require(ContinuousClock.now < deadline, "The phone never read the counts")
            try await Task.sleep(for: .milliseconds(1))
        }

        // A viewer leaves a note: the computer pushes every shared card's counts whole, numbered after the welcome.
        computer.say(["t": "push", "seq": 1, "channel": "inf:card-link-input",
                      "payload": ["cards": [["cardId": "c-1", "votes": 1, "notes": 1, "revision": 1797616361013]]]])
        let pushed = PhoneCardLinkCount(cardId: "c-1", votes: 1, notes: 1, revision: 1797616361013)
        deadline = ContinuousClock.now + .seconds(20)
        while session.cardLinkCounts["c-1"] != pushed {
            try #require(ContinuousClock.now < deadline, "The count stayed at \(String(describing: session.cardLinkCounts["c-1"]))")
            try await Task.sleep(for: .milliseconds(1))
        }
    }
}
