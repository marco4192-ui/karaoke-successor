'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameState } from '@/components/screens/mobile/mobile-types';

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
  /** Hit frames / frames-with-active-note of the current round (0–1). */
  hitRate: number;
  /** True while the latest scored frame matched the active note. */
  onPitch: boolean;
  /** Whether local scoring currently runs for THIS phone. */
  active: boolean;
  /** 6.4: the loaded round notes ([startMs, durationMs, pitch, golden?]) —
   * feeds the phone-side mini note stream (empty until the fetch lands). */
  roundNotes: BrNoteTuple[];
  /** 6.4: stable callback — the DESKTOP-timeline song position in ms (or
   * null while unanchored). The note-stream component polls this with its
   * own rAF cadence instead of a per-frame React state. */
  getSongPos: () => number | null;
  /** R122: stable callback → live visual state (per-note hit fill + pitch
   * trail) for the mini note stream — same frame path as the scoring. */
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
 * roundKey push (the br-round-notes POST is still in flight) or the fetch
 * itself failed — without it the phone would score a WHOLE round against
 * the previous round's notes. */
const NOTES_RETRY_MS = 500;
/** Bounded retry window: 20 × 500 ms = 10 s covers a slow POST + the 2 s
 * master-sync granularity; after that the server state wins (best-effort). */
const MAX_NOTES_ATTEMPTS = 20;
/** Max credited gap between two scored frames (spec: clamp dt ≤ 200 ms —
 *  mirrors the desktop's pitch-hold bridge semantics). */
const MAX_DT_MS = 200;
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
  const hitFramesRef = useRef(0);
  const totalFramesRef = useRef(0);
  const lastScoredPosRef = useRef(-1);
  const onPitchRef = useRef(false);
  const lastPushedScoreRef = useRef(-1);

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
  activeRef.current = active;
  /** Latest desktop-known score of THIS player (brGameData) — seeds the
   *  local accumulator after a mid-round (re)activation so a phone reload
   *  doesn't wipe the player's already-pushed points. */
  const meScoreRef = useRef(0);
  meScoreRef.current = me?.score ?? 0;
  /** Latest roundKey the master sync delivered (2 s cadence) — the notes
   *  fetch retries while the SERVER's stored round lags behind it (the
   *  desktop's br-round-notes POST may still be in flight). */
  const brRoundKeyRef = useRef<string | null>(null);
  brRoundKeyRef.current = br?.roundKey ?? null;

  // ── Reset the accumulation (round change; also on (re)activation so a
  // rejoining phone doesn't carry a stale local total into a fresh round). ──
  const resetAccumulation = useCallback(() => {
    scoreRef.current = 0;
    hitFramesRef.current = 0;
    totalFramesRef.current = 0;
    lastScoredPosRef.current = -1;
    onPitchRef.current = false;
    lastPushedScoreRef.current = -1;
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
      setRoundNotes([]);
      resetAccumulation();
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
  const handleFrame = useCallback((frame: BrPitchFrame) => {
    if (!activeRef.current) return;
    const notes = notesRef.current;
    const scoring = scoringRef.current;
    const anchor = anchorRef.current;
    if (!scoring || !anchor || notes.length === 0) return;

    // Song position on the DESKTOP's audio timeline.
    const desktopNow = Date.now() + clockOffsetRef.current;
    const songPos = anchor.currentAudioMs + (desktopNow - anchor.currentClock);

    // Binary search: rightmost note with startMs <= songPos.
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
        const dist = frame.note != null ? Math.abs(frame.note - n[2]) : 0;
        if (dist < bestDist) { bestDist = dist; activeNote = n; activeNoteIdx = i; }
      }
    }

    // R122: Gesangslinien-Sample JEDESMAL aufzeichnen (auch zwischen Noten /
    // bei Stille — midi null → Linienunterbrechung), VOR dem
    // Zwischen-Noten-Early-Return. Ringpuffer nach Größe (96 Samples ≈
    // 1,5–3 s; der Stream zeichnet nur die letzten 750 ms).
    const visuals = visualsRef.current;
    visuals.lastFrameAt = Date.now();
    visuals.trail.push({ t: songPos, midi: frame.note ?? null });
    if (visuals.trail.length > 96) visuals.trail.splice(0, visuals.trail.length - 96);

    if (!activeNote) {
      onPitchRef.current = false;
      // Between notes: nothing to score, nothing to count.
      return;
    }

    totalFramesRef.current++;

    // Gate: the pitch hook already nulls gated frames (close-range gate,
    // YIN miss) — note != null IS the gate.
    if (frame.note == null) {
      onPitchRef.current = false;
      return;
    }

    // Hit: within the desktop's difficulty tolerance (±1 semitone on hard —
    // the spec's example gate), octave-wrapped like evaluateTick.
    const diff = relativeDiff(frame.note, activeNote[2]);
    if (diff > scoring.tolerance) {
      onPitchRef.current = false;
      return;
    }

    // Score: pointsPerMs × dt × accuracy — mirrors the desktop's per-tick
    // max(1, round(accuracy × pointsPerTick)) at its 50 ms cadence.
    const accuracy = 1 - diff / scoring.tolerance;
    // R124-5 (User-Report: Companion 400–500 Punkte großzügiger): dt
    // durfte bisher VOR den aktiven Notenstart zurückreichen — nach jeder
    // Gesangslücke (Notenpausen, verpasste Phrasen) schenkte der erste
    // Treffer-Rahmen bis zu 200 ms Gratis-Punkte (Desktop: zwischen Noten
    // wird gar nicht getickt). Klemme die Gutschrift daher auf den Start
    // der AKTIVEN Note: gebrückt werden nur Detector-Aussetzer INNERHALB
    // der Note (≤ MAX_DT_MS — wie der 350-ms-Pitch-Hold des Desktops).
    const creditStart = Math.max(lastScoredPosRef.current, activeNote[0]);
    let dt = songPos - creditStart;
    if (dt < 0) dt = 0; // re-anchor jumped the position backwards
    if (dt > MAX_DT_MS) dt = MAX_DT_MS;
    if (lastScoredPosRef.current >= 0 && dt > 0) {
      const rate = activeNote[3] === 1 ? scoring.goldenPointsPerMs : scoring.pointsPerMs;
      scoreRef.current += rate * dt * accuracy;
      // R122: Treffer-Dauer für die Einfärbung der Note im Mini-Stream
      // (jeder Treffer-Anteil füllt — BR-Desktop-Flat-Semantik).
      if (visuals.fill && activeNoteIdx >= 0 && activeNoteIdx < visuals.fill.length) {
        visuals.fill[activeNoteIdx] += dt;
      }
    }
    lastScoredPosRef.current = songPos;
    hitFramesRef.current++;
    onPitchRef.current = true;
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
      const total = totalFramesRef.current;
      const currentHitRate = total > 0 ? hitFramesRef.current / total : 0;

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
