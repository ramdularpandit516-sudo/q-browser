/**
 * Q Browser - Frontend
 * Made by Purav Raj (Quantrexa)
 * All history/bookmarks/settings stored locally (no Chrome, no external browser history).
 */
(() => {
  'use strict';

  // ---------- State ----------
  const state = {
    view: 'home',
    searchType: 'web',
    lastQuery: '',
    suggestions: [],
    suggIndex: -1,
    settings: loadJSON('qb_settings', {
      defaultSearch: 'web',
      safeSearch: true,
      saveHistory: true,
      vpn: false,
      blockPopups: true
    }),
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
  function faviconUrl(u) { const d = domainFromUrl(u); return d ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(d)}&sz=64` : ''; }
  function favHtml(u) {
    const d = domainFromUrl(u);
    if (!d) return '';
    return '<span class="fav-wrap"><span class="fav-letter">' + esc(d.charAt(0).toUpperCase()) + '</span><img class="result-favicon" src="' + esc(faviconUrl(u)) + '" alt="" loading="lazy" onerror="this.remove()"></span>';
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
    $('vpnPill').classList.toggle('on', !!state.settings.vpn);
    $('vpnLabel').textContent = state.settings.vpn ? 'Q Shield: On' : 'Q Shield: Off';
    $('vpnDot').style.background = state.settings.vpn ? '#2ee6a6' : '#5a647a';
    state.searchType = state.settings.defaultSearch || 'web';
    syncSearchTabs();
  }
  function syncSettingsUI() {
    $('settingDefaultSearch').value = state.settings.defaultSearch || 'web';
    $('settingSafeSearch').checked = !!state.settings.safeSearch;
    $('settingHistory').checked = !!state.settings.saveHistory;
    $('settingVpn').checked = !!state.settings.vpn;
    $('settingPopups').checked = !!state.settings.blockPopups;
  }
  function saveSettings() { saveJSON('qb_settings', state.settings); applySettings(); }

  $('settingDefaultSearch').addEventListener('change', (e) => { state.settings.defaultSearch = e.target.value; state.searchType = e.target.value; saveSettings(); });
  $('settingSafeSearch').addEventListener('change', (e) => { state.settings.safeSearch = e.target.checked; saveSettings(); showToast(state.settings.safeSearch ? 'Safe search on' : 'Safe search off'); });
  $('settingHistory').addEventListener('change', (e) => { state.settings.saveHistory = e.target.checked; saveSettings(); });
  $('settingVpn').addEventListener('change', (e) => { state.settings.vpn = e.target.checked; saveSettings(); showToast(state.settings.vpn ? 'Q Shield enabled' : 'Q Shield disabled'); });
  $('settingPopups').addEventListener('change', (e) => { state.settings.blockPopups = e.target.checked; saveSettings(); });
  $('btnClearLocal').addEventListener('click', () => {
    if (!confirm('Clear history, bookmarks, and settings from this device?')) return;
    state.history = []; state.bookmarks = [];
    state.settings = { defaultSearch: 'web', safeSearch: true, saveHistory: true, vpn: false, blockPopups: true };
    saveJSON('qb_history', []); saveJSON('qb_bookmarks', []); saveSettings();
    renderHistory(); renderBookmarks(); syncSettingsUI();
    showToast('Local data cleared');
  });
  $('vpnPill').addEventListener('click', () => {
    state.settings.vpn = !state.settings.vpn;
    saveSettings(); syncSettingsUI();
    showToast(state.settings.vpn ? 'Q Shield privacy mode on' : 'Q Shield privacy mode off');
  });

  // ---------- History & Bookmarks ----------
  function addHistory(entry) {
    if (!state.settings.saveHistory) return;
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

  // ---------- Web / URL handling ----------
  function openUrl(url) {
    const u = normalizeUrl(url) || url;
    if (!u) return;
    addressInput.value = u;
    addHistory({ title: domainFromUrl(u) || u, url: u, type: 'page' });
    // Desktop app: open real independent window (no Chrome history, sites work fully)
    if (window.qbrowserDesktop && window.qbrowserDesktop.isDesktop) {
      window.open(u, '_blank');
      showToast('Opened in Q Browser window');
      return;
    }
    // Web mode: try in-app viewer; some sites block embedding
    document.getElementById('webviewUrl').textContent = u;
    document.getElementById('webFrame').src = u;
    showView('web');
  }
  document.getElementById('webOpenNew').addEventListener('click', () => {
    const u = document.getElementById('webFrame').src;
    if (u && u !== 'about:blank') window.open(u, '_blank');
  });
  document.getElementById('webFullscreen').addEventListener('click', () => {
    const frame = document.getElementById('webFrame');
    if (frame.requestFullscreen) frame.requestFullscreen().catch(()=>{});
    else if (frame.webkitRequestFullscreen) frame.webkitRequestFullscreen();
  });
  document.getElementById('webClose').addEventListener('click', () => { document.getElementById('webFrame').src = 'about:blank'; showView('home'); });
  document.getElementById('dismissNotice').addEventListener('click', () => document.getElementById('webviewNotice').classList.add('hidden'));

  // ---------- Result link delegation (works for appended Load-More cards too) ----------
  ['resultsList', 'imageGrid', 'videoGrid', 'newsList'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('click', (e) => {
      const a = e.target.closest('[data-open-url]');
      if (a) { e.preventDefault(); openUrl(a.dataset.openUrl); }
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
      if (type === 'web') appendWebResults(results);
      else if (type === 'images') appendImageCards(results, state.lastQuery);
      else if (type === 'videos') appendVideoCards(results, state.lastQuery);
      else if (type === 'news') appendNewsCards(results);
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
    loadAiOverview(q); // Google-style: AI overview generation starts FIRST, results render below when ready
    try {
      const r = await fetch('/api/search/web?q=' + encodeURIComponent(q) + '&limit=30');
      const data = await r.json();
      renderWebResults(data.results || [], data);
    } catch (e) {
      resultsMeta.textContent = '';
      resultsList.innerHTML = errorState('Search failed. Please try again.');
    }
  }

  function skeletonCards(n) {
    let out = '';
    for (let i=0;i<n;i++) out += '<div class="result-card" style="opacity:.55"><div class="result-source">Loading...</div><div class="result-title" style="height:18px;background:#1f2a44;border-radius:6px;width:60%"></div><div class="result-snippet" style="height:14px;background:#1a233a;border-radius:6px;width:90%;margin-top:10px"></div></div>';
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

  function webCardHtml(r) {
    const u = r.url || '#';
    const badge = (r.kind && r.kind !== 'web' && KIND_LABELS[r.kind]) ? '<span class="result-badge">' + esc(KIND_LABELS[r.kind]) + '</span>'
      : (r.kind === 'news' ? '<span class="result-badge">News</span>' : '');
    const date = r.publishedAt ? '<span class="result-date">' + esc(new Date(r.publishedAt).toLocaleDateString()) + '</span>' : '';
    const thumb = r.thumbnail ? '<img class="result-thumb" src="' + esc(r.thumbnail) + '" alt="" loading="lazy" onerror="this.remove()">' : '';
    return `
      <a class="result-card" href="${esc(u)}" data-open-url="${esc(u)}" data-title="${esc(r.title || u)}">
        <div class="result-source">${favHtml(u)}<span>${esc(r.source || domainFromUrl(u))}</span>${badge}${date}</div>
        <div class="result-body">
          <div class="result-text">
            <div class="result-title">${esc(r.title || u)}</div>
            <p class="result-snippet">${esc(r.snippet || '')}</p>
            <div class="result-url">${esc(u)}</div>
          </div>
          ${thumb}
        </div>
      </a>`;
  }
  function appendWebResults(results) {
    if (results.length) resultsList.insertAdjacentHTML('beforeend', results.map(webCardHtml).join(''));
  }
  function renderWebResults(results, data) {
    resultsMeta.textContent = fmtSearchMeta(results.length, data, 'results');
    if (!results.length) {
      resultsList.innerHTML = '<div class="empty-state"><div class="empty-icon">🔎</div><h3>No results found</h3><p>Try a different query — Q searches Bing, DuckDuckGo, Marginalia, Wikipedia, GitHub, news, books aur papers sab ek saath.</p></div>';
      updateLoadMore('web', data, 0);
      return;
    }
    resultsList.innerHTML = results.map(webCardHtml).join('');
    const ec2 = $('engineChips'); if (ec2) ec2.hidden = false;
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
        <img class="image-thumb" src="${esc(img.thumbnail || img.image)}" alt="${esc(img.title || q)}" loading="lazy" onerror="this.style.display='none'">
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
    return `
      <a class="video-card" href="${esc(v.url)}" data-open-url="${esc(v.url)}">
        <div class="video-thumb-wrap">
          ${v.thumbnail ? `<img class="video-thumb" src="${esc(v.thumbnail)}" alt="${esc(v.title||q)}" loading="lazy" onerror="this.style.display='none'">` : ''}
          <div class="video-play"><span><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg></span></div>
          ${v.duration ? `<span class="video-duration">${esc(formatDur(v.duration))}</span>` : ''}
        </div>
        <div class="video-info">
          <div class="video-title">${esc(v.title || q)}</div>
          <div class="video-meta">${favHtml(v.url)}<span>${esc(v.source || '')}${v.author ? ' · ' + esc(v.author) : ''}</span></div>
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

  function newsCardHtml(n) {
    return `
      <a class="result-card" href="${esc(n.url)}" data-open-url="${esc(n.url)}">
        <div class="result-source">${favHtml(n.url)}<span>${esc(n.source || 'News')}</span>${n.publishedAt ? `<span style="margin-left:auto;color:#7080a0">${esc(new Date(n.publishedAt).toLocaleDateString())}</span>` : ''}</div>
        <div class="result-title">${esc(n.title || '')}</div>
        <p class="result-snippet">${esc(n.snippet || '')}</p>
        <div class="result-url">${esc(n.url || '')}</div>
      </a>`;
  }
  function appendNewsCards(results) {
    if (results.length) $('newsList').insertAdjacentHTML('beforeend', results.map(newsCardHtml).join(''));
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
      $('newsList').innerHTML = results.map(newsCardHtml).join('');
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

  async function sendAiMessage() {
    const input = document.getElementById('aiInput');
    const msg = input.value.trim();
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
        body: JSON.stringify({ message: msg, messages: state.aiMessages.slice(-10) })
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
      summary.innerHTML = '<span><strong>' + keys.length + '</strong> key(s) · <strong>' + (data.dailyLimit || 1000) + '</strong> requests/day per key · Owner key: <code>quantrexa-purav-8292</code> (unlimited)</span>';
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

  // ---------- Misc ----------
  document.getElementById('btnRefresh').addEventListener('click', () => {
    if (state.view === 'web') {
      const f = document.getElementById('webFrame');
      try { f.contentWindow.location.reload(); } catch { f.src = f.src; }
    } else if (state.view === 'search' && state.lastQuery) {
      performSearch(state.lastQuery, state.searchType);
    } else {
      window.location.reload();
    }
  });
  document.getElementById('btnBack').addEventListener('click', () => {
    if (state.view === 'web') { try { document.getElementById('webFrame').contentWindow.history.back(); } catch { history.back(); } }
    else { history.back(); }
  });
  document.getElementById('btnForward').addEventListener('click', () => {
    if (state.view === 'web') { try { document.getElementById('webFrame').contentWindow.history.forward(); } catch { history.forward(); } }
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
    if (e.key === 'F11') { e.preventDefault(); document.getElementById('btnFullscreen').click(); }
    if (e.key === 'Escape') { hideSuggestions(); closeAuth(); }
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







