// Listens to the Spotify app and prints how loud five ranges of sound are, from bass to treble, 30 times a second.
//
//   listen          one line of five numbers (0 to 1) per update
//   listen --until-closed   also stops when its input closes, for VS Code
//   listen --show   draws bars in the terminal instead
//   listen --find   says whether it can find Spotify, without listening
//   listen --test   checks the maths with generated tones

import Accelerate
import CoreAudio
import Foundation

let updatesPerSecond = 30.0

func say(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}

// MARK: - Turning sound into five levels

final class Analyzer {
    static let bands: [Range<Double>] = [
        40..<120,       // kick drum and bass
        120..<350,      // bass guitar, low voices
        350..<1200,     // most of a voice
        1200..<4000,    // consonants, guitars
        4000..<12000,   // cymbals
    ]
    // How many dB quieter than the loudest band each one may be and still fill the bar
    private static let allowance: [Float] = [20, 20, 28, 36, 44]
    private static let range: Float = 24  // dB between an empty and a full bar

    private let sampleRate: Double
    private let size: Int  // how many samples to look at, about 45 ms
    private let fft: vDSP.FFT<DSPSplitComplex>
    private let window: [Float]
    private var recent: [Float]
    private var loudest = [Float](repeating: -60, count: Analyzer.bands.count)

    init(sampleRate: Double) {
        self.sampleRate = sampleRate
        var power: vDSP_Length = 11
        while sampleRate / Double(1 << power) > 25 { power += 1 }
        size = 1 << power
        fft = vDSP.FFT(log2n: power, radix: .radix2, ofType: DSPSplitComplex.self)!
        window = vDSP.window(
            ofType: Float.self, usingSequence: .hanningDenormalized,
            count: size, isHalfWindow: false)
        recent = [Float](repeating: 0, count: size)
    }

    func add(_ samples: [Float]) {
        recent.append(contentsOf: samples)
        recent.removeFirst(recent.count - size)
    }

    /// Each band is compared with its own recent loudest moment, so quiet songs
    /// and a low Spotify volume still fill the bars.
    func levels() -> [Float] {
        let power = spectrum()
        let binWidth = sampleRate / Double(size)
        let decibels = Analyzer.bands.map { band -> Float in
            let first = Int((band.lowerBound / binWidth).rounded(.up))
            let end = min(power.count, Int((band.upperBound / binWidth).rounded(.up)))
            return first < end ? 10 * log10(vDSP.sum(power[first..<end]) + 1e-12) : -120
        }

        let fade = Float(1.5 / updatesPerSecond)  // forgets 1.5 dB a second
        for (i, value) in decibels.enumerated() {
            loudest[i] = max(value, loudest[i] - fade, -60)
        }
        let overall = loudest.max()!
        return decibels.enumerated().map { i, value in
            let full = max(loudest[i], overall - Analyzer.allowance[i])
            return min(max((value - full + Analyzer.range) / Analyzer.range, 0), 1)
        }
    }

    private func spectrum() -> [Float] {
        let half = size / 2
        let input = vDSP.multiply(recent, window)
        var real = [Float](repeating: 0, count: half)
        var imaginary = [Float](repeating: 0, count: half)
        var power = [Float](repeating: 0, count: half)
        real.withUnsafeMutableBufferPointer { real in
            imaginary.withUnsafeMutableBufferPointer { imaginary in
                var split = DSPSplitComplex(
                    realp: real.baseAddress!, imagp: imaginary.baseAddress!)
                input.withUnsafeBytes {
                    vDSP_ctoz(
                        $0.bindMemory(to: DSPComplex.self).baseAddress!, 2,
                        &split, 1, vDSP_Length(half))
                }
                fft.forward(input: split, output: &split)
                vDSP.squareMagnitudes(split, result: &power)
            }
        }
        let scale = 1 / (Float(size) * Float(size))
        return vDSP.multiply(scale, power)
    }
}

// MARK: - Core Audio

struct AudioError: Error, CustomStringConvertible {
    let description: String
}

func check(_ status: OSStatus, _ step: String) throws {
    if status != noErr {
        throw AudioError(description: "\(step) failed (\(status))")
    }
}

func address(_ selector: AudioObjectPropertySelector) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(
        mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
        mElement: kAudioObjectPropertyElementMain)
}

func read<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ value: T) -> T? {
    var property = address(selector)
    var value = value
    var size = UInt32(MemoryLayout<T>.size)
    let status = withUnsafeMutablePointer(to: &value) {
        AudioObjectGetPropertyData(object, &property, 0, nil, &size, $0)
    }
    return status == noErr ? value : nil
}

/// Spotify plays sound from one of several processes, so this finds them all.
func findSpotify() -> [AudioObjectID] {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var property = address(kAudioHardwarePropertyProcessObjectList)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(system, &property, 0, nil, &size) == noErr else {
        return []
    }
    var processes = [AudioObjectID](
        repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(system, &property, 0, nil, &size, &processes) == noErr else {
        return []
    }
    return processes.filter { process in
        let name = read(process, kAudioProcessPropertyBundleID, "" as CFString) as String?
        return name?.hasPrefix("com.spotify.client") ?? false
    }.sorted()
}

/// A tap is a copy of what an app is playing. Core Audio only lets us read it
/// through a device, so the tap goes inside a private, made-up one.
@available(macOS 14.2, *)
final class Tap {
    let processes: [AudioObjectID]
    let analyzer: Analyzer
    private(set) var heardSound = false

    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var device = AudioObjectID(kAudioObjectUnknown)
    private var reader: AudioDeviceIOProcID?

    init(processes: [AudioObjectID], queue: DispatchQueue) throws {
        self.processes = processes
        let description = CATapDescription(stereoMixdownOfProcesses: processes)
        description.name = "Sidetracked"
        description.isPrivate = true
        description.muteBehavior = .unmuted

        try check(AudioHardwareCreateProcessTap(description, &tap), "Listening to Spotify")
        guard let format = read(tap, kAudioTapPropertyFormat, AudioStreamBasicDescription()),
            format.mSampleRate > 0
        else {
            AudioHardwareDestroyProcessTap(tap)
            throw AudioError(description: "Reading the sound format failed")
        }
        analyzer = Analyzer(sampleRate: format.mSampleRate)

        do {
            let settings: [String: Any] = [
                kAudioAggregateDeviceNameKey: "Sidetracked",
                kAudioAggregateDeviceUIDKey: UUID().uuidString,
                kAudioAggregateDeviceIsPrivateKey: true,
                kAudioAggregateDeviceTapAutoStartKey: true,
                kAudioAggregateDeviceTapListKey: [
                    [kAudioSubTapUIDKey: description.uuid.uuidString]
                ],
            ]
            try check(
                AudioHardwareCreateAggregateDevice(settings as CFDictionary, &device),
                "Creating the device")
            try check(
                AudioDeviceCreateIOProcIDWithBlock(&reader, device, queue) {
                    [weak self] _, input, _, _, _ in
                    self?.receive(input)
                }, "Connecting to the device")
            try check(AudioDeviceStart(device, reader), "Starting the device")
        } catch {
            stop()
            throw error
        }
    }

    private func receive(_ input: UnsafePointer<AudioBufferList>) {
        let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        guard let buffer = buffers.first, let data = buffer.mData else { return }
        let channels = max(1, Int(buffer.mNumberChannels))
        let count = Int(buffer.mDataByteSize) / MemoryLayout<Float>.size
        let samples = UnsafeBufferPointer(
            start: data.assumingMemoryBound(to: Float.self), count: count)

        // Left and right take turns in the buffer. Mix them into one.
        let mono = stride(from: 0, to: count - channels + 1, by: channels).map { start in
            samples[start..<start + channels].reduce(0, +) / Float(channels)
        }
        heardSound = heardSound || mono.contains { $0 != 0 }
        analyzer.add(mono)
    }

    func stop() {
        if let reader {
            AudioDeviceStop(device, reader)
            AudioDeviceDestroyIOProcID(device, reader)
        }
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device) }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap) }
        reader = nil
        device = AudioObjectID(kAudioObjectUnknown)
        tap = AudioObjectID(kAudioObjectUnknown)
    }
}

// MARK: - Running

/// Everything here runs on one queue, so nothing needs a lock.
@available(macOS 14.2, *)
final class Listener {
    private let queue = DispatchQueue(label: "sidetracked.listen", qos: .userInteractive)
    private let show: Bool
    private let untilClosed: Bool
    private var input: DispatchSourceRead?
    private var tap: Tap?
    private var timers: [DispatchSourceTimer] = []
    private var signals: [DispatchSourceSignal] = []
    private var silentChecks = 0
    private var lastMessage = ""

    init(show: Bool, untilClosed: Bool) {
        self.show = show
        self.untilClosed = untilClosed
    }

    func run() -> Never {
        every(1 / updatesPerSecond) { [unowned self] in self.report() }
        every(2) { [unowned self] in self.findSound() }
        for number in [SIGINT, SIGTERM, SIGHUP] {
            signal(number, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: number, queue: queue)
            source.setEventHandler { [unowned self] in self.quit() }
            source.resume()
            signals.append(source)
        }
        signal(SIGPIPE, SIG_IGN)
        if untilClosed {
            let source = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: queue)
            source.setEventHandler { [unowned self] in
                var byte: UInt8 = 0
                if Darwin.read(STDIN_FILENO, &byte, 1) <= 0 { self.quit() }
            }
            source.resume()
            input = source
        }
        dispatchMain()
    }

    private func every(_ seconds: Double, _ action: @escaping () -> Void) {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: seconds)
        timer.setEventHandler(handler: action)
        timer.resume()
        timers.append(timer)
    }

    private func quit() -> Never {
        tap?.stop()
        exit(0)
    }

    /// Spotify can open, close or switch processes at any time.
    private func findSound() {
        let processes = findSpotify()
        if processes != tap?.processes ?? [] {
            tap?.stop()
            tap = nil
            silentChecks = 0
        }
        guard !processes.isEmpty else {
            tell("Waiting for Spotify to play something on this Mac...")
            return
        }
        if tap == nil {
            do {
                tap = try Tap(processes: processes, queue: queue)
                tell("Found Spotify. Listening...")
            } catch {
                tell("\(error)")
            }
        }

        let isPlaying = processes.contains {
            read($0, kAudioProcessPropertyIsRunningOutput, UInt32(0)) == 1
        }
        silentChecks = isPlaying && tap?.heardSound == false ? silentChecks + 1 : 0
        if silentChecks == 4 {
            tell(
                "Spotify is playing, but only silence arrives. Allow this app under System "
                    + "Settings > Privacy & Security > Screen & System Audio Recording.")
        }
    }

    private func tell(_ message: String) {
        if message != lastMessage {
            say(message)
            lastMessage = message
        }
    }

    private func report() {
        guard let tap, tap.heardSound else { return }
        let levels = tap.analyzer.levels()
        var line = levels.map { String(format: "%.2f", $0) }.joined(separator: " ")
        if show {
            let bars = levels.map { level in
                let length = Int((level * 12).rounded())
                return String(repeating: "█", count: length)
                    + String(repeating: "·", count: 12 - length)
            }
            line = "\r" + bars.joined(separator: "  ")
        } else {
            line += "\n"
        }
        // Fails once whoever started this has gone away.
        if write(STDOUT_FILENO, line, line.utf8.count) < 0 { quit() }
    }
}

// MARK: - Checking the maths

func runTests() -> Never {
    var failed = false
    func expect(_ name: String, _ passed: Bool, _ detail: Any = "") {
        print(passed ? "ok  " : "BAD ", name, detail)
        failed = failed || !passed
    }
    func tone(_ pitch: Double, _ volume: Float, rate: Double, count: Int = 16384) -> [Float] {
        (0..<count).map { volume * Float(sin(2 * .pi * pitch * Double($0) / rate)) }
    }

    for rate in [44100.0, 48000, 96000, 192000] {
        for (i, pitch) in [70.0, 220, 700, 2500, 8000].enumerated() {
            let analyzer = Analyzer(sampleRate: rate)
            analyzer.add(tone(pitch, 0.3, rate: rate))
            let levels = analyzer.levels()
            let others = levels.enumerated().filter { $0.offset != i }.map(\.element)
            expect(
                "\(Int(pitch)) Hz at \(Int(rate)) fills bar \(i + 1) only",
                levels[i] > 0.95 && others.max()! < 0.5,
                levels.map { String(format: "%.2f", $0) }.joined(separator: " "))
        }
    }

    // In real music treble is far quieter than bass, but should still show.
    let song = Analyzer(sampleRate: 48000)
    let parts: [(Double, Float)] = [(70, 0.3), (220, 0.15), (700, 0.06), (2500, 0.02), (8000, 0.006)]
    let mix = parts.map { tone($0.0, $0.1, rate: 48000) }.reduce([Float](repeating: 0, count: 16384)) {
        zip($0, $1).map(+)
    }
    song.add(mix)
    expect("a full mix fills every bar", song.levels().min()! > 0.9)

    let quiet = Analyzer(sampleRate: 48000)
    quiet.add([Float](repeating: 0, count: 4096))
    expect("silence is empty", quiet.levels().allSatisfy { $0 == 0 })

    // A kick every half second should make the bass bar jump and drop.
    let kicks = Analyzer(sampleRate: 48000)
    var bass: [Float] = []
    for step in 0..<240 {
        let volume = 0.5 * exp(-Float(step % 15) / 2)
        kicks.add(tone(70, volume, rate: 48000, count: 1600))
        bass.append(kicks.levels()[0])
    }
    let settled = bass.suffix(120)
    expect("kicks jump and drop", settled.max()! > 0.95 && settled.min()! < 0.2,
        "\(settled.min()!) to \(settled.max()!)")

    // Turning Spotify down should only shrink the bars for a while.
    let volume = Analyzer(sampleRate: 48000)
    volume.add(tone(70, 0.5, rate: 48000))
    _ = volume.levels()
    var last: Float = 0
    for _ in 0..<(30 * 20) {
        volume.add(tone(70, 0.05, rate: 48000, count: 1600))
        last = volume.levels()[0]
    }
    expect("adapts to a lower volume", last > 0.95, last)

    let started = Date()
    for _ in 0..<300 { _ = kicks.levels() }
    let each = Date().timeIntervalSince(started) / 300 * 1000
    expect("quick enough", each < 3, String(format: "%.3f ms per update", each))
    exit(failed ? 1 : 0)
}

let options = CommandLine.arguments.dropFirst()
if options.contains("--test") { runTests() }
if options.contains("--find") {
    let count = findSpotify().count
    print(count > 0 ? "Found Spotify (\(count) audio processes)" : "Spotify isn't playing on this Mac")
    exit(0)
}
if #available(macOS 14.2, *) {
    let listener = Listener(
        show: options.contains("--show"), untilClosed: options.contains("--until-closed"))
    listener.run()
} else {
    say("This needs macOS 14.2 or newer.")
    exit(1)
}
