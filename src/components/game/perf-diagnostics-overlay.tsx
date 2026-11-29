'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { perfDiag } from '@/lib/game/perf-diagnostics';

/**
 * R118 — in-game performance diagnostics overlay (answers "Kann ich dir mit
 * irgendwelchen Daten helfen?").
 *
 * Toggle during ANY screen with Shift+F9 (bare F9 is the global Settings
 * navigation; the global matcher only fires without modifiers, so the
 * shifted variant is free) or Ctrl+Shift+P on keyboards without an F-row.
 * Shows the real rAF frame cadence (page-wide — every long main
 * thread task, React render or YIN analysis delays every rAF callback, so
 * one sampler sees all stutter) plus the pitch detector's live metrics
 * (analysis ms, gate state, volume, detected pitch).
 *
 * "Bericht kopieren" copies a compact text report for the chat — real
 * hardware measurements instead of sandbox estimates.
 *
 * Cost: the sampler runs one timestamp read + ring-buffer write per rAF
 * frame (no allocation, no render); the panel itself renders ONCE per
 * toggle and then updates its text through direct DOM writes at 4 Hz —
 * it can never influence the measurements it displays.
 */
export function PerfDiagnosticsOverlay() {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState(false);
  const textRef = useRef<HTMLPreElement | null>(null);
  const rafRef = useRef<number | null>(null);
  // R118: clipboard-denied fallback — when writeText fails (permission), the
  // full report replaces the live view for manual selection. The 250 ms live
  // updater must NOT overwrite it until the user interacts again.
  const showReportRef = useRef(false);

  // Always-on frame sampler — starts collecting the moment the app mounts,
  // so the report is complete even when the overlay is opened only AFTER a
  // stutter was seen. One function call per frame, zero allocation.
  useEffect(() => {
    perfDiag.startSampling();
    const tick = (t: number) => {
      perfDiag.pushFrame(t);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      perfDiag.stopSampling();
    };
  }, []);

  // Toggle: Shift+F9 (bare F9 is the global Settings navigation — the
  // global matcher requires no modifiers, so Shift+F9 cannot collide) and
  // Ctrl+Shift+P as the Fn-row-free alternative. Both are unused everywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const isShiftF9 = e.key === 'F9' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
      const isCtrlShiftP = (e.key === 'P' || e.key === 'p') && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
      if (isShiftF9 || isCtrlShiftP) {
        e.preventDefault();
        showReportRef.current = false; // next open shows live metrics again
        setVisible(v => !v);
        setCopied(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Live text at 4 Hz through direct DOM writes (no re-render churn).
  // Skipped while the clipboard-fallback report is shown (see copyReport).
  useEffect(() => {
    if (!visible) return;
    const update = () => {
      if (showReportRef.current) return; // report stays until user interaction
      if (textRef.current) {
        textRef.current.textContent = perfDiag.getLiveLines().join('\n');
      }
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  }, [visible]);

  const copyReport = useCallback(async () => {
    showReportRef.current = false;
    try {
      await navigator.clipboard.writeText(perfDiag.getReport());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard denied — show the report IN the panel and select it so a
      // manual Ctrl+C copies it. Stays until the next interaction (the live
      // updater skips while showReportRef is set).
      showReportRef.current = true;
      if (textRef.current) {
        textRef.current.textContent = perfDiag.getReport();
        const range = document.createRange();
        range.selectNodeContents(textRef.current);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    }
  }, []);

  const reset = useCallback(() => {
    showReportRef.current = false;
    perfDiag.reset();
    setCopied(false);
  }, []);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-label="Performance-Diagnose"
      // pointer-events-none: the diagnostics panel must NEVER block clicks on
      // the app underneath (it sits above everything at z-[9999]); only its
      // own buttons re-enable pointer events.
      className="pointer-events-none fixed bottom-3 left-3 z-[9999] max-w-[92vw] select-text rounded-lg border border-amber-500/50 bg-black/85 p-3 font-mono text-[11px] leading-relaxed text-amber-100 shadow-2xl sm:max-w-md"
    >
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <span className="font-semibold text-amber-300">Performance-Diagnose</span>
        <span className="text-amber-200/60">Shift+F9 = aus/blenden</span>
      </div>
      <pre
        ref={textRef}
        className="whitespace-pre-wrap break-words text-amber-100/90"
        aria-live="off"
      />
      <div className="pointer-events-auto mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={copyReport}
          className="rounded border border-amber-400/60 bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-100 transition-colors hover:bg-amber-500/35"
        >
          {copied ? 'Kopiert!' : 'Bericht kopieren'}
        </button>
        <button
          type="button"
          onClick={reset}
          className="rounded border border-amber-400/40 px-2 py-1 text-[11px] text-amber-200/80 transition-colors hover:bg-amber-500/15"
        >
          Zurücksetzen
        </button>
      </div>
      <p className="mt-1.5 text-[10px] text-amber-200/50">
        Singen/ spielen lassen, dann Bericht kopieren und einfügen.
      </p>
    </div>
  );
}
