import AVFAudio
import Foundation
import Testing
@testable import InfinitaryKit

/// The captain's report on iPhone 0.31.0: "first time i called, i spoke and it didn't hear me. second time i called it kept
/// showing "call dropped" after a few seconds, still not able to hear me at all". A call's sound must keep listening
/// through the changes iOS makes to its audio engine.
/// Data: iOS's own order of events. Turning voice processing on is a change iOS posts as
/// `AVAudioEngineConfigurationChange`, and when a route's channels or rate change iOS stops the engine, then posts the same
/// notice ("the engine stops, uninitializes itself, and issues this notification", Apple's documentation of the notice).
@Suite struct PhoneCallSoundKeeperTests {
    /// A call's engine as iOS runs one.
    final class Engine: PhoneCallSoundEngine, @unchecked Sendable {
        let center: NotificationCenter
        /// How many times iOS moves the route right after the engine starts, as it may while the call's sound opens.
        var movesAfterStart: Int
        var running = false
        var listens = 0
        var halts = 0
        init(center: NotificationCenter, movesAfterStart: Int = 0) {
            self.center = center; self.movesAfterStart = movesAfterStart
            // Voice processing goes on as the engine is made, and iOS says so before it runs.
            center.post(name: .AVAudioEngineConfigurationChange, object: self)
        }
        var noticed: AnyObject { self }
        func listen() throws {
            listens += 1
            running = true
            if movesAfterStart > 0 { movesAfterStart -= 1; moveRoute() }
        }
        func halt() { running = false; halts += 1 }
        func play(_ pcm: Data) {}
        func cut() {}
        /// iOS stops the engine for the new route, then posts its notice.
        func moveRoute() {
            running = false
            center.post(name: .AVAudioEngineConfigurationChange, object: self)
        }
    }

    final class Made: @unchecked Sendable {
        private let lock = NSLock()
        private var engines: [Engine] = []
        func add(_ engine: Engine) { lock.withLock { engines.append(engine) } }
        var all: [Engine] { lock.withLock { engines } }
    }

    /// Everything the keeper was asked so far has run.
    static func settle(_ keeper: PhoneCallSoundKeeper) async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in keeper.use { _ in done.resume() } }
    }

    // The first call: the call came on, and the engine iOS stopped while the sound opened never listened again.
    @Test func aRouteMovedWhileTheSoundOpensLeavesItListening() async throws {
        let center = NotificationCenter(), made = Made()
        let keeper = PhoneCallSoundKeeper(label: "test call sound", changes: .AVAudioEngineConfigurationChange, center: center)
        try await keeper.open(make: { let engine = Engine(center: center, movesAfterStart: 1); made.add(engine); return engine }, lost: {})
        await Self.settle(keeper)
        let engine = try #require(made.all.first)
        #expect(engine.running, "The engine iOS stopped is still stopped, so the call hears nothing")
        #expect(engine.listens == 2)
        keeper.close()
        await Self.settle(keeper)
        #expect(!engine.running && engine.halts == 1)
    }

    // The second call: a route moved mid-call, and each new engine's voice processing set off another change, until one
    // failed and the call dropped.
    @Test func listeningAgainTurnsNothingOnSoNoChangeFollowsIt() async throws {
        let center = NotificationCenter(), made = Made()
        let keeper = PhoneCallSoundKeeper(label: "test call sound", changes: .AVAudioEngineConfigurationChange, center: center)
        // The call before's engine, already let go, whose notice comes late.
        let before = Engine(center: center)
        try await keeper.open(make: { let engine = Engine(center: center); made.add(engine); return engine }, lost: {})
        await Self.settle(keeper)
        let engine = try #require(made.all.first)
        #expect(engine.running && engine.listens == 1, "The notice of turning voice processing on came while it ran")

        before.moveRoute()
        await Self.settle(keeper)
        #expect(engine.listens == 1, "Another engine's notice moved this one")

        for moves in 1...3 {
            engine.moveRoute()
            await Self.settle(keeper)
            #expect(engine.running, "Stopped after \(moves) moves")
            #expect(engine.listens == 1 + moves)
        }
        #expect(made.all.count == 1, "Each move made a new engine and turned voice processing on again")
        keeper.close()
    }
}
