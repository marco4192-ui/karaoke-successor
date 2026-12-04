'use client';

import { useState, useEffect, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useGameStore } from '@/lib/game/store';
import { GlobeIcon, PlusIcon, UserIcon, CloudDownloadIcon } from '@/components/icons';
import { useTranslation } from '@/lib/i18n/translations';
import { useToast } from '@/hooks/use-toast';
import { CharacterCard } from './character/character-card';
import { CreateCharacterForm, type CreateProfileOptions } from './character/create-character-form';
import { PlayerProgressionCard } from './character/player-progression-card';
import { CharacterSettingsCard } from './character/character-settings-card';
import { OnlineLoginDialog } from './character/online-login-dialog';
import { RecoveryCodeDialog } from './character/recovery-code-dialog';
import { OnlineStatsCard } from './character/online-stats-card';
import { RemoveProfileDialog } from './character/remove-profile-dialog';
import type { PlayerProfile } from '@/types/game';

export function CharacterScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const {
    profiles, createProfile, updateProfile,
    activeProfileId, setActiveProfile,
    onlineEnabled, setOnlineEnabled,
    leaderboardType, setLeaderboardType,
  } = useGameStore();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [showLoginDialog, setShowLoginDialog] = useState(false);
  const [selectedProfileId, setSelectedProfileId] = useState<string | null>(null);
  /** R85: profile pending removal (sign-out on this device / local delete). */
  const [removeProfile, setRemoveProfile] = useState<PlayerProfile | null>(null);
  /** R69: one-time recovery code issued at account registration. */
  const [registrationRecoveryCode, setRegistrationRecoveryCode] = useState<string | null>(null);

  // ── Track which characters are claimed by connected companions ──
  const [claimedProfileIds, setClaimedProfileIds] = useState<Record<string, string>>({});
  // Map: profileId → companion connection code

  const fetchClaimedProfiles = useCallback(async () => {
    try {
      const response = await fetch('/api/mobile?action=clients');
      const data = await response.json();
      if (data.success && data.clients) {
        const claimed: Record<string, string> = {};
        for (const client of data.clients) {
          if (client.profile?.id) {
            claimed[client.profile.id] = client.connectionCode;
          }
        }
        setClaimedProfileIds(claimed);
      }
    } catch { /* ignore */ }
  }, []);

  // Poll claimed profiles every 10s
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional state sync
    fetchClaimedProfiles();
    const interval = setInterval(fetchClaimedProfiles, 10000);
    return () => clearInterval(interval);
  }, [fetchClaimedProfiles]);

  const displayedProfileId = selectedProfileId || activeProfileId;
  const displayedProfile = profiles.find(p => p.id === displayedProfileId);

  // Listen for remote companion profile toggle
  useEffect(() => {
    const handleRemoteToggle = (e: Event) => {
      const { profileId, isActive } = (e as CustomEvent).detail;
      if (profileId) {
        updateProfile(profileId, { isActive });
      }
    };
    window.addEventListener('remote-profile-toggle', handleRemoteToggle);
    return () => window.removeEventListener('remote-profile-toggle', handleRemoteToggle);
  }, [updateProfile]);

  /**
   * Create a new profile. When the user filled in online-account fields,
   * the account (e-mail + password) is registered on the server in the
   * background — the profile itself is usable immediately. authEmail is
   * only stored on the profile once the registration actually succeeded
   * (so the "online account ✓" badge never lies).
   */
  const handleCreate = (
    name: string, avatarUrl: string,
    options: CreateProfileOptions,
  ) => {
    const profile = createProfile(name, avatarUrl || undefined, {
      storageMode: options.storageMode,
      country: options.country || undefined,
      privacy: options.privacy,
    });
    setShowCreateForm(false);
    setSelectedProfileId(profile.id);

    // Background registration of the optional online account
    if (options.auth && options.storageMode === 'online' && onlineEnabled) {
      // Alias — narrows into the async closure (replaces the former
      // options.auth! non-null assertions below)
      const auth = options.auth;
      toast({ title: t('profileAuth.registrationSuccessTitle'), description: t('profileAuth.registrationPending') });
      void (async () => {
        try {
          const { leaderboardService } = await import('@/lib/api/leaderboard-service');
          const result = await leaderboardService.registerAccount({
            profile,
            email: auth.email,
            password: auth.password,
          });
          if (result.ok) {
            updateProfile(profile.id, {
              ...(result.sync_code ? { syncCode: result.sync_code } : {}),
              authEmail: auth.email,
            });
            toast({ title: t('profileAuth.registrationSuccessTitle'), description: t('profileAuth.registrationSuccess') });
            // R69: the server issued a one-time recovery code — show it
            // immediately (it is never returned again).
            if (result.recovery_code) {
              setRegistrationRecoveryCode(result.recovery_code);
            }
          } else {
            const reason = /already registered/i.test(result.error || '')
              ? t('profileAuth.emailTaken')
              : /already linked/i.test(result.error || '')
                ? t('profileAuth.registerFailed')
                : t('profileAuth.registerFailed');
            toast({ title: `⚠️ ${t('profileAuth.registerFailed')}`, description: reason });
          }
        } catch (err) {
          console.error('Account registration error:', err); // eslint-disable-line no-console
          toast({ title: `⚠️ ${t('profileAuth.registerFailed')}`, description: t('profileAuth.registerFailed') });
        }
      })();
    }
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-4 md:px-6 lg:px-8" data-testid="profile-screen">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-3xl font-bold mb-1" data-testid="profile-title">{t('characterScreen.title')}</h1>
        <p className="text-white/60">{t('characterScreen.description')}</p>
      </div>

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center gap-4 mb-6 p-4 bg-white/5 rounded-xl border border-white/10" data-testid="profile-top-bar">
        <div className="flex items-center gap-3">
          <GlobeIcon className="w-5 h-5 text-cyan-400" />
          <span className="text-sm text-white/80">{t('characterScreen.onlineLeaderboard')}</span>
          <button
            onClick={() => setOnlineEnabled(!onlineEnabled)}
            data-testid="profile-online-toggle"
            className={`relative w-12 h-6 rounded-full transition-colors ${onlineEnabled ? 'bg-cyan-500' : 'bg-white/20'}`}
          >
            <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${onlineEnabled ? 'left-7' : 'left-1'}`} />
          </button>
        </div>
        
        {onlineEnabled && (
          <div className="flex items-center gap-2">
            <Button
              onClick={() => setLeaderboardType('local')}
              size="sm"
              className={leaderboardType === 'local' ? 'bg-cyan-500 h-7' : 'bg-white/10 h-7'}
            >
              {t('highscore.local')}
            </Button>
            <Button
              onClick={() => setLeaderboardType('global')}
              size="sm"
              className={leaderboardType === 'global' ? 'bg-purple-500 h-7' : 'bg-white/10 h-7'}
            >
              {t('highscore.global')}
            </Button>
          </div>
        )}
        
        <div className="flex-1" />
        
        {onlineEnabled && (
          <Button
            onClick={() => setShowLoginDialog(true)}
            variant="outline"
            data-testid="profile-online-login"
            className="gap-2 border-purple-500/40 text-purple-300 hover:bg-purple-500/10"
          >
            <CloudDownloadIcon className="w-4 h-4" />
            {t('profileAuth.loginTitle')}
          </Button>
        )}
        
        <Button
          onClick={() => setShowCreateForm(!showCreateForm)}
          data-testid="profile-create-button"
          className="bg-gradient-to-r from-cyan-500 to-purple-500 gap-2"
        >
          <PlusIcon className="w-4 h-4" />
          {t('characterScreen.createProfile')}
        </Button>
      </div>

      {/* Create Form */}
      {showCreateForm && (
        <CreateCharacterForm
          onCreate={handleCreate}
          onCancel={() => setShowCreateForm(false)}
          onlineEnabled={onlineEnabled}
        />
      )}

      {/* Online login (load a profile from another location) */}
      <OnlineLoginDialog
        open={showLoginDialog}
        onOpenChange={setShowLoginDialog}
      />

      {/* R85: sign-out-on-this-device / final local delete — replaces the
          old instant delete (one misclick used to remove a profile without
          any warning or score-upload flush). */}
      <RemoveProfileDialog
        profile={removeProfile}
        open={!!removeProfile}
        onOpenChange={(next) => { if (!next) setRemoveProfile(null); }}
        onRemoved={() => setSelectedProfileId(null)}
      />

      {/* R69: one-time recovery code issued at account registration */}
      {registrationRecoveryCode && (
        <RecoveryCodeDialog
          code={registrationRecoveryCode}
          open
          onOpenChange={() => setRegistrationRecoveryCode(null)}
        />
      )}

      {/* Character List */}
      <div className="mb-6" data-testid="profile-list">
        <h2 className="text-lg font-semibold mb-3 text-white/80">{t('characterScreen.yourProfiles').replace('{n}', String(profiles.length))}</h2>
        {profiles.length === 0 ? (
          <Card className="bg-white/5 border-white/10" data-testid="profile-empty">
            <CardContent className="py-8 text-center text-white/60">
              <UserIcon className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>{t('characterScreen.noProfiles')}</p>
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-wrap gap-3">
            {profiles.map((profile) => (
              <CharacterCard
                key={profile.id}
                profile={profile}
                testId={`profile-card-${profile.id}`}
                isSelected={displayedProfileId === profile.id}
                isActiveProfile={activeProfileId === profile.id}
                isClaimedByCompanion={!!claimedProfileIds[profile.id]}
                claimedByDevice={claimedProfileIds[profile.id] ? `Companion (${claimedProfileIds[profile.id]})` : undefined}
                onClick={() => {
                  setSelectedProfileId(profile.id);
                  setActiveProfile(profile.id);
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Selected Character Details */}
      {displayedProfile && (
        <div className="space-y-6">
          <PlayerProgressionCard
            profile={displayedProfile}
            testId="profile-progression-card"
            onToggleActive={() => updateProfile(displayedProfile.id, {
              isActive: !(displayedProfile.isActive ?? true),
            })}
          />
          {/* R72: online statistics (crowns, BR wins, percentile, recent
              rounds) — only for profiles with an online presence. */}
          <OnlineStatsCard profile={displayedProfile} onlineEnabled={onlineEnabled} />
          <CharacterSettingsCard
            profile={displayedProfile}
            testId="profile-settings-card"
            onlineEnabled={onlineEnabled}
            onRemove={() => setRemoveProfile(displayedProfile)}
          />
        </div>
      )}
    </div>
  );
}
