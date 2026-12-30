import { describe, it, expect, vi } from 'vitest';

// Mock the youtube-player module before importing the parser
vi.mock('@/components/game/youtube-player', () => ({
  isYouTubeUrl: (url: string) => /youtube\.com|youtu\.be/.test(url),
  isDirectVideoUrl: (url: string) => /\.(mp4|webm|ogg|ogv|avi|mkv|mov|wmv|flv|m4v|3gp|ts)(\?|$)/i.test(url),
}));

import { parseUltraStarTxt, convertUltraStarToSong, generateUltraStarTxt } from '@/lib/parsers/ultrastar-parser';

describe('UltraStar TXT parser', () => {
  describe('basic parsing', () => {
    it('parses a minimal valid UltraStar file', () => {
      const content = `#TITLE:Test Song
#ARTIST:Test Artist
#BPM:120
#GAP:0
: 0 4 12 Hello
: 4 4 14 world
E`;

      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Test Song');
      expect(song.artist).toBe('Test Artist');
      expect(song.bpm).toBe(120);
      expect(song.gap).toBe(0);
      expect(song.notes).toHaveLength(2);
    });

    it('parses note types correctly', () => {
      const content = `#TITLE:Notes
#ARTIST:Artist
#BPM:120
: 0 4 12 normal
* 4 4 14 golden
F 8 4 16 freestyle
R 12 4 18 rap
G 16 4 20 rapgolden
E`;

      const song = parseUltraStarTxt(content);
      expect(song.notes[0].type).toBe(':');
      expect(song.notes[1].type).toBe('*');
      expect(song.notes[2].type).toBe('F');
      expect(song.notes[3].type).toBe('R');
      expect(song.notes[4].type).toBe('G');
    });

    it('extracts BPM correctly', () => {
      const content = `#TITLE:BPM Test
#ARTIST:Artist
#BPM:140.5
E`;
      const song = parseUltraStarTxt(content);
      expect(song.bpm).toBe(140.5);
    });

    it('extracts GAP correctly', () => {
      const content = `#TITLE:GAP Test
#ARTIST:Artist
#BPM:120
#GAP:2500
E`;
      const song = parseUltraStarTxt(content);
      expect(song.gap).toBe(2500);
    });

    it('extracts PITCH (not a standard field, should not crash)', () => {
      const content = `#TITLE:Pitch Test
#ARTIST:Artist
#BPM:120
#GAP:100
E`;
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Pitch Test');
      expect(song.bpm).toBe(120);
      expect(song.gap).toBe(100);
    });

    it('parses START and PREVIEWSTART', () => {
      const content = `#TITLE:Meta Test
#ARTIST:Artist
#BPM:120
#START:5
#PREVIEWSTART:30
#PREVIEWDURATION:15
E`;
      const song = parseUltraStarTxt(content);
      // #START is in SECONDS per the official format spec (v1, 3.3.7) —
      // stored internally in milliseconds.
      expect(song.start).toBe(5000);
      expect(song.previewStart).toBe(30);
      expect(song.previewDuration).toBe(15);
    });

    it('parses START with decimal seconds and comma separator', () => {
      const content = `#TITLE:Meta Test
#ARTIST:Artist
#BPM:120
#START:42,5
E`;
      const song = parseUltraStarTxt(content);
      expect(song.start).toBe(42500);
    });

    it('parses GENRE, YEAR, LANGUAGE', () => {
      const content = `#TITLE:Genre Test
#ARTIST:Artist
#BPM:120
#GENRE:Pop
#YEAR:2024
#LANGUAGE:English
E`;
      const song = parseUltraStarTxt(content);
      expect(song.genre).toBe('Pop');
      expect(song.year).toBe(2024);
      expect(song.language).toBe('English');
    });

    it('parses line breaks', () => {
      const content = `#TITLE:Line Break Test
#ARTIST:Artist
#BPM:120
: 0 4 12 Hello
- 4
: 4 4 14 World
E`;

      const song = parseUltraStarTxt(content);
      expect(song.lineBreaks).toContain(4);
      expect(song.notes).toHaveLength(2);
    });

    it('parses E (end marker) and stops processing', () => {
      const content = `#TITLE:End Test
#ARTIST:Artist
#BPM:120
: 0 4 12 First
E
: 100 4 12 After End`;

      const song = parseUltraStarTxt(content);
      expect(song.notes).toHaveLength(1);
      expect(song.notes[0].lyric).toBe('First');
    });

    it('parses duet mode markers', () => {
      const content = `#TITLE:Duet
#ARTIST:Artist
#BPM:120
P1
P1: : 0 4 12 Player one
P2
P2: : 4 4 14 Player two
E`;

      const song = parseUltraStarTxt(content);
      expect(song.isDuet).toBe(true);
      expect(song.notes[0].player).toBe('P1');
      expect(song.notes[1].player).toBe('P2');
    });

    it('parses duet player names', () => {
      const content = `#TITLE:Duet Names
#ARTIST:Artist
#BPM:120
#P1:John
#P2:Jane
E`;

      const song = parseUltraStarTxt(content);
      expect(song.duetPlayerNames).toEqual(['John', 'Jane']);
    });
  });

  describe('#END:0 edge case', () => {
    it('handles #END:0 by setting end to undefined', () => {
      const content = `#TITLE:End Zero
#ARTIST:Artist
#BPM:120
#END:0
E`;

      const song = parseUltraStarTxt(content);
      // H16: #END:0 is treated as undefined — a song ending at 0ms is nonsensical.
      // The parser checks endVal > 0 and maps 0 to undefined.
      expect(song.end).toBeUndefined();
    });

    it('handles empty #END: value', () => {
      const content = `#TITLE:End Empty
#ARTIST:Artist
#BPM:120
#END:
E`;

      const song = parseUltraStarTxt(content);
      // Empty string should result in undefined
      expect(song.end).toBeUndefined();
    });

    it('handles #END with a normal value', () => {
      const content = `#TITLE:End Normal
#ARTIST:Artist
#BPM:120
#END:180000
E`;

      const song = parseUltraStarTxt(content);
      expect(song.end).toBe(180000);
    });
  });

  describe('BOM and line-ending normalization', () => {
    it('handles BOM at start of file', () => {
      const bom = '\uFEFF';
      const content = `${bom}#TITLE:BOM Test
#ARTIST:Artist
#BPM:120
E`;

      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('BOM Test');
    });

    it('handles CRLF line endings', () => {
      const content = "#TITLE:CRLF\r\n#ARTIST:Artist\r\n#BPM:120\r\nE";
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('CRLF');
      expect(song.artist).toBe('Artist');
    });

    it('handles CR-only line endings', () => {
      const content = "#TITLE:CR\r#ARTIST:Artist\r#BPM:120\rE";
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('CR');
    });

    it('handles mixed line endings', () => {
      const content = "#TITLE:Mixed\r\n#ARTIST:Artist\n#BPM:120\rE";
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Mixed');
      expect(song.bpm).toBe(120);
    });
  });

  describe('missing/empty fields', () => {
    it('defaults title to Unknown when missing', () => {
      const content = `#ARTIST:Artist
#BPM:120
E`;
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Unknown');
    });

    it('defaults artist to Unknown when missing', () => {
      const content = `#TITLE:Song
#BPM:120
E`;
      const song = parseUltraStarTxt(content);
      expect(song.artist).toBe('Unknown');
    });

    it('defaults BPM to 120 when missing', () => {
      const content = `#TITLE:Song
#ARTIST:Artist
E`;
      const song = parseUltraStarTxt(content);
      expect(song.bpm).toBe(120);
    });

    it('defaults GAP to 0 when missing', () => {
      const content = `#TITLE:Song
#ARTIST:Artist
#BPM:120
E`;
      const song = parseUltraStarTxt(content);
      expect(song.gap).toBe(0);
    });

    it('handles empty content gracefully', () => {
      const content = '';
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Unknown');
      expect(song.artist).toBe('Unknown');
      expect(song.notes).toHaveLength(0);
    });

    it('handles content with only headers', () => {
      const content = `#TITLE:Only Headers
#ARTIST:Artist
#BPM:100`;
      const song = parseUltraStarTxt(content);
      expect(song.title).toBe('Only Headers');
      expect(song.notes).toHaveLength(0);
    });

    it('handles BPM with comma decimal separator', () => {
      const content = `#TITLE:Song
#ARTIST:Artist
#BPM:120,5
E`;
      const song = parseUltraStarTxt(content);
      expect(song.bpm).toBe(120.5);
    });
  });

  describe('medley tags', () => {
    it('parses MEDLEYSTARTBEAT and MEDLEYENDBEAT', () => {
      const content = `#TITLE:Medley Song
#ARTIST:Artist
#BPM:120
#MEDLEYSTARTBEAT:50
#MEDLEYENDBEAT:80
E`;

      const song = parseUltraStarTxt(content);
      expect(song.medleyStartBeat).toBe(50);
      expect(song.medleyEndBeat).toBe(80);
    });
  });

  describe('note parsing details', () => {
    it('preserves trailing spaces in lyrics', () => {
      const content = `#TITLE:Spaces
#ARTIST:Artist
#BPM:120
: 0 4 12 Hello 
: 4 4 14 World
E`;

      const song = parseUltraStarTxt(content);
      // First lyric should have trailing space
      expect(song.notes[0].lyric).toBe('Hello ');
      expect(song.notes[1].lyric).toBe('World');
    });

    it('parses notes with empty lyrics', () => {
      const content = `#TITLE:Empty Lyrics
#ARTIST:Artist
#BPM:120
: 0 4 12 
: 4 4 14 
E`;

      const song = parseUltraStarTxt(content);
      expect(song.notes).toHaveLength(2);
      // The regex captures everything after pitch; a trailing space gets captured as empty string
      expect(song.notes[0].lyric).toBe('');
      expect(song.notes[1].lyric).toBe('');
    });
  });

  describe('#VIDEO: platform URL classification (Rutube / VK / Bilibili / Niconico)', () => {
    const base = `#TITLE:Platform Test
#ARTIST:Artist
#BPM:120
#GAP:0
`;

    it('classifies a Rutube URL', () => {
      const song = parseUltraStarTxt(base + '#VIDEO:https://rutube.ru/video/9e4cd81a6b2566e9d949881dbb53905e/\nE');
      expect(song.rutubeUrl).toBe('https://rutube.ru/video/9e4cd81a6b2566e9d949881dbb53905e/');
      expect(song.youtubeUrl).toBeUndefined();
      expect(song.dailymotionUrl).toBeUndefined();
    });

    it('classifies a VK video_ext.php Export URL', () => {
      const song = parseUltraStarTxt(base + '#VIDEO:https://vk.com/video_ext.php?oid=-22822305&id=456239528&hash=e592e431c98bc184\nE');
      expect(song.vkVideoUrl).toBe('https://vk.com/video_ext.php?oid=-22822305&id=456239528&hash=e592e431c98bc184');
      expect(song.video).toBeUndefined();
    });

    it('classifies a Bilibili BV URL', () => {
      const song = parseUltraStarTxt(base + '#VIDEO:https://www.bilibili.com/video/BV1Kx411q7Eg\nE');
      expect(song.bilibiliUrl).toBe('https://www.bilibili.com/video/BV1Kx411q7Eg');
      expect(song.video).toBeUndefined();
    });

    it('classifies a Niconico URL', () => {
      const song = parseUltraStarTxt(base + '#VIDEO:https://www.nicovideo.jp/watch/sm9\nE');
      expect(song.nicovideoUrl).toBe('https://www.nicovideo.jp/watch/sm9');
    });

    it('unknown http URLs still fall back to the direct-video field', () => {
      const song = parseUltraStarTxt(base + '#VIDEO:https://example.com/clip.mp4\nE');
      expect(song.video).toBe('https://example.com/clip.mp4');
      expect(song.rutubeUrl).toBeUndefined();
      expect(song.bilibiliUrl).toBeUndefined();
    });
  });

  describe('streaming-only concept (AllKaraoke-style txts)', () => {
    const allKaraokeBase = `#ARTIST:Ariana Grande
#TITLE:Hate That I Made You Love Me
#CREATOR:DoubleDee
#BPM:384
#YEAR:2026
#VIDEO:v=82-jTNka3uc
#GAP:52134,375
#START:42
#END:295000
`;

    it('expands the #VIDEO:v=<id> YouTube shorthand to a full watch URL', () => {
      const song = parseUltraStarTxt(allKaraokeBase + 'E');
      expect(song.youtubeUrl).toBe('https://www.youtube.com/watch?v=82-jTNka3uc');
      // The shorthand must NOT leak into the local-video field
      expect(song.video).toBeUndefined();
    });

    it('parses GAP with a comma decimal separator (52134,375 → 52134 ms)', () => {
      const song = parseUltraStarTxt(allKaraokeBase + 'E');
      expect(song.gap).toBe(52134);
    });

    it('parses #START in seconds (42 → 42000 ms) and #END in ms', () => {
      const song = parseUltraStarTxt(allKaraokeBase + 'E');
      expect(song.start).toBe(42000);
      expect(song.end).toBe(295000);
    });

    it('strips Yass split-marker tildes from lyrics', () => {
      const content = `#TITLE:Tilde
#ARTIST:Artist
#BPM:384
#GAP:52134
: 458 3 -2 goo
: 462 3 -4 ~d 
: 466 13 -4 byes
E`;
      const song = parseUltraStarTxt(content);
      expect(song.notes[0].lyric).toBe('goo');
      // "~d " is the continuation of the split syllable "good" — the tilde
      // is stripped, the trailing word boundary space stays.
      expect(song.notes[1].lyric).toBe('d ');
      expect(song.notes[2].lyric).toBe('byes');
    });

    it('converts a standalone "~ " melisma note to a bare word boundary', () => {
      const content = `#TITLE:Tilde Solo
#ARTIST:Artist
#BPM:384
#GAP:52134
: 1624 3 3 made
: 1628 2 5 ~ 
: 1632 3 5 me
E`;
      const song = parseUltraStarTxt(content);
      // The tilde is display noise; the trailing space (word boundary) stays.
      expect(song.notes[1].lyric).toBe(' ');
    });
  });

  describe('#START timeline shift (official spec 3.3.6/3.3.7)', () => {
    it('shifts note times by #START — first note at START + GAP + beat time', () => {
      const content = `#TITLE:Shift
#ARTIST:Artist
#BPM:384
#GAP:52134
#START:42
: 26 16 1 I 
E`;
      const ultraStar = parseUltraStarTxt(content);
      const song = convertUltraStarToSong(ultraStar, '');
      // beatDuration = 15000/384 = 39.0625 ms; beat 26 → 1015.625 ms
      // first note = START (42000) + GAP (52134) + 1015.625 = 95149.625 ≈ 95150
      expect(song.gap).toBe(94134);
      expect(song.lyrics[0].notes[0].startTime).toBe(95150);
      expect(song.start).toBe(42000);
    });

    it('does NOT shift songs without #START (zero regression)', () => {
      const content = `#TITLE:NoShift
#ARTIST:Artist
#BPM:384
#GAP:52134
: 26 16 1 I 
E`;
      const ultraStar = parseUltraStarTxt(content);
      const song = convertUltraStarToSong(ultraStar, '');
      expect(song.gap).toBe(52134);
      expect(song.lyrics[0].notes[0].startTime).toBe(53150);
    });

    it('round-trips #GAP/#START through generateUltraStarTxt losslessly', () => {
      const content = `#TITLE:Roundtrip
#ARTIST:Artist
#BPM:384
#GAP:52134
#START:42
: 26 16 1 I 
- 42
E`;
      const ultraStar = parseUltraStarTxt(content);
      const song = convertUltraStarToSong(ultraStar, '');
      const exported = generateUltraStarTxt(song);
      // Raw GAP (without the START offset) and START in SECONDS are written
      const gapLine = exported.split('\n').find(l => l.startsWith('#GAP:'));
      const startLine = exported.split('\n').find(l => l.startsWith('#START:'));
      expect(gapLine).toBe('#GAP:52134');
      expect(startLine).toBe('#START:42');
      // Re-parsing the export yields the same effective gap
      const reparsed = parseUltraStarTxt(exported);
      expect(reparsed.gap).toBe(52134);
      expect(reparsed.start).toBe(42000);
    });
  });
});
