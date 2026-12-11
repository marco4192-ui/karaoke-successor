'use client';

import React, { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { GlobeIcon, CloudUploadIcon } from '@/components/icons';
import { LogOutIcon, Trash2Icon, MailIcon, KeyRoundIcon } from 'lucide-react';
import { useGameStore } from '@/lib/game/store';
import { useTranslation } from '@/lib/i18n/translations';
import { PlayerProfile } from '@/types/game';
import { processAvatarFile, AvatarFormatError } from '@/lib/profile/avatar';
import { CountryPicker } from './country-picker';
import { ProfileSyncSection } from './profile-sync-section';
import { OnlineLoginDialog } from './online-login-dialog';
import { detectLocalIP, buildCompanionUrl } from '@/lib/qr-code';
import { useQRCode } from '@/hooks/use-qr-code';
import { useCompanionHttpsInfo } from '@/hooks/use-companion-https-info';
import { QrWlanHint } from '@/components/qr-wlan-hint';

interface CharacterSettingsCardProps {
  profile: PlayerProfile;
  onlineEnabled: boolean;
  /** R85: opens the sign-out / delete dialog (no instant delete anymore). */
  onRemove: () => void;
  /** Stable data-testid anchor for tours / E2E. */
  testId?: string;
}

/**
 * R67: push profile changes (name, color, country, privacy) to the
 * leaderboard server via PUT /profiles/{uid}. Fire-and-forget: the call
 * needs the sync_code (ownership token); profiles that were never
 * registered server-side simply skip (the next registration carries the
 * current values). Errors are swallowed — local state always wins.
 */
function syncOnlineProfileSettings(onlineProfile: PlayerProfile): void {
  if (!onlineProfile.syncCode) return;
  import('@/lib/api/leaderboard-service')
    .then(({ leaderboardService }) => leaderboardService.updateProfileSettings(onlineProfile))
    .catch(() => { /* non-critical: not registered yet or offline */ });
}

export function CharacterSettingsCard({ profile, onlineEnabled, onRemove, testId }: CharacterSettingsCardProps) {
  const { t } = useTranslation();
  const { updateProfile, setOnlineEnabled } = useGameStore();
  const [isEditingCharacter, setIsEditingCharacter] = useState(false);
  const [editName, setEditName] = useState('');
  const [editAvatarUrl, setEditAvatarUrl] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const editFileInputRef = useRef<HTMLInputElement>(null);
  // Avatar-Upload: async Kompression + Fortschritt (Fix „Profilbild blockiert
  // das Spiel") — Verarbeitung läuft entkoppelt, das UI bleibt bedienbar.
  const [avatarProgress, setAvatarProgress] = useState<number | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [localIP, setLocalIP] = useState('');
  const [showQR, setShowQR] = useState(false);

  // ── R93: online account linking (e-mail + password) directly in the
  //    profile settings — previously the ONLY entry points were the create
  //    form (online storage mode) and the login dialog, both effectively
  //    invisible with online features off. This section makes the input
  //    discoverable exactly where users look for profile fields. ──
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPw, setLinkPw] = useState('');
  const [linkPwRepeat, setLinkPwRepeat] = useState('');
  const [isLinking, setIsLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkRecoveryCode, setLinkRecoveryCode] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);

  const linkEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(linkEmail.trim());
  const linkPwValid = linkPw.length >= 8;
  const linkValid = linkEmailValid && linkPwValid && linkPw === linkPwRepeat;

  const resetLinkForm = () => {
    setLinkEmail('');
    setLinkPw('');
    setLinkPwRepeat('');
    setLinkError(null);
  };

  const handleLinkAccount = async () => {
    if (!linkValid || isLinking) return;
    setIsLinking(true);
    setLinkError(null);
    try {
      const { leaderboardService } = await import('@/lib/api/leaderboard-service');
      const result = await leaderboardService.registerAccount({
        profile,
        email: linkEmail.trim(),
        password: linkPw,
      });
      if (result.ok) {
        updateProfile(profile.id, {
          ...(result.sync_code ? { syncCode: result.sync_code } : {}),
          authEmail: linkEmail.trim(),
        });
        if (result.recovery_code) setLinkRecoveryCode(result.recovery_code);
        resetLinkForm();
      } else {
        setLinkError(
          /already registered/i.test(result.error || '')
            ? t('profileAuth.emailTaken')
            : t('profileAuth.registerFailed'),
        );
      }
    } catch {
      setLinkError(t('profileAuth.registerFailed'));
    } finally {
      setIsLinking(false);
    }
  };

  useEffect(() => {
    detectLocalIP().then(ip => { if (ip) setLocalIP(ip); });
  }, []);

  // R60-D: Reaktiver HTTPS-Info-Cache — Boot-Hydration/DuckDNS-Änderungen
  // triggern den Re-Render, Profil-QR (unten) + URL-Text bauen sich damit
  // automatisch auf die DuckDNS-Domain um.
  const httpsInfo = useCompanionHttpsInfo();
  void httpsInfo; // bewusste Re-Render-Abhängigkeit

  const qrCodeSrc = useQRCode(localIP ? buildCompanionUrl(localIP, undefined, profile.id) : '', 160);

  const handleUpdatePrivacy = (field: string, value: boolean) => {
    const privacy = {
      ...(profile.privacy || { showOnLeaderboard: true, showPhoto: true, showCountry: true }),
      [field]: value,
    };
    updateProfile(profile.id, { privacy });
    // R67: privacy flags live on the server profile — sync the change
    if (onlineEnabled && (profile.storageMode ?? 'online') !== 'local') {
      syncOnlineProfileSettings({ ...profile, privacy });
    }
  };

  const handleUpdateCountry = (country: string) => {
    updateProfile(profile.id, { country: country || undefined });
    if (onlineEnabled && (profile.storageMode ?? 'online') !== 'local') {
      syncOnlineProfileSettings({ ...profile, country: country || undefined });
    }
  };

  const startEditingCharacter = () => {
    setEditName(profile.name);
    setEditAvatarUrl(profile.avatar || '');
    setEditCountry(profile.country || '');
    setAvatarProgress(null);
    setAvatarError(null);
    setIsEditingCharacter(true);
  };

  const cancelEditingCharacter = () => {
    setIsEditingCharacter(false);
    setEditName('');
    setEditAvatarUrl('');
    setEditCountry('');
    setAvatarProgress(null);
    setAvatarError(null);
  };

  const saveEditedCharacter = () => {
    if (editName.trim()) {
      const updates = {
        name: editName.trim(),
        avatar: editAvatarUrl || undefined,
        country: editCountry || undefined,
      };
      updateProfile(profile.id, updates);
      // R67: name/country changes are leaderboard-visible data — sync them
      if (onlineEnabled && (profile.storageMode ?? 'online') !== 'local') {
        syncOnlineProfileSettings({ ...profile, ...updates });
      }
      setIsEditingCharacter(false);
    }
  };

  const handleEditFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset the input so picking the SAME file again (e.g. after an error)
    // re-triggers the change event.
    e.target.value = '';
    if (!file) return;
    setAvatarError(null);
    setAvatarProgress(0);
    try {
      // Async resize + JPEG compression (~256×256, wenige KB) — das rohe
      // Mehr-MB-Foto landet NIEMALS im Store/LocalStorage (Freeze-Ursache).
      const dataUrl = await processAvatarFile(file, (ratio) => setAvatarProgress(ratio));
      setEditAvatarUrl(dataUrl);
    } catch (err) {
      setAvatarError(err instanceof AvatarFormatError
        ? t('profile.avatarUnsupportedFormat')
        : t('profile.avatarUploadError'));
    } finally {
      setAvatarProgress(null);
    }
  };

  return (
    <Card className="bg-white/5 border-white/10" data-testid={testId}>
      <CardHeader className="pb-2">
        <CardTitle className="text-lg">{t('characterScreen.settingsTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Edit Character Section */}
        <div className="pt-2">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-sm font-medium text-white/60">{t('characterScreen.nameAndAvatar')}</h4>
            {!isEditingCharacter && (
              <Button
                size="sm"
                variant="outline"
                onClick={startEditingCharacter}
                className="h-7 text-xs border-white/20 text-white/70 hover:bg-white/10"
              >
                {t('common.edit')}
              </Button>
            )}
          </div>
          
          {isEditingCharacter ? (
            <div className="flex flex-col sm:flex-row gap-4 bg-white/5 rounded-lg p-3">
              <div className="flex-shrink-0">
                <button 
                  onClick={() => editFileInputRef.current?.click()}
                  disabled={avatarProgress !== null}
                  className="w-16 h-16 rounded-full bg-white/10 border-2 border-dashed border-white/20 flex items-center justify-center hover:bg-white/20 transition-colors overflow-hidden disabled:opacity-60"
                >
                  {avatarProgress !== null ? (
                    <span className="text-white/60 text-lg animate-pulse">…</span>
                  ) : editAvatarUrl ? (
                    <img src={editAvatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-white/40 text-xs text-center">{t('profile.uploadPhoto')}</span>
                  )}
                </button>
                <input 
                  ref={editFileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleEditFileUpload}
                />
                {/* Upload-Fortschrittsbalken: Lesen (0–90 %) + Kompression (100 %) —
                    asynchron, blockiert weder das UI noch laufende Matches. */}
                {avatarProgress !== null && (
                  <div className="mt-1.5 w-16">
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-400 to-purple-400 transition-all duration-150"
                        style={{ width: `${Math.max(6, Math.round(avatarProgress * 100))}%` }}
                      />
                    </div>
                    <p className="text-[9px] text-white/40 mt-1 text-center">{t('profile.avatarProcessing')}</p>
                  </div>
                )}
                {avatarError && (
                  <p className="text-[9px] text-red-300 mt-1 max-w-[130px] leading-tight">{avatarError}</p>
                )}
              </div>
              <div className="flex-1 space-y-3">
                <Input
                  id="edit-profile-name"
                  name="edit-profile-name"
                  placeholder={t('profile.namePlaceholder')}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="bg-white/5 border-white/10 text-white"
                />
                <CountryPicker
                  value={editCountry}
                  onChange={setEditCountry}
                  compact
                />
                <div className="flex gap-2">
                  <Button 
                    onClick={saveEditedCharacter} 
                    disabled={!editName.trim() || avatarProgress !== null} 
                    size="sm"
                    className="bg-gradient-to-r from-cyan-500 to-purple-500 h-7"
                  >
                    {t('common.save')}
                  </Button>
                  <Button 
                    onClick={cancelEditingCharacter} 
                    variant="outline" 
                    size="sm"
                    className="border-white/20 h-7"
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div 
                className="w-10 h-10 rounded-full flex items-center justify-center text-white font-bold overflow-hidden border border-white/20"
                style={{ backgroundColor: profile.color }}
              >
                {profile.avatar ? (
                  <img src={profile.avatar} alt={profile.name} className="w-full h-full object-cover" />
                ) : (
                  profile.name[0].toUpperCase()
                )}
              </div>
              <div>
                <div className="font-medium">{profile.name}</div>
                <div className="text-xs text-white/50">
                  {profile.avatar ? t('profile.photoUploaded') : t('profile.noPhoto')}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Rank Display Options */}
        <div>
          <h4 className="text-sm font-medium text-white/60 mb-3">{t('characterScreen.rankDisplay')}</h4>
          <div className="flex items-center gap-4 mb-3">
            <span className="text-sm text-white/80">{t('characterScreen.showRankInName')}</span>
            <button
              onClick={() => {
                updateProfile(profile.id, {
                  showRankInName: !profile.showRankInName
                });
              }}
              className={`relative w-12 h-6 rounded-full transition-colors ${profile.showRankInName ? 'bg-purple-500' : 'bg-white/20'}`}
            >
              <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${profile.showRankInName ? 'left-7' : 'left-1'}`} />
            </button>
          </div>
          
          {profile.showRankInName && (
            <div className="flex gap-2">
              {[
                { id: 'prefix', name: t('characterScreen.rankPrefix'), example: '🎤 Name' },
                { id: 'suffix', name: t('characterScreen.rankSuffix'), example: 'Name 🎤' },
                { id: 'nickname', name: t('characterScreen.rankFull'), example: '🎤 Name (Singer)' },
              ].map((style) => (
                <button
                  key={style.id}
                  onClick={() => {
                    updateProfile(profile.id, {
                      rankDisplayStyle: style.id as 'prefix' | 'suffix' | 'nickname'
                    });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-all ${
                    profile.rankDisplayStyle === style.id
                      ? 'bg-purple-500/30 text-purple-300 border border-purple-500/50'
                      : 'bg-white/5 text-white/60 border border-white/10 hover:border-white/30'
                  }`}
                >
                  {style.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── R93: Online account (e-mail + password) — ALWAYS visible so the
            input is discoverable. Three states: online features off → enable
            hint; on + unlinked → link form (register) + login for existing
            accounts; on + linked → the linked address (+ change password via
            the sync section below). ── */}
        <div className="pt-3 border-t border-white/10" data-testid="online-account-section">
          <h4 className="text-sm font-medium text-white/60 mb-3 flex items-center gap-2">
            <KeyRoundIcon className="w-4 h-4" /> {t('profileAuth.accountTitle')}
          </h4>

          {!onlineEnabled ? (
            <div className="rounded-lg border border-purple-500/20 bg-purple-500/5 p-3 space-y-2">
              <p className="text-xs text-white/50 leading-relaxed">{t('profileAuth.accountDesc')}</p>
              <Button
                size="sm"
                onClick={() => setOnlineEnabled(true)}
                className="h-7 text-xs bg-gradient-to-r from-cyan-500 to-purple-500"
                data-testid="enable-online-button"
              >
                🌐 {t('characterScreen.onlineLeaderboard')}
              </Button>
            </div>
          ) : profile.authEmail ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs bg-green-500/10 border border-green-500/30 text-green-300">
                <MailIcon className="w-3.5 h-3.5" /> {profile.authEmail}
              </span>
              <span className="text-xs text-white/40">{t('profileAuth.hasAccount')}</span>
            </div>
          ) : (
            <div className="rounded-lg border border-purple-500/20 bg-purple-500/5 p-3 space-y-2">
              <p className="text-xs text-white/40">{t('profileAuth.accountDesc')}</p>
              <div className="grid sm:grid-cols-3 gap-2">
                <Input
                  type="email"
                  autoComplete="email"
                  placeholder={t('profileAuth.emailPlaceholder')}
                  value={linkEmail}
                  onChange={(e) => setLinkEmail(e.target.value)}
                  aria-label={t('profileAuth.email')}
                  className="bg-white/5 border-white/10 text-white"
                  data-testid="link-email-input"
                />
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={t('profileAuth.passwordPlaceholder')}
                  value={linkPw}
                  onChange={(e) => setLinkPw(e.target.value)}
                  aria-label={t('profileAuth.password')}
                  className="bg-white/5 border-white/10 text-white"
                  data-testid="link-password-input"
                />
                <Input
                  type="password"
                  autoComplete="new-password"
                  placeholder={t('profileAuth.passwordRepeat')}
                  value={linkPwRepeat}
                  onChange={(e) => setLinkPwRepeat(e.target.value)}
                  aria-label={t('profileAuth.passwordRepeat')}
                  className="bg-white/5 border-white/10 text-white"
                  data-testid="link-password-repeat-input"
                />
              </div>
              {(linkEmail.trim().length > 3 || linkPw.length > 0) && !linkValid && (
                <div className="text-xs text-red-400 space-y-0.5">
                  {!linkEmailValid && <div>{t('profileAuth.emailInvalid')}</div>}
                  {!linkPwValid && <div>{t('profileAuth.passwordTooShort')}</div>}
                  {linkPwValid && linkPw !== linkPwRepeat && <div>{t('profileAuth.passwordsDontMatch')}</div>}
                </div>
              )}
              {linkError && (
                <div className="text-xs text-red-400" data-testid="link-error">⚠️ {linkError}</div>
              )}
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  onClick={handleLinkAccount}
                  disabled={!linkValid || isLinking}
                  className="h-7 text-xs bg-gradient-to-r from-cyan-500 to-purple-500"
                  data-testid="link-account-button"
                >
                  {isLinking ? '…' : `🔐 ${t('common.save')}`}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLoginOpen(true)}
                  className="h-7 text-xs border-white/20 text-white/70 hover:bg-white/10"
                >
                  {t('profileAuth.loginTitle')}
                </Button>
              </div>
              <p className="text-[11px] text-white/30">{t('profileAuth.emailNote')}</p>
              {linkRecoveryCode && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
                  <div className="text-xs font-semibold text-amber-300">🔑 {t('profileAuth.recoveryTitle')}</div>
                  <p className="text-[11px] text-white/50 leading-relaxed">{t('profileAuth.recoveryDesc')}</p>
                  <code className="block text-sm font-mono text-amber-200 select-all">{linkRecoveryCode}</code>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Profile storage mode: Online or Local (switchable later) ── */}
        {onlineEnabled && (
          <div className="pt-3 border-t border-white/10">
            <h4 className="text-sm font-medium text-white/60 mb-1">{t('profile.storageMode.title')}</h4>
            <p className="text-xs text-white/40 mb-3">{t('profile.storageMode.settingsDesc')}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                onClick={() => updateProfile(profile.id, { storageMode: 'local' })}
                aria-pressed={(profile.storageMode ?? 'online') === 'local'}
                className={`p-3 rounded-lg text-left transition-all border ${
                  (profile.storageMode ?? 'online') === 'local'
                    ? 'bg-cyan-500/15 border-cyan-500/60 ring-1 ring-cyan-400/40'
                    : 'bg-white/5 border-white/10 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-sm">
                  <span>💾</span> {t('profile.storageMode.local')}
                </div>
                <div className="text-xs text-white/50 mt-1">{t('profile.storageMode.localDesc')}</div>
              </button>
              <button
                onClick={() => updateProfile(profile.id, { storageMode: 'online' })}
                aria-pressed={profile.storageMode === 'online'}
                className={`p-3 rounded-lg text-left transition-all border ${
                  profile.storageMode === 'online'
                    ? 'bg-purple-500/15 border-purple-500/60 ring-1 ring-purple-400/40'
                    : 'bg-white/5 border-white/10 hover:bg-white/10'
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-sm">
                  <span>🌐</span> {t('profile.storageMode.online')}
                </div>
                <div className="text-xs text-white/50 mt-1">{t('profile.storageMode.onlineDesc')}</div>
              </button>
            </div>
          </div>
        )}

        {/* Country & Privacy — only relevant for online profiles */}
        {onlineEnabled && (profile.storageMode ?? 'online') !== 'local' && (
          <div className="pt-3 border-t border-white/10">
            <h4 className="text-sm font-medium text-white/60 mb-3">{t('characterScreen.countryAndPrivacy')}</h4>
            <div className="flex flex-wrap gap-4 items-center">
              <div className="flex items-center gap-2">
                <span className="text-xs text-white/50">{t('characterScreen.selectCountry')}:</span>
                <CountryPicker
                  value={profile.country || ''}
                  onChange={handleUpdateCountry}
                  compact
                  className="min-w-[180px] max-w-[280px]"
                />
              </div>
              
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleUpdatePrivacy('showOnLeaderboard', !(profile.privacy?.showOnLeaderboard ?? true))}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                    (profile.privacy?.showOnLeaderboard ?? true) ? 'bg-cyan-500/30 text-cyan-300' : 'bg-white/10 text-white/50'
                  }`}
                >
                  <GlobeIcon className="w-3 h-3" />
                  {(profile.privacy?.showOnLeaderboard ?? true) ? t('characterScreen.visible') : t('characterScreen.hidden')}
                </button>
                <button
                  onClick={() => handleUpdatePrivacy('showPhoto', !(profile.privacy?.showPhoto ?? true))}
                  className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                    (profile.privacy?.showPhoto ?? true) ? 'bg-purple-500/30 text-purple-300' : 'bg-white/10 text-white/50'
                  }`}
                >
                  📷 {(profile.privacy?.showPhoto ?? true) ? t('characterScreen.shown') : t('characterScreen.hidden')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Profile Sync Section — for online profiles AND any profile with a
            linked online account (R93: the change-password UI must not depend
            on the storage mode; authEmail is the truth for account linking). */}
        {onlineEnabled && ((profile.storageMode ?? 'online') !== 'local' || !!profile.authEmail) && (
          <div className="pt-3 border-t border-white/10">
            <h4 className="text-sm font-medium text-white/60 mb-3 flex items-center gap-2">
              <CloudUploadIcon className="w-4 h-4" /> {t('profileSync.title')}
            </h4>
            <ProfileSyncSection profile={profile} />
          </div>
        )}

        {/* R93: login dialog for existing online accounts ("Load online profile") */}
        <OnlineLoginDialog open={loginOpen} onOpenChange={setLoginOpen} />

        {/* Companion App QR Code */}
        <div className="pt-4 border-t border-white/10">
          <h4 className="text-sm font-medium text-white/60 mb-3">{t('characterScreen.companionAppLink')}</h4>
          <p className="text-xs text-white/40 mb-3">
            {t('characterScreen.companionAppLinkDesc')}
          </p>
          <button
            onClick={() => setShowQR(!showQR)}
            className="px-3 py-1.5 rounded-lg text-xs bg-orange-500/20 text-orange-300 border border-orange-500/30 hover:bg-orange-500/30 transition-colors"
          >
            {showQR ? t('characterScreen.hideQrCode') : t('characterScreen.showQrCode')}
          </button>
          {showQR && localIP && (
            <div className="mt-3">
              <div className="flex items-center gap-4">
                <div className="bg-white rounded-lg p-2">
                  {qrCodeSrc ? <img src={qrCodeSrc} alt="QR Code" className="w-32 h-32" /> : <div className="w-32 h-32 animate-pulse bg-gray-200 rounded" />}
                </div>
                <p className="text-xs text-white/40 font-mono break-all">
                  {buildCompanionUrl(localIP, undefined, profile.id)}
                </p>
              </div>
              <QrWlanHint />
            </div>
          )}
          {showQR && !localIP && (
            <p className="text-xs text-white/40 mt-2">{t('mobile.detectingNetwork')}</p>
          )}
        </div>

        {/* R85: profile removal — online-linked profiles are SIGNED OUT on
            this device (online identity stays), local profiles are deleted
            for good. The dialog explains the difference and guards pending
            score uploads + the sync code before anything is wiped. */}
        <div className="pt-4 border-t border-white/10">
          {profile.syncCode ? (
            <Button
              variant="outline"
              size="sm"
              className="text-amber-300 border-amber-500/30 hover:bg-amber-500/10 hover:text-amber-200 gap-1.5"
              onClick={onRemove}
              data-testid="signout-button"
            >
              <LogOutIcon className="w-3.5 h-3.5" />
              {t('profile.signOutButton')}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              className="text-red-400 border-red-500/30 hover:bg-red-500/10 hover:text-red-300 gap-1.5"
              onClick={onRemove}
              data-testid="delete-profile-button"
            >
              <Trash2Icon className="w-3.5 h-3.5" />
              {t('profile.delete')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
