import CoreMedia
import Foundation
import ScreenCaptureKit
import VideoToolbox

/// One encoded picture for the page: H.264 as a byte stream, each key picture led by its settings. WebKit's decoder
/// refuses the other form, with the settings apart.
struct EncodedPicture: Sendable {
    let data: Data
    let isKey: Bool
    let microseconds: Int
    /// The name of the format, such as avc1.640028, with each key picture.
    let codec: String?
}

/// Films a display or a window and encodes it. No household screen shows more than 1920 by 1080.
final class ScreenCapture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let size: CGSize
    private let stream: SCStream?
    private let queue = DispatchQueue(label: "dayside.screen-capture")
    private let picture: @Sendable (EncodedPicture) -> Void
    private let ended: @Sendable () -> Void
    private var encoder: VTCompressionSession?

    static func fitted(_ size: CGSize, scale: CGFloat) -> CGSize {
        let full = CGSize(width: size.width * scale, height: size.height * scale)
        let shrink = min(1, 1920 / max(1, full.width), 1080 / max(1, full.height))
        // The encoder takes even sizes only.
        return CGSize(width: max(2, (full.width * shrink / 2).rounded(.down) * 2),
                      height: max(2, (full.height * shrink / 2).rounded(.down) * 2))
    }

    init(_ filter: SCContentFilter, picture: @escaping @Sendable (EncodedPicture) -> Void,
         ended: @escaping @Sendable () -> Void) {
        size = Self.fitted(filter.contentRect.size, scale: CGFloat(filter.pointPixelScale))
        self.picture = picture
        self.ended = ended
        let settings = SCStreamConfiguration()
        settings.width = Int(size.width)
        settings.height = Int(size.height)
        settings.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        settings.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        settings.showsCursor = true
        settings.queueDepth = 4
        let relay = Relay()
        stream = SCStream(filter: filter, configuration: settings, delegate: relay)
        super.init()
        relay.capture = self
        self.relay = relay
    }

    /// The stream wants its delegate before this object exists.
    private final class Relay: NSObject, SCStreamDelegate {
        weak var capture: ScreenCapture?
        func stream(_ stream: SCStream, didStopWithError error: Error) { capture?.ended() }
    }
    private var relay: Relay?

    func start() async throws {
        guard let stream else { throw CocoaError(.featureUnsupported) }
        try queue.sync { try makeEncoder() }
        try stream.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
        try await stream.startCapture()
    }

    func stop() async {
        try? await stream?.stopCapture()
        queue.sync {
            if let encoder { VTCompressionSessionInvalidate(encoder) }
            encoder = nil
        }
    }

    private func makeEncoder() throws {
        var made: VTCompressionSession?
        let status = VTCompressionSessionCreate(allocator: nil, width: Int32(size.width), height: Int32(size.height),
                                                codecType: kCMVideoCodecType_H264, encoderSpecification: nil,
                                                imageBufferAttributes: nil, compressedDataAllocator: nil,
                                                outputCallback: nil, refcon: nil, compressionSessionOut: &made)
        guard status == noErr, let made else { throw CocoaError(.featureUnsupported) }
        for (key, value) in [
            (kVTCompressionPropertyKey_RealTime, kCFBooleanTrue), (kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse),
            (kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel),
            (kVTCompressionPropertyKey_AverageBitRate, 14_000_000 as CFNumber), (kVTCompressionPropertyKey_ExpectedFrameRate, 30 as CFNumber),
            (kVTCompressionPropertyKey_MaxKeyFrameIntervalDuration, 4 as CFNumber),
        ] as [(CFString, CFTypeRef?)] { VTSessionSetProperty(made, key: key, value: value) }
        encoder = made
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        // A sample without a picture says only that nothing changed.
        guard type == .screen, let encoder, let image = sample.imageBuffer else { return }
        VTCompressionSessionEncodeFrame(encoder, imageBuffer: image, presentationTimeStamp: sample.presentationTimeStamp,
                                        duration: .invalid, frameProperties: nil, infoFlagsOut: nil) { [picture] status, _, encoded in
            guard status == noErr, let encoded, let block = encoded.dataBuffer, let data = try? block.dataBytes() else { return }
            let notes = CMSampleBufferGetSampleAttachmentsArray(encoded, createIfNecessary: false) as? [[CFString: Any]]
            let isKey = notes?.first?[kCMSampleAttachmentKey_NotSync] as? Bool != true
            let sets = isKey ? encoded.formatDescription.map(Self.parameterSets) ?? [] : []
            guard !isKey || sets.count >= 2 else { return }
            picture(EncodedPicture(data: sets.reduce(Data()) { $0 + Self.mark + $1 } + Self.byteStream(data), isKey: isKey,
                                   microseconds: Int(encoded.presentationTimeStamp.seconds * 1_000_000),
                                   codec: sets.first.map { "avc1." + $0.dropFirst().prefix(3).map { String(format: "%02x", $0) }.joined() }))
        }
    }

    private static let mark = Data([0, 0, 0, 1])

    private static func parameterSets(_ format: CMFormatDescription) -> [Data] {
        (0..<2).compactMap { index in
            var bytes: UnsafePointer<UInt8>?, count = 0
            guard CMVideoFormatDescriptionGetH264ParameterSetAtIndex(format, parameterSetIndex: index, parameterSetPointerOut: &bytes,
                                                                     parameterSetSizeOut: &count, parameterSetCountOut: nil,
                                                                     nalUnitHeaderLengthOut: nil) == noErr, let bytes else { return nil }
            return Data(bytes: bytes, count: count)
        }
    }

    /// Puts a start mark where the encoder wrote each part's length.
    static func byteStream(_ data: Data) -> Data {
        var out = Data(capacity: data.count), at = data.startIndex
        while at + 4 <= data.endIndex {
            let length = data[at..<at + 4].reduce(0) { $0 << 8 | Int($1) }
            guard length > 0, at + 4 + length <= data.endIndex else { break }
            out += mark + data[at + 4..<at + 4 + length]
            at += 4 + length
        }
        return out
    }
}
