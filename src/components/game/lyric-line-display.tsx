'use client';

import React, { useState, useEffect, memo } from 'react';
import { LyricLine } from '@/types/game';
import { StorageKeys, getString } from '@/lib/storage';
import type { GameMode } from '@/types/game';
import { lyricFillStateChanged } from './lyric-timing';

// Re-export canonical GameMode type so all consumers use the same union.
export type GameModeType = GameMode;



interface LyricLineDisplayProps {
  line: LyricLine;
  currentTime: number;
  playerColor: string;
  noteDisplayStyle?: string;
  notePerformance?: Map<string, Array<{ time: number; accuracy: number; hit: boolean }>>;
  gameMode?: GameModeType;
  missingWordsIndices?: number[];
  isBlindSection?: boolean;
  /** Hardcore blind mode: text hidden when notes visible */
  isBlindHardcore?: boolean;
  /** Hardcore Missing Words mode: hidden words stay hidden until song ends */
  hardcoreMissingWords?: boolean;
  /** Callback ref attached to the first singable note span (for pointer targeting) */
  firstNoteRef?: (_node: HTMLSpanElement | null) => void;
  /** Lyrics size setting: 'small', 'medium', or 'large' */
  lyricsSize?: string;
}

/**
 * LyricLineDisplay Component
 * Shows lyrics with karaoke-style color progression
 * Shows the COMPLETE LINE at once (line ends with "-" in txt file)
 * Supports different lyrics styles from settings and note display modes
 * 
 * UltraStar format notes:
 * - Trailing space in lyric = word boundary
 * - No space = syllable connected to next note
 * - Hyphen in lyric = word break / visual separator
 */
// Shared empty Map to avoid creating a new one on every render (defeats React.memo)
const EMPTY_NOTE_PERFORMANCE = new Map<string, Array<{ time: number; hit: boolean; accuracy: number }>>();

/**
 * R117 comparator — LyricLineDisplay re-renders ONLY when a visual boundary
 * is actually crossed. Every parent (SinglePlayerLyrics, DuetNoteHighway,
 * Battle Royale playing view) re-renders at the 25 ms store-tick rate during
 * gameplay; this component used to reconcile its FULL per-syllable span tree
 * (getStyleClasses + regexes + element creation for every note in the line) on
 * every single tick — a main render-load driver in every game mode, and the
 * heaviest exactly during the fly window before each line (the reported note
 * stutter). The rendered output only depends on each note's (isSung, isActive)
 * pair, so two times producing the same fill-state signature paint the exact
 * same tree → skip the render entirely. Renders then happen exactly at
 * syllable flips (a few per second) instead of 40× per second.
 */
function areLyricLineDisplayPropsEqual(
  prev: LyricLineDisplayProps,
  next: LyricLineDisplayProps,
): boolean {
  if (
    prev.line !== next.line ||
    prev.playerColor !== next.playerColor ||
    prev.noteDisplayStyle !== next.noteDisplayStyle ||
    prev.notePerformance !== next.notePerformance ||
    prev.gameMode !== next.gameMode ||
    prev.missingWordsIndices !== next.missingWordsIndices ||
    prev.isBlindSection !== next.isBlindSection ||
    prev.isBlindHardcore !== next.isBlindHardcore ||
    prev.hardcoreMissingWords !== next.hardcoreMissingWords ||
    prev.firstNoteRef !== next.firstNoteRef ||
    prev.lyricsSize !== next.lyricsSize
  ) {
    return false;
  }
  if (prev.currentTime === next.currentTime) return true;
  // Time moved — only re-render when a syllable boundary was crossed.
  return !lyricFillStateChanged(next.line.notes, prev.currentTime, next.currentTime);
}

export const LyricLineDisplay = memo(function LyricLineDisplay({
  line,
  currentTime,
  playerColor,
  notePerformance = EMPTY_NOTE_PERFORMANCE,
  gameMode = 'standard',
  missingWordsIndices = [],
  isBlindSection = false,
  isBlindHardcore = false,
  hardcoreMissingWords = false,
  firstNoteRef,
  lyricsSize,
}: LyricLineDisplayProps) {
  // Compute base size class from lyricsSize setting
  const lyricsSizeClass = lyricsSize === 'large' ? 'text-3xl md:text-4xl' : lyricsSize === 'small' ? 'text-xl md:text-2xl' : 'text-2xl md:text-3xl';
  // Get lyrics style from localStorage - initialize with default to avoid hydration mismatch
  const [lyricsStyle, setLyricsStyle] = useState<string>('classic');

  // Load initial value and listen for style changes
  useEffect(() => {
    const handleStyleChange = () => {
      const style = getString(StorageKeys.LYRICS_STYLE, 'classic');
      setLyricsStyle(style);
    };

    // Load initial value
    handleStyleChange();

    // Listen for settings/theme changes from other components (same tab)
    window.addEventListener('settingsChange', handleStyleChange);
    // NOTE: No polling interval — this is a Tauri desktop app (single window),
    // so cross-tab sync via storage event is unnecessary.
    return () => {
      window.removeEventListener('settingsChange', handleStyleChange);
    };
  }, []);

  // Style configurations - each word can be: sung, active, or upcoming
  const getStyleClasses = (isSung: boolean, isActive: boolean) => {
    switch (lyricsStyle) {
      case 'concert':
        // Concert style: Big bold with dramatic glow
        return {
          textClass: isSung ? 'text-yellow-400' : isActive ? 'text-white' : 'text-white/40',
          fontClass: isSung || isActive ? 'font-black text-3xl md:text-4xl' : 'font-bold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 30px rgba(255, 200, 0, 0.9), 0 0 60px rgba(255, 200, 0, 0.5)` }
            : isActive
              ? { textShadow: '0 0 20px rgba(255, 255, 255, 0.8)' }
              : {}
        };
      case 'retro':
        // Retro style: Green terminal text with scanline effect
        return {
          textClass: isSung ? 'text-green-400' : isActive ? 'text-green-300' : 'text-green-700',
          fontClass: 'font-mono text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 10px rgba(34, 197, 94, 0.9), 0 0 20px rgba(34, 197, 94, 0.5)` }
            : {}
        };
      case 'neon':
        // Neon style: Pink and cyan alternating glow
        return {
          textClass: isSung ? 'text-pink-400' : isActive ? 'text-cyan-400' : 'text-white/40',
          fontClass: 'font-bold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 20px rgba(236, 72, 153, 0.9), 0 0 40px rgba(236, 72, 153, 0.6)` }
            : isActive
              ? { textShadow: '0 0 20px rgba(34, 211, 238, 0.8)' }
              : {}
        };
      case 'minimal':
        // Minimal style: Clean, no shadows
        return {
          textClass: isSung ? 'text-white' : isActive ? 'text-white/90' : 'text-white/40',
          fontClass: 'font-medium text-2xl md:text-3xl',
          shadowStyle: {}
        };
      case 'sunset':
        // Sunset style: Warm sunset colors (orange → pink gradient feel)
        return {
          textClass: isSung ? 'text-orange-400' : isActive ? 'text-amber-300' : 'text-orange-800',
          fontClass: 'font-bold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 25px rgba(251,146,60,0.9), 0 0 50px rgba(249,115,22,0.5)` }
            : isActive
              ? { textShadow: '0 0 15px rgba(251,191,36,0.6)' }
              : {}
        };
      case 'ocean':
        // Ocean style: Cool ocean blue/teal theme
        return {
          textClass: isSung ? 'text-teal-400' : isActive ? 'text-sky-300' : 'text-sky-900',
          fontClass: 'font-semibold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 20px rgba(45,212,191,0.8), 0 0 40px rgba(34,211,238,0.4)` }
            : isActive
              ? { textShadow: '0 0 15px rgba(56,189,248,0.6)' }
              : {}
        };
      case 'fire':
        // Fire style: Fiery red/orange with intense glow
        return {
          textClass: isSung ? 'text-red-400' : isActive ? 'text-orange-300' : 'text-red-900',
          fontClass: 'font-black text-3xl md:text-4xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 30px rgba(248,113,113,0.9), 0 0 60px rgba(239,68,68,0.6)` }
            : isActive
              ? { textShadow: '0 0 20px rgba(251,146,60,0.8)' }
              : {}
        };
      case 'disco':
        // Disco style: Vibrant purple/magenta with color-changing feel
        return {
          textClass: isSung ? 'text-purple-400' : isActive ? 'text-fuchsia-300' : 'text-purple-900',
          fontClass: 'font-bold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 25px rgba(192,132,252,0.9), 0 0 50px rgba(168,85,247,0.5)` }
            : isActive
              ? { textShadow: '0 0 20px rgba(217,70,239,0.7)' }
              : {}
        };
      case 'synthwave':
        // Synthwave style: Retro 80s aesthetic with hot pink and cyan
        return {
          textClass: isSung ? 'text-fuchsia-400' : isActive ? 'text-cyan-300' : 'text-fuchsia-900',
          fontClass: 'font-extrabold text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { textShadow: `0 0 25px rgba(232,121,249,0.9), 0 0 50px rgba(217,70,239,0.5), 0 0 80px rgba(6,182,212,0.3)` }
            : isActive
              ? { textShadow: '0 0 20px rgba(34,211,238,0.7)' }
              : {}
        };
      case 'classic':
      default:
        // Classic style: Original karaoke look
        return {
          textClass: isSung ? '' : isActive ? 'text-white' : 'text-white/50',
          fontClass: isSung || isActive ? 'font-bold text-2xl md:text-3xl' : 'font-normal text-2xl md:text-3xl',
          shadowStyle: isSung
            ? { color: playerColor, textShadow: `0 0 15px ${playerColor}80` }
            : isActive
              ? { textShadow: '0 0 10px rgba(255,255,255,0.5)' }
              : {}
        };
    }
  };

  // Pre-compute index of first note with actual lyric text (for pointer targeting)
  // This is the "first sung word" — skips empty notes and hyphen-only markers
  const firstSungNoteIndex = line.notes.findIndex(n => {
    const lyric = (n.lyric || '').trim();
    return lyric.length > 0 && lyric !== '-';
  });

  // Show ALL notes of the complete line - no sliding window
  // UltraStar format: trailing space in lyric = word boundary, no space = syllable
  // IMPORTANT: Use inline-block spans to preserve exact spacing from txt file
  // IMPORTANT: Hyphens in lyrics should be rendered with special styling for line breaks
  return (
    <span className={`${lyricsSizeClass} font-bold text-center inline`} style={{ whiteSpace: 'pre-wrap' }}>
      {line.notes.map((note, idx) => {
        // Use startTime as noteId to match checkNoteHits (startTime is unique per note)
        const noteId = note.id || `note-${note.startTime}`;
        const noteEnd = note.startTime + note.duration;
        const isSung = currentTime >= noteEnd;
        const isActive = currentTime >= note.startTime && currentTime < noteEnd;

        // Get base style classes from lyricsStyle (concert, retro, neon, etc.)
        const { textClass, fontClass, shadowStyle } = getStyleClasses(isSung, isActive);

        // Apply note display mode styling - these are ADDITIVE to the base styles
        const finalTextClass = textClass;
        const finalShadowStyle = { ...shadowStyle };
        const fillClipStyle: React.CSSProperties = {};



        // Render the lyric text exactly as stored (spaces preserved by whiteSpace: 'pre-wrap')
        // Handle hyphenated syllables: if lyric ends with hyphen, it's a syllable break
        const displayLyric = note.lyric || '';

        // Check if this lyric is ONLY a hyphen - force a line break after it
        const isHyphenOnly = displayLyric.trim() === '-';

        // MISSING WORDS MODE: Hide entire lines belonging to hidden passages
        // missingWordsIndices stores LINE startTimes for passage mode,
        // and individual NOTE startTimes for word mode.
        // Check line-level (passage mode) AND note-level (word mode).
        const isMissingWordLine = gameMode === 'missing-words' && missingWordsIndices.includes(line.startTime);
        const isMissingWordNote = gameMode === 'missing-words' && !isMissingWordLine && missingWordsIndices.includes(note.startTime);
        const isMissingWord = isMissingWordLine || isMissingWordNote;

        // BLIND KARAOKE MODE (new concept): Text always shown unless Hardcore
        // Normal blind: text always fully visible (notes hidden on highway instead)
        // Hardcore: text hidden when notes are visible (NOT in blind section)
        const shouldHideLyric = gameMode === 'blind' && isBlindHardcore && !isBlindSection;

        // Render the lyric - with special handling for game modes
        let renderedLyric = displayLyric;
        const isMissingWordSlot = isMissingWord && (!isSung || hardcoreMissingWords);
        if (shouldHideLyric) {
          // In blind mode, show underscores or blanks for the entire line
          renderedLyric = displayLyric.replace(/[^-\s]/g, '_');
        } else if (isMissingWordSlot) {
          // In missing-words mode, hide specific words until they're sung
          // Hardcore MW: words stay hidden even after being sung
          renderedLyric = displayLyric.replace(/[^-\s]/g, '_');
        }

        // Preserve trailing spaces - they indicate word boundaries
        // Use display: inline instead of inline-block to preserve whitespace correctly
        // Special case: hyphen-only lyric = line break, don't display the hyphen
        if (isHyphenOnly) {
          return <br key={noteId} />;
        }

        // Pointer targets the first note with a non-empty, non-hyphen lyric
        // (the "first sung word"), not just the first note at idx===0
        const isFirstSingableNote = idx === firstSungNoteIndex;

        // Missing-words hidden slot: split off trailing whitespace so the amber
        // pill frames only the word itself (not the word boundary space).
        const trailingSpace = isMissingWordSlot ? renderedLyric.match(/\s+$/)?.[0] : undefined;
        const slotText = trailingSpace ? renderedLyric.slice(0, renderedLyric.length - trailingSpace.length) : renderedLyric;

        return (
          <span key={noteId} style={{ display: 'inline' }}>
            <span
              ref={isFirstSingableNote ? firstNoteRef : undefined}
              className={`${fontClass} ${finalTextClass} transition-all duration-150 ${isMissingWordSlot ? 'tracking-wider' : ''}`}
              style={{ ...finalShadowStyle, ...fillClipStyle, display: 'inline' }}
            >
              {isMissingWordSlot ? (
                <>
                  <span className="mw-hidden-slot" data-testid="mw-hidden-slot">{slotText}</span>
                  {trailingSpace}
                </>
              ) : (
                renderedLyric
              )}
            </span>
          </span>
        );
      })}
    </span>
  );
}, areLyricLineDisplayPropsEqual);

export default LyricLineDisplay;
