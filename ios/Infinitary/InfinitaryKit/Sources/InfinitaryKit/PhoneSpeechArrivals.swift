/// Which of a call's speech the computer received, by its answers or by a pong to a ping that left after the speech:
/// a WebSocket keeps the order, so that pong shows all sent before its ping arrived. One ping is out at a time.
struct PhoneSpeechArrivals {
    private var waiting: [Int] = []
    /// What left before the ping that is out; nil while none is.
    private var asked: [Int]?

    /// Speech left the phone. True when a ping should follow: an earlier piece still waits, so its answer is late.
    mutating func left(_ id: Int) -> Bool {
        waiting.append(id)
        guard asked == nil, waiting.count > 1 else { return false }
        asked = waiting
        return true
    }

    mutating func answered(_ id: Int) { waiting.removeAll { $0 == id } }

    /// The ping's end: the speech it shows arrived, and whether another ping should follow for speech sent since.
    /// A ping that failed shows nothing, and the next piece asks again.
    mutating func ponged(arrived: Bool) -> (arrived: [Int], asksAgain: Bool) {
        let covered = arrived ? waiting.filter { asked?.contains($0) == true } : []
        waiting.removeAll(where: covered.contains)
        asked = arrived && !waiting.isEmpty ? waiting : nil
        return (covered, asked != nil)
    }
}
