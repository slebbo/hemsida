// Alla texter. Nytt språk: lägg till ett block med samma nycklar, knapparna skapas av sig själva.
export const DEFAULT_LANG = 'sv';

export const TEXTS = {
  sv: {
    'lang.name': 'svenska',
    'lang.locale': 'sv-SE',
    'lang.label': 'språk',

    'stats.alt': 'Höjd över marken',
    'stats.km': 'Åkt sträcka',
    'stats.online': 'Inne just nu',
    'stats.connecting': 'ansluter …',
    'online': '{n} online',

    'menu.info': 'Om sidan',
    'menu.mine': 'Mina gubbar',
    'menu.camera': 'Kamera',
    'menu.settings': 'Inställningar',

    'cam.back': 'bakåt',
    'cam.follow': 'följ',
    'cam.tilted': 'snett ovanifrån',
    'cam.bird': 'fågel',
    'cam.first': 'first-person',
    'cam.globe': 'glob',
    'cam.reset': 'återställ vinkeln',

    'mine.name': 'gubbe {id}',

    'set.width': 'spårets bredd',
    'set.volume': 'spårets tjocklek',
    'set.gps': 'starta från gps',
    'set.nogps': 'ingen gps',

    'steer.left': 'Håll in för att svänga vänster (← / A)',
    'steer.up': 'Håll in för att stiga (mellanslag)',
    'steer.right': 'Håll in för att svänga höger (→ / D)',

    'info.close': 'Stäng',
    'info.title': 'En levande glob som vi delar på',
    'info.intro': 'Sidan är jorden som grått trådnät mot svart, utan kartor eller etiketter. Alla som besöker den blir en gubbe som åker runt.',
    'info.start.h': 'Du börjar ungefär där du är',
    'info.start.p': 'Platsen kommer från din IP-adress, eller från gps om du vill. IP-adressen avgör också din färg, din riktning och exakt var du startar.',
    'info.move.h': 'Du är alltid på väg',
    'info.move.p': 'Du åker i ungefär 1\u00a0670\u00a0km/h, ett varv runt jorden på 24 timmar, och lämnar ett färgat spår efter dig.',
    'info.steer.h': 'Du styr',
    'info.steer.p': 'Håll in en knapp för att stiga, upp till 51\u00a0880\u00a0meter. Släpper du faller du med riktig gravitation. Du kan också svänga åt vänster och höger.',
    'info.watch.h': 'Spåret växer bara när du tittar',
    'info.watch.p': 'Byter du flik eller stänger sidan så stannar du. När du kommer tillbaka fortsätter du där du var.',
    'info.others.h': 'Du är inte ensam',
    'info.others.p': 'Du ser andra besökare åka runt i realtid, och spåren som folk har lämnat efter sig.',
    'info.many.h': 'Du kan ha flera gubbar',
    'info.many.p': 'Webbläsaren får en gubbe för varje nätverk du besöker sidan från, och du kan byta mellan dem.',
    'info.outro': 'En stillsam, gemensam teckning av jorden, gjord av människor som bara är inne på sidan.',
  },

  en: {
    'lang.name': 'English',
    'lang.locale': 'en-GB',
    'lang.label': 'language',

    'stats.alt': 'Height above ground',
    'stats.km': 'Distance travelled',
    'stats.online': 'Here right now',
    'stats.connecting': 'connecting …',
    'online': '{n} online',

    'menu.info': 'About',
    'menu.mine': 'My travellers',
    'menu.camera': 'Camera',
    'menu.settings': 'Settings',

    'cam.back': 'look back',
    'cam.follow': 'follow',
    'cam.tilted': 'from above, tilted',
    'cam.bird': 'bird’s eye',
    'cam.first': 'first person',
    'cam.globe': 'globe',
    'cam.reset': 'reset angle',

    'mine.name': 'traveller {id}',

    'set.width': 'trail width',
    'set.volume': 'trail thickness',
    'set.gps': 'start from GPS',
    'set.nogps': 'no GPS',

    'steer.left': 'Hold to turn left (← / A)',
    'steer.up': 'Hold to climb (space)',
    'steer.right': 'Hold to turn right (→ / D)',

    'info.close': 'Close',
    'info.title': 'A shared, living globe',
    'info.intro': 'This site is a grey wireframe Earth on a black background, with no maps or labels. Every visitor becomes a traveller on it.',
    'info.start.h': 'You start roughly where you are',
    'info.start.p': 'Your position comes from your IP address, or from GPS if you choose. Your IP also decides your colour, direction and exact starting point.',
    'info.move.h': 'You’re always moving',
    'info.move.p': 'You travel at about 1,670 km/h, one lap around the Earth in 24 hours, and leave a coloured trail behind you.',
    'info.steer.h': 'You can steer',
    'info.steer.p': 'Hold a button to climb, up to 51,880 metres. Let go and you fall with real gravity. You can also turn left and right.',
    'info.watch.h': 'Your trail only grows while you’re watching',
    'info.watch.p': 'Switch tabs or close the page and you stop. Come back and you continue where you left off.',
    'info.others.h': 'You’re not alone',
    'info.others.p': 'You see other visitors moving in real time, along with the trails people have left behind.',
    'info.many.h': 'You can have several travellers',
    'info.many.p': 'Your browser gets one traveller for each network you visit from, and you can switch between them.',
    'info.outro': 'A quiet, collective drawing of the Earth, made by people simply being on the page.',
  },
};
