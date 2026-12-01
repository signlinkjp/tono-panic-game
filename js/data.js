/* TONO PANIC!! — game data.
 * Everything that designers tune lives here: treasures, timings, stage layout.
 * Adding a stage only means adding an entry to DATA.stages. */
window.DATA = {
  version: '0.1.0',
  title: 'TONO PANIC!!',
  subtitle: 'とのパニック',

  // ---- match ----
  roundSeconds: 90,
  countdownSeconds: 3,

  // ---- movement (normalised stage units: 0..1 of the lane length) ----
  moveSpeed: 0.32,        // lane fractions per second
  pickupAt: 0.30,         // treasure row (y of the lane)
  exitAt: 0.93,           // exit / start row
  carryDepositDelay: 0.35,

  // ---- lord timing ----
  graceBase: 470,         // ms to release after the lord turns (alert 0)
  graceStep: 62,          // ms removed per alert level
  graceMin: 300,
  turnFaceMs: 170,        // half of the turn animation, judgement lands at the end
  faceMin: 1100,          // ms the lord keeps facing the players
  faceMax: 2100,
  chantGapMin: 300,       // ms between chant syllables
  chantGapMax: 520,
  turnAfterMin: 3,        // the turn comes after at least this many syllables
  turnAfterMax: 9,
  resumeGapMin: 700,      // pause before the next chant starts
  resumeGapMax: 1300,

  // ---- rules ----
  catchesToEliminate: 2,
  hideForMs: 900,
  restockMs: 900,
  restockMode: 'rotate',  // 'rotate' = the lord puts out another treasure, 'same' = the same one revives

  // ---- treasures (data-driven; points and danger tier) ----
  treasures: [
    { id: 'koban',   points: 100,  tier: 0, scale: 0.78 },
    { id: 'dango',   points: 150,  tier: 0, scale: 0.86 },
    { id: 'scroll',  points: 250,  tier: 0, scale: 0.9 },
    { id: 'vase',    points: 350,  tier: 1, scale: 0.94 },
    { id: 'magatama',points: 500,  tier: 1, scale: 0.82 },
    { id: 'fan',     points: 600,  tier: 1, scale: 0.9 },
    { id: 'maneki',  points: 750,  tier: 2, scale: 0.94 },
    { id: 'crown',   points: 1000, tier: 2, scale: 0.9 },
    { id: 'dragon',  points: 1500, tier: 3, scale: 1.0 }
  ],

  players: [
    { id: 'p1', color: 'black', hex: '#2b2b33', accent: '#ffd76a' },
    { id: 'p2', color: 'red',   hex: '#d8402f', accent: '#ffe08a' },
    { id: 'p3', color: 'blue',  hex: '#2a5fd0', accent: '#ffe08a' },
    { id: 'p4', color: 'green', hex: '#2f8a4a', accent: '#ffe08a' }
  ],

  // ---- stage: data structure so 桜の間 / 月夜の間 / からくりの間 can be added later ----
  stages: [
    {
      id: 'golden-hall',
      name: { ja: '黄金の大広間', en: 'Golden Great Hall' },
      bg: { wide: 'assets/img/bg-hall-wide.webp', tall: 'assets/img/bg-hall-tall.webp' },
      // geometry depends on the background crop, so each orientation keeps the
      // lord's feet on the tatami and the treasures in front of him
      lord: { x: 0.5, y: 0.32, facingWall: true },
      exit: { y: 0.94 },
      startY: 0.9,
      treasureY: 0.42,
      layout: {
        portrait: { lordY: 0.315, treasureY: 0.425, exitY: 0.94 },
        landscape: { lordY: 0.45, treasureY: 0.55, exitY: 0.945 }
      },
      // lane x positions per player count (fractions of the stage width)
      lanes: {
        1: [0.5],
        2: [0.28, 0.72],
        3: [0.19, 0.5, 0.81],
        4: [0.135, 0.385, 0.615, 0.865]
      },
      props: { exitLabel: true }
    }
  ],

  defaultStage: 'golden-hall'
};
