/**
 * R118 — lightweight in-game performance diagnostics.
 * R119 — hitch ATTRIBUTION (Stocken-Zuordnung): every rAF hitch >34 ms is
 * attributed to the instrumented operations that ran inside its time window
 * (perfDiag.span/mark calls across the game loops), plus a browser-side
 * long-task PerformanceObserver as an independent cross-check. The Shift+F9
 * report then names the top suspects instead of only counting hitches.
 *
 * Answers the recurring question "Kann ich dir mit irgendwelchen Daten
 * helfen?" with built-in tooling: while a game runs, this module samples the
 * real rAF frame cadence (any long main-thread task — React render, YIN
 * analysis, layout — delays EVERY rAF callback, so one sampler sees all
 * stutter) and the pitch detector's per-frame analysis metrics.
 *
 * UI: press Shift+F9 (or Ctrl+Shift+P) during ANY screen to toggle the
 * overlay (perf-diagnostics-overlay.tsx) with live counters and a
 * "Bericht kopieren" button that copies a compact text report to the
 * clipboard — paste it into the chat to give real-hardware measurements
 * instead of sandbox estimates.
 *
 * Cost model: ZERO when hidden except one timestamp read + ring-buffer write
 * per rAF frame (no allocation, no render). The overlay itself renders once
 * per React mount and then updates its text via direct DOM writes at 4 Hz.
 *
 * R119 attribution API (all no-ops before the overlay ever ran — the ring is
 * only written while sampling, and span/mark guard on sampling internally):
 *   perfDiag.span('spielLoop', 2.1)  — measured operation: END time = now,
 *                                      duration ms (recorded as one ring event)
 *   perfDiag.mark('zeilenWechsel')    — point-in-time event (counted in the
 *                                      window of any hitch it falls into)
 *   perfDiag.bump('socketPitch')     — pure frequency counter (no window
 *                                      correlation; for the report counters)
 *   perfDiag.setContext('Modus', v)  — context line in the report (mode,
 *                                      mic source, …)
 */

export interface PerfDiagDetectorSample {
  /** Wall-clock ms of the complete analysis block (RMS + decimate + YIN ×2). */
  analysisMs: number;
  /** Gate state after this frame's decision. */
  gateOpen: boolean;
  /** Full-window RMS × 5 (0–1, same scale as the volume meter). */
  volume: number;
  /** Recent sub-window RMS × 5 (fast-attack gate view). */
  fastVolume: number;
  /** Detected note (MIDI, float) or null. */
  note: number | null;
  /** Detected frequency in Hz or null. */
  frequency: number | null;
  /** AudioContext sample rate. */
  sampleRate: number;
  /** Decimated analysis rate (null when decimation is off / D=1). */
  dsRate: number | null;
  /** Frame stride (1 = every rAF frame). */
  stride: number;
}

/** One attribution label's aggregate over the sampling session. */
interface LabelAgg {
  /** Σ overlap ms of this label's spans inside hitch windows. */
  overlapMs: number;
  /** Hitch windows this label's spans overlapped. */
  spanHitches: number;
  /** Longest single span ms recorded for this label (session-wide). */
  maxSpanMs: number;
  /** Point events of this label inside hitch windows. */
  points: number;
  /** Total point events (session-wide). */
  pointTotal: number;
}

const RING_SIZE = 4096;
/** Hitch threshold for attribution — same as the report's ">34 ms" bucket. */
const ATTRIB_HITCH_MS = 34;

class PerfDiagnostics {
  // ── rAF cadence ring buffer ──
  private readonly deltas = new Float32Array(600);
  private deltaIdx = 0;
  private deltaCount = 0;
  private lastFrameAt = 0;

  // ── aggregate counters ──
  private framesTotal = 0;
  private frames20 = 0;   // < 20 ms  (clean on 60 Hz)
  private frames34 = 0;   // 20–34 ms (heavy but within 2× budget)
  private frames50 = 0;   // 34–50 ms (visible stutter)
  private framesBad = 0;  // ≥ 50 ms  (hard hitch)
  private maxDelta = 0;

  // ── detector metrics (latest + EMA) ──
  private detector: PerfDiagDetectorSample | null = null;
  private analysisEma = 0;
  private analysisMax = 0;
  private analysisCount = 0;
  private gateOpenCount = 0;

  // ── R119: attribution event ring ──
  // Each event: { t (end time), labelId, ms (0 = point event) }
  private readonly evT = new Float64Array(RING_SIZE);
  private readonly evLabel = new Int32Array(RING_SIZE);
  private readonly evMs = new Float32Array(RING_SIZE);
  private evHead = 0;      // next write position
  private evCount = 0;    // valid entries (≤ RING_SIZE)
  private readonly labelIds = new Map<string, number>();
  private readonly labelNames: string[] = [];
  private readonly aggs: LabelAgg[] = [];

  // ── R119: pure counters (frequencies) + context ──
  private readonly counters = new Map<string, number>();
  private readonly context = new Map<string, string>();

  // ── R119: browser long-task observer (independent cross-check) ──
  private longTaskCount = 0;
  private longTaskTotalMs = 0;
  private longTaskMaxMs = 0;
  private longTaskObserver: PerformanceObserver | null = null;

  // ── R121: GC hitch detection — the report's top UNATTRIBUTED suspect.
  // Every instrumented JS span measured ≤ 2 ms while ~2 hitches/s stayed,
  // i.e. the hitch time lives in work no span can see: React commit bursts,
  // style/layout/paint … or garbage-collection pauses. Chromium exposes
  // performance.memory (usedJSHeapSize updates alongside GC runs); a hitch
  // window across which the used heap DROPPED by ≥ 2 MB therefore had a
  // major GC sweep inside it. Reported as gcPause suspicion count + Σ ms
  // so the next Shift+F9 report can confirm or rule GC out. ──
  private lastHeapBytes = 0;
  private heapMaxBytes = 0;
  private gcHitchCount = 0;
  private gcHitchTotalMs = 0;

  /** Whether the rAF sampler is currently collecting (overlay mounted). */
  private sampling = false;
  private sessionStart = 0;
  private lastErrorText = '';

  startSampling(): void {
    if (this.sampling) return;
    this.sampling = true;
    this.lastFrameAt = 0;
    this.sessionStart = this.now();
    // R119: long-task observer — independent of our own rAF sampling, it
    // catches main-thread tasks ≥50 ms from ANY source (React commits, GC
    // attribution is limited, but the count/total/max cross-checks the rAF
    // hitch numbers).
    try {
      if (typeof PerformanceObserver !== 'undefined' &&
          typeof PerformanceObserver.supportedEntryTypes !== 'undefined' &&
          PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            this.longTaskCount++;
            this.longTaskTotalMs += entry.duration;
            if (entry.duration > this.longTaskMaxMs) this.longTaskMaxMs = entry.duration;
          }
        });
        obs.observe({ type: 'longtask', buffered: true } as PerformanceObserverInit);
        this.longTaskObserver = obs;
      }
    } catch {
      // Long-task observation unsupported — the rAF sampler still works.
    }
  }

  stopSampling(): void {
    this.sampling = false;
    if (this.longTaskObserver) {
      try { this.longTaskObserver.disconnect(); } catch { /* already gone */ }
      this.longTaskObserver = null;
    }
  }

  isSampling(): boolean {
    return this.sampling;
  }

  private now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  private labelId(label: string): number {
    let id = this.labelIds.get(label);
    if (id === undefined) {
      id = this.labelNames.length;
      this.labelNames.push(label);
      this.labelIds.set(label, id);
      this.aggs.push({ overlapMs: 0, spanHitches: 0, maxSpanMs: 0, points: 0, pointTotal: 0 });
    }
    return id;
  }

  /** R119 — record a MEASURED operation that just finished (duration in ms).
   *  Attributed to hitch windows by overlap. Cheap: map lookup + ring write.
   *  R120: zero-duration spans are stored as -1 (NOT 0) so they can never be
   *  mistaken for point events (mark) in the attribution — the previous 0ms
   *  mikroRahmen/scoring spans flooded the report's point list and buried
   *  the real marks (zeilenWechsel, notenMount, …). */
  span(label: string, ms: number): void {
    if (!this.sampling) return;
    const t = this.now();
    const id = this.labelId(label);
    this.evT[this.evHead] = t;
    this.evLabel[this.evHead] = id;
    this.evMs[this.evHead] = ms > 0 ? ms : -1;
    this.evHead = (this.evHead + 1) % RING_SIZE;
    if (this.evCount < RING_SIZE) this.evCount++;
    const agg = this.aggs[id];
    if (ms > agg.maxSpanMs) agg.maxSpanMs = ms;
  }

  /** R119 — record a point-in-time event (counted inside hitch windows). */
  mark(label: string): void {
    if (!this.sampling) return;
    const t = this.now();
    const id = this.labelId(label);
    this.evT[this.evHead] = t;
    this.evLabel[this.evHead] = id;
    this.evMs[this.evHead] = 0;
    this.evHead = (this.evHead + 1) % RING_SIZE;
    if (this.evCount < RING_SIZE) this.evCount++;
    this.aggs[id].pointTotal++;
  }

  /** R119 — pure frequency counter (no window correlation). */
  bump(label: string): void {
    this.counters.set(label, (this.counters.get(label) ?? 0) + 1);
  }

  /** R119 — context key/value shown in the report (mode, mic source, …). */
  setContext(key: string, value: string): void {
    this.context.set(key, value);
  }

  /**
   * Record one rAF tick. Called by the overlay's own rAF loop — measures the
   * true page-wide frame cadence (game loop, detector loop, React renders
   * all share the same main thread).
   */
  pushFrame(now: number): void {
    if (!this.sampling) return;
    if (this.lastFrameAt > 0) {
      const d = now - this.lastFrameAt;
      if (d > 0 && d < 10000) {
        this.deltas[this.deltaIdx] = d;
        this.deltaIdx = (this.deltaIdx + 1) % this.deltas.length;
        this.deltaCount = Math.min(this.deltaCount + 1, this.deltas.length);
        this.framesTotal++;
        if (d < 20) this.frames20++;
        else if (d < 34) this.frames34++;
        else if (d < 50) this.frames50++;
        else this.framesBad++;
        if (d > this.maxDelta) this.maxDelta = d;
        if (d > ATTRIB_HITCH_MS) this.attributeHitch(this.lastFrameAt, now, d);
        // R121: GC suspicion — heap sampled once per sampler frame
        // (Chromium-only performance.memory, fully guarded; ~µs read,
        // and the sampler only runs while the overlay is open). A hitch
        // window with a ≥ 2 MB heap DROP had a major GC sweep inside it.
        const heap = this.readHeap();
        if (heap > 0) {
          if (d > ATTRIB_HITCH_MS && this.lastHeapBytes > 0 && this.lastHeapBytes - heap > 2097152) {
            this.gcHitchCount++;
            this.gcHitchTotalMs += d;
            // Synthetic span covering the hitch window exactly — shows up
            // in the Stocken-Zuordnung as gcPause when GC is the (co-)culprit.
            this.span('gcPause', d);
          }
          this.lastHeapBytes = heap;
        }
      }
    }
    this.lastFrameAt = now;
  }

  /** R121 — usedJSHeapSize in bytes, 0 when performance.memory is absent
   * (Firefox/Safari) or the read throws. */
  private readHeap(): number {
    try {
      const mem = (performance as Performance & { memory?: { usedJSHeapSize?: number } }).memory;
      const v = mem?.usedJSHeapSize;
      if (typeof v === 'number' && v > 0) {
        if (v > this.heapMaxBytes) this.heapMaxBytes = v;
        return v;
      }
    } catch {
      // performance.memory unavailable — GC detection simply stays off.
    }
    return 0;
  }

  /** R119 — attribute one hitch window to the events that ran inside it. */
  private attributeHitch(winStart: number, winEnd: number, _delta: number): void {
    if (this.evCount === 0) return;
    // Walk the ring backwards from the newest entry while t >= winStart.
    let idx = (this.evHead - 1 + RING_SIZE) % RING_SIZE;
    let remaining = this.evCount;
    while (remaining-- > 0) {
      const t = this.evT[idx];
      if (t < winStart) break;
      const id = this.evLabel[idx];
      const ms = this.evMs[idx];
      const agg = this.aggs[id];
      if (ms > 0) {
        // Span: overlap of [t-ms, t] with [winStart, winEnd].
        const start = t - ms;
        const overlap = Math.min(t, winEnd) - Math.max(start, winStart);
        if (overlap > 0) {
          agg.overlapMs += overlap;
          agg.spanHitches++;
        }
      } else if (ms === 0) {
        // Real point event (perfDiag.mark) — R120: -1 spans are skipped.
        agg.points++;
      }
      idx = (idx - 1 + RING_SIZE) % RING_SIZE;
    }
  }

  /** Record one analyzed detector frame. */
  pushDetector(sample: PerfDiagDetectorSample): void {
    this.detector = sample;
    this.analysisEma = this.analysisEma === 0
      ? sample.analysisMs
      : this.analysisEma * 0.95 + sample.analysisMs * 0.05;
    if (sample.analysisMs > this.analysisMax) this.analysisMax = sample.analysisMs;
    this.analysisCount++;
    if (sample.gateOpen) this.gateOpenCount++;
  }

  /** Non-fatal error text (e.g. a caught exception) — appears in the report. */
  setError(text: string): void {
    this.lastErrorText = text.slice(0, 300);
  }

  reset(): void {
    this.deltaIdx = 0;
    this.deltaCount = 0;
    this.lastFrameAt = 0;
    this.framesTotal = 0;
    this.frames20 = 0;
    this.frames34 = 0;
    this.frames50 = 0;
    this.framesBad = 0;
    this.maxDelta = 0;
    this.detector = null;
    this.analysisEma = 0;
    this.analysisMax = 0;
    this.analysisCount = 0;
    this.gateOpenCount = 0;
    this.lastErrorText = '';
    this.evHead = 0;
    this.evCount = 0;
    for (const agg of this.aggs) {
      agg.overlapMs = 0;
      agg.spanHitches = 0;
      agg.maxSpanMs = 0;
      agg.points = 0;
      agg.pointTotal = 0;
    }
    this.counters.clear();
    this.context.clear();
    this.longTaskCount = 0;
    this.longTaskTotalMs = 0;
    this.longTaskMaxMs = 0;
    this.lastHeapBytes = 0;
    this.heapMaxBytes = 0;
    this.gcHitchCount = 0;
    this.gcHitchTotalMs = 0;
    this.sessionStart = this.now();
  }

  /** p-quantile of the recorded frame deltas (ms). */
  private quantile(q: number): number {
    if (this.deltaCount === 0) return 0;
    const arr = Array.prototype.slice.call(this.deltas, 0, this.deltaCount) as number[];
    arr.sort((a, b) => a - b);
    const pos = Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * q)));
    return arr[pos];
  }

  /** R119 — top attribution line for hitches: spans by Σ overlap, points by
   *  count. Empty when no hitch occurred or nothing was instrumented. */
  private getAttributionLines(): string[] {
    const lines: string[] = [];
    if (this.frames50 + this.framesBad > 0) {
      const spanLabels: Array<{ name: string; overlapMs: number; hitches: number; maxMs: number }> = [];
      const pointLabels: Array<{ name: string; points: number }> = [];
      for (let i = 0; i < this.labelNames.length; i++) {
        const agg = this.aggs[i];
        if (agg.spanHitches > 0) {
          spanLabels.push({ name: this.labelNames[i], overlapMs: agg.overlapMs, hitches: agg.spanHitches, maxMs: agg.maxSpanMs });
        }
        if (agg.points > 0) {
          pointLabels.push({ name: this.labelNames[i], points: agg.points });
        }
      }
      spanLabels.sort((a, b) => b.overlapMs - a.overlapMs);
      pointLabels.sort((a, b) => b.points - a.points);
      const fmtMs = (ms: number) => ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
      const parts: string[] = [];
      for (const s of spanLabels.slice(0, 3)) {
        parts.push(`${s.name} Σ${fmtMs(s.overlapMs)} in ${s.hitches} Stockern (max ${Math.round(s.maxMs)} ms)`);
      }
      for (const p of pointLabels.slice(0, 4)) {
        parts.push(`${p.name} ${p.points}×`);
      }
      lines.push(parts.length > 0 ? `Stocken-Zuordnung: ${parts.join(' · ')}` : 'Stocken-Zuordnung: keine Treffer (uninstrumentierte Last — vermutlich React/GC)');
    }
    if (this.longTaskCount > 0) {
      lines.push(`Browser-Longtasks: ${this.longTaskCount}× (Σ ${(this.longTaskTotalMs / 1000).toFixed(1)} s, max ${Math.round(this.longTaskMaxMs)} ms)`);
    }
    // R121: GC suspicion + heap context — named separately from the span
    // attribution because the heap-drop heuristic is a strong hint, not a
    // measurement of the pause itself.
    if (this.gcHitchCount > 0) {
      lines.push(`GC-Verdacht: ${this.gcHitchCount} Stocker mit ≥2 MB Heap-Rückgang (Σ ${(this.gcHitchTotalMs / 1000).toFixed(1)} s)`);
    }
    if (this.heapMaxBytes > 0) {
      lines.push(`Heap: ${Math.round(this.lastHeapBytes / 1048576)} MB genutzt / max ${Math.round(this.heapMaxBytes / 1048576)} MB`);
    }
    return lines;
  }

  /** R119 — counters + context line (push/pull frequencies, mode, mic). */
  private getCounterLines(): string[] {
    const lines: string[] = [];
    if (this.counters.size > 0) {
      const parts: string[] = [];
      for (const [k, v] of this.counters) {
        if (v > 0) parts.push(`${k} ${v}×`);
      }
      if (parts.length > 0) lines.push(`Zähler: ${parts.join(' · ')}`);
    }
    if (this.context.size > 0) {
      const parts: string[] = [];
      for (const [k, v] of this.context) parts.push(`${k}: ${v}`);
      lines.push(`Kontext: ${parts.join(' · ')}`);
    }
    return lines;
  }

  /** Compact live snapshot for the overlay (single HTML-string update). */
  getLiveLines(): string[] {
    const secs = this.framesTotal > 0 ? this.framesTotal / 60 : 0;
    const pct = (n: number) => (this.framesTotal > 0 ? ((n / this.framesTotal) * 100).toFixed(1) : '0.0');
    const lines: string[] = [];
    lines.push(`Frames: ${this.framesTotal} (~${secs.toFixed(1)} s) | Ø ${(1000 / Math.max(16.7, this.quantile(0.5))).toFixed(0)} FPS`);
    lines.push(`Frame-Zeit: p50 ${this.quantile(0.5).toFixed(1)} ms | p95 ${this.quantile(0.95).toFixed(1)} ms | max ${this.maxDelta.toFixed(0)} ms`);
    lines.push(`Stocken: >34 ms ${pct(this.frames50 + this.framesBad)} % | >50 ms ${pct(this.framesBad)} % (${this.framesBad} Frames)`);
    lines.push(...this.getAttributionLines());
    const det = this.detector;
    if (det && this.analysisCount > 0) {
      lines.push(
        `Pitch: Analyse Ø ${this.analysisEma.toFixed(2)} ms / max ${this.analysisMax.toFixed(2)} ms` +
        ` | ${(det.sampleRate / 1000).toFixed(1)} kHz${det.dsRate ? ` → ${(det.dsRate / 1000).toFixed(1)} kHz` : ''}` +
        ` | Stride ${det.stride}`
      );
      lines.push(
        `Gate: ${this.analysisCount > 0 ? ((this.gateOpenCount / this.analysisCount) * 100).toFixed(0) : 0} % offen` +
        ` | Vol ${det.volume.toFixed(2)} (schnell ${det.fastVolume.toFixed(2)})` +
        ` | Ton ${det.note !== null ? `${det.frequency !== null ? det.frequency.toFixed(1) + ' Hz / ' : ''}MIDI ${det.note.toFixed(1)}` : '—'}`
      );
    } else {
      lines.push('Pitch: kein Detektor aktiv (kein Mikro offen)');
    }
    lines.push(...this.getCounterLines());
    if (this.lastErrorText) lines.push(`Fehler: ${this.lastErrorText}`);
    return lines;
  }

  /** Full report for the clipboard / chat. */
  getReport(): string {
    const lines = this.getLiveLines();
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
    const dpr = typeof window !== 'undefined' ? `${window.devicePixelRatio} @ ${window.screen.width}×${window.screen.height}` : 'unknown';
    return [
      '=== AfterTen Performance-Bericht (Shift+F9) ===',
      ...lines,
      `Analyse-Frames: ${this.analysisCount}${this.analysisCount > 0 ? ` | Gate offen: ${this.gateOpenCount}` : ''}`,
      `Screen: ${dpr}`,
      `UA: ${ua}`,
    ].join('\n');
  }
}

export const perfDiag = new PerfDiagnostics();
