/**
 * Full-stream party games — platform detection helpers.
 *
 * Companion Sing-A-Long (CPTM), Medley and Battle Royale play streaming-only
 * songs (AllKaraoke concept: #VIDEO/#SOURCE platform URL, no local media)
 * through the platform player. These tests lock the detection the medley
 * audio hook uses to decide between the platform player branch, the
 * video-as-audio fallback and the local audio path.
 */
import { describe, it, expect } from 'vitest';
import { hasPlatformStreamUrl } from '@/components/game/medley/hooks/use-medley-audio';
import type { Song } from '@/types/game';

function songWith(partial: Partial<Song>): Song {
  return {
    id: 'song-1',
    title: 'Test Song',
    artist: 'Test Artist',
    duration: 180000,
    bpm: 400,
    difficulty: 'medium',
    rating: 3,
    gap: 0,
    ...partial,
  } as Song;
}

describe('hasPlatformStreamUrl (medley full-stream detection)', () => {
  it('detects a YouTube URL in youtubeUrl (expanded AllKaraoke v=<id> shorthand)', () => {
    expect(hasPlatformStreamUrl(songWith({ youtubeUrl: 'https://www.youtube.com/watch?v=82-jTNka3uc' }))).toBe(true);
  });

  it('detects every other supported platform URL field', () => {
    expect(hasPlatformStreamUrl(songWith({ dailymotionUrl: 'https://www.dailymotion.com/video/x7tgad0' }))).toBe(true);
    expect(hasPlatformStreamUrl(songWith({ vimeoUrl: 'https://vimeo.com/123456789' }))).toBe(true);
    expect(hasPlatformStreamUrl(songWith({ rutubeUrl: 'https://rutube.ru/video/abc123/' }))).toBe(true);
    expect(hasPlatformStreamUrl(songWith({ vkVideoUrl: 'https://vk.com/video_ext.php?oid=1&id=2&hash=abc' }))).toBe(true);
    expect(hasPlatformStreamUrl(songWith({ bilibiliUrl: 'https://www.bilibili.com/video/BV1xx411c7mD' }))).toBe(true);
    expect(hasPlatformStreamUrl(songWith({ nicovideoUrl: 'https://www.nicovideo.jp/watch/sm9' }))).toBe(true);
  });

  it('detects a platform URL that landed in videoBackground (Tauri import path)', () => {
    expect(hasPlatformStreamUrl(songWith({ videoBackground: 'https://www.youtube.com/watch?v=82-jTNka3uc' }))).toBe(true);
  });

  it('does NOT classify a DIRECT video file URL as a platform stream (video-as-audio fallback)', () => {
    expect(hasPlatformStreamUrl(songWith({ videoBackground: 'https://cdn.example.com/song.mp4', hasEmbeddedAudio: true }))).toBe(false);
  });

  it('does NOT classify local-media songs as platform streams', () => {
    expect(hasPlatformStreamUrl(songWith({ audioUrl: 'blob:http://localhost/abcd' }))).toBe(false);
    expect(hasPlatformStreamUrl(songWith({ videoBackground: 'file:///songs/video.mp4' }))).toBe(false);
    expect(hasPlatformStreamUrl(songWith({}))).toBe(false);
  });
});
