import Foundation

/// The audio engine under a call's sound, as `PhoneCallSoundKeeper` drives it: the iPhone's is `AVAudioEngine` with the
/// phone's voice processing on (PhoneCallSound.swift). The keeper calls it on its own queue alone.
public protocol PhoneCallSoundEngine: AnyObject {
    /// The object the phone's notice of a change names.
    var noticed: AnyObject { get }
    /// The phone stops the engine whenever the route's channels or rate change, and only then says so.
    var running: Bool { get }
    /// Listens at the route's present rate and plays, from stopped: once it is made, and again after each stop the phone made.
    func listen() throws
    /// Stops listening and playing for good, and gives the phone its sound back.
    func halt()
    /// Plays a piece of the first mate's speech, 24 kHz 16-bit mono, after what is queued.
    func play(_ pcm: Data)
    /// Drops what is queued to play: the captain talked over it.
    func cut()
}

/// Keeps one call's sound running through the phone's own changes to it (docs/live-voice.md, "From a phone").
///
/// iOS stops a call's audio engine and posts `changes` whenever the route's channels or rate change, and turning voice
/// processing on is one such change; the engine then stays stopped until something starts it. So the keeper listens for
/// the notice before the engine is made, and a notice that comes while the sound opens waits on the keeper's one queue
/// until it is open. It starts the same engine again, which turns nothing on, so no notice of its own follows; making a
/// new engine for each notice would turn voice processing on again and set off another notice, without end.
public final class PhoneCallSoundKeeper: @unchecked Sendable {
    private let queue: DispatchQueue
    private let center: NotificationCenter
    private let changes: Notification.Name
    /// Read and written on `queue` alone.
    private var engine: (any PhoneCallSoundEngine)?
    private var lost: (@MainActor () -> Void)?
    private let lock = NSLock()
    /// Guarded by `lock`: opened and closed from the caller, the notice comes on the phone's own thread.
    private var watch: NSObjectProtocol?

    public init(label: String, changes: Notification.Name, center: NotificationCenter = .default) {
        queue = DispatchQueue(label: label)
        self.changes = changes
        self.center = center
    }

    /// Makes the engine and starts it. `lost` runs once if a change leaves an engine that cannot run again.
    public func open(make: @escaping @Sendable () throws -> any PhoneCallSoundEngine, lost: @escaping @MainActor () -> Void) async throws {
        let watch = center.addObserver(forName: changes, object: nil, queue: nil) { [weak self] note in
            self?.changed((note.object as AnyObject?).map(ObjectIdentifier.init))
        }
        lock.withLock {
            if let before = self.watch { center.removeObserver(before) }
            self.watch = watch
        }
        do {
            try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
                queue.async {
                    do {
                        let engine = try make()
                        self.engine = engine
                        self.lost = lost
                        try engine.listen()
                        done.resume()
                    } catch {
                        self.shut()
                        done.resume(throwing: error)
                    }
                }
            }
        } catch {
            unwatch()
            throw error
        }
    }

    /// Runs on the keeper's queue after everything asked before it, with the engine while the sound is open.
    public func use(_ body: @escaping @Sendable ((any PhoneCallSoundEngine)?) -> Void) { queue.async { body(self.engine) } }

    public func close() {
        unwatch()
        queue.async { self.shut() }
    }

    private func changed(_ noticed: ObjectIdentifier?) {
        queue.async {
            // A notice of another engine, or of a change this engine came through still running, needs nothing.
            guard let engine = self.engine, noticed == ObjectIdentifier(engine.noticed), !engine.running else { return }
            do { try engine.listen() } catch {
                let lost = self.lost
                self.shut()
                if let lost { Task { @MainActor in lost() } }
            }
        }
    }

    private func unwatch() {
        lock.withLock {
            if let watch { center.removeObserver(watch) }
            watch = nil
        }
    }

    private func shut() {
        engine?.halt()
        engine = nil
        lost = nil
    }
}
