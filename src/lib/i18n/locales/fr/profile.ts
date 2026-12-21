// FR translations — profile

export const profileTranslations = {
  profile: {
    title: 'Profils',
    createCharacter: 'Créer un Profil',
    name: 'Nom',
    namePlaceholder: 'Nom du profil...',
    country: 'Pays',
    countryOptional: 'Sélectionner le pays (facultatif)',
    avatar: 'Avatar',
    uploadPhoto: 'Télécharger une Photo',
    create: 'Créer',
    edit: 'Modifier',
    delete: 'Supprimer',
    signOutButton: 'Se déconnecter de cet appareil',
    signOutTitle: 'Se déconnecter de cet appareil ?',
    signOutText: 'Ton profil en ligne est conservé — seules les données de cet appareil sont supprimées : profil, avatar, highscores locaux, progression des défis quotidiens et quêtes, et envois en attente.',
    signOutHintAccount: 'Tu peux te reconnecter à tout moment avec ton e-mail et ton mot de passe.',
    signOutConfirm: 'Se déconnecter et supprimer',
    signOutSuccess: 'Profil supprimé de cet appareil — tes données en ligne sont conservées.',
    signOutUploading: 'Envoi des données en attente…',
    signOutUploadsFailed: '{n} envois de scores en attente n\'ont pas pu être transférés (serveur inaccessible). Ils seront perdus si tu continues.',
    signOutForce: 'Se déconnecter quand même',
    pendingUploadsInfo: '{n} envois de scores en attente seront transmis au serveur avant la suppression.',
    deleteLocalTitle: 'Supprimer le profil définitivement ?',
    deleteLocalText: 'Le profil sera supprimé avec toutes ses données locales : highscores, progression des défis quotidiens et quêtes, et avatar. Aucune sauvegarde en ligne — cette action est irréversible.',
    deleteLocalConfirm: 'Supprimer définitivement',
    active: 'Actif',
    selectAsActive: 'Sélectionner comme Actif',
    noCharacters: 'Pas encore de profils',
    noCharactersDesc: 'Créez un profil pour suivre vos scores et votre progression!',
    showOnLeaderboard: 'Afficher sur le classement',
    showPhoto: 'Afficher la photo',
    photoUploaded: 'Photo téléchargée',
    noPhoto: 'Pas de photo',
    avatarProcessing: 'Optimisation de la photo…',
    avatarUnsupportedFormat: 'Format d\'image non pris en charge — veuillez choisir une photo JPEG ou PNG',
    avatarUploadError: 'La photo n\'a pas pu être traitée',
    privacyHint: 'Vos scores seront envoyés au classement mondial.',
    privacyHintDesc: 'Vous pouvez désactiver cette option à tout moment dans les paramètres du profil.',
    storageMode: {
      title: 'Stockage du profil',
      local: 'Local uniquement',
      localDesc: 'Toutes les données restent sur cet appareil — pas de classement en ligne, pas de synchronisation.',
      online: 'Profil en ligne',
      onlineDesc: 'Rejoins le classement en ligne, synchronise tes appareils et partage tes résultats quotidiens.',
      localShort: 'Local',
      onlineShort: 'En ligne',
      settingsDesc: 'Décide si ce profil rejoint le classement en ligne ou reste uniquement local. Modifiable à tout moment.',
    },
    countrySearch: 'Rechercher un pays…',
    noCountryFound: 'Aucun pays trouvé',
    popularCountries: 'Populaires',
    allCountries: 'Tous les pays',
  },
  profileAuth: {
    accountTitle: 'Compte en ligne (facultatif)',
    accountDesc: 'Enregistre un e-mail et un mot de passe pour pouvoir charger ce profil sur un autre appareil. La connexion n\'est possible que dans l\'app de karaoké — il n\'y a pas de connexion web.',
    email: 'E-mail',
    emailPlaceholder: 'votre@email.com',
    emailInvalid: 'Saisis une adresse e-mail valide',
    emailTaken: 'Cette adresse e-mail est déjà enregistrée',
    password: 'Mot de passe',
    passwordPlaceholder: 'Au moins 8 caractères',
    passwordRepeat: 'Répéter le mot de passe',
    passwordsDontMatch: 'Les mots de passe ne correspondent pas',
    passwordTooShort: 'Le mot de passe doit contenir au moins 8 caractères',
    registerFailed: 'Impossible de créer le compte en ligne',
    loginTitle: 'Charger le profil en ligne',
    loginDesc: 'Saisis l\'e-mail et le mot de passe de ton profil en ligne pour le charger sur cet appareil.',
    loginButton: 'Se connecter et charger le profil',
    loginFailed: 'Connexion échouée — vérifie l\'e-mail et le mot de passe',
    loginSuccess: 'Profil "{n}" chargé avec succès !',
    noSnapshot: 'Aucune donnée de profil synchronisée trouvée sur le serveur pour le moment',
    emailNote: 'Utilisé uniquement pour la connexion — jamais affiché publiquement',
    changePassword: 'Changer le mot de passe',
    currentPassword: 'Mot de passe actuel',
    newPassword: 'Nouveau mot de passe',
    passwordChanged: 'Mot de passe modifié avec succès',
    passwordChangeFailed: 'Impossible de changer le mot de passe',
    hasAccount: 'Compte en ligne ✓',
    registrationPending: 'Création du compte en ligne…',
    registrationSuccess: 'Compte en ligne créé — tu peux maintenant te connecter sur n\'importe quel appareil',
    registrationSuccessTitle: '🔐 Compte en ligne',
    loginSuccessTitle: '✅ {n}',
    forgotPassword: 'Mot de passe oublié ?',
    newEmail: 'Nouvelle adresse e-mail',
    recoverButton: 'Réinitialiser le mot de passe',
    recoverDesc: 'Saisis ton adresse e-mail, le code de récupération à usage unique et un nouveau mot de passe. En cas de succès, le serveur émet un NOUVEAU code de récupération — conserve-le en lieu sûr, il n\'est affiché qu\'une seule fois.',
    recoverFailed: 'Échec de la réinitialisation — vérifie ton e-mail et ton code de récupération',
    recoverRelinkHint: 'Pas de code de récupération ? Sur un appareil où se trouve ton profil, tu peux relier de nouveau le compte avec ton code de sync.',
    recoverTitle: 'Réinitialiser le mot de passe',
    recoveryCode: 'Code de récupération',
    recoveryCodePlaceholder: 'XXXX-XXXX-XXXX-XXXX',
    recoveryCopied: 'Copié !',
    recoveryCopy: 'Copier le code',
    recoveryDesc: 'Note ce code et garde-le en lieu sûr (gestionnaire de mots de passe ou papier). Il ne sera PLUS JAMAIS affiché — avec ton e-mail + ce code, tu peux réinitialiser toi-même un mot de passe oublié.',
    recoverySaveHint: 'Sans ce code et sans ton mot de passe actuel, le mot de passe ne peut être réinitialisé qu\'en reliant de nouveau le compte avec ton code de sync.',
    recoveryTitle: 'Code de récupération',
    relinkButton: 'Relier de nouveau le compte',
    relinkFailed: 'Impossible de relier de nouveau le compte',
    relinkHint: 'Remplace le compte lié (l\'ancien e-mail et l\'ancien mot de passe deviennent invalides). Il te suffit d\'avoir ton code de sync — tu recevras ensuite un nouveau code de récupération.',
    relinkSuccess: 'Compte en ligne relié de nouveau — retiens bien ton e-mail et ton mot de passe',
    relinkTitle: 'Relier de nouveau le compte en ligne',
    saveCodeFile: 'Enregistrer en fichier texte',
  },
  characterScreen: {
    title: 'Profils',
    description: 'Créez et gérez vos profils de chanteur',
    onlineLeaderboard: 'Classement en Ligne',
    createProfile: 'Créer un Nouveau Profil',
    yourProfiles: 'Vos Profils ({n})',
    noProfiles: 'Pas encore de profils. Cliquez sur "Créer un Nouveau Profil" pour commencer !',
    settingsTitle: 'Paramètres du Profil',
    nameAndAvatar: 'Nom et Avatar',
    rankDisplay: 'Affichage du Rang',
    showRankInName: 'Afficher le rang dans le nom',
    rankPrefix: 'Préfixe',
    rankSuffix: 'Suffixe',
    rankFull: 'Complet',
    countryAndPrivacy: 'Pays et Confidentialité',
    selectCountry: 'Sélectionner le Pays',
    visible: 'Visible',
    hidden: 'Masqué',
    shown: 'Affiché',
    companionAppLink: 'Lien de l\'App Compagnon',
    companionAppLinkDesc: 'Scannez ce QR code pour vous connecter directement avec ce profil dans l\'app compagnon.',
    hideQrCode: 'Masquer le QR Code',
    showQrCode: 'Afficher le QR Code',
    leaderboardParticipation: 'Participation au Classement',
    leaderboardParticipationDesc: 'Participez au classement en ligne et partagez vos scores avec les autres joueurs',
    loadProfile: 'Charger le Profil en Ligne',
  },
  characterCard: {
    connected: 'Connecté',
    connectedWith: 'Connecté : {n}',
  },
  profileSync: {
    title: 'Synchronisation du Profil',
    uploadSuccess: 'Profil téléchargé ! Code de sync : {n}',
    uploadFailed: 'Échec de l\'envoi',
    downloadFailed: 'Échec du téléchargement du profil',
    invalidCode: 'Veuillez entrer un code de sync valide (8 ou 12 caractères)',
    syncSuccess: 'Profil synchronisé avec succès !',
    notFound: 'Profil non trouvé',
    profileNotFound: 'Profil introuvable',
    downloadFailedMsg: 'Échec du téléchargement du profil. Vérifiez le code de sync.',
    syncCode: 'Code de Synchronisation :',
    upload: 'Envoyer',
    syncCodePlaceholder: 'Code de sync',
    deleteOnline: 'Supprimer les données en ligne',
    deleteOnlineHint: 'Supprime votre profil en ligne, tous les scores, les résultats quotidiens et les sauvegardes du serveur. Votre profil local est conservé.',
    deleteOnlineConfirmTitle: 'Supprimer définitivement les données en ligne ?',
    deleteOnlineConfirmText: 'Cela supprime votre profil en ligne sur le serveur du classement, y compris tous les scores, les résultats quotidiens, les sauvegardes de profil et un éventuel compte en ligne associé. Votre profil local est conservé. Cette action est irréversible.',
    deleteOnlineConfirm: 'Supprimer définitivement',
    deleteOnlineSuccess: 'Données en ligne supprimées. Votre profil est désormais uniquement local.',
    deleteOnlineFailed: 'Échec de la suppression des données en ligne',
    syncCodeWarning: 'Notez ce code ! Sans lui (ou sans un compte en ligne avec mot de passe), votre profil en ligne ne peut pas être récupéré.',
    saveCodeFile: 'Enregistrer le code en fichier texte',
  },
  playerProgression: {
    active: 'Actif',
    inactive: 'Inactif',
    progressToNext: 'Progrès vers le Niveau Suivant',
    xpNeeded: 'XP nécessaire',
    songsPlayed: 'Chansons Jouées',
    goldenNotes: 'Notes Dorées',
    bestCombo: 'Meilleur Combo',
    totalScore: 'Score Total',
    achievementsTitle: 'Succès',
    more: '+{n} autres',
    beginner: 'Débutant',
    xp: 'XP',
    lv: 'Niv. {n}',
  },
  achievements: {
    title: 'Succès',
    unlocked: 'Débloqué',
    locked: 'Verrouillé',
    progress: 'Progression',
    noAchievements: 'Pas encore de succès',
    playToUnlock: 'Jouez des chansons pour débloquer des succès!',
    rarity: 'Rareté',
    common: 'Commun',
    uncommon: 'Peu Commun',
    rare: 'Rare',
    epic: 'Épique',
    legendary: 'Légendaire',
    first_note: {
      name: 'Première Note',
      description: 'Touche ta première note',
    },
    perfect_ten: {
      name: 'Dix Parfaits',
      description: 'Obtiens 10 Parfaits dans une seule chanson',
    },
    combo_master: {
      name: 'Master du Combo',
      description: 'Atteins un combo de 50 notes',
    },
    combo_king: {
      name: 'Roi du Combo',
      description: 'Atteins un combo de 100 notes',
    },
    combo_legend: {
      name: 'Légende du Combo',
      description: 'Atteins un combo de 200 notes',
    },
    perfect_song: {
      name: 'Chanson Parfaite',
      description: 'Obtiens 99.5%+ de précision sur une chanson',
    },
    accuracy_90: {
      name: 'Justesse Parfaite',
      description: 'Dépasse les 90% de précision',
    },
    score_8k: {
      name: 'Étoile Montante',
      description: 'Dépasse les 8 000 points',
    },
    score_9k: {
      name: 'Maître du Score',
      description: 'Dépasse les 9 000 points',
    },
    score_9500: {
      name: 'Sans Faute',
      description: 'Dépasse les 9 500 points',
    },
    golden_collector: {
      name: 'Collectionneur Doré',
      description: 'Touche 10 notes dorées',
    },
    golden_master: {
      name: 'Maître Doré',
      description: 'Touche 50 notes dorées',
    },
    first_song: {
      name: 'Premiers Pas',
      description: 'Termine ta première chanson',
    },
    ten_songs: {
      name: 'Passionné de Karaoké',
      description: 'Termine 10 chansons',
    },
    fifty_songs: {
      name: 'Régulier du Karaoké',
      description: 'Termine 50 chansons',
    },
    hundred_songs: {
      name: 'Légende du Karaoké',
      description: 'Termine 100 chansons',
    },
    five_games: {
      name: 'Premiers Pas',
      description: 'Joue 5 parties',
    },
    twenty_games: {
      name: 'Chanteur Dévoué',
      description: 'Joue 20 parties',
    },
    party_time: {
      name: 'C\'est la Fête !',
      description: 'Joue à un mode party',
    },
    duel_winner: {
      name: 'Champion du Duel',
      description: 'Gagne un duel',
    },
    pass_the_mic: {
      name: 'Pass the Mic !',
      description: 'Joue au mode Pass the Mic',
    },
    shower_singer: {
      name: 'Chanteur de Douche',
      description: 'Obtiens moins de 20% sur une chanson',
    },
    comeback_king: {
      name: 'Roi du Comeback',
      description: 'Enchaîne un combo de 50+ après avoir raté 10 notes',
    },
    speed_demon: {
      name: 'Démon de Vitesse',
      description: 'Termine une chanson à 1.5x la vitesse',
    },
    blind_master: {
      name: 'Master du Blind',
      description: 'Termine une chanson en mode Blind Karaoke',
    },
    daily_starter: {
      name: 'Débutant du Quotidien',
      description: 'Termine ton premier défi quotidien',
    },
    daily_regular: {
      name: 'Habitué du Quotidien',
      description: 'Termine 10 défis quotidiens',
    },
    daily_devoted: {
      name: 'Fidèle du Quotidien',
      description: 'Termine 50 défis quotidiens',
    },
    streak_week: {
      name: 'En Feu',
      description: 'Garde une série quotidienne de 7 jours',
    },
    streak_month: {
      name: 'Imparable',
      description: 'Garde une série quotidienne de 30 jours',
    },
    weekly_warrior: {
      name: 'Guerrier Hebdo',
      description: 'Termine 5 défis hebdomadaires',
    },
    accuracy_95: {
      name: 'Chanteur de Précision',
      description: 'Dépasse les 95% de précision',
    },
    golden_rush: {
      name: 'Ruée vers l\'Or',
      description: 'Touche 20 notes dorées en une seule chanson',
    },
    golden_hundred: {
      name: 'Centurion Doré',
      description: 'Touche 100 notes dorées au total',
    },
    perfect_fifty: {
      name: 'Cinquante Parfaites',
      description: 'Touche 50 notes parfaites en une seule chanson',
    },
    lightning_lips: {
      name: 'Lèvres de l\'Éclair',
      description: 'Termine une chanson à une vitesse 2x',
    },
    duet_harmony: {
      name: 'Harmonie Parfaite',
      description: 'Chante 10 duos',
    },
    genre_explorer: {
      name: 'Explorateur de Genres',
      description: 'Chante des chansons de 5 genres différents',
    },
    disney_fan: {
      name: 'Fan de Disney',
      description: 'Chante 10 chansons Disney',
    },
    night_owl: {
      name: 'Chouette Nocturne',
      description: 'Termine une chanson entre minuit et 4 heures du matin',
    },
    early_bird: {
      name: 'Lève-tôt',
      description: 'Termine une chanson avant 8 heures du matin',
    },
    marathon_singer: {
      name: 'Chanteur Marathonien',
      description: 'Joue 5 parties en une seule journée',
    },
    score_9800: {
      name: 'Étoile Ultra',
      description: 'Dépasse les 9 800 points',
    },
    score_9900: {
      name: 'Au-Delà de la Perfection',
      description: 'Dépasse les 9 900 points',
    },
    combo_300: {
      name: 'Titan du Combo',
      description: 'Atteins un combo de 300 notes',
    },
    combo_500: {
      name: 'Combo Immortel',
      description: 'Atteins un combo de 500 notes',
    },
    accuracy_92: {
      name: 'Réglage Fin',
      description: 'Dépasse les 92% de précision',
    },
    accuracy_94: {
      name: 'Qualité Studio',
      description: 'Dépasse les 94% de précision',
    },
    accuracy_96: {
      name: 'Tireur d\'Élite',
      description: 'Dépasse les 96% de précision',
    },
    accuracy_97: {
      name: 'Précision Laser',
      description: 'Dépasse les 97% de précision',
    },
    accuracy_98: {
      name: 'Virtuose',
      description: 'Dépasse les 98% de précision',
    },
    perfect_75: {
      name: 'Soixante-Quinze Parfaites',
      description: 'Obtiens 75 notes parfaites en une seule chanson',
    },
    perfect_100: {
      name: 'Cent Parfaites',
      description: 'Obtiens 100 notes parfaites en une seule chanson',
    },
    perfect_150: {
      name: 'Tempête Parfaite',
      description: 'Obtiens 150 notes parfaites en une seule chanson',
    },
    golden_30: {
      name: 'Marée Dorée',
      description: 'Touche 30 notes dorées en une seule chanson',
    },
    golden_40: {
      name: 'Symphonie Dorée',
      description: 'Touche 40 notes dorées en une seule chanson',
    },
    perfect_500: {
      name: 'Machine Parfaite',
      description: 'Touche 500 notes parfaites au total',
    },
    perfect_1000: {
      name: 'Canon de Précision',
      description: 'Touche 1 000 notes parfaites au total',
    },
    perfect_5000: {
      name: 'Avalanche Parfaite',
      description: 'Touche 5 000 notes parfaites au total',
    },
    perfect_10000: {
      name: 'Dix Mille Parfaites',
      description: 'Touche 10 000 notes parfaites au total',
    },
    golden_250: {
      name: 'Récolte Dorée',
      description: 'Touche 250 notes dorées au total',
    },
    golden_1000: {
      name: 'Averse Dorée',
      description: 'Touche 1 000 notes dorées au total',
    },
    golden_5000: {
      name: 'Voix de Midas',
      description: 'Touche 5 000 notes dorées au total',
    },
    songs_250: {
      name: 'Vétéran du Répertoire',
      description: 'Termine 250 chansons',
    },
    songs_500: {
      name: 'Club des Cinq Cents',
      description: 'Termine 500 chansons',
    },
    songs_1000: {
      name: 'Légende des Mille Chansons',
      description: 'Termine 1 000 chansons',
    },
    games_50: {
      name: 'Chanteur Assidu',
      description: 'Joue 50 parties',
    },
    games_100: {
      name: 'Club des Cent',
      description: 'Joue 100 parties',
    },
    games_250: {
      name: 'Habitué de la Salle d\'Arcade',
      description: 'Joue 250 parties',
    },
    games_500: {
      name: 'Maniaque du Marathon',
      description: 'Joue 500 parties',
    },
    level_25: {
      name: 'Chanteur Averti',
      description: 'Atteins le niveau 25',
    },
    level_50: {
      name: 'Vocaliste d\'Élite',
      description: 'Atteins le niveau 50',
    },
    level_100: {
      name: 'Légende Niveau 100',
      description: 'Atteins le niveau 100',
    },
    daily_100: {
      name: 'Centurion du Quotidien',
      description: 'Termine 100 défis quotidiens',
    },
    daily_250: {
      name: 'Acharné du Quotidien',
      description: 'Termine 250 défis quotidiens',
    },
    daily_500: {
      name: 'Immortel du Quotidien',
      description: 'Termine 500 défis quotidiens',
    },
    streak_60: {
      name: 'Volonté de Fer',
      description: 'Garde une série quotidienne de 60 jours',
    },
    streak_100: {
      name: 'Héros des Cent Jours',
      description: 'Garde une série quotidienne de 100 jours',
    },
    streak_180: {
      name: 'Dévotion Semi-Annuelle',
      description: 'Garde une série quotidienne de 180 jours',
    },
    streak_365: {
      name: 'Légende Annuelle',
      description: 'Garde une série quotidienne de 365 jours',
    },
    weekly_15: {
      name: 'Valeur Sûre Hebdo',
      description: 'Termine 15 défis hebdomadaires',
    },
    weekly_30: {
      name: 'Pilier Hebdo',
      description: 'Termine 30 défis hebdomadaires',
    },
    weekly_52: {
      name: 'Une Année de Semaines',
      description: 'Termine 52 défis hebdomadaires',
    },
    encore_10: {
      name: 'Rappel !',
      description: 'Joue 10 parties en une seule journée',
    },
    duets_25: {
      name: 'Dévoué aux Duos',
      description: 'Chante 25 duos',
    },
    duets_50: {
      name: 'Duo Dynamique',
      description: 'Chante 50 duos',
    },
    duets_100: {
      name: 'Centurion des Duos',
      description: 'Chante 100 duos',
    },
    duels_5: {
      name: 'Duelliste',
      description: 'Gagne 5 duels',
    },
    duels_10: {
      name: 'Maître du Duel',
      description: 'Gagne 10 duels',
    },
    duels_25: {
      name: 'Seigneur du Duel',
      description: 'Gagne 25 duels',
    },
    party_10: {
      name: 'Bête de Fête',
      description: 'Joue à 10 parties en mode fête',
    },
    party_25: {
      name: 'Âme de la Fête',
      description: 'Joue à 25 parties en mode fête',
    },
    party_50: {
      name: 'Légende de la Fête',
      description: 'Joue à 50 parties en mode fête',
    },
    disney_25: {
      name: 'Passionné de Disney',
      description: 'Chante 25 chansons Disney',
    },
    disney_50: {
      name: 'Il Était une Chanson',
      description: 'Chante 50 chansons Disney',
    },
    genres_8: {
      name: 'Vagabond des Genres',
      description: 'Chante des chansons de 8 genres différents',
    },
    genres_10: {
      name: 'Fin Connaisseur des Genres',
      description: 'Chante des chansons de 10 genres différents',
    },
    clean_sheet: {
      name: 'Zéro Faute',
      description: 'Termine une chanson avec 50+ notes et zéro erreur',
    },
    weekend_singer: {
      name: 'Chanteur du Week-End',
      description: 'Termine une chanson un samedi ou un dimanche',
    },
    lunch_break: {
      name: 'Pause Déjeuner',
      description: 'Termine une chanson entre 12h et 14h',
    },
  },
  achievementsScreen: {
    title: '🏆 Succès',
    description: 'Débloquez des succès en jouant !',
    unlocked: 'Débloqué',
    xpEarned: 'XP Gagnés',
    completion: 'Complétion',
    all: 'Tous',
    categories: {
      performance: 'Performance',
      progression: 'Progression',
      social: 'Social',
      special: 'Spécial',
    },
    plusXp: '+{n} XP',
    locked: 'Verrouillé',
    viewPlayer: 'Succès de',
    viewingOther: 'Tu regardes les succès de {n}. Chaque joueur débloque ses propres succès.',
    noMatches: 'Aucun succès ne correspond à ces filtres',
  },
  badgeNames: {
    'first-challenge': 'Premiers Pas',
    'week-warrior': 'Guerrier de la Semaine',
    'fortnight-fighter': 'Combattant Fortnight',
    'monthly-master': 'Maître du Mois',
    'top-3': 'Place de Podium',
    champion: 'Champion du Jour',
    dedicated: 'Chanteur Dévoué',
    legendary: 'Statut Légendaire',
    'century-champion': 'Champion du Siècle',
    'yearly-legend': 'Légende Annuelle',
    explorer: 'Explorateur de Défis',
    songbird: 'Rossignol',
    'weekly-warrior-q': 'Guerrier Hebdomadaire',
  },
  badgeDescriptions: {
    'first-challenge': 'Complète ton premier défi quotidien',
    'week-warrior': 'Maintiens une série de 7 jours',
    'fortnight-fighter': 'Maintiens une série de 14 jours',
    'monthly-master': 'Maintiens une série de 30 jours',
    'top-3': 'Termine dans le top 3 d\'un défi quotidien',
    champion: 'Gagne un défi quotidien',
    dedicated: 'Complète 30 défis quotidiens',
    legendary: 'Atteins 10 000 XP au total',
    'century-champion': 'Maintiens une série de 100 jours',
    'yearly-legend': 'Maintiens une série de 365 jours',
    explorer: 'Joue 5 modes de défi différents',
    songbird: 'Complète 10 chansons au total',
    'weekly-warrior-q': 'Complète 3 défis hebdomadaires',
  },
  mobileAchievements: {
    first_song: {
      title: 'Premiers Pas',
      description: 'Chante ta première chanson',
    },
    ten_songs: {
      title: 'Étoile Montante',
      description: 'Chante 10 chansons',
    },
    fifty_songs: {
      title: 'Vétéran',
      description: 'Chante 50 chansons',
    },
    perfect_score: {
      title: 'Perfectionniste',
      description: 'Obtiens un score parfait (95%+)',
    },
    five_perfect: {
      title: 'Sans Faute',
      description: 'Obtiens 5 scores parfaits',
    },
    high_score: {
      title: 'Maître du Score',
      description: 'Atteins 10 000 points au total',
    },
    queue_5: {
      title: 'Constructeur de Playlist',
      description: 'Ajoute 5 chansons à la queue',
    },
    genre_3: {
      title: 'Explorateur de Genres',
      description: 'Chante des chansons de 3 genres différents',
    },
  },
  challenges: {
    requirements: {
      minLevel: 'Niveau {required} requis (tu es niveau {current})',
      minSongs: '{required} chansons terminées requises (tu en as {current})',
      achievement: 'Succès requis : {name}',
      rankNoXP: 'Le rang requis ne peut pas être vérifié (pas de données XP)',
      unknownRank: 'Rang inconnu "{name}"',
      rankRequired: 'Rang "{required}" requis (tu es "{current}")',
      challengeCompleted: 'Terminez d\'abord "{name}"',
    },
    balladBarometer: {
      description: 'Terminez une chanson avec 80%+ de précision',
      name: 'Baromètre de Ballades',
    },
    bandBattle: {
      description: 'Chantez une chanson d\'un groupe ou d\'un duo — 72%+ de précision',
      name: 'Bataille de Groupes',
    },
    blindfoldBard: {
      description: 'Sans paroles ET 20% de mots manquants',
      name: 'Barde au Bandeau',
    },
    cleanCut: {
      description: 'Ratez au maximum 20 notes en une seule chanson',
      name: 'Coupe Net',
    },
    comboCadet: {
      description: 'Atteignez un combo de 30+ notes en une seule chanson',
      name: 'Cadet de Combo',
    },
    comboCaptain: {
      description: 'Atteignez un combo de 60+ notes en une seule chanson',
      name: 'Capitaine de Combo',
    },
    comboColossus: {
      description: 'Atteignez un combo de 175+ notes en une seule chanson',
      name: 'Colosse de Combo',
    },
    comboCommander: {
      description: 'Atteignez un combo de 100+ notes en une seule chanson',
      name: 'Commandant de Combo',
    },
    countryCrooner: {
      description: 'Chantez une chanson Country avec 70%+ de précision',
      name: 'Crooner Country',
    },
    deutschlandDreams: {
      description: 'Chantez une chanson en allemand avec 72%+ de précision',
      name: 'Rêves d\'Allemagne',
    },
    discoDazzler: {
      description: 'Chantez une chanson des années 70 avec 70%+ de précision',
      name: 'Fièvre Disco',
    },
    disneyDream: {
      description: 'Chantez une chanson Disney avec 75%+ de précision',
      name: 'Rêve Disney',
    },
    duoDynamo: {
      description: 'Chantez une chanson avec un artiste invité — 70%+ de précision',
      name: 'Duo Dynamique',
    },
    flawlessMirror: {
      description: 'Ne ratez AUCUNE note en une seule chanson',
      name: 'Miroir Impeccable',
    },
    freshFinders: {
      description: 'Chantez une chanson que vous n\'avez JAMAIS chantée — 68%+ de précision',
      name: 'Chasseurs d\'Inédits',
    },
    goldBaron: {
      description: 'Réussissez 12+ notes dorées en une seule chanson',
      name: 'Baron Doré',
    },
    goldMiner: {
      description: 'Réussissez 6+ notes dorées en une seule chanson',
      name: 'Mineur Doré',
    },
    goldPanner: {
      description: 'Réussissez 3+ notes dorées en une seule chanson',
      name: 'Orpailleur',
    },
    goldenGauntlet: {
      description: 'Seules les notes dorées comptent — et il vous faut 80%+ de précision',
      name: 'Gantelet Doré',
    },
    harmonyHunter: {
      description: 'Terminez une chanson avec 93%+ de précision',
      name: 'Chasseur d\'Harmonie',
    },
    kpopConnoisseur: {
      description: 'Chantez une chanson K-Pop avec 78%+ de précision',
      name: 'Fin Connaisseur K-Pop',
    },
    latinFlare: {
      description: 'Chantez une chanson latine avec 70%+ de précision',
      name: 'Feu Latin',
    },
    lightningLungs: {
      description: 'Vitesse 2x — à couper le souffle !',
      name: 'Poumons d\'Éclair',
    },
    loveGuru: {
      description: 'Chantez une chanson avec "amour" dans le titre — 72%+ de précision',
      name: 'Gourou de l\'Amour',
    },
    marathoner: {
      description: 'Chantez une chanson de 5+ minutes avec 75%+ de précision',
      name: 'Marathonien',
    },
    metalMarauder: {
      description: 'Chantez une chanson Metal avec 75%+ de précision',
      name: 'Pillard du Metal',
    },
    mindPalace: {
      description: '50% des mots sont masqués — pure mémoire !',
      name: 'Palais Mental',
    },
    musicalMaestro: {
      description: 'Chantez une chanson de comédie musicale avec 75%+ de précision',
      name: 'Maestro des Comédies Musicales',
    },
    noteAdept: {
      description: 'Réussissez 200+ notes correctes en une seule chanson',
      name: 'Expert des Notes',
    },
    noteApprentice: {
      description: 'Réussissez 100+ notes correctes en une seule chanson',
      name: 'Apprenti des Notes',
    },
    noteLegend: {
      description: 'Réussissez 500+ notes correctes en une seule chanson',
      name: 'Légende des Notes',
    },
    noteNovice: {
      description: 'Réussissez 50+ notes correctes en une seule chanson',
      name: 'Novice des Notes',
    },
    noteVirtuoso: {
      description: 'Réussissez 350+ notes correctes en une seule chanson',
      name: 'Virtuose des Notes',
    },
    octaveOdyssey: {
      description: 'Chanson transposée de +7 demi-tons — une octave entière de souffrance !',
      name: 'Odyssée d\'Octave',
    },
    oneWordWonder: {
      description: 'Chantez une chanson au titre d\'un seul mot avec 72%+ de précision',
      name: 'Merveille d\'un Mot',
    },
    perfectPath: {
      description: 'Réussissez 25+ notes parfaites en une seule chanson',
      name: 'Chemin Parfait',
    },
    perfectPilgrim: {
      description: 'Réussissez 50+ notes parfaites en une seule chanson',
      name: 'Pèlerin Parfait',
    },
    perfectProphet: {
      description: 'Réussissez 100+ notes parfaites en une seule chanson',
      name: 'Prophète Parfait',
    },
    perfectionistPrime: {
      description: 'Seules les notes parfaites comptent — réussissez-en 100+ !',
      name: 'Perfectionniste Prime',
    },
    phantomKaraoke: {
      description: 'Totalement aveugle ET vitesse 1.25x — le fantôme vous salue !',
      name: 'Fantôme du Karaoké',
    },
    pitchClimber: {
      description: 'Chanson transposée de +5 demi-tons — escaladez cette mélodie !',
      name: 'Grimpeur de Tonalité',
    },
    pitchDiver: {
      description: 'Chanson transposée de -4 demi-tons — plongez au fond !',
      name: 'Plongeur de Tonalité',
    },
    pitchPerfectParagon: {
      description: 'Terminez une chanson avec 97%+ de précision',
      name: 'Parangon de Justesse',
    },
    polyglotPractice: {
      description: 'Chantez une chanson qui n\'est PAS en anglais avec 70%+ de précision',
      name: 'Pratique Polyglotte',
    },
    pulseRacer: {
      description: 'Chantez une chanson à 140+ BPM avec 70%+ de précision',
      name: 'Cœur Affolé',
    },
    questionQuest: {
      description: 'Chantez une chanson avec un "?" dans le titre — 70%+ de précision',
      name: 'Quête du Point d\'Interrogation',
    },
    rockRenaissance: {
      description: 'Chantez une chanson Rock avec 72%+ de précision',
      name: 'Renaissance du Rock',
    },
    scoreScholar: {
      description: 'Marquez 7 500+ points en une seule chanson',
      name: 'Érudit du Score',
    },
    scoreScout: {
      description: 'Marquez 5 000+ points en une seule chanson',
      name: 'Éclaireur du Score',
    },
    scoreSensei: {
      description: 'Marquez 9 500+ points en une seule chanson',
      name: 'Sensei du Score',
    },
    scoreTitan: {
      description: 'Marquez 11 500+ points en une seule chanson',
      name: 'Titan du Score',
    },
    slothSerenade: {
      description: 'Vitesse 0.6x ET sans guide de tonalité — relaxant mais aveugle',
      name: 'Sérénade du Paresseux',
    },
    slowGroove: {
      description: 'Chantez une chanson à ≤90 BPM avec 75%+ de précision',
      name: 'Groove Lent',
    },
    speedDemonPlus: {
      description: 'Vitesse 1.75x — pour des poumons d\'éclair !',
      name: 'Démon de Vitesse+',
    },
    spotless: {
      description: 'Ratez au maximum 8 notes en une seule chanson',
      name: 'Sans Faute',
    },
    sprintSinger: {
      description: 'Chantez une chanson de moins de 3 minutes avec 80%+ de précision',
      name: 'Chanteur Sprinteur',
    },
    surgical: {
      description: 'Ratez au maximum 3 notes en une seule chanson',
      name: 'Précision Chirurgicale',
    },
    synthwaveSailor: {
      description: 'Chantez une chanson des années 80 avec 78%+ de précision',
      name: 'Marin Synthwave',
    },
    toneTuner: {
      description: 'Terminez une chanson avec 88%+ de précision',
      name: 'Accordeur de Tonalité',
    },
    turboMemory: {
      description: 'Vitesse 1.25x ET 35% de mots manquants !',
      name: 'Mémoire Turbo',
    },
    turtleTempo: {
      description: 'Vitesse 0.5x — savourez chaque note',
      name: 'Tempo Tortue',
    },
  },
  onlineStats: {
    title: 'Statistiques en ligne',
    loading: 'Chargement des données en ligne…',
    unavailable: 'Données en ligne momentanément indisponibles',
    crowns: 'Couronnes par chanson (#1)',
    topPercent: 'Top {p}%',
    rankOf: 'Rang #{rank} sur {total}',
    notRanked: 'Non classé',
    points: 'Points en ligne',
    crownExample: 'p. ex.',
    recentPlays: 'Derniers tours en ligne',
    noPlays: 'Pas encore de tours en ligne.',
    unknownSong: 'Chanson inconnue',
  },
};
