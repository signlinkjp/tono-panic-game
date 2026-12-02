/* NIN×2 — game data (v0.4.3).
 * Everything a designer tunes lives here: the three stages, their warden, the route
 * geometry, the sleep/telegraph timings and the things worth stealing.
 *
 * Geometry is expressed in fractions of the stage box (0..1): x across, y down. The
 * warden's topReserve leaves space for collectibles; its h is a requested maximum.
 * Routes curve through the lower floor and end in the upper side passages.
 */
window.DATA = {
  version: '0.5.1',
  title: 'NIN×2',
  subtitle: '',

  // ---- match ----
  countdownSeconds: 3,

  // ---- movement (progress along the route, 0..1) ----
  moveSpeed: 1 / 2.7,      // one-way trip takes 2.7 s of holding
  arrive: 0.995,           // p at which the ninja stands in the target zone
  ninjaH: 0.15,            // ninja height as a fraction of the stage height
  ninjaAspect: 0.678,      // ninja sprite width / height

  // ---- the warden's cycle (v0.3.0) ----
  // asleep / turned away: 1.2 s .. 8.0 s, completely random — never longer than 8 s
  sleepMin: 1200,
  sleepMax: 8000,
  // telegraph: 「むくり！／気配！」 — the window in which letting go still saves you
  stirMin: 450,
  stirMax: 750,
  // eyes open: anybody still moving is caught
  alertMin: 800,
  alertMax: 1500,
  wakeCatchStun: 1000,
  restockMs: 2200,
  dangoRestockMs: 1500,

  // ---- rules ----
  catchesToEliminate: 2,
  maxPlayers: 4,

  // Castle uses the same reaction window as the temple while empty-handed
  // and for low-value loot; higher loot shortens both the cue and the sleep gap.
  castleAlert: {
    1: { stir: [550, 700], sleep: [1200, 8000] },
    2: { stir: [400, 550], sleep: [900, 5000] },
    3: { stir: [240, 360], sleep: [650, 2600], firstWake: [650, 1200] }
  },

  // ---- treasures (night castle) ----
  treasures: [
    { id: 'koban',    points: 100,  tier: 1 },
    { id: 'dango',    points: 150,  tier: 1 },
    { id: 'scroll',   points: 250,  tier: 1 },
    { id: 'vase',     points: 350,  tier: 2 },
    { id: 'shuriken', points: 400,  tier: 2 },
    { id: 'magatama', points: 500,  tier: 2 },
    { id: 'fan',      points: 600,  tier: 2 },
    { id: 'maneki',   points: 750,  tier: 3 },
    { id: 'crown',    points: 1000, tier: 3 },
    { id: 'dragon',   points: 1500, tier: 3 }
  ],
  shelfOrder: ['koban', 'dango', 'scroll', 'vase', 'shuriken',
               'magatama', 'fan', 'maneki', 'crown', 'dragon'],

  players: [
    // the reference sheet's four outfits, with the exact colours its pads used
    { id: 'p1', color: 'black', hex: '#303d4a', accent: '#ffd76a' },
    { id: 'p2', color: 'red',   hex: '#ca4740', accent: '#ffe08a' },
    { id: 'p3', color: 'blue',  hex: '#367cc5', accent: '#ffe08a' },
    { id: 'p4', color: 'green', hex: '#398d62', accent: '#ffe08a' }
  ],

  // Where the ninjas stand once they reach the back of the room, per player count.
  // Order matches the lanes: right-inner, left-inner, right-outer, left-outer — so each
  // ninja turns in from its own side and the middle stays clear for the state badge.
  targetXs: {
    1: [0.62],
    2: [0.62, 0.38],
    3: [0.62, 0.38, 0.74],
    4: [0.62, 0.38, 0.74, 0.26]
  },

  // ---------------------------------------------------------------- stages
  stages: [
    {
      id: 'morning-dojo',
      emoji: '🌅',
      accent: '#ffc46b',
      nameKey: 'stageMorning',
      subKey: 'stageMorningSub',
      diffKey: 'diffBeginner',
      bg: 'assets/img/bg-dojo-tall.webp',
      exitY: 0.96,
      seconds: [90],
      defaultSeconds: 90,
      // caught = back to the start, no elimination (beginner training)
      catchRule: 'reset',
      warden: {
        kind: 'kunoichi', x: 0.5, topReserve: 0.115, h: 0.56, aspect: 0.505,
        poses: { away: 'kunoichi-back', stir: 'kunoichi-glance', alert: 'kunoichi-point', happy: 'kunoichi-front' },
        badge: { away: '🙈', stir: '❗', alert: '👀💢' },
        label: { away: 'wAwayKuno', stir: 'wStir', alert: 'wAlert' },
        voice: { stir: 'kuno-stir', alert: 'kuno-turn', clear: 'kuno-clear', start: 'kuno-start' },
        stir: [650, 750], alert: [900, 1300],
        se: 'voice'          // the warden's own voice carries the telegraph
      },
      aim: {
        kind: 'scroll',
        items: [{ x: 0.5, y: 0.08 }],
        restock: 700
      },
      unit: 'clear'
    },
    {
      id: 'noon-temple',
      emoji: '☀️',
      accent: '#8fd06a',
      nameKey: 'stageNoon',
      subKey: 'stageNoonSub',
      diffKey: 'diffMid',
      bg: 'assets/img/bg-temple-tall.webp',
      exitY: 0.96,
      seconds: [60, 90, 120],
      defaultSeconds: 90,
      // caught = back to the start, no elimination — keep stealing dango
      catchRule: 'reset',
      warden: {
        kind: 'monk', x: 0.5, topReserve: 0.115, h: 0.56, aspect: 0.92,
        poses: { away: 'monk-back', stir: 'monk-glare', alert: 'monk-point', happy: 'monk-laugh' },
        badge: { away: '🥁', stir: '❗', alert: '👀💢' },
        label: { away: 'wDrum', stir: 'wStir', alert: 'wAlert' },
        voice: { stir: 'monk-stir', alert: 'monk-turn', clear: 'monk-clear', start: 'monk-start' },
        stir: [550, 700], alert: [800, 1200],
        se: 'mokugyo'        // the wooden fish stops when he looks up
      },
      aim: {
        kind: 'dango',
        itemY: 0.075,
        restock: 1500
      },
      unit: 'dango'
    },
    {
      id: 'night-castle',
      emoji: '🌙',
      accent: '#f2c14e',
      nameKey: 'stageNight',
      subKey: 'stageNightSub',
      diffKey: 'diffAdvanced',
      bg: 'assets/img/bg-night-tall.webp',
      exitY: 0.96,
      seconds: [90],
      defaultSeconds: 90,
      // two catches and you vanish in smoke
      catchRule: 'eliminate',
      warden: {
        kind: 'lord', x: 0.5, topReserve: 0.205, h: 0.56, aspect: 0.709,
        poses: { away: 'lord-sleep', stir: 'lord-stir', alert: 'lord-wake', happy: 'lord-laugh' },
        badge: { away: '💤', stir: '❗', alert: '👀💢' },
        label: { away: 'wSleep', stir: 'wStirLord', alert: 'wAlertLord' },
        voice: { stir: 'yawn', alert: 'wake', clear: 'laugh', start: 'start' },
        stir: [450, 600], alert: [900, 1500],
        se: 'rustle'
      },
      aim: {
        kind: 'shelf',
        rows: [0.055, 0.145],
        cols: [0.13, 0.315, 0.5, 0.685, 0.87],
        order: ['koban', 'dango', 'scroll', 'vase', 'shuriken',
                'magatama', 'fan', 'maneki', 'crown', 'dragon'],
        restock: 2200
      },
      unit: 'points'
    }
  ],

  defaultStage: 'morning-dojo'
};
