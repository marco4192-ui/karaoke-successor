import { NextResponse } from 'next/server';

// ===================== VOICE VOTE — ASR-Abstimmung =====================
//
// Nutzer-Idee (umgesetzt als generischer Baustein): Statt Song-Karten zu
// tippen, sagt jeder Spieler eine Zahl (1, 2, 3 …) in SEIN Gerät — die
// Companion-App nimmt 2,5 s Audio auf, schickt es hierher, der Server
// transkribiert (z-ai-web-dev-sdk ASR, Backend-only) und extrahiert die
// genannte Zahl. Die App castet die Stimme danach über den normalen
// Command-Weg (z. B. br_vote:<index>:<profileId>).
//
// Bewusst KEIN persistenter State: reine Funktion Audio → Zahl.

/** How many numbers a vote may carry (songs offered). */
const MAX_OPTIONS = 10;
/** Reject absurd payloads (base64 audio; ~10 s opus ≈ 100–200 KB). */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/**
 * Extract a spoken option number from a transcript.
 * Understands digits ("1", "2"), German words (eins, zwei, drei … zehn,
 * erste/zweite/dritte, einen/zwei …), English words (one, two … ten,
 * first/second/third) AND common ASR homophones — real-world tests showed
 * the recognizer often spells short number words phonetically ("zwei" →
 * "Sway", "two" → "too", "three" → "Free"). CJK numerals are included
 * because the multilingual model occasionally answers in Chinese.
 */
// NOTE: intentionally NOT exported — Next.js route files may only export
// HTTP handlers (GET/POST/…); any other export fails the generated route
// type check during `next build`.
function extractVoteNumber(text: string): number | null {
  const normalized = text
    .toLowerCase()
    .replace(/[.,!?;:„“"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return null;

  const wordMap: Array<[string, number]> = [
    // German
    ['eins', 1], ['einen', 1], ['eine', 1], ['ersten', 1], ['erste', 1],
    ['zwei', 2], ['zwo', 2], ['zweiten', 2], ['zweite', 2],
    ['drei', 3], ['dritten', 3], ['dritte', 3],
    ['vier', 4], ['vierten', 4], ['vierte', 4],
    ['fünf', 5], ['fuenf', 5], ['fünften', 5], ['fuenften', 5],
    ['sechs', 6], ['sechsten', 6],
    ['sieben', 7], ['siebten', 7],
    ['acht', 8], ['achten', 8],
    ['neun', 9], ['neunten', 9],
    ['zehn', 10], ['zehnten', 10],
    // English
    ['one', 1], ['won', 1], ['first', 1],
    ['two', 2], ['too', 2], ['to', 2], ['second', 2],
    ['three', 3], ['free', 3], ['tree', 3], ['third', 3],
    ['four', 4], ['for', 4], ['fore', 4], ['fourth', 4],
    ['five', 5], ['fifth', 5],
    ['six', 6], ['sixth', 6],
    ['seven', 7], ['seventh', 7],
    ['eight', 8], ['ate', 8], ['eighth', 8],
    ['nine', 9], ['ninth', 9],
    ['ten', 10], ['tenth', 10],
    // ASR homophones observed in real tests
    ['sway', 2], ['swae', 2], ['svai', 2],
  ];

  const tokens = normalized.split(' ');
  for (const token of tokens) {
    const asDigit = Number.parseInt(token, 10);
    if (Number.isFinite(asDigit) && String(asDigit) === token && asDigit >= 1 && asDigit <= MAX_OPTIONS) {
      return asDigit;
    }
    for (const [word, value] of wordMap) {
      if (token === word) return value;
    }
    // CJK numerals (the multilingual model occasionally answers in Chinese).
    const cjk: Record<string, number> = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    for (const ch of token) {
      if (ch in cjk) return cjk[ch];
    }
  }

  // Embedded digits ("song3", "option 3!") — last resort.
  const digitMatch = normalized.match(/\b([1-9]|10)\b/);
  if (digitMatch) return Number.parseInt(digitMatch[1], 10);
  return null;
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { audio?: string; maxOptions?: number };
    if (!body.audio || typeof body.audio !== 'string') {
      return NextResponse.json({ ok: false, error: 'audio_missing' }, { status: 400 });
    }
    // Strip a data-URL prefix if the client sent one.
    const base64 = body.audio.includes(',') ? body.audio.slice(body.audio.indexOf(',') + 1) : body.audio;
    if (base64.length === 0) {
      return NextResponse.json({ ok: false, error: 'audio_empty' }, { status: 400 });
    }
    if (base64.length > MAX_AUDIO_BYTES) {
      return NextResponse.json({ ok: false, error: 'audio_too_large' }, { status: 413 });
    }
    const maxOptions = typeof body.maxOptions === 'number' && body.maxOptions >= 1
      ? Math.min(MAX_OPTIONS, Math.floor(body.maxOptions))
      : 3;

    // ── ASR via z-ai-web-dev-sdk (SERVER-side only) ──
    // Real-world tests showed occasional transient failures (429-style
    // hiccups) — one quick retry makes the vote noticeably more reliable.
    const { default: ZAI } = await import('z-ai-web-dev-sdk');
    const zai = await ZAI.create();
    let text = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await zai.audio.asr.create({ file_base64: base64 });
        text = (response?.text ?? '').trim();
        break;
      } catch (err) {
        if (attempt === 0) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }
        throw err;
      }
    }

    if (!text) {
      return NextResponse.json({ ok: false, error: 'empty_transcript', text: '' }, { status: 200 });
    }

    const number = extractVoteNumber(text);
    if (number == null || number > maxOptions) {
      return NextResponse.json({ ok: false, error: 'no_number', text }, { status: 200 });
    }

    return NextResponse.json({ ok: true, text, number });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[voice-vote] failed:', err);
    return NextResponse.json({ ok: false, error: 'asr_failed' }, { status: 500 });
  }
}
