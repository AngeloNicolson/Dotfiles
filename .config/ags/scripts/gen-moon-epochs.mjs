#!/usr/bin/env node
// Regenerates the MOONS reference table in ephemeris.ts from JPL Horizons.
//
//   node scripts/gen-moon-epochs.mjs [epochJD]
//
// For each moon it fetches the planet-centred state vector at the epoch, takes
// the moon's angle within its own orbital plane (measured from the projection
// of the ecliptic x axis, seen from the plane's ecliptic-north side) and prints
// a table row, with the orbit's pole (unit normal on its ecliptic-north side,
// which with the ecliptic x axis fixes the plane the angle is measured in). It then re-fetches at later dates and reports how far a plain
// circular orbit with the listed sidereal period has drifted from the truth.
// Ids/centres are Horizons SPK ids (Eris = 920136199). Earth's Moon is not here: ephemeris.ts computes it from a lunar series.

const EPOCH = Number(process.argv[2] ?? 2461366.5)   // 2026-11-22 00:00 TDB
const CHECK_OFFSETS = [40, 400, -3000]               // days from epoch

// [horizons id, id, name, planet, planet horizons id, semi-major axis km, sidereal period days, mean radius km]
const MOONS = [
  [401, "phobos", "Phobos", "mars", 499, 9376, 0.31891023, 11.1],
  [402, "deimos", "Deimos", "mars", 499, 23463, 1.2624407, 6.2],
  [501, "io", "Io", "jupiter", 599, 421800, 1.769137786, 1821.6],
  [502, "europa", "Europa", "jupiter", 599, 671100, 3.551181041, 1560.8],
  [503, "ganymede", "Ganymede", "jupiter", 599, 1070400, 7.15455296, 2634.1],
  [504, "callisto", "Callisto", "jupiter", 599, 1882700, 16.6890184, 2410.3],
  [601, "mimas", "Mimas", "saturn", 699, 185539, 0.942421813, 198.2],
  [602, "enceladus", "Enceladus", "saturn", 699, 238042, 1.370217855, 252.1],
  [603, "tethys", "Tethys", "saturn", 699, 294672, 1.887802160, 531.1],
  [604, "dione", "Dione", "saturn", 699, 377415, 2.736914742, 561.4],
  [605, "rhea", "Rhea", "saturn", 699, 527068, 4.517500436, 763.8],
  [606, "titan", "Titan", "saturn", 699, 1221870, 15.94542068, 2574.7],
  [608, "iapetus", "Iapetus", "saturn", 699, 3560820, 79.3301825, 734.5],
  [705, "miranda", "Miranda", "uranus", 799, 129900, 1.413479, 235.8],
  [701, "ariel", "Ariel", "uranus", 799, 190900, 2.520379, 578.9],
  [702, "umbriel", "Umbriel", "uranus", 799, 266000, 4.144177, 584.7],
  [703, "titania", "Titania", "uranus", 799, 436300, 8.705872, 788.9],
  [704, "oberon", "Oberon", "uranus", 799, 583500, 13.463239, 761.4],
  [801, "triton", "Triton", "neptune", 899, 354759, 5.876854, 1353.4],
  // Dwarf planets. Haumea's moons (Hi'iaka, Namaka) and Makemake's are not in Horizons.
  [901, "charon", "Charon", "pluto", 999, 19591, 6.3872304, 606.0],
  [905, "styx", "Styx", "pluto", 999, 42656, 20.16155, 5.0],
  [902, "nix", "Nix", "pluto", 999, 48694, 24.85463, 19.3],
  [904, "kerberos", "Kerberos", "pluto", 999, 57783, 32.16756, 6.0],
  [903, "hydra", "Hydra", "pluto", 999, 64738, 38.20177, 19.0],
  [120136199, "dysnomia", "Dysnomia", "eris", 920136199, 37273, 15.785899, 307.5],
]

// ONLY=pluto,eris limits the run to those planets' moons.
const ONLY = process.env.ONLY?.split(",")

async function state(body, centre, jd) {
  const url = "https://ssd.jpl.nasa.gov/api/horizons.api?format=text" +
    `&COMMAND='${body}'&OBJ_DATA='NO'&MAKE_EPHEM='YES'&EPHEM_TYPE='VECTORS'` +
    `&CENTER='500@${centre}'&REF_PLANE='ECLIPTIC'&OUT_UNITS='KM-S'&VEC_TABLE='2'&TLIST='${jd}'`
  for (let attempt = 0; ; attempt++) {
    const text = await (await fetch(url)).text()
    const m = text.match(/X =\s*(\S+)\s*Y =\s*(\S+)\s*Z =\s*(\S+)\s*VX=\s*(\S+)\s*VY=\s*(\S+)\s*VZ=\s*(\S+)/)
    if (m) return m.slice(1).map(Number)
    if (attempt >= 3) throw new Error(`Horizons gave no vector for ${body} @ ${jd}:\n${text.slice(0, 400)}`)
    await new Promise(r => setTimeout(r, 1500))
  }
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n) }
const wrap = d => ((d % 360) + 540) % 360 - 180

console.log(`export const MOON_EPOCH_JD = ${EPOCH}`)
for (const [hid, id, name, planet, pid, a, period, radius] of MOONS) {
  if (ONLY && !ONLY.includes(planet)) continue
  const s = await state(hid, pid, EPOCH)
  const r = s.slice(0, 3), v = s.slice(3)
  const h = unit(cross(r, v))
  const dir = h[2] >= 0 ? 1 : -1
  const n = h.map(c => c * dir)                       // view from the ecliptic-north side
  const x = [1, 0, 0]
  const e1 = unit(x.map((c, i) => c - dot(x, n) * n[i]))
  const e2 = cross(n, e1)
  const angleOf = p => Math.atan2(dot(p, e2), dot(p, e1)) * 180 / Math.PI
  const angle0 = (angleOf(r) + 360) % 360
  const drift = []
  for (const off of CHECK_OFFSETS) {
    const c = await state(hid, pid, EPOCH + off)
    drift.push(`${off}d: ${wrap(angle0 + dir * 360 * off / period - angleOf(c)).toFixed(1)}`)
  }
  console.log(`  { id: "${id}", name: "${name}", planet: "${planet}", orbitKm: ${a}, periodDays: ${period}, radiusKm: ${radius}, angle0: ${angle0.toFixed(2)}, dir: ${dir}, pole: [${n.map(c => c.toFixed(5)).join(", ")}] },` +
    `  // drift deg ${drift.join(", ")}; |r| ${Math.round(Math.hypot(...r))} km`)
}
