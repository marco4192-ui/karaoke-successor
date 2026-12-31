/**
 * R147: Folder-walk safety — cycle protection, caps and the single-file scan.
 *
 * The user reported that loading an additional library source never ended
 * ("infinite loop", no songs added). Root cause: collectAllFiles() recursed
 * into every is_directory entry with NO cycle protection — a symlink/junction
 * pointing back at an ancestor recursed forever until the renderer died of
 * heap exhaustion (reproduced: "FATAL ERROR: Ineffective mark-compacts near
 * heap limit" in the pre-fix vitest worker).
 *
 * These tests run the REAL scanner code against a REAL directory tree via a
 * faithful mock of the Rust bridge (canonicalizing native_read_dir, symlink
 * metadata, native_realpath).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as realFs from 'node:fs';
import * as realPath from 'node:path';
import { tmpdir } from 'node:os';

// ── Mock @/lib/native-fs with REAL filesystem behavior (Rust parity) ────────
const readDirCalls: string[] = [];
vi.mock('@/lib/native-fs', () => ({
  nativeReadDir: async (dirPath: string) => {
    readDirCalls.push(dirPath);
    // Rust: validate_safe_path → canonicalize (resolves symlinks!)
    const canonical = realFs.realpathSync(dirPath);
    const entries = realFs.readdirSync(canonical, { withFileTypes: true });
    return entries.map(e => {
      const full = realPath.join(canonical, e.name);
      // Rust: entry_path.is_dir() FOLLOWS symlinks;
      // entry.file_type().is_symlink() does NOT (reparse points on Windows).
      const stat = realFs.statSync(full);
      return {
        name: e.name,
        is_directory: stat.isDirectory(),
        is_file: stat.isFile(),
        path: full,
        is_symlink: e.isSymbolicLink(),
      };
    });
  },
  nativeReadFileText: async (filePath: string) => {
    const canonical = realFs.realpathSync(filePath);
    return realFs.readFileSync(canonical, 'utf-8');
  },
  // Rust native_realpath: canonical form, \\?\ stripped, null when missing
  nativeRealpath: async (filePath: string) => {
    try {
      return realFs.realpathSync(filePath);
    } catch {
      return null;
    }
  },
  nativePickFolder: async () => null,
  nativePickFileOpen: async () => null,
  nativePickFileSave: async () => null,
  nativeFileExists: async (p: string) => {
    try { realFs.realpathSync(p); return true; } catch { return false; }
  },
  nativeReadFileBytes: async () => '',
  nativeWriteFileText: async () => undefined,
}));

// Tauri environment
vi.mock('@/lib/file-storage-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/file-storage-utils')>();
  return { ...actual, isTauri: () => true };
});

import { scanSongsFolderTauri, scanSingleTxtFileTauri } from '@/lib/file-storage-scanner';

const TXT = (title: string, video?: string) => `#TITLE:${title}
#ARTIST:Testartist
#BPM:400
#GAP:0
${video ? `#VIDEO:${video}\n` : ''}: 0 0 60 Test
E
`;

let root: string;

function makeDir(p: string) { realFs.mkdirSync(p, { recursive: true }); }

describe('folder walk safety (cycle protection + caps)', () => {
  beforeEach(() => {
    readDirCalls.length = 0;
    root = realPath.join(tmpdir(), `karaoke-scan-safety-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    makeDir(root);
  });

  afterEach(() => {
    try { realFs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('normal case: subfolder songs + loose streaming txts directly in the root', async () => {
    // classic song folder (txt + local audio)
    makeDir(realPath.join(root, 'Artist - Song'));
    realFs.writeFileSync(realPath.join(root, 'Artist - Song', 'song.txt'), TXT('Local Song'));
    realFs.writeFileSync(realPath.join(root, 'Artist - Song', 'song.mp3'), 'fake-audio');
    // loose AllPartyKaraoke streaming txts in the ROOT — no subfolder needed
    realFs.writeFileSync(realPath.join(root, 'stream1.txt'), TXT('Stream Song 1', 'v=82-jTNka3uc'));
    realFs.writeFileSync(realPath.join(root, 'stream2.txt'), TXT('Stream Song 2', 'https://www.youtube.com/watch?v=abcdefghijk'));

    const result = await scanSongsFolderTauri(root);
    const titles = result.songs.map(s => s.title).sort();
    expect(titles).toEqual(['Local Song', 'Stream Song 1', 'Stream Song 2']);
    // The loose txts resolve to the ROOT folder with their file name
    const stream1 = result.songs.find(s => s.title === 'Stream Song 1');
    expect(stream1).toBeDefined();
    expect(stream1?.baseFolder).toBe(root);
    expect(stream1?.relativeTxtPath).toBe('stream1.txt');
    expect(stream1?.videoFile).toBe('https://www.youtube.com/watch?v=82-jTNka3uc');
    expect(result.errors).toHaveLength(0);
  }, 20000);

  it('REGRESSION: a symlink cycle terminates the scan instead of looping forever', async () => {
    makeDir(realPath.join(root, 'songs'));
    realFs.writeFileSync(realPath.join(root, 'songs', 'a.txt'), TXT('A', 'v=82-jTNka3uc'));
    // symlink pointing back at the ROOT → the pre-R147 infinite loop
    realFs.symlinkSync(root, realPath.join(root, 'songs', 'loop-back'));

    const result = await scanSongsFolderTauri(root);
    // The scan COMPLETES and finds the real song exactly once.
    expect(result.songs.map(s => s.title)).toEqual(['A']);
    // The cycle was detected and reported as a notice
    expect(result.errors.some(e => e.includes('Symlink cycle detected'))).toBe(true);
    // And it did not explode: the walk visited the tree once, not forever
    expect(readDirCalls.length).toBeLessThan(20);
  }, 20000);

  it('a junction-style link to an OUTSIDE folder is followed exactly once', async () => {
    // A second, real library outside the scanned root
    const outside = realPath.join(tmpdir(), `karaoke-scan-outside-${Date.now()}`);
    makeDir(realPath.join(outside, 'sub'));
    realFs.writeFileSync(realPath.join(outside, 'sub', 'outside.txt'), TXT('Outside Song', 'v=82-jTNka3uc'));
    try {
      // TWO symlinks to the same outside folder — the target is scanned ONCE
      realFs.symlinkSync(outside, realPath.join(root, 'link-a'));
      realFs.symlinkSync(outside, realPath.join(root, 'link-b'));

      const result = await scanSongsFolderTauri(root);
      expect(result.songs.map(s => s.title)).toEqual(['Outside Song']); // once, not twice
      expect(result.errors.some(e => e.includes('Symlink cycle detected'))).toBe(true);
    } finally {
      realFs.rmSync(outside, { recursive: true, force: true });
    }
  }, 20000);

  it('the depth cap stops runaway deep chains (completes, shallow songs kept)', async () => {
    // A song at depth 3 (within the cap) …
    makeDir(realPath.join(root, 'a', 'b', 'c'));
    realFs.writeFileSync(realPath.join(root, 'a', 'b', 'c', 'shallow.txt'), TXT('Shallow Song', 'v=82-jTNka3uc'));
    // … and a chain deeper than MAX_WALK_DEPTH (32)
    let p = root;
    for (let i = 0; i < 40; i++) {
      p = realPath.join(p, `d${i}`);
      makeDir(p);
    }
    realFs.writeFileSync(realPath.join(p, 'deep.txt'), TXT('Deep Song', 'v=82-jTNka3uc'));

    const result = await scanSongsFolderTauri(root);
    expect(result.songs.map(s => s.title)).toEqual(['Shallow Song']); // deep one cut off
    expect(result.errors.some(e => e.includes('Max directory depth'))).toBe(true);
  }, 20000);
});

describe('single-file scan (AllPartyKaraoke streaming txt as its own source)', () => {
  beforeEach(() => {
    root = realPath.join(tmpdir(), `karaoke-single-file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    makeDir(root);
  });

  afterEach(() => {
    try { realFs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('a streaming txt without any folder or local media becomes a song', async () => {
    const file = realPath.join(root, 'apk-song.txt');
    realFs.writeFileSync(file, TXT('APK Stream', 'https://www.youtube.com/watch?v=82-jTNka3uc'));

    const result = await scanSingleTxtFileTauri(file);
    expect(result.songs).toHaveLength(1);
    const song = result.songs[0];
    expect(song.title).toBe('APK Stream');
    expect(song.baseFolder).toBe(root);
    expect(song.relativeTxtPath).toBe('apk-song.txt');
    expect(song.videoFile).toBe('https://www.youtube.com/watch?v=82-jTNka3uc');
    expect(song.relativeAudioPath).toBeUndefined();
  }, 20000);

  it('a classic txt with SIBLING audio/cover files works as a single-file source too', async () => {
    const file = realPath.join(root, 'classic.txt');
    realFs.writeFileSync(file, `#TITLE:Classic Song\n#ARTIST:X\n#BPM:300\n#GAP:0\n#MP3:classic.mp3\n#COVER:cover.jpg\n: 0 0 60 Test\nE\n`);
    realFs.writeFileSync(realPath.join(root, 'classic.mp3'), 'fake-audio');
    realFs.writeFileSync(realPath.join(root, 'cover.jpg'), 'fake-cover');

    const result = await scanSingleTxtFileTauri(file);
    expect(result.songs).toHaveLength(1);
    expect(result.songs[0].relativeAudioPath).toBe('classic.mp3');
    expect(result.songs[0].relativeCoverPath).toBe('cover.jpg');
  }, 20000);

  it('a txt without playable media (no siblings, no stream) is rejected with an error', async () => {
    const file = realPath.join(root, 'orphan.txt');
    realFs.writeFileSync(file, TXT('Orphan')); // no #VIDEO, no siblings

    const result = await scanSingleTxtFileTauri(file);
    expect(result.songs).toHaveLength(0);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatch(/No playable media/i);
  }, 20000);

  it('rejects non-txt paths and missing directories gracefully', async () => {
    const notTxt = await scanSingleTxtFileTauri(realPath.join(root, 'song.mp3'));
    expect(notTxt.songs).toHaveLength(0);
    expect(notTxt.errors[0]).toMatch(/Not an UltraStar txt file/i);

    const missing = await scanSingleTxtFileTauri(realPath.join(root, 'does-not-exist.txt'));
    expect(missing.songs).toHaveLength(0);
    expect(missing.errors.length).toBeGreaterThan(0); // read failure surfaced
  }, 20000);
});
