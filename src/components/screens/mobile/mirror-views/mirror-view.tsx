'use client';

import React, { Component, type ReactNode, type ErrorInfo } from 'react';

// ===================== Typen =====================
import type {
  MirrorScreenId,
  GameState,
  QueueItem,
  MobileSong,
  GameResults,
  JukeboxWishlistItem,
  MobileView,
  GameMode,
  PitchData,
  MobileProfile,
  DesktopSettingsSnapshot,
  MobileHighscoreEntry,
  DailyProfileState,
  JukeboxMirrorState,
} from '../mobile-types';
import type { BrNoteTuple, BrNoteVisuals } from '@/hooks/use-mobile-br-scoring';
import type { OpponentProfile } from '@/hooks/use-mobile-data';

// ===================== Lite-Ansichten =====================
import { MirrorHomeLite } from './mirror-home-lite';
import { MirrorLibraryLite } from './mirror-library-lite';
import { MirrorQueueLite } from './mirror-queue-lite';
import { MirrorGameLite } from './mirror-game-lite';
import { MirrorCptmGameLite } from './mirror-cptm-game-lite';
import { MirrorSettingsLite } from './mirror-settings-lite';
import { MirrorHighscoresLite } from './mirror-highscores-lite';
import { MirrorDailyLite } from './mirror-daily-lite';
import { MirrorPartyLite } from './mirror-party-lite';
import { MirrorResultsLite } from './mirror-results-lite';
import { MirrorJukeboxLite } from './mirror-jukebox-lite';
import { MirrorAchievementsLite } from './mirror-achievements-lite';
import { MirrorPtmIntroLite } from './mirror-ptm-intro-lite';
import { MirrorMedleyIntroLite } from './mirror-medley-intro-lite';
import { MirrorBattleIntroLite } from './mirror-battle-intro-lite';
import { MirrorBrGameLite } from './mirror-br-game-lite';
import { MirrorMedleyGameLite } from './mirror-medley-game-lite';
import { MirrorTournamentIntroLite } from './mirror-tournament-intro-lite';
import { MirrorTournamentBracketLite } from './mirror-tournament-bracket-lite';
import { MirrorCompetitiveIntroLite } from './mirror-competitive-intro-lite';
import { MirrorRateMySongIntroLite } from './mirror-rate-my-song-intro-lite';
import { MirrorProfileLite } from './mirror-profile-lite';
import { MirrorPartySetupLite } from './mirror-party-setup-lite';
import { MirrorSongVotingLite } from './mirror-song-voting-lite';

// ===================== Props-Schnittstelle =====================

export interface MirrorViewProps {
  mirrorScreenId: MirrorScreenId;
  gameState: GameState;
  clientId: string | null;
  profileName: string;
  /** The companion's own profile id — used to match CPTM turn signals. */
  profileId?: string | null;
  /** Live pitch detected on THIS phone — used by the BR in-game mirror (Item 8.1). */
  currentPitch?: PitchData | null;
  /** Whether this phone's microphone is currently capturing (BR in-game mirror). */
  isMicListening?: boolean;
  /** 6.2: local BR scoring state (points, hitRate, on-pitch indicator)
   *  computed ON THIS PHONE by use-mobile-br-scoring — rendered by the BR
   *  in-game mirror's own-card feedback. */
  brScoring?: { score: number; hitRate: number; onPitch: boolean; active: boolean };
  /** 6.4: the loaded BR round notes — feeds the phone-side mini note stream. */
  brNotes?: BrNoteTuple[];
  /** 6.4: stable callback → desktop-timeline song position (ms) or null. */
  brGetSongPos?: () => number | null;
  /** R122: stable callback → live visual state (per-note hit fill + pitch
   *  trail) for the BR mini note stream. */
  brGetNoteVisuals?: () => BrNoteVisuals;

  // Warteschlange & Daten
  queue: QueueItem[];
  slotsRemaining: number;
  onRemoveFromQueue: (id: string) => void;
  onReorderQueue: (orderedIds: string[]) => Promise<void>;

  // Lieder
  songSearch: string;
  onSongSearchChange: (v: string) => void;
  songsLoading: boolean;
  songsError: string | null;
  songs: MobileSong[];
  filteredSongs: MobileSong[];
  showSongOptions: MobileSong | null;
  selectedGameMode: GameMode;
  selectedPartner: { id: string; name: string } | null;
  availablePartners: Array<{ id: string; name: string; code: string }>;
  opponents: OpponentProfile[];
  availableProfiles: OpponentProfile[];
  onShowSongOptions: (s: MobileSong | null) => void;
  onSelectGameMode: (m: GameMode) => void;
  onSelectPartner: (p: { id: string; name: string } | null) => void;
  onAddToQueue: (s: MobileSong) => Promise<void>;
  onLoadPartners: () => void;
  onLoadOpponents: () => void;
  onRefreshSongs: () => void;
  formatDuration: (ms: number) => string;
  difficulty: 'easy' | 'medium' | 'hard';
  onDifficultyChange: (d: 'easy' | 'medium' | 'hard') => void;
  playerMicSource: 'companion' | 'microphone';
  onPlayerMicSourceChange: (s: 'companion' | 'microphone') => void;
  partnerMicSource: 'companion' | 'microphone';
  onPartnerMicSourceChange: (s: 'companion' | 'microphone') => void;
  duetPartsSwapped: boolean;
  onDuetPartsSwappedChange: (v: boolean) => void;
  addedQueuePosition: number;

  // Jukebox
  jukeboxWishlist: JukeboxWishlistItem[];
  onRemoveFromJukebox: (id: string) => void;
  onRefreshJukebox: () => void;

  // Ergebnisse
  gameResults: GameResults | null;

  // Navigation
  onNavigate: (v: MobileView) => void;
  onOpenChat: () => void;

  // Fernsteuerung
  isRemoteLocked: boolean;
  remoteLockedBy: string | null;
  onAcquireRemote: () => void;
  onReleaseRemote: () => void;

  // Desktop-Mirroring: sendet einen Navigations-Command an den Desktop
  onSendDesktopCommand: (screen: string, data?: unknown) => void;

  // ─────────────────────────────────────────────────────────────────────
  // R33-c PROPS-VERTRAG (OPTIONAL — andere Agenten bauen darauf, exakt
  // diese Namen! Alle Felder werden aus mobile-client-view.tsx durchgereicht).
  // ─────────────────────────────────────────────────────────────────────

  /** R33/P1: GENAU remoteLock.lockedByMe — steuert die Variante
   *  (steuernd = bidirektionale Spiegelung vs. nicht-steuernd = lokale
   *  Navigation im erlaubten Menü). */
  isControlling?: boolean;

  /** R33/P5/P6/P16: Desktop-Settings-Snapshot (Werte + Webcam-Config +
   *  Standard-Schwierigkeit) — vom Connection-Hook (Pull bei (Re)Connect +
   *  Socket.IO-Push-on-Change). */
  settingsSnapshot?: DesktopSettingsSnapshot | null;

  /** R33/P10: Top-100-Local-Highscores (nur lesend, eigene filterbar). */
  highscores?: MobileHighscoreEntry[];
  onLoadHighscores?: () => void;

  /** R33/P12: Daily-Challenge-Snapshots je Profil (Slots/Wochenziel/Streak/Badges). */
  dailyState?: Record<string, DailyProfileState> | null;
  onLoadDailyState?: () => void;

  /** R33/P8: Jukebox-Spiegelzustand (Filter/Pool/Shuffle/Repeat). */
  jukeboxState?: JukeboxMirrorState | null;
  onLoadJukeboxState?: () => void;

  /** R33/P8: Companion-Profil (Profil-Karte der nicht-steuernden Startseite). */
  profile?: MobileProfile | null;

  /** R33/P8: Lokale Navigation (nicht-steuernde Companion) — CTA → Bibliothek/Queue,
   *  ohne remote_command an den Desktop. */
  onLocalNavigate?: (screen: string) => void;

  /** R33/P2: Profil-Karte antippen → Profil-Bearbeitung (eigenes Profil
   *  bleibt auch ohne Steuerung erlaubt). */
  onOpenProfile?: () => void;

  /** R39/P1: Spielmodus-Kachel der Startseite → Bibliothek mit vorgewähltem
   *  Modus öffnen (Shell setzt den Preset-State und navigiert lokal). */
  onLaunchMode?: (mode: 'single' | 'duel' | 'duet') => void;

  /** R39/P7: Vorgewählter Spielmodus für die Bibliothek (Setzen durch die
   *  Spielmodus-Kacheln der Startseite; null = kein Preset). */
  libraryPresetMode?: 'single' | 'duel' | 'duet' | null;

  /** R39/P7: Der eigene Verbindungscode — für nicht-steuernde Companion,
   *  damit Drag&Drop in der Queue nur die EIGENEN Items neu ordnet (Server
   * erlaubt fremde Items nur mit Fernsteuerungs-Lock). */
  ownCompanionCode?: string | null;
}

// ===================== Hauptkomponente =====================

/**
 * Per-view error boundary that catches React #300 (undefined return)
 * and any other render errors from individual mirror-lite views.
 * Falls back to null so the parent MirrorView never crashes.
 */
class MirrorViewErrorBoundary extends Component<
  { children: ReactNode; viewName: string },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(err: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.warn(`[MirrorView:${this.props.viewName}] Render error caught:`, err.message, info.componentStack);
  }
  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

/**
 * Safe wrapper that guarantees a child component never returns undefined.
 * React #300 occurs when a component returns undefined instead of
 * null/JSX. This wrapper catches that at the mirror-view level.
 */
function SafeView({ children, name }: { children: ReactNode; name: string }) {
  return (
    <MirrorViewErrorBoundary viewName={name}>
      {children !== undefined && children !== null ? children : null}
    </MirrorViewErrorBoundary>
  );
}

/**
 * Mirror-View-Container – schaltet automatisch zwischen den
 * Lite-Ansichten um, basierend auf dem aktuellen Desktop-Bildschirm.
 */
export const MirrorView: React.FC<MirrorViewProps> = function MirrorView({
  mirrorScreenId,
  gameState,
  clientId,
  profileName,
  profileId,
  currentPitch,
  isMicListening,
  brScoring,
  brNotes,
  brGetSongPos,
  brGetNoteVisuals,
  queue,
  slotsRemaining,
  onRemoveFromQueue,
  onReorderQueue,
  songSearch,
  onSongSearchChange,
  songsLoading,
  songsError,
  songs,
  filteredSongs,
  showSongOptions,
  selectedGameMode,
  selectedPartner,
  availablePartners,
  opponents,
  availableProfiles,
  onShowSongOptions,
 onSelectGameMode,
 onSelectPartner,
  onAddToQueue,
  onLoadPartners,
  onLoadOpponents,
  onRefreshSongs,
  formatDuration,
  difficulty,
  onDifficultyChange,
  playerMicSource,
  onPlayerMicSourceChange,
  partnerMicSource,
  onPartnerMicSourceChange,
  duetPartsSwapped,
  onDuetPartsSwappedChange,
  addedQueuePosition,
  jukeboxWishlist,
  onRemoveFromJukebox,
  onRefreshJukebox,
  gameResults,
  onNavigate,
  onOpenChat,
  isRemoteLocked,
  remoteLockedBy,
  onAcquireRemote,
  onReleaseRemote,
  onSendDesktopCommand,
  // R33-c Props-Vertrag
  isControlling,
  settingsSnapshot,
  highscores,
  onLoadHighscores,
  dailyState,
  onLoadDailyState,
  jukeboxState,
  onLoadJukeboxState,
  profile,
  onLocalNavigate,
  onOpenProfile,
  onLaunchMode,
  libraryPresetMode,
  ownCompanionCode,
}) {
  const navBase = { onNavigate, gameState };
  const desktopMirrorBase = { onSendDesktopCommand };

  // R33-c: Die Vertrags-Requisiten als Spread weiterreichen. Spread statt
  // expliziter Attribute, damit die Lite-Views (parallel von Agenten C/D/E
  // neu gebaut) nur die Felder deklarieren müssen, die sie wirklich nutzen.
  const mirrorData = {
    isControlling,
    settingsSnapshot,
    highscores,
    onLoadHighscores,
    dailyState,
    onLoadDailyState,
    jukeboxState,
    onLoadJukeboxState,
  };

  // R33: Identitäts-Requisiten als Spread (Agent D — eigene Scores/Achievements
  // filtern nach profileId). Spread statt expliziter Attribute, damit die
  // parallel neu gebauten Lite-Views nur deklarieren müssen, was sie nutzen.
  const mirrorIdentity = { profileId: profileId ?? null };

  switch (mirrorScreenId) {
    // ---------- Startseite ----------
    case 'home':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="home">
            <MirrorHomeLite
              gameState={gameState}
              queue={queue}
              onOpenChat={onOpenChat}
              onSendDesktopCommand={onSendDesktopCommand}
              isRemoteLocked={isRemoteLocked}
              remoteLockedBy={remoteLockedBy}
              lockedByMe={isControlling}
              isControlling={isControlling}
              onAcquireRemote={onAcquireRemote}
              onReleaseRemote={onReleaseRemote}
              onLocalNavigate={onLocalNavigate}
              onOpenProfile={onOpenProfile}
              profile={profile}
              onLaunchMode={onLaunchMode}
            />
          </SafeView>
        </div>
      );

    // ---------- Bibliothek / Liedsuche ----------
    case 'library':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="library">
          <MirrorLibraryLite
            songSearch={songSearch}
            onSongSearchChange={onSongSearchChange}
            songsLoading={songsLoading}
            songsError={songsError}
            songs={songs}
            filteredSongs={filteredSongs}
            showSongOptions={showSongOptions}
            selectedGameMode={selectedGameMode}
            selectedPartner={selectedPartner}
            availablePartners={availablePartners}
            opponents={opponents}
            availableProfiles={availableProfiles}
            clientId={clientId}
            onShowSongOptions={onShowSongOptions}
            onSelectGameMode={onSelectGameMode}
            onSelectPartner={onSelectPartner}
            onAddToQueue={onAddToQueue}
            onLoadPartners={onLoadPartners}
            onLoadOpponents={onLoadOpponents}
            onRefreshSongs={onRefreshSongs}
            formatDuration={formatDuration}
            difficulty={difficulty}
            onDifficultyChange={onDifficultyChange}
            playerMicSource={playerMicSource}
            onPlayerMicSourceChange={onPlayerMicSourceChange}
            partnerMicSource={partnerMicSource}
            onPartnerMicSourceChange={onPartnerMicSourceChange}
            duetPartsSwapped={duetPartsSwapped}
            onDuetPartsSwappedChange={onDuetPartsSwappedChange}
            addedQueuePosition={addedQueuePosition}
            onOpenChat={onOpenChat}
            initialGameMode={libraryPresetMode ?? undefined}
            {...navBase}
            {...desktopMirrorBase}
          />
          </SafeView>
        </div>
      );

    // ---------- Warteschlange ----------
    case 'queue':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="queue">
          <MirrorQueueLite
            queue={queue}
            slotsRemaining={slotsRemaining}
            onRemoveFromQueue={onRemoveFromQueue}
            onReorderQueue={onReorderQueue}
            availableProfiles={availableProfiles}
            isControlling={isControlling}
            ownCompanionCode={ownCompanionCode}
            {...navBase}
            {...desktopMirrorBase}
          />
          </SafeView>
        </div>
      );

    // ---------- Aktives Spiel ----------
    case 'game':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="game">
          <MirrorGameLite
            gameState={gameState}
            clientId={clientId}
            profileName={profileName}
            onNavigate={onNavigate}
            isRemoteLocked={isRemoteLocked}
            remoteLockedBy={remoteLockedBy}
            onAcquireRemote={onAcquireRemote}
            {...desktopMirrorBase}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- CPTM aktives Spiel (Companion Sing-A-Long) ----------
    case 'cptm-game':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="game">
          <MirrorCptmGameLite
            gameState={gameState}
            clientId={clientId}
            profileId={profileId ?? null}
            profileName={profileName}
            onNavigate={onNavigate}
            isRemoteLocked={isRemoteLocked}
            remoteLockedBy={remoteLockedBy}
            onAcquireRemote={onAcquireRemote}
            {...desktopMirrorBase}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- Einstellungen ----------
    case 'settings':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="settings">
          {/* R33/P2+P5+P6: Agent C baut die Settings-Mirror-Parität —
              settingsSnapshot + isControlling kommen aus dem Props-Vertrag. */}
          <MirrorSettingsLite {...navBase} {...desktopMirrorBase} {...mirrorData} />
          </SafeView>
        </div>
      );

    // ---------- Bestenliste ----------
    case 'highscores':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="highscores">
          {/* R33/P10: Agent D — eigene Highscores via gethighscores. */}
          <MirrorHighscoresLite {...navBase} {...desktopMirrorBase} {...mirrorData} {...mirrorIdentity} />
          </SafeView>
        </div>
      );

    // ---------- Tagesherausforderung ----------
    case 'dailyChallenge':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="dailyChallenge">
          {/* R33/P12: Agent D — Desktop-Parität (5 Tabs) + daily_start. */}
          <MirrorDailyLite {...navBase} {...desktopMirrorBase} {...mirrorData} {...mirrorIdentity} />
          </SafeView>
        </div>
      );

    // ---------- Party-Modus ----------
    case 'party':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="party">
          <MirrorPartyLite {...navBase} {...desktopMirrorBase} {...mirrorData} />
          </SafeView>
        </div>
      );

    // ---------- Spielergebnisse ----------
    case 'results':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="results">
          <MirrorResultsLite
            gameResults={gameResults}
            onNavigate={onNavigate}
            profile={profile}
            {...desktopMirrorBase}
          />
          </SafeView>
        </div>
      );

    // ---------- Jukebox ----------
    case 'jukebox':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="jukebox">
          {/* R33/P8: Agent E — Filter/Pool/Shuffle/Repeat via jukeboxState. */}
          <MirrorJukeboxLite
            jukeboxWishlist={jukeboxWishlist}
            onRemoveFromJukebox={onRemoveFromJukebox}
            onRefreshJukebox={onRefreshJukebox}
            {...navBase}
            {...desktopMirrorBase}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- Erfolge ----------
    case 'achievements':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="achievements">
          {/* R33/P9: Agent D — eigene Achievements via hostprofiles. */}
          <MirrorAchievementsLite {...navBase} {...desktopMirrorBase} {...mirrorData} {...mirrorIdentity} />
          </SafeView>
        </div>
      );

    // ---------- Profile-Verwaltung ----------
    // R40: Tab wieder aktiv (Rücknahme von R39/P9) — steuernde Companions
    // aktivieren/deaktivieren hier Spieler; mirrorIdentity liefert die live
    // übernommene Profil-ID für den "Du"-Badge (zuverlässiger als der
    // localStorage-Fallback in der View).
    case 'profile':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="profile">
          <MirrorProfileLite
            gameState={gameState}
            onNavigate={onNavigate}
            availableProfiles={availableProfiles}
            {...desktopMirrorBase}
            {...mirrorData}
            {...mirrorIdentity}
          />
          </SafeView>
        </div>
      );

    // ---------- Party-Mode-Setup ----------
    case 'party-setup':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="party-setup">
          <MirrorPartySetupLite
            gameState={gameState}
            onNavigate={onNavigate}
            availableProfiles={availableProfiles}
            {...desktopMirrorBase}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- Song-Abstimmung ----------
    case 'song-voting':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="song-voting">
          <MirrorSongVotingLite
            gameState={gameState}
            onNavigate={onNavigate}
            {...desktopMirrorBase}
          />
          </SafeView>
        </div>
      );

    // ---------- PTM/CPTM Intro (Ready Screen) ----------
    case 'ptm-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="ptm-intro">
          <MirrorPtmIntroLite
            gameState={gameState}
            profileName={profileName}
            profileId={profileId}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Medley Intro ----------
    case 'medley-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="medley-intro">
          <MirrorMedleyIntroLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Battle Royale Intro ----------
    case 'battle-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="battle-intro">
          <MirrorBattleIntroLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Battle Royale aktives Spiel (Live-Scores + eigenes Mitsingen) ----------
    case 'br-game':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="br-game">
          <MirrorBrGameLite
            gameState={gameState}
            clientId={clientId}
            profileId={profileId ?? null}
            profileName={profileName}
            currentPitch={currentPitch ?? null}
            isMicListening={isMicListening ?? false}
            brScoring={brScoring ?? null}
            brNotes={brNotes}
            brGetSongPos={brGetSongPos}
            brGetNoteVisuals={brGetNoteVisuals}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
            isRemoteLocked={isRemoteLocked}
            remoteLockedBy={remoteLockedBy}
            onAcquireRemote={onAcquireRemote}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- Medley Contest aktives Spiel (Snippet-Fortschritt + eigenes Mitsingen) ----------
    case 'medley-game':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="medley-game">
          <MirrorMedleyGameLite
            gameState={gameState}
            clientId={clientId}
            profileId={profileId ?? null}
            profileName={profileName}
            currentPitch={currentPitch ?? null}
            isMicListening={isMicListening ?? false}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
            isRemoteLocked={isRemoteLocked}
            remoteLockedBy={remoteLockedBy}
            onAcquireRemote={onAcquireRemote}
            {...mirrorData}
          />
          </SafeView>
        </div>
      );

    // ---------- Tournament Starting Screen (Next Match) ----------
    case 'tournament-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="tournament-intro">
          <MirrorTournamentIntroLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Tournament Bracket (Open Duels + Start buttons) ----------
    case 'tournament-bracket':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="tournament-bracket">
          <MirrorTournamentBracketLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Competitive (Missing Words / Blind) Intro ----------
    case 'competitive-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="competitive-intro">
          <MirrorCompetitiveIntroLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Rate My Song Intro ----------
    case 'rate-my-song-intro':
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="rate-my-song-intro">
          <MirrorRateMySongIntroLite
            gameState={gameState}
            profileName={profileName}
            onNavigate={onNavigate}
            onSendDesktopCommand={onSendDesktopCommand}
          />
          </SafeView>
        </div>
      );

    // ---------- Fallback: Startseite ----------
    default:
      return (
        <div className="min-h-[calc(100vh-8rem)]">
          <SafeView name="default">
          <MirrorHomeLite
            gameState={gameState}
            queue={queue}
            onOpenChat={onOpenChat}
            onSendDesktopCommand={onSendDesktopCommand}
            isRemoteLocked={isRemoteLocked}
            remoteLockedBy={remoteLockedBy}
            lockedByMe={isControlling}
            isControlling={isControlling}
            onAcquireRemote={onAcquireRemote}
            onReleaseRemote={onReleaseRemote}
            onLocalNavigate={onLocalNavigate}
            onOpenProfile={onOpenProfile}
            profile={profile}
          />
          </SafeView>
        </div>
      );
  }
};

MirrorView.displayName = 'MirrorView';
