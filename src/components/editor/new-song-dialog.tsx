'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { X, Save, Music, FileText, Sparkles, FolderOpen, Film, Image as ImageIcon, Activity, Link2, Wallpaper } from 'lucide-react';
import type { Song } from '@/types/game';
import { parseLyricsToSyllables, type SyllableResult } from '@/lib/editor/syllable-separator';
import { useTranslation } from '@/lib/i18n/translations';
import { isTauri } from '@/lib/tauri-file-storage';
import { nativePickFileOpen } from '@/lib/native-fs';
import { useCustomTaxonomy } from '@/hooks/use-custom-taxonomy';
import { useAudioAnalysis } from '@/hooks/use-audio-analysis';
import { classifyVideoInput, classifyBackgroundInput } from '@/lib/editor/video-classification';

interface NewSongDialogProps {
  onSave: (_song: Song) => void;
  onCancel: () => void;
}

/**
 * New Song Dialog
 *
 * Allows creating a brand new song from scratch:
 * 1. Enter metadata (title, artist, BPM, genre, language)
 * 2. Paste or type lyrics text — syllables are parsed and stored for tap-mode assignment
 * 3. Optionally select audio, video, and cover files
 * 4. BPM can be detected automatically from the audio file
 * 5. Song is created WITHOUT notes — use tap mode in the editor (Space) to add notes
 */
export function NewSongDialog({ onSave, onCancel }: NewSongDialogProps) {
  const { t } = useTranslation();
  // R20: built-in + user-defined genres/languages (reactive via the
  // custom-taxonomy store — Settings → Metadaten Studio)
  const { allGenres, allLanguages } = useCustomTaxonomy();

  // Metadata state
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [bpm, setBpm] = useState(120);
  const [gap, setGap] = useState(0);
  const [genre, setGenre] = useState('');
  const [language, setLanguage] = useState('');
  const [edition, setEdition] = useState('');

  // Lyrics state
  const [lyricsText, setLyricsText] = useState('');
  const [syllableResult, setSyllableResult] = useState<SyllableResult | null>(null);

  // Media file paths (Tauri filesystem)
  const [audioPath, setAudioPath] = useState('');
  const [videoPath, setVideoPath] = useState('');
  const [coverPath, setCoverPath] = useState('');
  // Background: local image file path + optional URL (image or video/platform link)
  const [backgroundPath, setBackgroundPath] = useState('');
  const [backgroundUrl, setBackgroundUrl] = useState('');
  // Video URL (YouTube / Dailymotion / Vimeo / Rutube / VK / Bilibili / Niconico
  // or a direct video URL) — classified into the matching Song field
  const [videoUrl, setVideoUrl] = useState('');

  // R26 (cover-bug fix): the BROWSER file picker must keep the actual File
  // objects — the previous code kept only `file.name`, which then landed in
  // `coverImage` as a raw path string. An <img src="cover.jpg"> resolves
  // against the page URL and 404s → „Bild konnte nicht geladen werden“ icon.
  // The Files are persisted to the media IndexedDB in handleSave (with
  // storedMedia: true), so covers/audio survive page reloads like the old
  // Converter imports did.
  const pickedFilesRef = useRef<{
    audio?: File; video?: File; cover?: File; background?: File;
  }>({});

  // UI state
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Audio analysis for BPM detection
  const { bpmResult, status: bpmStatus, error: bpmError, detectBpm } = useAudioAnalysis();

  // Auto-fill BPM when detection completes — adjust-during-render
  // (React-Compiler: kein setState-in-Effect; bpmResult startet bei null,
  // der frühere Mount-Effect war ein No-op).
  const [prevBpmResult, setPrevBpmResult] = useState(bpmResult);
  if (bpmResult !== prevBpmResult) {
    setPrevBpmResult(bpmResult);
    if (bpmResult) {
      setBpm(Math.round(bpmResult.bpm));
    }
  }

  // Auto-fill duration when BPM detection completes
  const detectedDurationMs = bpmResult?.duration_ms ?? null;

  // Parse syllables when lyrics text changes
  const handleLyricsChange = useCallback((text: string) => {
    setLyricsText(text);
    if (text.trim().length > 0) {
      const result = parseLyricsToSyllables(text);
      setSyllableResult(result);
    } else {
      setSyllableResult(null);
    }
  }, []);

  // Generate Song object from the form data (NO notes — lyrics text stored for tap mode)
  const generateSong = useCallback((): Song | null => {
    if (!title.trim() || !artist.trim()) {
      setError(t('editor.newSongDialog.provideTitleArtist'));
      return null;
    }

    const totalDuration = detectedDurationMs
      ? detectedDurationMs + 5000
      : 180000; // default 3 minutes when no audio loaded

    // Classify the optional video URL (platform link, direct video URL or
    // full embed code) into exactly ONE Song video field — the same contract
    // as the #VIDEO field in the editor (all other video fields are cleared).
    const videoUrlFields = videoUrl.trim() ? classifyVideoInput(videoUrl) : {};
    // Classify the optional background URL: video/platform link →
    // videoBackground (fallback video source AFTER the #VIDEO fields),
    // image URL → backgroundImage (visual fallback when the video is
    // missing or broken). Applied AFTER videoUrlFields so a background
    // video URL survives the video-field reset.
    const backgroundUrlFields = backgroundUrl.trim() ? classifyBackgroundInput(backgroundUrl) : {};

    // Any video source means the video provides the audio when no separate
    // audio file is set (mirrors convertUltraStarToSong's hasEmbeddedAudio).
    const hasVideoSource = !!(
      videoPath
      || videoUrlFields.youtubeUrl || videoUrlFields.dailymotionUrl || videoUrlFields.vimeoUrl
      || videoUrlFields.rutubeUrl || videoUrlFields.vkVideoUrl || videoUrlFields.bilibiliUrl
      || videoUrlFields.nicovideoUrl || videoUrlFields.videoBackground || videoUrlFields.videoFile
      || backgroundUrlFields.videoBackground
    );

    const song: Song = {
      id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`,
      title: title.trim(),
      artist: artist.trim(),
      album: edition || undefined,
      genre: genre || undefined,
      language: language || undefined,
      duration: totalDuration,
      bpm,
      difficulty: 'medium',
      rating: 3,
      gap,
      lyrics: [], // empty — notes are added via tap mode in the editor
      dateAdded: Date.now(),
      mp3File: audioPath ? audioPath.split(/[/\\]/).pop() || 'song.mp3' : 'song.mp3',
      ...(audioPath ? { relativeAudioPath: audioPath } : {}),
      ...(videoPath ? { relativeVideoPath: videoPath } : {}),
      // R26: NEVER put a raw filesystem path/name into coverImage or
      // backgroundImage — it is not a loadable URL and renders as a broken
      // image. Tauri resolves relativeCoverPath/relativeBackgroundPath at
      // runtime; the browser keeps the picked File in pickedFilesRef, which
      // handleSave persists into the media IndexedDB (storedMedia).
      ...(coverPath ? { relativeCoverPath: coverPath } : {}),
      ...(backgroundPath ? {
        relativeBackgroundPath: backgroundPath,
        backgroundFile: backgroundPath.split(/[/\\]/).pop() || 'background.jpg',
      } : {}),
      ...videoUrlFields,
      ...backgroundUrlFields,
      // Store raw lyrics text so the editor can parse syllables for tap-mode assignment
      ...(lyricsText.trim() ? { rawLyrics: lyricsText.trim() } : {}),
      // Video (URL or local file) provides the audio when no audio file is set
      hasEmbeddedAudio: !audioPath && hasVideoSource,
    };

    return song;
  }, [title, artist, bpm, gap, genre, language, edition, audioPath, videoPath, coverPath, backgroundPath, backgroundUrl, videoUrl, detectedDurationMs, lyricsText]);

  // Handle save
  const handleSave = useCallback(async () => {
    setError(null);
    const song = generateSong();
    if (!song) return;

    setIsSaving(true);
    try {
      // R26 (cover-bug fix): persist browser-picked media Files into the
      // media IndexedDB under the song's ID so covers/audio/video survive
      // page reloads (the same mechanism the old Converter imports used).
      // Tauri needs nothing here — relative*Path fields are resolved from
      // the filesystem at runtime.
      if (!isTauri()) {
        const files = pickedFilesRef.current;
        try {
          if (files.cover || files.audio || files.video) {
            const { storeMedia } = await import('@/lib/db/media-db');
            if (files.cover) {
              await storeMedia(song.id, 'cover', files.cover);
              // Session URL for the editor preview — the library restores a
              // fresh one from IndexedDB on every load (storedMedia: true).
              song.coverImage = URL.createObjectURL(files.cover);
            }
            if (files.audio) {
              await storeMedia(song.id, 'audio', files.audio);
              song.audioUrl = URL.createObjectURL(files.audio);
            }
            if (files.video) {
              await storeMedia(song.id, 'video', files.video);
              song.videoBackground = URL.createObjectURL(files.video);
            }
            song.storedMedia = true;
          }
          if (files.background) {
            // Visual-only for this session (the media-db has no background
            // slot) — saveCustomSongs strips the blob: URL on persist, so it
            // cleanly disappears after a reload instead of breaking.
            song.backgroundImage = URL.createObjectURL(files.background);
          }
        } catch (mediaErr) {
          // Non-fatal: the song still saves, just without persisted media.
          // eslint-disable-next-line no-console
          console.warn('[NewSong] Media persistence failed:', mediaErr);
        }
      }
      onSave(song);
    } catch (err) {
      setError(`${t('editor.newSongDialog.error')} ${err instanceof Error ? err.message : t('editor.newSongDialog.unknownError')}`);
    } finally {
      setIsSaving(false);
    }
  }, [generateSong, onSave]);

  // Handle BPM detection
  const handleDetectBpm = useCallback(() => {
    if (!audioPath.trim()) return;
    detectBpm(audioPath);
  }, [audioPath, detectBpm]);

  // Pick a file using native Tauri command (bypass ACL) or browser fallback
  const pickFile = useCallback(async (fileType: 'audio' | 'video' | 'cover' | 'background', setter: (_path: string) => void) => {
    if (isTauri()) {
      try {
        const filters = fileType === 'audio'
          ? { name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'flac', 'aac', 'm4a', 'wma', 'mid', 'kar'] }
          : fileType === 'video'
            ? { name: 'Video', extensions: ['mp4', 'webm', 'mkv', 'avi', 'mov'] }
            : { name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] };

        const title = fileType === 'audio'
          ? t('editor.newSongDialog.selectAudio')
          : fileType === 'video'
            ? t('editor.newSongDialog.selectVideo')
            : fileType === 'cover'
              ? t('editor.newSongDialog.selectCover')
              : t('editor.newSongDialog.selectBackground');

        const selected = await nativePickFileOpen(title, filters.name, filters.extensions);
        if (selected) setter(selected);
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error(`[NewSong] File picker error:`, err);
      }
    } else {
      // Browser fallback: keep the REAL File (not just its name — see
      // pickedFilesRef above) so handleSave can persist it in IndexedDB.
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = fileType === 'audio' ? 'audio/*,.mid,.kar' : fileType === 'video' ? 'video/*' : 'image/*';
      input.onchange = (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) {
          pickedFilesRef.current[fileType] = file;
          setter(file.name);
        }
      };
      input.click();
    }
  }, []);

  const isValid = title.trim().length > 0 && artist.trim().length > 0;
  const isDetectingBpm = bpmStatus === 'loading' || bpmStatus === 'analyzing';

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <Card className="bg-slate-900 border-slate-700 text-white w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col">
        <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle className="text-xl flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-cyan-400" />
            {t('editor.newSongDialog.title')}
          </CardTitle>
          <Button variant="ghost" size="sm" onClick={onCancel} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </Button>
        </CardHeader>

        <CardContent className="flex-1 overflow-y-auto space-y-6">
          {error && (
            <div className="bg-red-500/20 border border-red-500/50 text-red-400 rounded-lg p-3 text-sm">
              {error}
            </div>
          )}

          {/* Section 1: Metadata */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-400 flex items-center gap-2">
              <FileText className="w-4 h-4" /> {t('editor.newSongDialog.metadata')}
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="new-title" className="text-slate-400 text-xs">{t('editor.newSongDialog.titleLabel')}</Label>
                <Input
                  id="new-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('editor.newSongDialog.titlePlaceholder')}
                  className="bg-slate-800 border-slate-600"
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-artist" className="text-slate-400 text-xs">{t('editor.newSongDialog.artistLabel')}</Label>
                <Input
                  id="new-artist"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder={t('editor.newSongDialog.artistPlaceholder')}
                  className="bg-slate-800 border-slate-600"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-bpm" className="text-slate-400 text-xs">{t('editor.newSongDialog.bpm')}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="new-bpm"
                    type="number"
                    value={bpm}
                    onChange={(e) => setBpm(parseFloat(e.target.value) || 120)}
                    min={20}
                    max={500}
                    step={1}
                    className="bg-slate-800 border-slate-600"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDetectBpm}
                    disabled={!audioPath.trim() || isDetectingBpm}
                    className="border-slate-600 text-slate-400 shrink-0 whitespace-nowrap"
                    title={audioPath.trim() ? t('editor.newSongDialog.detectBpmTitle') : t('editor.newSongDialog.selectAudioFirst')}
                  >
                    {isDetectingBpm ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin mr-1.5" />
                        {t('editor.newSongDialog.detecting')}
                      </>
                    ) : (
                      <>
                        <Activity className="w-3.5 h-3.5 mr-1.5" />
                        {t('editor.newSongDialog.detectBpm')}
                      </>
                    )}
                  </Button>
                </div>
                <p className="text-xs text-slate-600">{t('editor.newSongDialog.bpmInfo')}</p>
                {bpmError && (
                  <p className="text-xs text-red-400">{t('editor.newSongDialog.bpmFailed')} {bpmError}</p>
                )}
                {bpmResult && !isDetectingBpm && (
                  <p className="text-xs text-green-400">
                    {t('editor.newSongDialog.bpmDetected').replace('{bpm}', String(Math.round(bpmResult.bpm))).replace('{duration}', (bpmResult.duration_ms / 1000).toFixed(1))}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-gap" className="text-slate-400 text-xs">{t('editor.newSongDialog.gap')}</Label>
                <Input
                  id="new-gap"
                  type="number"
                  value={gap}
                  onChange={(e) => setGap(parseInt(e.target.value) || 0)}
                  className="bg-slate-800 border-slate-600"
                />
                <p className="text-xs text-slate-600">{t('editor.newSongDialog.gapDesc')}</p>
              </div>
              <div className="space-y-2">
                <Label className="text-slate-400 text-xs">{t('editor.newSongDialog.genre')}</Label>
                <Select value={genre} onValueChange={setGenre}>
                  <SelectTrigger className="bg-slate-800 border-slate-600">
                    <SelectValue placeholder={t('editor.newSongDialog.genrePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {allGenres.map(g => (
                      <SelectItem key={g} value={g}>{g}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-slate-400 text-xs">{t('editor.newSongDialog.language')}</Label>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger className="bg-slate-800 border-slate-600">
                    <SelectValue placeholder={t('editor.newSongDialog.languagePlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {allLanguages.map(l => (
                      <SelectItem key={l} value={l}>{l}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-edition" className="text-slate-400 text-xs">{t('editor.newSongDialog.edition')}</Label>
              <Input
                id="new-edition"
                value={edition}
                onChange={(e) => setEdition(e.target.value)}
                placeholder={t('editor.newSongDialog.editionPlaceholder')}
                className="bg-slate-800 border-slate-600"
              />
            </div>
          </div>

          <Separator className="bg-slate-700" />

          {/* Section 2: Lyrics Input */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-400 flex items-center gap-2">
              <Music className="w-4 h-4" /> {t('editor.newSongDialog.lyrics')}
            </h3>
            <Textarea
              value={lyricsText}
              onChange={(e) => handleLyricsChange(e.target.value)}
              placeholder={t('editor.newSongDialog.lyricsPlaceholder')}
              className="bg-slate-800 border-slate-600 min-h-[160px] font-mono text-sm"
            />
            {syllableResult && (
              <div className="flex items-center gap-4 text-xs text-slate-500">
                <span>{syllableResult.lines.length} {t('editor.newSongDialog.lines')}</span>
                <span>{syllableResult.totalSyllables} {t('editor.newSongDialog.syllables')}</span>
              </div>
            )}
          </div>

          <Separator className="bg-slate-700" />

          {/* Section 3: Media Files */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-400 flex items-center gap-2">
              <FolderOpen className="w-4 h-4" /> {t('editor.newSongDialog.mediaFiles')}
            </h3>
            <p className="text-xs text-slate-600">
              {t('editor.newSongDialog.mediaFilesDesc')}
            </p>
            <div className="grid grid-cols-1 gap-3">
              {/* Audio */}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <Music className="w-4 h-4 text-cyan-400 shrink-0" />
                    <Input
                      value={audioPath}
                      onChange={(e) => setAudioPath(e.target.value)}
                      placeholder={t('editor.newSongDialog.noAudioSelected')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => pickFile('audio', setAudioPath)}
                    className="border-slate-600 text-slate-400 shrink-0"
                  >
                    {t('editor.newSongDialog.browse')}
                  </Button>
                </div>
                <p className="text-[10px] text-white/40 pl-1">
                  {t('editor.newSongDialog.formats.audio')} · {t('editor.newSongDialog.formats.audioMidi')}
                </p>
              </div>

              {/* Video — local file + optional platform/direct URL */}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <Film className="w-4 h-4 text-purple-400 shrink-0" />
                    <Input
                      value={videoPath}
                      onChange={(e) => setVideoPath(e.target.value)}
                      placeholder={t('editor.newSongDialog.noVideoSelected')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => pickFile('video', setVideoPath)}
                    className="border-slate-600 text-slate-400 shrink-0"
                  >
                    {t('editor.newSongDialog.browse')}
                  </Button>
                </div>
                {/* Video URL — YouTube/Dailymotion/Vimeo/Rutube/VK/Bilibili/Niconico
                    links, direct video URLs or full embed codes. Classified into
                    the matching Song field (same contract as the #VIDEO editor field). */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <Link2 className="w-4 h-4 text-purple-300 shrink-0" />
                    <Input
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      placeholder={t('editor.newSongDialog.videoUrlPlaceholder')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                      inputMode="url"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-white/40 pl-1">
                  {t('editor.newSongDialog.formats.video')}
                </p>
              </div>

              {/* Cover */}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />
                    <Input
                      value={coverPath}
                      onChange={(e) => setCoverPath(e.target.value)}
                      placeholder={t('editor.newSongDialog.noCoverSelected')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => pickFile('cover', setCoverPath)}
                    className="border-slate-600 text-slate-400 shrink-0"
                  >
                    {t('editor.newSongDialog.browse')}
                  </Button>
                </div>
                <p className="text-[10px] text-white/40 pl-1">
                  {t('editor.newSongDialog.formats.cover')}
                </p>
              </div>

              {/* Background — local image file + optional URL (image or video/platform link).
                  The background acts as the fallback layer when no video is available. */}
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <Wallpaper className="w-4 h-4 text-emerald-400 shrink-0" />
                    <Input
                      value={backgroundPath}
                      onChange={(e) => setBackgroundPath(e.target.value)}
                      placeholder={t('editor.newSongDialog.noBackgroundSelected')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => pickFile('background', setBackgroundPath)}
                    className="border-slate-600 text-slate-400 shrink-0"
                  >
                    {t('editor.newSongDialog.browse')}
                  </Button>
                </div>
                {/* Background URL — image URLs (visual fallback) or video URLs /
                    platform links (played as a fallback video when no video is set). */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 min-w-0">
                    <Link2 className="w-4 h-4 text-emerald-300 shrink-0" />
                    <Input
                      value={backgroundUrl}
                      onChange={(e) => setBackgroundUrl(e.target.value)}
                      placeholder={t('editor.newSongDialog.backgroundUrlPlaceholder')}
                      className="bg-transparent border-none shadow-none focus-visible:ring-0 text-sm h-auto p-0"
                      inputMode="url"
                    />
                  </div>
                </div>
                <p className="text-[10px] text-white/40 pl-1">
                  {t('editor.newSongDialog.formats.background')}
                </p>
              </div>
            </div>
          </div>

          <Separator className="bg-slate-700" />

          {/* Actions */}
          <div className="flex justify-between items-center pt-2">
            <Button variant="outline" onClick={onCancel} className="border-slate-600 text-slate-400">
              {t('editor.newSongDialog.cancel')}
            </Button>
            <Button
              onClick={handleSave}
              disabled={!isValid || isSaving}
              className="bg-gradient-to-r from-cyan-600 to-purple-600 hover:from-cyan-700 hover:to-purple-700 disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin mr-2" />
                  {t('editor.newSongDialog.creating')}
                </>
              ) : (
                <>
                  <Save className="w-4 h-4 mr-2" />
                  {t('editor.newSongDialog.create')}
                </>
              )}
            </Button>
          </div>

          {/* Info text */}
          <div className="text-xs text-slate-600 space-y-1">
            <p>{t('editor.newSongDialog.noNotesHint')}</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
