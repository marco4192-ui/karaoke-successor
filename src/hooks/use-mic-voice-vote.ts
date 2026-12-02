'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/lib/i18n/translations';
import type { Language } from '@/lib/i18n/locales';

// ===================== MIC VOICE VOTE (Desktop / reguläre Mics) =====================
//
// Nutzer-Idee (R123): Die Sprachabstimmung soll in Battle Royale nicht nur
// über die Companion-App laufen, sondern auch über die REGULÄREN Mikrofone
// am Desktop. Dort gibt es keinen Knopf — deshalb startet die Abstimmung
// direkt mit einer kurzen Ansage („Sprachabstimmung startet in 3, 2, 1 —
// Sag deine Zahl!“) und nimmt dann auf:
//
//   • PARALLEL-Runde: Spieler mit eindeutig zuordenbarem Mikro (eigenes
//     Gerät oder eigener Stereo-Kanal) sagen ihre Zahl GLEICHZEITIG —
//     jede Aufnahme ist eindeutig einem Spieler zugeordnet.
//   • SEQUENZIELLE Runde: Spieler, die sich ein Mikro TEILEN (z. B. alle
//     auf dem Standard-Mikro), werden nacheinander mit Namen aufgerufen
//     („{Name} — sag deine Zahl!“) — die Zuordnung kommt über den Aufruf.
//     Fehlschläge der Parallel-Runde bekommen hier genau einen Retry.
//
// Die Stimme wird DIREKT abgegeben (kein Confirm-Schritt wie in der
// Companion-App — dort existiert der Knopf, hier nicht; das ist bewusst).
//
// Genau wie use-voice-vote KEIN persistenter State — reine Funktion
// Audio → Zahl. Die Session läuft komplett in diesem Hook.

export interface MicVoiceVotePlayer {
  id: string;
  name: string;
  /** Specific microphone device (undefined = system default). */
  microphoneId?: string;
  /** Stereo channel (0=left, 1=right) for stereo-split mics. */
  stereoChannel?: number;
}

export interface MicVoiceVoteResult {
  playerId: string;
  name: string;
  /** 1-based option number; 0 = no number recognized. */
  number: number;
  ok: boolean;
  text: string;
}

export interface MicVoiceVoteUi {
  phase: 'idle' | 'intro' | 'listen' | 'evaluating' | 'done';
  /** Intro countdown value (3 → 2 → 1). */
  count: number;
  /** Sequential target — null during the parallel round. */
  player: { id: string; name: string } | null;
  /** true once the recorder is actually rolling (red dot). */
  armed: boolean;
  /** Mic-level failure text (session could not run at all). */
  message: string;
}

const IDLE: MicVoiceVoteUi = {
  phase: 'idle', count: 0, player: null, armed: false, message: '',
};

/** Per countdown number (3 → 2 → 1), snappy for the party flow. */
const INTRO_STEP_MS = 900;
/** Parallel round: prompt → recorder start (room needs a beat to read/hear it). */
const PARALLEL_PREP_MS = 800;
/** Parallel recording window — everyone says ONE number at the same time. */
const PARALLEL_RECORD_MS = 3200;
/** Sequential: name prompt → recorder start. */
const PLAYER_PREP_MS = 1000;
/** Sequential recording window (companion uses 2.5 s — same ballpark). */
const PLAYER_RECORD_MS = 2600;
/** Short gap after a sequential cast so the result flash is readable. */
const RESULT_GAP_MS = 600;
/** Client-side ASR timeout — a hung request must not freeze the voting phase. */
const ASR_TIMEOUT_MS = 15000;

// ── Hilfsfunktionen (bewusst lokal, kein export) ──────────────────────

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Speech-profile constraints — mirrors the proven pitch-detector profile
 *  (NS off preserves stereo channels for the split wiring; ASR copes fine). */
const MIC_BASE_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: false,
  autoGainControl: true,
};

async function openMicStream(deviceId?: string): Promise<MediaStream> {
  const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!md?.getUserMedia) throw new Error('no_media');
  if (deviceId) {
    try {
      return await md.getUserMedia({ audio: { ...MIC_BASE_CONSTRAINTS, deviceId: { exact: deviceId } } });
    } catch (err) {
      // Device busy/unplugged → let the system pick the closest one (same
      // fallback semantics as the pitch detector).
      if (err instanceof DOMException && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) {
        return await md.getUserMedia({ audio: { ...MIC_BASE_CONSTRAINTS, deviceId: { ideal: deviceId } } });
      }
      throw err;
    }
  }
  return await md.getUserMedia({ audio: { ...MIC_BASE_CONSTRAINTS } });
}

/** One capture per device; per-player record streams (raw or channel-split). */
interface DeviceCapture {
  raw: MediaStream;
  ctx?: AudioContext;
  recordStreams: Map<string, MediaStream>;
  release: () => void;
}

async function openDeviceCapture(members: MicVoiceVotePlayer[]): Promise<DeviceCapture> {
  // Callers guarantee: same device (deviceId), members either [1 without
  // channel] or [all with distinct channels].
  const deviceId = members[0]?.microphoneId;
  const raw = await openMicStream(deviceId);
  const needsChannel = members.some(m => m.stereoChannel !== undefined && m.stereoChannel >= 0);
  if (!needsChannel) {
    return {
      raw,
      recordStreams: new Map(members.map(m => [m.id, raw])),
      release: () => { raw.getTracks().forEach(tr => tr.stop()); },
    };
  }
  // Stereo split — record ONLY the player's channel so the vote stays
  // attributable (mirrors the pitch detector's splitter wiring). One
  // splitter can feed several mono destinations.
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch { /* Tauri webview quirk — non-fatal */ }
  }
  const source = ctx.createMediaStreamSource(raw);
  const splitter = ctx.createChannelSplitter(2);
  source.connect(splitter);
  const recordStreams = new Map<string, MediaStream>();
  for (const m of members) {
    const dest = ctx.createMediaStreamDestination();
    const ch = m.stereoChannel !== undefined && m.stereoChannel >= 0 ? m.stereoChannel : 0;
    splitter.connect(dest, ch, 0);
    recordStreams.set(m.id, dest.stream);
  }
  return {
    raw,
    ctx,
    recordStreams,
    release: () => {
      try { void ctx.close(); } catch { /* already closed */ }
      raw.getTracks().forEach(tr => tr.stop());
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** BCP-47 tag for speechSynthesis (best-effort; falls back to xx-XX). */
function speechTag(lang: Language): string {
  const map: Partial<Record<Language, string>> = {
    en: 'en-US', de: 'de-DE', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR',
  };
  return map[lang] ?? `${lang}-${lang.toUpperCase()}`;
}

export interface UseMicVoiceVoteOptions {
  /** Number of votable options (1-based range). */
  maxOptions: number | (() => number);
  /** Confirmed number → cast the vote (game state write). */
  onCast: (playerId: string, number: number) => void;
  /** Checked before every turn — true = player already voted another way. */
  shouldSkip?: (playerId: string) => boolean;
}

export function useMicVoiceVote({ maxOptions, onCast, shouldSkip }: UseMicVoiceVoteOptions) {
  const { t, language } = useTranslation();
  const [ui, setUi] = useState<MicVoiceVoteUi>(IDLE);
  const [results, setResults] = useState<MicVoiceVoteResult[]>([]);

  const onCastRef = useRef(onCast);
  onCastRef.current = onCast;
  const shouldSkipRef = useRef(shouldSkip);
  shouldSkipRef.current = shouldSkip;
  const tRef = useRef(t);
  tRef.current = t;

  /** Session token — every await boundary re-checks it (cancel = token++). */
  const sessionRef = useRef(0);
  const recordersRef = useRef<MediaRecorder[]>([]);
  const capturesRef = useRef<DeviceCapture[]>([]);

  const abortHard = useCallback(() => {
    for (const rec of recordersRef.current) {
      try { if (rec.state !== 'inactive') rec.stop(); } catch { /* already stopped */ }
    }
    recordersRef.current = [];
    for (const cap of capturesRef.current) cap.release();
    capturesRef.current = [];
  }, []);

  // Unmount → kill any running session (recorders + captures).
  useEffect(() => {
    return () => {
      sessionRef.current++;
      abortHard();
    };
  }, [abortHard]);

  /** Best-effort room announcement (visual is the primary signal). */
  const speak = useCallback((text: string) => {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = speechTag(language);
      u.rate = 1.05;
      u.volume = 1;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch { /* non-critical */ }
  }, [language]);

  const recordStream = useCallback((stream: MediaStream, ms: number): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      if (typeof MediaRecorder === 'undefined') {
        reject(new Error('no_recorder'));
        return;
      }
      const chunks: Blob[] = [];
      const mime = MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : undefined;
      let rec: MediaRecorder;
      try {
        rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      } catch (err) {
        reject(err);
        return;
      }
      recordersRef.current.push(rec);
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      rec.onstop = () => {
        recordersRef.current = recordersRef.current.filter(r => r !== rec);
        resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
      };
      rec.onerror = () => {
        recordersRef.current = recordersRef.current.filter(r => r !== rec);
        reject(new Error('recorder_error'));
      };
      rec.start();
      setTimeout(() => {
        try { if (rec.state !== 'inactive') rec.stop(); } catch { /* already stopped */ }
      }, ms);
    });
  }, []);

  const asrNumber = useCallback(async (blob: Blob, opts: number): Promise<{ ok: boolean; number: number; text: string }> => {
    try {
      const base64 = await blobToBase64(blob);
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), ASR_TIMEOUT_MS);
      try {
        const res = await fetch('/api/voice-vote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: base64, maxOptions: opts }),
          signal: ctrl.signal,
        });
        if (!res.ok) return { ok: false, number: 0, text: '' };
        const data = await res.json() as { ok?: boolean; text?: string; number?: number };
        if (data.ok && typeof data.number === 'number' && data.number >= 1) {
          return { ok: true, number: data.number, text: data.text ?? '' };
        }
        return { ok: false, number: 0, text: data.text ?? '' };
      } finally {
        clearTimeout(to);
      }
    } catch {
      return { ok: false, number: 0, text: '' };
    }
  }, []);

  const pushResult = useCallback((r: MicVoiceVoteResult) => {
    setResults(prev => [...prev.filter(x => x.playerId !== r.playerId), r]);
  }, []);

  /** Record ONE player's mic (sequential turn / retry). null = mic failed. */
  const recordPlayer = useCallback(async (token: number, p: MicVoiceVotePlayer): Promise<Blob | null> => {
    let cap: DeviceCapture;
    try {
      cap = await openDeviceCapture([p]);
    } catch {
      return null;
    }
    if (sessionRef.current !== token) {
      cap.release();
      return null;
    }
    capturesRef.current.push(cap);
    try {
      const stream = cap.recordStreams.get(p.id);
      if (!stream) return null;
      return await recordStream(stream, PLAYER_RECORD_MS);
    } catch {
      return null;
    } finally {
      capturesRef.current = capturesRef.current.filter(c => c !== cap);
      cap.release();
    }
  }, [recordStream]);

  // ── Die Session ─────────────────────────────────────────────────────
  const start = useCallback((players: MicVoiceVotePlayer[]) => {
    if (players.length === 0) return;
    // Invalidate + hard-stop any previous session before starting anew.
    sessionRef.current++;
    const token = sessionRef.current;
    abortHard();
    setResults([]);
    setUi({ phase: 'intro', count: 3, player: null, armed: false, message: '' });

    void (async () => {
      const maxOpts = Math.max(1, Math.floor(typeof maxOptions === 'function' ? maxOptions() : maxOptions));
      const spokenSay = tRef.current('battleRoyale.micVoteSpokenSay') || 'Say your number';

      // Players may have voted via companion meanwhile — re-check each turn.
      const alive = () => sessionRef.current === token;
      const skip = (p: MicVoiceVotePlayer) => shouldSkipRef.current?.(p.id) ?? false;

      // ── Gruppierung: wer ist eindeutig zuordenbar? ──
      // Geräte-Gruppe = gleicher microphoneId (undefined = Standard-Mikro).
      //   • 1 Spieler pro Gerät                          → parallel (roher Stream)
      //   • alle mit UNTERSCHIEDLICHEN Stereo-Kanälen    → parallel (Kanal-Split)
      //   • alles andere (z. B. 2× ohne Kanal)           → sequenziell (Namens-Aufruf)
      const queue = players.filter(p => !skip(p));
      const byDevice = new Map<string, MicVoiceVotePlayer[]>();
      for (const p of queue) {
        const key = p.microphoneId ?? '__default__';
        const arr = byDevice.get(key) ?? [];
        arr.push(p);
        byDevice.set(key, arr);
      }
      const parallelPlayers: MicVoiceVotePlayer[] = [];
      const sequentialPlayers: MicVoiceVotePlayer[] = [];
      for (const group of byDevice.values()) {
        const channels = group.map(p => p.stereoChannel);
        const allDefined = channels.every(c => c !== undefined && c >= 0);
        const allUnique = new Set(channels).size === channels.length;
        if (group.length === 1 || (allDefined && allUnique)) {
          parallelPlayers.push(...group);
        } else {
          sequentialPlayers.push(...group);
        }
      }

      // ── Ansage: „Sprachabstimmung startet in 3, 2, 1“ ──
      for (const count of [3, 2, 1]) {
        setUi(prev => ({ ...prev, phase: 'intro', count }));
        speak(String(count));
        await sleep(INTRO_STEP_MS);
        if (!alive()) return;
      }

      // ── Parallel-Runde (nur eindeutig zuordenbare Spieler) ──
      const retryQueue: MicVoiceVotePlayer[] = [...sequentialPlayers];
      if (parallelPlayers.length > 0) {
        setUi({ phase: 'listen', count: 0, player: null, armed: false, message: '' });
        speak(spokenSay);
        await sleep(PARALLEL_PREP_MS);
        if (!alive()) return;
        setUi(prev => ({ ...prev, armed: true }));

        // Ein Capture PRO SPIELER (jeder splittet ggf. seinen eigenen
        // Stereo-Kanal); Öffnen parallel. Fehlschläge → Retry-Queue.
        const caps = new Map<string, DeviceCapture>();
        const openJobs: Promise<void>[] = [];
        for (const p of parallelPlayers) {
          openJobs.push(
            openDeviceCapture([p])
              .then(cap => {
                if (!alive()) { cap.release(); return; }
                caps.set(p.id, cap);
                capturesRef.current.push(cap);
              })
              .catch(() => { /* mic unavailable → retry sequentially */ }),
          );
        }
        await Promise.allSettled(openJobs);
        if (!alive()) return;

        const blobs = new Map<string, Blob>();
        const recordJobs: Promise<void>[] = [];
        for (const p of parallelPlayers) {
          const cap = caps.get(p.id);
          const stream = cap?.recordStreams.get(p.id);
          if (!stream) continue;
          recordJobs.push(
            recordStream(stream, PARALLEL_RECORD_MS)
              .then(blob => { blobs.set(p.id, blob); })
              .catch(() => { /* handled below via missing blob */ }),
          );
        }
        await Promise.allSettled(recordJobs);
        if (!alive()) return;
        // Parallel-Captures sind fertig → sofort freigeben (Mikro-Indikator
        // aus, Ressourcen weg), BEVOR die sequenzielle Runde beginnt.
        for (const cap of caps.values()) cap.release();
        capturesRef.current = capturesRef.current.filter(c => {
          for (const cap of caps.values()) if (c === cap) return false;
          return true;
        });

        setUi({ phase: 'evaluating', count: 0, player: null, armed: false, message: '' });
        const asrJobs: Promise<void>[] = [];
        for (const p of parallelPlayers) {
          const blob = blobs.get(p.id);
          if (!blob) { retryQueue.push(p); continue; }
          asrJobs.push(
            asrNumber(blob, maxOpts).then(res => {
              if (!alive()) return;
              if (res.ok) {
                onCastRef.current(p.id, res.number);
                pushResult({ playerId: p.id, name: p.name, number: res.number, ok: true, text: res.text });
              } else {
                retryQueue.push(p);
              }
            }),
          );
        }
        await Promise.allSettled(asrJobs);
        if (!alive()) return;
      }

      // ── Sequenzielle Runde: Namens-Aufruf + genau ein Retry ──
      const attempts = new Map<string, number>();
      let i = 0;
      while (i < retryQueue.length) {
        const p = retryQueue[i];
        if (!alive()) return;
        if (skip(p)) { i++; continue; } // inzwischen woanders abgestimmt
        const attempt = attempts.get(p.id) ?? 0;
        if (attempt >= 2) {
          pushResult({ playerId: p.id, name: p.name, number: 0, ok: false, text: '' });
          i++;
          continue;
        }
        attempts.set(p.id, attempt + 1);

        setUi({ phase: 'listen', count: 0, player: { id: p.id, name: p.name }, armed: false, message: '' });
        speak(`${p.name} — ${spokenSay}`);
        await sleep(PLAYER_PREP_MS);
        if (!alive()) return;
        setUi(prev => ({ ...prev, armed: true }));

        const blob = await recordPlayer(token, p);
        if (!alive()) return;
        if (blob) {
          setUi(prev => ({ ...prev, phase: 'evaluating', armed: false }));
          const res = await asrNumber(blob, maxOpts);
          if (!alive()) return;
          if (res.ok) {
            onCastRef.current(p.id, res.number);
            pushResult({ playerId: p.id, name: p.name, number: res.number, ok: true, text: res.text });
            i++;
            await sleep(RESULT_GAP_MS);
            if (!alive()) return;
          } else if (attempt >= 1) {
            pushResult({ playerId: p.id, name: p.name, number: 0, ok: false, text: res.text });
            i++;
          }
          // attempt 0 failed → stay on the same player (one retry)
        } else {
          // Mic couldn't be opened at all — count as a used attempt.
          if (attempt >= 1) {
            pushResult({ playerId: p.id, name: p.name, number: 0, ok: false, text: '' });
            i++;
          }
        }
      }

      setUi({ phase: 'done', count: 0, player: null, armed: false, message: '' });
    })();
  }, [abortHard, asrNumber, maxOptions, pushResult, recordPlayer, recordStream, speak]);

  /** Cancel the running session (user abort / phase ended). */
  const stop = useCallback(() => {
    sessionRef.current++;
    abortHard();
    setUi(IDLE);
  }, [abortHard]);

  return {
    ui,
    results,
    start,
    stop,
    active: ui.phase !== 'idle' && ui.phase !== 'done',
  };
}
