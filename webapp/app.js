import { findTrainPasses, sequenceId, compass, DEFAULTS } from './core.js';

const CELESTRAK = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=last-30-days&FORMAT=json';
const CACHE_MS = 2 * 3600e3;          // CelesTrak ne publie que toutes les ~2 h
const REMINDER_H = 66;                // rappel avant la limite de 3 jours de ntfy
const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('slt.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('slt.' + k, JSON.stringify(v)); } catch { /* stockage plein ou refusé */ } },
};
const fmtT = d => d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtD = d => d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const randomTopic = () => 'starlink-' + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// ---------------------------------------------------------------- réglages
const FIELDS = ['lat', 'lon', 'topic', 'leadMin', 'minElev', 'minSats', 'maxAltKm', 'server'];
let cfg = { leadMin: DEFAULTS.leadMin, minElev: DEFAULTS.minElev, minSats: DEFAULTS.minSats, maxAltKm: DEFAULTS.maxAltKm,
  server: 'https://ntfy.sh', topic: randomTopic(), ...store.get('settings', {}) };
store.set('settings', cfg);
const fillForm = () => FIELDS.forEach(f => { $(f).value = cfg[f] ?? ''; });
const readForm = () => {
  FIELDS.forEach(f => { cfg[f] = $(f).value.trim(); });
  for (const f of ['leadMin', 'minElev', 'minSats', 'maxAltKm']) cfg[f] = Number(cfg[f]) || DEFAULTS[f];
  cfg.server = (cfg.server || 'https://ntfy.sh').replace(/\/+$/, '');
  store.set('settings', cfg);
  updateSubscribeLink();
};
const hasPos = () => isFinite(parseFloat(cfg.lat)) && isFinite(parseFloat(cfg.lon)) && cfg.lat !== '' && cfg.lon !== '';
function updateSubscribeLink() {
  const host = cfg.server.replace(/^https?:\/\//, '');
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  $('subscribe').href = ios ? `${cfg.server}/${encodeURIComponent(cfg.topic)}` : `ntfy://${host}/${encodeURIComponent(cfg.topic)}`;
}

function setStatus(msg, err = false) { $('status').textContent = msg; $('status').classList.toggle('err', err); }
function progress(f) { $('bar').style.visibility = f == null ? 'hidden' : 'visible'; $('bar').firstElementChild.style.width = `${Math.round((f || 0) * 100)}%`; }

// ---------------------------------------------------------------- données
async function loadOmm() {
  const cache = store.get('omm', null);
  if (cache && Date.now() - cache.t < CACHE_MS) return cache;
  try {
    const r = await fetch(CELESTRAK, { cache: 'no-store' });
    if (!r.ok) throw new Error(`CelesTrak a répondu HTTP ${r.status}`);
    const data = await r.json();
    const slim = data.filter(o => String(o.OBJECT_NAME || '').toUpperCase().startsWith('STARLINK'));
    const fresh = { t: Date.now(), data: slim };
    store.set('omm', fresh);
    return fresh;
  } catch (e) {
    if (cache) return { ...cache, stale: true };
    throw new Error(e instanceof TypeError
      ? 'Impossible de joindre CelesTrak (pas de réseau, ou site bloqué par le navigateur).'
      : e.message);
  }
}

// ---------------------------------------------------------------- ntfy
function ntfyUrl(path, params) {
  const u = new URL(`${cfg.server}/${encodeURIComponent(cfg.topic)}${path}`);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  return u;
}
async function ntfyPost(path, body, params) {
  // Paramètres d'URL + corps texte : requête "simple", sans pré-vérification CORS.
  const r = await fetch(ntfyUrl(path, params), { method: 'POST', body });
  if (!r.ok) throw new Error(`ntfy a répondu HTTP ${r.status}`);
}
function passText(p) {
  return [
    `Lancement ${p.launch} : jusqu'à ${p.nMax} satellites visibles en même temps (${p.nSats} au total).`,
    `Apparition ${fmtT(p.start)} vers le ${compass(p.azStart)}, hauteur max ${Math.round(p.maxElev)}° vers le ${compass(p.azPeak)}, fin ${fmtT(p.end)} vers le ${compass(p.azEnd)}.`,
    `Durée ~${Math.max(1, Math.round((p.end - p.start) / 60000))} min.`,
  ].join('\n');
}
async function schedulePasses(passes) {
  const now = Date.now();
  const sched = store.get('sched', {});
  const keep = {};
  for (const p of passes) {
    const id = sequenceId(p);
    const fire = p.start.getTime() - cfg.leadMin * 60e3;
    if (fire > now + 3 * 86400e3 - 60e3) { p.note = 'trop loin pour être programmé'; continue; }
    const params = { title: `Starlink train à ${fmtT(p.start)} (dans ~${cfg.leadMin} min)`, tags: 'satellite,stars', priority: 'high', click: location.href.split('#')[0] };
    if (fire > now + 30e3) params.at = String(Math.floor(fire / 1000));
    try {
      await ntfyPost('/' + id, passText(p), params);
      p.note = params.at ? `alerte programmée à ${fmtT(new Date(fire))}` : 'alerte envoyée';
      keep[id] = p.start.getTime();
    } catch (e) { p.note = `alerte non programmée : ${e.message}`; p.err = true; }
  }
  // Annule les alertes devenues caduques (passage recalculé ou disparu)
  for (const [id, t] of Object.entries(sched)) {
    if (!(id in keep) && t > now) fetch(ntfyUrl('/' + id), { method: 'DELETE' }).catch(() => {});
  }
  store.set('sched', keep);
  // Rappel pour rouvrir l'app avant la limite de 3 jours
  await ntfyPost('/starlink-rappel', 'Ouvrez l\'app Starlink trains pour programmer les alertes des prochains jours.', {
    title: 'Starlink trains : rouvrez l\'app', tags: 'calendar', priority: 'default',
    click: location.href.split('#')[0], at: String(Math.floor((now + REMINDER_H * 3600e3) / 1000)),
  }).catch(() => {});
}

// ---------------------------------------------------------------- affichage
let shown = [], sel = 0;
function render(passes) {
  shown = passes; sel = Math.min(sel, Math.max(0, passes.length - 1));
  const list = $('list');
  if (!passes.length) {
    list.innerHTML = '<li class="empty">Aucun train visible dans les 3 prochains jours. C\'est fréquent : un train n\'est bien visible que pendant une à deux semaines après son lancement.</li>';
  } else {
    list.innerHTML = passes.map((p, i) => `
      <li data-i="${i}" class="${i === sel ? 'sel' : ''}">
        <div><div class="t">${fmtT(p.start)}</div><div class="d">${fmtD(p.start)}</div></div>
        <div><div class="what">${p.nMax} satellites ensemble, jusqu'à ${Math.round(p.maxElev)}°</div>
          <div class="how">du ${compass(p.azStart)} vers le ${compass(p.azEnd)}, ${Math.max(1, Math.round((p.end - p.start) / 60000))} min, lancement ${p.launch}</div>
          ${p.note ? `<div class="n${p.err ? ' err' : ''}"></div>` : ''}</div>
      </li>`).join('');
    list.querySelectorAll('.n').forEach((el, k) => { el.textContent = passes.filter(p => p.note)[k].note; });
  }
  drawSky(passes[sel]);
  const next = passes.find(p => p.end > new Date());
  $('summary').textContent = next
    ? `Prochain train : ${fmtD(next.start)} à ${fmtT(next.start)}, vers le ${compass(next.azStart)}.`
    : 'Les passages visibles des 3 prochains jours, avec une alerte sur votre téléphone 15 minutes avant.';
}
$('list').addEventListener('click', e => {
  const li = e.target.closest('li[data-i]'); if (!li) return;
  sel = Number(li.dataset.i); render(shown); $('sky').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

function drawSky(p) {
  const xy = ([az, el]) => { const r = (90 - el) / 90 * 100, a = az * Math.PI / 180; return [-r * Math.sin(a), -r * Math.cos(a)]; };
  let s = '<defs><radialGradient id="g" r="0.7"><stop offset="0" stop-color="#16264a"/><stop offset="1" stop-color="#0a1122"/></radialGradient></defs>';
  s += '<circle r="100" fill="url(#g)" stroke="#2a3b5e"/>';
  for (const e of [30, 60]) s += `<circle r="${(90 - e) / 90 * 100}" fill="none" stroke="#22314f" stroke-dasharray="2 3"/>`;
  s += '<path d="M0-100V100M-100 0H100" stroke="#1b2944"/>';
  for (const [t, x, y] of [['N', 0, -103], ['S', 0, 109], ['E', -106, 4], ['O', 106, 4]]) s += `<text x="${x}" y="${y}" fill="#93a1bd" font-size="9" font-weight="800" text-anchor="middle">${t}</text>`;
  s += '<text x="3" y="-62" fill="#55658a" font-size="6">60°</text><text x="3" y="-29" fill="#55658a" font-size="6">30°</text>';
  if (p) {
    const cen = pts => { const q = pts.map(xy); return [q.reduce((a, v) => a + v[0], 0) / q.length, q.reduce((a, v) => a + v[1], 0) / q.length]; };
    const [a, b, d] = [cen(p.skyStart), cen(p.skyPeak), cen(p.skyEnd)];
    s += `<path d="M${a}Q${2 * b[0] - (a[0] + d[0]) / 2},${2 * b[1] - (a[1] + d[1]) / 2} ${d}" fill="none" stroke="#ff7a59" stroke-width="1.2" stroke-dasharray="3 3" opacity=".8"/>`;
    for (const [pts, op, r] of [[p.skyStart, .35, 1.4], [p.skyEnd, .35, 1.4], [p.skyPeak, 1, 2]]) {
      for (const q of pts) { const [x, y] = xy(q); s += `<circle class="dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="#dff4ff" opacity="${op}"/>`; }
    }
    $('cap').textContent = `${fmtD(p.start)}, ${fmtT(p.start)} à ${fmtT(p.end)} : ${p.nMax} satellites, hauteur max ${Math.round(p.maxElev)}°. Carte vue en levant la tête, Nord en haut.`;
  } else {
    $('cap').textContent = hasPos() ? 'Aucun passage à afficher.' : 'Indiquez votre position dans les réglages pour commencer.';
  }
  s += '<circle r="2.2" fill="#ff7a59"/>';
  $('sky').innerHTML = s;
}

// ---------------------------------------------------------------- calcul
async function run({ notify = true } = {}) {
  readForm();
  if (!hasPos()) { $('setup').open = true; setStatus('Indiquez d\'abord votre position.', true); return; }
  $('run').disabled = true; progress(0);
  try {
    setStatus('Téléchargement des orbites…');
    const omm = await loadOmm();
    setStatus('Calcul des passages…');
    const passes = await findTrainPasses(omm.data, { lat: parseFloat(cfg.lat), lon: parseFloat(cfg.lon), altM: 100 }, new Date(),
      { leadMin: cfg.leadMin, minElev: cfg.minElev, minSats: cfg.minSats, maxAltKm: cfg.maxAltKm }, progress);
    if (notify && cfg.topic) { setStatus('Programmation des alertes…'); await schedulePasses(passes); }
    store.set('passes', passes.map(p => ({ ...p, start: +p.start, end: +p.end })));
    store.set('lastRun', Date.now());
    render(passes);
    const age = Math.round((Date.now() - omm.t) / 60000);
    setStatus(`${passes.length} passage(s) trouvé(s) parmi ${omm.data.length} satellites Starlink récents. Orbites d'il y a ${age} min${omm.stale ? ' (CelesTrak injoignable, données en cache)' : ''}. Rouvrez l'app avant le ${fmtD(new Date(Date.now() + 3 * 86400e3))}`, !!omm.stale);
  } catch (e) {
    setStatus(e.message, true);
  } finally { $('run').disabled = false; progress(null); }
}

// ---------------------------------------------------------------- événements
$('run').addEventListener('click', () => run());
FIELDS.forEach(f => $(f).addEventListener('change', readForm));
$('newtopic').addEventListener('click', () => { $('topic').value = randomTopic(); readForm(); });
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(cfg.topic); setStatus('Sujet copié.'); } catch { setStatus(`Sujet : ${cfg.topic}`); }
});
$('test').addEventListener('click', async () => {
  readForm();
  try { await ntfyPost('', 'Les alertes Starlink arrivent bien sur ce téléphone.', { title: 'Starlink trains : test OK', tags: 'satellite' }); setStatus('Notification de test envoyée.'); }
  catch (e) { setStatus(`Échec de l'envoi : ${e.message}`, true); }
});
$('geo').addEventListener('click', () => {
  if (!navigator.geolocation) { setStatus('La géolocalisation n\'est pas disponible ici.', true); return; }
  setStatus('Recherche de votre position…');
  navigator.geolocation.getCurrentPosition(pos => {
    $('lat').value = pos.coords.latitude.toFixed(4); $('lon').value = pos.coords.longitude.toFixed(4);
    readForm(); setStatus('Position enregistrée.'); run();
  }, err => setStatus(`Position refusée ou indisponible (${err.message}).`, true), { enableHighAccuracy: false, timeout: 20000, maximumAge: 3600e3 });
});

fillForm(); updateSubscribeLink();
render(store.get('passes', []).map(p => ({ ...p, start: new Date(p.start), end: new Date(p.end) })).filter(p => p.end > new Date()));
if (hasPos()) { if (Date.now() - store.get('lastRun', 0) > 30 * 60e3) run(); }
else { $('setup').open = true; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
