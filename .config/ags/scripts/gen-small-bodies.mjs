#!/usr/bin/env node
// Regenerates the DWARFS and CRAFT tables in ephemeris.ts from JPL Horizons.
//
//   node scripts/gen-small-bodies.mjs [epochJD]
//
// Dwarf planets: osculating ecliptic J2000 elements at the epoch, taken both
// heliocentric and solar-system-barycentric; for each body the frame whose
// two-body propagation stays closer to Horizons (checked at several offsets)
// is printed. Spacecraft: heliocentric position + velocity at the epoch, to be
// extrapolated in a straight line (fine for probes coasting at 50+ AU).

const EPOCH = Number(process.argv[2] ?? 2461366.5)   // 2026-11-22 00:00 TDB
const CHECK = [40, 400, 1500, -3000]

const DWARFS = [
  ["1;", "ceres", "Ceres", 469.7],
  ["999", "pluto", "Pluto", 1188.3],
  ["136108;", "haumea", "Haumea", 780],
  ["136472;", "makemake", "Makemake", 715],
  ["136199;", "eris", "Eris", 1163],
]
const CRAFT = [["-31", "voyager1", "Voyager 1"], ["-32", "voyager2", "Voyager 2"], ["-98", "newhorizons", "New Horizons"]]

async function horizons(params) {
  const url = "https://ssd.jpl.nasa.gov/api/horizons.api?format=text&OBJ_DATA='NO'&MAKE_EPHEM='YES'" +
    "&REF_PLANE='ECLIPTIC'&OUT_UNITS='AU-D'" + Object.entries(params).map(([k, v]) => `&${k}=${encodeURIComponent(`'${v}'`)}`).join("")
  for (let attempt = 0; ; attempt++) {
    const text = await (await fetch(url)).text()
    if (text.includes("$$SOE")) return text.slice(text.indexOf("$$SOE"), text.indexOf("$$EOE"))
    if (attempt >= 3) throw new Error(text.slice(0, 500))
    await new Promise(r => setTimeout(r, 1500))
  }
}
const num = (t, key) => Number(t.match(new RegExp(`\\b${key}\\s*=\\s*(\\S+)`))[1])
const vec = async (cmd, jd, centre = "500@10") => {
  const t = await horizons({ COMMAND: cmd, EPHEM_TYPE: "VECTORS", CENTER: centre, VEC_TABLE: "2", TLIST: jd })
  return ["X", "Y", "Z", "VX", "VY", "VZ"].map(k => num(t, k))
}
const els = async (cmd, jd, centre) => {
  const t = await horizons({ COMMAND: cmd, EPHEM_TYPE: "ELEMENTS", CENTER: centre, TLIST: jd })
  return { a: num(t, "A"), e: num(t, "EC"), i: num(t, "IN"), node: num(t, "OM"), w: num(t, "W"), M: num(t, "MA"), n: num(t, "N") }
}

const DEG = Math.PI / 180
function kepler(el, dt) {
  let M = ((el.M + el.n * dt) % 360) * DEG
  let E = M + el.e * Math.sin(M)
  for (let k = 0; k < 20; k++) E += (M - (E - el.e * Math.sin(E))) / (1 - el.e * Math.cos(E))
  const xp = el.a * (Math.cos(E) - el.e), yp = el.a * Math.sqrt(1 - el.e ** 2) * Math.sin(E)
  const w = el.w * DEG, O = el.node * DEG, I = el.i * DEG
  const [cw, sw, cO, sO, cI, sI] = [Math.cos(w), Math.sin(w), Math.cos(O), Math.sin(O), Math.cos(I), Math.sin(I)]
  return [(cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
          (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp]
}
const lon = p => Math.atan2(p[1], p[0]) / DEG
const wrap = d => ((d % 360) + 540) % 360 - 180

console.log(`// dwarfs, epoch JD ${EPOCH}`)
for (const [cmd, id, name, radius] of DWARFS) {
  const truth = {}
  for (const off of CHECK) truth[off] = await vec(cmd, EPOCH + off)
  let best = null
  for (const centre of ["500@10", "500@0"]) {
    const el = await els(cmd, EPOCH, centre)
    const drift = CHECK.map(off => wrap(lon(kepler(el, off)) - lon(truth[off])))
    const worst = Math.max(...drift.map(Math.abs))
    if (!best || worst < best.worst) best = { centre, el, drift, worst }
  }
  const { el, drift, centre } = best
  const period = 360 / el.n / 365.25
  console.log(`  { id: "${id}", name: "${name}", radiusKm: ${radius}, periodYears: ${period.toFixed(2)}, ` +
    `a: ${el.a.toFixed(6)}, e: ${el.e.toFixed(7)}, i: ${el.i.toFixed(5)}, node: ${el.node.toFixed(5)}, ` +
    `w: ${el.w.toFixed(5)}, M0: ${el.M.toFixed(5)}, n: ${el.n.toExponential(8)} },` +
    `  // ${centre === "500@0" ? "barycentric" : "heliocentric"}; drift deg ${CHECK.map((o, k) => `${o}d ${drift[k].toFixed(3)}`).join(", ")}`)
}

console.log(`// craft, epoch JD ${EPOCH}`)
for (const [cmd, id, name] of CRAFT) {
  const s = await vec(cmd, EPOCH)
  const drift = []
  for (const off of [400, 1500]) {
    const t = await vec(cmd, EPOCH + off)
    drift.push(`${off}d ${wrap(lon([s[0] + s[3] * off, s[1] + s[4] * off]) - lon(t)).toFixed(4)}`)
  }
  console.log(`  { id: "${id}", name: "${name}", r: [${s.slice(0, 3).map(v => v.toFixed(6)).join(", ")}], ` +
    `v: [${s.slice(3).map(v => v.toExponential(8)).join(", ")}] },  // drift deg ${drift.join(", ")}`)
}
