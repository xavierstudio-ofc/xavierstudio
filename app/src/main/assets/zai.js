/* zai.js — klien chat Z.ai (port dari zai-chat.js untuk Android)
 * Jaringan lewat jembatan native (OkHttp) agar bebas CORS dan streaming SSE nyata.
 * Kredensial TIDAK di-hardcode: diberikan pengguna saat runtime (token / cookie).
 */
(function (g) {
  'use strict';

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
  const SIGN_SECRET = 'key-@@@@)))()((9))-xxxx&&&%%%%%';
  const OFFICIAL_API = 'https://api.z.ai/api/paas/v4';
  const KNOWN_PATHS = ['/api/v2/chat/completions', '/api/config', '/api/models', '/api/v1/auths/', '/api/v1/auths/refresh',
    '/api/chat/completions', '/api/chat/continue', '/api/v1/chats/:id/read', '/api/v1/completion-draft/:id', '/api/tasks/stop/:id'];

  const clean = s => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const match = (re, s, i) => { const m = re.exec(s || ''); return m ? (m[i == null ? 1 : i] || '') : ''; };
  const uuid = () => (g.crypto && crypto.randomUUID) ? crypto.randomUUID() :
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  const abortErr = () => { const e = new Error('Dibatalkan'); e.name = 'AbortError'; return e; };

  /* ---------- transport: jembatan native ---------- */
  const pending = new Map();
  let seq = 0;

  g.__native = function (id, type, data) {
    const p = pending.get(id);
    if (!p) return;
    if (type === 'status') {
      const j = JSON.parse(data); p.status = j.status; p.headers = j.headers;
    } else if (type === 'chunk') {
      const bin = atob(data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const t = p.dec.decode(u8, { stream: true });
      if (t && p.onChunk) p.onChunk(t);
    } else if (type === 'done') {
      pending.delete(id); p.resolve({ status: p.status || 200, headers: p.headers || {} });
    } else if (type === 'error') {
      pending.delete(id); p.reject(new Error(data));
    }
  };

  async function browserFetch(o) { // cadangan untuk uji coba di browser desktop (terkena CORS)
    const h = {};
    Object.keys(o.headers || {}).forEach(k => { if (!/^(user-agent|origin|referer|cookie)$/i.test(k)) h[k] = o.headers[k]; });
    const r = await fetch(o.url, { method: o.method || 'GET', headers: h, body: o.body == null ? undefined : o.body, signal: o.signal });
    const reader = r.body.getReader(), dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const t = dec.decode(value, { stream: true });
      if (t && o.onChunk) o.onChunk(t);
    }
    return { status: r.status, headers: {} };
  }

  function nativeFetch(o) {
    if (!g.Native) return browserFetch(o);
    return new Promise((resolve, reject) => {
      const id = 'r' + (++seq) + '_' + Date.now();
      pending.set(id, { resolve, reject, onChunk: o.onChunk, dec: new TextDecoder('utf-8') });
      if (o.signal) {
        if (o.signal.aborted) { pending.delete(id); return reject(abortErr()); }
        o.signal.addEventListener('abort', () => { g.Native.cancel(id); pending.delete(id); reject(abortErr()); }, { once: true });
      }
      g.Native.fetch(id, JSON.stringify({
        url: o.url, method: o.method || 'GET', headers: o.headers || {},
        body: o.body == null ? null : o.body, maxBytes: o.maxBytes || 0
      }));
    });
  }

  async function request(cfg, path, o) {
    o = o || {};
    const base = path.indexOf('/api/') === 0 ? cfg.apiBase : cfg.base;
    const url = /^https?:\/\//i.test(path) ? path : base + (path.charAt(0) === '/' ? path : '/' + path);
    const method = o.method || 'GET';
    const h = { 'User-Agent': UA, Accept: o.accept || 'application/json', 'Content-Type': 'application/json', 'Accept-Language': 'en-US' };
    if (o.cookie) h.Cookie = o.cookie;
    if (o.token) h.Authorization = 'Bearer ' + o.token;
    if (method !== 'GET') {
      h['X-WebUI-CSRF'] = '1';
      h['X-FE-Version'] = cfg.feVersion;
      h.Origin = base;
      h.Referer = base + '/';
    }
    Object.assign(h, o.headers || {});
    const body = (method === 'GET' || o.body == null) ? null : (typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    let text = '';
    const res = await nativeFetch({
      url, method, headers: h, body, signal: o.signal, maxBytes: o.maxBytes,
      onChunk: t => { text += t; if (o.onChunk) o.onChunk(t); }
    });
    if (res.status >= 400) {
      const e = new Error('HTTP ' + res.status + ' untuk ' + url + (text ? ': ' + text.slice(0, 160) : ''));
      e.status = res.status; e.body = text;
      throw e;
    }
    return text;
  }

  async function json(cfg, path, o) {
    const t = await request(cfg, path, o);
    try { return JSON.parse(t); } catch (e) { throw new Error('JSON tidak valid dari ' + path + ': ' + t.slice(0, 160)); }
  }

  /* ---------- info situs & analisis frontend ---------- */
  const REQUEST_SHAPE = {
    method: 'POST',
    url: '{apiBase}/api/v2/chat/completions?signature_timestamp={ms}',
    headers: {
      Authorization: 'Bearer <token>', Cookie: '<opsional>', 'X-Signature': '<HMAC-SHA256>',
      'X-FE-Version': '{feVersion}', 'X-WebUI-CSRF': '1', Origin: '{apiBase}', Referer: '{apiBase}/',
      Accept: 'text/event-stream, application/json'
    },
    body: {
      stream: true, model: '<id model>', messages: [{ role: 'user', content: '...' }], signature_prompt: '<pesan terakhir>',
      params: {}, extra: {}, features: {}, id: '<uuid>', chat_id: '<uuid>', session_id: '<uuid>',
      background_tasks: { title_generation: false, tags_generation: false }, captcha_verify_param: '<hanya jika diminta server>'
    },
    signature: 'HMAC(HMAC(secret, floor(ts/300000)), "requestId,<id>,timestamp,<ts>,user_id,<id>|base64(pesan)|<ts>")'
  };
  const MARKERS = ['X-Signature', 'signature_timestamp', 'signature_prompt', 'captcha_verify_param', 'X-FE-Version',
    'X-WebUI-CSRF', 'background_tasks', 'chat_id', 'session_id', '/api/v2/chat/completions', 'text/event-stream'];

  function findBundles(html, origin) {
    const set = new Set();
    (html.match(/https?:\/\/[^"'\s<>()]+?\.m?js(?:\?[^"'\s<>()]*)?/g) || []).forEach(u => set.add(u));
    const reRel = /(?:src|href)=["']([^"'#]+?\.m?js)(?:\?[^"']*)?["']/g;
    let m;
    while ((m = reRel.exec(html))) { try { set.add(new URL(m[1], origin + '/').href); } catch (e) { /* abaikan */ } }
    const reImp = /["'](\/_app\/[^"']+?\.m?js)["']/g;
    while ((m = reImp.exec(html))) { try { set.add(new URL(m[1], origin + '/').href); } catch (e) { /* abaikan */ } }
    return Array.from(set);
  }

  async function analyze(cfg, cred, progress) {
    progress = progress || function () {};
    const out = {
      sites: [], bundles: [], endpoints: [], hosts: [], markers: {}, feVersion: '', apiBase: cfg.apiBase,
      officialApi: OFFICIAL_API, knownPaths: KNOWN_PATHS, config: null, configError: '', requestShape: REQUEST_SHAPE
    };
    const eps = new Set(), hosts = new Set(), found = {};
    const scan = text => {
      let m;
      const reE = /["'\x60](\/api\/[A-Za-z0-9_\-./:]*[A-Za-z0-9_\-/])/g;
      while ((m = reE.exec(text))) eps.add(m[1]);
      const reH = /https?:\/\/([a-z0-9.-]+\.(?:z\.ai|chatglm\.cn|bigmodel\.cn))\b/gi;
      while ((m = reH.exec(text))) hosts.add(m[1].toLowerCase());
      if (!out.feVersion) out.feVersion = match(/prod-fe-\d+(?:\.\d+)+/, text, 0);
      MARKERS.forEach(k => { if (text.indexOf(k) >= 0) found[k] = true; });
    };

    const bundleSet = new Set();
    for (const o of Array.from(new Set([cfg.apiBase, cfg.base].filter(Boolean)))) {
      progress('Mengambil ' + o + ' …');
      try {
        const html = await request(cfg, o + '/', { accept: 'text/html,*/*' });
        out.sites.push({
          url: o + '/', bytes: html.length, title: clean(match(/<title>([^<]*)<\/title>/i, html)),
          description: clean(match(/<meta name="description"[^>]*content="([^"]*)"/i, html))
        });
        findBundles(html, o).forEach(u => bundleSet.add(u));
        scan(html);
      } catch (e) { out.sites.push({ url: o + '/', error: e.message }); }
    }

    const urls = Array.from(bundleSet), LIMIT = 14;
    for (let i = 0; i < Math.min(urls.length, LIMIT); i++) {
      progress('Membaca bundle ' + (i + 1) + '/' + Math.min(urls.length, LIMIT) + ' …');
      try {
        const js = await request(cfg, urls[i], { accept: '*/*', maxBytes: 4000000 });
        scan(js);
        out.bundles.push({ url: urls[i], bytes: js.length });
      } catch (e) { out.bundles.push({ url: urls[i], error: e.message }); }
    }
    urls.slice(LIMIT).forEach(u => out.bundles.push({ url: u, skipped: true }));

    progress('Membaca /api/config …');
    try { out.config = await json(cfg, '/api/config', { cookie: cred.cookie }); } catch (e) { out.configError = e.message; }

    out.endpoints = Array.from(eps).filter(p => p.length > 5).sort();
    out.hosts = Array.from(hosts).sort();
    MARKERS.forEach(k => { out.markers[k] = !!found[k]; });
    return out;
  }

  /* ---------- sesi & model ---------- */
  let sessCache = null;
  const clearSession = () => { sessCache = null; };

  function jwtUser(t) {
    try {
      const p = JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return String(p.id || p.user_id || p.sub || '');
    } catch (e) { return ''; }
  }

  async function getSession(cfg, cred) {
    const key = (cred.token || '') + '|' + (cred.cookie || '');
    if (sessCache && sessCache.key === key && Date.now() - sessCache.at < 600000) return sessCache.s;
    let s;
    if (cred.token) {
      s = { token: cred.token, email: '', role: '', userId: cred.userId || jwtUser(cred.token), from: 'token' };
    } else {
      const d = await json(cfg, '/api/v1/auths/', { cookie: cred.cookie });
      if (!d.token) throw new Error('Tidak ada token dari /api/v1/auths/ — cookie mungkin bukan sesi login');
      s = { token: d.token, email: d.email || '', role: d.role || 'guest', userId: cred.userId || d.id || '', from: cred.cookie ? 'cookie' : 'tamu' };
    }
    sessCache = { key, at: Date.now(), s };
    return s;
  }

  async function getModels(cfg, cred) {
    const s = await getSession(cfg, cred);
    const d = await json(cfg, '/api/models', { token: s.token, cookie: cred.cookie });
    return (d.data || []).map(m => ({ id: m.id, name: m.name || m.id, owned_by: m.owned_by || '' }));
  }

  /* ---------- signature ---------- */
  const toHex = bytes => Array.from(bytes).map(b => ('0' + b.toString(16)).slice(-2)).join('');
  function utf8b64(s) {
    const bytes = new TextEncoder().encode(s);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  async function hmac(key, msg) {
    const enc = new TextEncoder();
    const raw = key instanceof Uint8Array ? key : enc.encode(key);
    const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
  }
  // signature = HMAC( HMAC(SECRET, floor(ts/300000)), sortedPayload|base64(text)|ts )
  // opts.keyMode: 'raw' (sesuai zai-chat.js) atau 'hex' (kunci perantara dipakai sebagai string hex)
  async function makeSignature(text, opts) {
    opts = opts || {};
    const ts = String(Date.now());
    const reqId = opts.requestId || uuid();
    const sorted = 'requestId,' + reqId + ',timestamp,' + ts + ',user_id,' + (opts.userId || '');
    const b = sorted + '|' + utf8b64(String(text)) + '|' + ts;
    const inner = await hmac(SIGN_SECRET, String(Math.floor(Number(ts) / 300000)));
    const sig = toHex(await hmac(opts.keyMode === 'hex' ? toHex(inner) : inner, b));
    return { timestamp: ts, signature: sig, sortedPayload: sorted, requestId: reqId, query: 'signature_timestamp=' + ts };
  }

  /* ---------- SSE ---------- */
  function makeSSE(onDelta) {
    let buf = '', error = null;
    function handle(line) {
      if (line.indexOf('data:') !== 0) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let d;
      try { d = JSON.parse(payload); } catch (e) { return; }
      let node = d;
      if (d.data && d.data.data) node = d.data.data; else if (d.data) node = d.data;
      const err = node.error || d.error || (d.data && d.data.error);
      if (err) { error = err; return; }
      let delta = '', phase = node.phase || '';
      if (node.choices && node.choices[0]) {
        const c = node.choices[0];
        delta = (c.delta && c.delta.content) || (c.message && c.message.content) || '';
        phase = phase || (c.delta && c.delta.phase) || '';
      } else if (typeof node.delta_content === 'string') delta = node.delta_content;
      else if (node.delta && typeof node.delta.content === 'string') delta = node.delta.content;
      else if (typeof node.content === 'string') delta = node.content;
      else if (node.message && typeof node.message.content === 'string') delta = node.message.content;
      if (delta) onDelta(delta, phase);
    }
    return {
      feed(t) { buf += t; const parts = buf.split('\n'); buf = parts.pop(); parts.forEach(l => handle(l.replace(/\r$/, ''))); },
      end() { if (buf) handle(buf.replace(/\r$/, '')); buf = ''; },
      get error() { return error; }
    };
  }

  function explain(code, msg) {
    if (code === 'FRONTEND_CAPTCHA_REQUIRED' || /captcha/i.test(String(msg))) {
      return 'Server meminta verifikasi captcha (slider). Selesaikan di browser chat.z.ai dengan akun sendiri, lalu tempel captcha_verify_param di Pengaturan. Aplikasi ini tidak melewati captcha.';
    }
    return 'Endpoint chat butuh token login asli, X-Signature, dan captcha_verify_param bila diminta server. Cek Pengaturan > Akun.';
  }

  /* ---------- chat ---------- */
  // o: {messages, text, model, params, extra, features, chatId, sessionId, path, signal}; cb: {onDelta(text, phase)}
  async function chat(cfg, cred, o, cb) {
    let s;
    try { s = await getSession(cfg, cred); }
    catch (e) { return { ok: false, error: e.message, note: 'Gagal mendapatkan sesi. Cek koneksi atau kredensial di Pengaturan.' }; }
    const sig = await makeSignature(o.text, { userId: s.userId, keyMode: cfg.sigKey });
    const body = {
      stream: true, model: o.model || cfg.model, messages: o.messages, signature_prompt: o.text,
      params: o.params || {}, extra: o.extra || {}, features: o.features || {},
      id: uuid(), chat_id: o.chatId || uuid(), session_id: o.sessionId || uuid(),
      background_tasks: { title_generation: false, tags_generation: false }
    };
    if (cred.captchaParam) body.captcha_verify_param = cred.captchaParam;
    const path = (o.path || '/api/v2/chat/completions') + '?' + sig.query;
    const sse = makeSSE(cb.onDelta);
    try {
      await request(cfg, path, {
        method: 'POST', token: s.token, cookie: cred.cookie, accept: 'text/event-stream, application/json',
        body, headers: { 'X-Signature': sig.signature }, signal: o.signal, onChunk: t => sse.feed(t)
      });
      sse.end();
    } catch (e) {
      if (e.name === 'AbortError') return { ok: false, aborted: true };
      let code = '', msg = e.message;
      try {
        const j = JSON.parse(e.body || '');
        const er = j.error || j;
        code = er.code || er.error_code || '';
        msg = er.detail || er.message || msg;
      } catch (x) { /* bukan JSON */ }
      return { ok: false, error: msg, errorCode: code, note: explain(code, msg) };
    }
    const err = sse.error;
    if (err) {
      const code = err.code || err.error_code || '';
      const msg = typeof err === 'string' ? err : (err.detail || err.message || code || 'Error dari server');
      return { ok: false, error: msg, errorCode: code, note: explain(code, msg) };
    }
    return { ok: true };
  }

  g.Zai = { request, json, analyze, getSession, getModels, clearSession, makeSignature, chat, uuid };
})(window);
