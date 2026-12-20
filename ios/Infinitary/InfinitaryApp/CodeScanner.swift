@preconcurrency import AVFoundation
import InfinitaryKit
import SwiftUI
import UIKit

/// The camera full screen. Only an `infinitary:` code is `scanned`; any other code is `seen` as what it is and the camera
/// keeps looking (docs/ios.md, "Joining and trust").
struct CodeScanner: UIViewControllerRepresentable {
    let scanned: (String) -> Void
    let seen: (JoinText) -> Void
    let failed: (String) -> Void
    func makeUIViewController(context: Context) -> ScannerController {
        ScannerController(scanned: scanned, seen: seen, failed: failed)
    }
    func updateUIViewController(_ controller: ScannerController, context: Context) {}
}

@MainActor final class ScannerController: UIViewController, @preconcurrency AVCaptureMetadataOutputObjectsDelegate {
    private let capture = AVCaptureSession()
    private let queue = DispatchQueue(label: "com.getinfinitary.infinitary.camera")
    private var preview: AVCaptureVideoPreviewLayer?
    private var delivered = false
    private var visible = false
    private var lastSeen: JoinText?
    private let scanned: (String) -> Void
    private let seen: (JoinText) -> Void
    private let failed: (String) -> Void

    init(scanned: @escaping (String) -> Void, seen: @escaping (JoinText) -> Void, failed: @escaping (String) -> Void) {
        self.scanned = scanned; self.seen = seen; self.failed = failed
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("Not used") }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated); visible = true
        Task {
            let allowed = await AVCaptureDevice.requestAccess(for: .video)
            guard visible else { return }
            guard allowed else {
                failed(PhoneMessages.phoneJoinCameraNotAllowed()); return
            }
            configure()
        }
    }

    private func configure() {
        guard let camera = AVCaptureDevice.default(for: .video),
              let input = try? AVCaptureDeviceInput(device: camera), capture.canAddInput(input)
        else { failed(PhoneMessages.phoneJoinNoCamera()); return }
        capture.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard capture.canAddOutput(output) else { failed(PhoneMessages.phoneJoinCameraFailed()); return }
        capture.addOutput(output); output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        let preview = AVCaptureVideoPreviewLayer(session: capture)
        preview.videoGravity = .resizeAspectFill; self.preview = preview
        view.layer.addSublayer(preview); preview.frame = view.bounds
        let capture = capture
        queue.async { capture.startRunning() }
    }

    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); preview?.frame = view.bounds }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated); visible = false
        let capture = capture
        queue.async { capture.stopRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput metadataObjects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard !delivered, visible, let value = metadataObjects.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
        let read = JoinText(value)
        guard read == .link else {
            // The same code arrives frame after frame while it stays in view, so only a change redraws the words.
            if read != lastSeen { lastSeen = read; seen(read) }
            return
        }
        delivered = true; scanned(value)
    }
}

/// What the last code the scanner saw was, over the camera, when it joins nothing; empty until such a code shows.
struct ScanSeenLine: View {
    let seen: JoinText?
    var body: some View {
        if let words = Self.words(seen) {
            Text(words)
                .font(PhoneFont.callout).foregroundStyle(PhoneTheme.warning)
                .multilineTextAlignment(.center)
                .padding(PhoneTheme.space4)
                .background(PhoneTheme.panel, in: RoundedRectangle(cornerRadius: PhoneTheme.cardRadius))
                .padding(PhoneTheme.space5)
                .accessibilityIdentifier("scan-seen")
        }
    }

    static func words(_ seen: JoinText?) -> String? {
        switch seen {
        case .download: PhoneMessages.phoneJoinScanAppCode()
        case .other: PhoneMessages.phoneJoinScanOtherCode()
        case .link, nil: nil
        }
    }
}
