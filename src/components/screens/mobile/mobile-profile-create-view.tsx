'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StorageKeys, getItem } from '@/lib/storage';
import { useTranslation } from '@/lib/i18n/translations';
import { CloudDownloadIcon } from '@/components/icons';
import type { MobileProfile } from './mobile-types';
import {
  MobileAccountFields,
  DEFAULT_MOBILE_ACCOUNT_OPTIONS,
  type MobileAccountOptions,
} from './profile/mobile-account-fields';

interface ProfileCreateViewProps {
  profileName: string;
  onProfileNameChange: (_value: string) => void;
  profileColor: string;
  onProfileColorChange: (_color: string) => void;
  avatarPreview: string | null;
  /** True while the picked photo is being compressed asynchronously — shows
   *  a small progress hint and prevents saving a profile without the photo. */
  avatarProcessing?: boolean;
  profileColors: readonly string[];
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onCreateProfile: (_hostProfile?: MobileProfile, _accountOptions?: MobileAccountOptions) => void;
  onPhotoUpload: (_e: React.ChangeEvent<HTMLInputElement>) => void;
  /** R93g: open the online-account login (load a profile from the server). */
  onLoginOnline: () => void;
}

export function MobileProfileCreateView({
  profileName,
  onProfileNameChange,
  profileColor,
  onProfileColorChange,
  avatarPreview,
  avatarProcessing = false,
  profileColors,
  fileInputRef,
  onCreateProfile,
  onPhotoUpload,
  onLoginOnline,
}: ProfileCreateViewProps) {
  const { t } = useTranslation();
  const [hostProfiles, setHostProfiles] = useState<MobileProfile[]>([]);
  const [claimedProfileIds, setClaimedProfileIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [hostProfilesError, setHostProfilesError] = useState<string | null>(null);
  // Track a selected host profile before confirming — allows deselection
  const [selectedHostProfile, setSelectedHostProfile] = useState<MobileProfile | null>(null);
  // R93g: online-account options (storage mode, country, e-mail + password,
  // privacy) — same fields as the desktop profile creation. Controlled by
  // this view; only submitted when a NEW profile is created (a claimed host
  // profile keeps its own desktop-side online settings).
  const [accountOptions, setAccountOptions] = useState<MobileAccountOptions>(DEFAULT_MOBILE_ACCOUNT_OPTIONS);

  // Fetch host profiles when component mounts
  React.useEffect(() => {
    const fetchHostProfiles = async () => {
      try {
        setIsLoading(true);
        // Include clientId to exclude own profile from "claimed" list
        const storedClientId = getItem(StorageKeys.CLIENT_ID);
        const clientIdParam = storedClientId ? `&clientId=${storedClientId}` : '';
        const response = await fetch(`/api/mobile?action=hostprofiles${clientIdParam}`);
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const data = await response.json();
        if (data.success && data.profiles) {
          setHostProfiles(data.profiles);
          setClaimedProfileIds(data.claimedProfileIds || []);
        }
      } catch (err) {
        setHostProfilesError(err instanceof Error ? err.message : 'Failed to load profiles');
      } finally {
        setIsLoading(false);
      }
    };
    fetchHostProfiles();
  }, []);

  // Available profiles: if one is selected, only show that one
  const availableProfiles = selectedHostProfile
    ? hostProfiles.filter(hp => hp.id === selectedHostProfile.id)
    : hostProfiles.filter(hp => !claimedProfileIds.includes(hp.id));

  const handleSelectHostProfile = (hp: MobileProfile) => {
    setSelectedHostProfile(hp);
    onProfileNameChange(hp.name);
    onProfileColorChange(hp.color);
    // Note: we DON'T call onCreateProfile here — user can still deselect
  };

  const handleDeselectProfile = () => {
    setSelectedHostProfile(null);
    onProfileNameChange('');
    onProfileColorChange(profileColors[0]);
  };

  const handleConfirmSelected = () => {
    if (selectedHostProfile) {
      onCreateProfile(selectedHostProfile);
    }
  };

  // R93g: same create-button rule as the desktop form — an intended but
  // incomplete/invalid account blocks creation.
  const accountBlocksCreate = accountOptions.wantsAccount && !accountOptions.auth;

  return (
    <div className="p-4 max-w-md mx-auto">
      <Card className="bg-white/10 border-white/20">
        <CardHeader>
          <CardTitle className="text-center">{t('mobileViews.createProfile')}</CardTitle>
          <p className="text-center text-white/40 text-sm mt-2">{t('mobileViews.profileSyncDesc')}</p>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Choose Existing Profile from Host */}
          {isLoading && (
            <div className="flex items-center justify-center py-6">
              <div className="animate-spin w-5 h-5 border-2 border-cyan-500 border-t-transparent rounded-full mr-2" />
              <span className="text-white/60 text-sm">{t('common.loading')}</span>
            </div>
          )}
          {hostProfilesError && (
            <div className="text-red-400 text-sm text-center py-2">{hostProfilesError}</div>
          )}
          {!isLoading && hostProfiles.length > 0 && !selectedHostProfile && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">👤</span>
                <h3 className="font-bold text-sm">{t('mobileViews.selectExisting')}</h3>
              </div>
              <p className="text-xs text-white/40 mb-2">
                {t('mobileViews.selectExistingDesc')}
              </p>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {availableProfiles.map((hp) => (
                  <button
                    key={hp.id}
                    onClick={() => handleSelectHostProfile(hp)}
                    className="flex items-center gap-3 p-2 rounded-lg w-full text-left transition-colors bg-white/5 hover:bg-white/10 cursor-pointer"
                  >
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0"
                      style={{ backgroundColor: hp.color }}
                    >
                      {hp.avatar ? (
                        <img src={hp.avatar} alt={hp.name} className="w-full h-full rounded-full object-cover" />
                      ) : (
                        hp.name.charAt(0).toUpperCase()
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="text-sm truncate block">{hp.name}</span>
                    </div>
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-2">
                <div className="flex-1 h-px bg-white/10" />
                <span className="text-xs text-white/30">{t('mobileViews.orCreateNew')}</span>
                <div className="flex-1 h-px bg-white/10" />
              </div>
            </div>
          )}

          {/* Selected host profile — show with confirm/deselect options */}
          {selectedHostProfile && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-lg">👤</span>
                <h3 className="font-bold text-sm">{t('mobileViews.selectedProfile')}</h3>
              </div>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="mx-auto w-20 h-20 rounded-full bg-white/10 border-2 border-dashed border-white/30 flex items-center justify-center overflow-hidden hover:border-cyan-400 transition-colors"
              >
                {avatarPreview || selectedHostProfile.avatar ? (
                  <img src={avatarPreview || selectedHostProfile.avatar} alt="Avatar" className="w-full h-full object-cover" />
                ) : (
                  <div className="text-center">
                    <span className="text-xl">📷</span>
                    <p className="text-[10px] text-white/40 mt-0.5">{t('mobileViews.photo')}</p>
                  </div>
                )}
              </button>
              <p className="text-center text-sm font-medium truncate">{selectedHostProfile.name}</p>
              <div className="flex gap-2">
                <Button
                  onClick={handleConfirmSelected}
                  className="flex-1 bg-gradient-to-r from-cyan-500 to-purple-500 hover:from-cyan-400 hover:to-purple-400"
                >
                  {t('mobileViews.confirm')}
                </Button>
                <Button
                  variant="outline"
                  onClick={handleDeselectProfile}
                  className="flex-1 border-white/30 text-white/70"
                >
                  {t('mobileViews.deselect')}
                </Button>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <div className="flex-1 h-px bg-white/10" />
                <span className="text-xs text-white/30">{t('mobileViews.orCreateNew')}</span>
                <div className="flex-1 h-px bg-white/10" />
              </div>
            </div>
          )}

          {/* Avatar Upload — hidden when a host profile is selected (it has its own avatar button) */}
          {!selectedHostProfile && (
            <div className="flex flex-col items-center">
              <button 
                onClick={() => fileInputRef.current?.click()}
                disabled={avatarProcessing}
                className="w-24 h-24 rounded-full bg-white/10 border-2 border-dashed border-white/30 flex items-center justify-center overflow-hidden hover:border-cyan-400 transition-colors disabled:opacity-60"
              >
                {avatarProcessing ? (
                  <div className="text-center">
                    <span className="inline-block w-5 h-5 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                    <p className="text-[10px] text-white/40 mt-1">{t('profile.avatarProcessing')}</p>
                  </div>
                ) : avatarPreview ? (
                  <img src={avatarPreview} alt="Avatar" className="w-full h-full object-cover" />
                ) : (
                  <div className="text-center">
                    <span className="text-2xl">📷</span>
                    <p className="text-xs text-white/40 mt-1">{t('mobileViews.addPhoto')}</p>
                  </div>
                )}
              </button>
            </div>
          )}
          {/* Hidden file input — always rendered so the host-profile avatar button can trigger it */}
          <input 
            ref={fileInputRef}
            type="file" 
            accept="image/*" 
            onChange={onPhotoUpload}
            className="hidden" 
          />
          
          {/* Name Input */}
          <div>
            <label htmlFor="profile-name" className="text-sm text-white/60 mb-2 block">{t('mobileViews.yourName')}</label>
            <Input
              id="profile-name"
              name="profile-name"
              value={profileName}
              onChange={(e) => onProfileNameChange(e.target.value)}
              placeholder={t('mobileViews.enterName')}
              maxLength={50}
              className="bg-white/5 border-white/10 text-white placeholder:text-white/40"
            />
          </div>
          
          {/* Color Selection */}
          <div>
            <label className="text-sm text-white/60 mb-2 block">{t('mobileViews.chooseColor')}</label>
            <div className="flex flex-wrap gap-2">
              {profileColors.map((color) => (
                <button
                  key={color}
                  onClick={() => onProfileColorChange(color)}
                  className={`w-10 h-10 rounded-full transition-transform ${profileColor === color ? 'ring-2 ring-white scale-110' : ''}`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>

          {/* ── R93g: Online-Konto & Sync — identical to the desktop creation ──
              Only for NEW profiles; a claimed host profile keeps its own
              desktop-side online settings. */}
          {!selectedHostProfile && (
            <div className="pt-1 border-t border-white/10">
              <MobileAccountFields
                options={accountOptions}
                onChange={setAccountOptions}
              />
            </div>
          )}

          {/* Create Button */}
          <Button 
            onClick={() => onCreateProfile(undefined, accountOptions)}
            disabled={!profileName.trim() || accountBlocksCreate}
            className="w-full bg-gradient-to-r from-cyan-500 to-purple-500 hover:from-cyan-400 hover:to-purple-400 disabled:opacity-50"
            data-testid="mobile-create-profile-btn"
          >
            {t('mobileViews.createProfileBtn')}
          </Button>

          {/* ── R93g: Load an online profile (e-mail + password login) ── */}
          <div className="pt-1 border-t border-white/10">
            <Button
              variant="outline"
              onClick={onLoginOnline}
              className="w-full gap-2 border-purple-500/40 text-purple-300 hover:bg-purple-500/10"
              data-testid="mobile-login-online-btn"
            >
              <CloudDownloadIcon className="w-4 h-4" />
              {t('profileAuth.loginTitle')}
            </Button>
            <p className="text-[11px] text-white/35 text-center mt-2 leading-relaxed">
              {t('profileAuth.accountDesc')}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
MobileProfileCreateView.displayName = 'MobileProfileCreateView';
