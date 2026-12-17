import { PitchDetectionResult, frequencyToMidi, Difficulty } from '@/types/game';
import { registerCleanup } from '@/lib/utils/app-cleanup';

// --- Extracted modules ---
import { PitchDetectorConfig, KARAOKE_DEFAULT_CONFIG, DIFFICULTY_PITCH_CONFIGS } from './pitch-config';
import { yinPitchDetection, calculateClarity, refineTauAtFullRate } from './pitch-algorithm';
import { PitchStabilizer } from './pitch-smoothing';
import { perfDiag } from '@/lib/game/perf-diagnostics';

// Re-export config types
export type { PitchDetectorConfig } from './pitch-config';

// Re-export manager
export { PitchDetectorManager, getPitchDetectorManager } from './pitch-detector-manager';

/**
 * Base getUserMedia audio constraints for karaoke pitch detection.
 *
 * MONO mode (default): AEC + AGC on, NS off (R94-5 / R110 rationales
 * documented at the call sites).
 *
 * STEREO SPLIT mode (SingStar-style dual-mic adapters): the two mono mics
 * arrive as the L/R channels of ONE stereo capture. Chromium's audio
 * processing module (AEC/NS/AGC) runs on a MONO downmix of the input — with
 * ANY of it enabled the track is delivered as 1 channel: the "left" player
 * would then measure the MIX of both singers and the "right" player's
 * splitter output would be pure silence. For a correct result the two
 * channels MUST reach the ChannelSplitterNode unprocessed, so all
 * processing is disabled and a stereo capture is requested explicitly.
 * `channelCount: 2` is a plain (ideal) constraint — engines that cannot
 * satisfy it deliver their best effort instead of throwing (unlike
 * { exact }, which caused the earlier Tauri webview failures).
 */
function buildAudioConstraints(stereoSplit: boolean): MediaTrackConstraints {
  return {
    echoCancellation: !stereoSplit,
    // R110 (user point 7): NS always off — Chrome's stationary noise
    // suppressor ADAPTS within ~0.5–1.5 s and then attenuates LONG sustained,
    // constant-pitch tones (ballad notes): the level dips below the mic gate
    // and the rating cuts off mid-note. Karaoke needs the raw level.
    noiseSuppression: false,
    // R94-5: AGC on in mono mode (companion parity — quiet distant-mic
    // singing stays above the gates). OFF in stereo split mode: AGC also
    // runs inside the mono APM (see header) and would collapse L/R into one
    // channel. Separation correctness beats level comfort for split mics.
    autoGainControl: !stereoSplit,
    ...(stereoSplit ? { channelCount: 2 } : {}),
  };
}

/**
 * Stereo split verification: warn when the delivered capture is mono while
 * a stereo split was requested — the splitter's channel 1 (right) is silent
 * on a mono stream, so the right-channel player scores nothing. This is the
 * #1 diagnosable cause of "ein Mic bewertet nichts" reports with dual-mic
 * adapters.
 */
function warnIfMonoCapture(stream: MediaStream, deviceId: string | undefined): void {
  const track = stream.getAudioTracks()[0];
  const reported = track?.getSettings().channelCount;
  // Only warn when the browser explicitly reports a channel count < 2 —
  // engines that don't report channelCount at all must not false-positive.
  if (reported !== undefined && reported < 2) {
    // eslint-disable-next-line no-console
    console.warn(
      `[PitchDetector] Stereo split requested but the capture delivers only ${reported} channel(s)` +
        ` (device=${deviceId ?? 'default'}). The right-channel player will measure SILENCE —` +
        ` the browser/OS downmixed the stereo input. Check that the adapter is opened without AEC/NS/AGC.`
    );
  }
}

export class PitchDetector {
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStream: MediaStream | null = null;
  private isListening = false;
  private animationFrame: number | null = null;
  private onPitchDetected: ((_result: PitchDetectionResult) => void) | null = null;

  // FFT buffer / YIN analysis window.
  // R94-5: 4096 (~85-93 ms) — SAME window the companion phone's detector
  // uses. The previous 2048 (~43 ms) window was the main source of desktop
  // "dropouts": short windows jitter and fail YIN more often on sustained
  // karaoke notes, while the phone's 4096 window tracked them cleanly
  // (user measured ~400-500 points more via companion singing the same
  // passage). Parity of the analysis window = parity of the scoring basis.
  private bufferSize = 4096;
  private buffer: Float32Array<ArrayBuffer> | null = null;
  private frequencyBuffer: Float32Array<ArrayBuffer> | null = null;

  // Pre-allocated YIN buffer to avoid ~8KB allocation per frame (GC pressure)
  private yinBuffer: Float32Array | null = null;

  // Configuration
  private config: PitchDetectorConfig;

  // R95/2: noise/volume gate with HYSTERESIS. The previous hard threshold
  // flutters at the boundary: quiet singing right at the gate level produced
  // alternating null/valid frames — visible as scoring dropouts on clearly
  // sung tones and as "no evaluation at all" phases. The companion phone's
  // close-range gate has used attack/release hysteresis since R65 (release
  // at 0.6×gate); this port gives the desktop mic the same behavior.
  private gateOpen = false;

  // Pitch stability tracking
  private pitchStabilizer: PitchStabilizer;

  // ── R111 (user 9) + R114 → R118: frame stride ──
  // R114 set stride 2 (YIN at 30 Hz) because the 4096-sample full-rate YIN
  // (~6.3M MACs + ~4M clarity MACs per call) was too heavy for the main
  // thread while singing. R118 REPLACES the load reduction with a two-stage
  // pipeline (~30× cheaper per frame, see decimationFactor below) and
  // RESTORES stride 1 = 60 Hz analysis:
  //   • Note onsets are captured in the very first frame instead of up to
  //     33 ms late ("der Einsatz der Pitcherkennung erfolgt zu spät").
  //   • The 350 ms scoring hold becomes a true dropout bridge again instead
  //     of permanently covering a 33 ms analysis gap.
  //   • Multi-mic setups no longer need staggering — each detector costs
  //     well under 1 ms per frame now (pitch-detector-manager keeps stride 1
  //     as well; setFrameStride stays available for diagnostics).
  private frameStride = 1;
  private framePhase = 0;
  private frameCounter = 0;

  // ── R118: two-stage YIN pipeline (decimated coarse + full-rate refine) ──
  // Stage 1 low-pass-filters + decimates the 4096-sample analyser window to ~12 kHz
  // (window DURATION stays identical: floor(4096/D) samples at sr/D) and
  // runs YIN there — ~0.2M MACs instead of ~6.3M. Stage 2 recomputes the
  // difference function at the ORIGINAL rate in a ±6-tau window around the
  // coarse period (~13 × 4096 MACs) and parabolic-interpolates, so the final
  // frequency keeps EXACT full-rate sample precision (same accuracy as the
  // pre-R118 YIN at every pitch, including C5–C6 female notes where a pure
  // 12 kHz grid would degrade to ~1.1-semitone steps).
  // Total ≈ 0.3–0.5 ms per frame on a mid-range CPU vs 4–35 ms before —
  // the "Noten stocken genau beim Gesang" main-thread jank is gone at the
  // root, WITH higher analysis rate (60 Hz) and no quality loss.
  private decimationFactor = 1;
  private dsBuffer: Float32Array | null = null;
  private dsYinBuffer: Float32Array | null = null;
  private dsSampleRate: number | null = null;
  private dsFilterCoeffs: { b0: number; b1: number; b2: number; a1: number; a2: number } | null = null;
  private refineScratch: Float32Array | null = null;
  // Length of the fast-attack RMS sub-window (last quarter of the analyser
  // window, ≈21 ms @48 kHz) — see detect() for the gate semantics.
  private fastWindowLength = 1024;

  // Whether this detector owns the MediaStream (i.e. it created it via getUserMedia).
  // When false, destroy() will NOT stop the tracks — the stream is shared.
  private ownsStream = true;

  // R44: the humming/singing classifier (VocalDetector) was REMOVED entirely —
  // it misjudged sustained karaoke notes and caused scoring dropouts. Pitch
  // presence (YIN) + noise gate + volume threshold are the only gates now.

  constructor(config: Partial<PitchDetectorConfig> = {}) {
    this.config = { ...KARAOKE_DEFAULT_CONFIG, ...config };
    this.pitchStabilizer = new PitchStabilizer(this.config.pitchStabilityFrames);
  }

  // Update configuration
  setConfig(config: Partial<PitchDetectorConfig>): void {
    this.config = { ...this.config, ...config };
    this.pitchStabilizer.setStabilityFrames(this.config.pitchStabilityFrames);
    this.pitchStabilizer.reset();
  }

  /** R111 (user 9): stagger this detector across rAF frames (multi-mic).
   * stride 1 = every frame (default, single/duel), stride 2 = every other
   * frame (~30 Hz — companion parity). phase spreads several detectors
   * across the stride slots so their YIN work does not pile up in one frame. */
  setFrameStride(stride: number, phase = 0): void {
    this.frameStride = Math.max(1, Math.floor(stride));
    this.framePhase = Math.max(0, Math.floor(phase)) % this.frameStride;
    this.frameCounter = 0;
  }

  // Set configuration based on difficulty
  setDifficulty(difficulty: Difficulty): void {
    this.setConfig(DIFFICULTY_PITCH_CONFIGS[difficulty]);
  }

  /**
   * R118 — allocate every analysis buffer for the connected analyser.
   * Called once per initialization path (own stream, shared stream, shared
   * analyser, both retry paths) — replaces the per-path buffer triples.
   * No-op when the analyser/context is gone (callers initialize both right
   * before calling; downstream detect() guards the buffers).
   */
  private allocAnalysisBuffers(): void {
    const analyser = this.analyser;
    const audioContext = this.audioContext;
    if (!analyser || !audioContext) return;
    const sampleRate = audioContext.sampleRate;
    this.buffer = new Float32Array(analyser.fftSize);
    this.frequencyBuffer = new Float32Array(analyser.frequencyBinCount);
    // Legacy full-rate YIN scratch — used when decimation is off (D = 1,
    // e.g. a 16 kHz Bluetooth HFP context) and keeps the D=1 path identical
    // to the pre-R118 code.
    this.yinBuffer = new Float32Array(Math.floor(analyser.fftSize / 2));

    // Two-stage pipeline setup. Target ≈12 kHz analysis rate — enough for a
    // 1047 Hz max pitch with real headroom, and the sweet spot where YIN on
    // an 85 ms window costs well under half a millisecond per frame.
    const D = Math.max(1, Math.round(sampleRate / 12000));
    this.decimationFactor = D > 1 && analyser.fftSize >= 1024 ? D : 1;
    if (this.decimationFactor > 1) {
      const dsLen = Math.floor(analyser.fftSize / this.decimationFactor);
      const dsRate = sampleRate / this.decimationFactor;
      this.dsBuffer = new Float32Array(dsLen);
      this.dsSampleRate = dsRate;
      // Stage-1 tau search capped at 55 Hz — the CMNDF values for tau ≤ cap
      // are IDENTICAL to a full half-window sweep (YIN only ever looks
      // downward from the current tau), we merely skip sub-bass taus that
      // the minFrequency check (65 Hz) rejects afterwards anyway.
      const tauCap = Math.min(Math.floor(dsLen / 2), Math.ceil(dsRate / 55));
      this.dsYinBuffer = new Float32Array(Math.max(4, tauCap));
      this.refineScratch = new Float32Array(16);
      // 2× cascaded Butterworth low-pass (RBJ cookbook, Q = 1/√2) at
      // 0.42 × decimated rate — ≈ −26 dB at the decimated Nyquist,
      // ≈ −50 dB one octave higher: harmonics folding back into the
      // analysis band stay far below the fundamental's periodicity.
      const fc = 0.42 * dsRate;
      const w0 = (2 * Math.PI * fc) / sampleRate;
      const cosW0 = Math.cos(w0);
      const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
      const a0 = 1 + alpha;
      this.dsFilterCoeffs = {
        b0: (1 - cosW0) / 2 / a0,
        b1: (1 - cosW0) / a0,
        b2: (1 - cosW0) / 2 / a0,
        a1: (-2 * cosW0) / a0,
        a2: (1 - alpha) / a0,
      };
    } else {
      this.dsBuffer = null;
      this.dsYinBuffer = null;
      this.dsSampleRate = null;
      this.dsFilterCoeffs = null;
      this.refineScratch = null;
    }
    // Fast-attack gate sub-window: last quarter of the analyser window
    // (≈21 ms @48 kHz / 4096) — reacts within one breath/syllable onset
    // instead of waiting for the 85 ms full window to fill with signal.
    this.fastWindowLength = Math.max(64, Math.floor(analyser.fftSize / 4));
  }

  /**
   * R118 — stage 1 preprocessing: cascade two low-pass biquads over the full
   * analyser window and pick every D-th output sample into dsBuffer.
   * Stateless per frame (filter history starts at zero each call) — edge
   * effects are confined to the first handful of samples of the window and
   * YIN's difference function is insensitive to them. ~10 MACs per input
   * sample, no allocation.
   */
  private decimateWindow(): void {
    // Invariant: buffer/dsBuffer/dsFilterCoeffs are allocated together when
    // decimation is configured (allocAnalysisBuffers) and cleared together —
    // the caller checks dsBuffer/dsYinBuffer/dsSampleRate before calling.
    // Guard instead of asserting: a missing triple simply skips the
    // decimation stage (the full-rate fallback path takes over).
    const src = this.buffer;
    const out = this.dsBuffer;
    const coeffs = this.dsFilterCoeffs;
    if (!src || !out || !coeffs) return;
    const D = this.decimationFactor;
    const { b0, b1, b2, a1, a2 } = coeffs;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;   // first biquad
    let u1 = 0, u2 = 0, v1 = 0, v2 = 0;  // second biquad
    let o = 0;
    for (let i = 0; i < src.length && o < out.length; i++) {
      const x = src[i];
      const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      const v = b0 * y + b1 * u1 + b2 * u2 - a1 * v1 - a2 * v2;
      u2 = u1; u1 = y; v2 = v1; v1 = v;
      if (i % D === 0) out[o++] = v;
    }
  }

  /**
   * Initialize the pitch detector with an optional specific microphone device.
   * @param deviceId - If provided, requests this specific audio device (multi-mic support).
   *                If omitted, uses the system default microphone.
   */
  async initialize(deviceId?: string, stereoChannel?: number): Promise<boolean> {
    try {
      // Stereo split active? → stereo-preserving constraints (see
      // buildAudioConstraints for the full rationale).
      const stereoSplit = stereoChannel !== undefined && stereoChannel >= 0;
      const audioConstraints: MediaTrackConstraints = buildAudioConstraints(stereoSplit);
      if (deviceId) {
        // IMPORTANT: Use { exact: deviceId } first for reliable mic selection
        // (e.g. in PTM mode where each player has a dedicated mic).
        // If the device is busy or disconnected, getUserMedia throws
        // OverconstrainedError — we catch it below and retry without the
        // exact constraint so the system picks the closest available device.
        // Do NOT change to { ideal: deviceId } — that would silently
        // pick the wrong mic instead of failing fast.
        audioConstraints.deviceId = { exact: deviceId };
      }

      // Request high-quality audio for karaoke
      // Note: sampleRate is NOT a standard getUserMedia constraint and causes
      // issues in Tauri webviews — omitted. channelCount is only requested in
      // stereo split mode (see buildAudioConstraints).
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
      });

      if (stereoSplit) {
        warnIfMonoCapture(this.mediaStream, deviceId);
      }

      this.audioContext = new AudioContext({ latencyHint: 'interactive' });

      // CRITICAL: In Tauri webviews the AudioContext is often created in
      // a "suspended" state and must be explicitly resumed, otherwise the
      // AnalyserNode returns all-zeros and pitch detection never triggers.
      if (this.audioContext.state === 'suspended') {
        try {
          await this.audioContext.resume();
        } catch (resumeErr) {
          // eslint-disable-next-line no-console
          console.warn('AudioContext.resume() failed, retrying…', resumeErr);
          // Retry once after a short delay (some webviews need a tick)
          await new Promise<void>(resolve => setTimeout(resolve, 100));
          await this.audioContext.resume();
        }
      }

      const source = this.audioContext.createMediaStreamSource(this.mediaStream);

      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = this.bufferSize;
      // Reduced smoothing: 0.5 (was 0.8) for faster transient response.
      // The YIN algorithm works on raw time-domain data, so FFT smoothing
      // mainly affects the frequency-domain spectral flatness analysis used
      // by VocalDetector, not the core pitch detection.
      this.analyser.smoothingTimeConstant = 0.5;

      if (stereoChannel !== undefined && stereoChannel >= 0) {
        // Stereo split mode — extract a single channel for this player
        const splitter = this.audioContext.createChannelSplitter(2);
        source.connect(splitter);
        splitter.connect(this.analyser, stereoChannel);
      } else {
        // Mono / default mode
        source.connect(this.analyser);
      }

      this.allocAnalysisBuffers();

      return true;
    } catch (error) {
      const errorName = error instanceof DOMException ? error.name : '';

      // If OverconstrainedError and a specific deviceId was requested,
      // retry without the exact constraint (system picks the closest device).
      if (errorName === 'OverconstrainedError' && deviceId) {
        // eslint-disable-next-line no-console
        console.warn(`[PitchDetector] OverconstrainedError for deviceId=${deviceId}, retrying without exact constraint…`);
        try {
          const fallbackConstraints: MediaTrackConstraints = {
            ...buildAudioConstraints(stereoChannel !== undefined && stereoChannel >= 0),
            deviceId: { ideal: deviceId },
          };
          this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: fallbackConstraints });
          if (stereoChannel !== undefined && stereoChannel >= 0) {
            warnIfMonoCapture(this.mediaStream, deviceId);
          }

          this.audioContext = new AudioContext({ latencyHint: 'interactive' });
          if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
          }
          const source = this.audioContext.createMediaStreamSource(this.mediaStream);
          this.analyser = this.audioContext.createAnalyser();
          this.analyser.fftSize = this.bufferSize;
          this.analyser.smoothingTimeConstant = 0.5;
          if (stereoChannel !== undefined && stereoChannel >= 0) {
            const splitter = this.audioContext.createChannelSplitter(2);
            source.connect(splitter);
            splitter.connect(this.analyser, stereoChannel);
          } else {
            source.connect(this.analyser);
          }
          this.allocAnalysisBuffers();
          // eslint-disable-next-line no-console
          console.log('[PitchDetector] Retry with ideal constraint succeeded');
          return true;
        } catch (retryError) {
          // eslint-disable-next-line no-console
          console.error('[PitchDetector] Retry also failed:', retryError);
        }
      }

      // If NotFoundError and a specific deviceId was requested, the device
      // was disconnected (e.g. USB mic unplugged during PTM). Retry with no
      // deviceId so the system falls back to the default microphone.
      if (errorName === 'NotFoundError' && deviceId) {
        // eslint-disable-next-line no-console
        console.warn(`[PitchDetector] NotFoundError for deviceId=${deviceId}, retrying with default mic…`);
        try {
          this.mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: buildAudioConstraints(stereoChannel !== undefined && stereoChannel >= 0),
          });
          if (stereoChannel !== undefined && stereoChannel >= 0) {
            // Default-mic fallback: a stereo split is only meaningful on the
            // originally requested adapter — still verify, the warning makes
            // the (likely) mono fallback visible instead of silent.
            warnIfMonoCapture(this.mediaStream, undefined);
          }

          this.audioContext = new AudioContext({ latencyHint: 'interactive' });
          if (this.audioContext.state === 'suspended') {
            await this.audioContext.resume();
          }
          const source = this.audioContext.createMediaStreamSource(this.mediaStream);
          this.analyser = this.audioContext.createAnalyser();
          this.analyser.fftSize = this.bufferSize;
          this.analyser.smoothingTimeConstant = 0.5;
          if (stereoChannel !== undefined && stereoChannel >= 0) {
            const splitter = this.audioContext.createChannelSplitter(2);
            source.connect(splitter);
            splitter.connect(this.analyser, stereoChannel);
          } else {
            source.connect(this.analyser);
          }
          this.allocAnalysisBuffers();
          // eslint-disable-next-line no-console
          console.log('[PitchDetector] Retry with default mic succeeded');
          return true;
        } catch (retryError) {
          // eslint-disable-next-line no-console
          console.error('[PitchDetector] NotFoundError retry also failed:', retryError);
        }
      }

      // eslint-disable-next-line no-console
      console.error('Failed to initialize pitch detector:', error);
      return false;
    }
  }

  /**
   * Initialize the pitch detector using an already-opened MediaStream.
   * Used when multiple players share the same microphone device — only the
   * first player calls getUserMedia(); subsequent players reuse the stream.
   * @param stream - An active MediaStream obtained from another detector.
   * @param stereoChannel - Optional stereo channel index for stereo split mode.
   */
  async initializeWithStream(stream: MediaStream, stereoChannel?: number): Promise<boolean> {
    try {
      this.mediaStream = stream;
      this.ownsStream = false; // Do not stop tracks on destroy — stream is shared

      this.audioContext = new AudioContext({ latencyHint: 'interactive' });

      if (this.audioContext.state === 'suspended') {
        try {
          await this.audioContext.resume();
        } catch (resumeErr) {
          // eslint-disable-next-line no-console
          console.warn('AudioContext.resume() failed, retrying…', resumeErr);
          await new Promise<void>(resolve => setTimeout(resolve, 100));
          await this.audioContext.resume();
        }
      }

      const source = this.audioContext.createMediaStreamSource(this.mediaStream);

      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = this.bufferSize;
      this.analyser.smoothingTimeConstant = 0.5;

      if (stereoChannel !== undefined && stereoChannel >= 0) {
        const splitter = this.audioContext.createChannelSplitter(2);
        source.connect(splitter);
        splitter.connect(this.analyser, stereoChannel);
      } else {
        source.connect(this.analyser);
      }

      this.allocAnalysisBuffers();

      return true;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to initialize pitch detector with shared stream:', error);
      return false;
    }
  }

  /**
   * Initialize using a pre-created AnalyserNode from a shared AudioContext.
   * Used by PitchDetectorManager when multiple players share the same microphone:
   * instead of creating a new AudioContext per player (which fails in Tauri/WebKit),
   * we reuse the same AudioContext and only create a new AnalyserNode per player.
   * @param analyser - A connected AnalyserNode from the shared AudioContext.
   * @param audioContext - The shared AudioContext (used for sampleRate in detect()).
   * @param stream - The shared MediaStream (stored for getMediaStream() compatibility).
   */
  initializeWithSharedAnalyser(analyser: AnalyserNode, audioContext: AudioContext, stream: MediaStream): boolean {
    try {
      this.analyser = analyser;
      this.audioContext = audioContext;
      this.mediaStream = stream;
      this.ownsStream = false;

      this.allocAnalysisBuffers();

      return true;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Failed to initialize pitch detector with shared analyser:', error);
      return false;
    }
  }

  /** Whether the detection loop is currently running (used by callers to
   *  decide whether a mic switch may skip the re-init cycle entirely). */
  isDetectorListening(): boolean {
    return this.isListening;
  }

  start(callback: (_result: PitchDetectionResult) => void): void {
    if (!this.analyser || !this.buffer) {
      // eslint-disable-next-line no-console
      console.error('Pitch detector not initialized');
      return;
    }

    // ZOMBIE-LOOP GUARD: if a detect() chain is already running, calling
    // detect() again would start a SECOND self-rescheduling rAF chain —
    // this.animationFrame only ever holds the LATEST frame id, so stop()
    // can no longer cancel the older chain(s). Every unguarded start()
    // added a permanent extra 60 Hz loop (observed as growing CPU load and
    // duplicated callbacks after repeated mic handoffs). Swapping the
    // callback is all an already-listening detector needs.
    if (this.isListening) {
      this.onPitchDetected = callback;
      return;
    }

    this.onPitchDetected = callback;
    this.isListening = true;
    this.gateOpen = false; // R95/2: fresh gate state per session
    this.pitchStabilizer.reset();
    this.detect();
  }

  stop(): void {
    this.isListening = false;
    this.gateOpen = false; // R95/2: reset hysteresis state
    if (this.animationFrame !== null) {
      cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
    // Clear pitch history to prevent stale data on next start
    this.pitchStabilizer.reset();
  }

  private detect(): void {
    if (!this.isListening || !this.analyser || !this.buffer || !this.frequencyBuffer) {
      return;
    }

    // R119 — diagnostics: total cost of this detector callback (buffer read +
    // RMS + YIN pipeline) — attributed to hitch windows in the Shift+F9 report.
    const detectT0 = performance.now();

    // Guard against destroyed AudioContext — destroy() may set audioContext
    // to null while a currently executing rAF callback is still running detect().
    // Just return without scheduling — stop() has already set isListening=false.
    if (!this.audioContext) {
      return;
    }

    // R111 (user 9): multi-mic staggering — when the manager assigned a
    // stride > 1, skip every (stride-1)/stride frames entirely (no buffer
    // read, no RMS, no YIN). The next frame is always scheduled so the
    // phase pattern keeps cycling.
    if (this.frameStride > 1) {
      if (this.frameCounter % this.frameStride !== this.framePhase) {
        this.frameCounter++;
        if (this.isListening) {
          this.animationFrame = requestAnimationFrame(() => this.detect());
        }
        return;
      }
      this.frameCounter++;
    }

    // Guard: if AudioContext was suspended (e.g. Tauri window lost focus),
    // resume it — otherwise getFloatTimeDomainData returns all zeros.
    if (this.audioContext && this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    this.analyser.getFloatTimeDomainData(this.buffer as Float32Array<ArrayBuffer>);
    // R44: the frequency-domain read (getFloatFrequencyData) was only needed
    // by the deleted humming/singing classifier — skipping it saves a full FFT
    // spectrum copy per frame (~60 Hz per detector).

    const buf = this.buffer;
    const bufLen = buf.length;

    // Calculate volume (RMS) over the FULL window — stable meter reading
    // and the basis for the gate's RELEASE decision (sticky on purpose:
    // brief dips must not punch holes into held notes).
    let sum = 0;
    for (let i = 0; i < bufLen; i++) {
      sum += buf[i] * buf[i];
    }
    const rms = Math.sqrt(sum / bufLen);

    // ── R118: fast-attack RMS over the RECENT sub-window (≈21 ms @48 k) ──
    // The full 85 ms window fills with silence→signal progressively at a
    // note onset, so its RMS lags the attack by roughly half the window —
    // the gate opened 40–60 ms after the singer started, and the first
    // ticks of every note went unevaluated ("der Einsatz der Pitcherkennung
    // erfolgt zu spät"). The recent sub-window RMS reacts within ~21 ms;
    // it only powers the gate's OPEN decision.
    const fastLen = this.fastWindowLength;
    let fastSum = 0;
    for (let i = bufLen - fastLen; i < bufLen; i++) {
      fastSum += buf[i] * buf[i];
    }
    const fastRms = Math.sqrt(fastSum / fastLen);

    // Amplify RMS for volume display: raw RMS is typically 0.001–0.2 for singing,
    // so we multiply by 5 to map into a useful 0-1 range.
    const VOLUME_AMPLIFICATION = 5;
    const volume = Math.min(1, rms * VOLUME_AMPLIFICATION);
    const fastVolume = Math.min(1, fastRms * VOLUME_AMPLIFICATION);

    // ── R95/2 + R118: combined noise-gate + volume gate WITH hysteresis ──
    // Both legacy checks compared RMS against a hard threshold (noise gate
    // in dB, volume threshold in amplified units). Effectively the stricter
    // of the two applied — preserved here as max(). The hysteresis releases
    // at 0.6× the opening threshold (same factor as the companion's
    // close-range gate): once the gate is open, brief level dips (breaths,
    // vibrato, syllable onsets) no longer produce isolated null frames that
    // punched holes into held notes.
    // R118: asymmetric windows — OPEN on the fast recent RMS (note onsets
    // count immediately), CLOSE on the stable full-window RMS (sticky).
    // A stray transient opening the gate is harmless: YIN returns null for
    // a click and the scoring hold (350 ms) never sees a valid note.
    const GATE_RELEASE_FACTOR = 0.6;
    const noiseGateRms = this.config.noiseGateEnabled
      ? Math.pow(10, this.config.noiseGateThreshold / 20)
      : 0;
    const volumeGateRms = this.config.volumeThreshold / 5;
    const openThreshold = Math.max(noiseGateRms, volumeGateRms);
    const closeThreshold = openThreshold * GATE_RELEASE_FACTOR;
    if (this.gateOpen) {
      this.gateOpen = rms >= closeThreshold;
    } else {
      this.gateOpen = fastRms >= openThreshold;
    }

    if (!this.gateOpen) {
      this.onPitchDetected?.({
        frequency: null,
        note: null,
        rawNote: null,
        clarity: 0,
        volume,
      });
      // R118 — diagnostics: gate-closed frame (no analysis ran; the fast
      // RMS still tells us how loud the recent signal was).
      perfDiag.pushDetector({
        analysisMs: 0,
        gateOpen: false,
        volume,
        fastVolume,
        note: null,
        frequency: null,
        sampleRate: this.audioContext.sampleRate,
        dsRate: this.dsSampleRate,
        stride: this.frameStride,
      });
      perfDiag.span('mikroRahmen', performance.now() - detectT0);
      this.animationFrame = requestAnimationFrame(() => this.detect());
      return;
    }

    // ── R118: two-stage pitch analysis ──
    // Stage 1: YIN on the decimated window (same window DURATION, same YIN
    // threshold → same octave decisions as the full-rate version, ~30× less
    // arithmetic). Stage 2: refine the period at the ORIGINAL sample rate in
    // a ±6-tau window — full-rate sample precision, so the reported pitch is
    // exactly as accurate as the pre-R118 full sweep at every note height.
    // Fallbacks: no decimation configured (D=1, e.g. Bluetooth HFP 16 kHz)
    // → legacy single-stage full-rate YIN; refinement out of range →
    // coarse estimate (still within the decimated grid).
    const analysisStart = performance.now();
    const sampleRate = this.audioContext.sampleRate;
    let frequency: number | null;
    let clarityBuffer: Float32Array<ArrayBufferLike>;
    let clarityRate: number;

    if (this.decimationFactor > 1 && this.dsBuffer && this.dsYinBuffer && this.dsSampleRate) {
      this.decimateWindow();
      const coarse = yinPitchDetection(this.dsBuffer, this.dsYinBuffer, this.dsSampleRate, this.config.yinThreshold);
      // The ±10 % margin deliberately BYPASSES the strict frequency range
      // here: the decimated coarse grid quantizes to ~±0.3 % (e.g. a clean
      // 1046.5 Hz C6 read as 1048.7 Hz coarse) — rejecting at the coarse
      // stage would drop top-of-range notes the full-rate sweep always
      // accepted. The strict [minFrequency, maxFrequency] check below runs
      // on the REFINED full-rate result, which has identical precision to
      // the pre-R118 path.
      if (
        coarse !== null &&
        coarse >= this.config.minFrequency * 0.9 &&
        coarse <= this.config.maxFrequency * 1.1 &&
        this.refineScratch
      ) {
        frequency = refineTauAtFullRate(
          this.buffer as Float32Array<ArrayBuffer>,
          coarse,
          sampleRate,
          this.config.minFrequency,
          this.config.maxFrequency,
          this.refineScratch,
        ) ?? coarse;
      } else {
        frequency = null;
      }
      clarityBuffer = this.dsBuffer;
      clarityRate = this.dsSampleRate;
    } else {
      frequency = this.yinBuffer
        ? yinPitchDetection(this.buffer as Float32Array<ArrayBuffer>, this.yinBuffer, sampleRate, this.config.yinThreshold)
        : null;
      clarityBuffer = this.buffer as Float32Array<ArrayBuffer>;
      clarityRate = sampleRate;
    }
    const analysisMs = performance.now() - analysisStart;

    const detectedNote = (frequency !== null && frequency >= this.config.minFrequency && frequency <= this.config.maxFrequency)
      ? frequencyToMidi(frequency)
      : null;

    // R118 — feed the in-game performance overlay (F9). One push per frame
    // with the real gate state and the detected note. Zero allocation, cheap
    // EMA bookkeeping inside; no-ops when the overlay never ran.
    perfDiag.pushDetector({
      analysisMs,
      gateOpen: true, // we are past the gate-close return above
      volume,
      fastVolume,
      note: detectedNote,
      frequency,
      sampleRate,
      dsRate: this.dsSampleRate,
      stride: this.frameStride,
    });

    if (detectedNote !== null && frequency !== null) {
      const note = detectedNote;
      // Clarity on the (decimated) analysis buffer — identical meaning at a
      // fraction of the cost: autocorrelation at the detected period over
      // the same 85 ms of signal.
      const clarity = calculateClarity(clarityBuffer, frequency, clarityRate);

      // Pitch stability check
      const stablePitch = this.pitchStabilizer.process(note);

      // Always report the raw (un-stabilized) note for real-time visual display.
      // The stabilized `note` is used by scoring for accuracy;
      // `rawNote` provides a responsive, lag-free pitch indicator.
      const rawNote = note;

      if (stablePitch !== null) {
        this.onPitchDetected?.({
          frequency,
          note: stablePitch,
          rawNote,
          clarity,
          volume,
        });
      } else {
        // Still updating stability, use current pitch for both fields
        this.onPitchDetected?.({
          frequency,
          note,
          rawNote,
          clarity,
          volume,
        });
      }
    } else {
      this.onPitchDetected?.({
        frequency: null,
        note: null,
        rawNote: null,
        clarity: 0,
        volume,
      });
      // Reset stability on no pitch — but ONLY the history, the gate state
      // stays open (hysteresis above): a single YIN flicker must not slam
      // the gate shut on a clearly audible tone.
      this.pitchStabilizer.reset();
    }

    // Only schedule next frame if still listening — prevents infinite rAF chains
    // after stop()/destroy() is called during an active detect() cycle.
    perfDiag.span('mikroRahmen', performance.now() - detectT0);
    if (this.isListening) {
      this.animationFrame = requestAnimationFrame(() => this.detect());
    }
  }

  /** Return the current MediaStream so other components (e.g. audio effects)
   *  can reuse it without requesting a second getUserMedia(). */
  getMediaStream(): MediaStream | null {
    return this.mediaStream;
  }

  /** Return the existing AudioContext so other components (e.g. audio effects)
   *  can reuse it. Creating a second AudioContext on Tauri/WebView can steal
   *  audio focus from <audio>/<video> media elements, stopping playback. */
  getAudioContext(): AudioContext | null {
    return this.audioContext;
  }

  /** Synchronous cleanup — stops monitoring, releases tracks, nulls refs. Safe for beforeunload.
   *  Only stops MediaStream tracks if this detector owns the stream (i.e. it created
   *  it via getUserMedia). Shared streams (from initializeWithStream) are left untouched. */
  destroySync(): void {
    this.stop();
    if (this.mediaStream && this.ownsStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    } else {
      this.mediaStream = null;
    }
    if (this.audioContext) {
      try { this.audioContext.close(); } catch { /* already closed */ }
      this.audioContext = null;
    }
    this.analyser = null;
    this.buffer = null;
    this.frequencyBuffer = null;
    this.yinBuffer = null;
    this.dsBuffer = null;
    this.dsYinBuffer = null;
    this.dsSampleRate = null;
    this.dsFilterCoeffs = null;
    this.refineScratch = null;
  }

  async destroy(): Promise<void> {
    this.destroySync();
  }
}

// Singleton instance
let pitchDetectorInstance: PitchDetector | null = null;

export function getPitchDetector(): PitchDetector {
  if (!pitchDetectorInstance) {
    pitchDetectorInstance = new PitchDetector();
    registerCleanup('pitch-detector', () => {
      pitchDetectorInstance?.destroySync();
      pitchDetectorInstance = null;
    });
  }
  return pitchDetectorInstance;
}

// Function to reset the singleton (useful for testing or manual cleanup)
export async function resetPitchDetector(): Promise<void> {
  if (pitchDetectorInstance) {
    await pitchDetectorInstance.destroy();
    pitchDetectorInstance = null;
  }
}

/**
 * R44 (PTM-Spielerwechsel-Rucken): swap the singleton to an ALREADY-INITIALIZED
 * detector instance. Used by usePitchDetector.switchMicrophone for an
 * overlap-free mic change: the NEW detector opens its stream FIRST, then this
 * swap makes it the singleton, and only THEN the old instance is destroyed —
 * the audio device is never left in a closed/reopened gap (that gap was the
 * audible/visible jerk at every PTM player handoff on per-player mics).
 */
export function setPitchDetectorInstance(instance: PitchDetector): void {
  pitchDetectorInstance = instance;
  registerCleanup('pitch-detector', () => {
    pitchDetectorInstance?.destroySync();
    pitchDetectorInstance = null;
  });
}
