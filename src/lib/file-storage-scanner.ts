// File Storage Scanner - Recursive song folder scanning and TXT parsing
// Extracted from tauri-file-storage.ts

import { LyricLine } from '@/types/game';
import { convertNotesToLyricLines } from '@/lib/parsers/notes-to-lyric-lines';
import { matchPlayerMarkerLine, matchDuetNotePrefix, lyricsIndicateDuet } from '@/lib/parsers/duet-markers';
import { matchUltraStarNoteLine, normalizeUltraStarWordBoundaries } from '@/lib/parsers/word-boundary';
import {
  nativeReadFileText,
  nativeReadDir,
  nativeRealpath,
} from '@/lib/native-fs';
import { normalizeTxtContent } from '@/lib/utils';
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, TXT_EXTENSIONS, COVER_EXTENSIONS } from '@/lib/media-extensions';
import { normalizeFilePath, COVER_PATTERNS } from '@/lib/file-storage-utils';
import { normalizeVideoUrlInput, detectVideoPlatform, isDirectVideoUrl } from '@/lib/url-utils';
import type { TauriScannedSong, TauriScanResult } from '@/lib/file-storage-types';
import { isTauri } from '@/lib/file-storage-utils';

// Collect all files recursively
interface CollectedFile {
  relativePath: string;
  fullPath: string;
  name: string;
}

/** Shared mutable state of one folder walk (cycle protection + caps). */
interface WalkState {
  /** Canonical identity of every directory already walked — symlink/junction
   *  cycles (a link pointing back at an ancestor) hit this set and stop.
   *  Normal dirs are keyed by their canonical path (Rust canonicalizes every
   *  native_read_dir argument, so entry paths are canonical-rooted); symlinked
   *  dirs are keyed by their RESOLVED target via native_realpath. */
  visitedDirs: Set<string>;
  dirCount: number;
  fileCount: number;
  /** Non-fatal notices (cap reached, cycle cut) for the scan result. */
  notices: string[];
  /** Optional live progress sink (called every ~25 directories). */
  onProgress?: (stats: { dirs: number; files: number }) => void;
}

/** Hard safety rails against runaway scans (e.g. a source accidentally
 *  pointing at a drive root). Generous enough for large song collections:
 *  a classic one-folder-per-song library with 20 000 songs stays under the
 *  directory cap; song folders deeper than 32 levels do not exist. */
const MAX_WALK_DEPTH = 32;
const MAX_WALK_DIRS = 50_000;
const MAX_WALK_FILES = 200_000;

/** Normalize a path to the canonical key form used by visitedDirs
 *  (forward slashes, no trailing slash, NFC). */
function walkKey(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').normalize('NFC');
}

async function collectAllFiles(
  basePath: string,
  currentPath: string,
  state: WalkState,
  depth: number,
  relPrefix: string
): Promise<CollectedFile[]> {
  const files: CollectedFile[] = [];

  if (depth > MAX_WALK_DEPTH) {
    state.notices.push(`Max directory depth (${MAX_WALK_DEPTH}) exceeded at '${relPrefix || '.'}' — subfolders skipped.`);
    return files;
  }

  try {
    // Use native command to bypass ACL
    const entries = await nativeReadDir(currentPath);
    state.dirCount++;
    if (state.dirCount % 25 === 0) {
      state.onProgress?.({ dirs: state.dirCount, files: state.fileCount });
    }

    for (const entry of entries) {
      // Windows: Tauri/Rust may return paths with the \\?\ Extended-Length prefix.
      // Strip it so paths match the basePath format (C:/Users/...).
      const fullPath = entry.path.replace(/^\\\\\?\\/, '');

      if (entry.is_directory) {
        // ── Cycle protection (the R147 infinite-loop fix) ──
        // A symlink/junction directory is identified by its RESOLVED target
        // (native_realpath); normal directories are their own canonical key.
        // A link that resolves to an already-visited directory (a cycle back
        // to an ancestor, or a second link to the same target) is skipped.
        let key: string;
        if (entry.is_symlink) {
          const resolved = await nativeRealpath(fullPath);
          key = resolved !== null ? walkKey(resolved) : walkKey(fullPath);
        } else {
          key = walkKey(fullPath);
        }
        if (state.visitedDirs.has(key)) {
          state.notices.push(`Symlink cycle detected at '${relPrefix ? `${relPrefix}/` : ''}${entry.name}' — not followed.`);
          continue;
        }
        if (state.dirCount >= MAX_WALK_DIRS) {
          state.notices.push(`Directory limit (${MAX_WALK_DIRS}) reached — remaining subfolders skipped.`);
          continue;
        }
        state.visitedDirs.add(key);
        // Recurse. The children are addressed through their VIRTUAL position
        // (the link path inside the source), not their physical target — the
        // song's baseFolder + relativePath must stay resolvable via the link.
        const subFiles = await collectAllFiles(
          basePath,
          fullPath,
          state,
          depth + 1,
          relPrefix ? `${relPrefix}/${entry.name}` : entry.name
        );
        for (const f of subFiles) files.push(f);
      } else if (entry.is_file) {
        if (state.fileCount >= MAX_WALK_FILES) {
          state.notices.push(`File limit (${MAX_WALK_FILES}) reached — remaining files skipped.`);
          continue;
        }
        state.fileCount++;
        // Relative path = position inside the source (relPrefix threading —
        // no absolute-path prefix matching, which broke for symlinked roots).
        const relativePath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        // CRITICAL: Normalize HTML entities that may have been introduced
        // during Tauri IPC serialization (e.g. &amp; → &)
        files.push({
          relativePath: normalizeFilePath(relativePath),
          fullPath: normalizeFilePath(fullPath),
          name: entry.name,
        });
      }
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[TauriScanner] Could not read directory:', currentPath, error);
  }

  return files;
}

// Process a single TXT file from a folder and create a song if valid.
// Shared audio/video/cover files from the folder are passed in.
async function processTxtFile(
  txtFile: { path: string; name: string },
  folderPath: string,
  audioFile: { path: string; name: string } | null,
  videoFile: { path: string; name: string } | null,
  coverFile: { path: string; name: string } | null,
  baseFolder: string
): Promise<TauriScannedSong | null> {
  // Read TXT content using native command (bypass ACL)
  let txtContent: string | null = null;
  try {
    const normalizedBase = normalizeFilePath(baseFolder);
    const fullPath = `${normalizedBase}/${normalizeFilePath(txtFile.path)}`;
    txtContent = await nativeReadFileText(fullPath);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.debug('[tauri-file-storage]: failed to read TXT content', error);
    return null;
  }

  if (!txtContent) {
    return null;
  }

  // Parse metadata from TXT
  const normalizedContent = normalizeTxtContent(txtContent);
  const lines = normalizedContent.split('\n');

  // Basic info
  let title = 'Unknown';
  let artist = 'Unknown';
  let bpm = 120;
  let gap = 0;
  let genre: string | undefined;
  let language: string | undefined;
  let year: number | undefined;

  // Preview
  let previewStart: number | undefined;
  let previewDuration: number | undefined;

  // File references
  let txtMp3File: string | undefined;
  let txtVideoFile: string | undefined;
  let txtCoverFile: string | undefined;
  let txtBackgroundFile: string | undefined;

  // Additional metadata
  let creator: string | undefined;
  let version: string | undefined;
  let edition: string | undefined;
  let tags: string | undefined;

  // Time control
  let start: number | undefined;
  let end: number | undefined;
  let videoGap: number | undefined;
  let videoStart: number | undefined;

  // Medley
  let medleyStartBeat: number | undefined;
  let medleyEndBeat: number | undefined;

  // Duet
  let p1Name: string | undefined;
  let p2Name: string | undefined;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('#TITLE:')) title = trimmed.substring(7).trim();
    else if (trimmed.startsWith('#ARTIST:')) artist = trimmed.substring(8).trim();
    else if (trimmed.startsWith('#BPM:')) bpm = parseFloat(trimmed.substring(5).replace(',', '.')) || 120;
    else if (trimmed.startsWith('#GAP:')) gap = Math.round(parseFloat(trimmed.substring(5).replace(',', '.'))) || 0;
    else if (trimmed.startsWith('#GENRE:')) genre = trimmed.substring(7).trim();
    else if (trimmed.startsWith('#LANGUAGE:')) language = trimmed.substring(10).trim();
    else if (trimmed.startsWith('#YEAR:')) year = parseInt(trimmed.substring(6)) || undefined;
    else if (trimmed.startsWith('#MP3:')) txtMp3File = trimmed.substring(5).trim();
    else if (trimmed.startsWith('#AUDIO:')) txtMp3File = trimmed.substring(7).trim();
    // #VIDEO: and #SOURCE: are read EXACTLY the same — #VIDEO: is the file
    // convention (real video files) and ALSO accepts video URLs, #SOURCE:
    // is the URL convention. Both land in txtVideoFile; http(s) values are
    // later mapped to the URL/videoBackground branch, file names to the
    // local video file path. normalizeVideoUrlInput expands the AllKaraoke
    // `v=<id>` YouTube shorthand to a full watch URL.
    else if (trimmed.startsWith('#VIDEO:')) txtVideoFile = normalizeVideoUrlInput(trimmed.substring(7));
    else if (trimmed.startsWith('#SOURCE:')) txtVideoFile = normalizeVideoUrlInput(trimmed.substring(8));
    else if (trimmed.startsWith('#COVER:')) txtCoverFile = trimmed.substring(7).trim();
    else if (trimmed.startsWith('#BACKGROUND:')) txtBackgroundFile = trimmed.substring(12).trim();
    else if (trimmed.startsWith('#START:')) {
      // #START is in SECONDS per the official UltraStar format spec (v1,
      // 3.3.7) — stored internally in milliseconds. It skips the beginning
      // of the media AND shifts the note timeline (see effectiveGap below).
      const startSec = parseFloat(trimmed.substring(7).replace(',', '.'));
      start = isNaN(startSec) ? undefined : Math.round(startSec * 1000);
    }
    else if (trimmed.startsWith('#END:')) { const v = parseInt(trimmed.substring(5)); end = v > 0 ? v : undefined; }
    else if (trimmed.startsWith('#VIDEOGAP:')) videoGap = parseFloat(trimmed.substring(10).replace(',', '.')) || undefined;
    else if (trimmed.startsWith('#VIDEOSTART:')) videoStart = parseFloat(trimmed.substring(12).replace(',', '.')) || undefined;
    else if (trimmed.startsWith('#PREVIEWSTART:')) previewStart = parseFloat(trimmed.substring(14)) || undefined;
    else if (trimmed.startsWith('#PREVIEWDURATION:')) previewDuration = parseFloat(trimmed.substring(17)) || undefined;
    else if (trimmed.startsWith('#MEDLEYSTARTBEAT:')) medleyStartBeat = parseInt(trimmed.substring(17)) || undefined;
    else if (trimmed.startsWith('#MEDLEYENDBEAT:')) medleyEndBeat = parseInt(trimmed.substring(15)) || undefined;
    else if (trimmed.startsWith('#CREATOR:')) creator = trimmed.substring(9).trim();
    else if (trimmed.startsWith('#VERSION:')) version = trimmed.substring(9).trim();
    else if (trimmed.startsWith('#EDITION:')) edition = trimmed.substring(9).trim();
    else if (trimmed.startsWith('#TAGS:')) tags = trimmed.substring(6).trim();
    else if (trimmed.startsWith('#P1:')) p1Name = trimmed.substring(4).trim();
    else if (trimmed.startsWith('#P2:')) p2Name = trimmed.substring(4).trim();
  }

  const normalizedTxtPath = normalizeFilePath(txtFile.path);
  const txtDir = normalizedTxtPath.includes('/') ? normalizedTxtPath.substring(0, normalizedTxtPath.lastIndexOf('/')) : '';

  const resolveTxtReference = (refFile: string | undefined, fallbackFile: { path: string } | null): string | undefined => {
    if (refFile) {
      if (refFile.startsWith('http://') || refFile.startsWith('https://')) return undefined;
      return txtDir ? normalizeFilePath(`${txtDir}/${refFile}`) : normalizeFilePath(refFile);
    }
    return fallbackFile?.path ? normalizeFilePath(fallbackFile.path) : undefined;
  };

  // ── Remote video source classification ──
  // #VIDEO/#SOURCE may carry a STREAMING PLATFORM URL (YouTube, …, incl.
  // the expanded AllKaraoke `v=<id>` shorthand) or a DIRECT video file URL.
  // Both play WITHOUT any local media file — the streaming-only concept
  // where a folder contains just the .txt.
  const videoIsPlatformStream = !!txtVideoFile && detectVideoPlatform(txtVideoFile) !== null;
  const videoIsDirectUrl = !!txtVideoFile && isDirectVideoUrl(txtVideoFile);

  let finalAudioPath: string | undefined;
  let finalVideoPath: string | undefined;
  // IMPORTANT: stays UNDEFINED unless the video genuinely carries the audio
  // (#MP3 pointing at a video file / direct video URL) — buildSongFromScanned
  // derives the folder-video fallback via `??` and a hard `false` would
  // silently mute local-video-only songs.
  let hasEmbeddedAudio: boolean | undefined;

  if (txtMp3File && !videoIsPlatformStream) {
    const mp3Ext = '.' + txtMp3File.split('.').pop()?.toLowerCase();
    if (VIDEO_EXTENSIONS.includes(mp3Ext)) {
      finalVideoPath = resolveTxtReference(txtMp3File, videoFile);
      hasEmbeddedAudio = true;
    } else {
      finalAudioPath = resolveTxtReference(txtMp3File, audioFile);
    }
  } else {
    // STREAMING-ONLY songs (platform stream in #VIDEO): the #MP3 reference
    // is VIRTUAL — the platform ships only the txt, the referenced mp3 does
    // not exist on disk. Only a REAL audio file found in the folder is kept
    // (it then wins over the stream); the bogus txt reference is dropped so
    // it can never shadow the streaming playback.
    finalAudioPath = audioFile?.path;
  }

  if (txtVideoFile && hasEmbeddedAudio !== true) {
    if (videoIsPlatformStream) {
      // Platform stream (YouTube etc.) — NO local video path: the game's
      // platform player renders the video and provides the audio
      // (usePlatformAudio). videoFile keeps the URL for videoBackground.
      finalVideoPath = undefined;
    } else if (videoIsDirectUrl) {
      // Direct video file URL — played (with audio) by the HTML5 <video>
      // element via videoBackground; no local path.
      finalVideoPath = undefined;
      hasEmbeddedAudio = !finalAudioPath;
    } else if (!txtVideoFile.startsWith('http://') && !txtVideoFile.startsWith('https://')) {
      finalVideoPath = resolveTxtReference(txtVideoFile, videoFile);
    }
  }
  if (!finalVideoPath && !videoIsPlatformStream && !videoIsDirectUrl) {
    finalVideoPath = videoFile?.path;
  }

  // Playability gate:
  // - Folder WITH local media → a resolvable audio/video path suffices
  //   (lazy txt references keep working as before).
  // - Folder WITHOUT local media (txt-only, the streaming concept) → the txt
  //   must declare a REMOTE video source; a txt that merely references local
  //   files that don't exist is skipped, exactly like the old folder gate.
  const folderHasLocalMedia = !!audioFile || !!videoFile;
  const hasPlayableMedia =
    (folderHasLocalMedia && (!!finalAudioPath || !!finalVideoPath)) ||
    videoIsPlatformStream || videoIsDirectUrl;
  if (!hasPlayableMedia) {
    return null;
  }

  // #START shifts the WHOLE note timeline: the song begins START seconds
  // into the media, beat 0 sits GAP milliseconds after that point (official
  // spec 3.3.6/3.3.7 — verified against AllKaraoke streaming txts where
  // "#START:42 / #GAP:52134 / #END:295000" places the last note at ~293 s).
  // The effective gap is stored on the song so every beat↔time computation
  // (editor grid, medley beats, lazy lyric re-parse) matches the absolute
  // note times. generateUltraStarTxt subtracts #START again on export.
  const effectiveGap = gap + (start ?? 0);

  const finalCoverPath = resolveTxtReference(txtCoverFile, coverFile);
  const finalBackgroundPath = resolveTxtReference(txtBackgroundFile, null);

  // Duet detection: header tags (#P1/#P2) OR body markers in the notes.
  // The old header-only check silently missed the MOST COMMON duet format
  // (body P1/P2 markers without header tags) — the "editor doesn't recognize
  // duet songs" bug.
  const lyrics = parseLyricsFromTxt(txtContent, bpm, effectiveGap);
  const isDuet = !!(p1Name || p2Name) || lyricsIndicateDuet(lyrics);
  const duetPlayerNames: [string, string] | undefined = isDuet
    ? [p1Name || 'Player 1', p2Name || 'Player 2']
    : undefined;

  return {
    title,
    artist,
    folderPath,
    baseFolder,
    relativeTxtPath: txtFile.path,
    relativeAudioPath: finalAudioPath,
    relativeVideoPath: finalVideoPath,
    relativeCoverPath: finalCoverPath,
    relativeBackgroundPath: finalBackgroundPath,
    // Effective gap = raw #GAP + #START offset (see above). Songs without
    // #START are completely unaffected.
    bpm, gap: effectiveGap, genre, language, year, previewStart, previewDuration, lyrics,
    creator, version, edition, tags,
    start, end, videoGap, videoStart,
    medleyStartBeat, medleyEndBeat,
    mp3File: txtMp3File,
    coverFile: txtCoverFile,
    backgroundFile: txtBackgroundFile,
    videoFile: txtVideoFile || undefined,
    isDuet, duetPlayerNames, hasEmbeddedAudio,
  };
}

/** Classify the files of ONE folder into txt/audio/video/cover buckets
 *  (shared media files apply to all .txt files in that folder). */
function classifyFolderFiles(files: Map<string, { path: string; name: string }>): {
  txtFiles: { path: string; name: string }[];
  audioFile: { path: string; name: string } | null;
  videoFile: { path: string; name: string } | null;
  coverFile: { path: string; name: string } | null;
} {
  let audioFile: { path: string; name: string } | null = null;
  let videoFile: { path: string; name: string } | null = null;
  let coverFile: { path: string; name: string } | null = null;
  const txtFiles: { path: string; name: string }[] = [];

  for (const [name, file] of files) {
    const ext = '.' + name.split('.').pop()?.toLowerCase();
    if (TXT_EXTENSIONS.includes(ext)) {
      txtFiles.push(file);
    } else if (AUDIO_EXTENSIONS.includes(ext)) {
      audioFile = file;
    } else if (VIDEO_EXTENSIONS.includes(ext)) {
      videoFile = file;
    } else if (COVER_EXTENSIONS.includes(ext)) {
      const isPriorityCover = COVER_PATTERNS.some(p => p.test(name));
      if (!coverFile || isPriorityCover) coverFile = file;
    }
  }
  return { txtFiles, audioFile, videoFile, coverFile };
}

// Process a folder: collect ALL txt files, audio/video/cover (shared),
// and produce one TauriScannedSong per .txt file.
async function processFolder(
  folderPath: string,
  files: Map<string, { path: string; name: string }>,
  baseFolder: string
): Promise<TauriScannedSong[]> {
  const { txtFiles, audioFile, videoFile, coverFile } = classifyFolderFiles(files);

  // Must have at least one TXT. Local audio/video is NO longer required:
  // STREAMING-ONLY txts (remote #VIDEO/#SOURCE URL — the AllKaraoke
  // concept, folder contains just the .txt) are accepted too; processTxtFile
  // drops txts that have neither local media nor a remote video source.
  if (txtFiles.length === 0) {
    return [];
  }

  // Process each .txt file as a separate song sharing the same media
  const results: TauriScannedSong[] = [];
  for (const txt of txtFiles) {
    const song = await processTxtFile(txt, folderPath, audioFile, videoFile, coverFile, baseFolder);
    if (song) results.push(song);
  }
  return results;
}

// Parse lyrics (notes) from UltraStar TXT content
function parseLyricsFromTxt(content: string, bpm: number, gap: number): LyricLine[] {
  const cleanContent = normalizeTxtContent(content);

  const lines = cleanContent.split('\n').filter(l => l.trim().length > 0);
  const notes: Array<{ type: string; startBeat: number; duration: number; pitch: number; lyric: string; player?: 'P1' | 'P2' | 'P4' | 'P8' }> = [];
  const lineBreakBeats = new Set<number>();

  let currentPlayer: 'P1' | 'P2' | 'P4' | 'P8' | undefined = undefined;

  for (const line of lines) {
    // IMPORTANT: Use trimStart() — NOT trim() — to preserve trailing spaces on note lyrics.
    // A trailing space in the lyric (e.g., "the ") means this is a complete word.
    // No trailing space (e.g., "whis") means it's a syllable continuation.
    // Do NOT change this to trim() — that would break syllable parsing.
    // (Same rule as in ultrastar-metadata.ts and song-lyrics-loader.ts — keep all in sync.)
    const trimmedLine = line.trimStart();

    // Standalone P1/P2 marker — shared tolerant matcher (fixes dropped
    // markers with trailing whitespace and accepts "P1 :" variants)
    const markerTag = matchPlayerMarkerLine(trimmedLine);
    if (markerTag) { currentPlayer = markerTag; continue; }
    if (trimmedLine.startsWith('#')) continue;
    if (trimmedLine === 'E') break;

    if (trimmedLine.startsWith('-')) {
      const lineBreakMatch = trimmedLine.match(/^-\s*(-?\d+)/);
      if (lineBreakMatch) lineBreakBeats.add(parseInt(lineBreakMatch[1]));
      continue;
    }

    const duetPrefix = matchDuetNotePrefix(trimmedLine);
    let noteLine = trimmedLine;
    let notePlayer: 'P1' | 'P2' | 'P4' | 'P8' | undefined = currentPlayer;
    if (duetPrefix) {
      notePlayer = duetPrefix.player;
      noteLine = duetPrefix.rest;
    }

    // Shared note-line matcher — keeps the whitespace run between pitch
    // and lyric intact; variant-2 word boundaries (leading space before a
    // new word) are resolved by normalizeUltraStarWordBoundaries() below.
    const noteMatch = matchUltraStarNoteLine(noteLine);
    if (noteMatch) {
      // Raw lyric incl. leading whitespace — normalized below
      notes.push({ type: noteMatch.type, startBeat: noteMatch.startBeat, duration: noteMatch.duration, pitch: noteMatch.pitch, lyric: noteMatch.lyric, player: notePlayer });
      continue;
    }
  }

  // Resolve word-boundary conventions (variant-2 leading spaces → variant-1
  // trailing spaces) before lyric-line conversion.
  normalizeUltraStarWordBoundaries(notes, lineBreakBeats);

  return convertNotesToLyricLines(notes, lineBreakBeats, bpm, gap);
}

// Scan a songs folder recursively using Tauri's fs plugin
// This is the PRIMARY method for loading songs in Tauri
export async function scanSongsFolderTauri(
  baseSongsFolder: string,
  onProgress?: (stats: { dirs: number; files: number }) => void,
): Promise<TauriScanResult> {
  const result: TauriScanResult = {
    songs: [],
    errors: [],
    scannedFiles: 0,
  };

  if (!isTauri()) {
    result.errors.push('Not running in Tauri - cannot use file system scan');
    return result;
  }

  try {
    // ── Cycle protection: seed the visited set with the canonical identity
    // of the ROOT. nativeRealpath resolves symlinks/junctions, so a junction
    // INSIDE the tree pointing back at this root canonicalizes to the same
    // key and is not followed. Without a resolution (command unavailable /
    // broken link) the root key falls back to the normalized path — the
    // depth cap then bounds any cycle.
    const canonicalRoot = await nativeRealpath(baseSongsFolder);
    const rootKey = canonicalRoot !== null ? walkKey(canonicalRoot) : walkKey(baseSongsFolder);
    const state: WalkState = {
      visitedDirs: new Set([rootKey]),
      dirCount: 0,
      fileCount: 0,
      notices: [],
      onProgress,
    };

    // Collect ALL files first, then group by folder
    const allFiles = await collectAllFiles(baseSongsFolder, baseSongsFolder, state, 0, '');
    result.scannedFiles = allFiles.length;
    if (state.notices.length > 0) {
      // Non-fatal, but surfaced so a silently truncated scan is diagnosable
      result.errors.push(...state.notices);
    }

    // Group files by their parent folder
    const folderMap = new Map<string, Map<string, { path: string; name: string }>>();

    for (const file of allFiles) {
      // Get parent folder path relative to base folder
      const relativePath = file.relativePath;
      const pathParts = relativePath.split('/');

      // The song folder is the immediate parent of the file
      // For path like "Artist/Album/song.txt", the folder is "Artist/Album"
      const parentFolder = pathParts.length > 1 ? pathParts.slice(0, -1).join('/') : '';

      if (!folderMap.has(parentFolder)) {
        folderMap.set(parentFolder, new Map());
      }

      const folderFiles = folderMap.get(parentFolder);
      if (folderFiles) folderFiles.set(file.name, { path: relativePath, name: file.name });
    }

    // Process each folder
    // CRITICAL: Pass the absolute baseSongsFolder, NOT the relative songFolder from the map!
    // This is essential for getSongMediaUrl to construct correct absolute paths later
    for (const [songFolder, files] of folderMap) {
      const songs = await processFolder(songFolder, files, baseSongsFolder);
      result.songs.push(...songs);
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[TauriScanner] Scan failed:', error);
    result.errors.push(`Scan failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  return result;
}

/** True when a library source path denotes a single UltraStar .txt FILE
 *  (the AllPartyKaraoke streaming concept — one txt, no folder, no local
 *  media) rather than a folder to scan recursively. */
export function isTxtFileSource(sourcePath: string): boolean {
  return /\.txt$/i.test(sourcePath);
}

// Scan a SINGLE .txt file as its own library source (R147 — AllPartyKaraoke
// concept: standalone streaming txts without any folder structure).
// Sibling files in the same directory serve as optional media fallbacks
// (a classic txt next to its mp3/cover works too), but NO recursion happens.
export async function scanSingleTxtFileTauri(filePath: string): Promise<TauriScanResult> {
  const result: TauriScanResult = {
    songs: [],
    errors: [],
    scannedFiles: 1,
  };

  if (!isTauri()) {
    result.errors.push('Not running in Tauri - cannot use file system scan');
    return result;
  }

  const normalized = normalizeFilePath(filePath);
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash <= 0 || lastSlash === normalized.length - 1) {
    result.errors.push(`Not a valid file path: ${filePath}`);
    return result;
  }
  const baseFolder = normalized.slice(0, lastSlash);
  const fileName = normalized.slice(lastSlash + 1);
  if (!isTxtFileSource(fileName)) {
    result.errors.push(`Not an UltraStar txt file: ${fileName}`);
    return result;
  }

  try {
    // Optional media fallbacks: direct siblings (non-recursive) in the same
    // directory. AllPartyKaraoke txts need none of them — their media is the
    // #VIDEO stream — but a classic txt lying next to its audio/cover files
    // keeps working as a single-file source too.
    let audioFile: { path: string; name: string } | null = null;
    let videoFile: { path: string; name: string } | null = null;
    let coverFile: { path: string; name: string } | null = null;
    try {
      const siblings = await nativeReadDir(baseFolder);
      const siblingMap = new Map<string, { path: string; name: string }>();
      for (const entry of siblings) {
        if (entry.is_file) {
          siblingMap.set(entry.name, { path: entry.name, name: entry.name });
        }
      }
      ({ audioFile, videoFile, coverFile } = classifyFolderFiles(siblingMap));
    } catch {
      // Directory not readable (or gone) — a streaming txt still works
      // without sibling fallbacks.
    }

    // folderPath '' = the file lies directly in its base folder
    const song = await processTxtFile(
      { path: fileName, name: fileName },
      '',
      audioFile,
      videoFile,
      coverFile,
      baseFolder,
    );
    if (song) {
      result.songs.push(song);
    } else {
      result.errors.push(`No playable media found for '${fileName}' (no local audio/video next to it and no #VIDEO stream).`);
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('[TauriScanner] Single-file scan failed:', error);
    result.errors.push(`Scan failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  return result;
}
