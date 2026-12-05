'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from '@/lib/i18n/translations';

interface ChatMessage {
  id: string;
  from: string;
  fromName: string;
  text: string;
  timestamp: number;
  isHost: boolean;
  challenge?: {
    songId: string;
    songTitle: string;
    songArtist: string;
    challengerClientId: string;
    challengerName: string;
    challengerProfileId?: string | null;
    challengerMicSource?: 'companion' | 'microphone';
    challengerMicId?: string;
    challengerMicName?: string;
    accepted: boolean;
    acceptedBy: string | null;
    acceptedByName: string | null;
  };
}

interface MobileChatProps {
  clientId: string;
  onClose: () => void;
  /** R94-4.2: configured desktop microphones (from the 2s gamestate push) —
   *  lets the acceptor pick their singing device when accepting a challenge. */
  availableMics?: Array<{ id: string; name: string }>;
}

export function MobileChat({ clientId, onClose, availableMics = [] }: MobileChatProps) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  // R94-4.2: the acceptor's singing device for the NEXT accepted challenge —
  // 'companion' (this phone, default) or a desktop mic id from availableMics.
  const [acceptorDevice, setAcceptorDevice] = useState<string>('companion');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Poll for new messages every 3 seconds
  const fetchMessages = useCallback(async () => {
    try {
      const res = await fetch(`/api/mobile?action=getchat&clientId=${encodeURIComponent(clientId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setMessages(data.messages || []);
        }
      }
    } catch {
      // Ignore polling errors
    }
  }, [clientId]);

  useEffect(() => {
    // Promise-Grenze für den initialen Fetch (setStates vor dem ersten await
    // im async Body); das Interval selbst ist eine erlaubte async-Grenze.
    void Promise.resolve().then(() => { void fetchMessages(); });
    const interval = setInterval(fetchMessages, 3000);
    return () => clearInterval(interval);
  }, [fetchMessages]);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSend = useCallback(async () => {
    const trimmed = inputText.trim();
    if (!trimmed || sending) return;
    setSending(true);

    try {
      const res = await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'chat',
          clientId,
          payload: { text: trimmed },
        }),
      });
      if (res.ok) {
        setInputText('');
        fetchMessages();
      }
    } catch {
      // Ignore send errors
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }, [inputText, sending, clientId, fetchMessages]);

  const handleAcceptChallenge = useCallback(async (messageId: string) => {
    if (acceptingId) return;
    setAcceptingId(messageId);
    // R94-4.2: chosen singing device travels with the acceptance — the
    // server writes it into the duel queue item (partnerMicSource/Id/Name).
    const chosenMic = availableMics.find(m => m.id === acceptorDevice);
    const acceptorMicSource = acceptorDevice === 'companion' ? 'companion' as const : 'microphone' as const;
    try {
      await fetch('/api/mobile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'accept_challenge',
          clientId,
          payload: {
            messageId,
            acceptorMicSource,
            acceptorMicId: chosenMic?.id,
            acceptorMicName: chosenMic?.name,
          },
        }),
      });
      fetchMessages();
    } catch { /* ignore */ }
    setAcceptingId(null);
  }, [clientId, acceptingId, fetchMessages, acceptorDevice, availableMics]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }, [handleSend]);

  const formatTime = (timestamp: number) => {
    const date = new Date(timestamp);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-8rem)]">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
        <button
          onClick={onClose}
          className="text-white/60 hover:text-white text-sm"
        >
          {t('mobileClient.back')}
        </button>
        <h2 className="text-lg font-bold flex items-center gap-2">
          💬 {t('mobileChat.title')}
        </h2>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full">
            <p className="text-white/30 text-sm">{t('mobileChat.noMessages')}</p>
          </div>
        )}
        {messages.map((msg) => {
          const isMine = !msg.isHost && msg.from === clientId;
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
            >
              <div className="flex items-center gap-2 mb-1">
                <span className={`text-xs ${msg.isHost ? 'text-cyan-400' : 'text-purple-400'}`}>
                  {msg.isHost ? t('mobileChat.host') : msg.fromName}
                </span>
                <span className="text-white/20 text-xs">{formatTime(msg.timestamp)}</span>
              </div>
              <div
                className={`max-w-[85%] px-3 py-2 rounded-2xl text-sm ${
                  isMine
                    ? 'bg-purple-500/30 text-white rounded-br-md'
                    : 'bg-white/10 text-white/90 rounded-bl-md'
                }`}
              >
                <p className="leading-snug">{msg.text}</p>

                {/* Challenge card inside message */}
                {msg.challenge && (
                  <div className="mt-2 rounded-lg bg-white/5 border border-white/10 p-2.5">
                    <div className="flex items-center gap-2 mb-1.5">
                      <span className="text-base">⚔️</span>
                      <span className="text-xs font-semibold text-amber-400">
                        {msg.challenge.songTitle} — {msg.challenge.songArtist}
                      </span>
                    </div>
                    {msg.challenge.accepted ? (
                      <p className="text-xs text-green-400">
                        ✅ {(t('songChallenge.acceptedBy') || 'Angenommen von')} {msg.challenge.acceptedByName}
                      </p>
                    ) : msg.challenge.challengerClientId !== clientId ? (
                      <>
                        {/* R94-4.2: singing device picker — this phone (default)
                            or one of the desktop microphones. */}
                        <div className="mb-2">
                          <label className="block text-[10px] uppercase tracking-wider text-white/35 mb-1">
                            {t('songChallenge.deviceLabel') || 'Dein Gesangs-Gerät'}
                          </label>
                          <select
                            value={acceptorDevice}
                            onChange={(e) => setAcceptorDevice(e.target.value)}
                            data-testid="challenge-device-select"
                            className="w-full appearance-none bg-white/10 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white cursor-pointer focus:outline-none focus:border-cyan-500/50"
                          >
                            <option value="companion" className="bg-[#1a1a2e] text-white">
                              📱 {t('songChallenge.deviceCompanion') || 'Companion-App'}
                            </option>
                            <option value="auto" className="bg-[#1a1a2e] text-white">
                              🎤 {t('songChallenge.deviceMic') || 'Desktop-Mikrofon'}
                            </option>
                            {availableMics.map(m => (
                              <option key={m.id} value={m.id} className="bg-[#1a1a2e] text-white">
                                🎤 {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          onClick={() => handleAcceptChallenge(msg.id)}
                          disabled={!!acceptingId}
                          className="w-full py-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-purple-500 text-white text-xs font-bold active:scale-95 transition-transform disabled:opacity-50"
                        >
                          {acceptingId === msg.id ? '...' : (t('songChallenge.acceptBtn') || 'Herausforderung annehmen')}
                        </button>
                      </>
                    ) : (
                      <p className="text-xs text-white/40">⏳ Warte auf Gegner...</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-4 py-3 border-t border-white/10 bg-black/20">
        <div className="flex gap-2">
          <input
            ref={inputRef}
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('mobileChat.placeholder')}
            maxLength={200}
            className="flex-1 bg-white/10 border border-white/10 rounded-full px-4 py-2.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-cyan-500/50 focus:bg-white/15 transition-colors"
          />
          <button
            onClick={handleSend}
            disabled={!inputText.trim() || sending}
            className="px-4 py-2.5 rounded-full bg-cyan-500 text-white text-sm font-medium hover:bg-cyan-400 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            {t('mobileChat.send')}
          </button>
        </div>
      </div>
    </div>
  );
}
MobileChat.displayName = 'MobileChat';
