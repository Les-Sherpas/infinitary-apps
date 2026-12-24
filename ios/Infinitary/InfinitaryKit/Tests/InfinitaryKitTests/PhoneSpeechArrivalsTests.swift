import Foundation
import Testing
@testable import InfinitaryKit

/// Speech on a call whose answers are late (docs/live-voice.md, "From a phone"). INF-17322: "words said while iOS stops
/// and the app restarts the call's sound are not lost for a second or more"; the traced words were lost to late answers.
@MainActor @Suite struct PhoneSpeechArrivalsTests {
    enum Event: CaseIterable { case speak, answerOldest, answerNewest, pong, pingFails }

    // Formal verification, bounded: speech counts as arrived only once it is answered or a pong came to a ping sent after
    // it, and while two or more pieces wait a ping is out, unless the last one failed. Every order of up to seven events.
    @Test func speechCountsAsArrivedOnlyByItsAnswerOrALaterPingsPong() {
        var orders: [[Event]] = [[]], checked = 0
        for _ in 0..<7 {
            orders = orders.flatMap { order in Event.allCases.map { order + [$0] } }
            for order in orders { check(order); checked += 1 }
        }
        #expect(checked == 5 + 25 + 125 + 625 + 3_125 + 15_625 + 78_125)
    }

    private func check(_ order: [Event]) {
        var arrivals = PhoneSpeechArrivals()
        var said = 0, waiting: [Int] = [], beforePing: Set<Int>?, failed = false
        for event in order {
            switch event {
            case .speak:
                said += 1; waiting.append(said)
                if arrivals.left(said) {
                    if beforePing != nil { Issue.record("Two pings out: \(order)") }
                    beforePing = Set(1...said); failed = false
                }
            case .answerOldest, .answerNewest:
                guard let id = event == .answerOldest ? waiting.first : waiting.last else { return }
                waiting.removeAll { $0 == id }; arrivals.answered(id)
            case .pong, .pingFails:
                guard let sent = beforePing else { return }
                let pong = arrivals.ponged(arrived: event == .pong)
                let shown = event == .pong ? waiting.filter(sent.contains) : []
                if pong.arrived != shown { Issue.record("Arrived \(pong.arrived), not \(shown): \(order)") }
                waiting.removeAll(where: shown.contains)
                beforePing = pong.asksAgain ? Set(1...said) : nil; failed = event == .pingFails
            }
            if waiting.count > 1, beforePing == nil, !failed { Issue.record("Speech waits with no ping out: \(order)") }
        }
    }

    /// A computer in reach that answers no speech, as one whose answers wait behind a longer one, and answers pings or not.
    private final class Computer: PhoneSocket, @unchecked Sendable {
        private let socket = PhoneSampleHome().connect(), pongs: Bool
        private let lock = NSLock()
        private var pieces = 0
        var heard: Int { lock.withLock { pieces } }
        init(pongs: Bool) { self.pongs = pongs }
        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            if case .string(let text) = message, text.contains(PhoneRequest.callAudio.rawValue) {
                lock.withLock { pieces += 1 }
            } else { try await socket.send(message) }
        }
        func receive() async throws -> URLSessionWebSocketTask.Message { try await socket.receive() }
        func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) { if pongs { socket.sendPing(pongReceiveHandler: pongReceiveHandler) } }
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) { socket.cancel(with: closeCode, reason: reason) }
        var closeCode: URLSessionWebSocketTask.CloseCode { .invalid }
    }

    // The two gaps traced on an iPhone each began after the 20 pieces a phone sends unanswered. docs/live-voice.md: past
    // two seconds of speech the home neither answered nor is known to have, new speech is dropped rather than heard late.
    @Test(arguments: [(pongs: true, heard: 60), (pongs: false, heard: 20)])
    func speechKeepsLeavingWhileTheComputerHearsItAndStopsWhenItDoesNot(_ row: (pongs: Bool, heard: Int)) async throws {
        let computer = Computer(pongs: row.pongs)
        let session = ReadOnlySession(mac: JoinedMac(addresses: [], pin: String(repeating: "a", count: 43), deviceID: "phone-1", name: "Studio"),
                                      phone: nil, sampleHome: nil, dialer: { computer })
        session.start()
        defer { session.stop() }
        let deadline = ContinuousClock.now + .seconds(20)
        while session.contact != "in-reach" {
            try #require(ContinuousClock.now < deadline, "Not reached")
            try await Task.sleep(for: .milliseconds(1))
        }
        let bench = PhoneCallTests.Bench(), line = Line(session)
        await bench.connect()
        bench.call.link = line
        for piece in 1...60 {
            await bench.speak()
            // Each piece leaves, and with pongs is shown to have arrived, before the next is said.
            while computer.heard < min(piece, row.heard) || row.pongs && line.waiting > 1 {
                try #require(ContinuousClock.now < deadline, "Piece \(piece) never left, or never counted as arrived")
                try await Task.sleep(for: .milliseconds(1))
            }
        }
        #expect(computer.heard == row.heard)
        bench.call.hangUp()
    }

    /// The session's own way to send speech, and how much of it still counts as unanswered.
    private final class Line: PhoneCallLink {
        let session: ReadOnlySession
        private(set) var waiting = 0
        init(_ session: ReadOnlySession) { self.session = session }
        func liveVoiceState() async throws -> String { "ready" }
        func startCall(card: String?) async throws -> PhoneCallStarted { throw PhoneError.unavailable }
        func sendSpeech(_ callID: String, _ pcm: Data) async throws {
            waiting += 1; defer { waiting -= 1 }
            try await session.sendSpeech(callID, pcm)
        }
        func showOnCall(_ callID: String, card: String?) async throws {}
        func tellOutput(_ callID: String, _ output: PhoneCallOutput) async throws {}
        func answerMove(_ callID: String, _ moveID: String, _ moved: PhoneVoiceMoved) async throws {}
        func endCall(_ callID: String) async throws {}
    }
}
