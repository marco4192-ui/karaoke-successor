// FI translations — profile

export const profileTranslations = {
  profile: {
    title: 'Profiilit',
    createCharacter: 'Luo profiili',
    name: 'Nimi',
    namePlaceholder: 'Profiilin nimi...',
    country: 'Maa',
    countryOptional: 'Valitse maa (valinnainen)',
    avatar: 'Profiilikuva',
    uploadPhoto: 'Lataa kuva',
    create: 'Luo',
    edit: 'Muokkaa',
    delete: 'Poista',
    signOutButton: 'Kirjaudu ulos tältä laitteelta',
    signOutTitle: 'Kirjaudutaanko ulos tältä laitteelta?',
    signOutText: 'Online-profiilisi säilyy — vain tämän laitteen tiedot poistetaan: profiili, avatar, paikalliset ennätykset, päivittäisten haasteiden ja tehtävien edistys sekä odottavat lähetykset.',
    signOutHintAccount: 'Voit kirjautua takaisin milloin tahansa sähköpostilla ja salasanalla.',
    signOutConfirm: 'Kirjaudu ulos ja poista',
    signOutSuccess: 'Profiili poistettu tältä laitteelta — online-tietosi säilyvät.',
    signOutUploading: 'Siirretään odottavia lähetyksiä…',
    signOutUploadsFailed: '{n} odottavaa pistelähetystä ei voitu siirtää (palvelin tavoittamaton). Ne hylätään, jos jatkat.',
    signOutForce: 'Kirjaudu ulos silti',
    pendingUploadsInfo: '{n} odottavaa pistelähetystä siirretään palvelimelle ennen poistamista.',
    deleteLocalTitle: 'Poistetaanko profiili pysyvästi?',
    deleteLocalText: 'Profiili poistetaan kaikkine paikallisine tietoineen: ennätykset, päivittäisten haasteiden ja tehtävien edistys sekä avatar. Online-varmuuskopiota ei ole — toimintoa ei voi kumota.',
    deleteLocalConfirm: 'Poista pysyvästi',
    active: 'Aktiivinen',
    selectAsActive: 'Valitse aktiiviseksi',
    noCharacters: 'Ei profiileja vielä',
    noCharactersDesc: 'Luo profiili seurataksesi tuloksiasi ja edistymistäsi!',
    showOnLeaderboard: 'Näytä tulostaulukossa',
    showPhoto: 'Näytä kuva',
    photoUploaded: 'Kuva ladattu',
    noPhoto: 'Ei kuvaa',
    avatarProcessing: 'Optimoidaan kuvaa…',
    avatarUnsupportedFormat: 'Kuvamuotoa ei tueta — valitse JPEG- tai PNG-kuva',
    avatarUploadError: 'Kuvaa ei voitu käsitellä',
    privacyHint: 'Tuloksesi lähetetään globaaliin tulostaulukkoon.',
    privacyHintDesc: 'Voit kieltäytyä milloin tahansa profiilin asetuksissa.',
    storageMode: {
      title: 'Profiilin tallennus',
      local: 'Vain paikallisesti',
      localDesc: 'Kaikki tiedot pysyvät tällä laitteella — ei verkon tulostaulukkoa, ei synkronointia.',
      online: 'Verkkoprofiili',
      onlineDesc: 'Liity verkon tulostaulukkoon, synkronoi laitteiden välillä ja jaa päivittäisiä tuloksia.',
      localShort: 'Paikallinen',
      onlineShort: 'Verkko',
      settingsDesc: 'Päätä, liittyykö tämä profiili verkon tulostaulukkoon vai pysyykö vain paikallisena. Voit vaihtaa milloin tahansa.',
    },
    countrySearch: 'Hae maata…',
    noCountryFound: 'Maata ei löytynyt',
    popularCountries: 'Suosituimmat',
    allCountries: 'Kaikki maat',
  },
  profileAuth: {
    accountTitle: 'Verkkotili (valinnainen)',
    accountDesc: 'Tallenna sähköposti ja salasana, jotta voit ladata tämän profiilin toiselle laitteelle. Kirjautuminen on mahdollista vain karaoke-sovelluksessa — verkkokirjautumista ei ole.',
    email: 'Sähköposti',
    emailPlaceholder: 'sähköpostisi@esimerkki.fi',
    emailInvalid: 'Syötä kelvollinen sähköpostiosoite',
    emailTaken: 'Tämä sähköposti on jo rekisteröity',
    password: 'Salasana',
    passwordPlaceholder: 'Vähintään 8 merkkiä',
    passwordRepeat: 'Toista salasana',
    passwordsDontMatch: 'Salasanat eivät täsmää',
    passwordTooShort: 'Salasanan on oltava vähintään 8 merkkiä pitkä',
    registerFailed: 'Verkkotiliä ei voitu luoda',
    loginTitle: 'Lataa verkkoprofiili',
    loginDesc: 'Syötä verkkoprofiilisi sähköposti ja salasana ladataksesi sen tälle laitteelle.',
    loginButton: 'Kirjaudu sisään ja lataa profiili',
    loginFailed: 'Kirjautuminen epäonnistui — tarkista sähköposti ja salasana',
    loginSuccess: 'Profiili "{n}" ladattu onnistuneesti!',
    noSnapshot: 'Palvelimelta ei löytynyt vielä synkronoituja profiilitietoja',
    emailNote: 'Käytetään vain kirjautumiseen — ei näytetä julkisesti',
    changePassword: 'Vaihda salasana',
    currentPassword: 'Nykyinen salasana',
    newPassword: 'Uusi salasana',
    passwordChanged: 'Salasana vaihdettu onnistuneesti',
    passwordChangeFailed: 'Salasanan vaihtaminen epäonnistui',
    hasAccount: 'Verkkotili ✓',
    registrationPending: 'Luodaan verkkotiliä…',
    registrationSuccess: 'Verkkotili luotu — voit nyt kirjautua sisään millä tahansa laitteella',
    registrationSuccessTitle: '🔐 Verkkotili',
    loginSuccessTitle: '✅ {n}',
    forgotPassword: 'Unohditko salasanan?',
    newEmail: 'Uusi sähköpostiosoite',
    recoverButton: 'Palauta salasana',
    recoverDesc: 'Anna sähköpostiosoitteesi, kertakäyttöinen palautuskoodi ja uusi salasana. Onnistuessa palvelin antaa UUDEN palautuskoodin — säilytä se turvallisesti, se näytetään vain kerran.',
    recoverFailed: 'Palautus epäonnistui — tarkista sähköposti ja palautuskoodi',
    recoverRelinkHint: 'Ei palautuskoodia? Profiilin sisältävällä laitteella voit sen sijaan liittää tilin uudelleen synkkoodillasi.',
    recoverTitle: 'Palauta salasana',
    recoveryCode: 'Palautuskoodi',
    recoveryCodePlaceholder: 'XXXX-XXXX-XXXX-XXXX',
    recoveryCopied: 'Kopioitu!',
    recoveryCopy: 'Kopioi koodi',
    recoveryDesc: 'Kirjoita tämä koodi ylös ja säilytä se turvallisesti (salasanamanagerissa tai paperilla). Sitä EI NÄYTETÄ enää koskaan uudelleen — sähköpostiosoitteellasi + tällä koodilla voit itse palauttaa unohtuneen salasanan.',
    recoverySaveHint: 'Ilman tätä koodia ja nykyistä salasanaasi salasanan voi palauttaa vain liittämällä tilin uudelleen synkkoodillasi.',
    recoveryTitle: 'Palautuskoodi',
    relinkButton: 'Liitä tili uudelleen',
    relinkFailed: 'Verkkotiliä ei voitu liittää uudelleen',
    relinkHint: 'Korvaa liitetyn tilin (vanha sähköpostiosoite ja salasana menettävät voimansa). Tarvitset vain synkkoodisi — sen jälkeen saat uuden palautuskoodin.',
    relinkSuccess: 'Verkkotili liitetty uudelleen — muista sähköpostisi ja salasanasi',
    relinkTitle: 'Liitä verkkotili uudelleen',
    saveCodeFile: 'Tallenna tekstitiedostona',
  },
  characterScreen: {
    title: 'Profiilit',
    description: 'Luo ja hallitse lauluprofiilejasi',
    onlineLeaderboard: 'Online-tulostaulukko',
    createProfile: 'Luo uusi profiili',
    yourProfiles: 'Profiilisi ({n})',
    noProfiles: 'Ei profiileja vielä. Napsauta "Luo uusi profiili" aloittaaksesi!',
    settingsTitle: 'Profiiliasetukset',
    nameAndAvatar: 'Nimi & avatar',
    rankDisplay: 'Ranking-näyttö',
    showRankInName: 'Näytä ranking nimessä',
    rankPrefix: 'Etuliite',
    rankSuffix: 'Takaliite',
    rankFull: 'Täysi',
    countryAndPrivacy: 'Maa & yksityisyys',
    selectCountry: 'Valitse maa',
    visible: 'Näkyvissä',
    hidden: 'Piilotettu',
    shown: 'Näytetty',
    companionAppLink: 'Companion-sovelluksen linkki',
    companionAppLinkDesc: 'Skannaa tämä QR-koodi yhdistääksesi suoraan tähän profiiliin companion-sovelluksessa.',
    hideQrCode: 'Piilota QR-koodi',
    showQrCode: 'Näytä QR-koodi',
    leaderboardParticipation: 'Osallistuminen online-tulostaulukkoon',
    leaderboardParticipationDesc: 'Osallistu online-tulostaulukkoon ja jaa tuloksesi muiden pelaajien kanssa',
    loadProfile: 'Lataa verkkoprofiili',
  },
  characterCard: {
    connected: 'Yhdistetty',
    connectedWith: 'Yhdistetty: {n}',
  },
  profileSync: {
    title: 'Profiilin synkronointi',
    uploadSuccess: 'Profiili ladattu! Synkkoodi: {n}',
    uploadFailed: 'Lataus epäonnistui',
    downloadFailed: 'Profiilin lataaminen epäonnistui',
    invalidCode: 'Syötä kelvollinen synkkoodi (8 tai 12 merkkiä)',
    syncSuccess: 'Profiili synkronoitu!',
    notFound: 'Profiilia ei löytynyt',
    profileNotFound: 'Profiilia ei löytynyt',
    downloadFailedMsg: 'Profiilin lataus epäonnistui. Tarkista synkkoodi.',
    syncCode: 'Synkkoodi:',
    upload: 'Lataa',
    syncCodePlaceholder: 'Synkkoodi',
    deleteOnline: 'Poista online-tiedot',
    deleteOnlineHint: 'Poistaa online-profiilisi, kaikki pisteet, päivittäishaasteiden tulokset ja varmuuskopiot palvelimelta. Paikallinen profiilisi säilyy.',
    deleteOnlineConfirmTitle: 'Poistetaanko online-tiedot pysyvästi?',
    deleteOnlineConfirmText: 'Tämä poistaa online-profiilisi tulostaulukon palvelimelta, mukaan lukien kaikki pisteet, päivittäishaasteiden tulokset, profiilin varmuuskopiot ja linkitetyn online-tilin. Paikallinen profiilisi säilyy. Tätä toimintoa ei voi kumota.',
    deleteOnlineConfirm: 'Poista pysyvästi',
    deleteOnlineSuccess: 'Online-tiedot poistettu. Profiilisi on nyt vain paikallinen.',
    deleteOnlineFailed: 'Online-tietojen poistaminen epäonnistui',
    syncCodeWarning: 'Kirjoita tämä koodi ylös! Ilman sitä (tai online-tiliä ja salasanaa) online-profiiliasi ei voi palauttaa.',
    saveCodeFile: 'Tallenna koodi tekstitiedostona',
  },
  playerProgression: {
    active: 'Aktiivinen',
    inactive: 'Inaktiivinen',
    progressToNext: 'Edistyminen seuraavalle tasolle',
    xpNeeded: 'XP:ää tarvitaan',
    songsPlayed: 'Pelatut kappaleet',
    goldenNotes: 'Kultaiset nuotit',
    bestCombo: 'Paras combo',
    totalScore: 'Kokonaispisteet',
    achievementsTitle: 'Saavutukset',
    more: '+{n} lisää',
    beginner: 'Aloittelija',
    xp: 'XP',
    lv: 'Taso {n}',
  },
  achievements: {
    title: 'Saavutukset',
    unlocked: 'Avattu',
    locked: 'Lukittu',
    progress: 'Edistyminen',
    noAchievements: 'Ei saavutuksia vielä',
    playToUnlock: 'Pelaa kappaleita avataksesi saavutuksia!',
    rarity: 'Harvinaisuus',
    common: 'Yleinen',
    uncommon: 'Harvinaisempi',
    rare: 'Harvinainen',
    epic: 'Eeppinen',
    legendary: 'Legendaarinen',
    first_note: {
      name: 'Ensimmäinen nuotti',
      description: 'Osu ensimmäiseen nuottiin',
    },
    perfect_ten: {
      name: 'Täydellinen kymmenikko',
      description: 'Saa 10 täydellistä osumaa yhdessä kappaleessa',
    },
    combo_master: {
      name: 'Kombomestari',
      description: 'Saa 50 nuotin kombo',
    },
    combo_king: {
      name: 'Kombokuningas',
      description: 'Saa 100 nuotin kombo',
    },
    combo_legend: {
      name: 'Kombolegenda',
      description: 'Saa 200 nuotin kombo',
    },
    perfect_song: {
      name: 'Täydellinen kappale',
      description: 'Saa 99.5%+ tarkkuuden kappaleessa',
    },
    accuracy_90: {
      name: 'Täydellinen sävel',
      description: 'Saa yli 90% tarkkuuden',
    },
    score_8k: {
      name: 'Nouseva tähti',
      description: 'Saa yli 8 000 pistettä',
    },
    score_9k: {
      name: 'Pistemestari',
      description: 'Saa yli 9 000 pistettä',
    },
    score_9500: {
      name: 'Virheetön',
      description: 'Saa yli 9 500 pistettä',
    },
    golden_collector: {
      name: 'Kultakerääjä',
      description: 'Osu 10 kultaiseen nuottiin',
    },
    golden_master: {
      name: 'Kultamestari',
      description: 'Osu 50 kultaiseen nuottiin',
    },
    first_song: {
      name: 'Ensiaskeleet',
      description: 'Suorita ensimmäinen kappaleesi',
    },
    ten_songs: {
      name: 'Karaokeharrastaja',
      description: 'Suorita 10 kappaletta',
    },
    fifty_songs: {
      name: 'Karaokevakio',
      description: 'Suorita 50 kappaletta',
    },
    hundred_songs: {
      name: 'Karaokelegenda',
      description: 'Suorita 100 kappaletta',
    },
    five_games: {
      name: 'Aloittelija',
      description: 'Pelaa 5 peliä',
    },
    twenty_games: {
      name: 'Omittautunut laulaja',
      description: 'Pelaa 20 peliä',
    },
    party_time: {
      name: 'Juhla-aika!',
      description: 'Pelaa jokin juhlatila',
    },
    duel_winner: {
      name: 'Kaksinkampailumestari',
      description: 'Voita kaksinkampailu',
    },
    pass_the_mic: {
      name: 'Mikrofonin vaihto!',
      description: 'Pelaa mikrofonin vaihto -tilaa',
    },
    shower_singer: {
      name: 'Suihkulaulaja',
      description: 'Saa alle 20% tarkkuuden kappaleessa',
    },
    comeback_king: {
      name: 'Paluukuningas',
      description: 'Saa 50+ kombon hutittuasi 10 nuottia',
    },
    speed_demon: {
      name: 'Vauhidemoni',
      description: 'Suorita kappale 1.5x nopeudella',
    },
    blind_master: {
      name: 'Sokea mestari',
      description: 'Suorita kappale sokeassa karaoke -tilassa',
    },
    daily_starter: {
      name: 'Dailyn aloittelija',
      description: 'Suorita ensimmäinen päivittäinen haasteesi',
    },
    daily_regular: {
      name: 'Dailyn vakiokävijä',
      description: 'Suorita 10 päivittäistä haastetta',
    },
    daily_devoted: {
      name: 'Dailyn omistautuja',
      description: 'Suorita 50 päivittäistä haastetta',
    },
    streak_week: {
      name: 'Liekeissä',
      description: 'Pidä yllä 7 päivän päivittäisputki',
    },
    streak_month: {
      name: 'Pysäyttämätön',
      description: 'Pidä yllä 30 päivän päivittäisputki',
    },
    weekly_warrior: {
      name: 'Viikkosoturi',
      description: 'Suorita 5 viikoittaista haastetta',
    },
    accuracy_95: {
      name: 'Tarkkuuslaulaja',
      description: 'Saa yli 95% tarkkuuden',
    },
    golden_rush: {
      name: 'Kultaryntäys',
      description: 'Osu 20 kultaiseen nuottiin yhdessä kappaleessa',
    },
    golden_hundred: {
      name: 'Kultainen centurio',
      description: 'Osu yhteensä 100 kultaiseen nuottiin',
    },
    perfect_fifty: {
      name: 'Täydelliset viisikymmentä',
      description: 'Osu 50 täydelliseen nuottiin yhdessä kappaleessa',
    },
    lightning_lips: {
      name: 'Salamahuulet',
      description: 'Suorita kappale 2x nopeudella',
    },
    duet_harmony: {
      name: 'Täydellinen harmonia',
      description: 'Laula 10 duettoa',
    },
    genre_explorer: {
      name: 'Genretutkija',
      description: 'Laula kappaleita viidestä eri genrestä',
    },
    disney_fan: {
      name: 'Disney-fani',
      description: 'Laula 10 Disney-kappaletta',
    },
    night_owl: {
      name: 'Iltapöllö',
      description: 'Suorita kappale keskiyön ja kello 4:n välillä',
    },
    early_bird: {
      name: 'Aamuvirkku',
      description: 'Suorita kappale ennen kello 8:aa',
    },
    marathon_singer: {
      name: 'Maratonlaulaja',
      description: 'Pelaa 5 peliä yhden päivän aikana',
    },
    score_9800: {
      name: 'Ultratähti',
      description: 'Saa yli 9 800 pistettä',
    },
    score_9900: {
      name: 'Täydellisyyden tuolla puolen',
      description: 'Saa yli 9 900 pistettä',
    },
    combo_300: {
      name: 'Kombotitaani',
      description: 'Saa 300 nuotin kombo',
    },
    combo_500: {
      name: 'Kuolematon kombo',
      description: 'Saa 500 nuotin kombo',
    },
    accuracy_92: {
      name: 'Hienosäätö',
      description: 'Saa yli 92% tarkkuuden',
    },
    accuracy_94: {
      name: 'Studiolaatu',
      description: 'Saa yli 94% tarkkuuden',
    },
    accuracy_96: {
      name: 'Tarkka-ampuja',
      description: 'Saa yli 96% tarkkuuden',
    },
    accuracy_97: {
      name: 'Lasertarkkuus',
      description: 'Saa yli 97% tarkkuuden',
    },
    accuracy_98: {
      name: 'Virtuoosi',
      description: 'Saa yli 98% tarkkuuden',
    },
    perfect_75: {
      name: 'Täydelliset seitsemänkymmentäviisi',
      description: 'Osu 75 täydelliseen nuottiin yhdessä kappaleessa',
    },
    perfect_100: {
      name: 'Täydellinen sata',
      description: 'Osu 100 täydelliseen nuottiin yhdessä kappaleessa',
    },
    perfect_150: {
      name: 'Täydellinen myrsky',
      description: 'Osu 150 täydelliseen nuottiin yhdessä kappaleessa',
    },
    golden_30: {
      name: 'Kultainen vuorovesi',
      description: 'Osu 30 kultaiseen nuottiin yhdessä kappaleessa',
    },
    golden_40: {
      name: 'Kultainen sinfonia',
      description: 'Osu 40 kultaiseen nuottiin yhdessä kappaleessa',
    },
    perfect_500: {
      name: 'Täydellinen kone',
      description: 'Osu yhteensä 500 täydelliseen nuottiin',
    },
    perfect_1000: {
      name: 'Tarkkuusvoimala',
      description: 'Osu yhteensä 1 000 täydelliseen nuottiin',
    },
    perfect_5000: {
      name: 'Täydellinen lumivyöry',
      description: 'Osu yhteensä 5 000 täydelliseen nuottiin',
    },
    perfect_10000: {
      name: 'Täydelliset kymmenen tuhatta',
      description: 'Osu yhteensä 10 000 täydelliseen nuottiin',
    },
    golden_250: {
      name: 'Kultainen sato',
      description: 'Osu yhteensä 250 kultaiseen nuottiin',
    },
    golden_1000: {
      name: 'Kultainen kaatosade',
      description: 'Osu yhteensä 1 000 kultaiseen nuottiin',
    },
    golden_5000: {
      name: 'Midas-ääni',
      description: 'Osu yhteensä 5 000 kultaiseen nuottiin',
    },
    songs_250: {
      name: 'Laulukirjan konkari',
      description: 'Suorita 250 kappaletta',
    },
    songs_500: {
      name: 'Puolentuhannen klubi',
      description: 'Suorita 500 kappaletta',
    },
    songs_1000: {
      name: 'Tuhannen kappaleen legenda',
      description: 'Suorita 1 000 kappaletta',
    },
    games_50: {
      name: 'Säännöllinen laulaja',
      description: 'Pelaa 50 peliä',
    },
    games_100: {
      name: 'Sataklubi',
      description: 'Pelaa 100 peliä',
    },
    games_250: {
      name: 'Pelihallin vakio',
      description: 'Pelaa 250 peliä',
    },
    games_500: {
      name: 'Maratonmaniakki',
      description: 'Pelaa 500 peliä',
    },
    level_25: {
      name: 'Kokenut laulaja',
      description: 'Saavuta taso 25',
    },
    level_50: {
      name: 'Eliittilaulaja',
      description: 'Saavuta taso 50',
    },
    level_100: {
      name: 'Tason 100 legenda',
      description: 'Saavuta taso 100',
    },
    daily_100: {
      name: 'Dailyn centurio',
      description: 'Suorita 100 päivittäistä haastetta',
    },
    daily_250: {
      name: 'Dailyn sisukas',
      description: 'Suorita 250 päivittäistä haastetta',
    },
    daily_500: {
      name: 'Dailyn kuolematon',
      description: 'Suorita 500 päivittäistä haastetta',
    },
    streak_60: {
      name: 'Rautatahto',
      description: 'Pidä yllä 60 päivän päivittäisputki',
    },
    streak_100: {
      name: 'Sadan päivän sankari',
      description: 'Pidä yllä 100 päivän päivittäisputki',
    },
    streak_180: {
      name: 'Puolen vuoden omistautuminen',
      description: 'Pidä yllä 180 päivän päivittäisputki',
    },
    streak_365: {
      name: 'Vuoden legenda',
      description: 'Pidä yllä 365 päivän päivittäisputki',
    },
    weekly_15: {
      name: 'Viikkovakio',
      description: 'Suorita 15 viikoittaista haastetta',
    },
    weekly_30: {
      name: 'Viikon pylväs',
      description: 'Suorita 30 viikoittaista haastetta',
    },
    weekly_52: {
      name: 'Vuoden viikot',
      description: 'Suorita 52 viikoittaista haastetta',
    },
    encore_10: {
      name: 'Enkore!',
      description: 'Pelaa 10 peliä yhden päivän aikana',
    },
    duets_25: {
      name: 'Dueton omistautuja',
      description: 'Laula 25 duettoa',
    },
    duets_50: {
      name: 'Dynaaminen duo',
      description: 'Laula 50 duettoa',
    },
    duets_100: {
      name: 'Sata duettoa',
      description: 'Laula 100 duettoa',
    },
    duels_5: {
      name: 'Kaksintaistelija',
      description: 'Voita 5 kaksintaistelua',
    },
    duels_10: {
      name: 'Kaksintaistelun mestari',
      description: 'Voita 10 kaksintaistelua',
    },
    duels_25: {
      name: 'Kaksintaistelun valtias',
      description: 'Voita 25 kaksintaistelua',
    },
    party_10: {
      name: 'Bile-eläin',
      description: 'Pelaa 10 juhlapeliä',
    },
    party_25: {
      name: 'Bileiden sielu',
      description: 'Pelaa 25 juhlapeliä',
    },
    party_50: {
      name: 'Bilelegenda',
      description: 'Pelaa 50 juhlapeliä',
    },
    disney_25: {
      name: 'Disney-entusiasti',
      description: 'Laula 25 Disney-kappaletta',
    },
    disney_50: {
      name: 'Olipa kerran laulu',
      description: 'Laula 50 Disney-kappaletta',
    },
    genres_8: {
      name: 'Genrevaeltaja',
      description: 'Laula kappaleita 8:sta eri genrestä',
    },
    genres_10: {
      name: 'Genreasiantuntija',
      description: 'Laula kappaleita 10:stä eri genrestä',
    },
    clean_sheet: {
      name: 'Nollapeli',
      description: 'Suorita kappale, jossa on 50+ nuottia eikä yhtään hutia',
    },
    weekend_singer: {
      name: 'Viikonloppulaulaja',
      description: 'Suorita kappale lauantaina tai sunnuntaina',
    },
    lunch_break: {
      name: 'Lounastauko',
      description: 'Suorita kappale kello 12:n ja 14:n välisenä aikana',
    },
  },
  achievementsScreen: {
    title: '🏆 Saavutukset',
    description: 'Avaa saavutuksia pelaamalla!',
    unlocked: 'Avattu',
    xpEarned: 'XP:ää ansaittu',
    completion: 'Suoritusaste',
    all: 'Kaikki',
    categories: {
      performance: 'suoritus',
      progression: 'edistyminen',
      social: 'sosiaalinen',
      special: 'erityinen',
    },
    plusXp: '+{n} XP',
    locked: 'Lukittu',
    viewPlayer: 'Pelaajan saavutukset',
    viewingOther: 'Katsot pelaajan {n} saavutuksia. Jokainen pelaaja avaa omat saavutuksensa.',
    noMatches: 'Mikään saavutus ei vastaa näitä suodattimia',
  },
  badgeNames: {
    'first-challenge': 'Ensimmäiset askeleet',
    'week-warrior': 'Viikkosoturi',
    'fortnight-fighter': 'Kaksiviikkotappaja',
    'monthly-master': 'Kuukausimestari',
    'top-3': 'Palkintokoroke',
    champion: 'Päivämestari',
    dedicated: 'Omistautunut laulaja',
    legendary: 'Legendaarinen status',
    'century-champion': 'Sadan päivän mestari',
    'yearly-legend': 'Vuosilegenda',
    explorer: 'Haasteiden tutkija',
    songbird: 'Laululintu',
    'weekly-warrior-q': 'Viikkosoturi',
  },
  badgeDescriptions: {
    'first-challenge': 'Suorita ensimmäinen päivittäinen haasteesi',
    'week-warrior': 'Ylläpidä 7 päivän putkea',
    'fortnight-fighter': 'Ylläpidä 14 päivän putkea',
    'monthly-master': 'Ylläpidä 30 päivän putkea',
    'top-3': 'Sijoitu kolmen parhaan joukkoon päivittäisessä haasteessa',
    champion: 'Voita päivittäinen haaste',
    dedicated: 'Suorita 30 päivittäistä haastetta',
    legendary: 'Saavuta 10 000 kokonais-XP:tä',
    'century-champion': 'Ylläpidä 100 päivän putkea',
    'yearly-legend': 'Ylläpidä 365 päivän putkea',
    explorer: 'Pelaa 5 eri haastetilaa',
    songbird: 'Suorita yhteensä 10 kappaletta',
    'weekly-warrior-q': 'Suorita 3 viikoittaista haastetta',
  },
  mobileAchievements: {
    first_song: {
      title: 'Ensiaskeleet',
      description: 'Laula ensimmäinen kappaleesi',
    },
    ten_songs: {
      title: 'Nouseva tähti',
      description: 'Laula 10 kappaletta',
    },
    fifty_songs: {
      title: 'Veteraani',
      description: 'Laula 50 kappaletta',
    },
    perfect_score: {
      title: 'Perfektionisti',
      description: 'Saa täydellinen tulos (95%+)',
    },
    five_perfect: {
      title: 'Virheetön',
      description: 'Saa 5 täydellistä tulosta',
    },
    high_score: {
      title: 'Pistemestari',
      description: 'Saavuta 10 000 pistettä yhteensä',
    },
    queue_5: {
      title: 'Soittolistarakentaja',
      description: 'Lisää 5 kappaletta jonoon',
    },
    genre_3: {
      title: 'Tyylilajitutkija',
      description: 'Laula kappaleita 3 eri tyylilajista',
    },
  },
  challenges: {
    requirements: {
      minLevel: 'Vaatii tason {required} (olet tasolla {current})',
      minSongs: 'Vaatii {required} suoritettua kappaletta (sinulla on {current})',
      achievement: 'Vaatii saavutuksen: {name}',
      rankNoXP: 'Rankkivaatimusta ei voi tarkistaa (ei XP-dataa)',
      unknownRank: 'Tuntematon rankki "{name}"',
      rankRequired: 'Vaatii rankin "{required}" (olet "{current}")',
      challengeCompleted: 'Suorita ensin "{name}"',
    },
    balladBarometer: {
      description: 'Suorita kappale 80%+ tarkkuudella',
      name: 'Balladimittari',
    },
    bandBattle: {
      description: 'Laula yhtyeen tai duon kappale — 72%+ tarkkuus',
      name: 'Bänditaisto',
    },
    blindfoldBard: {
      description: 'Ei sanoituksia JA 20% puuttuvia sanoja',
      name: 'Sokea bardi',
    },
    cleanCut: {
      description: 'Missaa korkeintaan 20 nuottia yhdessä kappaleessa',
      name: 'Puhdas leikkaus',
    },
    comboCadet: {
      description: 'Saa 30+ nuotin combo yhdessä kappaleessa',
      name: 'Combokadetti',
    },
    comboCaptain: {
      description: 'Saa 60+ nuotin combo yhdessä kappaleessa',
      name: 'Combokapteeni',
    },
    comboColossus: {
      description: 'Saa 175+ nuotin combo yhdessä kappaleessa',
      name: 'Combokolossi',
    },
    comboCommander: {
      description: 'Saa 100+ nuotin combo yhdessä kappaleessa',
      name: 'Combokomentaja',
    },
    countryCrooner: {
      description: 'Laula countrykappale 70%+ tarkkuudella',
      name: 'Country-crooner',
    },
    deutschlandDreams: {
      description: 'Laula saksankielinen kappale 72%+ tarkkuudella',
      name: 'Deutschland-unelmat',
    },
    discoDazzler: {
      description: 'Laula 1970-luvun kappale 70%+ tarkkuudella',
      name: 'Diskohurmos',
    },
    disneyDream: {
      description: 'Laula Disney-kappale 75%+ tarkkuudella',
      name: 'Disney-unelma',
    },
    duoDynamo: {
      description: 'Laula kappale, jossa on vierailija — 70%+ tarkkuus',
      name: 'Duodynamiitti',
    },
    flawlessMirror: {
      description: 'Missaa NOLLA nuottia yhdessä kappaleessa',
      name: 'Virheetön peili',
    },
    freshFinders: {
      description: 'Laula kappale, jota et ole KOSKAAN laulanut — 68%+ tarkkuus',
      name: 'Tuoreet löydöt',
    },
    goldBaron: {
      description: 'Osu 12+ kultaiseen nuottiin yhdessä kappaleessa',
      name: 'Kultaparooni',
    },
    goldMiner: {
      description: 'Osu 6+ kultaiseen nuottiin yhdessä kappaleessa',
      name: 'Kultakaivaja',
    },
    goldPanner: {
      description: 'Osu 3+ kultaiseen nuottiin yhdessä kappaleessa',
      name: 'Kullanhuuhtoja',
    },
    goldenGauntlet: {
      description: 'Vain kultaiset nuotit lasketaan — ja tarvitset 80%+ tarkkuuden',
      name: 'Kultainen rautahanska',
    },
    harmonyHunter: {
      description: 'Suorita kappale 93%+ tarkkuudella',
      name: 'Harmonianmetsästäjä',
    },
    kpopConnoisseur: {
      description: 'Laula K-Pop-kappale 78%+ tarkkuudella',
      name: 'K-Pop-asiantuntija',
    },
    latinFlare: {
      description: 'Laula latinalainen kappale 70%+ tarkkuudella',
      name: 'Latinalainen liekki',
    },
    lightningLungs: {
      description: '2x nopeus — aivan hengästyttävää!',
      name: 'Salamakeuhkot',
    },
    loveGuru: {
      description: 'Laula kappale, jonka nimessä on "love" — 72%+ tarkkuus',
      name: 'Rakkausguru',
    },
    marathoner: {
      description: 'Laula 5+ minuutin kappale 75%+ tarkkuudella',
      name: 'Maratonjuoksija',
    },
    metalMarauder: {
      description: 'Laula metallikappale 75%+ tarkkuudella',
      name: 'Metalliroisto',
    },
    mindPalace: {
      description: '50% sanoista on piilossa — puhdasta muistia!',
      name: 'Muistipalatsi',
    },
    musicalMaestro: {
      description: 'Laula musikaalikappale 75%+ tarkkuudella',
      name: 'Musikaalimaestro',
    },
    noteAdept: {
      description: 'Osu 200+ oikeaan nuottiin yhdessä kappaleessa',
      name: 'Nuottitaitaja',
    },
    noteApprentice: {
      description: 'Osu 100+ oikeaan nuottiin yhdessä kappaleessa',
      name: 'Nuottikisälli',
    },
    noteLegend: {
      description: 'Osu 500+ oikeaan nuottiin yhdessä kappaleessa',
      name: 'Nuottilegenda',
    },
    noteNovice: {
      description: 'Osu 50+ oikeaan nuottiin yhdessä kappaleessa',
      name: 'Nuottinoviisi',
    },
    noteVirtuoso: {
      description: 'Osu 350+ oikeaan nuottiin yhdessä kappaleessa',
      name: 'Nuottivirtuoosi',
    },
    octaveOdyssey: {
      description: 'Kappale transponoitu +7 puolisävelaskelta — kokonainen oktaavi tuskaa!',
      name: 'Oktaaviodysseia',
    },
    oneWordWonder: {
      description: 'Laula yhden sanan niminen kappale — 72%+ tarkkuus',
      name: 'Yhden sanan ihme',
    },
    perfectPath: {
      description: 'Osu 25+ täydelliseen nuottiin yhdessä kappaleessa',
      name: 'Täydellinen polku',
    },
    perfectPilgrim: {
      description: 'Osu 50+ täydelliseen nuottiin yhdessä kappaleessa',
      name: 'Täydellinen pyhiinvaeltaja',
    },
    perfectProphet: {
      description: 'Osu 100+ täydelliseen nuottiin yhdessä kappaleessa',
      name: 'Täydellinen profeetta',
    },
    perfectionistPrime: {
      description: 'Vain täydelliset nuotit lasketaan — osu 100+ niistä!',
      name: 'Perfektionisti Prime',
    },
    phantomKaraoke: {
      description: 'Täysin sokea JA 1.25x nopeus — fantomi tervehtii sinua!',
      name: 'Karaoken fantomi',
    },
    pitchClimber: {
      description: 'Kappale transponoitu +5 puolisävelaskelta — kiipeä pitkin melodiaa!',
      name: 'Sävelkiipeäjä',
    },
    pitchDiver: {
      description: 'Kappale transponoitu -4 puolisävelaskelta — sukella syvälle!',
      name: 'Sävelsukeltaja',
    },
    pitchPerfectParagon: {
      description: 'Suorita kappale 97%+ tarkkuudella',
      name: 'Pitch-perfekti ihanne',
    },
    polyglotPractice: {
      description: 'Laula kappale, joka EI ole englanniksi, 70%+ tarkkuudella',
      name: 'Polyglottiharjoitus',
    },
    pulseRacer: {
      description: 'Laula 140+ BPM:n kappale 70%+ tarkkuudella',
      name: 'Pulssiralli',
    },
    questionQuest: {
      description: 'Laula kappale, jonka nimessä on "?" — 70%+ tarkkuus',
      name: 'Kysymysseikkailu',
    },
    rockRenaissance: {
      description: 'Laula rockkappale 72%+ tarkkuudella',
      name: 'Rock-renessanssi',
    },
    scoreScholar: {
      description: 'Saa 7 500+ pistettä yhdessä kappaleessa',
      name: 'Pisteprofessori',
    },
    scoreScout: {
      description: 'Saa 5 000+ pistettä yhdessä kappaleessa',
      name: 'Pistescoutti',
    },
    scoreSensei: {
      description: 'Saa 9 500+ pistettä yhdessä kappaleessa',
      name: 'Pistesensei',
    },
    scoreTitan: {
      description: 'Saa 11 500+ pistettä yhdessä kappaleessa',
      name: 'Pistetitaani',
    },
    slothSerenade: {
      description: '0.6x nopeus JA ei sävelkorkeusopastusta — rento mutta sokea',
      name: 'Laiskiaisserenadi',
    },
    slowGroove: {
      description: 'Laula ≤90 BPM:n kappale 75%+ tarkkuudella',
      name: 'Hidas groove',
    },
    speedDemonPlus: {
      description: '1.75x nopeus — salamakeuhkoille!',
      name: 'Vauhidemoni+',
    },
    spotless: {
      description: 'Missaa korkeintaan 8 nuottia yhdessä kappaleessa',
      name: 'Tahraton',
    },
    sprintSinger: {
      description: 'Laula alle 3 minuutin kappale 80%+ tarkkuudella',
      name: 'Sprinttilaulaja',
    },
    surgical: {
      description: 'Missaa korkeintaan 3 nuottia yhdessä kappaleessa',
      name: 'Kirurginen tarkkuus',
    },
    synthwaveSailor: {
      description: 'Laula 1980-luvun kappale 78%+ tarkkuudella',
      name: 'Synthwave-purjehtija',
    },
    toneTuner: {
      description: 'Suorita kappale 88%+ tarkkuudella',
      name: 'Sävelvirittäjä',
    },
    turboMemory: {
      description: '1.25x nopeus JA 35% puuttuvia sanoja!',
      name: 'Turboimuisti',
    },
    turtleTempo: {
      description: '0.5x nopeus — nauti jokaisesta nuotista',
      name: 'Kilpikonnavauhti',
    },
  },
  onlineStats: {
    title: 'Online-tilastot',
    loading: 'Ladataan online-tietoja…',
    unavailable: 'Online-tiedot eivät ole juuri nyt saatavilla',
    crowns: 'Kappalekruunut (#1)',
    topPercent: 'Top {p}%',
    rankOf: 'Sija #{rank} / {total}',
    notRanked: 'Ei listalla',
    points: 'Online-pisteet',
    crownExample: 'esim.',
    recentPlays: 'Viimeisimmät online-kierrokset',
    noPlays: 'Ei vielä online-kierroksia.',
    unknownSong: 'Tuntematon kappale',
  },
};
