/* app.js — UI XavierStudio: percakapan, sidebar, chat streaming, pengaturan */
(function () {
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = Md.esc;
  const ICON = window.ICON;

  /* ---------- penyimpanan ---------- */
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* penuh / diblokir */ } }
  };
  const DEF = {
    theme: 'auto', model: 'glm-5.4', token: '', cookie: '', userId: '', captcha: '',
    customMessages: '', params: '', extra: '', features: '',
    base: 'https://z.ai', apiBase: 'https://chat.z.ai', feVersion: 'prod-fe-1.2.47',
    path: '/api/v2/chat/completions', sigKey: 'raw'
  };
  let S = Object.assign({}, DEF, LS.get('xs.settings', {}));
  let convs = LS.get('xs.convs', []);
  let activeId = LS.get('xs.active', null);
  let models = LS.get('xs.models', []);
  let run = null;       // {ctrl, conv, ai, idx} saat streaming
  let stick = true;     // ikut gulir ke bawah
  let sheet = null;

  convs.forEach(c => c.messages.forEach(m => { m.pending = false; }));
  const cfg = () => ({ base: S.base, apiBase: S.apiBase, feVersion: S.feVersion, model: S.model, sigKey: S.sigKey });
  const cred = () => ({ token: S.token.trim(), cookie: S.cookie.trim(), userId: S.userId.trim(), captchaParam: S.captcha.trim() });
  const saveSettings = () => LS.set('xs.settings', S);
  const persist = () => { LS.set('xs.convs', convs); LS.set('xs.active', activeId); };
  const getConv = () => convs.find(c => c.id === activeId) || null;

  /* ---------- util ---------- */
  let toastT;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400);
  }
  async function copyText(text) {
    try {
      if (window.Native) { window.Native.copy(text); return true; }
      await navigator.clipboard.writeText(text); return true;
    } catch (e) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta);
        ta.select(); document.execCommand('copy'); ta.remove(); return true;
      } catch (x) { return false; }
    }
  }
  function flash(btn, label) {
    const old = btn.innerHTML;
    btn.innerHTML = ICON.check + '<span>' + label + '</span>'; btn.classList.add('ok');
    setTimeout(() => { btn.innerHTML = old; btn.classList.remove('ok'); }, 1600);
  }
  function jsonField(str, label, type) {
    str = (str || '').trim();
    if (!str) return null;
    let v;
    try { v = JSON.parse(str); } catch (e) { throw new Error(label + ' bukan JSON yang valid'); }
    const ok = type === 'array' ? Array.isArray(v) : (v && typeof v === 'object' && !Array.isArray(v));
    if (!ok) throw new Error(label + ' harus berupa ' + (type === 'array' ? 'array JSON' : 'objek JSON'));
    return v;
  }
  const greet = () => { const h = new Date().getHours(); return h < 4 ? 'Selamat malam' : h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 19 ? 'Selamat sore' : 'Selamat malam'; };
  const titleFrom = t => { t = t.replace(/\s+/g, ' ').trim(); return t.length > 48 ? t.slice(0, 48) + '…' : t; };
  const narrow = () => window.innerWidth < 900;

  /* ---------- tema ---------- */
  function systemDark() {
    try { if (window.Native) return !!window.Native.isDark(); } catch (e) { /* lanjut */ }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function applyTheme() {
    const dark = S.theme === 'dark' || (S.theme === 'auto' && systemDark());
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    try { if (window.Native) window.Native.setBars(bg, dark); } catch (e) { /* abaikan */ }
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.theme === 'auto') applyTheme(); });
  window.onSystemTheme = () => { if (S.theme === 'auto') applyTheme(); };

  /* ---------- sidebar ---------- */
  const setSidebar = open => $('#app').classList.toggle('sb-open', open);
  const sbOpen = () => $('#app').classList.contains('sb-open');
  matchMedia('(min-width:900px)').addEventListener('change', e => setSidebar(e.matches));

  function renderSidebar() {
    const list = $('#convlist');
    if (!convs.length) { list.innerHTML = '<div class="empty-note">Belum ada percakapan</div>'; return; }
    list.innerHTML = convs.slice().sort((a, b) => b.updatedAt - a.updatedAt).map(c =>
      '<div class="conv' + (c.id === activeId ? ' active' : '') + '" data-id="' + c.id + '">' +
      '<span class="conv-title">' + esc(c.title) + '</span>' +
      '<button class="icon-btn conv-del" data-del="' + c.id + '" aria-label="Hapus percakapan">' + ICON.trash + '</button></div>').join('');
  }

  function newChat() {
    if (run && getConv() === run.conv) { /* tetap boleh: stream lanjut di latar */ }
    activeId = null; persist(); renderSidebar(); renderChat(true);
    if (narrow()) setSidebar(false);
    $('#input').focus();
  }
  function openConv(id) {
    activeId = id; persist(); renderSidebar(); renderChat(true);
    if (narrow()) setSidebar(false);
  }
  async function deleteConv(id) {
    const c = convs.find(x => x.id === id); if (!c) return;
    if (!(await confirmDialog('Hapus percakapan?', '“' + c.title + '” akan dihapus permanen dari perangkat ini.', 'Hapus'))) return;
    if (run && run.conv === c) stopRun();
    convs = convs.filter(x => x.id !== id);
    if (activeId === id) activeId = null;
    persist(); renderSidebar(); renderChat(true);
  }

  /* ---------- render chat ---------- */
  function msgHTML(m, i, isLast) {
    if (m.role === 'user') return '<div class="msg user" data-i="' + i + '"><div class="bubble">' + esc(m.content).replace(/\n/g, '<br>') + '</div></div>';
    const open = m.thinkOpen != null ? m.thinkOpen : (m.pending && !m.content);
    return '<div class="msg ai" data-i="' + i + '"><div class="ai-mark">' + ICON.spark + '</div><div class="ai-body">' +
      (m.thinking ? '<details class="think"' + (open ? ' open' : '') + '><summary>Proses berpikir</summary><div class="think-body">' + esc(m.thinking) + '</div></details>' : '') +
      '<div class="md">' + Md.render(m.content) + (m.pending && !m.content && !m.thinking ? '<span class="dots"><i></i><i></i><i></i></span>' : '') + '</div>' +
      (m.error ? '<div class="err">' + esc(m.error) + '</div>' : '') +
      (m.pending ? '' : '<div class="msg-actions"><button class="act" data-copymsg aria-label="Salin jawaban">' + ICON.copy + '<span>Salin</span></button>' +
        (isLast ? '<button class="act" data-regen aria-label="Ulangi jawaban">' + ICON.refresh + '<span>Ulangi</span></button>' : '') + '</div>') +
      '</div></div>';
  }

  function emptyHTML() {
    const noCred = !S.token.trim() && !S.cookie.trim();
    return '<div class="hello"><div class="hello-mark">' + ICON.spark + '</div><h1>' + greet() + ', ada yang bisa dibantu?</h1>' +
      '<p>Model: <b>' + esc(S.model) + '</b>' + (noCred ? ' · Mode tamu. <a data-open-settings>Masuk</a> untuk akses penuh.' : '') + '</p></div>';
  }

  function renderChat(forceBottom) {
    const c = getConv(), box = $('#messages'), sc = $('#scroll');
    $('#title').textContent = c ? c.title : 'XavierStudio';
    if (!c || !c.messages.length) {
      sc.classList.add('is-empty'); box.innerHTML = emptyHTML();
    } else {
      sc.classList.remove('is-empty');
      const last = c.messages.length - 1;
      box.innerHTML = c.messages.map((m, i) => msgHTML(m, i, i === last)).join('');
    }
    if (forceBottom) { stick = true; sc.scrollTop = sc.scrollHeight; }
    updateSendBtn();
  }

  function replaceMsg(idx) {
    const c = getConv(); if (!c) return;
    const el = $('#messages .msg[data-i="' + idx + '"]'); if (!el) return;
    el.outerHTML = msgHTML(c.messages[idx], idx, idx === c.messages.length - 1);
  }
  const scrollBottom = force => { const sc = $('#scroll'); if (force || stick) sc.scrollTop = sc.scrollHeight; };

  let raf = 0, lastSave = 0;
  function scheduleRender() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (!run) return;
      if (getConv() === run.conv) { replaceMsg(run.idx); scrollBottom(false); }
      if (Date.now() - lastSave > 3000) { persist(); lastSave = Date.now(); }
    });
  }

  /* ---------- kirim & streaming ---------- */
  function buildRequest(c) {
    const custom = jsonField(S.customMessages, 'Custom messages', 'array') || [];
    const params = jsonField(S.params, 'Params', 'object') || {};
    const extra = jsonField(S.extra, 'Extra', 'object') || {};
    const features = jsonField(S.features, 'Features', 'object') || {};
    const hist = c.messages.filter(m => m.content && m.content.trim() && !(m.role === 'assistant' && m.error && !m.content))
      .map(m => ({ role: m.role, content: m.content }));
    const lastUser = hist.slice().reverse().find(m => m.role === 'user');
    return { model: S.model, messages: custom.concat(hist), text: lastUser ? lastUser.content : '', params, extra, features, path: S.path };
  }

  async function send(text) {
    text = text.trim();
    if (!text || run) return;
    let c = getConv();
    if (!c) {
      c = { id: Zai.uuid(), title: titleFrom(text), createdAt: Date.now(), updatedAt: Date.now(), model: S.model, chatId: Zai.uuid(), sessionId: Zai.uuid(), messages: [] };
      convs.push(c); activeId = c.id;
    }
    c.messages.push({ role: 'user', content: text });
    await runAssistant(c);
  }

  async function runAssistant(c) {
    let req;
    try { req = buildRequest(c); } catch (e) { toast(e.message); persist(); renderSidebar(); renderChat(true); return; }
    const ai = { role: 'assistant', content: '', thinking: '', pending: true };
    c.messages.push(ai); c.updatedAt = Date.now(); c.model = S.model;
    const ctrl = new AbortController();
    run = { ctrl, conv: c, ai, idx: c.messages.length - 1 };
    persist(); renderSidebar(); renderChat(true);

    const res = await Zai.chat(cfg(), cred(), Object.assign(req, { signal: ctrl.signal, chatId: c.chatId, sessionId: c.sessionId }), {
      onDelta: (t, phase) => {
        if (phase === 'thinking') ai.thinking += t.replace(/<[^>]*>/g, '').replace(/^> ?/gm, '');
        else ai.content += t.replace(/<\/?(?:details|summary)[^>]*>/g, '');
        scheduleRender();
      }
    });

    ai.pending = false;
    if (!res.ok && !res.aborted) ai.error = res.error + (res.note ? '\n' + res.note : '');
    else if (res.ok && !ai.content.trim() && !ai.thinking.trim()) ai.content = '_(Server tidak mengirim isi jawaban.)_';
    if (!ai.content.trim() && !ai.thinking.trim() && res.aborted) c.messages.pop();
    c.updatedAt = Date.now();
    run = null; persist(); renderSidebar();
    if (getConv() === c) { renderChat(false); scrollBottom(false); }
  }

  function stopRun() { if (run) run.ctrl.abort(); }

  function regenerate() {
    const c = getConv(); if (!c || run) return;
    while (c.messages.length && c.messages[c.messages.length - 1].role === 'assistant') c.messages.pop();
    if (c.messages.length) runAssistant(c);
  }

  /* ---------- composer ---------- */
  const ta = $('#input');
  function autosize() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 180) + 'px'; updateSendBtn(); }
  function updateSendBtn() {
    const b = $('#send'), busy = !!run;
    b.innerHTML = busy ? ICON.stop : ICON.up;
    b.disabled = !busy && !ta.value.trim();
    b.setAttribute('aria-label', busy ? 'Hentikan' : 'Kirim');
  }
  function onSend() { const t = ta.value; if (!t.trim()) return; ta.value = ''; autosize(); send(t); }
  ta.addEventListener('input', autosize);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); onSend(); }
  });
  $('#send').addEventListener('click', () => { if (run) stopRun(); else onSend(); });

  $('#scroll').addEventListener('scroll', () => { const s = $('#scroll'); stick = s.scrollHeight - s.scrollTop - s.clientHeight < 90; });
  $('#messages').addEventListener('click', async e => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { if (await copyText(cp.closest('.codeblock').querySelector('code').textContent)) flash(cp, 'Tersalin'); else toast('Gagal menyalin'); return; }
    const mc = e.target.closest('[data-copymsg]');
    if (mc) {
      const c = getConv(), m = c && c.messages[+mc.closest('.msg').dataset.i];
      if (m && await copyText(m.content)) flash(mc, 'Tersalin'); return;
    }
    if (e.target.closest('[data-regen]')) { regenerate(); return; }
    if (e.target.closest('[data-open-settings]')) openSettings();
  });
  $('#messages').addEventListener('toggle', e => {
    const d = e.target; if (!d.classList || !d.classList.contains('think')) return;
    const c = getConv(), msg = d.closest('.msg'); if (!c || !msg) return;
    const m = c.messages[+msg.dataset.i]; if (m) m.thinkOpen = d.open;
  }, true);

  /* ---------- sheet & dialog ---------- */
  function openSheet(o) {
    closeSheet(true);
    const ov = document.createElement('div');
    ov.className = 'overlay' + (o.center ? ' center' : '');
    ov.innerHTML = '<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-head"><h2>' + esc(o.title) +
      '</h2><button class="icon-btn" data-x aria-label="Tutup">' + ICON.close + '</button></div><div class="sheet-body">' + o.html + '</div>' +
      (o.foot ? '<div class="sheet-foot">' + o.foot + '</div>' : '') + '</div>';
    ov.addEventListener('click', e => { if (e.target === ov || e.target.closest('[data-x]')) closeSheet(); });
    $('#sheets').appendChild(ov);
    requestAnimationFrame(() => ov.classList.add('show'));
    sheet = { el: ov, onClose: o.onClose };
    return ov;
  }
  function closeSheet(now) {
    if (!sheet) return;
    const s = sheet; sheet = null;
    if (s.onClose) s.onClose();
    if (now) { s.el.remove(); return; }
    s.el.classList.remove('show'); setTimeout(() => s.el.remove(), 230);
  }
  function confirmDialog(title, msg, okText) {
    return new Promise(resolve => {
      let done = false;
      const fin = v => { if (done) return; done = true; closeSheet(); resolve(v); };
      const el = openSheet({
        title, center: true, html: '<p class="dlg-msg">' + esc(msg) + '</p>',
        foot: '<button class="btn" data-no>Batal</button><button class="btn danger" data-yes>' + esc(okText || 'Hapus') + '</button>',
        onClose: () => { if (!done) { done = true; resolve(false); } }
      });
      $('[data-yes]', el).onclick = () => fin(true);
      $('[data-no]', el).onclick = () => fin(false);
    });
  }

  /* ---------- model ---------- */
  const modelLabel = () => { const m = models.find(x => x.id === S.model); return (m && m.name) || S.model; };
  const updateModelChip = () => { $('#model-name').textContent = modelLabel(); };

  async function loadModels(silent) {
    try {
      const list = await Zai.getModels(cfg(), cred());
      if (list.length) { models = list; LS.set('xs.models', models); updateModelChip(); }
      return true;
    } catch (e) { if (!silent) toast('Gagal memuat model: ' + e.message); return false; }
  }

  function openModels() {
    const el = openSheet({
      title: 'Pilih model',
      html: '<div class="mlist" id="mlist"></div><div class="field"><label for="m-custom">ID model lain (manual)</label><input id="m-custom" placeholder="contoh: glm-4.6" autocapitalize="off" autocomplete="off"></div>',
      foot: '<button class="btn" id="m-reload">Muat ulang</button><button class="btn primary" id="m-use">Pakai ID manual</button>'
    });
    const draw = () => {
      const list = models.length ? models : [{ id: S.model, name: S.model, owned_by: '' }];
      $('#mlist', el).innerHTML = list.map(m => '<button class="mitem' + (m.id === S.model ? ' on' : '') + '" data-id="' + esc(m.id) + '"><span>' +
        esc(m.name) + (m.name !== m.id || m.owned_by ? '<small>' + esc(m.id) + (m.owned_by ? ' · ' + esc(m.owned_by) : '') + '</small>' : '') +
        '</span>' + (m.id === S.model ? '<span class="tick">' + ICON.check + '</span>' : '') + '</button>').join('');
    };
    draw();
    $('#mlist', el).addEventListener('click', e => {
      const b = e.target.closest('.mitem'); if (!b) return;
      S.model = b.dataset.id; saveSettings(); updateModelChip(); closeSheet();
      if (!getConv() || !getConv().messages.length) renderChat(false);
    });
    $('#m-use', el).onclick = () => {
      const v = $('#m-custom', el).value.trim(); if (!v) return toast('Isi ID model dulu');
      S.model = v; saveSettings(); updateModelChip(); closeSheet(); if (!getConv()) renderChat(false);
    };
    $('#m-reload', el).onclick = async () => { toast('Memuat model…'); if (await loadModels(false)) { draw(); toast('Daftar model diperbarui'); } };
    if (!models.length) loadModels(true).then(() => { if (sheet && sheet.el === el) draw(); });
  }

  /* ---------- pengaturan ---------- */
  const fld = (id, label, val, o) => {
    o = o || {};
    return '<div class="field"><label for="' + id + '">' + label + '</label>' + (o.area
      ? '<textarea id="' + id + '" spellcheck="false" autocapitalize="off" placeholder="' + esc(o.ph || '') + '">' + esc(val) + '</textarea>'
      : '<input id="' + id + '" type="' + (o.type || 'text') + '" value="' + esc(val) + '" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="' + esc(o.ph || '') + '">') + '</div>';
  };

  function openSettings() {
    if (narrow()) setSidebar(false);
    const el = openSheet({
      title: 'Pengaturan',
      html:
        '<div class="sec"><h3>Tampilan</h3><div class="seg" id="s-theme">' +
        [['auto', 'Otomatis'], ['light', 'Terang'], ['dark', 'Gelap']].map(t => '<button data-t="' + t[0] + '" class="' + (S.theme === t[0] ? 'on' : '') + '">' + t[1] + '</button>').join('') + '</div></div>' +
        '<div class="sec"><h3>Akun Z.ai</h3><p class="hint">Data masuk hanya disimpan di perangkat ini. Tanpa token atau cookie, aplikasi mencoba mode tamu.</p>' +
        (window.Native ? '<button class="btn block" id="s-login" style="margin-bottom:14px">' + ICON.login + '<span>Masuk lewat browser Z.ai</span></button>' : '') +
        fld('s-token', 'Token (Bearer)', S.token, { type: 'password' }) + fld('s-cookie', 'Cookie sesi', S.cookie, { area: true, ph: 'token=...; ...' }) +
        fld('s-user', 'User ID (opsional, untuk signature)', S.userId) + fld('s-captcha', 'captcha_verify_param (jika diminta server)', S.captcha) +
        '<button class="btn block" id="s-test">Uji koneksi</button><p class="status" id="s-status"></p></div>' +
        '<div class="sec"><h3>Parameter permintaan</h3><p class="hint">Opsional, format JSON.</p>' +
        fld('s-custom', 'Custom messages (array, disisipkan sebelum riwayat)', S.customMessages, { area: true, ph: '[{"role":"system","content":"Jawab singkat."}]' }) +
        fld('s-params', 'params', S.params, { area: true, ph: '{"temperature":0.7}' }) +
        fld('s-extra', 'extra', S.extra, { area: true, ph: '{}' }) + fld('s-features', 'features', S.features, { area: true, ph: '{"enable_thinking":true}' }) + '</div>' +
        '<div class="sec"><h3>Lanjutan</h3>' +
        fld('s-apibase', 'API base', S.apiBase) + fld('s-base', 'Situs publik', S.base) + fld('s-fe', 'X-FE-Version', S.feVersion) + fld('s-path', 'Path chat', S.path) +
        '<div class="field"><label for="s-sigkey">Kunci perantara signature</label><select id="s-sigkey"><option value="raw"' + (S.sigKey === 'raw' ? ' selected' : '') +
        '>Byte mentah (sesuai zai-chat.js)</option><option value="hex"' + (S.sigKey === 'hex' ? ' selected' : '') + '>String hex (coba bila signature ditolak)</option></select></div></div>' +
        '<div class="sec"><h3>Data</h3><button class="btn block" id="s-clear" style="color:var(--danger)">Hapus semua percakapan</button></div>',
      foot: '<button class="btn" data-x>Batal</button><button class="btn primary" id="s-save">Simpan</button>'
    });
    const v = id => $('#' + id, el).value;
    $('#s-theme', el).addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      S.theme = b.dataset.t; saveSettings(); applyTheme();
      $$('#s-theme button', el).forEach(x => x.classList.toggle('on', x === b));
    });
    const lg = $('#s-login', el); if (lg) lg.onclick = () => window.Native.openLogin();
    $('#s-test', el).onclick = async () => {
      const out = $('#s-status', el); out.textContent = 'Menguji…';
      const prev = { token: S.token, cookie: S.cookie, userId: S.userId, apiBase: S.apiBase, base: S.base };
      S.token = v('s-token'); S.cookie = v('s-cookie'); S.userId = v('s-user'); S.apiBase = v('s-apibase').trim() || DEF.apiBase; S.base = v('s-base').trim() || DEF.base;
      try {
        Zai.clearSession();
        const s = await Zai.getSession(cfg(), cred());
        out.textContent = 'Tersambung · sumber: ' + s.from + (s.role ? ' · peran: ' + s.role : '') + (s.email ? ' · ' + s.email : '');
      } catch (e) { out.textContent = 'Gagal: ' + e.message; }
      Object.assign(S, prev); Zai.clearSession();
    };
    $('#s-clear', el).onclick = async () => {
      if (!(await confirmDialog('Hapus semua percakapan?', 'Semua percakapan di perangkat ini akan dihapus permanen.', 'Hapus semua'))) return;
      if (run) stopRun();
      convs = []; activeId = null; persist(); renderSidebar(); renderChat(true); toast('Semua percakapan dihapus');
    };
    $('#s-save', el).onclick = () => {
      try {
        jsonField(v('s-custom'), 'Custom messages', 'array'); jsonField(v('s-params'), 'Params', 'object');
        jsonField(v('s-extra'), 'Extra', 'object'); jsonField(v('s-features'), 'Features', 'object');
      } catch (e) { return toast(e.message); }
      Object.assign(S, {
        token: v('s-token').trim(), cookie: v('s-cookie').trim(), userId: v('s-user').trim(), captcha: v('s-captcha').trim(),
        customMessages: v('s-custom'), params: v('s-params'), extra: v('s-extra'), features: v('s-features'),
        apiBase: v('s-apibase').trim() || DEF.apiBase, base: v('s-base').trim() || DEF.base, feVersion: v('s-fe').trim() || DEF.feVersion,
        path: v('s-path').trim() || DEF.path, sigKey: v('s-sigkey')
      });
      saveSettings(); Zai.clearSession(); applyTheme(); closeSheet(); toast('Pengaturan disimpan');
      if (!getConv() || !getConv().messages.length) renderChat(false);
      loadModels(true);
    };
  }

  window.onLoginResult = (cookie, token) => {
    if (cookie) S.cookie = cookie;
    if (token) S.token = token;
    saveSettings(); Zai.clearSession();
    Zai.getSession(cfg(), cred()).then(s => { toast('Login tersimpan · ' + (s.role || s.from)); loadModels(true); renderChat(false); })
      .catch(e => toast('Login tersimpan, tetapi sesi gagal: ' + e.message));
  };

  /* ---------- info Z.ai ---------- */
  function renderAnalysis(r) {
    const list = a => a.map(x => '<div>' + esc(x) + '</div>').join('');
    let h = '<div class="sec"><h3>Situs</h3>' + r.sites.map(s => s.error
      ? '<dl class="kv"><dt>URL</dt><dd>' + esc(s.url) + '</dd><dt>Error</dt><dd>' + esc(s.error) + '</dd></dl>'
      : '<dl class="kv"><dt>URL</dt><dd>' + esc(s.url) + '</dd><dt>Judul</dt><dd>' + esc(s.title || '-') + '</dd><dt>Deskripsi</dt><dd>' + esc(s.description || '-') + '</dd></dl>').join('') + '</div>';
    h += '<div class="sec"><h3>API</h3><dl class="kv"><dt>API base</dt><dd>' + esc(r.apiBase) + '</dd><dt>API resmi</dt><dd>' + esc(r.officialApi) +
      '</dd><dt>Versi frontend</dt><dd>' + esc(r.feVersion || 'tidak terdeteksi') + '</dd></dl>' +
      (r.hosts.length ? '<details class="det"><summary>Host terdeteksi (' + r.hosts.length + ')</summary><div class="list">' + list(r.hosts) + '</div></details>' : '') + '</div>';
    const ok = r.bundles.filter(b => !b.error && !b.skipped).length;
    h += '<div class="sec"><h3>JavaScript bundle</h3><details class="det"><summary>' + r.bundles.length + ' ditemukan, ' + ok + ' dibaca</summary><div class="list">' +
      list(r.bundles.map(b => b.url + (b.error ? ' — gagal' : b.skipped ? ' — dilewati' : ' — ' + Math.round(b.bytes / 1024) + ' KB'))) + '</div></details></div>';
    h += '<div class="sec"><h3>Endpoint frontend</h3><details class="det"><summary>Dari bundle (' + r.endpoints.length + ')</summary><div class="list">' + (r.endpoints.length ? list(r.endpoints) : '<div>Tidak ada</div>') + '</div></details>' +
      '<details class="det"><summary>Endpoint yang dipakai aplikasi (' + r.knownPaths.length + ')</summary><div class="list">' + list(r.knownPaths) + '</div></details></div>';
    h += '<div class="sec"><h3>Penanda request</h3><div class="tags">' + Object.keys(r.markers).map(k => '<span class="tag' + (r.markers[k] ? ' ok' : '') + '">' + (r.markers[k] ? '✓ ' : '· ') + esc(k) + '</span>').join('') + '</div></div>';
    h += '<div class="sec"><h3>Struktur request chat</h3>' + Md.codeBlock(JSON.stringify(r.requestShape, null, 2), 'json') + '</div>';
    h += '<div class="sec"><h3>/api/config</h3>' + (r.config ? Md.codeBlock(JSON.stringify(r.config, null, 2).slice(0, 6000), 'json') : '<p class="hint">' + esc(r.configError || 'Tidak tersedia') + '</p>') + '</div>';
    return h;
  }

  function openInfo() {
    if (narrow()) setSidebar(false);
    const el = openSheet({
      title: 'Info Z.ai',
      html: '<p class="hint">Mengambil halaman Z.ai, mendeteksi bundle JavaScript, membaca konfigurasi API, dan memetakan endpoint frontend.</p>' +
        '<button class="btn primary block" id="i-run">Analisis situs</button><div id="i-out" style="margin-top:18px"></div>'
    });
    el.addEventListener('click', async e => {
      const cp = e.target.closest('[data-copy]');
      if (cp && await copyText(cp.closest('.codeblock').querySelector('code').textContent)) flash(cp, 'Tersalin');
    });
    $('#i-run', el).onclick = async () => {
      const btn = $('#i-run', el), out = $('#i-out', el);
      btn.disabled = true; out.innerHTML = '<p class="hint" id="i-prog">Memulai…</p>';
      try {
        const r = await Zai.analyze(cfg(), cred(), msg => { const p = $('#i-prog', el); if (p) p.textContent = msg; });
        out.innerHTML = renderAnalysis(r);
      } catch (err) { out.innerHTML = '<div class="err">' + esc(err.message) + '</div>'; }
      btn.disabled = false;
    };
  }

  /* ---------- hook dari Android ---------- */
  window.__back = () => {
    if (sheet) { closeSheet(); return true; }
    if (narrow() && sbOpen()) { setSidebar(false); return true; }
    return false;
  };

  /* ---------- init ---------- */
  function init() {
    $$('[data-icon]').forEach(el => { el.innerHTML = ICON[el.dataset.icon]; });
    applyTheme();
    setSidebar(!narrow());
    $('#sb-open').onclick = () => setSidebar(true);
    $('#sb-close').onclick = () => setSidebar(false);
    $('#scrim').onclick = () => setSidebar(false);
    $('#new-chat').onclick = newChat;
    $('#top-new').onclick = newChat;
    $('#model-btn').onclick = openModels;
    $('#open-settings').onclick = openSettings;
    $('#open-info').onclick = openInfo;
    $('#convlist').addEventListener('click', e => {
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); deleteConv(del.dataset.del); return; }
      const row = e.target.closest('.conv'); if (row) openConv(row.dataset.id);
    });
    if (activeId && !getConv()) activeId = null;
    updateModelChip(); renderSidebar(); renderChat(true); autosize();
    if (!models.length) loadModels(true);
  }
  init();
})();
