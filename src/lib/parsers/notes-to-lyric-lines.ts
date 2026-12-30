// Shared UltraStar note-to-lyric-line conversion
// This is the SINGLE source of truth for converting raw parsed notes into LyricLine[] format.
// Used by: song-library.ts, tauri-file-storage.ts, ultrastar-parser.ts

import { Note, LyricLine, midiToFrequency, PLAYER_TAGS, type DuetPlayer } from '@/types/game';

interface ParsedNote {
  type: string;
  startBeat: number;
  duration: number;
  pitch: number;
  lyric: string;
  player?: 'P1' | 'P2' | 'P4' | 'P8' | 'both';
}

/**
 * Check if any line break marker falls between noteEndBeat and nextNoteStart.
 * A break is triggered whenever the gap spans a break-beat value,
 * regardless of how small or large the gap is.
 */
function hasBreakBetween(
  noteEndBeat: number,
  nextNoteStart: number,
  lineBreakBeats: Set<number>,
): boolean {
  if (nextNoteStart < 0) return false;
  for (const breakBeat of lineBreakBeats) {
    // Break falls within the gap (exclusive bounds avoid double-matching zero-duration edges)
    if (breakBeat >= noteEndBeat && breakBeat <= nextNoteStart) return true;
  }
  return false;
}

/**
 * Convert raw parsed notes + line breaks into LyricLine[] format.
 *
 * UltraStar format rules:
 * - beatDuration = 15000 / BPM (BPM is beats per 4 measures)
 * - startTime = GAP + startBeat * beatDuration
 * - Trailing space in lyric = word boundary
 * - Line breaks are separate lines: "- <beat>" (passed via lineBreakBeats set)
 * - A hyphen "-" as lyric text on a note is just normal text, NOT a line break
 * - 8+ beat gap between notes = automatic line break — but ONLY as a
 *   FALLBACK for files without explicit break markers. Files WITH "- <beat>"
 *   markers trust them exclusively: high-BPM grids (AllKaraoke: BPM 384 →
 *   39 ms/beat) have legitimate mid-line breathing gaps of 8-16 beats
 *   (≈ 0.3-0.6 s) that must NOT split the line.
 *
 * MULTI-VOICE (DUET/TRIO/QUARTET) HANDLING:
 * - When notes carry P1/P2/P4/P8 player markers, notes are split into
 *   separate groups per voice (P4 = player 3, P8 = player 4 — UltraStar
 *   trio/quartet bitmask tags)
 * - Each voice gets its own set of lyric lines with correct text
 * - This prevents text duplication from merged voice notes
 */
export function convertNotesToLyricLines(
  notes: ParsedNote[],
  lineBreakBeats: Set<number>,
  bpm: number,
  gap: number
): LyricLine[] {
  const beatDuration = 15000 / bpm;
  const MIDI_BASE_OFFSET = 48;

  // Check which voices are present — any marker makes it a multi-voice song
  const presentVoices = new Set<string>();
  for (const n of notes) {
    if (n.player && n.player !== 'both') presentVoices.add(n.player);
  }

  if (presentVoices.size === 0) {
    // Single-player / no voice markers — build lines from all notes together (original logic)
    return buildLinesFromNotes(notes, lineBreakBeats, beatDuration, MIDI_BASE_OFFSET, gap);
  }

  if (presentVoices.size === 1) {
    // Only one marked voice — keep that voice tag on its lines (a stray single
    // marker must not silently strip the voice assignment), no per-voice split
    // needed. Notes without assignment join the marked voice.
    const only = [...presentVoices][0] as DuetPlayer;
    return buildLinesFromNotes(
      notes.map(n => (n.player && n.player !== 'both' ? n : { ...n, player: only })),
      lineBreakBeats, beatDuration, MIDI_BASE_OFFSET, gap,
    );
  }

  // Multi-voice: build separate lines per voice, then merge into one array.
  // Each voice's lines contain only their own text, preventing duplication.
  // Notes without explicit player assignment go to the FIRST voice.
  // 'both' notes are assigned to the first voice only to prevent duplicate lyric lines.
  const voices = PLAYER_TAGS.filter(tag => presentVoices.has(tag));
  const firstVoice = voices[0];

  const allLines: LyricLine[] = [];
  for (const voice of voices) {
    const voiceNotes = notes.filter(n => n.player === voice || (voice === firstVoice && (n.player === 'both' || !n.player)));
    allLines.push(...buildLinesFromNotes(voiceNotes, lineBreakBeats, beatDuration, MIDI_BASE_OFFSET, gap, voice));
  }

  // Merge and sort by startTime so lines appear in chronological order
  return allLines.sort((a, b) => a.startTime - b.startTime);
}

/**
 * Build lyric lines from a set of notes.
 * When playerTarget is set, all lines get that player assignment.
 *
 * ID UNIQUENESS (duet fix 1.2): this function is called ONCE PER VOICE for
 * multi-voice songs. The old scheme (`note-<line>-<idx>`, `line-<idx>`)
 * restarted its counters on every call, so P1's first note and P2's first
 * note BOTH got `note-0-0` — editing one voice's note in the editor matched
 * BOTH notes (pitch/lyric/drag changes bled across voices). Every ID now
 * carries the voice key so each voice's IDs are disjoint.
 */
function buildLinesFromNotes(
  notes: ParsedNote[],
  lineBreakBeats: Set<number>,
  beatDuration: number,
  midiBaseOffset: number,
  gap: number,
  playerTarget?: DuetPlayer,
): LyricLine[] {
  const lyricLines: LyricLine[] = [];
  let currentLineNotes: Note[] = [];
  let currentLineText = '';

  // Explicit "- <beat>" markers present? If so they are the ONLY line
  // break source (the gap heuristic below is disabled) — sparse high-BPM
  // grids carry normal mid-line gaps that would otherwise shred the lines.
  const hasExplicitBreaks = lineBreakBeats.size > 0;

  // Voice key for ID namespacing: explicit target (multi-voice split), the
  // notes' own marker (single marked voice), or 'solo' (no markers at all).
  const firstPlayer = notes[0]?.player;
  const voiceKey = (
    playerTarget ?? (firstPlayer && firstPlayer !== 'both' ? firstPlayer : 'solo')
  ).toLowerCase();

  const sortedNotes = [...notes].sort((a, b) => a.startBeat - b.startBeat);

  for (let i = 0; i < sortedNotes.length; i++) {
    const note = sortedNotes[i];
    const noteEndBeat = note.startBeat + note.duration;
    const startTime = gap + (note.startBeat * beatDuration);
    const duration = note.duration * beatDuration;

    const convertedNote: Note = {
      id: `note-${voiceKey}-${lyricLines.length}-${currentLineNotes.length}`,
      pitch: note.pitch + midiBaseOffset,
      frequency: midiToFrequency(note.pitch + midiBaseOffset),
      startTime: Math.round(startTime),
      duration: Math.round(duration),
      lyric: note.lyric,
      isBonus: false, // legacy — 'F' is a FREESTYLE note now, not a bonus note
      isFreestyle: note.type === 'F',
      isGolden: note.type === '*' || note.type === 'G',
      isRap: note.type === 'R' || note.type === 'G',
      player: playerTarget || note.player,
    };

    currentLineNotes.push(convertedNote);
    currentLineText += note.lyric;

    // Check for line break: explicit "- <beat>" marker; the 8+ beat gap
    // heuristic is a FALLBACK for marker-less files only (see header comment).
    const nextNoteStart = i < sortedNotes.length - 1 ? sortedNotes[i + 1].startBeat : -1;
    const isBreakMarker = hasBreakBetween(noteEndBeat, nextNoteStart, lineBreakBeats);
    const isGapBreak = !hasExplicitBreaks && i < sortedNotes.length - 1 && nextNoteStart - noteEndBeat >= 8;
    const isLineBreak = isBreakMarker || isGapBreak;

    if ((isLineBreak || i === sortedNotes.length - 1) && currentLineNotes.length > 0) {
      flushLine();
    }
  }

  return lyricLines;

  function flushLine() {
    const lineStartTime = currentLineNotes[0].startTime;
    const lineEndTime = currentLineNotes[currentLineNotes.length - 1].startTime +
                         currentLineNotes[currentLineNotes.length - 1].duration;
    const finalLineText = currentLineText.replace(/^\s+/, '');

    if (finalLineText) {
      lyricLines.push({
        id: `line-${voiceKey}-${lyricLines.length}`,
        text: finalLineText,
        startTime: lineStartTime,
        endTime: lineEndTime,
        notes: currentLineNotes,
        player: playerTarget || (currentLineNotes[0]?.player === 'both' ? 'both' : currentLineNotes[0]?.player),
      });
    }
    currentLineNotes = [];
    currentLineText = '';
  }
}
