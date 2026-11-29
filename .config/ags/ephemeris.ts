// Heliocentric positions of the eight planets for any date, computed locally.
//
// Source: JPL "Approximate Positions of the Planets" (Standish), Table 1,
// Keplerian elements at J2000 plus linear rates per Julian century, valid
// 1800-2050. Accuracy is a few arcminutes for the inner planets and well under
// a degree for the outer ones: far finer than anything visible on screen.
//
// Pure module (no GTK/GLib imports) so it can be run and checked outside AGS.

const DEG = Math.PI / 180

export type Vec3 = [number, number, number]

// Basis of a plane with unit normal n: e1 is the ecliptic x axis projected onto
// the plane, e2 = n x e1 (so angles run anticlockwise seen from n's side).
export function planeBasis(n: Vec3): { e1: Vec3, e2: Vec3 } {
  const d = n[0]
  const p: Vec3 = [1 - d * n[0], -d * n[1], -d * n[2]]
  const len = Math.hypot(...p)
  const e1: Vec3 = [p[0] / len, p[1] / len, p[2] / len]
  return { e1, e2: [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]] }
}

interface Elements {
  id: string
  name: string
  periodYears: number
  // [value at J2000, change per Julian century]
  a: [number, number]      // semi-major axis, AU
  e: [number, number]      // eccentricity
  I: [number, number]      // inclination, deg
  L: [number, number]      // mean longitude, deg
  peri: [number, number]   // longitude of perihelion, deg
  node: [number, number]   // longitude of ascending node, deg
}

const ELEMENTS: Elements[] = [
  { id: "mercury", name: "Mercury", periodYears: 0.2408,
    a: [0.38709927, 0.00000037], e: [0.20563593, 0.00001906], I: [7.00497902, -0.00594749],
    L: [252.25032350, 149472.67411175], peri: [77.45779628, 0.16047689], node: [48.33076593, -0.12534081] },
  { id: "venus", name: "Venus", periodYears: 0.6152,
    a: [0.72333566, 0.00000390], e: [0.00677672, -0.00004107], I: [3.39467605, -0.00078890],
    L: [181.97909950, 58517.81538729], peri: [131.60246718, 0.00268329], node: [76.67984255, -0.27769418] },
  // Earth-Moon barycentre, which is within 4700 km of Earth's centre.
  { id: "earth", name: "Earth", periodYears: 1.0,
    a: [1.00000261, 0.00000562], e: [0.01671123, -0.00004392], I: [-0.00001531, -0.01294668],
    L: [100.46457166, 35999.37244981], peri: [102.93768193, 0.32327364], node: [0.0, 0.0] },
  { id: "mars", name: "Mars", periodYears: 1.8808,
    a: [1.52371034, 0.00001847], e: [0.09339410, 0.00007882], I: [1.84969142, -0.00813131],
    L: [-4.55343205, 19140.30268499], peri: [-23.94362959, 0.44441088], node: [49.55953891, -0.29257343] },
  { id: "jupiter", name: "Jupiter", periodYears: 11.862,
    a: [5.20288700, -0.00011607], e: [0.04838624, -0.00013253], I: [1.30439695, -0.00183714],
    L: [34.39644051, 3034.74612775], peri: [14.72847983, 0.21252668], node: [100.47390909, 0.20469106] },
  { id: "saturn", name: "Saturn", periodYears: 29.457,
    a: [9.53667594, -0.00125060], e: [0.05386179, -0.00050991], I: [2.48599187, 0.00193609],
    L: [49.95424423, 1222.49362201], peri: [92.59887831, -0.41897216], node: [113.66242448, -0.28867794] },
  { id: "uranus", name: "Uranus", periodYears: 84.011,
    a: [19.18916464, -0.00196176], e: [0.04725744, -0.00004397], I: [0.77263783, -0.00242939],
    L: [313.23810451, 428.48202785], peri: [170.95427630, 0.40805281], node: [74.01692503, 0.04240589] },
  { id: "neptune", name: "Neptune", periodYears: 164.79,
    a: [30.06992276, 0.00026291], e: [0.00859048, 0.00005105], I: [1.77004347, 0.00035372],
    L: [-55.12002969, 218.45945325], peri: [44.96476227, -0.32241464], node: [131.78422574, -0.00508664] },
]

export interface PlanetState {
  id: string
  name: string
  kind: "planet" | "dwarf"
  /** Semi-major axis, AU: the order bodies are drawn in, innermost first. */
  orbitAU: number
  periodYears: number
  /** Heliocentric ecliptic longitude, degrees 0-360 (0 = March equinox direction). */
  lon: number
  /** Distance from the Sun, AU. */
  sunDist: number
  /** Distance from Earth, AU (0 for Earth itself). */
  earthDist: number
  /** Heliocentric ecliptic J2000 position, AU. */
  x: number
  y: number
  z: number
}

/** One-way light travel time for a distance in AU, in minutes. */
export const LIGHT_MINUTES_PER_AU = 8.316746

function julianCenturies(date: Date): number {
  const jd = date.getTime() / 86400000 + 2440587.5
  return (jd - 2451545.0) / 36525
}

// Solve Kepler's equation M = E - e sin E for E (radians).
function eccentricAnomaly(M: number, e: number): number {
  let E = M + e * Math.sin(M)
  for (let i = 0; i < 12; i++) {
    const dE = (M - (E - e * Math.sin(E))) / (1 - e * Math.cos(E))
    E += dE
    if (Math.abs(dE) < 1e-10) break
  }
  return E
}

// Point on an orbit at eccentric anomaly E (radians), heliocentric ecliptic.
function orbitPoint(a: number, e: number, Ideg: number, nodeDeg: number, wDeg: number, E: number): Vec3 {
  // Position in the orbital plane, x toward perihelion.
  const xp = a * (Math.cos(E) - e)
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E)

  const w = wDeg * DEG, node = nodeDeg * DEG, I = Ideg * DEG
  const cw = Math.cos(w), sw = Math.sin(w)
  const cn = Math.cos(node), sn = Math.sin(node)
  const ci = Math.cos(I), si = Math.sin(I)
  return [
    (cw * cn - sw * sn * ci) * xp + (-sw * cn - cw * sn * ci) * yp,
    (cw * sn + sw * cn * ci) * xp + (-sw * sn + cw * cn * ci) * yp,
    (sw * si) * xp + (cw * si) * yp,
  ]
}

// Position from classical elements (angles in degrees), heliocentric ecliptic.
function keplerPosition(a: number, e: number, Ideg: number, nodeDeg: number, wDeg: number, Mdeg: number): Vec3 {
  const M = (((Mdeg % 360) + 540) % 360 - 180) * DEG   // -180..180
  return orbitPoint(a, e, Ideg, nodeDeg, wDeg, eccentricAnomaly(M, e))
}

type Orbit = [a: number, e: number, I: number, node: number, w: number, M: number]

function planetOrbit(el: Elements, T: number): Orbit {
  const at = (v: [number, number]) => v[0] + v[1] * T
  const node = at(el.node), peri = at(el.peri)
  return [at(el.a), at(el.e), at(el.I), node, peri - node, at(el.L) - peri]
}

function position(el: Elements, T: number): Vec3 {
  return keplerPosition(...planetOrbit(el, T))
}

// ── Dwarf planets ───────────────────────────────────────────────────────────
//
// Osculating ecliptic J2000 elements at SMALL_BODY_EPOCH_JD from JPL Horizons
// (scripts/gen-small-bodies.mjs), propagated as a fixed two-body orbit. Ceres
// uses heliocentric elements, the trans-Neptunian ones barycentric (which hold
// far better that far out). Checked against Horizons from -8 to +4 years:
// worst drift 0.05 degrees.

export const SMALL_BODY_EPOCH_JD = 2461366.5   // 2026-11-22 00:00 TDB

interface SmallBody {
  id: string
  name: string
  radiusKm: number
  periodYears: number
  a: number; e: number; i: number; node: number; w: number
  M0: number   // mean anomaly at the epoch, deg
  n: number    // mean motion, deg/day
}

const DWARFS: SmallBody[] = [
  { id: "ceres", name: "Ceres", radiusKm: 469.7, periodYears: 4.60, a: 2.766387, e: 0.0798416, i: 10.58670, node: 80.24831, w: 73.11379, M0: 310.17403, n: 2.14207469e-1 },
  { id: "pluto", name: "Pluto", radiusKm: 1188.3, periodYears: 247.95, a: 39.484507, e: 0.2468674, i: 16.91364, node: 110.09526, w: 114.29990, M0: 53.83029, n: 3.97516512e-3 },
  { id: "haumea", name: "Haumea", radiusKm: 780, periodYears: 282.79, a: 43.102389, e: 0.1950263, i: 28.20483, node: 121.94640, w: 239.94737, M0: 224.65811, n: 3.48532466e-3 },
  { id: "makemake", name: "Makemake", radiusKm: 715, periodYears: 306.70, a: 45.498630, e: 0.1603881, i: 29.00209, node: 79.44143, w: 296.06528, M0: 171.67315, n: 3.21364404e-3 },
  { id: "eris", name: "Eris", radiusKm: 1163, periodYears: 558.34, a: 67.835109, e: 0.4384311, i: 43.99297, node: 35.97647, w: 151.22114, M0: 211.18095, n: 1.76527943e-3 },
]

const toJD = (date: Date) => date.getTime() / 86400000 + 2440587.5

/** Where every planet and dwarf planet is at `date` (default: now), innermost orbit first. */
export function solarSystem(date: Date = new Date()): PlanetState[] {
  const T = julianCenturies(date)
  const dt = toJD(date) - SMALL_BODY_EPOCH_JD
  const bodies: { id: string, name: string, kind: PlanetState["kind"], orbitAU: number, periodYears: number, pos: [number, number, number] }[] = [
    ...ELEMENTS.map(el => ({
      id: el.id, name: el.name, kind: "planet" as const,
      orbitAU: el.a[0] + el.a[1] * T, periodYears: el.periodYears, pos: position(el, T),
    })),
    ...DWARFS.map(d => ({
      id: d.id, name: d.name, kind: "dwarf" as const, orbitAU: d.a, periodYears: d.periodYears,
      pos: keplerPosition(d.a, d.e, d.i, d.node, d.w, d.M0 + d.n * dt),
    })),
  ].sort((p, q) => p.orbitAU - q.orbitAU)
  const earth = bodies.find(b => b.id === "earth")!.pos
  return bodies.map(({ pos: [x, y, z], ...b }) => ({
    ...b,
    lon: (Math.atan2(y, x) / DEG + 360) % 360,
    sunDist: Math.hypot(x, y, z),
    earthDist: Math.hypot(x - earth[0], y - earth[1], z - earth[2]),
    x, y, z,
  }))
}

function orbitOf(id: string, date: Date): Orbit | null {
  const el = ELEMENTS.find(e => e.id === id)
  if (el) return planetOrbit(el, julianCenturies(date))
  const d = DWARFS.find(b => b.id === id)
  if (d) return [d.a, d.e, d.i, d.node, d.w, d.M0 + d.n * (toJD(date) - SMALL_BODY_EPOCH_JD)]
  return null
}

/**
 * The whole orbit of a planet or dwarf planet as `n` points (heliocentric
 * ecliptic, AU), evenly spaced in eccentric anomaly so the far end of a long
 * ellipse is not starved of points. Empty for unknown ids.
 */
export function orbitPath(id: string, date: Date = new Date(), n = 192): Vec3[] {
  const o = orbitOf(id, date)
  if (!o) return []
  const [a, e, I, node, w] = o
  return Array.from({ length: n }, (_, k) => orbitPoint(a, e, I, node, w, 2 * Math.PI * k / n))
}

/** Farthest point of an orbit from the Sun (aphelion), AU. */
export function aphelion(id: string, date: Date = new Date()): number {
  const o = orbitOf(id, date)
  return o ? o[0] * (1 + o[1]) : 0
}

// ── Spacecraft ──────────────────────────────────────────────────────────────
//
// Probes coasting out of the solar system, extrapolated in a straight line from
// their Horizons state at SMALL_BODY_EPOCH_JD. At 60-170 AU the Sun barely bends
// their paths: 0.006 degrees off after four years.

const CRAFT = [
  { id: "voyager1", name: "Voyager 1", launched: 1977, r: [-32.225180, -137.233380, 99.290503], v: [-1.19516685e-3, -7.86122467e-3, 5.67813561e-3] },
  { id: "voyager2", name: "Voyager 2", launched: 1977, r: [40.016511, -105.744859, -90.043172], v: [2.42767003e-3, -5.39440035e-3, -6.53553746e-3] },
  { id: "newhorizons", name: "New Horizons", launched: 2006, r: [21.006552, -62.650861, 2.305278], v: [3.06456898e-3, -7.21032006e-3, 2.83748826e-4] },
]

const KM_PER_AU = 149597870.7

export interface CraftState {
  id: string
  name: string
  launched: number
  /** Heliocentric ecliptic position, AU. */
  pos: Vec3
  /** Heliocentric ecliptic longitude, degrees 0-360. */
  lon: number
  /** Ecliptic latitude, degrees: how far above (+) or below (-) the planets' plane. */
  lat: number
  sunDist: number
  earthDist: number
  /** Speed relative to the Sun, km/s. */
  speedKmS: number
}

/** The deep-space probes at `date` (default: now). */
export function spacecraft(date: Date = new Date()): CraftState[] {
  const dt = toJD(date) - SMALL_BODY_EPOCH_JD
  const earth = solarSystem(date).find(b => b.id === "earth")!
  return CRAFT.map(c => {
    const [x, y, z] = c.r.map((r, i) => r + c.v[i] * dt)
    const sunDist = Math.hypot(x, y, z)
    return {
      id: c.id, name: c.name, launched: c.launched, pos: [x, y, z],
      lon: (Math.atan2(y, x) / DEG + 360) % 360,
      lat: Math.asin(z / sunDist) / DEG,
      sunDist,
      earthDist: Math.hypot(x - earth.x, y - earth.y, z - earth.z),
      speedKmS: Math.hypot(...c.v) * KM_PER_AU / 86400,
    }
  })
}

// ── Moons ───────────────────────────────────────────────────────────────────
//
// Each moon is modelled as a circular orbit: its angle within its own orbital
// plane at a reference epoch (from JPL Horizons, see scripts/gen-moon-epochs.mjs)
// advanced by its sidereal period. Checked against Horizons 40 days, 400 days
// and 8 years from the epoch: within 1 degree for most, worst case ~7 degrees
// (Mimas, Titan, Iapetus, whose orbits are eccentric or resonantly perturbed).
//
// Angles are measured anticlockwise from the projection of the ecliptic x axis
// onto the orbit plane, looking down on it from its ecliptic-north side (`pole`). dir = -1 marks moons
// that go round clockwise from that side (Triton, the Uranian moons because of
// Uranus's 98 degree tilt, and Pluto's because of its 120 degree tilt).

interface MoonDef {
  id: string
  name: string
  planet: string
  orbitKm: number
  periodDays: number
  radiusKm: number
  angle0: number
  dir: 1 | -1
  /** Unit normal of the orbit plane, on its ecliptic-north side. */
  pole: Vec3
}

export const MOON_EPOCH_JD = 2461366.5   // 2026-11-22 00:00 TDB

const MOONS: MoonDef[] = [
  { id: "phobos", name: "Phobos", planet: "mars", orbitKm: 9376, periodDays: 0.31891023, radiusKm: 11.1, angle0: 284.52, dir: 1, pole: [0.43004, -0.05017, 0.90142] },
  { id: "deimos", name: "Deimos", planet: "mars", orbitKm: 23463, periodDays: 1.2624407, radiusKm: 6.2, angle0: 217.27, dir: 1, pole: [0.40411, -0.05954, 0.91277] },
  { id: "io", name: "Io", planet: "jupiter", orbitKm: 421800, periodDays: 1.769137786, radiusKm: 1821.6, angle0: 224.58, dir: 1, pole: [-0.01435, -0.03619, 0.99924] },
  { id: "europa", name: "Europa", planet: "jupiter", orbitKm: 671100, periodDays: 3.551181041, radiusKm: 1560.8, angle0: 103.68, dir: 1, pole: [-0.02004, -0.02997, 0.99935] },
  { id: "ganymede", name: "Ganymede", planet: "jupiter", orbitKm: 1070400, periodDays: 7.15455296, radiusKm: 2634.1, angle0: 134.56, dir: 1, pole: [-0.01463, -0.03820, 0.99916] },
  { id: "callisto", name: "Callisto", planet: "jupiter", orbitKm: 1882700, periodDays: 16.6890184, radiusKm: 2410.3, angle0: 258.71, dir: 1, pole: [-0.01344, -0.03130, 0.99942] },
  { id: "mimas", name: "Mimas", planet: "saturn", orbitKm: 185539, periodDays: 0.942421813, radiusKm: 198.2, angle0: 89.90, dir: 1, pole: [0.07283, 0.48436, 0.87183] },
  { id: "enceladus", name: "Enceladus", planet: "saturn", orbitKm: 238042, periodDays: 1.370217855, radiusKm: 252.1, angle0: 253.56, dir: 1, pole: [0.08539, 0.46233, 0.88259] },
  { id: "tethys", name: "Tethys", planet: "saturn", orbitKm: 294672, periodDays: 1.88780216, radiusKm: 531.1, angle0: 180.75, dir: 1, pole: [0.06797, 0.46951, 0.88031] },
  { id: "dione", name: "Dione", planet: "saturn", orbitKm: 377415, periodDays: 2.736914742, radiusKm: 561.4, angle0: 138.23, dir: 1, pole: [0.08520, 0.46208, 0.88273] },
  { id: "rhea", name: "Rhea", planet: "saturn", orbitKm: 527068, periodDays: 4.517500436, radiusKm: 763.8, angle0: 218.65, dir: 1, pole: [0.08261, 0.46650, 0.88066] },
  { id: "titan", name: "Titan", planet: "saturn", orbitKm: 1221870, periodDays: 15.94542068, radiusKm: 2574.7, angle0: 120.56, dir: 1, pole: [0.08807, 0.45650, 0.88535] },
  { id: "iapetus", name: "Iapetus", planet: "saturn", orbitKm: 3560820, periodDays: 79.3301825, radiusKm: 734.5, angle0: 150.37, dir: 1, pole: [0.19206, 0.21988, 0.95643] },
  { id: "miranda", name: "Miranda", planet: "uranus", orbitKm: 129900, periodDays: 1.413479, radiusKm: 235.8, angle0: 49.86, dir: -1, pole: [-0.28667, -0.94831, 0.13611] },
  { id: "ariel", name: "Ariel", planet: "uranus", orbitKm: 190900, periodDays: 2.520379, radiusKm: 578.9, angle0: 39.98, dir: -1, pole: [-0.21167, -0.96807, 0.13431] },
  { id: "umbriel", name: "Umbriel", planet: "uranus", orbitKm: 266000, periodDays: 4.144177, radiusKm: 584.7, angle0: 309.35, dir: -1, pole: [-0.21067, -0.96830, 0.13424] },
  { id: "titania", name: "Titania", planet: "uranus", orbitKm: 436300, periodDays: 8.705872, radiusKm: 788.9, angle0: 208.61, dir: -1, pole: [-0.21203, -0.96789, 0.13506] },
  { id: "oberon", name: "Oberon", planet: "uranus", orbitKm: 583500, periodDays: 13.463239, radiusKm: 761.4, angle0: 8.96, dir: -1, pole: [-0.21087, -0.96779, 0.13754] },
  { id: "triton", name: "Triton", planet: "neptune", orbitKm: 354759, periodDays: 5.876854, radiusKm: 1353.4, angle0: 51.93, dir: -1, pole: [0.52807, -0.56833, 0.63099] },
  // Dwarf planets (within 4 degrees). Haumea's and Makemake's moons are not in Horizons.
  { id: "charon", name: "Charon", planet: "pluto", orbitKm: 19591, periodDays: 6.3872304, radiusKm: 606, angle0: 357.07, dir: -1, pole: [0.67807, -0.62367, 0.38893] },
  { id: "styx", name: "Styx", planet: "pluto", orbitKm: 42656, periodDays: 20.16155, radiusKm: 5, angle0: 309.44, dir: -1, pole: [0.67852, -0.62362, 0.38822] },
  { id: "nix", name: "Nix", planet: "pluto", orbitKm: 48694, periodDays: 24.85463, radiusKm: 19.3, angle0: 36.14, dir: -1, pole: [0.67811, -0.62381, 0.38863] },
  { id: "kerberos", name: "Kerberos", planet: "pluto", orbitKm: 57783, periodDays: 32.16756, radiusKm: 6, angle0: 163.06, dir: -1, pole: [0.67469, -0.62269, 0.39630] },
  { id: "hydra", name: "Hydra", planet: "pluto", orbitKm: 64738, periodDays: 38.20177, radiusKm: 19, angle0: 280.35, dir: -1, pole: [0.68097, -0.62309, 0.38475] },
  { id: "dysnomia", name: "Dysnomia", planet: "eris", orbitKm: 37273, periodDays: 15.785899, radiusKm: 307.5, angle0: 128.97, dir: 1, pole: [0.57602, 0.66492, 0.47548] },
]

export interface MoonState {
  id: string
  name: string
  /** Angle round the planet within the orbit plane, degrees 0-360. */
  angle: number
  /** Position relative to the planet, ecliptic frame, km. */
  pos: Vec3
  /** Orbit plane basis: pos = orbitKm * (cos(angle) e1 + sin(angle) e2). */
  e1: Vec3
  e2: Vec3
  /** Mean distance from the planet's centre, km. */
  orbitKm: number
  periodDays: number
  radiusKm: number
  /** True when the moon goes round clockwise in this view. */
  clockwise: boolean
}

// Geocentric ecliptic longitude of Earth's Moon from the main terms of the
// lunar series; good to about 0.3 degrees.
function lunarLongitude(jd: number): number {
  const d = jd - 2451545.0
  const L = 218.316 + 13.176396 * d          // mean longitude
  const M = (134.963 + 13.064993 * d) * DEG  // Moon's mean anomaly
  const Ms = (357.529 + 0.98560028 * d) * DEG // Sun's mean anomaly
  const D = (297.850 + 12.190749 * d) * DEG  // mean elongation
  const F = (93.272 + 13.229350 * d) * DEG   // argument of latitude
  const lon = L
    + 6.289 * Math.sin(M)
    + 1.274 * Math.sin(2 * D - M)
    + 0.658 * Math.sin(2 * D)
    + 0.214 * Math.sin(2 * M)
    - 0.186 * Math.sin(Ms)
    - 0.114 * Math.sin(2 * F)
  return (lon % 360 + 360) % 360
}

/** The major moons of a planet at `date` (default: now), innermost first. */
export function moonsOf(planetId: string, date: Date = new Date()): MoonState[] {
  const jd = toJD(date)
  const place = (id: string, name: string, angle: number, orbitKm: number, periodDays: number,
                 radiusKm: number, clockwise: boolean, pole: Vec3): MoonState => {
    const { e1, e2 } = planeBasis(pole)
    const c = Math.cos(angle * DEG), s = Math.sin(angle * DEG)
    const pos: Vec3 = [0, 1, 2].map(i => orbitKm * (c * e1[i] + s * e2[i])) as Vec3
    return { id, name, angle, pos, e1, e2, orbitKm, periodDays, radiusKm, clockwise }
  }
  // Earth's Moon is drawn in the ecliptic; its real orbit is tilted 5 degrees to it.
  if (planetId === "earth") return [place("moon", "Moon", lunarLongitude(jd), 384400, 27.321661, 1737.4, false, [0, 0, 1])]
  return MOONS.filter(m => m.planet === planetId).map(m => place(
    m.id, m.name,
    ((m.angle0 + m.dir * 360 * (jd - MOON_EPOCH_JD) / m.periodDays) % 360 + 360) % 360,
    m.orbitKm, m.periodDays, m.radiusKm, m.dir < 0, m.pole,
  ))
}
