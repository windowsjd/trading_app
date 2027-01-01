/**
 * The winner screen's fireworks (19) as numbers and paths; the component only
 * draws and moves them. One shot climbs from the sea, flashes, and opens into
 * two rings of rays whose tips glitter as they sag and go out.
 */
export type Shot = {
  /** Where it bursts and how wide, on the design's 390 × 844 screen. */
  x: number; y: number; r: number;
  /** Seconds after the screen opened. */
  at: number;
  outer: string; inner: string; tips: string;
  /** How far beside its burst it leaves the sea. */
  drift: number;
};

export const SHOTS: readonly Shot[] = [
  { x: 78, y: 198, r: 116, at: 0.2, outer: '#8fd8ff', inner: '#ffffff', tips: '#ffffff', drift: 1 },
  { x: 316, y: 192, r: 124, at: 0.6, outer: '#ffd76a', inner: '#fff3c4', tips: '#ffffff', drift: -1 },
  { x: 196, y: 158, r: 92, at: 1.25, outer: '#6ba5ff', inner: '#e3edff', tips: '#9fe3ff', drift: -12 },
  { x: 48, y: 376, r: 88, at: 1.7, outer: '#ff9fc0', inner: '#ffe0ea', tips: '#ffffff', drift: -8 },
  { x: 346, y: 366, r: 98, at: 2.15, outer: '#8fd8ff', inner: '#6ba5ff', tips: '#ffffff', drift: -5 },
  { x: 112, y: 174, r: 106, at: 2.8, outer: '#ffd76a', inner: '#ffffff', tips: '#fff3c4', drift: -10 },
  { x: 300, y: 244, r: 122, at: 3.3, outer: '#b9a6ff', inner: '#ffffff', tips: '#e6deff', drift: -5 },
  { x: 60, y: 270, r: 108, at: 3.85, outer: '#6ba5ff', inner: '#9fe3ff', tips: '#ffffff', drift: -6 },
  { x: 262, y: 164, r: 98, at: 4.35, outer: '#ff9fc0', inner: '#ffffff', tips: '#ffe0ea', drift: -14 },
  { x: 338, y: 404, r: 74, at: 4.85, outer: '#ffd76a', inner: '#fff3c4', tips: '#ffffff', drift: 5 },
];
/** With Reduced Motion: two shots, open and still, on either side of the crown. */
export const STILL_SHOTS = [0, 1] as const;

/** One shot, in ms: the climb, the opening, the going out; the tips glitter to the very end. */
export const SHOT = { total: 2800, climb: 700, open: 1200, out: 700, sag: 22 } as const;
/** Once all ten have gone up, one about every three seconds. */
const CALM_MS = 3000;

export const shotOf = (n: number) => SHOTS[n % SHOTS.length];
/** How long after shot n − 1 (or after the screen opened) shot n goes up. */
export function waitBefore(n: number): number {
  if (n >= SHOTS.length) return CALM_MS;
  return Math.round((SHOTS[n].at - (n ? SHOTS[n - 1].at : 0)) * 1000);
}

/** What the bursts may cover: from under the league's name down to the winner's sentence, over the sea. */
export type FireworkStage = { width: number; top: number; bottom: number; sea: number };
const DESIGN = { width: 390, top: 61, bottom: 516 } as const;

/** The design's place of a shot on this screen: every burst stays between the two texts at any size. */
export function placeShot(shot: Shot, stage: FireworkStage) {
  const across = stage.width / DESIGN.width, down = Math.max(0.2, (stage.bottom - stage.top) / (DESIGN.bottom - DESIGN.top));
  const scale = Math.min(across, down);
  const x = shot.x * across, y = stage.top + (shot.y - DESIGN.top) * down;
  return { x, y, r: shot.r * scale, sag: SHOT.sag * scale, climb: Math.max(0, stage.sea - y), drift: shot.drift * across };
}

const OUTER_RAYS = 28;
const INNER_RAYS = 18;
/** Where a ray begins once the ring is open, as a share of its length. */
const OPEN_FROM = 0.57;
const TIP_SIZES = [1.8, 2.4, 3.2] as const;

/** The same shower every time it is drawn: a small seeded sequence instead of chance. */
function sequence(seed: number) {
  let state = 9301 + seed * 7919;
  return () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
}

const fixed = (value: number) => Number(value.toFixed(1));

/**
 * The rays of one burst around its own centre (0, 0), bending down at their
 * ends: `whole` from the centre, `open` only their outer part, `tips` a dot at
 * each end of the outer ring. One path per color keeps a burst to a handful of
 * views, however many rays it has.
 */
export function burstPaths(r: number, seed: number) {
  const next = sequence(seed);
  const ring = (count: number, radius: number) => {
    const turn = next() * 0.2;
    return Array.from({ length: count }, (_, index) => {
      const angle = ((index + turn + (next() - 0.5) * 0.3) * 2 * Math.PI) / count;
      const length = radius * (0.91 + next() * 0.09);
      const end = { x: Math.cos(angle) * length, y: Math.sin(angle) * length + radius * 0.08 };
      const bend = { x: end.x * 0.55, y: end.y * 0.55 - radius * 0.09 };
      return { bend, end };
    });
  };
  const mix = (a: number, b: number) => a + (b - a) * OPEN_FROM;
  const whole = (rays: ReturnType<typeof ring>) => rays.map(({ bend, end }) => `M0 0Q${fixed(bend.x)} ${fixed(bend.y)} ${fixed(end.x)} ${fixed(end.y)}`).join('');
  const open = (rays: ReturnType<typeof ring>) => rays.map(({ bend, end }) => {
    const from = { x: mix(mix(0, bend.x), mix(bend.x, end.x)), y: mix(mix(0, bend.y), mix(bend.y, end.y)) };
    return `M${fixed(from.x)} ${fixed(from.y)}Q${fixed(mix(bend.x, end.x))} ${fixed(mix(bend.y, end.y))} ${fixed(end.x)} ${fixed(end.y)}`;
  }).join('');
  const outer = ring(OUTER_RAYS, r), inner = ring(INNER_RAYS, r * 0.58);
  const tips = outer.map(({ end }) => {
    const size = TIP_SIZES[Math.floor(next() * TIP_SIZES.length)];
    return `M${fixed(end.x - size)} ${fixed(end.y)}a${size} ${size} 0 1 0 ${2 * size} 0a${size} ${size} 0 1 0 ${-2 * size} 0`;
  }).join('');
  return {
    /** Half the side of a square that holds the burst, its bend and its glow. */
    half: Math.ceil(r * 1.08 + 6),
    outer: { whole: whole(outer), open: open(outer) }, inner: { whole: whole(inner), open: open(inner) }, tips,
  };
}
