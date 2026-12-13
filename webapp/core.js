// Calcul des passages visibles de Starlink trains (navigateur ou Node).
import { json2satrec, sgp4, gstime, eciToEcf, ecfToLookAngles, sunPos, shadowFraction, jday } from './satellite.bundle.js';

const MU = 398600.4418, RE = 6378.137, AU = 149597870.7, DEG = 180 / Math.PI;
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'];
export const compass = az => COMPASS[Math.round(((az % 360) + 360) % 360 / 22.5) % 16];

export const DEFAULTS = { leadMin: 15, minElev: 20, minSats: 5, maxAltKm: 450, sunMaxAlt: -6, hours: 70, stepS: 30 };
const SUN_MIN_ALT = -30;   // Soleil plus bas : satellites < 600 km dans l'ombre de la Terre
const MERGE_GAP_S = 180;

export function meanAltKm(mmRevDay) {
  const n = mmRevDay * 2 * Math.PI / 86400;
  return Math.cbrt(MU / (n * n)) - RE;
}

function circMean(az) {
  let s = 0, c = 0;
  for (const a of az) { s += Math.sin(a / DEG); c += Math.cos(a / DEG); }
  return ((Math.atan2(s, c) * DEG) + 360) % 360;
}

export const launchOf = id => (/^(\d{4}-\d{3})/.exec(id || '') || [])[1] || 'inconnu';

/** Regroupe les satellites Starlink bas par lancement. */
export function groupLaunches(omm, maxAltKm) {
  const groups = new Map();
  for (const r of omm) {
    if (!String(r.OBJECT_NAME || '').toUpperCase().startsWith('STARLINK')) continue;
    const mm = Number(r.MEAN_MOTION);
    if (!(mm > 0) || meanAltKm(mm) > maxAltKm) continue;
    const key = launchOf(r.OBJECT_ID);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return groups;
}

/**
 * Cherche les passages. onProgress(fraction) est appelé régulièrement ;
 * la fonction rend la main au navigateur entre deux lancements.
 */
export async function findTrainPasses(omm, obs, start, opts = {}, onProgress = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  const observer = { latitude: obs.lat / DEG, longitude: obs.lon / DEG, height: (obs.altM || 0) / 1000 };
  const n = Math.floor(o.hours * 3600 / o.stepS) + 1;
  const t0 = start.getTime();

  // 1) Instants de nuit (Soleil entre -30° et SUN_MAX_ALT) ; grandeurs communes
  const steps = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(t0 + i * o.stepS * 1000);
    const jd = jday(d);
    const gmst = gstime(jd);
    const rsun = sunPos(jd).rsun;
    const sunKm = { x: rsun.x * AU, y: rsun.y * AU, z: rsun.z * AU };
    const sunAlt = ecfToLookAngles(observer, eciToEcf(sunKm, gmst)).elevation * DEG;
    if (sunAlt <= o.sunMaxAlt && sunAlt >= SUN_MIN_ALT) steps.push({ i, d, jd, gmst, rsun });
  }

  const groups = [...groupLaunches(omm, o.maxAltKm)].filter(([, recs]) => recs.length >= o.minSats);
  const passes = [];
  let done = 0;
  for (const [launch, recs] of groups) {
    const sats = [];
    for (const r of recs) { try { sats.push(json2satrec(r)); } catch { /* orbite invalide */ } }
    // vis[s][k], el, az
    const vis = sats.map(() => new Uint8Array(steps.length));
    const el = sats.map(() => new Float32Array(steps.length));
    const az = sats.map(() => new Float32Array(steps.length));
    sats.forEach((sat, s) => {
      steps.forEach((st, k) => {
        const pv = sgp4(sat, (st.jd - sat.jdsatepoch) * 1440);
        if (!pv || !pv.position) return;
        const la = ecfToLookAngles(observer, eciToEcf(pv.position, st.gmst));
        const e = la.elevation * DEG;
        el[s][k] = e; az[s][k] = la.azimuth * DEG;
        if (e >= o.minElev && shadowFraction(st.rsun, pv.position) < 0.5) vis[s][k] = 1;
      });
    });
    const count = steps.map((_, k) => vis.reduce((a, v) => a + v[k], 0));

    // 2) Segments où au moins un satellite est visible (trous < 3 min fusionnés)
    let k = 0;
    while (k < steps.length) {
      if (!count[k]) { k++; continue; }
      let j = k;
      for (;;) {
        let nx = j + 1;
        while (nx < steps.length && !count[nx]) nx++;
        if (nx < steps.length && (steps[nx].i - steps[j].i) * o.stepS <= MERGE_GAP_S) j = nx; else break;
      }
      let maxCount = 0, peakK = k, peakEl = -90, seen = 0;
      for (let q = k; q <= j; q++) {
        maxCount = Math.max(maxCount, count[q]);
        for (let s = 0; s < sats.length; s++) if (vis[s][q] && el[s][q] > peakEl) { peakEl = el[s][q]; peakK = q; }
      }
      for (let s = 0; s < sats.length; s++) { for (let q = k; q <= j; q++) if (vis[s][q]) { seen++; break; } }
      if (maxCount >= o.minSats) {
        const azAt = q => circMean(sats.map((_, s) => s).filter(s => vis[s][q]).map(s => az[s][q]));
        const sky = q => sats.map((_, s) => s).filter(s => vis[s][q]).map(s => [az[s][q], el[s][q]]);
        passes.push({
          launch,
          start: steps[k].d,
          end: new Date(steps[j].d.getTime() + o.stepS * 1000),
          nSats: seen, nMax: maxCount, maxElev: peakEl,
          azStart: azAt(k), azPeak: azAt(peakK), azEnd: azAt(j),
          skyStart: sky(k), skyPeak: sky(peakK), skyEnd: sky(j),
        });
      }
      k = j + 1;
    }
    onProgress(++done / groups.length);
    await new Promise(r => setTimeout(r, 0));
  }
  passes.sort((a, b) => a.start - b.start);
  return passes;
}

/** Identifiant stable d'un passage (arrondi à l'heure) pour remplacer, pas dupliquer. */
export function sequenceId(p) {
  const d = new Date(p.start.getTime() + 30 * 60000);
  const pad = x => String(x).padStart(2, '0');
  return `starlink-${p.launch}-${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}`;
}
