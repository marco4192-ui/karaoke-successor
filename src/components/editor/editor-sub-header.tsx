'use client';

/**
 * Editor Sub-Header (user feedback round R7 — editor UI/UX redesign).
 *
 * A compact toolbar directly below the main editor header, ABOVE the pitch
 * lanes. Everything note-related that used to be buried in the left
 * "Notes & Tools" side panel lives here now:
 *
 *   [ + Add Note ] [ Duplicate ] [ Delete ] [ Split ] [ Merge ]  |  [ : * F R G ]  |  [ Voice ▾ ] [ All −1 +1 ]  |  [ Alle → 01:00:00 ]  |  [ TAP MODE ]
 *
 * - The note-type segmented control sets the type for NEW notes (default
 *   Normal). When notes are selected, clicking a type ALSO changes the
 *   selected notes' type (dual-purpose, YASS-style).
 * - The voice dropdown assigns P1/P2/P4/P8 (P4 = 3rd voice, P8 = 4th voice)
 *   to the current selection.
 * - Transpose is deliberately reduced to "all notes −1 / +1" — individual
 *   notes can be transposed with ↑/↓ or by dragging them vertically.
 * - "Alle → Zeit" moves the ENTIRE song horizontally so the first note
 *   lands exactly on the entered timecode (MM:SS:CS, YASS-style).
 * - Tap Mode is colorfully highlighted (gradient + pulse while holding).
 */

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import {
  Plus, Copy, Trash2, Scissors, Merge, Users, Mic, ArrowUpDown, Hand, Music, Star, Zap, Mic2, FileMusic, Music2, ScanLine, MoveHorizontal, CornerDownLeft,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslation } from '@/lib/i18n/translations';
import { parseTimecodeInput } from '@/components/editor/timeline/timeline-utils';
import { NOTE_TYPE_CHARS, type NoteType, type DuetPlayer } from '@/types/game';

export interface TapModeState {
  isActive: boolean;
  isHolding: boolean;
  notesPlaced: number;
  nextLyricIndex: number;
  toggleTapMode: () => void;
  resetSession: () => void;
}

interface EditorSubHeaderProps {
  /** Note type used for NEW notes (segmented control state). */
  activeNoteType: NoteType;
  /** Select a note type: sets it as add-default AND applies it to the selection. */
  onSelectNoteType: (_type: NoteType) => void;
  /** Effective selection size (0 = nothing selected). */
  selectedCount: number;
  /** Player of the primary selected note (for the voice dropdown). */
  selectedPlayer: DuetPlayer | undefined;
  onAddNote: () => void;
  onDuplicateNote: () => void;
  onDeleteNote: () => void;
  onSplitNote: () => void;
  onMergeNote: () => void;
  onPlayerChange: (_player: DuetPlayer | undefined) => void;
  /** Transpose ALL notes of the song by ±semitones (single undo step). */
  onTransposeAll: (_delta: number) => void;
  tapMode: TapModeState;
  /** MIDI/KAR note import (3.2): opens the import dialog. */
  onOpenMidiImport: () => void;
  /** Sheet music (Notenblatt) recognition (5): opens the VLM import dialog. */
  onOpenSheetMusic: () => void;
  /** MIDI/KAR comparison overlay (3.5): first click loads a file, further clicks toggle visibility. */
  onToggleMidiComparison: () => void;
  /** True while the comparison overlay is loaded AND visible (button active state). */
  comparisonActive: boolean;
  /** Song has at least one note (enables the move-all timecode input). */
  hasNotes: boolean;
  /** Move ALL notes so the first (earliest) note lands exactly on the target
   *  time (ms). Uniform shift, one undo step. */
  onMoveAllToTime: (_targetMs: number) => void;
}

const NOTE_TYPE_BUTTONS: Array<{
  type: NoteType;
  icon: React.ComponentType<{ className?: string }>;
  labelKey: string;
  activeClass: string;
}> = [
  { type: 'normal', icon: Music, labelKey: 'editor.noteType.normal', activeClass: 'bg-cyan-600 hover:bg-cyan-500 border-cyan-400 text-white' },
  { type: 'golden', icon: Star, labelKey: 'editor.noteType.golden', activeClass: 'bg-amber-500 hover:bg-amber-400 border-amber-300 text-amber-950' },
  { type: 'freestyle', icon: Zap, labelKey: 'editor.noteType.freestyle', activeClass: 'bg-pink-600 hover:bg-pink-500 border-pink-400 text-white' },
  { type: 'rap', icon: Mic2, labelKey: 'editor.noteType.rap', activeClass: 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white' },
  { type: 'rapGolden', icon: Star, labelKey: 'editor.noteType.rapGolden', activeClass: 'bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-400 hover:to-emerald-400 border-amber-300 text-white' },
];

export function EditorSubHeader({
  activeNoteType,
  onSelectNoteType,
  selectedCount,
  selectedPlayer,
  onAddNote,
  onDuplicateNote,
  onDeleteNote,
  onSplitNote,
  onMergeNote,
  onPlayerChange,
  onTransposeAll,
  tapMode,
  onOpenMidiImport,
  onOpenSheetMusic,
  onToggleMidiComparison,
  comparisonActive,
  hasNotes,
  onMoveAllToTime,
}: EditorSubHeaderProps) {
  const { t } = useTranslation();
  const hasSelection = selectedCount > 0;
  const addLabel = activeNoteType === 'normal'
    ? t('editor.subHeader.addNote')
    : `${t('editor.subHeader.addNote')} (${t(`editor.noteType.${activeNoteType}`)})`;

  // ── Move-all timecode input (Alle → Zeit) ──
  // Accepts YASS-style MM:SS:CS (also MM:SS, H:MM:SS:CS or plain seconds).
  // Enter or the apply button shifts the whole song so the FIRST note lands
  // exactly on the entered time. Invalid input flashes a red border; a
  // successful apply flashes emerald and clears the field.
  const [moveAllValue, setMoveAllValue] = useState('');
  const [moveAllFlash, setMoveAllFlash] = useState<'none' | 'invalid' | 'applied'>('none');
  const moveAllMs = moveAllValue.trim() === '' ? null : parseTimecodeInput(moveAllValue);

  const applyMoveAll = () => {
    if (moveAllMs == null) {
      setMoveAllFlash('invalid');
      setTimeout(() => setMoveAllFlash('none'), 1200);
      return;
    }
    onMoveAllToTime(moveAllMs);
    setMoveAllValue('');
    setMoveAllFlash('applied');
    setTimeout(() => setMoveAllFlash('none'), 1200);
  };

  const toolButton = (
    label: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled: boolean,
    testId: string,
    extraClass?: string,
  ) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="sm"
          variant="outline"
          onClick={onClick}
          disabled={disabled}
          data-testid={testId}
          className={cn(
            'h-8 px-2.5 gap-1.5 border-slate-600 text-slate-300 hover:text-white hover:bg-white/10 whitespace-nowrap disabled:opacity-40',
            extraClass,
          )}
        >
          {icon}
          <span className="hidden lg:inline text-xs">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div
      className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 bg-slate-900/95 border-b border-slate-700 flex-shrink-0 min-h-[44px]"
      data-testid="editor-sub-header"
    >
      {/* ── Editing tools ── */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            onClick={onAddNote}
            data-testid="editor-sub-add-note"
            className="h-8 px-2.5 gap-1.5 bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-500 hover:to-purple-500 text-white font-semibold whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="text-xs">{addLabel}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('editor.subHeader.addNoteHint')}</TooltipContent>
      </Tooltip>

      {toolButton(t('editor.subHeader.duplicate'), <Copy className="w-3.5 h-3.5" />, onDuplicateNote, !hasSelection, 'editor-sub-duplicate')}
      {toolButton(t('editor.subHeader.delete'), <Trash2 className="w-3.5 h-3.5" />, onDeleteNote, !hasSelection, 'editor-sub-delete', 'hover:border-red-500 hover:text-red-400')}
      {toolButton(t('editor.subHeader.split'), <Scissors className="w-3.5 h-3.5" />, onSplitNote, !hasSelection, 'editor-sub-split')}
      {toolButton(t('editor.subHeader.merge'), <Merge className="w-3.5 h-3.5" />, onMergeNote, !hasSelection, 'editor-sub-merge')}

      <div className="w-px h-6 bg-slate-700 mx-0.5" aria-hidden />

      {/* ── Note type (segmented — sets add default AND re-types selection) ── */}
      <div
        className="flex items-center gap-1 rounded-lg bg-slate-800/80 border border-slate-700 p-0.5"
        role="group"
        aria-label={t('editor.subHeader.noteType')}
        data-testid="editor-sub-note-types"
      >
        {NOTE_TYPE_BUTTONS.map(({ type, icon: Icon, labelKey, activeClass }) => {
          const isActive = activeNoteType === type;
          return (
            <Tooltip key={type}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => onSelectNoteType(type)}
                  aria-pressed={isActive}
                  data-testid={`editor-sub-type-${type}`}
                  className={cn(
                    'h-7 min-w-[32px] px-1.5 rounded-md border flex items-center justify-center gap-1 transition-all',
                    isActive
                      ? activeClass
                      : 'border-transparent text-slate-400 hover:bg-slate-700 hover:text-white',
                  )}
                >
                  <span className="font-mono text-xs font-bold">{NOTE_TYPE_CHARS[type]}</span>
                  <Icon className="w-3 h-3 hidden xl:block" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <div className="text-xs">
                  <span className="font-semibold">{t(labelKey)}</span>
                  <span className="block text-white/60">
                    {hasSelection ? t('editor.subHeader.typeAppliesSelection') : t('editor.subHeader.typeUsedForAdd')}
                  </span>
                </div>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>

      <div className="w-px h-6 bg-slate-700 mx-0.5" aria-hidden />

      {/* ── Voice assignment (P1/P2/P4/P8) ── */}
      <Select
        value={selectedPlayer || 'both'}
        onValueChange={(value: DuetPlayer | 'both') => onPlayerChange(value === 'both' ? undefined : value)}
        disabled={!hasSelection}
      >
        <SelectTrigger
          className="h-8 w-auto min-w-[130px] gap-1 bg-slate-800 border-slate-600 text-slate-300 data-[state=open]:text-white text-xs disabled:opacity-40"
          data-testid="editor-sub-player-select"
          aria-label={t('editor.subHeader.voice')}
        >
          <Users className="w-3.5 h-3.5 text-slate-500" />
          <SelectValue placeholder={t('editor.subHeader.voice')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="both">
            <div className="flex items-center gap-2">
              <Users className="w-3.5 h-3.5" />
              {t('editor.subHeader.allVoices')}
            </div>
          </SelectItem>
          <SelectItem value="P1">
            <div className="flex items-center gap-2">
              <Mic className="w-3.5 h-3.5 text-cyan-400" />
              {t('editor.subHeader.player1')}
            </div>
          </SelectItem>
          <SelectItem value="P2">
            <div className="flex items-center gap-2">
              <Mic className="w-3.5 h-3.5 text-purple-400" />
              {t('editor.subHeader.player2')}
            </div>
          </SelectItem>
          <SelectItem value="P4">
            <div className="flex items-center gap-2">
              <Mic className="w-3.5 h-3.5 text-emerald-400" />
              {t('editor.subHeader.player3')}
            </div>
          </SelectItem>
          <SelectItem value="P8">
            <div className="flex items-center gap-2">
              <Mic className="w-3.5 h-3.5 text-orange-400" />
              {t('editor.subHeader.player4')}
            </div>
          </SelectItem>
        </SelectContent>
      </Select>

      {/* ── Transpose all notes (reduced to ±1 — per-note moves via drag/↑↓).
          R8: music symbols in front — ♭ (flat) = down a semitone,
          ♯ (sharp) = up a semitone, matching the classic notation. ── */}
      <div className="flex items-center gap-0.5 rounded-lg bg-slate-800/80 border border-slate-700 p-0.5">
        <ArrowUpDown className="w-3 h-3 text-slate-500 mx-1 hidden xl:block" aria-hidden />
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onTransposeAll(-1)}
          title={`${t('editor.subHeader.transposeAll')}: ♭ −1`}
          aria-label={`${t('editor.subHeader.transposeAll')}: ♭ −1`}
          data-testid="editor-sub-transpose-all-minus-1"
          className="h-7 px-2 font-mono text-xs text-slate-300 hover:text-purple-300 hover:bg-purple-500/15 gap-1"
        >
          <span className="text-slate-400" aria-hidden>♭</span>−1
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onTransposeAll(1)}
          title={`${t('editor.subHeader.transposeAll')}: ♯ +1`}
          aria-label={`${t('editor.subHeader.transposeAll')}: ♯ +1`}
          data-testid="editor-sub-transpose-all-plus-1"
          className="h-7 px-2 font-mono text-xs text-slate-300 hover:text-purple-300 hover:bg-purple-500/15 gap-1"
        >
          <span className="text-slate-400" aria-hidden>♯</span>+1
        </Button>
      </div>

      <div className="w-px h-6 bg-slate-700 mx-0.5" aria-hidden />

      {/* ── Move-all timecode (Alle → Zeit) ──
          Shifts the ENTIRE song horizontally so the first note lands exactly
          on the entered time. Drag alternative: Alt+Drag any note (horizontal
          only, beat-magnet aware). Vertical changes for all notes remain
          per-note / via the transpose buttons (♭/♯). */}
      <Tooltip>
        <TooltipTrigger asChild>
          <div
            className={cn(
              'flex items-center gap-1 rounded-lg bg-slate-800/80 border p-0.5 transition-colors',
              moveAllFlash === 'invalid' ? 'border-red-500' : moveAllFlash === 'applied' ? 'border-emerald-500' : 'border-slate-700',
            )}
            data-testid="editor-sub-move-all"
          >
            <MoveHorizontal className="w-3 h-3 text-slate-500 mx-1 hidden xl:block" aria-hidden />
            <input
              type="text"
              inputMode="decimal"
              value={moveAllValue}
              onChange={(e) => {
                setMoveAllValue(e.target.value);
                if (moveAllFlash !== 'none') setMoveAllFlash('none');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  applyMoveAll();
                }
              }}
              placeholder="mm:ss:cs"
              disabled={!hasNotes}
              aria-label={t('editor.subHeader.moveAllLabel')}
              title={t('editor.subHeader.moveAllHint')}
              data-testid="editor-sub-move-all-input"
              className="h-7 w-[86px] bg-slate-900 border border-slate-600 rounded px-1.5 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-cyan-400 disabled:opacity-40"
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={applyMoveAll}
              disabled={!hasNotes || moveAllMs == null}
              aria-label={t('editor.subHeader.moveAllApply')}
              data-testid="editor-sub-move-all-apply"
              className="h-7 px-2 text-xs text-slate-300 hover:text-cyan-300 hover:bg-cyan-500/15 gap-1"
            >
              {moveAllFlash === 'applied'
                ? <span className="text-emerald-400 font-semibold">✓</span>
                : <CornerDownLeft className="w-3 h-3" />}
            </Button>
          </div>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-xs">
          <div className="text-xs">
            <span className="font-semibold">{t('editor.subHeader.moveAllLabel')}</span>
            <span className="block text-white/60">{t('editor.subHeader.moveAllHint')}</span>
            <span className="block text-white/40">{t('editor.subHeader.moveAllHintAlt')}</span>
          </div>
        </TooltipContent>
      </Tooltip>

      <div className="w-px h-6 bg-slate-700 mx-0.5" aria-hidden />

      {/* ── Tap Mode — colorfully highlighted ── */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            onClick={tapMode.toggleTapMode}
            aria-pressed={tapMode.isActive}
            data-testid="editor-sub-tap-mode"
            className={cn(
              'h-8 px-3 gap-1.5 font-semibold whitespace-nowrap transition-all',
              tapMode.isActive
                ? 'bg-gradient-to-r from-green-500 via-emerald-500 to-teal-500 hover:from-green-400 hover:via-emerald-400 hover:to-teal-400 text-white shadow-lg shadow-emerald-500/30 ring-1 ring-emerald-300/60'
                : 'border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300',
            )}
          >
            <Hand className={cn('w-4 h-4', tapMode.isActive && 'animate-bounce')} />
            <span className="text-xs">
              {tapMode.isActive ? t('editor.subHeader.tapModeOn') : t('editor.subHeader.tapModeOff')}
            </span>
            {tapMode.isActive && (
              <span className="ml-1 px-1.5 py-0.5 rounded bg-black/30 text-[10px] font-mono" data-testid="editor-sub-tap-count">
                {tapMode.notesPlaced}
              </span>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('editor.subHeader.tapModeHint')}</TooltipContent>
      </Tooltip>

      {/* Live tap status (only while tap mode is active) */}
      {tapMode.isActive && (
        <span
          className={cn(
            'text-[10px] px-2 py-1 rounded font-medium animate-fade-in whitespace-nowrap',
            tapMode.isHolding ? 'bg-green-500/30 text-green-300 animate-pulse' : 'bg-slate-800 text-slate-400',
          )}
          data-testid="editor-sub-tap-status"
        >
          {tapMode.isHolding ? t('editor.subHeader.tapHold') : t('editor.subHeader.tapPress')} · {t('editor.subHeader.tapNext')} #{tapMode.nextLyricIndex}
        </span>
      )}

      <div className="w-px h-6 bg-slate-700 mx-0.5" aria-hidden />

      {/* ── MIDI/KAR source tools (3.2 import + 3.5 comparison overlay) ── */}
      {toolButton(t('editor.midiImport.importButton'), <FileMusic className="w-3.5 h-3.5" />, onOpenMidiImport, false, 'editor-sub-midi-import', 'hover:border-amber-500 hover:text-amber-300')}
      {toolButton(t('editor.midiImport.sheetMusic.button'), <ScanLine className="w-3.5 h-3.5" />, onOpenSheetMusic, false, 'editor-sub-sheet-music', 'hover:border-cyan-500 hover:text-cyan-300')}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="sm"
            onClick={onToggleMidiComparison}
            aria-pressed={comparisonActive}
            data-testid="editor-sub-midi-comparison"
            className={cn(
              'h-8 px-3 gap-1.5 font-semibold whitespace-nowrap transition-all',
              comparisonActive
                ? 'bg-gradient-to-r from-amber-500 to-violet-500 hover:from-amber-400 hover:to-violet-400 text-white shadow-lg shadow-amber-500/30 ring-1 ring-amber-300/60'
                : 'border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300',
            )}
          >
            <Music2 className="w-4 h-4" />
            <span className="text-xs">{t('editor.midiImport.comparisonButton')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('editor.midiImport.comparisonHint')}</TooltipContent>
      </Tooltip>
    </div>
  );
}
