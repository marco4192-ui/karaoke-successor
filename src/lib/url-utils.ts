/**
 * Shared URL utility functions for detecting and parsing video URLs.
 * Used by ultrastar-parser.ts (lib layer) and the platform player components.
 *
 * Supported streaming platforms (#VIDEO: URL values):
 * - YouTube        (youtube.com, youtu.be, music.youtube.com, youtube-nocookie.com)
 * - Dailymotion    (dailymotion.com, dai.ly) — the ONLY major platform with
 *                  OFFICIAL ad events (AD_START/AD_END) for embeds
 * - Vimeo          (vimeo.com, player.vimeo.com) — ad-free, official player.js SDK
 * - Rutube         (rutube.ru) — postMessage Player API (playStart/currentTime/changeState)
 * - VK Video       (vk.com, vk.ru, vkvideo.ru, vkvideo.com — video_ext.php
 *                  embeds; hash optional, VK's embed dialog omits it for public videos)
 * - Bilibili       (bilibili.com) — iframe only, verified t= start param, manual start gate
 * - Niconico       (nicovideo.jp) — unofficial jsapi=1 postMessage API
 * Plus direct video file URLs (MP4/WebM/…) handled by the HTML5 <video> element.
 */

/** Unified streaming platform identifier. */
export type VideoPlatform = 'youtube' | 'dailymotion' | 'vimeo' | 'rutube' | 'vk' | 'bilibili' | 'nicovideo' | null;

/** Platforms without a playback API — the user must start the video manually. */
export const MANUAL_START_PLATFORMS: ReadonlyArray<NonNullable<VideoPlatform>> = ['bilibili'];

/** Unified error codes for platform players (YouTube code space + extension). */
export const VIDEO_ERROR_GEO = 1000;

// ─────────────────────────────────────────────────────────────────────────────
// Input normalization (embed codes & HTML entities)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Unescape the common HTML entities that appear in URLs pasted from web pages
 * or embed dialogs (`&amp;` → `&`, `&quot;`, `&#38;`, …). A VK embed src copied
 * from some pages arrives escaped — without this, `URLSearchParams` sees the
 * param `amp;id` instead of `id` and every extractor fails.
 */
export function unescapeUrlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?38;/g, '&')
    .replace(/&#0?35;/g, '#')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

/**
 * Extract the src URL from an `<iframe src="…">` / `<video src="…">` embed
 * snippet. VK Video's „Einbetten“ dialog hands users the full iframe code —
 * the REQUIRED embed hash lives in the src attribute. The regex spans line
 * breaks (multi-line attribute lists still match). Returns null for plain
 * URL strings (fast path: no '<').
 */
export function extractEmbedSrcUrl(input: string): string | null {
  if (!input || !input.includes('<')) return null;
  const iframeMatch = input.match(/<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i);
  if (iframeMatch?.[1]) return iframeMatch[1].trim();
  const videoMatch = input.match(/<video\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i);
  if (videoMatch?.[1]) return videoMatch[1].trim();
  return null;
}

/**
 * Expand the AllKaraoke/YouTube shorthand `v=<video-id>` (as written by
 * streaming-only UltraStar txt headers like `#VIDEO:v=82-jTNka3uc`) into a
 * full YouTube watch URL. Any other value passes through unchanged.
 */
export function expandYouTubeShorthand(input: string): string {
  if (!input) return input;
  const m = /^v=([A-Za-z0-9_-]{10,12})$/.exec(input.trim());
  return m ? `https://www.youtube.com/watch?v=${m[1]}` : input;
}

/**
 * Normalize ANY user-supplied video value (from a #VIDEO tag, an input field
 * or the jukebox link box) to a bare, entity-unescaped URL:
 *   `<iframe src="https://vk.com/video_ext.php?oid=…&amp;id=…&amp;hash=…" …></iframe>`
 *     → `https://vk.com/video_ext.php?oid=…&id=…&hash=…`
 *   `v=82-jTNka3uc` (AllKaraoke streaming shorthand in #VIDEO)
 *     → `https://www.youtube.com/watch?v=82-jTNka3uc`
 * Plain URLs pass through (only entity-unescaped + trimmed).
 */
export function normalizeVideoUrlInput(input: string): string {
  if (!input) return '';
  const trimmed = expandYouTubeShorthand(input.trim());
  const src = extractEmbedSrcUrl(trimmed) ?? trimmed;
  return unescapeUrlEntities(src).trim();
}

/**
 * Check if a URL points to a YouTube video.
 * Matches youtube.com, youtu.be, music.youtube.com, and youtube-nocookie.com.
 */
export function isYouTubeUrl(url: string): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('youtube.com') ||
    lower.includes('youtu.be') ||
    lower.includes('youtube-nocookie.com')
  );
}

/**
 * Check if a URL points to a Dailymotion video.
 * Matches dailymotion.com (any regional subdomain) and the shortener dai.ly.
 * Hostname-based so lookalike domains (e.g. "notdailymotion.com") are rejected.
 */
export function isDailymotionUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com')) return true;
    if (host === 'dai.ly' || host.endsWith('.dai.ly')) return true;
    return false;
  } catch {
    // Not a parseable absolute URL — fall back to pattern matching
    const lower = url.toLowerCase();
    return (
      /^https?:\/\/([a-z0-9-]+\.)*dailymotion\.com\//.test(lower) ||
      /^https?:\/\/([a-z0-9-]+\.)*dai\.ly\//.test(lower) ||
      /^(www\.)?dailymotion\.com\//.test(lower)
    );
  }
}

/**
 * Check if a URL points to a Vimeo video.
 * Matches vimeo.com and player.vimeo.com (but NOT e.g. "notvimeo.com").
 */
export function isVimeoUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com';
  } catch {
    const lower = url.toLowerCase();
    return /^https?:\/\/(www\.|player\.)?vimeo\.com\//.test(lower);
  }
}

/** Detect which streaming platform a URL belongs to (null = not a known platform).
 *  Tolerates full iframe embed snippets and HTML-escaped URLs — the input is
 *  normalized (src extracted, entities unescaped) before matching. */
export function detectVideoPlatform(url: string | undefined | null): VideoPlatform {
  if (!url) return null;
  const normalized = normalizeVideoUrlInput(url);
  if (!normalized) return null;
  if (isYouTubeUrl(normalized)) return 'youtube';
  if (isDailymotionUrl(normalized)) return 'dailymotion';
  if (isVimeoUrl(normalized)) return 'vimeo';
  if (isRutubeUrl(normalized)) return 'rutube';
  if (isVkVideoUrl(normalized)) return 'vk';
  if (isBilibiliUrl(normalized)) return 'bilibili';
  if (isNiconicoUrl(normalized)) return 'nicovideo';
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Bilibili
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check if a URL points to a Bilibili video.
 * Matches bilibili.com (watch pages AND the player.bilibili.com embed player).
 * b23.tv short links are NOT supported (they need a network redirect to resolve).
 */
export function isBilibiliUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) return true;
    return false;
  } catch {
    const lower = url.toLowerCase();
    return /^https?:\/\/([a-z0-9-]+\.)*bilibili\.com\//.test(lower);
  }
}

export interface BilibiliVideoRef {
  /** BV id including the "BV" prefix (preferred identifier). */
  bvid?: string;
  /** Legacy numeric av id (without the "av" prefix). */
  aid?: string;
  /** Part index (P1, P2, …) — 1-based, defaults to 1. */
  page: number;
  /** cid when explicitly present in a player.bilibili.com embed URL (optional). */
  cid?: string;
}

/**
 * Extract a Bilibili video reference from URL formats:
 * - https://www.bilibili.com/video/BV1Kx411q7Eg
 * - https://www.bilibili.com/video/BV1Kx411q7Eg?p=2
 * - https://www.bilibili.com/video/av84267566
 * - https://player.bilibili.com/player.html?bvid=BV…&aid=…&cid=…&page=1
 * Returns null when the URL is Bilibili but no id can be extracted (e.g. b23.tv).
 */
export function extractBilibiliRef(url: string): BilibiliVideoRef | null {
  if (!url) return null;
  let params: URLSearchParams | null = null;
  let path = '';
  try {
    const parsed = new URL(url);
    path = parsed.pathname;
    params = parsed.searchParams;
  } catch {
    // Not a parseable absolute URL — try the raw string for a BV/av id
    const rawBv = url.match(/(BV[a-zA-Z0-9]{8,12})/);
    if (rawBv?.[1]) return { bvid: rawBv[1], page: 1 };
    const rawAv = url.match(/av(\d{4,12})/i);
    if (rawAv?.[1]) return { aid: rawAv[1], page: 1 };
    return null;
  }

  // player.bilibili.com/player.html?bvid=…&aid=…&cid=…&page=N
  if (params) {
    const bvid = params.get('bvid');
    const aid = params.get('aid');
    if (bvid || aid) {
      const pageParam = parseInt(params.get('page') || '1', 10);
      return {
        bvid: bvid || undefined,
        aid: aid || undefined,
        cid: params.get('cid') || undefined,
        page: isFinite(pageParam) && pageParam > 0 ? pageParam : 1,
      };
    }
  }

  // /video/BV… or /video/av…
  const pathMatch = path.match(/^\/video\/(BV[a-zA-Z0-9]{8,12}|av\d{4,12})/i);
  if (pathMatch?.[1]) {
    const id = pathMatch[1];
    let page = 1;
    if (params) {
      const p = parseInt(params.get('p') || '1', 10);
      if (isFinite(p) && p > 0) page = p;
    }
    if (/^BV/i.test(id)) return { bvid: id, page };
    return { aid: id.replace(/^av/i, ''), page };
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Niconico
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check if a URL points to a Niconico video.
 * Matches nicovideo.jp watch pages and embed.nicovideo.jp players.
 */
export function isNiconicoUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'nicovideo.jp' || host.endsWith('.nicovideo.jp')) return true;
    return false;
  } catch {
    const lower = url.toLowerCase();
    return /^https?:\/\/([a-z0-9-]+\.)*nicovideo\.jp\//.test(lower);
  }
}

/**
 * Extract a Niconico video id (sm9, so35384944, nm…) from URL formats:
 * - https://www.nicovideo.jp/watch/sm9
 * - https://embed.nicovideo.jp/watch/sm9?jsapi=1
 * Returns null when no id can be extracted.
 */
export function extractNiconicoId(url: string): string | null {
  if (!url) return null;
  const m = url.match(/nicovideo\.jp\/watch\/((?:sm|so|nm)\d{1,12})/i)
    ?? url.match(/\b((?:sm|so|nm)\d{1,12})\b/);
  return m?.[1] ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// VK Video
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check if a URL points to a VK video.
 * Matches video pages AND video_ext.php embeds on all four VK domains —
 * vk.com / vk.ru / vkvideo.ru / vkvideo.com — including subdomains
 * (m.vk.com, m.vkvideo.ru, …). Protocol-relative URLs (//vk.com/…) are
 * accepted too (VK embed codes sometimes carry a scheme-less src).
 */
const VK_VIDEO_HOSTS = ['vk.com', 'vk.ru', 'vkvideo.ru', 'vkvideo.com'] as const;

function isVkVideoHost(host: string): boolean {
  return VK_VIDEO_HOSTS.some(h => host === h || host.endsWith(`.${h}`));
}

export function isVkVideoUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (isVkVideoHost(host) && (path.startsWith('/video') || path.startsWith('/video_ext.php'))) {
      return true;
    }
    return false;
  } catch {
    const lower = url.toLowerCase();
    // Also accepts protocol-relative URLs (//vk.com/…).
    return /^(?:https?:)?\/\/([a-z0-9-]+\.)*(vk\.com|vk\.ru|vkvideo\.ru|vkvideo\.com)\/video(_ext\.php)?/i.test(lower);
  }
}

export interface VkVideoRef {
  /** Owner id (negative for groups/clubs, positive for users). */
  oid: string;
  /** Video id. */
  videoId: string;
  /** Access hash — OPTIONAL. VK's current „Einbetten“ dialog omits it for
   *  public videos; hash-less video_ext.php embeds play fine in browsers.
   *  Watch links never carry one (see `embed`). */
  hash?: string;
  /** Playlist id (optional, from the list= query param). */
  list?: string;
  /** True when the URL is a video_ext.php embed URL (oid+id query params).
   *  False for watch links (/video-123_456) — those cannot be embedded
   *  directly and the player surfaces a „paste the embed code“ error. */
  embed?: boolean;
}

/**
 * Extract a VK video reference from URL formats:
 * - https://vk.com/video_ext.php?oid=-22822305&id=456239528&hash=e592…  (embed URL — hash present, private videos)
 * - https://vkvideo.ru/video_ext.php?oid=-49372827&id=456239295&hd=2     (hash-less embed — VALID, VK's current
 *   „Einbetten → Code kopieren“ output for public videos)
 * - //vk.com/video_ext.php?oid=1&id=2&hash=abc                            (protocol-relative embed src)
 * - https://vk.com/video-22822305_456239528                              (watch URL — NO hash, `embed` false;
 *   the player surfaces a „paste the embed code“ error for it)
 * - the raw iframe embed code (src is extracted first) and &amp;-escaped URLs
 * Returns null when no ids can be extracted. A missing hash is returned as
 * `hash: undefined` — valid for video_ext.php embeds, an error case for
 * watch links (distinguish via the `embed` flag).
 */
export function extractVkVideoRef(rawUrl: string): VkVideoRef | null {
  if (!rawUrl) return null;
  const url = normalizeVideoUrlInput(rawUrl);
  if (!url) return null;
  let params: URLSearchParams | null = null;
  let path = '';
  try {
    // Protocol-relative URLs (//vk.com/…) need a scheme for new URL()
    const parseable = url.startsWith('//') ? `https:${url}` : url;
    const parsed = new URL(parseable);
    path = parsed.pathname;
    params = parsed.searchParams;
  } catch {
    return null;
  }

  // video_ext.php?oid=…&id=…[&hash=…] — VK's embed URL. The hash is only
  // included for private videos now; public ones play without it.
  if (params) {
    const oid = params.get('oid');
    const id = params.get('id');
    if (oid && id) {
      return {
        oid,
        videoId: id,
        hash: params.get('hash') || undefined,
        list: params.get('list') || undefined,
        embed: /video_ext\.php/i.test(path),
      };
    }
  }

  // /video-12345_67890 (also /videos-12345 or query variants) — watch URL,
  // never carries an embed hash.
  const pathMatch = path.match(/^\/videos?(-?\d+)_(\d+)(?:\?|%3F|$)/i)
    ?? path.match(/^\/videos?(-?\d+)_(\d+)/i);
  if (pathMatch?.[1] && pathMatch?.[2]) {
    return { oid: pathMatch[1], videoId: pathMatch[2], embed: false };
  }

  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Rutube
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check if a URL points to a Rutube video.
 * Matches rutube.ru video pages and play/embed players.
 */
export function isRutubeUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host === 'rutube.ru' || host.endsWith('.rutube.ru')) return true;
    return false;
  } catch {
    const lower = url.toLowerCase();
    return /^https?:\/\/([a-z0-9-]+\.)*rutube\.ru\//.test(lower);
  }
}

/**
 * Extract a Rutube video id (32-char hex) from URL formats:
 * - https://rutube.ru/video/9e4cd81a6b2566e9d949881dbb53905e/
 * - https://rutube.ru/play/embed/9e4cd81a6b2566e9d949881dbb53905e/
 * Returns null when no id can be extracted.
 */
export function extractRutubeId(url: string): string | null {
  if (!url) return null;
  const m = url.match(/rutube\.ru\/(?:video|play\/embed)\/([a-f0-9]{16,40})/i);
  return m?.[1] ?? null;
}

/**
 * Extract a Dailymotion video ID ("xXXXXXX…" or numeric ID) from URL formats:
 * - https://www.dailymotion.com/video/x84sh87
 * - https://www.dailymotion.com/video/x84sh87_music
 * - https://dai.ly/x84sh87
 * - https://www.dailymotion.com/embed/video/x84sh87
 */
export function extractDailymotionId(url: string): string | null {
  if (!url) return null;
  const patterns = [
    /dailymotion\.com\/(?:embed\/)?video\/([a-zA-Z0-9]+)/i,
    /dai\.ly\/([a-zA-Z0-9]+)/i,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

export interface VimeoVideoRef {
  id: string;
  /** Unlisted-video access hash (vimeo.com/123456789/abcdef123). */
  hash?: string;
}

/**
 * Extract a Vimeo video reference from URL formats:
 * - https://vimeo.com/123456789
 * - https://vimeo.com/123456789/abcdef123        (unlisted + hash)
 * - https://vimeo.com/channels/music/123456789
 * - https://vimeo.com/groups/xxx/videos/123456789
 * - https://vimeo.com/album/xxx/video/123456789
 * - https://player.vimeo.com/video/123456789?h=abcdef123
 */
export function extractVimeoRef(url: string): VimeoVideoRef | null {
  if (!url) return null;
  let path = '';
  let queryHash: string | undefined;
  try {
    const parsed = new URL(url);
    path = parsed.pathname;
    queryHash = parsed.searchParams.get('h') || undefined;
  } catch {
    // Not a parseable absolute URL — try the raw string
    const raw = url.match(/(?:player\.)?vimeo\.com\/(video\/[^\s?#]+)/i);
    if (raw?.[1]) path = `/${raw[1]}`;
  }
  if (!path) return null;

  // Strip "video/" prefix (player.vimeo.com/video/ID[/hash])
  const videoMatch = path.match(/^\/video\/(\d{6,12})(?:\/([a-zA-Z0-9]+))?/i);
  if (videoMatch?.[1]) {
    return { id: videoMatch[1], hash: videoMatch[2] ?? queryHash };
  }

  // vimeo.com/channels/x/ID, /groups/x/videos/ID, /album/x/video/ID
  const channelMatch = path.match(/\/(?:videos?)\/(\d{6,12})(?:\/([a-zA-Z0-9]+))?$/i)
    ?? path.match(/^\/(?:channels?|groups?|album)\/[^/]+\/(?:videos?\/)?(\d{6,12})(?:\/([a-zA-Z0-9]+))?/i);
  if (channelMatch?.[1]) {
    return { id: channelMatch[1], hash: channelMatch[2] ?? queryHash };
  }

  // Plain vimeo.com/ID or vimeo.com/ID/hash (unlisted)
  const plainMatch = path.match(/^\/(\d{6,12})(?:\/([a-zA-Z0-9]+))?/i);
  if (plainMatch?.[1]) {
    return { id: plainMatch[1], hash: plainMatch[2] ?? queryHash };
  }

  return null;
}

/** Human-readable platform domain used in the ad overlay ("Einblendung über …"). */
export function platformAdLabel(platform: VideoPlatform): string {
  switch (platform) {
    case 'youtube': return 'youtube.com';
    case 'dailymotion': return 'dailymotion.com';
    case 'vimeo': return 'vimeo.com';
    case 'rutube': return 'rutube.ru';
    case 'vk': return 'vk.com';
    case 'bilibili': return 'bilibili.com';
    case 'nicovideo': return 'nicovideo.jp';
    default: return '';
  }
}

// Video file extensions that should be treated as direct video URLs.
// Includes formats commonly found in UltraStar song collections.
// Note: Browser/WebView support varies — MP4/WebM have universal support,
// while AVI/MKV/WMV depend on the system media framework (especially in Tauri).
const DIRECT_VIDEO_EXTENSIONS = [
  '.mp4', '.webm', '.ogg', '.ogv',
  '.avi', '.mkv', '.mov', '.wmv', '.flv', '.m4v', '.3gp', '.ts',
];

/**
 * Check if a URL points directly to a video file (MP4, WebM, OGG, etc.).
 * Used to distinguish direct video URLs from streaming platform URLs.
 */
export function isDirectVideoUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    return DIRECT_VIDEO_EXTENSIONS.some(ext => pathname.endsWith(ext));
  } catch {
    const lower = url.toLowerCase();
    return DIRECT_VIDEO_EXTENSIONS.some(ext => lower.endsWith(ext));
  }
}
