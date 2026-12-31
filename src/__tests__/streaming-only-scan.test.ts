import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// The REAL uploaded AllKaraoke streaming txt (byte-exact, incl. the
// significant trailing spaces and Yass `~` split markers). The folder
// contains ONLY this file — no mp3, no video, no cover. The video streams
// from YouTube via the `#VIDEO:v=<id>` shorthand.
const ALLKARAOKE_TXT = readFileSync(
  '/home/z/my-project/upload/ariana-grande-hate-that-i-made-you-love-me.txt',
  'utf-8',
);

// A txt WITHOUT any remote video source — must NOT produce a song when the
// folder has no local media (old folder-gate behavior preserved).
const PLAIN_TXT_NO_MEDIA = `#TITLE:Readme
#ARTIST:Unknown
#BPM:120
#GAP:0
#MP3:song.mp3
: 0 4 12 la
E`;

// Controls which content nativeReadFileText hands out in the current test.
let currentTxtContent: string = ALLKARAOKE_TXT;

vi.mock('@/lib/file-storage-utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/file-storage-utils')>();
  return { ...actual, isTauri: () => true };
});

vi.mock('@/lib/native-fs', () => ({
  nativeReadDir: vi.fn(async (path: string) => [
    {
      path: `${path}/ariana-grande-hate-that-i-made-you-love-me.txt`,
      name: 'ariana-grande-hate-that-i-made-you-love-me.txt',
      is_directory: false,
      is_file: true,
    },
  ]),
  nativeReadFileText: vi.fn(async () => currentTxtContent),
  // R147 cycle protection: the scan resolves the root identity first
  nativeRealpath: vi.fn(async (p: string) => p),
}));

import { scanSongsFolderTauri } from '@/lib/file-storage-scanner';

describe('scanSongsFolderTauri — streaming-only concept (AllKaraoke txt-only folders)', () => {
  it('accepts a txt-only folder with the #VIDEO:v=<id> YouTube shorthand', async () => {
    currentTxtContent = ALLKARAOKE_TXT;
    const result = await scanSongsFolderTauri('/library/allkaraoke');

    expect(result.errors).toEqual([]);
    expect(result.songs).toHaveLength(1);

    const song = result.songs[0];
    // Metadata from the headers
    expect(song.title).toBe('Hate That I Made You Love Me');
    expect(song.artist).toBe('Ariana Grande');
    expect(song.year).toBe(2026);
    expect(song.language).toBe('English');

    // The shorthand is expanded to a full YouTube watch URL …
    expect(song.videoFile).toBe('https://www.youtube.com/watch?v=82-jTNka3uc');
    // … and does NOT leak into local media paths.
    expect(song.relativeVideoPath).toBeUndefined();
    expect(song.relativeAudioPath).toBeUndefined();
    // The virtual #MP3 reference (file not shipped by the platform) must not
    // shadow the stream — no embedded-audio flag, the platform player drives
    // both audio and video (usePlatformAudio).
    expect(song.hasEmbeddedAudio).toBeUndefined();

    // Time control: #START seconds → ms, effective GAP, #END absolute
    expect(song.start).toBe(42000);
    expect(song.gap).toBe(94134); // 52134 + 42000
    expect(song.end).toBe(295000);

    // Lyrics: shifted timeline + Yass tildes stripped + negative pitches kept
    const lyrics = song.lyrics ?? [];
    expect(lyrics.length).toBeGreaterThan(50);
    const firstNote = lyrics[0].notes[0];
    // beat 26 at 15000/384 ms per beat → 1015.625 ms; + GAP 52134 + START 42000
    expect(firstNote.startTime).toBe(95150);
    expect(firstNote.pitch).toBe(49); // relative 1 + MIDI base offset 48
    expect(lyrics[0].text).toBe('I can’t tell you why'); // typografisches Apostroph aus der Originaldatei

    // "goo" + "~d" + "byes" → the tilde is stripped, "goodbyes" is ONE word
    const goodbyesLine = lyrics.find(l => l.text.includes('goodbyes'));
    expect(goodbyesLine?.text).toBe('Got good at goodbyes');

    // Negative pitch note (": 114 2 -4 But ") survives with offset
    const butNote = lyrics.flatMap(l => l.notes).find(n => n.lyric.startsWith('But'));
    expect(butNote?.pitch).toBe(44); // -4 + 48

    // Standalone "~ " melisma notes render word boundaries, not tildes
    const anyTilde = lyrics.flatMap(l => l.notes).some(n => n.lyric.includes('~'));
    expect(anyTilde).toBe(false);

    // Last note of the song: beat 5081, duration 10 → ~292.6 s + 390 ms —
    // consistent with #END:295000 (last note + ~2.4 s outro)
    const lastLine = lyrics[lyrics.length - 1];
    const lastNote = lastLine.notes[lastLine.notes.length - 1];
    expect(lastNote.startTime).toBe(292611); // 94134 + 5081 * 39.0625
    expect(lastNote.startTime + lastNote.duration).toBeLessThan(295000);
  });

  it('still DROPS txts without any media or remote video source (no ghost songs)', async () => {
    currentTxtContent = PLAIN_TXT_NO_MEDIA;
    const result = await scanSongsFolderTauri('/library/broken');
    expect(result.songs).toHaveLength(0);
  });
});
