'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState } from '@/components/screens/mobile/mobile-types';
import { PitchStabilizer } from '@/lib/audio/pitch-smoothing';

// ===================== 6.2 — PHONE-SIDE BR SCORING =====================
//
// Battle Royale companions used to stream raw pitch frames to the desktop,
// which scored them centrally (200 ms polling + 350 ms hold → 0.5–1 s of
// perceived latency, plus a per-tick HTTP pull per phone). The scoring now
// runs LOCALLY on the phone:
//
//   desktop (round start) ──POST br-round-notes──► server (mutableState)
//   phone  ──GET brnotes────────────────────────► notes + anchor + rates
//   phone  ──GET servertime (~10 s)─────────────► desktop clock offset
//   phone  ◄──brGameData (2 s master sync)─────── re-anchor (drift/pause)
//   phone  scores every pitch frame from use-mobile-pitch-detection
//   phone  ──socket 'br_score' (~200 ms) / HTTP POST (~1 s fallback)──►
//   server ──'br-score' push / GET brscores──► desktop SETS the absolute
//
// The pushed score is ABSOLUTE (idempotent against dropped/duplicated
// packets) and tagged with the roundKey — the desktop rejects anything that
// doesn't match the current round.
//
// R125 — SCORING PARITY (user report: main-app mics rated the same singing
// noticeably higher than companions): the phone's evaluator is now an EXACT
// mirror of the desktop's mic-scoring loop (use-battle-royale-game.ts), tick
// by tick, gate by gate:
//
//   DESKTOP loop                          PHONE (this hook)
//   ──────────────────────────────────    ─────────────────────────────────
//   tick fires on the first rAF with      tick fires on the first frame with
//   ≥ 50 ms since the last tick, at       ≥ 50 ms since the last tick, at
//   that frame's audio time (ONE per      that frame's songPos (ONE per
//   rAF, never a burst)                    frame, never a burst)
//   stabilized note (PitchStabilizer)      same PitchStabilizer, same frame
//                                        count per difficulty (2/2/4)
//   pitch hold: last valid note, age      same hold: lastValidRef, volume
//   ≤ 350 ms AND volume ≥ 0.04            ≥ 0.04, age ≤ 350 ms, anchored at
//                                        the tick (never re-anchored by a
//                                        bridged tick)
//   null pitch (no hold) → tick skipped   same (no tick evaluation)
//   closest active note (chords)          same overlap scan, closest pitch
//   evaluateTick: octave-wrapped diff      same relativeDiff + tolerance
//   hit → max(1, round(acc × ppt))         same floor + rounding, golden
//                                        pool via goldenPointsPerMs × 50
//
// What this REPLACES (the pre-R125 phone path): per-frame dt-accumulation
// (rate × dt × accuracy) with a 200 ms credit bridge. That bridge credited
// wrong-pitch and silent time whenever a hit frame followed within 200 ms
// (the R124-5 clamp only stopped pre-note credit), while capping true
// detector dropout bridging at 200 ms — the desktop holds 350 ms at the
// STABILIZED pitch and floors every hit tick at 1 point. The old path also
// scored RAW (unstabilized) notes, so detector jitter cost accuracy the
// desktop never pays. Net effect of the old asymmetries: whichever side's
// detector flickered less (in the user's test: the desktop mics)
// systematically scored higher for identical singing. The tick rewrite
// removes every evaluator asymmetry — what remains different is purely
// hardware/transport (phone close-range gate vs desktop noise gate,
// clock-sync vs audio.currentTime, mic quality).

/** Post-gate pitch frame as tapped from use-mobile-pitch-detection (6.2). */
export interface BrPitchFrame {
  frequency: number | null;
  note: number | null;
  clarity: number;
  volume: number;
}

interface UseMobileBrScoringParams {
  clientId: string | null;
  gameState: GameState;
  /** This phone's profile id — BR player ids ARE profile ids. */
  profileId: string | null;
  /** Socket push path from useMobileConnection (returns false → HTTP fallback). */
  sendBrScore: (payload: { roundKey: string; score: number; hitRate: number }) => boolean;
  /** Sink ref — the hook installs its frame handler there; the caller wires
   *  the ref into useMobilePitchDetection's onPitchFrame tap. */
  frameSinkRef: React.MutableRefObject<((frame: BrPitchFrame) => void) | null>;
}

interface UseMobileBrScoringReturn {
  /** Round points accumulated locally (display; the desktop score is authoritative). */
  score: number;
  /** Hit ticks / evaluated ticks of the current round (0–1). */
  hitRate: number;
  /** True while the latest evaluated tick matched the active note. */
  onPitch: boolean;
  /** Whether local scoring currently runs for THIS phone. */
  active: boolean;
  /** 6.4: the loaded round notes ([startMs, durationMs, pitch, golden?]) —
   *  feeds the phone-side mini note stream (empty until the fetch lands). */
  roundNotes: BrNoteTuple[];
  /** 6.4: stable callback — the DESKTOP-timeline song position in ms (or
   *  null while unanchored). The note-stream component polls this with its
   *  own rAF cadence instead of a per-frame React state. */
  getSongPos: () => number | null;
  /** R122: stable callback → live visual state (per-note hit fill + pitch
   *  trail) for the mini note stream — same frame path as the scoring. */
  getNoteVisuals: () => BrNoteVisuals;
}

/** Note tuple as delivered by GET brnotes: [startMs, durationMs, pitch, flags]. */
export type BrNoteTuple = [number, number, number, number?];

/** R122: Visual-State für den Mini-Notenstream — live aus dem Frame-Handler
 *  (rAF-Kadenz, volle Präzision statt des ~20-Hz-React-Staates currentPitch).
 *  Wird von BrNoteStream während seines eigenen 66-ms-Tickers gelesen —
 *  mutierbares Objekt mit stabiler Identität (bewusst KEIN React-State). */
export interface BrNoteVisuals {
  /** Getroffene Gesangs-Dauer je Note (ms), index-gleich zu roundNotes.
   *  Basis für die Singstar-artige Einfärbung: fill[i]/duration[i] = Anteil. */
  fill: Float32Array | null;
  /** Gesangslinie: {t, midi|null} — geringelte Pitch-Samples in rAF-Kadenz
   *  (null = Stille/Gate zu → Linienunterbrechung). Neueste hinten. */
  trail: Array<{ t: number; midi: number | null }>;
  /** Wanduhr des letzten Frames — Frische-Check (Mikro aus → Linie nicht
   *  einfrieren, sondern ausblenden). */
  lastFrameAt: number;
}

/** Clock-sync recalibration cadence while BR-active (spec: ~10 s). */
const CLOCK_CALIBRATION_MS = 10_000;
/** Score push cadence over the socket (spec: ~200 ms when changed). */
const PUSH_INTERVAL_MS = 200;
/** HTTP fallback cadence while the socket is down (spec: ~1 s). */
const HTTP_PUSH_INTERVAL_MS = 1000;
/** Retry cadence for the brnotes fetch when the server lags the desktop's
 *  roundKey push (the br-round-notes POST is still in flight) or the fetch
 *  itself failed — without it the phone would score a WHOLE round against
 *  the previous round's notes. */
const NOTES_RETRY_MS = 500;
/** Bounded retry window: 20 × 500 ms = 10 s covers a slow POST + the 2 s
 *  master-sync granularity; after that the server state wins (best-effort). */
const MAX_NOTES_ATTEMPTS = 20;
/** R125: virtual scoring tick cadence — identical to the desktop BR loop's
 *  TICK_INTERVAL (50 ms). A tick fires on the first frame that arrives
 *  ≥ 50 ms after the last fired tick, evaluated AT that frame's position —
 *  the exact rule of the desktop's rAF loop (lastTickTime = the firing
 *  frame's timestamp; at most ONE tick per frame; never a catch-up burst). */
const TICK_MS = 50;
/** R125: pitch-hold window — identical to the desktop's PITCH_HOLD_MS. A
 *  null-pitch frame (detector dropout, gated frame) keeps the last VALID
 *  note scoring for up to 350 ms while the signal stays audible. */
const PITCH_HOLD_MS = 350;
/** R125: pitch-hold volume floor — identical to the desktop's
 *  PITCH_HOLD_MIN_VOLUME (both sides use the same min(1, rms·5) scale). */
const PITCH_HOLD_MIN_VOLUME = 0.04;
/** R125: backwards-jump reset — a songPos that jumps BACK more than this
 *  below the last fired tick (round/snippet change → new timeline) fires
 *  the next tick immediately, mirroring the desktop's stale-lastTickTime
 *  immediate fire after a round transition. Small re-anchor corrections
 *  (±30 ms) self-heal: the next tick simply waits until 50 ms elapse. */
const BACK_JUMP_RESET_MS = 300;
/** UI state sync cadence (score card + hit indicator re-render). */
const UI_SYNC_MS = 200;
/** How far the active-note scan walks back over overlapping notes (chords). */
const OVERLAP_SCAN = 8;

/** Octave-wrapped semitone distance (same math as the desktop's
 *  getRelativePitchDiff — a wrapped 11 semitones counts as 1). */
function relativeDiff(a: number, b: number): number {
  let diff = Math.abs(a - b) % 12;
  if (diff > 6) diff = 12 - diff;
  return diff;
}

/**
 * R125: stabilizer frame count per difficulty — mirrors the desktop
 * detector's DIFFICULTY_PITCH_CONFIGS.pitchStabilityFrames (easy 2, medium
 * 2, hard 4). The scoring payload carries the difficulty's pitch tolerance
 * (easy 3 / medium 2 / hard 1 semitones) — mapped back here.
 */
function stabilityFramesForTolerance(tolerance: number): number {
  return tolerance <= 1 ? 4 : 2;
}

/** Latest song-position anchor (round start or the fresher 2 s re-anchor). */
interface BrAnchor {
  roundKey: string;
  currentAudioMs: number;
  currentClock: number;
}

export function useMobileBrScoring({
  clientId,
  gameState,
  profileId,
  sendBrScore,
  frameSinkRef,
}: UseMobileBrScoringParams): UseMobileBrScoringReturn {
  const br = gameState.brGameData;
  const me = useMemo(
    () => (profileId && br?.players ? br.players.find(p => p.id === profileId) : undefined),
    [profileId, br],
  );
  // Local scoring runs ONLY while this phone's profile is an ACTIVE
  // (non-eliminated) COMPANION player in a playing round. Mic players are
  // scored by the desktop; eliminated companions lost their spot.
  const active = !!br && br.status === 'playing' && !!me && !me.eliminated && me.playerType === 'companion';

  // ── Mutable scoring state (no re-renders at frame rate) ──
  const notesRef = useRef<BrNoteTuple[]>([]);
  const scoringRef = useRef<{ pointsPerMs: number; goldenPointsPerMs: number; tolerance: number } | null>(null);
  const anchorRef = useRef<BrAnchor | null>(null);
  const clockOffsetRef = useRef(0);
  const roundKeyRef = useRef<string | null>(null);
  /** Round number the current accumulation belongs to — a medley snippet
   *  change (new roundKey, SAME roundNumber) keeps the score accumulating
   *  within the round; a roundNumber change resets it. */
  const roundNumRef = useRef<number | null>(null);
  const scoreRef = useRef(0);
  const evaluatedTicksRef = useRef(0);
  const hitTicksRef = useRef(0);
  const onPitchRef = useRef(false);
  const lastPushedScoreRef = useRef(-1);
  // ── R125: desktop-parity tick state ──
  /** Position (desktop timeline) of the last FIRED tick — null until the
   *  first scored frame. The next tick fires on the first frame ≥ 50 ms
   *  after this position (the desktop's lastTickTime rule). */
  const lastTickPosRef = useRef<number | null>(null);
  /** Last VALID (stabilized) sung note + position — the hold-bridge source,
   *  exactly like the desktop's lastValidPitchRef. */
  const lastValidRef = useRef<{ note: number; at: number } | null>(null);
  /** PitchStabilizer over raw frames — the desktop detector applies the
   *  same smoothing before its note is scored. */
  const stabilizerRef = useRef<PitchStabilizer | null>(null);

  // ── R122: mutable visual store (per-note hit fill + pitch trail) ──
  // Mutated by the frame handler at rAF cadence; read by BrNoteStream via
  // getNoteVisuals() during its own 66-ms ticker — no React state churn.
  const visualsRef = useRef<BrNoteVisuals>({ fill: null, trail: [], lastFrameAt: 0 });

  // ── Display state (throttled ~5 Hz) ──
  const [score, setScore] = useState(0);
  const [hitRate, setHitRate] = useState(0);
  const [onPitch, setOnPitch] = useState(false);
  // 6.4: notes as React state for the mini note stream (set once per round —
  // cheap; the stream component re-renders on its own position ticker).
  const [roundNotes, setRoundNotes] = useState<BrNoteTuple[]>([]);

  const activeRef = useRef(active);
  // R136: mirror sync after commit (react-hooks/refs) — reader is the
  // score-push effect (event-time).
  useEffect(() => {
    activeRef.current = active;
  });
  /** Latest desktop-known score of THIS player (brGameData) — seeds the
   *  local accumulator after a mid-round (re)activation so a phone reload
   *  doesn't wipe the player's already-pushed points. */
  const meScoreRef = useRef(0);
  // R136: mirror sync after commit (react-hooks/refs) — reader is the
  // round-key switch effect (event-time).
  useEffect(() => {
    meScoreRef.current = me?.score ?? 0;
  });
  /** Latest roundKey the master sync delivered (2 s cadence) — the notes
   *  fetch retries while the SERVER's stored round lags behind it (the
   *  desktop's br-round-notes POST may still be in flight). */
  const brRoundKeyRef = useRef<string | null>(null);
  // R136: mirror sync after commit (react-hooks/refs) — reader is the
  // round-key switch effect (event-time).
  useEffect(() => {
    brRoundKeyRef.current = br?.roundKey ?? null;
  });

  // ── Reset the accumulation (round change; also on (re)activation so a
  // rejoining phone doesn't carry a stale local total into a fresh round). ──
  const resetAccumulation = useCallback(() => {
    scoreRef.current = 0;
    evaluatedTicksRef.current = 0;
    hitTicksRef.current = 0;
    onPitchRef.current = false;
    lastPushedScoreRef.current = -1;
    // R125: fresh tick state + hold for the new round.
    lastTickPosRef.current = null;
    lastValidRef.current = null;
    stabilizerRef.current?.reset();
    setScore(0);
    setHitRate(0);
    setOnPitch(false);
  }, []);

  // ── Clock calibration (NTP-style single-shot): offset = serverNow − (t0+t1)/2 ──
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const calibrate = async () => {
      try {
        const t0 = Date.now();
        const res = await fetch('/api/mobile?action=servertime');
        const t1 = Date.now();
        if (stopped || !res.ok) return;
        const data = await res.json();
        if (stopped || typeof data?.now !== 'number') return;
        clockOffsetRef.current = data.now - (t0 + t1) / 2;
      } catch {
        // Keep the previous offset — the next calibration retries.
      }
    };
    void calibrate();
    const iv = setInterval(() => { void calibrate(); }, CLOCK_CALIBRATION_MS);
    return () => {
      stopped = true;
      clearInterval(iv);
    };
  }, [active]);

  // ── Notes fetch: on (re)activation and whenever the round signal changes ──
  // The signal covers both a new roundKey (round AND medley snippet) and a
  // roundNumber change (desktop may push the number before the key lands).
  // React-Compiler: das Zurücksetzen der roundNotes beim Verlassen der Runde
  // läuft als adjust-during-render (kein synchrones setState im Effect-Body);
  // die Ref-Resets bleiben im Effect (externes System).
  const [prevScoringActive, setPrevScoringActive] = useState(active);
  if (active !== prevScoringActive) {
    setPrevScoringActive(active);
    if (!active) setRoundNotes([]);
  }
  const roundSignal = `${br?.roundKey ?? ''}#${br?.roundNumber ?? 0}`;
  useEffect(() => {
    if (!active) {
      // Leaving the round: drop notes/anchor so stray frames can't score.
      notesRef.current = [];
      scoringRef.current = null;
      anchorRef.current = null;
      roundKeyRef.current = null;
      roundNumRef.current = null;
      visualsRef.current.fill = null;
      visualsRef.current.trail = [];
      // resetAccumulation schreibt auch State (setScore/setHitRate/setOnPitch)
      // — im Microtask, damit der Effect-Body frei von synchronem setState
      // bleibt (react-hooks/set-state-in-effect). Die Ref-Resets oben laufen
      // synchron (Schutz vor Stray-Frames, die ohnehin erst im nächsten
      // Macrotask eintreffen können).
      void Promise.resolve().then(() => resetAccumulation());
      return;
    }
    let stopped = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const fetchNotes = async (attempt: number): Promise<void> => {
      try {
        const res = await fetch('/api/mobile?action=brnotes');
        if (stopped) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (stopped || !data?.ok || typeof data.roundKey !== 'string' || !data.roundKey) {
          throw new Error('bad payload');
        }
        // Server lags the desktop's roundKey push (br-round-notes POST still
        // in flight): retry shortly instead of scoring this round against
        // the PREVIOUS round's notes. Once the attempts run out, the server
        // state wins (best-effort — the desktop rejects mismatched pushes
        // via the roundKey anyway).
        const desired = brRoundKeyRef.current;
        if (desired && data.roundKey !== desired && attempt < MAX_NOTES_ATTEMPTS) {
          retryTimer = setTimeout(() => { void fetchNotes(attempt + 1); }, NOTES_RETRY_MS);
          return;
        }
        // Only load when the server's round is NEWER than what we have.
        if (data.roundKey === roundKeyRef.current) return;
        const notes = Array.isArray(data.notes)
          ? (data.notes as BrNoteTuple[]).filter(
              n => Array.isArray(n) && n.length >= 3 && Number.isFinite(n[0]) && Number.isFinite(n[1]) && Number.isFinite(n[2]),
            )
          : [];
        // Medley snippet change: same roundNumber → keep the accumulated
        // score; a new roundNumber → fresh round, reset to 0.
        const nextRoundNum = br?.roundNumber ?? null;
        if (roundNumRef.current !== null && nextRoundNum !== null && nextRoundNum !== roundNumRef.current) {
          resetAccumulation();
        }
        if (roundNumRef.current === null) {
          // First load after (re)activation — start from the desktop's current
          // score for this player (mid-round rejoin keeps its points).
          resetAccumulation();
          scoreRef.current = Math.max(0, meScoreRef.current);
          setScore(scoreRef.current);
        }
        roundNumRef.current = nextRoundNum;
        roundKeyRef.current = data.roundKey;
        notesRef.current = notes;
        setRoundNotes(notes);
        // R125: fresh tick state for the new timeline (snippet changes reset
        // the audio position; the backwards-jump guard in the frame handler
        // would catch it too, but starting clean is deterministic).
        lastTickPosRef.current = null;
        // R122: fresh per-note fill buffer + pitch trail for the round.
        visualsRef.current.fill = new Float32Array(notes.length);
        visualsRef.current.trail = [];
        const sc = data.scoring as { pointsPerMs?: number; goldenPointsPerMs?: number; tolerance?: number } | null;
        scoringRef.current = sc && typeof sc.pointsPerMs === 'number' && sc.pointsPerMs > 0
          ? {
              pointsPerMs: sc.pointsPerMs,
              goldenPointsPerMs: typeof sc.goldenPointsPerMs === 'number' && sc.goldenPointsPerMs > 0 ? sc.goldenPointsPerMs : sc.pointsPerMs,
              tolerance: typeof sc.tolerance === 'number' && sc.tolerance > 0 ? sc.tolerance : 1,
            }
          : null;
        anchorRef.current = {
          roundKey: data.roundKey,
          currentAudioMs: typeof data.startAudioMs === 'number' ? data.startAudioMs : 0,
          currentClock: typeof data.roundStartClock === 'number' ? data.roundStartClock : Date.now(),
        };
      } catch {
        // Fetch failed (network glitch / server restart) — retry bounded
        // instead of waiting for a signal change that may never come.
        if (!stopped && attempt < MAX_NOTES_ATTEMPTS) {
          retryTimer = setTimeout(() => { void fetchNotes(attempt + 1); }, NOTES_RETRY_MS);
        }
      }
    };
    void fetchNotes(0);
    return () => {
      stopped = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- brGameData identity changes every 2 s push; the SIGNAL gate handles change detection
  }, [active, roundSignal, resetAccumulation]);

  // ── Re-anchor on every fresh brGameData (drift + pause correction) ──
  useEffect(() => {
    if (!active || !br?.roundKey) return;
    if (br.roundKey !== roundKeyRef.current) return; // stale until the notes load
    anchorRef.current = {
      roundKey: br.roundKey,
      currentAudioMs: typeof br.currentAudioMs === 'number' ? br.currentAudioMs : 0,
      currentClock: typeof br.currentClock === 'number' ? br.currentClock : Date.now(),
    };
  }, [active, br]);

  // ── Frame handler: installed into the sink ref, called at rAF cadence ──
  // Runs INSIDE use-mobile-pitch-detection's detection loop — no second
  // AudioContext, no duplicated YIN work.
  //
  // R125: frames fire virtual 50 ms scoring ticks with the DESKTOP loop's
  // exact rule (first frame ≥ 50 ms after the last tick, evaluated at that
  // frame's position): stabilized pitch (else 350 ms hold while audible),
  // closest active note at the tick, octave-wrapped tolerance check, and
  // max(1, round(accuracy × pointsPerTick)) on a hit. No credit is ever
  // bridged across ticks — the pre-R125 dt-accumulation (including its
  // 200 ms bracket credit over wrong-pitch/silent frames) is gone.
  const handleFrame = useCallback((frame: BrPitchFrame) => {
    if (!activeRef.current) return;
    const notes = notesRef.current;
    const scoring = scoringRef.current;
    const anchor = anchorRef.current;
    if (!scoring || !anchor || notes.length === 0) return;

    // Song position on the DESKTOP's audio timeline.
    const desktopNow = Date.now() + clockOffsetRef.current;
    const songPos = anchor.currentAudioMs + (desktopNow - anchor.currentClock);

    // R122: Gesangslinien-Sample JEDESMAL aufzeichnen (auch zwischen Noten /
    // bei Stille — midi null → Linienunterbrechung). Ringpuffer nach Größe
    // (96 Samples ≈ 1,5–3 s; der Stream zeichnet nur die letzten 750 ms).
    const visuals = visualsRef.current;
    visuals.lastFrameAt = Date.now();
    visuals.trail.push({ t: songPos, midi: frame.note ?? null });
    if (visuals.trail.length > 96) visuals.trail.splice(0, visuals.trail.length - 96);

    // ── Stabilized scoring pitch — the desktop detector feeds the SAME
    // smoothing (PitchStabilizer: N consecutive frames within 1 semitone,
    // else the last stable pitch) into its scoring loop. Raw frames keep
    // jitter that the desktop side never scores. ──
    let sung: number | null = null;
    if (frame.note != null) {
      const stab = stabilizerRef.current
        ?? (stabilizerRef.current = new PitchStabilizer(stabilityFramesForTolerance(scoring.tolerance)));
      const stable = stab.process(frame.note);
      sung = stable ?? frame.note; // not-enough-frames-yet → raw (desktop does the same)
    } else {
      // Null frame resets the stabilizer history (detector/gate dropout) —
      // the desktop detector resets on no-pitch too.
      stabilizerRef.current?.reset();
    }

    // ── Virtual tick firing — the desktop's exact rule: at most ONE tick per
    // frame, fired when ≥ 50 ms have elapsed since the last fired tick,
    // EVALUATED AT THIS FRAME'S POSITION (the desktop reads
    // currentAudioTime at the firing rAF and the newest detector frame —
    // both belong to that same frame). No catch-up bursts: a paused or
    // jumped timeline simply re-anchors at the next firing frame. ──
    const lastTickPos = lastTickPosRef.current;
    const fireTick =
      lastTickPos == null ||
      songPos >= lastTickPos + TICK_MS ||
      songPos < lastTickPos - BACK_JUMP_RESET_MS;

    if (fireTick) {
      lastTickPosRef.current = songPos;
      // Effective sung pitch at the tick: this frame's stabilized value,
      // else the 350 ms hold (only while audible — real silence breaks it).
      let tickPitch = sung;
      if (tickPitch == null) {
        const lastValid = lastValidRef.current;
        const age = lastValid ? songPos - lastValid.at : -1;
        if (lastValid && frame.volume >= PITCH_HOLD_MIN_VOLUME && age >= 0 && age <= PITCH_HOLD_MS) {
          tickPitch = lastValid.note; // bridge the dropout (desktop parity)
        }
      }
      if (tickPitch != null) {
        // Binary search: rightmost note with startMs <= tick time.
        let lo = 0;
        let hi = notes.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (notes[mid][0] <= songPos) lo = mid + 1; else hi = mid;
        }
        // Walk back over overlapping notes (chords) and pick the closest pitch.
        let activeNote: BrNoteTuple | null = null;
        let activeNoteIdx = -1;
        let bestDist = Infinity;
        for (let i = Math.max(0, lo - OVERLAP_SCAN); i < lo; i++) {
          const n = notes[i];
          if (songPos >= n[0] && songPos < n[0] + n[1]) {
            const dist = Math.abs(tickPitch - n[2]);
            if (dist < bestDist) { bestDist = dist; activeNote = n; activeNoteIdx = i; }
          }
        }

        if (activeNote) {
          // Fresh raw pitch on an active-note tick anchors the hold AT THE
          // TICK position — the desktop sets lastValidPitchRef (note, at:
          // currentAudioTime) inside its active-notes tick block, even when
          // the evaluation then misses. Bridged ticks never re-anchor.
          if (sung != null) {
            lastValidRef.current = { note: sung, at: songPos };
          }
          evaluatedTicksRef.current++;
          // Octave-wrapped diff against the difficulty tolerance — the same
          // gate the desktop's evaluateTick applies.
          const diff = relativeDiff(tickPitch, activeNote[2]);
          if (diff > scoring.tolerance) {
            onPitchRef.current = false;
          } else {
            const accuracy = 1 - diff / scoring.tolerance;
            // Desktop tick points: max(1, round(accuracy × pointsPerTick)),
            // golden notes from the golden pool. pointsPerMs × TICK_MS
            // reconstructs pointsPerTick exactly.
            const ppt = (activeNote[3] === 1 ? scoring.goldenPointsPerMs : scoring.pointsPerMs) * TICK_MS;
            const points = Math.max(1, Math.round(accuracy * ppt));
            scoreRef.current += points;
            hitTicksRef.current++;
            onPitchRef.current = true;
            // R122: Treffer-Dauer für die Einfärbung der Note im Mini-Stream
            // (ein Treffer-Tick füllt 50 ms — BR-Desktop-Flat-Semantik:
            // dort füllt ebenso jeder Treffer-Tick die Note).
            if (visuals.fill && activeNoteIdx >= 0 && activeNoteIdx < visuals.fill.length) {
              visuals.fill[activeNoteIdx] += TICK_MS;
            }
          }
        } else {
          // Between notes: nothing to score (desktop skips those ticks too —
          // its whole player loop sits inside `if (activeNotes.length > 0)`).
          onPitchRef.current = false;
        }
      }
    }
  }, []);

  useEffect(() => {
    frameSinkRef.current = handleFrame;
    return () => {
      if (frameSinkRef.current === handleFrame) frameSinkRef.current = null;
    };
  }, [frameSinkRef, handleFrame]);

  // ── Push loop: socket ~200 ms when changed; HTTP fallback ~1 s ──
  // Also throttles the display state sync (score card + hit indicator).
  useEffect(() => {
    if (!active) return;
    let lastUiSync = 0;
    let lastHttpPush = 0;
    const iv = setInterval(() => {
      const roundKey = roundKeyRef.current;
      if (!roundKey) return;

      const currentScore = scoreRef.current;
      const total = evaluatedTicksRef.current;
      const currentHitRate = total > 0 ? hitTicksRef.current / total : 0;

      // Push when the score moved since the last push.
      if (currentScore !== lastPushedScoreRef.current) {
        const payload = {
          roundKey,
          score: Math.round(currentScore),
          hitRate: Math.round(currentHitRate * 100) / 100,
        };
        const sent = sendBrScore(payload);
        let attempted = sent;
        if (!sent && clientId && Date.now() - lastHttpPush >= HTTP_PUSH_INTERVAL_MS) {
          lastHttpPush = Date.now();
          attempted = true;
          fetch('/api/mobile', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'br_score', clientId, payload }),
          }).catch(() => {
            // Dropped — the absolute value of the next change self-heals.
          });
        }
        if (attempted) {
          lastPushedScoreRef.current = currentScore;
        }
      }

      // Throttled UI sync.
      const now = performance.now();
      if (now - lastUiSync >= UI_SYNC_MS) {
        lastUiSync = now;
        setScore(Math.round(currentScore));
        setHitRate(Math.round(currentHitRate * 100) / 100);
        setOnPitch(onPitchRef.current);
      }
    }, PUSH_INTERVAL_MS);
    return () => clearInterval(iv);
  }, [active, clientId, sendBrScore]);

  // 6.4: desktop-timeline song position for the mini note stream. Reads the
  // same anchor + clock offset the scoring path uses — a single source of
  // truth (the 2s re-anchor drift/pause correction applies here too).
  const getSongPos = useCallback((): number | null => {
    const anchor = anchorRef.current;
    if (!anchor) return null;
    const desktopNow = Date.now() + clockOffsetRef.current;
    return anchor.currentAudioMs + (desktopNow - anchor.currentClock);
  }, []);

  // R122: live visual state (per-note hit fill + pitch trail) — stable
  // getter; the stream reads it during its own ticker render.
  const getNoteVisuals = useCallback((): BrNoteVisuals => visualsRef.current, []);

  return { score, hitRate, onPitch, active, roundNotes, getSongPos, getNoteVisuals };
}
