'use client';

/**
 * Sheet Music (Notenblatt) Recognition Dialog — semi-automatic, DETERMINISTIC
 * (no AI). Replaces the former VLM-based flow (user feedback: AI is
 * impractical). Classic image processing in the browser:
 *
 *   1. "Notenlinien analysieren" — staff line detection (horizontal
 *      projection). Every detected 5-line system is drawn as a clickable
 *      band on the sheet preview.
 *   2. User marks the systems to import (top to bottom), optionally sets a
 *      START point (first system: where recognition begins — e.g. behind the
 *      clef/key signature) and an END point (last system).
 *   3. User picks clef + key signature (the two things geometry cannot know)
 *      → pitches are then EXACT math (head y vs staff lines).
 *   4. "Noten erkennen" — noteheads via morphological analysis, duration from
 *      note value (filled/hollow, stem, flags, beams, dot). Low-confidence
 *      notes are marked (amber dots on the sheet + in the preview list).
 *   5. Import — EITHER replace the song's notes (same MidiImportResult
 *      contract as the MIDI import) OR place the result as a GHOST overlay
 *      (ComparisonNote[]) in the editor's note lanes to trace along.
 *
 * Multi-page PDFs: recognition results accumulate page by page (reading
 * order); each page's contribution is removable via its chip. The staff-row
 * selection is stored PER PAGE and survives page switches; the whole-
 * document run considers only the rows marked on each page (pages without
 * a marking use all their rows).
 *
 * Manual post-processing ("Notenerkennung manuell bearbeiten", user
 * request): clicks on the sheet preview cycle a marker yellow (unsicher) →
 * green (sicher) → removed; clicking a red chord-shadow circle or an empty
 * area inside a recognized staff band ADDS a point (pitch = the exact
 * recognition geometry for that head position).
 *
 * Known v1 limits (stated in the description text): rests are detected but
 * NOT imported (they are dropped as non-note glyphs — timing chains through
 * the notes), per-note accidentals are not applied to the pitch (key
 * signature is user-selected; accidental glyphs are dropped as non-notes),
 * lyric text is not OCR'd (optional lyrics textarea assigns syllables
 * sequentially).
 */

import { useState, useCallback, useMemo, useRef } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  X, ScanLine, Upload, AlertTriangle, Music4, ChevronLeft, ChevronRight,
  FileText, Crosshair, Ghost, ListMusic, RotateCcw, Gauge, PenLine,
} from 'lucide-react';
import type { Note } from '@/types/game';
import { parseLyricsToSyllables } from '@/lib/editor/syllable-separator';
import { useTranslation } from '@/lib/i18n/translations';
import { isTauri } from '@/lib/tauri-file-storage';
import { nativePickFileOpen, nativeReadFileBytes } from '@/lib/native-fs';
import { cn, midiPitchToFrequency } from '@/lib/utils';
import {
  renderPdfToPageImages,
  isPdfFile,
  MAX_PDF_PAGES,
  type PdfPageImage,
} from '@/lib/editor/pdf-render';
import {
  loadImageToWorkingData,
  binarizeForRecognition,
  detectStaffSystems,
  recognizeNotes,
  headYToMidi,
  type BinaryBitmap,
  type ClefKind,
  type RecognizeResult,
  type SheetAnalysis,
  type OmrNote,
} from '@/lib/editor/omr';
// READ-ONLY reuse of the MIDI import contract (midi-import-dialog is owned
// by another agent — only the exported result TYPES are imported here).
import type { MidiImportResult, ComparisonNote } from './midi-import-dialog';

// ─── Local types & helpers ──────────────────────────────────────────────

/** Picked image: preview data URL + name (the analysis works on the SAME image). */
interface PickedImage {
  dataUrl: string;
  fileName: string;
}

/** Binarized working bitmap of the current page (reused across recognition runs). */
interface WorkingBitmap {
  bitmap: BinaryBitmap;
  width: number;
  height: number;
}

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

/** Total note cap for accumulated multi-page results. */
const MERGED_NOTE_CAP = 1500;

const CLEF_OPTIONS: Array<{ value: ClefKind; key: string }> = [
  { value: 'treble', key: 'clefTreble' },
  { value: 'bass', key: 'clefBass' },
  { value: 'alto', key: 'clefAlto' },
  { value: 'tenor', key: 'clefTenor' },
];

const KEY_SIGNATURE_OPTIONS = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];

function keySignatureLabel(value: number): string {
  if (value === 0) return '0';
  return value > 0 ? `+${value}` : String(value);
}

/** Compact note name for the preview list (C4, F#5, …). */
const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiToName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${PITCH_NAMES[pc]}${octave}`;
}

/** m:ss display for a beats total at a given tempo. */
function formatBeatsDuration(totalBeats: number, bpm: number): string {
  const ms = (totalBeats * 60000) / Math.max(1, bpm);
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Mime type from a file name/extension (browser file.type can be empty). */
function guessMimeType(name: string, fallback?: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'bmp') return 'image/bmp';
  return fallback && fallback.startsWith('image/') ? fallback : null;
}

/** Sort OMR notes into reading order (system order, then left-to-right x) —
 *  manually added points are inserted at their correct position so the
 *  timing chain (emitImport accumulates beats in list order) stays right. */
function sortNotesInReadingOrder(notes: OmrNote[]): OmrNote[] {
  return [...notes].sort((a, b) => a.systemOffset - b.systemOffset || a.x - b.x);
}

// ─── Dialog ─────────────────────────────────────────────────────────────

interface SheetMusicDialogProps {
  open: boolean;
  onOpenChange: (_open: boolean) => void;
  /** Replace import — same contract as the MIDI import dialog. */
  onImport: (_result: MidiImportResult) => void;
  /** Ghost import — the recognized notes become the editor comparison overlay. */
  onImportComparison: (_notes: ComparisonNote[]) => void;
  /** True when the song already has notes → inline "replace notes?" confirm. */
  hasExistingNotes: boolean;
  /**
   * Start beats of the song's EXISTING notes on the editor's beat grid
   * (beat n at GAP + n·15000/BPM), in singing order (sorted by startTime).
   * When non-empty, the ghost notes are ALIGNED 1:1 to them (user request):
   * ghost note i is placed EXACTLY on the first tick of existing note i —
   * starting with the first note, then on the first tick of each next note
   * (NOT appended behind them, NOT snapped to the beat grid — the ghost must
   * hit every note's tick precisely). Ghost notes beyond the existing count
   * continue sequentially behind the last placed ghost note.
   */
  existingNotesStartBeats?: number[];
}

type PickMode = 'none' | 'start' | 'end';

export function SheetMusicDialog({
  open,
  onOpenChange,
  onImport,
  onImportComparison,
  hasExistingNotes,
  existingNotesStartBeats = [],
}: SheetMusicDialogProps) {
  const { t } = useTranslation();

  /** Hidden persistent file input (browser path). */
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [image, setImage] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  // ── Stage state (deterministic pipeline) ──
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [analysis, setAnalysis] = useState<SheetAnalysis | null>(null);
  const [working, setWorking] = useState<WorkingBitmap | null>(null);
  // ── Per-page staff-row selection (user request): the rows to import are
  //    stored PER PAGE (key = page index, plain images = 0) and SURVIVE page
  //    switches — mark rows 1, 3, 6 on page 1, switch to page 2, mark 1, 3,
  //    6, 9 there, switch back: both selections are still in place.
  const [selectedSystemsByPage, setSelectedSystemsByPage] = useState<Map<number, number[]>>(new Map());
  // ── Manual recognition post-processing (user request): toggled via the
  //    "Notenerkennung manuell bearbeiten" button. Marker cycle on the
  //    preview: yellow (unsicher) → click = green (sicher) → click =
  //    removed; red chord-shadow circles / empty areas → click = add point.
  const [manualEdit, setManualEdit] = useState(false);
  /** Per page: the system indices each recognition run actually used, in
   *  run order — maps a staff band to the result's systemOffset when the
   *  user inserts a dot manually. */
  const [recognizedSystemsByPage, setRecognizedSystemsByPage] = useState<Map<number, number[]>>(new Map());
  const [pickMode, setPickMode] = useState<PickMode>('none');
  const [startX, setStartX] = useState<number | null>(null);
  const [endX, setEndX] = useState<number | null>(null);
  const [clef, setClef] = useState<ClefKind>('treble');
  const [keySignature, setKeySignature] = useState(0);
  /** Recognition results per page (PDF) — key 0 for plain images. */
  const [pageResults, setPageResults] = useState<Map<number, RecognizeResult>>(new Map());
  /**
   * Cached per-page staff analyses (PDF) — the whole-document run and page
   * browsing can show bands + note dots WITHOUT re-running the pipeline.
   * Key 0 for plain images. Small objects only (line positions), no bitmaps.
   */
  const [pageAnalyses, setPageAnalyses] = useState<Map<number, SheetAnalysis>>(new Map());
  /** Whole-document recognition progress (pages done / total), null when idle. */
  const [docProgress, setDocProgress] = useState<{ done: number; total: number } | null>(null);

  const [tempo, setTempo] = useState(120);
  const [transpose, setTranspose] = useState(0);
  const [lyricsText, setLyricsText] = useState('');

  // ── PDF state (kept from the previous flow) ──
  const [pdfPages, setPdfPages] = useState<PdfPageImage[] | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string | null>(null);
  const [pdfTotalPages, setPdfTotalPages] = useState<number>(0);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [isRenderingPdf, setIsRenderingPdf] = useState(false);

  const sm = useCallback((key: string) => t(`editor.midiImport.sheetMusic.${key}`), [t]);

  /** Page key for the results map (plain image = single "page" 0). */
  const pageKey = pdfPages ? currentPageIndex : 0;

  /** Rows selected on the CURRENT page — derived from the persistent map
   *  (source of truth = selectedSystemsByPage, never reset on page switch). */
  const selectedSystems = useMemo(
    () => selectedSystemsByPage.get(pageKey) ?? [],
    [selectedSystemsByPage, pageKey],
  );

  // Parsed syllables for the optional sequential assignment (same UX as MIDI)
  const syllables = useMemo(() => {
    if (lyricsText.trim().length === 0) return [];
    const parsed = parseLyricsToSyllables(lyricsText);
    return parsed.lines.flatMap(line => line.words.flatMap(word => word.syllables));
  }, [lyricsText]);

  /** All recognized notes in reading order (pages sorted). */
  const accumulatedNotes = useMemo(() => {
    const keys = [...pageResults.keys()].sort((a, b) => a - b);
    const out: OmrNote[] = [];
    for (const k of keys) {
      for (const n of pageResults.get(k)?.notes ?? []) {
        if (out.length < MERGED_NOTE_CAP) out.push(n);
      }
    }
    return out;
  }, [pageResults]);

  const totalBeats = useMemo(
    () => accumulatedNotes.reduce((sum, n) => sum + n.beats, 0),
    [accumulatedNotes],
  );
  const uncertainCount = useMemo(
    () => accumulatedNotes.filter(n => n.lowConfidence).length,
    [accumulatedNotes],
  );
  /** Result of the CURRENT page (drives the dots on the sheet preview). */
  const currentPageResult = pageResults.get(pageKey) ?? null;

  const selectedSystemsSorted = useMemo(
    () => [...selectedSystems].sort((a, b) => a - b),
    [selectedSystems],
  );
  /** Any page with marked rows? (drives the whole-document selection hint) */
  const hasAnyRowMarks = useMemo(
    () => [...selectedSystemsByPage.values()].some(sel => sel.length > 0),
    [selectedSystemsByPage],
  );

  const canAnalyzeLines = !!image?.dataUrl && !isAnalyzing && !isRenderingPdf;
  const canRecognize =
    !!analysis && !!working && selectedSystems.length > 0 && !isRecognizing && !isAnalyzing;
  const canImport = accumulatedNotes.length > 0;
  const busy = isAnalyzing || isRecognizing || isRenderingPdf;

  // ── Stage resets ──
  const resetRecognitionState = useCallback(() => {
    setAnalysis(null);
    setWorking(null);
    // NOTE: the per-page ROW SELECTION intentionally survives page switches
    // and re-analyses (user request) — it lives in selectedSystemsByPage.
    setPickMode('none');
    setStartX(null);
    setEndX(null);
  }, []);

  const resetAll = useCallback(() => {
    resetRecognitionState();
    setPageResults(new Map());
    setPageAnalyses(new Map());
    setRecognizedSystemsByPage(new Map());
    setSelectedSystemsByPage(new Map());
    setManualEdit(false);
    setDocProgress(null);
    setConfirmReplace(false);
    setError(null);
  }, [resetRecognitionState]);

  // ── Step 1: pick an image or PDF (Tauri native picker or browser input) ──
  const loadPdf = useCallback(async (fileName: string, source: File | ArrayBuffer) => {
    setError(null);
    setIsRenderingPdf(true);
    try {
      const { pages, totalPages } = await renderPdfToPageImages(source, {
        maxPages: MAX_PDF_PAGES,
      });
      if (pages.length === 0) {
        setError(t('editor.midiImport.sheetMusic.pdfRenderError'));
        return;
      }
      setPdfPages(pages);
      setPdfFileName(fileName);
      setPdfTotalPages(totalPages);
      setCurrentPageIndex(0);
      resetAll();
      setImage({
        dataUrl: pages[0].dataUrl,
        fileName: `${fileName} (S. 1/${pages.length})`,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SheetMusic] PDF rendering failed:', err);
      setError(t('editor.midiImport.sheetMusic.pdfRenderError'));
    } finally {
      setIsRenderingPdf(false);
    }
  }, [t, resetAll]);

  const handlePickedFile = useCallback(async (file: File | null) => {
    if (!file) return; // cancelled
    resetAll();
    setPdfPages(null);
    setPdfFileName(null);

    if (isPdfFile(file.name, file.type)) {
      await loadPdf(file.name, file);
      return;
    }

    const mimeType = guessMimeType(file.name, file.type);
    if (!mimeType) {
      setError(t('editor.midiImport.sheetMusic.error'));
      return;
    }
    const dataUrl = await new Promise<string | null>(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!dataUrl) {
      setError(t('editor.midiImport.sheetMusic.error'));
      return;
    }
    setImage({ dataUrl, fileName: file.name });
  }, [t, loadPdf, resetAll]);

  const handleChooseFile = useCallback(async () => {
    if (!isTauri()) {
      fileInputRef.current?.click();
      return;
    }

    // ── Tauri: native file picker (image OR PDF) ──
    resetAll();
    setPdfPages(null);
    setPdfFileName(null);

    const title = t('editor.midiImport.sheetMusic.title');
    try {
      const path = await nativePickFileOpen(title, 'Notenblatt', [...IMAGE_EXTENSIONS, 'pdf']);
      if (!path) return; // user cancelled
      const fileName = path.split(/[/\\]/).pop() || path;
      const mimeType = guessMimeType(fileName);
      if (mimeType === 'application/pdf') {
        const base64 = await nativeReadFileBytes(path);
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        await loadPdf(fileName, bytes.buffer);
        return;
      }
      if (!mimeType) {
        setError(t('editor.midiImport.sheetMusic.error'));
        return;
      }
      const base64 = await nativeReadFileBytes(path);
      setImage({
        dataUrl: `data:${mimeType};base64,${base64}`,
        fileName,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SheetMusic] Native image read failed:', err);
      setError(t('editor.midiImport.sheetMusic.error'));
    }
  }, [t, loadPdf, resetAll]);

  /** Switch the visible PDF page — analysis state resets; results AND the
   *  page's marked staff rows stay (persistent per-page selection). */
  const goToPage = useCallback((index: number) => {
    if (!pdfPages) return;
    const clamped = Math.max(0, Math.min(pdfPages.length - 1, index));
    if (clamped === currentPageIndex) return;
    setCurrentPageIndex(clamped);
    resetRecognitionState();
    setImage({
      dataUrl: pdfPages[clamped].dataUrl,
      fileName: `${pdfFileName ?? 'PDF'} (S. ${clamped + 1}/${pdfPages.length})`,
    });
    // Restore the cached analysis for this page (whole-document run or an
    // earlier manual analysis) so bands + note dots display instantly.
    // `working` is NOT restored (memory) — re-running "Notenlinien analysieren"
    // rebuilds it for another manual recognition.
    const cached = pageAnalyses.get(clamped);
    if (cached && cached.systems.length > 0) setAnalysis(cached);
  }, [pdfPages, currentPageIndex, pdfFileName, resetRecognitionState, pageAnalyses]);

  // ── Step 2: staff line analysis (deterministic, client-side) ──
  const handleAnalyzeLines = useCallback(async () => {
    if (!image?.dataUrl || isAnalyzing || isRenderingPdf) return;
    setError(null);
    setConfirmReplace(false);
    setIsAnalyzing(true);
    // Let the spinner paint before the synchronous pixel math blocks the tab.
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const workingImage = await loadImageToWorkingData(image.dataUrl);
      const bitmap = binarizeForRecognition(workingImage.imageData);
      const sheet = detectStaffSystems(bitmap);
      setWorking({ bitmap, width: workingImage.width, height: workingImage.height });
      setAnalysis(sheet);
      // Cache the per-page analysis so browsing back to this page (or the
      // whole-document run) can display bands + dots without re-running it.
      setPageAnalyses(prev => {
        const next = new Map(prev);
        next.set(pageKey, sheet);
        return next;
      });
      // Keep the page's persistent row selection, but drop indices that no
      // longer exist after the re-analysis (defensive — the same input
      // normally re-detects the same systems).
      setSelectedSystemsByPage(prev => {
        const cur = prev.get(pageKey);
        if (!cur || cur.length === 0) return prev;
        const valid = cur.filter(i => sheet.systems.some(s => s.index === i));
        if (valid.length === cur.length) return prev;
        const next = new Map(prev);
        next.set(pageKey, valid);
        return next;
      });
      setStartX(null);
      setEndX(null);
      setPickMode('none');
      // If the image was downscaled, display EXACTLY the working image so
      // the overlay coordinates match the analysis coordinates.
      setImage(prev =>
        prev && prev.dataUrl !== workingImage.dataUrl
          ? { ...prev, dataUrl: workingImage.dataUrl }
          : prev,
      );
      if (sheet.systems.length === 0) {
        setError(t('editor.midiImport.sheetMusic.noSystems'));
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SheetMusic] Staff line analysis failed:', err);
      setError(t('editor.midiImport.sheetMusic.error'));
      setAnalysis(null);
      setWorking(null);
    } finally {
      setIsAnalyzing(false);
    }
  }, [image, isAnalyzing, isRenderingPdf, t, pageKey]);

  // ── Manual recognition post-processing (user request) ──
  // Marker cycle on the current page's result: yellow (unsicher) → click =
  // green (sicher); green → click = removed. Clicking a RED chord-shadow
  // circle or an EMPTY area inside a recognized staff band ADDS a point
  // (pitch = the exact recognition geometry for that head position).
  const mutateCurrentPageResult = useCallback(
    (fn: (prev: RecognizeResult) => RecognizeResult) => {
      setPageResults(prev => {
        const cur = prev.get(pageKey);
        if (!cur) return prev;
        const next = new Map(prev);
        next.set(pageKey, fn(cur));
        return next;
      });
    },
    [pageKey],
  );

  /** systemOffset (index into the recognition run's system list) of a page
   *  system — derived from the run's recorded system order. */
  const systemOffsetFor = useCallback(
    (sysIndex: number): number => {
      const run = recognizedSystemsByPage.get(pageKey);
      if (run && run.length > 0) return run.filter(i => i < sysIndex).length;
      // No run recorded (defensive) — fall back to the page order
      // (system indices are 1-based in reading order).
      return Math.max(0, sysIndex - 1);
    },
    [recognizedSystemsByPage, pageKey],
  );

  const handleManualEditClick = useCallback(
    (x: number, y: number, displayScale: number) => {
      const result = pageResults.get(pageKey);
      if (!result) return;
      const space = Math.max(6, result.space || analysis?.systems[0]?.space || 12);
      // The WHOLE marker must be clickable (user request: "man muss sehr
      // mittig klicken" was the bug). The manual-edit dots render 16 px
      // (w-4 h-4) in DISPLAY pixels — the hit radius is derived from that
      // visible size (+ a click margin) and converted to working-image px.
      // Notes never sit so densely that markers overlap, so the
      // nearest-marker-wins rule inside the radius is safe.
      const hitRadius = Math.max(10, space * 0.9, 12 * displayScale);

      // 1) Nearest recognized note within the hit radius → marker cycle.
      let noteIdx = -1;
      let noteDist = Number.POSITIVE_INFINITY;
      result.notes.forEach((n, i) => {
        const d = Math.hypot(n.x - x, n.y - y);
        if (d < noteDist) {
          noteDist = d;
          noteIdx = i;
        }
      });
      if (noteIdx >= 0 && noteDist <= hitRadius) {
        mutateCurrentPageResult(prev => {
          const notes = [...prev.notes];
          const hit = notes[noteIdx];
          if (hit.lowConfidence) {
            // yellow (unsicher) → green (sicher)
            notes[noteIdx] = { ...hit, lowConfidence: false };
          } else {
            // green (sicher) → removed
            notes.splice(noteIdx, 1);
          }
          return { ...prev, notes };
        });
        return;
      }

      // 2) Nearest RED chord-shadow circle within the hit radius → promote
      //    the skipped chord note to a real point.
      let shadowIdx = -1;
      let shadowDist = Number.POSITIVE_INFINITY;
      result.chordShadows.forEach((c, i) => {
        const d = Math.hypot(c.x - x, c.y - y);
        if (d < shadowDist) {
          shadowDist = d;
          shadowIdx = i;
        }
      });
      if (shadowIdx >= 0 && shadowDist <= hitRadius) {
        const shadow = result.chordShadows[shadowIdx];
        const sys = analysis?.systems.find(
          s => shadow.y >= s.bandTop && shadow.y <= s.bandBottom,
        );
        if (!sys) return;
        const offset = systemOffsetFor(sys.index);
        // Chord note: same duration as the chord's main note (same x slot).
        const main = result.notes.find(
          n => n.systemOffset === offset && Math.abs(n.x - shadow.x) < 0.6 * sys.space,
        );
        const added: OmrNote = {
          midi: headYToMidi(sys, shadow.y, clef, keySignature),
          beats: Math.max(0.25, main ? main.beats : 1),
          x: shadow.x,
          y: shadow.y,
          systemOffset: offset,
          filled: true,
          hasStem: true,
          flagOrBeamCount: 0,
          dotted: false,
          lowConfidence: false,
        };
        mutateCurrentPageResult(prev => ({
          ...prev,
          notes: sortNotesInReadingOrder([...prev.notes, added]),
          chordShadows: prev.chordShadows.filter((_, i) => i !== shadowIdx),
        }));
        return;
      }

      // 3) Empty area inside a recognized staff band → add a point.
      const sys = analysis?.systems.find(
        s => y >= s.bandTop && y <= s.bandBottom,
      );
      if (!sys) return;
      const added: OmrNote = {
        midi: headYToMidi(sys, y, clef, keySignature),
        beats: 1,
        x,
        y,
        systemOffset: systemOffsetFor(sys.index),
        filled: true,
        hasStem: true,
        flagOrBeamCount: 0,
        dotted: false,
        lowConfidence: false,
      };
      mutateCurrentPageResult(prev => ({
        ...prev,
        notes: sortNotesInReadingOrder([...prev.notes, added]),
      }));
    },
    [pageResults, pageKey, analysis, clef, keySignature, systemOffsetFor, mutateCurrentPageResult],
  );

  // ── Click on the sheet preview: manual marker editing, start/end point
  //    picking, or toggling a staff-row selection (per page, persistent) ──
  const handleOverlayClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!analysis || analysis.systems.length === 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * analysis.width;
      const y = ((e.clientY - rect.top) / rect.height) * analysis.height;
      // Working-image px per DISPLAYED px — the manual-edit hit radius must
      // cover the whole VISIBLE marker, and markers live in display pixels.
      const displayScale = rect.width > 0 ? analysis.width / rect.width : 1;

      // Manual post-processing takes precedence over band toggles and
      // start/end picking — the clicks target the marker dots here.
      if (manualEdit) {
        handleManualEditClick(x, y, displayScale);
        return;
      }

      if (pickMode === 'start') {
        setStartX(Math.max(0, Math.min(analysis.width - 1, x)));
        setPickMode('none');
        return;
      }
      if (pickMode === 'end') {
        setEndX(Math.max(0, Math.min(analysis.width - 1, x)));
        setPickMode('none');
        return;
      }
      // Toggle the system whose band contains the click — in the page's
      // persistent selection map.
      const hit = analysis.systems.find(sys => y >= sys.bandTop && y <= sys.bandBottom);
      if (!hit) return;
      setSelectedSystemsByPage(prev => {
        const cur = prev.get(pageKey) ?? [];
        const next = new Map(prev);
        next.set(
          pageKey,
          cur.includes(hit.index)
            ? cur.filter(i => i !== hit.index)
            : [...cur, hit.index],
        );
        return next;
      });
    },
    [analysis, pickMode, manualEdit, pageKey, handleManualEditClick],
  );

  // ── Step 3: deterministic note recognition ──
  const handleRecognize = useCallback(async () => {
    if (!analysis || !working || selectedSystems.length === 0 || isRecognizing) return;
    setError(null);
    setIsRecognizing(true);
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const systems = selectedSystemsSorted
        .map(idx => analysis.systems.find(sys => sys.index === idx))
        .filter((sys): sys is NonNullable<typeof sys> => !!sys);
      const result = recognizeNotes(working.bitmap, {
        systems,
        startX,
        endX,
        clef,
        keySignature,
      });
      if (result.notes.length === 0 && result.chordShadows.length === 0) {
        setError(t('editor.midiImport.sheetMusic.noNotes'));
      }
      setPageResults(prev => {
        const next = new Map(prev);
        next.set(pageKey, result);
        return next;
      });
      // Record the systems this run used — manual dot insertions map staff
      // bands to the result's systemOffset through this list.
      setRecognizedSystemsByPage(prev => {
        const next = new Map(prev);
        next.set(pageKey, selectedSystemsSorted);
        return next;
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SheetMusic] Note recognition failed:', err);
      setError(t('editor.midiImport.sheetMusic.error'));
    } finally {
      setIsRecognizing(false);
    }
  }, [analysis, working, selectedSystems.length, isRecognizing, selectedSystemsSorted, startX, endX, clef, keySignature, t, pageKey]);

  // ── Step 3b: whole-document recognition (user request) ──
  // The Notenblatt recognition shall work for the WHOLE document — all pages
  // in ONE run, not one page at a time. Every rendered PDF page goes through
  // the full pipeline (binarize → staff detect → recognize ALL systems, the
  // auto clef-zone cut replaces manual start/end points); the per-page
  // results accumulate in reading order exactly like the manual flow.
  const handleRecognizeDocument = useCallback(async () => {
    if (!pdfPages || pdfPages.length === 0 || isRecognizing || isAnalyzing) return;
    setError(null);
    setIsRecognizing(true);
    setDocProgress({ done: 0, total: pdfPages.length });
    // Let the spinner paint before the synchronous pixel math blocks the tab.
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const nextResults = new Map(pageResults);
      const nextAnalyses = new Map(pageAnalyses);
      const nextRecognized = new Map(recognizedSystemsByPage);
      let pagesWithNotes = 0;
      for (let index = 0; index < pdfPages.length; index++) {
        const page = pdfPages[index];
        const workingImage = await loadImageToWorkingData(page.dataUrl);
        const bitmap = binarizeForRecognition(workingImage.imageData);
        const sheet = detectStaffSystems(bitmap);
        if (sheet.systems.length > 0) {
          nextAnalyses.set(index, sheet);
          // User request: only the rows MARKED on this page are considered for
          // the import — pages without a marking keep the previous "all
          // systems" behaviour.
          const marked = selectedSystemsByPage.get(index);
          const systemsForPage =
            marked && marked.length > 0
              ? sheet.systems.filter(sys => marked.includes(sys.index))
              : sheet.systems;
          if (systemsForPage.length > 0) {
            const result = recognizeNotes(bitmap, {
              systems: systemsForPage,
              startX: null,
              endX: null,
              clef,
              keySignature,
            });
            nextResults.set(index, result);
            nextRecognized.set(index, systemsForPage.map(s => s.index));
            if (result.notes.length > 0) pagesWithNotes++;
          }
        }
        setDocProgress({ done: index + 1, total: pdfPages.length });
        // Yield to the event loop between pages so the progress can paint.
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      setPageResults(nextResults);
      setPageAnalyses(nextAnalyses);
      setRecognizedSystemsByPage(nextRecognized);
      // Jump to the LAST page so the user sees how the document ends; the
      // cached analysis makes its bands + note dots render instantly.
      const last = pdfPages.length - 1;
      setCurrentPageIndex(last);
      setImage({
        dataUrl: pdfPages[last].dataUrl,
        fileName: `${pdfFileName ?? 'PDF'} (S. ${last + 1}/${pdfPages.length})`,
      });
      resetRecognitionState();
      const lastSheet = nextAnalyses.get(last);
      if (lastSheet) setAnalysis(lastSheet);
      if (pagesWithNotes === 0) {
        setError(t('editor.midiImport.sheetMusic.noNotes'));
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('[SheetMusic] Whole-document recognition failed:', err);
      setError(t('editor.midiImport.sheetMusic.error'));
    } finally {
      setIsRecognizing(false);
      setDocProgress(null);
    }
  }, [pdfPages, isRecognizing, isAnalyzing, pageResults, pageAnalyses, recognizedSystemsByPage, selectedSystemsByPage, clef, keySignature, pdfFileName, resetRecognitionState, t]);

  // ── Step 4a: build final notes + emit via the MIDI import contract ──
  const emitImport = useCallback(() => {
    if (accumulatedNotes.length === 0) return;

    const safeTempo = Math.max(20, Math.min(300, Math.round(tempo)));
    const msPerQuarter = 60000 / safeTempo;

    // Linear timing: startTime = cumulative sum of the previous notes' beats.
    let cumulativeBeats = 0;
    const notes: Note[] = accumulatedNotes.map((n, i) => {
      const pitch = Math.max(0, Math.min(127, n.midi + transpose));
      const startTime = Math.round(cumulativeBeats * msPerQuarter);
      const duration = Math.max(50, Math.round(n.beats * msPerQuarter));
      cumulativeBeats += n.beats;
      return {
        id: uuidv4(),
        pitch,
        frequency: midiPitchToFrequency(pitch),
        startTime,
        duration,
        lyric: i < syllables.length ? syllables[i] : '~',
        isBonus: false,
        isGolden: false,
        isRap: false,
        isFreestyle: false,
      } satisfies Note;
    });

    onImport({ notes, bpm: safeTempo, gap: 0 });
  }, [accumulatedNotes, tempo, transpose, syllables, onImport]);

  // ── Step 4b: ghost overlay (comparison notes on the editor beat grid) ──
  // When the song already has notes, the ghost notes are ALIGNED 1:1 to them
  // (user request): ghost note i is placed on the FIRST TICK of existing
  // note i — starting with the first note, then on the first tick of each
  // next note — EXACTLY, without any grid rounding (a rounded beat would
  // visibly miss notes that do not sit on the beat grid). Ghost notes beyond
  // the existing count continue sequentially behind the last placed ghost
  // note (they are NOT appended behind the existing notes).
  const emitGhost = useCallback(() => {
    if (accumulatedNotes.length === 0) return;
    const starts = existingNotesStartBeats;
    // Continuation head: beat where the next unaligned ghost note starts
    // (only relevant once the existing notes are used up).
    let beat = 0;
    const comparison: ComparisonNote[] = accumulatedNotes.map((n, i) => {
      const aligned = starts[i];
      const noteBeat = Number.isFinite(aligned) ? Math.max(0, aligned) : beat;
      const entry: ComparisonNote = {
        beat: noteBeat,
        lengthBeats: Math.max(0.25, Math.round(n.beats * 4) / 4),
        pitch: Math.max(0, Math.min(127, n.midi + transpose)),
      };
      beat = noteBeat + n.beats;
      return entry;
    });
    onImportComparison(comparison);
  }, [accumulatedNotes, transpose, onImportComparison, existingNotesStartBeats]);

  const handleImportClick = useCallback(() => {
    if (!canImport) return;
    if (hasExistingNotes) {
      setConfirmReplace(true);
      return;
    }
    emitImport();
  }, [canImport, hasExistingNotes, emitImport]);

  const closeDialog = useCallback(() => {
    setConfirmReplace(false);
    setPickMode('none');
    onOpenChange(false);
  }, [onOpenChange]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4"
      onClick={closeDialog}
      role="dialog"
      aria-modal="true"
      aria-label={t('editor.midiImport.sheetMusic.title')}
      data-testid="sheet-music-overlay"
    >
      <Card
        className="bg-slate-900 border-slate-700 text-white w-full max-w-3xl max-h-[92vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
        data-testid="sheet-music-dialog"
      >
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle className="text-xl flex items-center gap-2">
            <ScanLine className="w-5 h-5 text-cyan-400" />
            {t('editor.midiImport.sheetMusic.title')}
          </CardTitle>
          <Button
            variant="ghost"
            size="sm"
            onClick={closeDialog}
            className="text-slate-400 hover:text-white"
            aria-label={t('editor.midiImport.cancel')}
          >
            <X className="w-4 h-4" />
          </Button>
        </CardHeader>

        <CardContent className="flex-1 overflow-y-auto space-y-5">
          {error && (
            <div
              className="bg-red-500/20 border border-red-500/50 text-red-400 rounded-lg p-3 text-sm flex items-start gap-2"
              role="alert"
              data-testid="sheet-music-error"
            >
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              {error}
            </div>
          )}

          <p className="text-xs text-slate-500">
            {t('editor.midiImport.sheetMusic.description')}
          </p>

          {/* Section 1: upload + staff line analysis */}
          <div className="space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,application/pdf,.pdf"
              className="hidden"
              aria-label={t('editor.midiImport.sheetMusic.chooseFile')}
              data-testid="sheet-music-file-input"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                e.target.value = '';
                void handlePickedFile(file);
              }}
            />
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                variant="outline"
                onClick={handleChooseFile}
                disabled={busy}
                className="border-slate-600 text-slate-300 hover:text-white hover:bg-white/10"
                data-testid="sheet-music-choose-image"
              >
                <Upload className="w-4 h-4" />
                {t('editor.midiImport.sheetMusic.chooseFile')}
              </Button>
              <Button
                variant="outline"
                onClick={handleAnalyzeLines}
                disabled={!canAnalyzeLines}
                className="border-cyan-500/60 text-cyan-300 hover:text-white hover:bg-cyan-500/20 disabled:opacity-40"
                data-testid="sheet-music-analyze-lines"
              >
                {isAnalyzing ? (
                  <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                ) : (
                  <ListMusic className="w-4 h-4" />
                )}
                {isAnalyzing
                  ? t('editor.midiImport.sheetMusic.analyzingLines')
                  : t('editor.midiImport.sheetMusic.analyzeLines')}
              </Button>
              {image && (
                <span
                  className="text-xs text-slate-500 truncate max-w-[220px]"
                  data-testid="sheet-music-image-loaded"
                  title={image.fileName}
                >
                  {pdfFileName && pdfPages ? (
                    <span className="inline-flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5 text-red-400/80 shrink-0" aria-hidden />
                      {pdfFileName}
                    </span>
                  ) : (
                    image.fileName
                  )}
                </span>
              )}
            </div>

            {/* ── Sheet preview with interactive overlay ──
                FIX (overlay mismatch): the click layer must cover the ENTIRE
                image, not the visible scroll viewport. `absolute inset-0` on
                the SCROLL container only spans its (max-h-380px) padding box —
                bands and note dots were compressed into the top region while
                the real systems spread across the whole page. The extra
                `relative w-full` frame shrink-wraps to the image height, so
                inset-0 on it covers every pixel of the sheet. */}
            {image?.dataUrl && (
              <div
                className="border border-slate-700 rounded-lg bg-slate-950/60 p-2 flex justify-center"
                data-testid="sheet-music-preview-wrap"
              >
                <div
                  className="relative max-h-[380px] overflow-y-auto editor-panel-scroll"
                  data-testid="sheet-music-preview-scroll"
                >
                  <div className="relative w-full" data-testid="sheet-music-preview-frame">
                    <img
                      src={image.dataUrl}
                      alt={t('editor.midiImport.sheetMusic.title')}
                      className="block w-full select-none pointer-events-none"
                      data-testid="sheet-music-preview"
                      draggable={false}
                    />
                    {analysis && (
                      <div
                        className={cn(
                          'absolute inset-0',
                          manualEdit || pickMode !== 'none'
                            ? 'cursor-crosshair'
                            : 'cursor-pointer',
                        )}
                        onClick={handleOverlayClick}
                        data-testid="sheet-music-click-layer"
                      >
                        {/* Detected staff systems — clickable bands */}
                        {analysis.systems.map(sys => {
                          const selected = selectedSystems.includes(sys.index);
                          const topPct = (sys.bandTop / analysis.height) * 100;
                          const heightPct =
                            ((sys.bandBottom - sys.bandTop) / analysis.height) * 100;
                          return (
                            <div
                              key={sys.index}
                              className={cn(
                                'absolute left-0 right-0 rounded-sm border transition-colors',
                                // In manual edit mode the bands step back —
                                // the marker dots are the click targets.
                                manualEdit && 'opacity-30',
                                selected
                                  ? 'bg-cyan-500/20 border-cyan-400/70'
                                  : 'bg-white/[0.03] border-slate-500/40 hover:bg-white/[0.07]',
                              )}
                              style={{
                                top: `${topPct}%`,
                                height: `${heightPct}%`,
                              }}
                              data-testid={`sheet-music-system-band-${sys.index}`}
                            >
                              <span
                                className={cn(
                                  'absolute left-1 -top-0.5 px-1.5 py-px rounded-b text-[10px] font-mono font-semibold',
                                  selected
                                    ? 'bg-cyan-400 text-slate-900'
                                    : 'bg-slate-700/90 text-slate-300',
                                )}
                              >
                                {sys.index}
                              </span>
                            </div>
                          );
                        })}
                        {/* Start / end cut lines */}
                        {startX !== null && (
                          <div
                            className="absolute top-0 bottom-0 border-l-2 border-dashed border-cyan-300"
                            style={{ left: `${(startX / analysis.width) * 100}%` }}
                            data-testid="sheet-music-start-line"
                          >
                            <span className="absolute top-0 left-0.5 px-1 rounded bg-cyan-400 text-slate-900 text-[9px] font-semibold">
                              {t('editor.midiImport.sheetMusic.startLabel')}
                            </span>
                          </div>
                        )}
                        {endX !== null && (
                          <div
                            className="absolute top-0 bottom-0 border-l-2 border-dashed border-rose-400"
                            style={{ left: `${(endX / analysis.width) * 100}%` }}
                            data-testid="sheet-music-end-line"
                          >
                            <span className="absolute top-0 left-0.5 px-1 rounded bg-rose-400 text-slate-900 text-[9px] font-semibold">
                              {t('editor.midiImport.sheetMusic.endLabel')}
                            </span>
                          </div>
                        )}
                        {/* Recognized note dots (current page only) — in manual
                            edit mode they grow into hover-highlighted click
                            targets (yellow = unsicher, green = sicher). */}
                        {currentPageResult?.notes.map((n, i) => (
                          <span
                            key={`dot-${i}`}
                            className={cn(
                              'absolute rounded-full -translate-x-1/2 -translate-y-1/2 ring-1 ring-slate-900/80',
                              manualEdit
                                ? 'w-4 h-4 z-10 cursor-pointer transition-transform hover:scale-125 hover:ring-2 hover:ring-white/90'
                                : 'w-2.5 h-2.5',
                              n.lowConfidence
                                ? 'bg-amber-400'
                                : 'bg-emerald-400',
                            )}
                            style={{
                              left: `${(n.x / analysis.width) * 100}%`,
                              top: `${(n.y / analysis.height) * 100}%`,
                            }}
                            title={`${midiToName(n.midi)} · ${n.beats}${n.lowConfidence ? ' · ' + sm('dotUncertain') : ''}`}
                            data-testid={`sheet-music-note-dot-${i}`}
                          />
                        ))}
                        {currentPageResult?.chordShadows.map((c, i) => (
                          <span
                            key={`shadow-${i}`}
                            className={cn(
                              'absolute rounded-full border border-rose-400 bg-rose-400/20 -translate-x-1/2 -translate-y-1/2',
                              manualEdit
                                ? 'w-4 h-4 z-10 cursor-pointer transition-transform hover:scale-125 hover:bg-rose-400/50'
                                : 'w-2.5 h-2.5',
                            )}
                            style={{
                              left: `${(c.x / analysis.width) * 100}%`,
                              top: `${(c.y / analysis.height) * 100}%`,
                            }}
                            title={sm('dotShadow')}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* ── PDF page navigation (kept from the previous flow) ── */}
            {pdfPages && pdfPages.length > 0 && (
              <div
                className="space-y-2 border border-slate-700/70 rounded-lg bg-slate-900/60 p-2.5"
                data-testid="sheet-music-pdf-pages"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-red-400/80 shrink-0" aria-hidden />
                    <span
                      className="text-xs text-slate-400 font-mono truncate"
                      data-testid="sheet-music-pdf-page-indicator"
                    >
                      {t('editor.midiImport.sheetMusic.pdfPage')
                        .replace('{page}', String(currentPageIndex + 1))
                        .replace('{total}', String(pdfPages.length))}
                    </span>
                    {pdfTotalPages > pdfPages.length && (
                      <span
                        className="text-[10px] text-amber-500/80"
                        title={t('editor.midiImport.sheetMusic.pdfPageCapHint')}
                      >
                        {t('editor.midiImport.sheetMusic.pdfPageCap').replace('{max}', String(pdfPages.length))}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => goToPage(currentPageIndex - 1)}
                      disabled={currentPageIndex === 0 || busy}
                      aria-label={t('editor.midiImport.sheetMusic.pdfPrevPage')}
                      className="text-slate-400 hover:text-white h-7 w-7 p-0"
                      data-testid="sheet-music-pdf-prev"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => goToPage(currentPageIndex + 1)}
                      disabled={currentPageIndex >= pdfPages.length - 1 || busy}
                      aria-label={t('editor.midiImport.sheetMusic.pdfNextPage')}
                      className="text-slate-400 hover:text-white h-7 w-7 p-0"
                      data-testid="sheet-music-pdf-next"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>

                <div
                  className="flex gap-2 overflow-x-auto pb-1 editor-panel-scroll"
                  role="tablist"
                  aria-label={t('editor.midiImport.sheetMusic.pdfPages')}
                >
                  {pdfPages.map((page, index) => {
                    const markedRows = selectedSystemsByPage.get(index) ?? [];
                    return (
                    <button
                      key={page.pageNumber}
                      type="button"
                      role="tab"
                      aria-selected={index === currentPageIndex}
                      onClick={() => goToPage(index)}
                      disabled={busy}
                      data-testid={`sheet-music-pdf-thumb-${index + 1}`}
                      title={t('editor.midiImport.sheetMusic.pdfPage')
                        .replace('{page}', String(index + 1))
                        .replace('{total}', String(pdfPages.length))}
                      className={cn(
                        'relative shrink-0 rounded border overflow-hidden transition-all',
                        index === currentPageIndex
                          ? 'border-cyan-400 ring-1 ring-cyan-400/60'
                          : 'border-slate-700 hover:border-slate-500 opacity-70 hover:opacity-100',
                      )}
                    >
                      <img
                        src={page.dataUrl}
                        alt=""
                        className="h-16 w-auto object-contain bg-white pointer-events-none"
                        loading="lazy"
                      />
                      {/* Marked rows badge — makes the persistent per-page
                          selection visible at a glance while browsing. */}
                      {markedRows.length > 0 && (
                        <span
                          className="absolute top-0.5 left-0.5 bg-cyan-500 text-white text-[9px] font-mono font-bold px-1 rounded-sm shadow"
                          data-testid={`sheet-music-pdf-thumb-selection-${index + 1}`}
                          title={sm('pageSelectionChip')
                            .replace('{page}', String(index + 1))
                            .replace('{count}', String(markedRows.length))}
                        >
                          {markedRows.length}
                        </span>
                      )}
                      <span className="absolute bottom-0 right-0 bg-black/70 text-white text-[9px] font-mono px-1 rounded-tl">
                        {page.pageNumber}
                      </span>
                    </button>
                    );
                  })}
                </div>

                {/* Whole-document recognition (user request) — every page in
                    one run; the per-page results accumulate in reading order. */}
                <div
                  className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-700/60"
                  data-testid="sheet-music-doc-actions"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleRecognizeDocument}
                    disabled={!pdfPages || pdfPages.length === 0 || busy}
                    className="border-cyan-500/60 text-cyan-300 hover:text-white hover:bg-cyan-500/20 disabled:opacity-40"
                    data-testid="sheet-music-recognize-document"
                  >
                    {docProgress ? (
                      <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <ScanLine className="w-3.5 h-3.5" />
                    )}
                    {docProgress
                      ? t('editor.midiImport.sheetMusic.docProgress')
                          .replace('{done}', String(docProgress.done))
                          .replace('{total}', String(docProgress.total))
                      : t('editor.midiImport.sheetMusic.recognizeDocument')}
                  </Button>
                  <span className="text-[10px] text-slate-500">
                    {t('editor.midiImport.sheetMusic.docHint')}
                  </span>
                  {hasAnyRowMarks && (
                    <span
                      className="text-[10px] text-cyan-300/80"
                      data-testid="sheet-music-doc-selection-hint"
                    >
                      {sm('docSelectionHint')}
                    </span>
                  )}
                </div>
              </div>
            )}

            {isRenderingPdf && (
              <div
                className="flex items-center gap-3 bg-slate-800/60 border border-slate-700 rounded-lg p-3 text-sm text-slate-300"
                role="status"
                data-testid="sheet-music-pdf-rendering"
              >
                <div className="w-4 h-4 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                {t('editor.midiImport.sheetMusic.pdfRendering')}
              </div>
            )}
          </div>

          {/* Section 2: system selection + start/end points + recognition */}
          {analysis && analysis.systems.length > 0 && (
            <>
              <Separator className="bg-slate-700" />
              <div className="space-y-3" data-testid="sheet-music-selection-panel">
                <p className="text-xs text-slate-400">
                  {t('editor.midiImport.sheetMusic.systemsHint').replace(
                    '{count}',
                    String(analysis.systems.length),
                  )}
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPickMode(prev => (prev === 'start' ? 'none' : 'start'))}
                    disabled={selectedSystems.length === 0 || busy}
                    className={cn(
                      'border-slate-600',
                      pickMode === 'start'
                        ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/70'
                        : 'text-slate-300 hover:text-white hover:bg-white/10',
                    )}
                    data-testid="sheet-music-start-btn"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {t('editor.midiImport.sheetMusic.startPoint')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPickMode(prev => (prev === 'end' ? 'none' : 'end'))}
                    disabled={selectedSystems.length === 0 || busy}
                    className={cn(
                      'border-slate-600',
                      pickMode === 'end'
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/70'
                        : 'text-slate-300 hover:text-white hover:bg-white/10',
                    )}
                    data-testid="sheet-music-end-btn"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    {t('editor.midiImport.sheetMusic.endPoint')}
                  </Button>
                  <Button
                    onClick={handleRecognize}
                    disabled={!canRecognize}
                    className="bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500 disabled:opacity-50"
                    data-testid="sheet-music-recognize"
                  >
                    {isRecognizing ? (
                      <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <ScanLine className="w-4 h-4" />
                    )}
                    {isRecognizing
                      ? t('editor.midiImport.sheetMusic.recognizing')
                      : t('editor.midiImport.sheetMusic.recognize')}
                  </Button>
                </div>
                <p
                  className="text-[11px] text-slate-500"
                  data-testid="sheet-music-selection-status"
                >
                  {t('editor.midiImport.sheetMusic.selectedSystems').replace(
                    '{systems}',
                    selectedSystemsSorted.length > 0
                      ? selectedSystemsSorted.map(i => `${i}`).join(', ')
                      : '–',
                  )}
                  {pickMode === 'start' && (
                    <span className="text-cyan-300">
                      {' '}
                      {t('editor.midiImport.sheetMusic.startPointHint')}
                    </span>
                  )}
                  {pickMode === 'end' && (
                    <span className="text-rose-300">
                      {' '}
                      {t('editor.midiImport.sheetMusic.endPointHint')}
                    </span>
                  )}
                  {pdfPages && pdfPages.length > 1 && (
                    <span
                      className="block mt-1 text-cyan-300/70"
                      data-testid="sheet-music-selection-persistent-hint"
                    >
                      {sm('selectionPersistentHint')}
                    </span>
                  )}
                </p>
              </div>
            </>
          )}

          {/* Clef + key signature — the two things geometry cannot know.
              Rendered as soon as an image/PDF is loaded (NOT only after the
              staff analysis): they also drive the whole-document recognition
              which runs without a prior per-page analysis. */}
          {image?.dataUrl && (
            <>
              <Separator className="bg-slate-700" />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-slate-400 text-xs flex items-center gap-1.5">
                    <Music4 className="w-3.5 h-3.5 text-cyan-400" />
                    {t('editor.midiImport.sheetMusic.clef')}
                  </Label>
                  <Select value={clef} onValueChange={(v) => setClef(v as ClefKind)}>
                    <SelectTrigger
                      className="bg-slate-800 border-slate-600"
                      data-testid="sheet-music-clef"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-slate-800 border-slate-600 text-white">
                      {CLEF_OPTIONS.map(opt => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {sm(opt.key)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-slate-400 text-xs flex items-center gap-1.5">
                    <Music4 className="w-3.5 h-3.5 text-purple-400" />
                    {t('editor.midiImport.sheetMusic.keySignature')}
                  </Label>
                  <Select
                    value={keySignatureLabel(keySignature)}
                    onValueChange={(v) => setKeySignature(parseInt(v, 10))}
                  >
                    <SelectTrigger
                      className="bg-slate-800 border-slate-600"
                      data-testid="sheet-music-key"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-slate-800 border-slate-600 text-white">
                      {KEY_SIGNATURE_OPTIONS.map(k => (
                        <SelectItem key={k} value={keySignatureLabel(k)}>
                          {k === 0
                            ? sm('keyNone')
                            : k > 0
                              ? sm('keySharps').replace('{n}', String(k))
                              : sm('keyFlats').replace('{n}', String(-k))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </>
          )}

          {/* Section 3: recognition result */}
          {accumulatedNotes.length > 0 && (
            <>
              <Separator className="bg-slate-700" />
              <div className="space-y-2.5" data-testid="sheet-music-result">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-slate-200">
                    <Music4 className="w-3.5 h-3.5 text-cyan-400" />
                    {t('editor.midiImport.sheetMusic.resultNotes').replace(
                      '{notes}',
                      String(accumulatedNotes.length),
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-800 border border-slate-700 text-xs text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {t('editor.midiImport.sheetMusic.resultUncertain').replace(
                      '{count}',
                      String(uncertainCount),
                    )}
                  </span>
                  <span className="font-mono text-xs text-slate-500 inline-flex items-center gap-1">
                    <Gauge className="w-3.5 h-3.5" />
                    {formatBeatsDuration(totalBeats, tempo)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPageResults(new Map())}
                    className="text-slate-400 hover:text-white h-7"
                    data-testid="sheet-music-clear-results"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {t('editor.midiImport.sheetMusic.clearResults')}
                  </Button>
                  {/* Manual post-processing toggle (user request) — cycles
                      markers on the CURRENT page's result and adds points. */}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setManualEdit(prev => !prev)}
                    disabled={!currentPageResult || busy}
                    aria-pressed={manualEdit}
                    className={cn(
                      'h-7 whitespace-nowrap',
                      manualEdit
                        ? 'text-amber-200 bg-amber-500/20 border border-amber-400/60'
                        : 'text-slate-400 hover:text-white',
                    )}
                    data-testid="sheet-music-manual-edit"
                  >
                    <PenLine className="w-3.5 h-3.5" />
                    {sm('manualEditButton')}
                  </Button>
                </div>

                {/* Manual edit hint — the marker cycle legend (visible while
                    the mode is active, applies to the current page's dots). */}
                {manualEdit && (
                  <div
                    className="flex items-start gap-2 bg-amber-500/10 border border-amber-500/40 rounded-lg p-2.5 text-[11px] text-amber-200/90"
                    data-testid="sheet-music-manual-edit-hint"
                  >
                    <PenLine className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden />
                    <span>{sm('manualEditHint')}</span>
                  </div>
                )}

                {/* Per-page chips (multi-page accumulation) */}
                {[...pageResults.keys()].sort((a, b) => a - b).length > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap" data-testid="sheet-music-page-chips">
                    {[...pageResults.keys()].sort((a, b) => a - b).map(k => (
                      <span
                        key={k}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-500/40 text-[10px] text-purple-300"
                      >
                        {t('editor.midiImport.sheetMusic.pageChip')
                          .replace('{page}', String(k + 1))
                          .replace('{notes}', String(pageResults.get(k)?.notes.length ?? 0))}
                        <button
                          type="button"
                          onClick={() =>
                            setPageResults(prev => {
                              const next = new Map(prev);
                              next.delete(k);
                              return next;
                            })
                          }
                          className="p-0.5 rounded hover:bg-purple-500/30"
                          aria-label={t('editor.midiImport.sheetMusic.clearResults')}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Note name preview (reading order) */}
                <div>
                  <p className="text-[11px] text-slate-500 mb-1">
                    {t('editor.midiImport.sheetMusic.notesPreview')}
                  </p>
                  <div
                    className="max-h-24 overflow-y-auto editor-panel-scroll bg-slate-950/60 border border-slate-700 rounded-lg p-2 text-[11px] font-mono leading-relaxed"
                    data-testid="sheet-music-preview-names"
                  >
                    {accumulatedNotes.slice(0, 120).map((n, i) => (
                      <span
                        key={i}
                        className={n.lowConfidence ? 'text-amber-300' : 'text-slate-300'}
                        title={n.lowConfidence ? sm('dotUncertain') : undefined}
                      >
                        {midiToName(n.midi)}
                        <span className="text-slate-600">·{n.beats}</span>
                        {i < accumulatedNotes.length - 1 && i < 119 ? ', ' : ''}
                      </span>
                    ))}
                    {accumulatedNotes.length > 120 && (
                      <span className="text-slate-600"> …</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Tempo / transposition / lyrics (same as before) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="sheet-music-tempo" className="text-slate-400 text-xs">
                    {t('editor.midiImport.sheetMusic.tempo')}
                  </Label>
                  <Input
                    id="sheet-music-tempo"
                    type="number"
                    value={tempo}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setTempo(Number.isNaN(parsed) ? 120 : Math.max(20, Math.min(300, parsed)));
                    }}
                    min={20}
                    max={300}
                    step={1}
                    className="bg-slate-800 border-slate-600 w-28 font-mono"
                    data-testid="sheet-music-tempo"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="sheet-music-transpose" className="text-slate-400 text-xs">
                    {t('editor.midiImport.sheetMusic.transpose')}
                  </Label>
                  <Input
                    id="sheet-music-transpose"
                    type="number"
                    value={transpose}
                    onChange={(e) => {
                      const parsed = parseInt(e.target.value, 10);
                      setTranspose(Number.isNaN(parsed) ? 0 : Math.max(-48, Math.min(48, parsed)));
                    }}
                    min={-48}
                    max={48}
                    step={1}
                    className="bg-slate-800 border-slate-600 w-28 font-mono"
                    data-testid="sheet-music-transpose"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="sheet-music-lyrics"
                  className="text-slate-400 text-xs flex items-center gap-1.5"
                >
                  <Music4 className="w-3.5 h-3.5 text-purple-400" />
                  {t('editor.midiImport.sheetMusic.lyricsOptional')}
                </Label>
                <Textarea
                  id="sheet-music-lyrics"
                  value={lyricsText}
                  onChange={(e) => setLyricsText(e.target.value)}
                  placeholder={t('editor.midiImport.lyricsPlaceholder')}
                  className="bg-slate-800 border-slate-600 min-h-[80px] font-mono text-sm"
                  data-testid="sheet-music-lyrics"
                />
                <p className="text-xs text-slate-600" data-testid="sheet-music-syllable-info">
                  {t('editor.midiImport.sheetMusic.syllableAssignment')
                    .replace('{syllables}', String(syllables.length))
                    .replace('{notes}', String(accumulatedNotes.length))}
                </p>
              </div>
            </>
          )}

          {/* Ghost hint (always visible once notes exist) */}
          {accumulatedNotes.length > 0 && (
            <p className="text-[11px] text-slate-500" data-testid="sheet-music-ghost-hint">
              <Ghost className="w-3.5 h-3.5 inline-block mr-1 text-purple-400" aria-hidden />
              {t('editor.midiImport.sheetMusic.ghostHint')}
              {existingNotesStartBeats.length > 0 && (
                <span className="block mt-1 text-purple-300/90">
                  {t('editor.midiImport.sheetMusic.ghostAlignHint')
                    .replace('{beat}', String(Math.round(existingNotesStartBeats[0] * 100) / 100))}
                </span>
              )}
            </p>
          )}

          {/* Actions */}
          <div className="flex justify-between items-center gap-2 pt-1 flex-wrap">
            <Button
              variant="outline"
              onClick={closeDialog}
              className="border-slate-600 text-slate-400"
            >
              {t('editor.midiImport.cancel')}
            </Button>

            {confirmReplace ? (
              <div
                className="flex items-center gap-2 flex-wrap bg-amber-500/10 border border-amber-500/40 rounded-lg p-2"
                data-testid="sheet-music-replace-confirm"
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-amber-200">
                      {t('editor.midiImport.importReplaceTitle')}
                    </p>
                    <p className="text-xs text-slate-400">
                      {t('editor.midiImport.sheetMusic.importReplaceHint')}
                    </p>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmReplace(false)}
                  className="border-slate-600 text-slate-300"
                >
                  {t('editor.midiImport.cancel')}
                </Button>
                <Button
                  size="sm"
                  onClick={emitImport}
                  className="bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500 text-white"
                  data-testid="sheet-music-replace-confirm-button"
                >
                  {t('editor.midiImport.confirm')}
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  variant="outline"
                  onClick={emitGhost}
                  disabled={!canImport}
                  className="border-purple-500/60 text-purple-300 hover:text-white hover:bg-purple-500/20 disabled:opacity-40"
                  data-testid="sheet-music-ghost-button"
                >
                  <Ghost className="w-4 h-4" />
                  {t('editor.midiImport.sheetMusic.importGhost')}
                </Button>
                <Button
                  onClick={handleImportClick}
                  disabled={!canImport}
                  className="bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-700 hover:to-purple-700 disabled:opacity-50"
                  data-testid="sheet-music-import-button"
                >
                  <ScanLine className="w-4 h-4" />
                  {t('editor.midiImport.sheetMusic.importNotes')}
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default SheetMusicDialog;
