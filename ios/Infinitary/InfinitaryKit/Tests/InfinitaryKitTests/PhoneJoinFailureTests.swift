import Foundation
import Testing
@testable import InfinitaryKit

/// Outside request #2117: a join that fails inside the phone says so, and only a computer no route reaches reads as out
/// of reach. `PhoneModel.join` shows these words.
struct PhoneJoinFailureTests {
    @Test func savingTheKeptListFailingSaysThePhoneCouldNotFinish() throws {
        let blocked = FileManager.default.temporaryDirectory.appendingPathComponent("kept-\(UUID().uuidString)")
        try Data("a file where the folder should be".utf8).write(to: blocked)
        defer { try? FileManager.default.removeItem(at: blocked) }
        let files = PhoneKeptMacsFiles(folder: blocked)
        let joined = JoinedMac(addresses: ["192.168.1.40:47120"], pin: "c2VwYXJhdGUtbGFiLXBpbi0", deviceID: "phone-on-lab", name: "Lab Mac")
        let failure = #expect(throws: (any Error).self) { try files.save(PhoneKeptMacs(shown: joined)) }
        #expect(PhoneJoinFailure.words(try #require(failure))
            == "This phone could not finish joining. Try again with a new link from Devices on your computer.")
    }

    @Test func aRouteNothingAnswersStillReadsAsOutOfReach() {
        #expect(PhoneJoinFailure.words(PhoneError.unavailable)
            == "Your computer is out of reach. Check that Infinitary is open and both devices share a network.")
    }

    @Test func aCancelledJoinHasNoWords() {
        #expect(PhoneJoinFailure.words(CancellationError()) == nil)
    }
}
