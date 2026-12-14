/**
 * Q Browser - Frontend
 * Made by Purav Raj (Quantrexa)
 * All history/bookmarks/settings stored locally (no Chrome, no external browser history).
 */
(() => {
  'use strict';

  // ---------- State ----------
  const DEFAULT_SETTINGS = {
    defaultSearch: 'web',
    safeSearch: true,
    saveHistory: true,
    vpn: true,
    blockPopups: true,
    resultsPerPage: 30,
    aiOverview: true,
    engineChips: true,
    webrtcBlock: true,
    thumbProxy: true,
    restoreTabs: true,
    accent: 'violet',
    fontSize: 'normal',
    defaultZoom: '100',
    agentLang: 'auto',
    motion: true
  };
  const APP_VERSION = '2.2.0';
  const state = {
    view: 'home',
    searchType: 'web',
    lastQuery: '',
    suggestions: [],
    suggIndex: -1,
    settings: Object.assign({}, DEFAULT_SETTINGS, loadJSON('qb_settings', {})),
    history: loadJSON('qb_history', []),
    bookmarks: loadJSON('qb_bookmarks', []),
    user: loadJSON('qb_user', null),
    token: localStorage.getItem('qb_token') || '',
    aiMessages: []
  };

  function loadJSON(key, fallback) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
  }
  function saveJSON(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function domainFromUrl(u) { try { return new URL(u).hostname; } catch { return ''; } }
  function faviconUrl(u) { const d = domainFromUrl(u); return d ? ('/api/favicon?domain=' + encodeURIComponent(d)) : ''; }
  function favHtml(u) {
    const d = domainFromUrl(u);
    if (!d) return '';
    return '<span class="fav-wrap"><span class="fav-letter">' + esc(d.charAt(0).toUpperCase()) + '</span><img class="result-favicon" src="' + esc(faviconUrl(u)) + '" alt="" loading="lazy" onerror="this.remove()"></span>';
  }
  function thumbUrl(u) {
    if (!u) return u;
    return state.settings.thumbProxy === false ? u : '/api/thumb?url=' + encodeURIComponent(u);
  }
  function isLikelyUrl(input) {
    const s = input.trim();
    if (!s) return false;
    if (/^https?:\/\//i.test(s)) return true;
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+/.test(s) && !s.includes(' ')) return true;
    return false;
  }
  function normalizeUrl(input) {
    let s = input.trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (isLikelyUrl(s)) return 'https://' + s;
    return '';
  }

  // ---------- Elements ----------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const addressInput = $('addressInput');
  const suggestionsEl = $('suggestions');
  const homeSearchInput = $('homeSearchInput');
  const resultsList = $('resultsList');
  const resultsMeta = $('resultsMeta');
  const toastEl = $('toast');

  // ---------- Toast ----------
  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2400);
  }

  // ---------- Navigation / Views ----------
  function showView(name) {
    state.view = name;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    $$('.nav-item[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    // close sidebar on mobile
    $('sidebar').classList.remove('open');
    // sync address bar for web view
    if (name !== 'web') {
      // keep address as is
    }
    if (name === 'history') renderHistory();
    if (name === 'bookmarks') renderBookmarks();
    if (name === 'apikeys') renderKeys();
    if (name === 'settings') syncSettingsUI();
  }

  $$('.nav-item[data-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if ((v === 'images' || v === 'videos' || v === 'news') && state.lastQuery) performSearch(state.lastQuery, v);
      else showView(v);
    });
  });
  $('brandHome').addEventListener('click', () => showView('home'));
  $('btnHome').addEventListener('click', () => { showView('home'); addressInput.value = ''; });
  $('mobileMenu').addEventListener('click', () => $('sidebar').classList.toggle('open'));

  // ---------- Settings ----------
  function applySettings() {
    const on = !!state.settings.vpn;
    $('vpnPill').classList.toggle('on', on);
    $('vpnLabel').textContent = on ? 'Q Shield: ON' : 'Q Shield: OFF';
    $('vpnDot').style.background = on ? '#2ee6a6' : '#5a647a';
    document.documentElement.dataset.accent = state.settings.accent || 'violet';
    document.documentElement.dataset.motion = state.settings.motion === false ? 'off' : 'on';
    document.documentElement.style.fontSize = ({ compact: '14px', normal: '16px', large: '18px' })[state.settings.fontSize || 'normal'] || '16px';
    state.searchType = state.settings.defaultSearch || 'web';
    syncSearchTabs();
    updateProxyBtn();
    const pc = $('privateChip');
    if (pc) pc.hidden = !state.settings.privateMode;
  }
  function syncSettingsUI() {
    $('settingDefaultSearch').value = state.settings.defaultSearch || 'web';
    $('settingSafeSearch').checked = !!state.settings.safeSearch;
    $('settingHistory').checked = !!state.settings.saveHistory;
    $('settingVpn').checked = !!state.settings.vpn;
    $('settingPopups').checked = !!state.settings.blockPopups;
    const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
    const setChk = (id, v) => { const el = $(id); if (el) el.checked = v; };
    setVal('settingResultsPerPage', String(state.settings.resultsPerPage || 30));
    setChk('settingAiOverview', state.settings.aiOverview !== false);
    setChk('settingEngineChips', state.settings.engineChips !== false);
    setChk('settingWebrtc', state.settings.webrtcBlock !== false);
    setChk('settingThumbProxy', state.settings.thumbProxy !== false);
    setChk('settingRestoreTabs', state.settings.restoreTabs !== false);
    setChk('settingPrivate', state.settings.privateMode === true);
    setVal('settingAccent', state.settings.accent || 'violet');
    setVal('settingFontSize', state.settings.fontSize || 'normal');
    setVal('settingZoom', String(state.settings.defaultZoom || '100'));
    setVal('settingAgentLang', state.settings.agentLang || 'auto');
    setChk('settingMotion', state.settings.motion !== false);
    setChk('shieldProxyToggle', !!state.settings.vpn);
    setChk('shieldRtcToggle', state.settings.webrtcBlock !== false);
  }
  function saveSettings() { saveJSON('qb_settings', state.settings); applySettings(); }

  $('settingDefaultSearch').addEventListener('change', (e) => { state.settings.defaultSearch = e.target.value; state.searchType = e.target.value; saveSettings(); });
  $('settingSafeSearch').addEventListener('change', (e) => { state.settings.safeSearch = e.target.checked; saveSettings(); showToast(state.settings.safeSearch ? 'Safe search on' : 'Safe search off'); });
  $('settingHistory').addEventListener('change', (e) => { state.settings.saveHistory = e.target.checked; saveSettings(); });
  $('settingVpn').addEventListener('change', (e) => { state.settings.vpn = e.target.checked; saveSettings(); syncSettingsUI(); reloadActiveTab(); showToast(state.settings.vpn ? '🛡️ Q Proxy ON — websites ko real IP nahi jayegi' : 'Q Proxy OFF — direct connection'); });
  $('settingPopups').addEventListener('change', (e) => { state.settings.blockPopups = e.target.checked; saveSettings(); });
  $('btnClearLocal').addEventListener('click', () => {
    if (!confirm('Clear history, bookmarks, and settings from this device?')) return;
    state.history = []; state.bookmarks = [];
    state.settings = Object.assign({}, DEFAULT_SETTINGS);
    saveJSON('qb_history', []); saveJSON('qb_bookmarks', []); saveSettings();
    renderHistory(); renderBookmarks(); syncSettingsUI();
    showToast('Local data cleared');
  });
  $('vpnPill').addEventListener('click', () => openShield());

  // ---------- History & Bookmarks ----------
  function addHistory(entry) {
    if (state.settings.privateMode || !state.settings.saveHistory) return;
    const item = { id: uid(), title: entry.title || entry.url || entry.query || 'Untitled', url: entry.url || '', query: entry.query || '', type: entry.type || 'web', at: new Date().toISOString() };
    // de-dupe recent same url/query
    state.history = state.history.filter(h => !(h.url && item.url && h.url === item.url) && !(h.query && item.query && h.query === item.query && h.type === item.type));
    state.history.unshift(item);
    if (state.history.length > 200) state.history = state.history.slice(0, 200);
    saveJSON('qb_history', state.history);
  }
  function renderHistory() {
    const list = $('historyList');
    if (!state.history.length) {
      list.innerHTML = '<div class="empty-state"><div class="empty-icon">🕘</div><h3>No history yet</h3><p>Pages you visit will appear here (stored only on this device).</p></div>';
      return;
    }
    list.innerHTML = state.history.map(h => `
      <div class="list-card">
        <div class="list-card-main" data-hid="${h.id}">
          <div class="list-card-title">${esc(h.title)}</div>
          <div class="list-card-url">${esc(h.url || (h.query ? ('Search: ' + h.query) : ''))}</div>
          <div class="list-card-meta">${new Date(h.at).toLocaleString()}</div>
        </div>
        <div class="list-card-actions">
          <button class="small-btn danger" data-del-history="${h.id}" title="Remove">✕</button>
        </div>
      </div>`).join('');
    list.querySelectorAll('[data-hid]').forEach(el => el.addEventListener('click', () => {
      const h = state.history.find(x => x.id === el.dataset.hid);
      if (!h) return;
      if (h.url) openUrl(h.url);
      else if (h.query) performSearch(h.query, h.type || 'web');
    }));
    list.querySelectorAll('[data-del-history]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.history = state.history.filter(x => x.id !== btn.dataset.delHistory);
      saveJSON('qb_history', state.history); renderHistory();
    }));
  }
  $('clearHistory').addEventListener('click', () => {
    if (!confirm('Clear all history?')) return;
    state.history = []; saveJSON('qb_history', state.history); renderHistory(); showToast('History cleared');
  });

  function isBookmarked(url) { return state.bookmarks.some(b => b.url === url); }
  function toggleBookmark(url, title) {
    if (!url) { showToast('Nothing to bookmark'); return; }
    const idx = state.bookmarks.findIndex(b => b.url === url);
    if (idx >= 0) { state.bookmarks.splice(idx, 1); saveJSON('qb_bookmarks', state.bookmarks); showToast('Bookmark removed'); }
    else { state.bookmarks.unshift({ id: uid(), url, title: title || url, at: new Date().toISOString() }); saveJSON('qb_bookmarks', state.bookmarks); showToast('Bookmarked'); }
    renderBookmarks();
  }
  function renderBookmarks() {
    const list = $('bookmarksList');
    if (!state.bookmarks.length) {
      list.innerHTML = '<div class="empty-state"><div class="empty-icon">⭐</div><h3>No bookmarks yet</h3><p>Save your favorite pages for quick access.</p></div>';
      return;
    }
    list.innerHTML = state.bookmarks.map(b => `
      <div class="list-card">
        <div class="list-card-main" data-bid="${b.id}">
          <div class="list-card-title">${esc(b.title)}</div>
          <div class="list-card-url">${esc(b.url)}</div>
        </div>
        <div class="list-card-actions">
          <button class="small-btn danger" data-del-bookmark="${b.id}" title="Remove">✕</button>
        </div>
      </div>`).join('');
    list.querySelectorAll('[data-bid]').forEach(el => el.addEventListener('click', () => {
      const b = state.bookmarks.find(x => x.id === el.dataset.bid);
      if (b) openUrl(b.url);
    }));
    list.querySelectorAll('[data-del-bookmark]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      state.bookmarks = state.bookmarks.filter(x => x.id !== btn.dataset.delBookmark);
      saveJSON('qb_bookmarks', state.bookmarks); renderBookmarks();
    }));
  }
  $('clearBookmarks').addEventListener('click', () => {
    if (!confirm('Clear all bookmarks?')) return;
    state.bookmarks = []; saveJSON('qb_bookmarks', state.bookmarks); renderBookmarks(); showToast('Bookmarks cleared');
  });
  $('btnBookmark').addEventListener('click', () => {
    const url = addressInput.value.trim();
    if (isLikelyUrl(url)) toggleBookmark(normalizeUrl(url), domainFromUrl(normalizeUrl(url)));
    else if (state.lastQuery) showToast('Open a page to bookmark it (search results can be opened first).');
    else showToast('Nothing to bookmark');
  });

  // ---------- Web / URL handling (tabs, Q Proxy, reader) ----------
  // Everything opens INSIDE Q Browser in its own tabs — never in system Chrome.
  let tabSeq = 0;
  const webTabs = new Map();
  let activeTabId = null;
  let readerOpen = false;
  let readerUrl = '';
  let zoomPct = 100;

  function proxyOffHosts() { try { return JSON.parse(localStorage.getItem('qb_proxy_off_hosts') || '[]'); } catch (e) { return []; } }
  function saveProxyOffHosts(list) { try { localStorage.setItem('qb_proxy_off_hosts', JSON.stringify(list.slice(-50))); } catch (e) {} }
  function proxyEffectiveFor(u) {
    if (!state.settings.vpn) return false;
    try { return !proxyOffHosts().includes(new URL(u).hostname); } catch (e) { return !!state.settings.vpn; }
  }
  function proxyWrap(u) {
    if (!proxyEffectiveFor(u)) return u;
    return '/api/proxy?url=' + encodeURIComponent(u) + (state.settings.webrtcBlock === false ? '' : '&rtc=0');
  }
  function frameSrc(u) { return u === 'about:blank' ? 'about:blank' : proxyWrap(u); }
  function frameSandboxAttr() {
    // Proxy pages are same-origin content: NO allow-same-origin there, so an
    // opaque-origin frame can never touch the Q app DOM or localStorage.
    // Direct (non-proxy) pages are cross-origin anyway; allow-same-origin
    // there only enables the site's own storage.
    return state.settings.vpn
      ? 'allow-scripts allow-forms allow-downloads allow-modals'
      : 'allow-scripts allow-same-origin allow-forms allow-downloads allow-modals';
  }
  function activeTab() { return webTabs.get(activeTabId) || null; }
  function activeFrame() { const t = activeTab(); return t ? t.iframe : null; }
  function createTab(url) {
    const startUrl = url || 'about:blank';
    if (webTabs.size >= 8) showToast('Max 8 tabs — pehle ek band karo');
    const id = 'tab' + (++tabSeq);
    const iframe = document.createElement('iframe');
    iframe.className = 'web-frame-tab';
    iframe.title = 'Web view';
    iframe.setAttribute('allow', 'fullscreen; autoplay; clipboard-read; clipboard-write');
    iframe.allowFullscreen = true;
    iframe.setAttribute('sandbox', frameSandboxAttr());
    iframe.style.zoom = (parseInt(state.settings.defaultZoom || '100', 10) / 100) || 1;
    iframe.addEventListener('load', () => {
      const t = webTabs.get(id);
      if (!t) return;
      try {
        const prevUrl = t.url;
        const cw = iframe.contentWindow;
        if (cw && cw.location && cw.location.href) {
          const href = cw.location.href;
          if (href.includes('/api/proxy?url=')) {
            try { const real = new URL(href).searchParams.get('url'); if (real) t.url = real; } catch (e) {}
          } else if (href !== 'about:blank') t.url = href;
        }
        if (cw && cw.document && cw.document.title) t.title = cw.document.title;
        if (t.url !== prevUrl && t.url !== 'about:blank') addHistory({ title: t.title || t.url, url: t.url, type: 'page' });
      } catch (e) { /* cross-origin direct page: keep last known url/title */ }
      renderTabs();
      if (activeTabId === id) syncTabChrome();
      persistTabs();
    });
    document.getElementById('webFrames').appendChild(iframe);
    const tab = { id, url: startUrl, title: startUrl === 'about:blank' ? 'New Tab' : (domainFromUrl(startUrl) || startUrl), iframe };
    webTabs.set(id, tab);
    iframe.src = frameSrc(startUrl);
    return tab;
  }
  function activateTab(id) {
    const t = webTabs.get(id);
    if (!t) return;
    activeTabId = id;
    closeReaderSilent();
    webTabs.forEach(x => { x.iframe.style.display = x.id === id ? '' : 'none'; });
    syncTabChrome();
    renderTabs();
    persistTabs();
  }
  function syncTabChrome() {
    const t = activeTab();
    const urlEl = document.getElementById('webviewUrl');
    if (urlEl) urlEl.textContent = t ? t.url : 'about:blank';
    if (t && t.url && t.url !== 'about:blank') addressInput.value = t.url;
    const nth = document.getElementById('newTabHome');
    if (nth) nth.hidden = !(t && t.url === 'about:blank');
    updateZoomLabel();
    updateProxyBtn();
  }
  function renderTabs() {
    const bar = document.getElementById('webTabsBar');
    if (!bar) return;
    bar.innerHTML = [...webTabs.values()].map(t =>
      '<div class="web-tab ' + (t.id === activeTabId ? 'active' : '') + '" data-tab="' + t.id + '">' + favHtml(t.url === 'about:blank' ? '' : t.url) + '<span class="web-tab-title">' + esc(t.title || t.url) + '</span><button class="web-tab-close" data-tab-close="' + t.id + '" title="Tab band karo">×</button></div>'
    ).join('') + '<button class="web-tab-plus" id="webTabPlus" title="Naya Q tab">+</button>';
  }
  function closeTab(id) {
    const t = webTabs.get(id);
    if (!t) return;
    const wasActive = activeTabId === id;
    try { t.iframe.remove(); } catch (e) {}
    webTabs.delete(id);
    if (wasActive) {
      const last = [...webTabs.values()].pop();
      if (last) activateTab(last.id);
      else { activeTabId = null; closeReaderSilent(); showView('home'); }
    }
    renderTabs();
    persistTabs();
  }
  function persistTabs() {
    try {
      if (!state.settings.restoreTabs || state.settings.privateMode) { try { localStorage.removeItem('qb_tabs'); } catch (e) {} return; }
      localStorage.setItem('qb_tabs', JSON.stringify({ tabs: [...webTabs.values()].map(t => ({ url: t.url, title: t.title })), activeId }));
    } catch (e) {}
  }
  function initTabs() {
    const bar = document.getElementById('webTabsBar');
    if (bar) bar.addEventListener('click', (e) => {
      const closeBtn = e.target.closest('[data-tab-close]');
      if (closeBtn) { closeTab(closeBtn.dataset.tabClose); return; }
      if (e.target.closest('#webTabPlus')) { openUrl('about:blank', { newTab: true }); return; }
      const el = e.target.closest('[data-tab]');
      if (el) activateTab(el.dataset.tab);
    });
    zoomPct = parseInt(state.settings.defaultZoom || '100', 10) || 100;
    let restored = false;
    if (state.settings.restoreTabs) {
      try {
        const saved = JSON.parse(localStorage.getItem('qb_tabs') || 'null');
        if (saved && Array.isArray(saved.tabs) && saved.tabs.length) {
          const created = saved.tabs.slice(0, 8).filter(st => st && st.url).map(st => { const t = createTab(st.url); if (st.title) t.title = st.title; return t; });
          restored = created.length > 0;
          if (restored) activateTab(created[0].id);
        }
      } catch (e) {}
    }
    if (!restored) { const t = createTab('about:blank'); activateTab(t.id); }
    updateZoomLabel();
    updateProxyBtn();
  }
  function reloadActiveTab() {
    const t = activeTab();
    if (!t || t.url === 'about:blank') return;
    t.iframe.setAttribute('sandbox', frameSandboxAttr());
    t.iframe.src = frameSrc(t.url);
  }
  function openUrl(url, opts = {}) {
    const u = (normalizeUrl(url) || url || '').trim();
    if (!u || /^javascript:/i.test(u)) return;
    addressInput.value = u;
    if (u !== 'about:blank') addHistory({ title: domainFromUrl(u) || u, url: u, type: 'page' });
    let tab;
    if (opts.newTab || !activeTab()) {
      tab = createTab(u);
    } else {
      tab = activeTab();
      tab.url = u;
      tab.title = domainFromUrl(u) || u;
      tab.iframe.setAttribute('sandbox', frameSandboxAttr());
      tab.iframe.src = frameSrc(u);
    }
    activateTab(tab.id);
    showView('web');
  }

  // webview toolbar
  document.getElementById('webOpenNew').addEventListener('click', () => openUrl('about:blank', { newTab: true }));
  document.getElementById('webFullscreen').addEventListener('click', () => {
    const f = activeFrame();
    if (!f) return;
    if (f.requestFullscreen) f.requestFullscreen().catch(() => {});
    else if (f.webkitRequestFullscreen) f.webkitRequestFullscreen();
  });
  document.getElementById('webClose').addEventListener('click', () => { if (activeTabId) closeTab(activeTabId); });
  document.getElementById('dismissNotice').addEventListener('click', () => document.getElementById('webviewNotice').classList.add('hidden'));

  function updateProxyBtn() {
    const btn = document.getElementById('webProxyToggle');
    const t = activeTab();
    const eff = (t && t.url && t.url !== 'about:blank') ? proxyEffectiveFor(t.url) : !!state.settings.vpn;
    if (btn) {
      btn.classList.toggle('on', eff);
      btn.textContent = eff ? '🛡️ Proxy ON' : '🛡️ Proxy OFF';
    }
    const noticeText = document.getElementById('webviewNoticeText');
    if (noticeText) noticeText.textContent = eff
      ? '🛡️ Proxy ON hai to page Q server se load hota hai — real IP websites ko nahi jati aur saare links Q Browser ke andar hi khulte hain (Chrome me nahi). Kuch sites par page khaali lage to upar Proxy band karke ya 📖 Reader try karo.'
      : '⚠️ Proxy OFF hai — websites ko tumhari real IP dikhegi. Upar 🛡️ Proxy dabao ON karne ke liye.';
  }
  document.getElementById('webProxyToggle').addEventListener('click', () => {
    state.settings.vpn = !state.settings.vpn;
    saveSettings(); syncSettingsUI();
    const t = activeTab();
    if (t && t.url && t.url !== 'about:blank') {
      try {
        const h = new URL(t.url).hostname;
        let list = proxyOffHosts();
        if (state.settings.vpn) list = list.filter(x => x !== h);
        else if (h && !list.includes(h)) list.push(h);
        saveProxyOffHosts(list);
      } catch (e) {}
    }
    reloadActiveTab();
    showToast(state.settings.vpn ? '🛡️ Q Proxy ON — websites ko real IP nahi jayegi' : 'Q Proxy OFF — direct connection (ye site yaad rahegi)');
  });

  // zoom
  function updateZoomLabel() { const el = document.getElementById('webZoomLabel'); if (el) el.textContent = zoomPct + '%'; }
  function setZoom(pct) {
    zoomPct = Math.max(50, Math.min(200, Math.round(pct / 5) * 5));
    const f = activeFrame();
    if (f) f.style.zoom = zoomPct / 100;
    updateZoomLabel();
  }
  document.getElementById('webZoomIn').addEventListener('click', () => setZoom(zoomPct + 10));
  document.getElementById('webZoomOut').addEventListener('click', () => setZoom(zoomPct - 10));
  document.getElementById('webZoomLabel').addEventListener('click', () => setZoom(100));

  // reader mode
  function closeReaderSilent() {
    readerOpen = false;
    const rv = document.getElementById('readerView');
    if (rv) rv.hidden = true;
    const wf = document.getElementById('webFrames');
    if (wf) wf.style.display = '';
  }
  async function openReader() {
    const t = activeTab();
    if (!t || !t.url || t.url === 'about:blank') { showToast('Pehle koi page kholo, phir Reader chalega'); return; }
    readerUrl = t.url;
    const rv = document.getElementById('readerView');
    const body = document.getElementById('readerBody');
    const wf = document.getElementById('webFrames');
    if (wf) wf.style.display = 'none';
    rv.hidden = false;
    readerOpen = true;
    body.innerHTML = '<p style="color:var(--muted)">Page padh raha hoon…</p>';
    document.getElementById('readerStatus').textContent = '';
    try {
      const r = await fetch('/api/read?url=' + encodeURIComponent(t.url));
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Page read nahi ho paya');
      const paras = String(data.text || '').split(/\n+/).map(x => x.trim()).filter(x => x.length > 40);
      body.innerHTML = '<h1>' + esc(data.title || t.url) + '</h1>' + (data.description ? '<p style="color:var(--muted)">' + esc(data.description) + '</p>' : '') + paras.map(p2 => '<p data-orig="' + esc(p2.slice(0, 120)) + '">' + esc(p2) + '</p>').join('');
      if (!paras.length) body.innerHTML = '<p>Is page se zyada text nahi mila. Proxy mode ON karke page kholo to Reader behtar chalega.</p>';
    } catch (e) {
      body.innerHTML = '<p>Page read nahi ho paya: ' + esc(e.message) + '</p>';
    }
  }
  document.getElementById('webReaderBtn').addEventListener('click', openReader);
  document.getElementById('readerBack').addEventListener('click', closeReaderSilent);
  document.getElementById('readerAi').addEventListener('click', () => {
    closeReaderSilent();
    showView('ai');
    sendAiMessage('Is page ko padho aur summarize karo: ' + readerUrl);
  });
  document.getElementById('webAiBtn').addEventListener('click', () => {
    const t = activeTab();
    if (!t || !t.url || t.url === 'about:blank') { showToast('Pehle koi page kholo'); return; }
    showView('ai');
    sendAiMessage('Is page ko padho aur summarize karo: ' + t.url);
  });
  document.getElementById('readerTranslate').addEventListener('click', async () => {
    const paras = [...document.querySelectorAll('#readerBody p[data-orig]')].slice(0, 15);
    if (!paras.length) { showToast('Translate karne ke liye text nahi mila'); return; }
    const status = document.getElementById('readerStatus');
    for (let i = 0; i < paras.length; i++) {
      status.textContent = 'Translate ho raha hai… ' + (i + 1) + '/' + paras.length;
      try {
        const r = await fetch('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: paras[i].textContent.slice(0, 450), from: 'en', to: 'hi' }) });
        const d = await r.json();
        if (d.translated) paras[i].textContent = d.translated;
      } catch (e) { /* keep original paragraph */ }
    }
    status.textContent = 'Translate complete (pehle 15 paragraph)';
  });

  // find in page
  function toggleFindBar(open) {
    const bar = document.getElementById('findBar');
    if (!bar) return;
    bar.hidden = open === false ? true : !bar.hidden;
    if (!bar.hidden) { const inp = document.getElementById('findInput'); if (inp) { inp.focus(); inp.select(); } }
  }
  function doFind(backwards) {
    const inp = document.getElementById('findInput');
    const q = inp ? inp.value.trim() : '';
    if (!q) return;
    try {
      let ok = false;
      if (readerOpen) ok = window.find(q, false, !!backwards, true);
      else {
        const f = activeFrame();
        if (f && f.contentWindow) ok = f.contentWindow.find(q, false, !!backwards, true);
      }
      if (!ok) showToast('Nahi mila — is page par find ke liye Proxy ON karke page kholo ya Reader use karo');
    } catch (e) { showToast('Is page par find nahi chal raha (cross-origin). Reader mode try karo.'); }
  }
  document.getElementById('webFindBtn').addEventListener('click', () => toggleFindBar());
  document.getElementById('findClose').addEventListener('click', () => toggleFindBar(false));
  document.getElementById('findNext').addEventListener('click', () => doFind(false));
  document.getElementById('findPrev').addEventListener('click', () => doFind(true));
  document.getElementById('findInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doFind(e.shiftKey); if (e.key === 'Escape') toggleFindBar(false); });

  // ---------- Result link delegation (works for appended Load-More cards too) ----------
  ['resultsList', 'imageGrid', 'videoGrid', 'newsList'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('click', (e) => {
      const dots = e.target.closest('[data-dots-url]');
      if (dots) {
        e.preventDefault(); e.stopPropagation();
        const rect = dots.getBoundingClientRect();
        showCtxMenu(rect.right - 200, rect.bottom + 6, dots.dataset.dotsUrl);
        return;
      }
      const a = e.target.closest('[data-open-url]');
      if (a) {
        e.preventDefault();
        if (a.dataset.videoUrl) openVideoPlayer(a.dataset.videoUrl, a.dataset.title || a.dataset.videoUrl);
        else openUrl(a.dataset.openUrl);
      }
    });
  });

  const engineChipsEl = $('engineChips');
  if (engineChipsEl) engineChipsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-engine]');
    if (b && state.lastQuery) openUrl(b.dataset.engine + encodeURIComponent(state.lastQuery));
  });

  // ---------- Load More (pool pagination) ----------
  const loadState = {
    web: { shown: 0, total: 0, pageSize: 30, loading: false },
    images: { shown: 0, total: 0, pageSize: 40, loading: false },
    videos: { shown: 0, total: 0, pageSize: 24, loading: false },
    news: { shown: 0, total: 0, pageSize: 20, loading: false }
  };
  const META_EL = { web: 'resultsMeta', images: 'imageMeta', videos: 'videoMeta', news: 'newsMeta' };
  const UNIT = { web: 'results', images: 'images', videos: 'videos', news: 'stories' };
  function updateLoadMore(type, data, shownCount) {
    const st = loadState[type]; const btn = $(type + 'LoadMore');
    if (!st) return;
    st.shown = shownCount;
    st.total = (data && data.total != null) ? data.total : shownCount;
    const hasMore = (data && data.hasMore != null) ? data.hasMore : (st.shown < st.total);
    if (btn) {
      btn.hidden = !hasMore;
      btn.disabled = false;
      if (hasMore) btn.textContent = 'Aur results dekho (' + st.shown + ' / ' + st.total + '+)';
    }
    const metaEl = $(META_EL[type]);
    if (metaEl && data && (data.sourcesUsed || data.timeMs != null)) metaEl.textContent = fmtSearchMeta(shownCount, data, UNIT[type]);
  }
  async function loadMore(type) {
    const st = loadState[type];
    if (!st || st.loading || !state.lastQuery) return;
    st.loading = true;
    const btn = $(type + 'LoadMore');
    if (btn) { btn.disabled = true; btn.textContent = 'Loading mazeed results…'; }
    try {
      const r = await fetch('/api/search/' + type + '?q=' + encodeURIComponent(state.lastQuery) + '&limit=' + st.pageSize + '&offset=' + st.shown);
      const data = await r.json();
      const results = data.results || [];
      if (!results.length && st.shown === 0) { updateLoadMore(type, data, 0); return; }
      if (type === 'web') appendWebResults(results, data.cached);
      else if (type === 'images') appendImageCards(results, state.lastQuery);
      else if (type === 'videos') appendVideoCards(results, state.lastQuery);
      else if (type === 'news') appendNewsCards(results, data.cached);
      updateLoadMore(type, data, st.shown + results.length);
    } catch (e) {
      if (btn) { btn.disabled = false; btn.textContent = 'Dobara try karo'; }
    }
    st.loading = false;
  }
  ['web', 'images', 'videos', 'news'].forEach(t => { const b = $(t + 'LoadMore'); if (b) b.addEventListener('click', () => loadMore(t)); });

  // ---------- Search ----------
  function syncSearchTabs() {
    $$('.stab').forEach(b => b.classList.toggle('active', b.dataset.stype === state.searchType));
    $$('.rtab').forEach(b => b.classList.toggle('active', b.dataset.rtype === state.searchType));
  }
  $$('.stab').forEach(btn => btn.addEventListener('click', () => { state.searchType = btn.dataset.stype; syncSearchTabs(); homeSearchInput.focus(); }));
  $$('.rtab').forEach(btn => btn.addEventListener('click', () => { state.searchType = btn.dataset.rtype; syncSearchTabs(); if (state.lastQuery) performSearch(state.lastQuery, state.searchType); }));

  function handleAddressSubmit() {
    const val = addressInput.value.trim();
    if (!val) return;
    if (isLikelyUrl(val)) {
      openUrl(val);
    } else {
      performSearch(val, state.searchType);
    }
    hideSuggestions();
  }

  document.getElementById('btnGo').addEventListener('click', handleAddressSubmit);
  addressInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleAddressSubmit(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); moveSuggestion(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSuggestion(-1); }
    else if (e.key === 'Escape') { hideSuggestions(); }
  });

  document.getElementById('homeSearchBtn').addEventListener('click', () => {
    const q = homeSearchInput.value.trim();
    if (!q) return;
    addressInput.value = q;
    if (isLikelyUrl(q)) openUrl(q);
    else performSearch(q, state.searchType);
  });
  homeSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); document.getElementById('homeSearchBtn').click(); }
  });

  $$('.qlink[data-url]').forEach(a => {
    a.addEventListener('click', (e) => { e.preventDefault(); openUrl(a.dataset.url); });
  });

  async function performSearch(query, type) {
    const q = String(query || '').trim();
    if (!q) return;
    state.lastQuery = q;
    state.searchType = type || state.searchType || 'web';
    syncSearchTabs();
    addressInput.value = q;
    homeSearchInput.value = q;
    addHistory({ title: q, query: q, type: state.searchType });

    if (state.searchType === 'images') { showView('images'); $('imageSearchInput').value = q; return runImageSearch(q); }
    if (state.searchType === 'videos') { showView('videos'); $('videoSearchInput').value = q; return runVideoSearch(q); }
    if (state.searchType === 'news') { showView('news'); $('newsSearchInput').value = q; return runNewsSearch(q); }
    showView('search');
    resultsMeta.textContent = 'Searching...';
    resultsList.innerHTML = skeletonCards(5);
    resetAiPanels();
    if (state.settings.aiOverview !== false) loadAiOverview(q); // Google-style: AI overview generation starts FIRST, results render below when ready
    try {
      loadState.web.pageSize = parseInt(state.settings.resultsPerPage, 10) || 30;
      const r = await fetch('/api/search/web?q=' + encodeURIComponent(q) + '&limit=' + loadState.web.pageSize);
      const data = await r.json();
      renderWebResults(data.results || [], data);
    } catch (e) {
      resultsMeta.textContent = '';
      resultsList.innerHTML = errorState('Search failed. Please try again.');
    }
  }

  function skeletonCards(n) {
    let out = '';
    for (let i = 0; i < n; i++) out += '<div class="result-card skeleton-card"><div class="result-source skeleton-line" style="width:38%">&nbsp;</div><div class="result-title skeleton-line" style="height:18px;width:60%"></div><div class="result-snippet skeleton-line" style="height:14px;width:90%;margin-top:10px"></div></div>';
    return out;
  }
  function errorState(msg) { return '<div class="empty-state"><div class="empty-icon">⚠️</div><h3>Something went wrong</h3><p>'+esc(msg)+'</p></div>'; }

  const KIND_LABELS = { encyclopedia: 'Wikipedia', code: 'Code', discussion: 'Discussion', qa: 'Q&A', book: 'Book', paper: 'Paper', news: 'News', image: 'Image', video: 'Video', audio: 'Music', podcast: 'Podcast', movie: 'Movie', document: 'Document' };
  function fmtSearchMeta(count, data, unit) {
    const parts = [];
    if (data && data.total != null && data.total > count) parts.push(count + ' / ' + data.total + '+ ' + (unit || 'results'));
    else if (count) parts.push(count + ' ' + (unit || 'results'));
    if (data && data.timeMs != null) parts.push((data.cached ? 'cached · ' : '') + (data.timeMs >= 1000 ? (data.timeMs / 1000).toFixed(1) + 's' : Math.max(1, Math.round(data.timeMs)) + 'ms'));
    if (data && data.sourcesUsed && data.sourcesUsed.length) parts.push(data.sourcesUsed.join(', '));
    return parts.join(' · ');
  }
  function mdToHtml(md) {
    const lines = String(md || '').split('\n');
    let html = '', inList = false;
    const inline = (t) => esc(t)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    const closeList = () => { if (inList) { html += '</ul>'; inList = false; } };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { closeList(); continue; }
      const h = line.match(/^(#{1,4})\s+(.*)/);
      if (h) { closeList(); const lvl = Math.min(h[1].length + 1, 4); html += '<h' + lvl + '>' + inline(h[2]) + '</h' + lvl + '>'; continue; }
      const li = line.match(/^[-*•]\s+(.*)/) || line.match(/^\d+[.)]\s+(.*)/);
      if (li) { if (!inList) { html += '<ul>'; inList = true; } html += '<li>' + inline(li[1]) + '</li>'; continue; }
      closeList();
      html += '<p>' + inline(line) + '</p>';
    }
    closeList();
    return html;
  }

  function crumbFor(u, r) {
    if (r && r.kind === 'news') return esc(r.source || u);
    try {
      const x = new URL(u);
      const host = x.hostname.replace(/^www\./, '');
      const segs = x.pathname.split('/').filter(Boolean).slice(0, 3).map(s2 => { try { return decodeURIComponent(s2); } catch (e) { return s2; } }).map(s2 => s2.length > 26 ? s2.slice(0, 26) + '…' : s2);
      return esc(host + (segs.length ? ' › ' + segs.join(' › ') : ''));
    } catch (e) { return esc(domainFromUrl(u)); }
  }
  function fmtDateShort(iso) { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); } catch (e) { return ''; } }
  function favLetter(name) {
    const t = String(name || '?').trim();
    return '<span class="fav-wrap"><span class="fav-letter">' + esc(t.charAt(0).toUpperCase() || '?') + '</span></span>';
  }
  function detectEmbed(u) {
    try {
      const x = new URL(u);
      const host = x.hostname.replace(/^www\./, '');
      if (host === 'youtube.com' || host === 'm.youtube.com') {
        const id = x.searchParams.get('v') || ((x.pathname.match(/\/(?:shorts|embed|live)\/([\w-]{6,})/) || [])[1]);
        if (id) return 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0';
      }
      if (host === 'youtu.be') { const id = x.pathname.slice(1).split('/')[0]; if (id) return 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0'; }
      if (host === 'dailymotion.com') { const m = x.pathname.match(/\/video\/([\w]+)/); if (m) return 'https://www.dailymotion.com/embed/video/' + m[1] + '?autoplay=1'; }
      if (host === 'dai.ly') return 'https://www.dailymotion.com/embed/video/' + x.pathname.slice(1) + '?autoplay=1';
      if (host === 'vimeo.com') { const m = x.pathname.match(/\/(\d+)/); if (m) return 'https://player.vimeo.com/video/' + m[1] + '?autoplay=1'; }
    } catch (e) {}
    return null;
  }
  function webCardHtml(r, cached) {
    const u = r.url || '#';
    const badge = (r.kind && r.kind !== 'web' && KIND_LABELS[r.kind]) ? '<span class="result-badge">' + esc(KIND_LABELS[r.kind]) + '</span>' : (r.kind === 'news' ? '<span class="result-badge">News</span>' : '');
    const thumb = r.thumbnail ? '<img class="result-thumb" src="' + esc(thumbUrl(r.thumbnail)) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
    const isNewsKind = r.kind === 'news';
    const fav = isNewsKind ? favLetter(r.source || u) : favHtml(u);
    const datePrefix = r.publishedAt ? '<span class="result-dateinline">' + esc(fmtDateShort(r.publishedAt)) + ' · </span>' : '';
    const vidAttr = detectEmbed(u) ? ' data-video-url="' + esc(u) + '"' : '';
    return `
      <a class="result-card" href="${esc(u)}" data-open-url="${esc(u)}" data-title="${esc(r.title || u)}"${vidAttr}>
        <div class="result-crumb">${fav}<span class="crumb-text">${crumbFor(u, r)}</span>${badge}</div>
        <div class="result-body">
          <div class="result-text">
            <div class="result-title">${esc(r.title || u)}</div>
            <p class="result-snippet">${datePrefix}${esc(r.snippet || '')}</p>
          </div>
          ${thumb}
        </div>
        <div class="result-meta-row"><span class="result-engine-tag">${esc(r.engine || r.source || '')}</span>${cached ? '<span class="cached-tag">cached</span>' : ''}<span class="result-dots" data-dots-url="${esc(u)}" data-dots-title="${esc(r.title || u)}" title="Options">⋮</span></div>
      </a>`;
  }
  function appendWebResults(results, cached) {
    if (results.length) resultsList.insertAdjacentHTML('beforeend', results.map(r => webCardHtml(r, cached)).join(''));
  }
  function renderWebResults(results, data) {
    resultsMeta.textContent = fmtSearchMeta(results.length, data, 'results');
    if (!results.length) {
      resultsList.innerHTML = '<div class="empty-state"><div class="empty-icon">🔎</div><h3>No results found</h3><p>Try a different query — Q searches Bing, DuckDuckGo, Marginalia, Wikipedia, GitHub, news, books aur papers sab ek saath.</p></div>';
      updateLoadMore('web', data, 0);
      return;
    }
    resultsList.innerHTML = results.map(r => webCardHtml(r, data.cached)).join('');
    const ec2 = $('engineChips'); if (ec2) ec2.hidden = state.settings.engineChips === false;
    updateLoadMore('web', data, results.length);
  }

  // ---------- AI Overview (reads top websites, then summarises) ----------
  let overviewSeq = 0;
  function resetAiPanels() {
    overviewSeq++;
    const ov = $('aiOverview'); if (ov) { ov.hidden = true; ov.innerHTML = ''; }
    const dp = $('deepPanel'); if (dp) { dp.hidden = true; dp.innerHTML = ''; }
    const ec = $('engineChips'); if (ec) ec.hidden = true;
    const btn = $('btnDeep'); if (btn) btn.disabled = false;
    if (window.__qbDeepTimer) { clearInterval(window.__qbDeepTimer); window.__qbDeepTimer = null; }
  }
  async function loadAiOverview(q) {
    const ov = $('aiOverview'); if (!ov) return;
    const mySeq = ++overviewSeq;
    ov.hidden = false;
    ov.innerHTML = '<div class="ov-loading"><span class="ov-spinner"></span><span>Q AI top websites padh raha hai…</span></div>';
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 40000);
      const r = await fetch('/api/search/ai-overview?q=' + encodeURIComponent(q), { signal: ctrl.signal });
      clearTimeout(t);
      const data = await r.json();
      if (mySeq !== overviewSeq || state.lastQuery !== q) return;
      if (!data.summary) { ov.hidden = true; return; }
      const modeLabel = data.mode === 'ai' ? '✨ AI · websites padh kar banaya' : 'Q Summary · top sites se';
      const srcLinks = (data.sources || []).map((src, i) =>
        '<a href="' + esc(src.url) + '" data-open-url="' + esc(src.url) + '" title="' + esc(src.title || src.url) + '">[' + (i + 1) + '] ' + esc(src.domain || src.url) + '</a>').join('');
      ov.innerHTML = '<h3>✨ Q AI Overview <span class="ov-mode">' + esc(modeLabel) + '</span></h3>'
        + '<div class="ov-body">' + mdToHtml(data.summary) + '</div>'
        + (srcLinks ? '<div class="ov-sources">' + srcLinks + '</div>' : '');
      ov.querySelectorAll('[data-open-url]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openUrl(a.dataset.openUrl); }));
    } catch (e) {
      if (mySeq === overviewSeq) { ov.hidden = true; ov.innerHTML = ''; }
    }
  }

  // ---------- Deep Research (up to ~2 min: plan -> many searches -> read 20+ pages -> AI report) ----------
  const btnDeep = $('btnDeep');
  if (btnDeep) btnDeep.addEventListener('click', () => startDeepResearch(state.lastQuery));
  function fmtElapsed(ms) { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  async function startDeepResearch(q) {
    const query = String(q || '').trim();
    const panel = $('deepPanel'); const btn = $('btnDeep');
    if (!query || !panel) return;
    if (btn) btn.disabled = true;
    panel.hidden = false;
    const startedAt = Date.now();
    const renderRunning = (job) => {
      const pct = Math.min(4 + ((Date.now() - startedAt) / 120000) * 96, 97);
      const steps = (job && job.steps ? job.steps.slice(-14).map(x => '<li>' + esc(x.msg) + '</li>').join('') : '');
      panel.innerHTML = '<h3>🔬 Deep Research — ' + esc(query) + '</h3>'
        + '<div class="deep-progress"><div class="deep-progress-bar" style="width:' + pct.toFixed(0) + '%"></div></div>'
        + '<div class="deep-step">' + esc((job && job.step) || 'Shuru ho raha hai…') + '</div>'
        + '<div class="deep-elapsed">⏱ ' + fmtElapsed(Date.now() - startedAt) + ' / ~2:00 — Q AI dusron websites padh kar gehri report banayega, page band mat karo.</div>'
        + (steps ? '<ul class="deep-steps">' + steps + '</ul>' : '');
    };
    renderRunning(null);
    if (window.__qbDeepTimer) clearInterval(window.__qbDeepTimer);
    window.__qbDeepTimer = setInterval(() => { if (!panel.hidden) renderRunning(window.__qbDeepJob || null); }, 1000);
    try {
      const r = await fetch('/api/search/deep', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query }) });
      const job = await r.json();
      if (!job.id) throw new Error(job.error || 'Deep research start nahi hua');
      window.__qbDeepJob = job;
      const deadline = Date.now() + 160000;
      let last = job;
      while (Date.now() < deadline) {
        renderRunning(last);
        if (last.status === 'done' || last.status === 'failed') break;
        await new Promise(res => setTimeout(res, 2500));
        const pr = await fetch('/api/search/deep/' + encodeURIComponent(job.id));
        if (!pr.ok) throw new Error('Deep job gayab ho gaya (server restart?). Dobara try karo.');
        last = await pr.json();
        window.__qbDeepJob = last;
      }
      clearInterval(window.__qbDeepTimer); window.__qbDeepTimer = null;
      if (last.status === 'done') {
        const st = last.stats || {};
        const srcLinks = (last.sources || []).map((src, i) =>
          '<a href="' + esc(src.url) + '" data-open-url="' + esc(src.url) + '" title="' + esc(src.title || src.url) + '">[' + (i + 1) + '] ' + esc(src.domain || src.url) + '</a>').join('');
        panel.innerHTML = '<h3>🔬 Deep Research Report — ' + esc(query) + '</h3>'
          + '<div class="deep-report">' + mdToHtml(last.report || '') + '</div>'
          + '<div class="deep-stats">📊 ' + esc(st.pagesRead || (last.sources || []).length) + ' pages padhe · ' + esc((st.subqueries || []).length) + ' sub-queries · ' + esc(Math.round((last.durationMs || (Date.now() - startedAt)) / 1000)) + 's me complete</div>'
          + (srcLinks ? '<div class="deep-sources">' + srcLinks + '</div>' : '');
        panel.querySelectorAll('[data-open-url]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); openUrl(a.dataset.openUrl); }));
        panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (last.status === 'failed') {
        panel.innerHTML = '<h3>🔬 Deep Research</h3><p style="color:#ffb0b8;font-size:14px;line-height:1.6">Deep research fail ho gaya: ' + esc(last.error || last.step || 'unknown error') + '<br>Kuch der baad dobara try karo.</p>';
      } else {
        panel.innerHTML = '<h3>🔬 Deep Research</h3><p style="font-size:14px;line-height:1.6;color:#cfdaee">2 minute se zyada lag gaya — server abhi bhi kaam kar raha ho sakta hai. Dobara Deep Research dabao ya thoda ruk kar dekho.</p>';
      }
    } catch (e) {
      clearInterval(window.__qbDeepTimer); window.__qbDeepTimer = null;
      panel.innerHTML = '<h3>🔬 Deep Research</h3><p style="color:#ffb0b8;font-size:14px;line-height:1.6">' + esc(e.message || 'Deep research fail ho gaya. Dobara try karo.') + '</p>';
    }
    if (btn) btn.disabled = false;
  }

  function imageCardHtml(img, q) {
    return `
      <a class="image-card" href="${esc(img.url || img.image)}" data-open-url="${esc(img.url || img.image)}" data-title="${esc(img.title || q)}">
        <img class="image-thumb" src="${esc(thumbUrl(img.thumbnail || img.image))}" alt="${esc(img.title || q)}" loading="lazy" onerror="this.style.display='none'">
        <div class="image-info">
          <div class="image-title">${esc(img.title || q)}</div>
          <div class="image-source">${favHtml(img.url || img.image)}<span>${esc(img.source || '')}${img.author ? ' · ' + esc(img.author) : ''}</span></div>
        </div>
      </a>`;
  }
  function appendImageCards(results, q) {
    if (results.length) $('imageGrid').insertAdjacentHTML('beforeend', results.map(img => imageCardHtml(img, q)).join(''));
  }
  async function runImageSearch(q) {
    $('imageMeta').textContent = 'Searching images...';
    $('imageGrid').innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div><h3>Searching...</h3></div>';
    try {
      const r = await fetch('/api/search/images?q=' + encodeURIComponent(q) + '&limit=40');
      const data = await r.json();
      const results = data.results || [];
      $('imageMeta').textContent = results.length ? fmtSearchMeta(results.length, data, 'images') : (data.error || 'No images found');
      if (!results.length) { $('imageGrid').innerHTML = '<div class="empty-state"><div class="empty-icon">🖼️</div><h3>No images found</h3><p>'+esc(data.error || 'Try another query.')+'</p></div>'; updateLoadMore('images', data, 0); return; }
      $('imageGrid').innerHTML = results.map(img => imageCardHtml(img, q)).join('');
      updateLoadMore('images', data, results.length);
    } catch (e) {
      $('imageMeta').textContent = '';
      $('imageGrid').innerHTML = errorState('Image search failed.');
    }
  }
  $('imageSearchBtn').addEventListener('click', () => { const q = $('imageSearchInput').value.trim(); if(q){ state.lastQuery=q; addressInput.value=q; runImageSearch(q); addHistory({title:q,query:q,type:'images'});} });
  $('imageSearchInput').addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); $('imageSearchBtn').click(); }});

  function videoCardHtml(v, q) {
    const vidAttr = detectEmbed(v.url) ? ' data-video-url="' + esc(v.url) + '"' : '';
    return `
      <a class="video-card" href="${esc(v.url)}" data-open-url="${esc(v.url)}" data-title="${esc(v.title || q)}"${vidAttr}>
        <div class="video-thumb-wrap">
          ${v.thumbnail ? `<img class="video-thumb" src="${esc(thumbUrl(v.thumbnail))}" alt="${esc(v.title||q)}" loading="lazy" onerror="this.style.display='none'">` : ''}
          <div class="video-play"><span><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg></span></div>
          ${v.duration ? `<span class="video-duration">${esc(formatDur(v.duration))}</span>` : ''}
        </div>
        <div class="video-info">
          <div class="video-title">${esc(v.title || q)}</div>
          <div class="video-meta">${favHtml(v.url)}<span>${esc(v.source || '')}${v.engine ? ' · ' + esc(v.engine) : ''}${v.author ? ' · ' + esc(v.author) : ''}</span></div>
        </div>
      </a>`;
  }
  function appendVideoCards(results, q) {
    if (results.length) $('videoGrid').insertAdjacentHTML('beforeend', results.map(v => videoCardHtml(v, q)).join(''));
  }
  async function runVideoSearch(q) {
    $('videoMeta').textContent = 'Searching videos...';
    $('videoGrid').innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div><h3>Searching...</h3></div>';
    try {
      const r = await fetch('/api/search/videos?q=' + encodeURIComponent(q) + '&limit=24');
      const data = await r.json();
      const results = data.results || [];
      $('videoMeta').textContent = results.length ? fmtSearchMeta(results.length, data, 'videos') : (data.error || 'No videos found');
      if (!results.length) { $('videoGrid').innerHTML = '<div class="empty-state"><div class="empty-icon">🎬</div><h3>No videos found</h3><p>'+esc(data.error || 'Try another query.')+'</p></div>'; updateLoadMore('videos', data, 0); return; }
      $('videoGrid').innerHTML = results.map(v => videoCardHtml(v, q)).join('');
      updateLoadMore('videos', data, results.length);
    } catch (e) {
      $('videoMeta').textContent = '';
      $('videoGrid').innerHTML = errorState('Video search failed.');
    }
  }
  function formatDur(s) { s = Number(s)||0; const m=Math.floor(s/60); const ss=String(s%60).padStart(2,'0'); return m+':'+ss; }
  $('videoSearchBtn').addEventListener('click', () => { const q = $('videoSearchInput').value.trim(); if(q){ state.lastQuery=q; addressInput.value=q; runVideoSearch(q); addHistory({title:q,query:q,type:'videos'});} });
  $('videoSearchInput').addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); $('videoSearchBtn').click(); }});

  function newsCardHtml(n, cached) {
    const thumb = n.thumbnail ? '<img class="result-thumb" src="' + esc(thumbUrl(n.thumbnail)) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
    const datePrefix = n.publishedAt ? '<span class="result-dateinline">' + esc(fmtDateShort(n.publishedAt)) + ' · </span>' : '';
    const vidAttr = detectEmbed(n.url) ? ' data-video-url="' + esc(n.url) + '"' : '';
    return `
      <a class="result-card" href="${esc(n.url)}" data-open-url="${esc(n.url)}"${vidAttr}>
        <div class="result-crumb">${favLetter(n.source || 'News')}<span class="crumb-text">${esc(n.source || 'News')}</span></div>
        <div class="result-body">
          <div class="result-text">
            <div class="result-title">${esc(n.title || '')}</div>
            <p class="result-snippet">${datePrefix}${esc(n.snippet || '')}</p>
          </div>
          ${thumb}
        </div>
        <div class="result-meta-row"><span class="result-engine-tag">${esc(n.engine || 'Google News')}</span>${cached ? '<span class="cached-tag">cached</span>' : ''}<span class="result-dots" data-dots-url="${esc(n.url)}" data-dots-title="${esc(n.title || n.url)}" title="Options">⋮</span></div>
      </a>`;
  }
  function appendNewsCards(results, cached) {
    if (results.length) $('newsList').insertAdjacentHTML('beforeend', results.map(n => newsCardHtml(n, cached)).join(''));
  }
  async function runNewsSearch(q) {
    $('newsMeta').textContent = 'Searching news...';
    $('newsList').innerHTML = '<div class="empty-state"><div class="empty-icon">⏳</div><h3>Searching...</h3></div>';
    try {
      const r = await fetch('/api/search/news?q=' + encodeURIComponent(q) + '&limit=20');
      const data = await r.json();
      const results = data.results || [];
      $('newsMeta').textContent = results.length ? fmtSearchMeta(results.length, data, 'stories') : (data.error || 'No news found');
      if (!results.length) { $('newsList').innerHTML = '<div class="empty-state"><div class="empty-icon">📰</div><h3>No news found</h3><p>Try another query.</p></div>'; updateLoadMore('news', data, 0); return; }
      $('newsList').innerHTML = results.map(n => newsCardHtml(n, data.cached)).join('');
      updateLoadMore('news', data, results.length);
    } catch (e) {
      $('newsMeta').textContent = '';
      $('newsList').innerHTML = errorState('News search failed.');
    }
  }
  $('newsSearchBtn').addEventListener('click', () => { const q = $('newsSearchInput').value.trim(); if(q){ state.lastQuery=q; addressInput.value=q; runNewsSearch(q); addHistory({title:q,query:q,type:'news'});} });
  $('newsSearchInput').addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); $('newsSearchBtn').click(); }});

  // ---------- Suggestions ----------
  let suggTimer = null;
  addressInput.addEventListener('input', () => {
    clearTimeout(suggTimer);
    const q = addressInput.value.trim();
    if (!q || isLikelyUrl(q)) { hideSuggestions(); return; }
    suggTimer = setTimeout(() => fetchSuggestions(q), 220);
  });
  addressInput.addEventListener('focus', () => {
    const q = addressInput.value.trim();
    if (q && !isLikelyUrl(q) && state.suggestions.length) showSuggestions();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.address-wrap')) hideSuggestions();
  });

  async function fetchSuggestions(q) {
    try {
      const r = await fetch('/api/search/suggest?q=' + encodeURIComponent(q));
      const data = await r.json();
      state.suggestions = (data.suggestions || []).slice(0, 6);
      state.suggIndex = -1;
      renderSuggestions(q);
    } catch { /* ignore */ }
  }
  function renderSuggestions(q) {
    if (!state.suggestions.length) { hideSuggestions(); return; }
    suggestionsEl.innerHTML = state.suggestions.map((s, i) => `
      <div class="sugg-item" data-sugg-index="${i}">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <span class="sugg-text">${esc(s)}</span>
        <span class="sugg-type">Search</span>
      </div>`).join('');
    suggestionsEl.querySelectorAll('[data-sugg-index]').forEach(el => {
      el.addEventListener('mousedown', (e) => { e.preventDefault(); pickSuggestion(parseInt(el.dataset.suggIndex)); });
    });
    showSuggestions();
  }
  function showSuggestions() { if (state.suggestions.length) suggestionsEl.classList.add('show'); }
  function hideSuggestions() { suggestionsEl.classList.remove('show'); state.suggIndex = -1; }
  function moveSuggestion(dir) {
    const items = suggestionsEl.querySelectorAll('.sugg-item');
    if (!items.length) return;
    state.suggIndex = Math.max(-1, Math.min(items.length - 1, state.suggIndex + dir));
    items.forEach((el, i) => el.classList.toggle('active', i === state.suggIndex));
    if (state.suggIndex >= 0) addressInput.value = state.suggestions[state.suggIndex];
  }
  function pickSuggestion(i) {
    const s = state.suggestions[i];
    if (!s) return;
    addressInput.value = s;
    hideSuggestions();
    performSearch(s, state.searchType);
  }

  // ---------- AI Agent ----------
  function appendAiMessage(role, content) {
    const wrap = document.getElementById('aiMessages');
    const div = document.createElement('div');
    div.className = 'ai-msg ' + (role === 'user' ? 'user' : 'assistant');
    const avatar = role === 'user' ? (state.user && state.user.name ? esc(state.user.name[0].toUpperCase()) : 'U') : 'Q';
    div.innerHTML = `
      <div class="ai-msg-avatar">${avatar}</div>
      <div class="ai-msg-bubble">${role === 'user' ? '<p>'+esc(content)+'</p>' : renderMarkdown(content)}</div>
    `;
    wrap.appendChild(div);
    wrap.scrollTop = wrap.scrollHeight;
    return div;
  }
  function renderMarkdown(text) {
    let s = String(text || '');
    s = s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    s = s.replace(/```([\w-]*)\n([\s\S]*?)```/g, (_, lang, code) => '<pre><code>'+code+'</code></pre>');
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
    s = s.replace(/^(?:- |\* )(.*)$/gm, '<li>$1</li>');
    s = s.replace(/(<li>.*<\/li>)/gs, '<ul>$1</ul>');
    s = s.replace(/<\/ul>\s*<ul>/g, '');
    s = s.split(/\n{2,}/).map(block => {
      if (block.match(/^<(pre|ul|ol|h)/)) return block;
      return '<p>' + block.replace(/\n/g, '<br>') + '</p>';
    }).join('');
    return s;
  }

  async function sendAiMessage(overrideMsg) {
    const input = document.getElementById('aiInput');
    const msg = (overrideMsg !== undefined ? String(overrideMsg) : input.value).trim();
    if (!msg) return;
    input.value = '';
    input.style.height = 'auto';
    appendAiMessage('user', msg);
    state.aiMessages.push({ role: 'user', content: msg });

    const wrap = document.getElementById('aiMessages');
    const typing = document.createElement('div');
    typing.className = 'ai-msg assistant';
    typing.innerHTML = '<div class="ai-msg-avatar">Q</div><div class="ai-msg-bubble"><div class="typing-dots"><span></span><span></span><span></span></div></div>';
    wrap.appendChild(typing);
    wrap.scrollTop = wrap.scrollHeight;

    try {
      const r = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: msg, messages: state.aiMessages.slice(-10), agentLang: state.settings.agentLang || 'auto' })
      });
      const data = await r.json();
      typing.remove();
      if (!r.ok) {
        appendAiMessage('assistant', 'Sorry, I ran into an issue: ' + (data.error || 'Unknown error'));
        return;
      }
      const reply = data.reply || 'No response.';
      appendAiMessage('assistant', reply);
      if (data.toolsUsed && data.toolsUsed.length) {
        const chips = document.createElement('div');
        chips.className = 'tool-chips';
        chips.innerHTML = '<span class="tool-chips-label">🛠 Tools used:</span>' + data.toolsUsed.map(t => '<span class="tool-chip">' + esc(t) + '</span>').join('');
        wrap.appendChild(chips);
        wrap.scrollTop = wrap.scrollHeight;
      }
      state.aiMessages.push({ role: 'assistant', content: reply });
    } catch (e) {
      typing.remove();
      appendAiMessage('assistant', 'Network error. Please check your connection and try again.');
    }
  }

  document.getElementById('aiSend').addEventListener('click', sendAiMessage);
  document.getElementById('aiInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAiMessage(); }
  });
  document.getElementById('aiInput').addEventListener('input', function() {
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 180) + 'px';
  });
  document.getElementById('aiClear').addEventListener('click', () => {
    state.aiMessages = [];
    document.getElementById('aiMessages').innerHTML = '<div class="ai-msg assistant"><div class="ai-msg-avatar">Q</div><div class="ai-msg-bubble"><p>Chat cleared. How can I help you?</p></div></div>';
  });
  document.getElementById('btnAgentToggle').addEventListener('click', () => showView('ai'));

  // ---------- Auth / API Keys ----------
  function setAuthUI() {
    const chip = document.getElementById('userChipText');
    if (state.user) {
      chip.textContent = state.user.name || state.user.email;
      document.getElementById('authUserName').textContent = state.user.name || '';
      document.getElementById('authUserEmail').textContent = state.user.email || '';
      document.getElementById('authLoggedIn').style.display = 'block';
      document.getElementById('loginForm').style.display = 'none';
      document.getElementById('registerForm').style.display = 'none';
      document.querySelector('.auth-tabs').style.display = 'none';
    } else {
      chip.textContent = 'Sign in';
      document.getElementById('authLoggedIn').style.display = 'none';
      document.querySelector('.auth-tabs').style.display = 'flex';
      switchAuthTab('login');
    }
  }
  function openAuth() { document.getElementById('authModal').classList.add('show'); setAuthUI(); }
  function closeAuth() { document.getElementById('authModal').classList.remove('show'); }
  function switchAuthTab(tab) {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.auth === tab));
    document.getElementById('loginForm').style.display = tab === 'login' ? 'flex' : 'none';
    document.getElementById('registerForm').style.display = tab === 'register' ? 'flex' : 'none';
    document.getElementById('authMsg').textContent = '';
    document.getElementById('authMsg').className = 'auth-msg';
  }
  document.getElementById('userChip').addEventListener('click', openAuth);
  document.getElementById('btnShowAuth').addEventListener('click', openAuth);
  document.getElementById('authClose').addEventListener('click', closeAuth);
  document.getElementById('authModal').addEventListener('click', (e) => { if (e.target.id === 'authModal') closeAuth(); });
  document.querySelectorAll('.auth-tab').forEach(t => t.addEventListener('click', () => switchAuthTab(t.dataset.auth)));

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('authMsg');
    msg.textContent = 'Signing in...'; msg.className = 'auth-msg';
    try {
      const r = await fetch('/api/auth/login', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ email: document.getElementById('loginEmail').value.trim(), password: document.getElementById('loginPassword').value }) });
      const data = await r.json();
      if (!r.ok) { msg.textContent = data.error || 'Login failed'; return; }
      state.token = data.token; state.user = data.user;
      localStorage.setItem('qb_token', state.token); saveJSON('qb_user', state.user);
      msg.textContent = 'Signed in!'; msg.className = 'auth-msg success';
      setAuthUI(); renderKeys();
    } catch (err) { msg.textContent = 'Network error.'; }
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = document.getElementById('authMsg');
    msg.textContent = 'Creating account...'; msg.className = 'auth-msg';
    try {
      const r = await fetch('/api/auth/register', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: document.getElementById('regName').value.trim(), email: document.getElementById('regEmail').value.trim(), password: document.getElementById('regPassword').value }) });
      const data = await r.json();
      if (!r.ok) { msg.textContent = data.error || 'Registration failed'; return; }
      state.token = data.token; state.user = data.user;
      localStorage.setItem('qb_token', state.token); saveJSON('qb_user', state.user);
      msg.textContent = 'Account created!'; msg.className = 'auth-msg success';
      setAuthUI(); renderKeys();
      if (data.apiKey) { showNewKey(data.apiKey); }
    } catch (err) { msg.textContent = 'Network error.'; }
  });

  document.getElementById('btnLogout').addEventListener('click', () => {
    state.token = ''; state.user = null;
    localStorage.removeItem('qb_token'); localStorage.removeItem('qb_user');
    setAuthUI(); renderKeys(); showToast('Signed out');
  });

  function showNewKey(key) {
    document.getElementById('newKeyValue').textContent = key;
    document.getElementById('keyModal').classList.add('show');
  }
  document.getElementById('keyModalClose').addEventListener('click', () => document.getElementById('keyModal').classList.remove('show'));
  document.getElementById('keyModal').addEventListener('click', (e) => { if (e.target.id === 'keyModal') document.getElementById('keyModal').classList.remove('show'); });
  document.getElementById('copyNewKey').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(document.getElementById('newKeyValue').textContent); showToast('API key copied'); } catch { showToast('Copy failed'); }
  });

  async function renderKeys() {
    const list = document.getElementById('keysList');
    const summary = document.getElementById('apiUsageSummary');
    if (!state.token) {
      summary.innerHTML = '';
      list.innerHTML = '<div class="empty-state small"><div class="empty-icon">🔑</div><h3>Sign in to manage API keys</h3><p>Create an account to get your free API key (1000 requests/day).</p><div style="margin-top:14px"><button class="btn-primary" id="keysSignInBtn">Sign in / Create account</button></div></div>';
      document.getElementById('keysSignInBtn').addEventListener('click', openAuth);
      return;
    }
    list.innerHTML = '<div class="empty-state small"><p>Loading keys...</p></div>';
    try {
      const r = await fetch('/api/keys', { headers: { 'Authorization': 'Bearer ' + state.token } });
      if (r.status === 401) { state.token=''; state.user=null; localStorage.removeItem('qb_token'); localStorage.removeItem('qb_user'); setAuthUI(); return renderKeys(); }
      const data = await r.json();
      const keys = data.keys || [];
      summary.innerHTML = '<span><strong>' + keys.length + '</strong> key(s) · <strong>' + (data.dailyLimit || 1000) + '</strong> requests/day per key · Owner key server me secure hai (unlimited)</span>';
      if (!keys.length) {
        list.innerHTML = '<div class="empty-state small"><div class="empty-icon">🔑</div><h3>No API keys yet</h3><p>Create one to start using the Q Search API.</p></div>';
        return;
      }
      list.innerHTML = keys.map(k => {
        const pct = Math.min(100, Math.round(((k.usageToday || 0) / (k.dailyLimit || 1000)) * 100));
        return `
        <div class="key-card">
          <div class="key-card-main">
            <div class="key-card-label">${esc(k.label || 'API Key')}</div>
            <div class="key-card-value">${esc(k.key)}</div>
            <div class="key-card-meta">
              <span>Used today: <strong>${k.usageToday || 0}</strong> / ${k.dailyLimit || 1000}</span>
              <span>Created: ${new Date(k.createdAt).toLocaleDateString()}</span>
            </div>
            <div class="usage-bar-wrap"><div class="usage-bar"><div class="usage-bar-fill" style="width:${pct}%"></div></div></div>
          </div>
          <div class="key-card-actions">
            <button class="btn-ghost small" data-copy-key="${esc(k.key)}">Copy</button>
            <button class="btn-ghost small danger" data-del-key="${esc(k.id)}">Delete</button>
          </div>
        </div>`;
      }).join('');
      list.querySelectorAll('[data-copy-key]').forEach(btn => btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(btn.dataset.copyKey); showToast('Copied'); } catch { showToast('Copy failed'); }
      }));
      list.querySelectorAll('[data-del-key]').forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm('Delete this API key?')) return;
        try {
          const r = await fetch('/api/keys/' + encodeURIComponent(btn.dataset.delKey), { method:'DELETE', headers: { 'Authorization': 'Bearer ' + state.token } });
          if (r.ok) { showToast('Key deleted'); renderKeys(); } else { showToast('Delete failed'); }
        } catch { showToast('Network error'); }
      }));
    } catch (e) {
      list.innerHTML = errorState('Could not load keys.');
    }
  }

  document.getElementById('btnCreateKey').addEventListener('click', async () => {
    if (!state.token) { openAuth(); return; }
    try {
      const r = await fetch('/api/keys', { method:'POST', headers: { 'Content-Type':'application/json', 'Authorization': 'Bearer ' + state.token }, body: JSON.stringify({ label: 'API Key' }) });
      const data = await r.json();
      if (!r.ok) { showToast(data.error || 'Could not create key'); return; }
      showNewKey(data.key.key);
      renderKeys();
    } catch (e) { showToast('Network error'); }
  });

  document.getElementById('copyExample').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(document.getElementById('apiExample').textContent); showToast('Copied'); } catch { showToast('Copy failed'); }
  });

  // ---------- Q Shield / IP panel ----------
  function openShield() {
    const m = $('shieldModal');
    if (m) m.classList.add('show');
    syncShieldToggles();
    loadIpInfo();
  }
  function closeModalById(id) { const m = $(id); if (m) m.classList.remove('show'); }
  function syncShieldToggles() {
    const pt = $('shieldProxyToggle'); if (pt) pt.checked = !!state.settings.vpn;
    const rt = $('shieldRtcToggle'); if (rt) rt.checked = state.settings.webrtcBlock !== false;
  }
  async function loadIpInfo() {
    const box = $('shieldRows');
    if (!box) return;
    box.innerHTML = '<p class="muted">IP info load ho rahi hai…</p>';
    try {
      const r = await fetch('/api/ipinfo');
      const d = await r.json();
      const rows = [
        ['Proxy IP (websites yahi dekhenge)', d.proxyIp || '—'],
        ['Desh / Shahar', [d.country, d.city].filter(Boolean).join(', ') || '—'],
        ['Server / ISP', d.isp || 'Q Server'],
        ['Protection', d.protected ? '🛡️ ON — real IP websites ko nahi jayegi' : '—']
      ];
      box.innerHTML = rows.map(([k, v]) => '<div class="shield-row"><span class="shield-k">' + esc(k) + '</span><span class="shield-v">' + esc(String(v)) + '</span></div>').join('')
        + (d.note ? '<p class="form-note">' + esc(d.note) + '</p>' : '');
    } catch (e) { box.innerHTML = '<p class="muted">IP info load nahi ho payi.</p>'; }
  }
  document.querySelectorAll('[data-close-modal]').forEach(b => b.addEventListener('click', () => closeModalById(b.dataset.closeModal)));
  document.querySelectorAll('.modal-overlay').forEach(ov => ov.addEventListener('click', (e) => { if (e.target === ov) ov.classList.remove('show'); }));
  const shieldProxyEl = $('shieldProxyToggle');
  if (shieldProxyEl) shieldProxyEl.addEventListener('change', () => { state.settings.vpn = shieldProxyEl.checked; saveSettings(); syncSettingsUI(); reloadActiveTab(); showToast(state.settings.vpn ? '🛡️ Q Proxy ON' : 'Q Proxy OFF'); });
  const shieldRtcEl = $('shieldRtcToggle');
  if (shieldRtcEl) shieldRtcEl.addEventListener('change', () => { state.settings.webrtcBlock = shieldRtcEl.checked; saveSettings(); syncSettingsUI(); reloadActiveTab(); });
  const btnShieldCheck = $('btnShieldCheck');
  if (btnShieldCheck) btnShieldCheck.addEventListener('click', openShield);
  const btnShortcuts = $('btnShortcuts');
  if (btnShortcuts) btnShortcuts.addEventListener('click', () => { const m = $('shortcutsModal'); if (m) m.classList.add('show'); });

  // ---------- Nothing opens in system Chrome: all links stay inside Q ----------
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.hasAttribute('download')) return;
    if (a.closest('#webFrames') || a.closest('#readerView')) return;
    const href = a.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    e.preventDefault();
    openUrl(a.href);
  }, true);
  window.open = function (u) {
    if (u) {
      try {
        if (state.settings.blockPopups) showToast('Popup Q Browser tab me khula (system browser blocked)');
        openUrl(String(u), { newTab: true });
      } catch (e) {}
    }
    return null;
  };
  window.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'qproxy-open' || !e.data.url) return;
    const frames = [...webTabs.values()].map(t => t.iframe.contentWindow);
    if (e.origin === location.origin || frames.includes(e.source)) openUrl(String(e.data.url), { newTab: true });
  });

  // ---------- Context menu on results ----------
  const ctxMenu = $('ctxMenu');
  let ctxUrl = '';
  function hideCtx() { if (ctxMenu) ctxMenu.hidden = true; }
  function showCtxMenu(x, y, url) {
    if (!ctxMenu) return;
    ctxUrl = url;
    ctxMenu.innerHTML = '<button class="ctx-item" data-act="newtab">↗ Naye Q tab me kholo</button><button class="ctx-item" data-act="copy">📋 Link copy karo</button><button class="ctx-item" data-act="bookmark">⭐ Bookmark karo</button><button class="ctx-item" data-act="ai">🤖 AI se padho</button>';
    ctxMenu.style.left = Math.max(8, Math.min(x, window.innerWidth - 220)) + 'px';
    ctxMenu.style.top = Math.max(8, Math.min(y, window.innerHeight - 190)) + 'px';
    ctxMenu.hidden = false;
  }
  document.addEventListener('contextmenu', (e) => {
    const a = e.target.closest && e.target.closest('[data-open-url]');
    if (!a || !ctxMenu) return;
    e.preventDefault();
    showCtxMenu(e.clientX, e.clientY, a.dataset.openUrl);
  });
  if (ctxMenu) ctxMenu.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    hideCtx();
    if (act === 'newtab') openUrl(ctxUrl, { newTab: true });
    else if (act === 'copy') { try { await navigator.clipboard.writeText(ctxUrl); showToast('Link copy ho gaya'); } catch (err) { showToast('Copy nahi ho paya'); } }
    else if (act === 'bookmark') toggleBookmark(ctxUrl, domainFromUrl(ctxUrl));
    else if (act === 'ai') { showView('ai'); sendAiMessage('Is page ko padho aur summarize karo: ' + ctxUrl); }
  });
  document.addEventListener('click', (e) => { if (ctxMenu && !ctxMenu.hidden && !e.target.closest('#ctxMenu')) hideCtx(); });

  // ---------- Voice search + home clock ----------
  function attachVoice(btnId, inputId, onDone) {
    const btn = $(btnId);
    if (!btn) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { btn.style.display = 'none'; return; }
    btn.addEventListener('click', () => {
      const rec = new SR();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.onresult = (ev) => {
        const txt = ev.results[0][0].transcript;
        const inp = $(inputId);
        if (inp) inp.value = txt;
        if (onDone) onDone(txt);
      };
      rec.onerror = () => showToast('Voice samajh nahi paya — dobara try karo');
      try { rec.start(); showToast('🎤 Boliye… sun raha hoon'); } catch (err) {}
    });
  }
  attachVoice('btnVoiceAddr', 'addressInput', (t) => { if (isLikelyUrl(t)) openUrl(t); else performSearch(t, state.searchType); });
  attachVoice('btnVoiceHome', 'homeSearchInput', (t) => { addressInput.value = t; if (isLikelyUrl(t)) openUrl(t); else performSearch(t, state.searchType); });
  function startClock() {
    const el = $('homeClock');
    if (!el) return;
    const tick = () => { el.textContent = new Date().toLocaleString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit' }); };
    tick();
    setInterval(tick, 1000);
  }

  // ---------- Extra settings bindings ----------
  function bindToggleSetting(id, key, after) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', () => { state.settings[key] = el.checked; saveSettings(); if (after) after(el); });
  }
  function bindSelectSetting(id, key, after) {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', () => { state.settings[key] = el.value; saveSettings(); if (after) after(el); });
  }
  bindToggleSetting('settingAiOverview', 'aiOverview');
  bindToggleSetting('settingEngineChips', 'engineChips', () => { const ec = $('engineChips'); if (ec) ec.hidden = state.settings.engineChips === false || !state.lastQuery; });
  bindToggleSetting('settingWebrtc', 'webrtcBlock', () => reloadActiveTab());
  bindToggleSetting('settingThumbProxy', 'thumbProxy');
  bindToggleSetting('settingRestoreTabs', 'restoreTabs', () => { if (!state.settings.restoreTabs) { try { localStorage.removeItem('qb_tabs'); } catch (e) {} } else persistTabs(); });
  bindToggleSetting('settingPrivate', 'privateMode', () => { if (state.settings.privateMode) { try { localStorage.removeItem('qb_tabs'); } catch (e) {} showToast('🕵️ Private Mode ON — history/search save nahi hoga'); } });
  bindSelectSetting('settingResultsPerPage', 'resultsPerPage', (el) => { loadState.web.pageSize = parseInt(el.value, 10) || 30; });
  bindSelectSetting('settingAccent', 'accent');
  bindSelectSetting('settingFontSize', 'fontSize');
  bindSelectSetting('settingZoom', 'defaultZoom', () => setZoom(parseInt(state.settings.defaultZoom, 10) || 100));
  bindSelectSetting('settingAgentLang', 'agentLang');
  bindToggleSetting('settingMotion', 'motion');

  // ---------- What's new banner (once per version) ----------
  function checkUpdateBanner() {
    try {
      if (localStorage.getItem('qb_seen_version') !== APP_VERSION) {
        localStorage.setItem('qb_seen_version', APP_VERSION);
        setTimeout(() => { const m = $('updateModal'); if (m) m.classList.add('show'); }, 700);
      }
    } catch (e) {}
  }
  const updateOpenSettingsBtn = $('updateOpenSettings');
  if (updateOpenSettingsBtn) updateOpenSettingsBtn.addEventListener('click', () => {
    closeModalById('updateModal');
    showView('settings');
    const sc = document.querySelector('#view-settings');
    if (sc) sc.scrollTop = 0;
    const content = document.getElementById('content');
    if (content) content.scrollTop = 0;
  });

  // ---------- In-app video player (YouTube/Dailymotion/Vimeo embeds) ----------
  let currentVideoUrl = '';
  function openVideoPlayer(url, title) {
    const emb = detectEmbed(url);
    if (!emb) { openUrl(url); return; }
    currentVideoUrl = url;
    const modal = $('videoModal');
    const frame = $('videoPlayerFrame');
    const fb = $('videoFallback');
    const titleEl = $('videoTitle');
    if (!modal || !frame) { openUrl(url); return; }
    if (titleEl) titleEl.textContent = title || url;
    if (fb) fb.hidden = true;
    frame.src = emb;
    modal.classList.add('show');
  }
  function closeVideoPlayer() {
    const frame = $('videoPlayerFrame');
    if (frame) frame.src = 'about:blank';
    closeModalById('videoModal');
  }
  const videoCloseBtn = $('videoClose');
  if (videoCloseBtn) videoCloseBtn.addEventListener('click', closeVideoPlayer);
  const videoModalEl = $('videoModal');
  if (videoModalEl) videoModalEl.addEventListener('click', (e) => { if (e.target === videoModalEl) closeVideoPlayer(); });
  const videoOpenTabBtn = $('videoOpenTab');
  if (videoOpenTabBtn) videoOpenTabBtn.addEventListener('click', () => { const u = currentVideoUrl; closeVideoPlayer(); if (u) openUrl(u); });

  // ---------- Glass card pointer spotlight (motion-glass) ----------
  if (window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let spotlightRaf = 0;
    let spotlightTarget = null;
    let spotlightX = 0;
    let spotlightY = 0;
    const applySpotlight = () => {
      spotlightRaf = 0;
      if (!spotlightTarget) return;
      const rect = spotlightTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      spotlightTarget.style.setProperty('--mx', (((spotlightX - rect.left) / rect.width) * 100).toFixed(2) + '%');
      spotlightTarget.style.setProperty('--my', (((spotlightY - rect.top) / rect.height) * 100).toFixed(2) + '%');
    };
    document.addEventListener('pointermove', (e) => {
      if (state.settings.motion === false) return;
      const card = e.target && e.target.closest ? e.target.closest('.result-card,.hf-card,.image-card,.video-card,.list-card,.ai-overview,.deep-panel') : null;
      spotlightTarget = card;
      if (!card) return;
      spotlightX = e.clientX;
      spotlightY = e.clientY;
      if (!spotlightRaf) spotlightRaf = requestAnimationFrame(applySpotlight);
    }, { passive: true });
  }

  // ---------- Misc ----------
  document.getElementById('btnRefresh').addEventListener('click', () => {
    if (state.view === 'web') {
      const f = activeFrame();
      if (!f) return;
      try { f.contentWindow.location.reload(); } catch { f.src = f.src; }
    } else if (state.view === 'search' && state.lastQuery) {
      performSearch(state.lastQuery, state.searchType);
    } else {
      window.location.reload();
    }
  });
  document.getElementById('btnBack').addEventListener('click', () => {
    if (state.view === 'web') { const f = activeFrame(); if (f) { try { f.contentWindow.history.back(); } catch (e) {} } }
    else { history.back(); }
  });
  document.getElementById('btnForward').addEventListener('click', () => {
    if (state.view === 'web') { const f = activeFrame(); if (f) { try { f.contentWindow.history.forward(); } catch (e) {} } }
    else { history.forward(); }
  });
  document.getElementById('btnFullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(()=>{});
    else document.exitFullscreen().catch(()=>{});
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); showView('ai'); document.getElementById('aiInput').focus(); }
    if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); addressInput.focus(); addressInput.select(); }
    if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFindBar(true); const fi = document.getElementById('findInput'); if (fi) { fi.focus(); fi.select(); } }
    if (mod && e.key === 'Tab') {
      e.preventDefault();
      const tabs = [...webTabs.values()];
      if (tabs.length > 1) { const idx = tabs.findIndex(t => t.id === activeTabId); activateTab(tabs[(idx + 1) % tabs.length].id); if (state.view !== 'web') showView('web'); }
    }
    if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || '')) { e.preventDefault(); addressInput.focus(); addressInput.select(); }
    if (e.key === 'F11') { e.preventDefault(); document.getElementById('btnFullscreen').click(); }
    if (e.key === 'Escape') { hideSuggestions(); closeAuth(); toggleFindBar(false); hideCtx(); closeVideoPlayer(); }
  });

  // ---------- PWA ----------
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { if (!window.qbrowserDesktop) navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPrompt = e; showToast('Q Browser can be installed. Use browser menu > Install app.'); });

  // ---------- Init ----------
  function init() {
    applySettings();
    checkUpdateBanner();
    initTabs();
    startClock();
    setAuthUI();
    renderHistory();
    renderBookmarks();
    showView('home');
    const origin = window.location.origin;
    const ex = document.getElementById('apiExample');
    ex.textContent = ex.textContent.replace('https://YOUR-APP.onrender.com', origin);
    if (state.token) renderKeys();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();








