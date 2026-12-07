/* AlpiNav – Flugschulen an Schweizer Flugplätzen (window.ALPINAV_SCHOOLS).
 * Von den Websites der Schulen zusammengetragen am 6. Dezember 2026. Preise und Flugzeuge so, wie die Schulen sie veröffentlichen, in CHF
 * und ohne Gewähr; verbindlich ist die Preisliste der Schule. Was eine Schule nicht veröffentlicht, steht hier nicht. Kennzeichen ohne
 * «HB-» auf der Website der Schule sind hier mit «HB-» geschrieben. */
window.ALPINAV_SCHOOLS = {
  checked: '2026-12-06',
  schools: [
    {
      id: 'birrfeld', name: 'Fliegerschule Birrfeld', icao: ['LSZF'], kind: 'Flugzeuge, Motorsegler und Segelflugzeuge',
      web: 'https://birrfeld.ch/fliegen-lernen/', phone: '+41 56 464 40 40', email: 'info@birrfeld.ch',
      offers: [],
      fleet: [
        { type: 'Diamond Katana 80 PS', reg: 'HB-SCL, HB-SCN, HB-SCP, HB-SCS, HB-SCU, HB-SCZ, HB-SGM', seats: 2, price: 'CHF 255.– pro Stunde', note: 'Grundschulflugzeug' },
        { type: 'Diamond Katana 100 PS', reg: 'HB-SGF', seats: 2, price: 'CHF 260.– pro Stunde', note: 'Reiseflugzeug' },
        { type: 'Piper Cadet', reg: 'HB-PMI', seats: 4, price: 'CHF 300.– pro Stunde', note: 'Grundschulflugzeug' },
        { type: 'Piper Warrior II', reg: 'HB-PMC, HB-PMF', seats: 4, price: 'CHF 310.– pro Stunde', note: 'Reiseflugzeug' },
        { type: 'Piper Archer II', reg: 'HB-PLY, HB-PPT, HB-PIV, HB-PMT', seats: 4, price: 'CHF 370.– pro Stunde', note: 'Reiseflugzeug' },
        { type: 'Robin DR48', reg: 'HB-EQG, HB-KHZ', seats: 4, price: 'CHF 360.– pro Stunde', note: 'Reise- und Schleppflugzeug' },
        { type: 'Super Dimona (Motorsegler)', reg: 'HB-2373', seats: 2, price: 'CHF 255.– pro Stunde', note: '' },
        { type: 'ASK 21 (Segelflugzeug)', reg: 'HB-1590, HB-1591', seats: 2, price: 'CHF 60.– pro Stunde', note: 'zzgl. CHF 15.– pro Start' }
      ],
      prices: [['Simulator (VFR und IFR)', 'CHF 60.– pro Stunde']],
      terms: 'Stundenpreise exkl. MwSt., gültig ab 1. Januar 2026.',
      source: [['https://birrfeld.ch/flotte/', 'Flotte und Preise']]
    },
    {
      id: 'altenrhein', name: 'Fliegerschule St. Gallen-Altenrhein AG', icao: ['LSZR'], kind: 'Flugzeuge',
      web: 'https://www.pilotenschule.ch/', phone: '+41 71 855 50 24', email: 'info@pilotenschule.ch',
      offers: ['PPL(A)', 'LAPL(A)', 'Nachtflug (NIT)', 'BIR', 'CBIR', 'IR(A)', 'CPL(A)', 'ATPL(A)', 'Kunstflug (ACR)', 'Advanced UPRT', 'Fluglehrer (FI)'],
      fleet: [
        { type: 'Diamond DA40NG mit Garmin G1000 NXi', reg: 'HB-SHA, HB-SHB, HB-SHC', price: 'CHF 444.00 pro Stunde', note: 'Schulflugzeug für die PPL-Ausbildung' },
        { type: 'Diamond DA42-VI mit Garmin G1000 NXi', reg: '', price: 'CHF 825.00 pro Stunde', note: 'zweimotorig' },
        { type: 'American Champion 8KCAB Super Decathlon', reg: '', price: 'CHF 492.00 pro Stunde', note: 'Kunstflug' },
        { type: 'Extra 330 LX', reg: '', price: 'CHF 882.00 pro Stunde', note: 'Kunstflug' }
      ],
      prices: [
        ['PPL(A): praktische Ausbildung', 'ca. CHF 24’700.–'], ['PPL(A): Theorie', 'ca. CHF 2’100.–'], ['PPL(A): weitere Kurse', 'ca. CHF 2’270.–'],
        ['Fluglehrer Grundausbildung (PPL)', 'CHF 96.00 pro Stunde'], ['Simulator FNPT II Diamond DA42-VI', 'CHF 315.00 pro Stunde']
      ],
      terms: 'Preisliste und Konditionen gültig ab 1. Januar 2025; Kosten der PPL-Ausbildung von der Seite «PPL(A)».',
      source: [['https://pilotenschule.ch/_files/ugd/db9570_79a041ce8f1743aca35df94ab32c54a2.pdf', 'Preisliste und Konditionen'], ['https://www.pilotenschule.ch/ppl-a', 'PPL(A)']]
    },
    {
      id: 'alpaviation', name: 'alpaviation AG', icao: ['LSZB'], kind: 'Flugzeuge',
      web: 'https://www.alpaviation.ch/', phone: '+41 31 960 22 22', email: 'info@alpaviation.ch',
      offers: ['LAPL(A)', 'PPL(A)', 'Nachtflug', 'UPRT', 'CB-IR(A)', 'IR(A)', 'MEP', 'CPL(A)', 'ATPL(A)', 'Fluglehrer (FI, CRI, IRI)'],
      fleet: [
        { type: 'Bristell B23 912iS', reg: 'HB-KJK, HB-KJN, HB-KJO, HB-KJP', price: 'CHF 320/h', note: 'mit Rabattpaket CHF 275/h' },
        { type: 'Cessna F172P Skyhawk II', reg: 'HB-CGI', price: 'CHF 365/h', note: 'mit Rabattpaket CHF 313/h' },
        { type: 'Cessna F172N', reg: 'HB-CBJ', price: 'CHF 365/h', note: 'mit Rabattpaket CHF 313/h' },
        { type: 'Piper PA28-181 Archer II', reg: 'HB-PKK', price: 'CHF 420/h', note: 'mit Rabattpaket CHF 360/h' },
        { type: 'Cessna R182RG Skylane', reg: 'HB-CLU', price: 'CHF 420/h', note: 'mit Rabattpaket CHF 360/h' },
        { type: 'Cessna C182T', reg: 'HB-TGK', price: 'CHF 455/h', note: '' },
        { type: 'Piper PA18-150 Super Cub', reg: 'HB-PRT', price: 'CHF 305/h', note: '' },
        { type: 'Bravo AS202', reg: 'HB-HFF', price: 'CHF 350/h', note: '' },
        { type: 'Rockwell Commander 114TC', reg: 'HB-NGP', price: 'CHF 555/h', note: '' },
        { type: 'Cessna P210R', reg: 'HB-CYJ', price: 'CHF 655/h', note: '' },
        { type: 'Cirrus SR22T', reg: 'HB-KRA', price: 'CHF 655/h', note: '' },
        { type: 'Diamond DA42', reg: 'HB-LWW', price: 'CHF 800/h', note: 'zweimotorig' }
      ],
      prices: [
        ['PPL(A), ganze Ausbildung', 'CHF 22,000-26,000 (Theoriekurs, mindestens 45 h Flugausbildung, Landegebühren, Expertengebühren)'],
        ['Fluglehrer PPL(A)', 'CHF 99/h'], ['Simulator FNPT II', 'CHF 320/h'], ['Rabattpaket (15 % auf Bristell, Cessna 172, Cessna 182 RG, Archer)', 'CHF 850 pro Jahr']
      ],
      terms: 'Mietpreise exkl. 8.1 % MwSt., zuzüglich Treibstoffzuschlag pro Stunde (Bristell CHF 6.13, Cessna 172 und Archer CHF 16.22); gültig ab 1. Dezember 2026.',
      source: [['https://www.alpaviation.ch/en/rental', 'Rental'], ['https://www.alpaviation.ch/ausbildung/privatpilot/ppl/', 'PPL']]
    },
    {
      id: 'wangen', name: 'Ausserschwyzer Fluggemeinschaft Wangen', icao: ['LSPV'], kind: 'Flugzeuge',
      web: 'https://www.flugplatzwangen.ch/', phone: '+41 55 440 42 18', email: 'flugschule@flugplatzwangen.ch',
      offers: ['LAPL', 'PPL', 'Funk (Voice)', 'Gebirgs- und Gletscherausbildung', 'Nachtflug', 'IR, CBIR', 'CPL', 'Fluglehrer (FI)'],
      fleet: [
        { type: 'Cessna 152', reg: 'HB-CIX, HB-CIY, HB-CNS', price: 'CHF 219.– pro Stunde', note: '' },
        { type: 'Bristell B23-912iS', reg: 'HB-KIS, HB-KVP', price: 'CHF 279.– pro Stunde', note: '' },
        { type: 'Piper Warrior II / III', reg: 'HB-PNN, HB-PRL', price: 'CHF 297.– pro Stunde', note: '' },
        { type: 'Piper Archer II / III', reg: 'HB-PMG, HB-PPK', price: 'CHF 327.– pro Stunde', note: '' },
        { type: 'Mooney M20J', reg: 'HB-DGW', price: 'CHF 396.– pro Stunde', note: '' },
        { type: 'Piper Super Cub', reg: 'HB-PAY', price: 'CHF 402.– pro Stunde', note: '' },
        { type: 'Mooney M20J', reg: 'HB-DIH', price: 'CHF 426.– pro Stunde', note: '' }
      ],
      prices: [
        ['PPL auf Cessna 152, alles zusammen', 'CHF 19’339.–'], ['PPL auf Bristell B23, alles zusammen', 'CHF 21’439.–'], ['PPL auf Piper PA28-161, alles zusammen', 'CHF 22’069.–'],
        ['Fluglehrer', 'CHF 99.– pro Lektion'], ['Landegebühr in der Ausbildung', 'CHF 7.– pro Landung'], ['LAPL statt PPL', 'ca. CHF 5’000.– günstiger']
      ],
      terms: 'Preise exkl. MwSt.; Schulflüge ohne MwSt., Charterflüge mit 8.1 % MwSt. Die Gesamtkosten umfassen Praxis, Theorie, Material und Gebühren.',
      source: [['https://www.flugplatzwangen.ch/flotte/kostenuebersicht/', 'Kostenübersicht'], ['https://www.flugplatzwangen.ch/flugschule/privatpilot-ppl-lapl/', 'Privatpilot PPL / LAPL']]
    },
    {
      id: 'eichenberger', name: 'Flugschule Eichenberger AG', icao: ['LSZU'], kind: 'Flugzeuge und Helikopter',
      web: 'https://www.flugschule-eichenberger.ch/', phone: '+41 56 675 50 50', email: 'info@flugschule-eichenberger.ch',
      offers: [],
      fleet: [
        { type: 'Piper L4', reg: '', price: 'Fr. 198.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Cessna 152', reg: '', price: 'Fr. 219.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Varga 160 PS', reg: '', price: 'Fr. 219.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Cessna 172 160 PS', reg: '', price: 'Fr. 297.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Cessna 172 180 PS', reg: '', price: 'Fr. 329.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Cessna 172RG 180 PS IFR', reg: '', price: 'Fr. 369.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Guimbal Cabri G2 (Helikopter, Schulung)', reg: '', price: 'Fr. 660.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Robinson R44 Raven I (Helikopter)', reg: '', price: 'Fr. 690.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Enstrom 480 Turbine (Helikopter)', reg: '', price: 'Fr. 879.00 pro Stunde ohne Rabattpaket', note: '' },
        { type: 'Bell 206 Jet Ranger (Helikopter, Schulung)', reg: '', price: 'Fr. 1’170.00 pro Stunde', note: '' },
        { type: 'Bell 407 (Helikopter, Schulung)', reg: '', price: 'Fr. 2’190.00 pro Stunde', note: '' }
      ],
      prices: [['Fluglehrer Flächenflugzeug VFR', 'Fr. 93.00 pro Stunde'], ['Fluglehrer Helikopter VFR', 'Fr. 130.00 pro Stunde'], ['Privattheorie', 'Fr. 99.00'], ['Simulator FNPT II (Seneca III)', 'Fr. 210.00 pro Stunde']],
      terms: 'Preisliste 2024 (mit Rabattpaketen günstiger). Treibstoff inbegriffen; Schulung ohne MwSt., Miete mit 8.1 % MwSt. Keine Mitgliederbeiträge.',
      source: [['https://www.flugschule-eichenberger.ch/Preisliste%202024.pdf', 'Preisliste 2024'], ['https://www.flugschule-eichenberger.ch/flotte.html', 'Flotte']]
    },
    {
      id: 'fgzo', name: 'Flugsportgruppe Zürcher Oberland (FGZO)', icao: ['LSZK'], kind: 'Flugzeuge und Segelflug',
      web: 'https://www.fgzo.ch/ausbildung_motorflug_ppl.php', phone: '', email: '',
      offers: ['PPL', 'CBIR'],
      fleet: [
        { type: 'Tecnam P2008JC', reg: '', price: 'CHF 182.40 pro Stunde (Sa, So und Feiertage CHF 192.00)', note: '' },
        { type: 'Cessna 152', reg: '', price: 'CHF 197.60 pro Stunde (Sa, So und Feiertage CHF 208.00)', note: '' },
        { type: 'Piper Super Cub 160 PS', reg: '', price: 'CHF 294.00 pro Stunde', note: '' },
        { type: 'Cessna 172 SP G1000', reg: '', price: 'CHF 303.10 pro Stunde (Sa, So und Feiertage CHF 319.00)', note: '' },
        { type: 'Maule MX 7, 235 PS', reg: '', price: 'CHF 323.95 pro Stunde ohne Schlepp (Sa, So und Feiertage CHF 341.00)', note: 'auch Schleppflugzeug' },
        { type: 'Mooney 201, 200 PS', reg: '', price: 'CHF 378.00 pro Stunde', note: '' }
      ],
      prices: [['Fluglehrer VFR im Flugzeug der FGZO', 'CHF 75.00 pro Stunde'], ['Charter-Paket (CHF 35.00 weniger pro Stunde)', 'CHF 500.00 pro Jahr']],
      terms: 'Preisliste Motorflug gültig ab 1. Januar 2021, Preise exkl. MwSt. mit Treibstoff. Neuere Preise bei der FGZO erfragen.',
      source: [['https://www.fgzo.ch/download/vn/preislisten/Preisliste%20Motorflug.pdf', 'Preisliste Motorflug']]
    },
    {
      id: 'elektroflugschule', name: 'Pitch Power Elektroflugschule', icao: ['LSZX'], kind: 'Elektroflugzeuge',
      web: 'https://www.elektroflugschule.ch/pilotenausbildung-1', phone: '055 451 10 50', email: 'mail@elektroflugschule.ch',
      offers: ['PPL'],
      fleet: [
        { type: 'Pipistrel Velis Electro', reg: '', price: '186 CHF pro Stunde', note: 'nur die Zeit in der Luft wird verrechnet' },
        { type: 'Pipistrel Velis Club (Verbrennungsmotor)', reg: '', price: '252 CHF pro Stunde', note: 'nur die Zeit in der Luft wird verrechnet' }
      ],
      prices: [['PPL', 'ab 17’500 CHF'], ['Fluglehrer', '96 CHF pro Stunde'], ['Theoriekurs', '1090.00 CHF'], ['Theoriematerial', '900.00 CHF'], ['Taxe pro Landung', '10 CHF']],
      terms: 'Preise der Seite «Pilotenausbildung».',
      source: [['https://www.elektroflugschule.ch/pilotenausbildung-1', 'Pilotenausbildung']]
    },
    {
      id: 'mfgz', name: 'Motorfluggruppe Zürich (MFGZ)', icao: ['LSZH'], kind: 'Flugzeuge',
      web: 'https://mfgz.ch/de/flotte-flugzeuge-piper-cessna/', phone: '', email: '',
      offers: [],
      fleet: [
        { type: 'Sonaca S201', reg: 'HB-KGW, HB-KGX', price: '', note: '' },
        { type: 'Diamond DA40 NG', reg: 'HB-SGD, HB-SGV, HB-SGY, HB-SGJ', price: '', note: '' },
        { type: 'Cessna 172', reg: 'HB-CYH, HB-CKG, HB-CLH', price: '', note: '' },
        { type: 'Diamond DA42 NG', reg: 'HB-LWF', price: '', note: 'zweimotorig' },
        { type: 'Pilatus PC-12 NG', reg: 'D-FQDP', price: '', note: '' }
      ],
      prices: [],
      terms: 'Die Preise stehen in der Preisliste der MFGZ (PDF auf der Website), nicht auf den Seiten der Flugzeuge.',
      source: [['https://mfgz.ch/de/flotte-flugzeuge-piper-cessna/', 'Flotte']]
    },
    {
      id: 'avilu', name: 'Avilù SA', icao: ['LSZA'], kind: 'Flugzeuge',
      web: 'https://www.avilu.ch/', phone: '+41 91 610 16 16', email: 'info@avilu.ch',
      offers: ['Ausbildung nach EASA-FCL', 'Umschreibung ausländischer Lizenzen'],
      fleet: [
        { type: 'Diamond DA40 NG', reg: '', price: '', note: '' },
        { type: 'Piper PA-28', reg: 'HB-PEH', price: '', note: '' },
        { type: 'Diamond DA42 NG', reg: '', price: '', note: 'zweimotorig' },
        { type: 'Piper PA-34 Seneca II', reg: '', price: '', note: 'zweimotorig' },
        { type: 'Pilatus P3', reg: '', price: '', note: '' },
        { type: 'Pilatus PC-7', reg: '', price: '', note: '' }
      ],
      prices: [],
      terms: 'Keine Preise veröffentlicht.',
      source: [['https://www.avilu.ch/categoria_portfolio/flotta/', 'Flotta'], ['https://luganoairport.ch/partners/flight-school/', 'Lugano Airport: Flight School']]
    },
    {
      id: 'simplonair', name: 'Simplon Air GmbH', icao: ['LSZA'], kind: 'Helikopter',
      web: 'https://www.simplonair-helicopters.ch/', phone: '+41 79 329 99 83', email: 'simplonhelischool@gmail.com',
      offers: ['Helikopterausbildung'],
      fleet: [
        { type: 'Robinson R22', reg: '', price: '', note: '' }, { type: 'Robinson R44', reg: '', price: '', note: '' },
        { type: 'Bell 407', reg: '', price: '', note: '' }, { type: 'MD 900', reg: '', price: '', note: '' }, { type: 'Aérospatiale Lama SA 315 B', reg: '', price: '', note: '' }
      ],
      prices: [],
      terms: 'Keine Preise veröffentlicht.',
      source: [['https://luganoairport.ch/partners/flight-school/', 'Lugano Airport: Flight School']]
    },
    {
      id: 'mountainflyers', name: 'Mountainflyers (Mountain Flyers 80 Ltd.)', icao: ['LSZB', 'LSZG'], kind: 'Helikopter',
      web: '', phone: '+41 31 819 60 30', email: 'info@mountainflyers.ch',
      offers: ['Helikopterausbildung'],
      fleet: [
        { type: 'Robinson R22 Beta II', reg: '', price: '', note: '' }, { type: 'Robinson R44 Raven II', reg: '', price: '', note: '' },
        { type: 'Bell 505 Jet Ranger X', reg: '', price: '', note: '' }, { type: 'Bell 407 GXi', reg: '', price: '', note: '' },
        { type: 'Airbus H125 (AS350B3e)', reg: '', price: '', note: '' }
      ],
      prices: [],
      terms: 'Die Schulungsbroschüre nennt keine Preise.',
      source: [['https://bea-messe.ch/events-safe-url/rails/active_storage/blobs/proxy/eyJfcmFpbHMiOnsiZGF0YSI6NDUzNjA2LCJwdXIiOiJibG9iX2lkIn19--fcb7f2967392b152b3d852f694d175730932c092/LEARN_TO_FLY_Schulungsbrosch%C3%BCre.pdf', 'Schulungsbroschüre «Learn to fly»']]
    }
  ]
};
