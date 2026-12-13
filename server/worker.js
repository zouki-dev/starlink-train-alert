// Starlink trains : page d'inscription + stockage des inscrits (Cloudflare Worker).
//
// Liaisons et variables à configurer sur le Worker :
//   USERS        espace de noms KV (obligatoire)
//   ADMIN_TOKEN  secret partagé avec GitHub Actions pour lire la liste des inscrits
//   MAX_USERS    nombre maximal d'inscrits (défaut 50)
//   NTFY_SERVER  défaut https://ntfy.sh
//
// Routes :
//   GET  /               page d'inscription
//   POST /api/register   {lat, lon}            -> {id, token, topic}
//   POST /api/update     {id, token, lat, lon}  met à jour la position
//   POST /api/delete     {id, token}            supprime l'inscription
//   GET  /api/users      (Authorization: Bearer ADMIN_TOKEN) -> [{id, lat, lon, topic}]
//
// Confidentialité : la position est arrondie à 0,05° (environ 5 km) avant
// d'être enregistrée, et seule la tâche planifiée, munie d'ADMIN_TOKEN, peut
// lire la liste. Un passage de train se voit sur des centaines de kilomètres,
// l'arrondi ne change rien aux alertes.

const ROUND = 0.05;
const round = v => Number((Math.round(v / ROUND) * ROUND).toFixed(2));
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});
const rand = (n, alphabet = 'abcdefghjkmnpqrstuvwxyz23456789') =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), b => alphabet[b % alphabet.length]).join('');
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function validPos(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}
async function readBody(req) {
  try { return await req.json(); } catch { return {}; }
}
async function owned(env, id, token) {
  if (typeof id !== 'string' || typeof token !== 'string' || !/^[a-z0-9]{1,32}$/.test(id)) return null;
  const { value, metadata } = await env.USERS.getWithMetadata('u:' + id, 'json');
  if (!metadata || metadata.h !== await sha256(token)) return null;
  return { value, metadata };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const ntfy = (env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');

    if (req.method === 'GET' && url.pathname === '/') {
      return new Response(PAGE.replaceAll('__NTFY__', ntfy), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/register') {
      const b = await readBody(req);
      const lat = Number(b.lat), lon = Number(b.lon);
      if (!validPos(lat, lon)) return json({ error: 'Position invalide.' }, 400);
      const max = Number(env.MAX_USERS || 50);
      const existing = await env.USERS.list({ prefix: 'u:', limit: max + 1 });
      if (existing.keys.length >= max) return json({ error: 'Le nombre maximal d\'inscrits est atteint.' }, 403);
      const id = rand(10), token = rand(24), topic = 'starlink-' + rand(14);
      const meta = { lat: round(lat), lon: round(lon), t: topic, h: await sha256(token) };
      await env.USERS.put('u:' + id, JSON.stringify({ created: Date.now(), updated: Date.now() }), { metadata: meta });
      return json({ id, token, topic, lat: meta.lat, lon: meta.lon });
    }

    if (req.method === 'POST' && url.pathname === '/api/update') {
      const b = await readBody(req);
      const u = await owned(env, b.id, b.token);
      if (!u) return json({ error: 'Inscription introuvable.' }, 404);
      const lat = Number(b.lat), lon = Number(b.lon);
      if (!validPos(lat, lon)) return json({ error: 'Position invalide.' }, 400);
      const meta = { ...u.metadata, lat: round(lat), lon: round(lon) };
      await env.USERS.put('u:' + b.id, JSON.stringify({ ...(u.value || {}), updated: Date.now() }), { metadata: meta });
      return json({ ok: true, lat: meta.lat, lon: meta.lon });
    }

    if (req.method === 'POST' && url.pathname === '/api/delete') {
      const b = await readBody(req);
      if (!await owned(env, b.id, b.token)) return json({ error: 'Inscription introuvable.' }, 404);
      await env.USERS.delete('u:' + b.id);
      return json({ ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/api/users') {
      const auth = req.headers.get('authorization') || '';
      if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ error: 'Accès refusé.' }, 401);
      const users = [];
      let cursor;
      do {
        const page = await env.USERS.list({ prefix: 'u:', cursor });
        for (const k of page.keys) {
          if (k.metadata) users.push({ id: k.name.slice(2), lat: k.metadata.lat, lon: k.metadata.lon, topic: k.metadata.t });
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return json(users);
    }

    return json({ error: 'Introuvable.' }, 404);
  },
};

// --------------------------------------------------------------------------
// Page d'inscription (tout est dans ce fichier pour un copier-coller unique)
// --------------------------------------------------------------------------
const PAGE = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Alertes Starlink trains</title>
<meta name="theme-color" content="#070b14">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;600;800&display=swap">
<style>
:root{color-scheme:dark;--bg:#070b14;--panel:#0f1830;--line:#22314f;--ink:#e9eef8;--mute:#93a1bd;--sat:#dff4ff;--acc:#ff7a59;--ok:#8fd3ff}
*{box-sizing:border-box;min-width:0}
html{background:var(--bg)}
body{margin:0;background:radial-gradient(120% 600px at 50% 0,#13203a 0,var(--bg) 100%) no-repeat;color:var(--ink);font:16px/1.55 Manrope,system-ui,sans-serif;
  padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)}
main{max-width:560px;margin:0 auto;padding:24px 18px 48px}
h1{font-size:34px;line-height:1.05;margin:10px 0 8px;font-weight:800;text-wrap:balance}
h2{font-size:20px;margin:28px 0 8px}
p{margin:0 0 12px}.mute{color:var(--mute)}
svg.hero{display:block;width:100%;max-width:340px;margin:8px auto 16px}
ol{padding-left:1.3em;margin:0 0 12px}li{margin:6px 0}
button,.btn{font:600 16px Manrope,system-ui,sans-serif;min-height:48px;padding:10px 18px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;width:100%;margin:6px 0}
.main{background:var(--acc);border-color:var(--acc);color:#1a0b05}
button:disabled{opacity:.55}
button:focus-visible,a:focus-visible{outline:2px solid var(--ok);outline-offset:2px}
.card{border:1px solid var(--line);background:rgba(15,24,48,.7);border-radius:16px;padding:16px;margin:16px 0}
code{color:var(--sat);overflow-wrap:anywhere;font-size:17px}
.status{min-height:1.5em;color:var(--mute);font-size:15px}.status.err{color:var(--acc)}
.small{font-size:14px;color:var(--mute)}
[hidden]{display:none!important}
</style>
</head>
<body>
<main>
  <svg class="hero" viewBox="0 -20 340 170" aria-hidden="true">
    <defs><radialGradient id="g" cx=".5" cy="1" r="1"><stop offset="0" stop-color="#1b2c52"/><stop offset="1" stop-color="#070b14"/></radialGradient></defs>
    <path d="M10 145A160 160 0 0 1 330 145Z" fill="url(#g)" stroke="#2a3b5e"/>
    <g fill="#dff4ff">${Array.from({ length: 14 }, (_, i) => `<circle cx="${60 + i * 16}" cy="${105 - i * 5.2}" r="${i === 7 ? 3 : 2.2}" opacity="${0.45 + 0.04 * i}"/>`).join('')}</g>
    <circle cx="170" cy="145" r="4" fill="#ff7a59"/>
  </svg>
  <h1>Alertes Starlink trains</h1>
  <p class="mute">Recevez une notification 15 minutes avant qu'un train de satellites Starlink passe de façon visible au-dessus de chez vous, la nuit.</p>

  <section id="new">
    <ol>
      <li>Installez l'appli gratuite <b>ntfy</b> : <a href="https://play.google.com/store/apps/details?id=io.heckel.ntfy" style="color:var(--ok)">Android</a> ou <a href="https://apps.apple.com/app/ntfy/id1625396347" style="color:var(--ok)">iPhone</a>.</li>
      <li>Touchez le bouton ci-dessous et acceptez le partage de position.</li>
      <li>Abonnez-vous dans ntfy au sujet qui s'affiche.</li>
    </ol>
    <button class="main" id="join">Partager ma position et m'inscrire</button>
    <p class="small">Votre position est arrondie à environ 5 km et n'est utilisée que pour calculer les passages. Aucun compte, aucun e-mail.</p>
  </section>

  <section id="done" hidden>
    <div class="card">
      <p><b>Inscription faite.</b> Dernière étape : abonnez-vous dans ntfy à ce sujet.</p>
      <p><code id="topic"></code></p>
      <a class="btn main" id="sub" href="#">S'abonner dans ntfy</a>
      <button id="copy">Copier le nom du sujet</button>
      <p class="small" id="iosHelp">Sur iPhone : dans ntfy, touchez <b>+</b>, collez le nom du sujet, laissez le serveur par défaut (ntfy.sh), puis <b>Subscribe</b>.</p>
      <button id="test">M'envoyer une notification de test</button>
    </div>
    <h2>Vous avez déménagé ou vous partez loin ?</h2>
    <p class="mute">Le téléphone ne peut pas partager sa position en arrière-plan. Ouvrez cette page et mettez-la à jour si vous êtes à plus d'une centaine de kilomètres.</p>
    <p class="small" id="where"></p>
    <button id="move">Mettre à jour ma position</button>
    <button id="leave">Me désinscrire</button>
  </section>
  <p class="status" id="status"></p>
</main>
<script>
{
  const NTFY = '__NTFY__';
  const $ = id => document.getElementById(id);
  const load = () => { try { return JSON.parse(localStorage.getItem('slt.reg') || 'null'); } catch { return null; } };
  const save = v => { try { v ? localStorage.setItem('slt.reg', JSON.stringify(v)) : localStorage.removeItem('slt.reg'); } catch {} };
  const say = (m, err = false) => { $('status').textContent = m; $('status').classList.toggle('err', err); };
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  function show() {
    const r = load();
    $('new').hidden = !!r; $('done').hidden = !r;
    if (!r) return;
    $('topic').textContent = r.topic;
    $('sub').href = ios ? NTFY + '/' + r.topic : 'ntfy://' + NTFY.replace(/^https?:\\/\\//, '') + '/' + r.topic;
    $('iosHelp').hidden = !ios;
    $('where').textContent = 'Position enregistrée : ' + Number(r.lat).toFixed(2) + ', ' + Number(r.lon).toFixed(2) + ' (arrondie).';
  }
  function locate(fresh) {
    return new Promise((ok, ko) => {
      if (!navigator.geolocation) return ko(new Error('La géolocalisation n\\'est pas disponible sur ce navigateur.'));
      navigator.geolocation.getCurrentPosition(p => ok(p.coords), e => ko(new Error('Position refusée ou indisponible. Autorisez la localisation pour ce site, puis réessayez.')),
        { enableHighAccuracy: false, timeout: 20000, maximumAge: fresh ? 0 : 600000 });
    });
  }
  async function api(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || ('Erreur ' + r.status));
    return d;
  }
  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { say(e.message, true); } finally { btn.disabled = false; }
  }

  $('join').addEventListener('click', () => busy($('join'), async () => {
    say('Recherche de votre position…');
    const c = await locate();
    const d = await api('/api/register', { lat: c.latitude, lon: c.longitude });
    save(d); show(); say('');
  }));
  $('move').addEventListener('click', () => busy($('move'), async () => {
    const r = load(); say('Recherche de votre position…');
    const c = await locate(true);
    const d = await api('/api/update', { id: r.id, token: r.token, lat: c.latitude, lon: c.longitude });
    save({ ...r, lat: d.lat, lon: d.lon }); show(); say('Position mise à jour. Les alertes suivront dans les prochaines heures.');
  }));
  $('leave').addEventListener('click', () => busy($('leave'), async () => {
    if ($('leave').dataset.sure !== '1') { $('leave').dataset.sure = '1'; $('leave').textContent = 'Confirmer la désinscription'; return; }
    const r = load();
    await api('/api/delete', { id: r.id, token: r.token }).catch(e => { if (!/introuvable/i.test(e.message)) throw e; });
    save(null); show(); say('Vous êtes désinscrit. Vous pouvez aussi supprimer l\\'abonnement dans ntfy.');
    $('leave').dataset.sure = ''; $('leave').textContent = 'Me désinscrire';
  }));
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(load().topic); say('Nom du sujet copié.'); } catch { say('Copiez le nom affiché ci-dessus.'); }
  });
  $('test').addEventListener('click', () => busy($('test'), async () => {
    const u = new URL(NTFY + '/' + load().topic);
    u.searchParams.set('title', 'Alertes Starlink : test OK'); u.searchParams.set('tags', 'satellite');
    const r = await fetch(u, { method: 'POST', body: 'Les alertes arriveront sur ce téléphone.' });
    if (!r.ok) throw new Error('ntfy a répondu ' + r.status);
    say('Notification envoyée. Si rien n\\'arrive, vérifiez l\\'abonnement dans ntfy.');
  }));
  show();
}
</script>
</body>
</html>`;
