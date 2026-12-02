/* TONO PANIC!! — game data.
 * Everything that designers tune lives here: treasures, timings, stage layout.
 * Adding a stage only means adding an entry to DATA.stages. */
window.DATA = {
  version: '0.2.0',
  title: 'TONO PANIC!!',
  subtitle: 'とのパニック',

  // ---- match ----
  roundSeconds: 90,
  countdownSeconds: 3,

  // ---- movement (normalised stage units: 0..1 of the stage height) ----
  moveSpeed: 0.145,        // stage fractions per second (long trip: exit -> shelf)
  shelfArrive: 0.995,      // p at which a ninja is considered "at the shelf"

  // ---- lord's sleep (he wakes up at random, more often as the alert rises) ----
  sleepMin: 1500,          // ms asleep before he stirs (alert 0)
  sleepMax: 3200,
  sleepStep: 220,          // ms removed from both ends per alert level
  stirBase: 640,           // ms of "むくり" warning before his eyes open
  stirStep: 90,
  stirMin: 300,
  awakeMin: 900,           // ms he stays glaring
  awakeMax: 1700,
  wakeCatchStun: 1000,

  // ---- rules ----
  catchesToEliminate: 2,
  hideForMs: 900,          // kept for the hide animation timing
  restockMs: 2200,

  // ---- treasures (data-driven; points and danger tier) ----
  treasures: [
    { id: 'koban',    points: 100,  tier: 0, scale: 0.82 },
    { id: 'dango',    points: 150,  tier: 0, scale: 0.88 },
    { id: 'scroll',   points: 250,  tier: 0, scale: 0.9 },
    { id: 'vase',     points: 350,  tier: 1, scale: 0.94 },
    { id: 'shuriken', points: 400,  tier: 1, scale: 0.9 },
    { id: 'magatama', points: 500,  tier: 1, scale: 0.85 },
    { id: 'fan',      points: 600,  tier: 1, scale: 0.92 },
    { id: 'maneki',   points: 750,  tier: 2, scale: 0.94 },
    { id: 'crown',    points: 1000, tier: 2, scale: 0.9 },
    { id: 'dragon',   points: 1500, tier: 3, scale: 1.0 }
  ],

  // shelf order: top row then bottom row, left to right
  shelfOrder: ['koban', 'dango', 'scroll', 'vase', 'shuriken',
               'magatama', 'fan', 'maneki', 'crown', 'dragon'],

  players: [
    { id: 'p1', color: 'black', hex: '#2b2b33', accent: '#ffd76a' },
    { id: 'p2', color: 'red',   hex: '#d8402f', accent: '#ffe08a' },
    { id: 'p3', color: 'blue',  hex: '#2a5fd0', accent: '#ffe08a' },
    { id: 'p4', color: 'green', hex: '#2f8a4a', accent: '#ffe08a' }
  ],

  // ---- stage: data structure so other rooms can be added later ----
  stages: [
    {
      id: 'night-bedroom',
      name: { ja: '夜の寝室', en: 'Night Bedchamber' },
      bg: { tall: 'assets/img/bg-night-tall.webp' },
      layout: {
        portrait: {
          exitY: 0.94,          // start / escape row (bottom of the room)
          shelfY: 0.55,         // where a ninja stands at the shelf
          shelfRows: [0.255, 0.345],  // treasure centre rows on the shelf
          shelfCols: [0.22, 0.36, 0.5, 0.64, 0.78],
          lordX: 0.5,
          lordY: 0.765,         // bottom of the futon
          lordH: 0.175          // futon height (stage fraction)
        }
      },
      // lane x positions per player count (fractions of the stage width)
      lanes: {
        1: [0.5],
        2: [0.27, 0.73],
        3: [0.18, 0.5, 0.82],
        4: [0.12, 0.37, 0.63, 0.88]
      }
    }
  ],

  defaultStage: 'night-bedroom'
};
