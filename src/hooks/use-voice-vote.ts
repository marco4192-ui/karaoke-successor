'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/lib/i18n/translations';

// ===================== VOICE VOTE (ASR) — wiederverwendbarer Hook =====================
//
// Nutzer-Idee: Statt Song-Karten zu tippen, sagt der Spieler eine Zahl
// (1, 2, 3 …) in SEIN Gerät — die App nimmt 2,5 s Audio auf, schickt es an
// /api/voice-vote (z-ai-web-dev-sdk ASR, Server-seitig) und extrahiert die
// genannte Zahl. Weil Stimmen UNWIDERRUFLICH sind (erste Stimme gewinnt),
// zeigt der Hook erst einen BESTÄTIGUNGS-Schritt (confirm-Phase mit dem
// erkannten Text), bevor onCast die Stimme tatsächlich abgibt — ein
// verhörter Vote lässt sich so verwerfen (reset → idle).
//
// Wiederverwendet in:
//   • mirror-br-game-lite.tsx   (BR-In-Game-Abstimmung → br_vote:<i>:<id>)
//   • mirror-song-voting-lite.tsx (Party-Song-Abstimmung → party_vote:<songId>)
//
// Bewusst KEIN persistenter State — reine Funktion Audio → Zahl.

export type VoiceVotePhase = 'idle' | 'recording' | 'evaluating' | 'confirm' | 'ok' | 'error';

export interface VoiceVoteUi {
  phase: VoiceVotePhase;
  /** Erkannter Transkript-Text (confirm-Phase). */
  text: string;
  /** Erkannte Zahl (confirm/ok-Phase, 1-basiert). */
  number: number;
  /** Fehlermeldung (error-Phase). */
  message: string;
}

const IDLE: VoiceVoteUi = { phase: 'idle', text: '', number: 0, message: '' };

/** Fixe Aufnahmedauer — genug für „zwei“; bewusst KEIN Stop-Button (Party-Tauglichkeit). */
const RECORD_MS = 2500;

function haptic(pattern?: number | number[]) {
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(pattern ?? 10);
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export interface UseVoiceVoteOptions {
  /** Anzahl wählbarer Optionen (Zahl-Bereich 1..max) — statisch oder live gelesen. */
  maxOptions: number | (() => number);
  /** Bestätigte Zahl → Stimme abgeben (Command an den Desktop senden). */
  onCast: (number: number) => void;
}

export function useVoiceVote({ maxOptions, onCast }: UseVoiceVoteOptions) {
  const { t } = useTranslation();
  const [ui, setUi] = useState<VoiceVoteUi>(IDLE);
  const onCastRef = useRef(onCast);
  // Latest-Ref: nach dem Render synchronisieren (confirm() liest ihn asynchron).
  useEffect(() => {
    onCastRef.current = onCast;
  }, [onCast]);
  /** Busy-Guard außerhalb des React-State — SYNCHRON im Handler gesetzt,
   *  fängt damit auch Doppeltaps ab, die vor dem Re-Render kommen. */
  const busyRef = useRef(false);

  const start = useCallback(() => {
    if (busyRef.current) return;
    busyRef.current = true; // synchron — schützt auch vor Pre-Render-Doppeltaps
    haptic();
    setUi({ phase: 'recording', text: '', number: 0, message: '' });
    void (async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('no_media');
        }
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks: Blob[] = [];
        const mime = typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : undefined;
        const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        recorder.onstop = () => {
          stream.getTracks().forEach(tr => tr.stop());
          setUi(prev => (prev.phase === 'recording' ? { phase: 'evaluating', text: '', number: 0, message: '' } : prev));
          void (async () => {
            try {
              const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
              const base64 = await blobToBase64(blob);
              const opts = typeof maxOptions === 'function' ? maxOptions() : maxOptions;
              const res = await fetch('/api/voice-vote', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ audio: base64, maxOptions: opts || 3 }),
              });
              if (!res.ok) throw new Error('http');
              const data = await res.json() as { ok: boolean; text?: string; number?: number; error?: string };
              if (data.ok && typeof data.number === 'number') {
                // Confirm-Schritt: die Stimme ist unwiderruflich — erst zeigen,
                // was gehört wurde, dann abgeben (oder verwerfen).
                busyRef.current = false;
                setUi({ phase: 'confirm', text: data.text ?? '', number: data.number, message: '' });
              } else {
                busyRef.current = false;
                setUi({
                  phase: 'error',
                  text: '', number: 0,
                  message: data.error === 'no_number' || data.error === 'empty_transcript'
                    ? (t('mobile.voiceVoteNotFound') || 'No number detected — clearly say 1, 2 or 3')
                    : (t('mobile.voiceVoteError') || 'Speech recognition failed'),
                });
              }
            } catch {
              busyRef.current = false;
              setUi({ phase: 'error', text: '', number: 0, message: t('mobile.voiceVoteError') || 'Speech recognition failed' });
            }
          })();
        };
        recorder.start();
        setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, RECORD_MS);
      } catch {
        busyRef.current = false;
        setUi({ phase: 'error', text: '', number: 0, message: t('mobile.voiceVoteError') || 'Speech recognition failed' });
      }
    })();
  }, [maxOptions, t]);

  /** Bestätigung → Stimme abgeben. */
  const confirm = useCallback(() => {
    const n = ui.number;
    if (ui.phase !== 'confirm' || n < 1) return;
    busyRef.current = false;
    haptic();
    setUi({ phase: 'ok', text: '', number: n, message: '' });
    onCastRef.current(n);
  }, [ui.phase, ui.number]);

  /** Verwerfen / zurück zu idle (auch nach ok/error nach kurzer Zeit nutzbar). */
  const reset = useCallback(() => {
    busyRef.current = false;
    setUi(IDLE);
  }, []);

  return {
    ui,
    busy: ui.phase === 'recording' || ui.phase === 'evaluating',
    start,
    confirm,
    reset,
  };
}
