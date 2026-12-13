// Q Agent tools — 25 independent, no-API-key tools the AI agent can call.
// Every tool executes server-side and returns plain text for the model.
// Sources: Q Search engine (multi-source), Wikipedia, GitHub, GitLab,
// Hacker News, Stack Exchange, Open Library, OpenAlex/Crossref/arXiv,
// Internet Archive, TVMaze, iTunes, Open-Meteo, Yahoo Finance, CoinGecko,
// MyMemory Translate, generic RSS. No keys anywhere.
const fetch = require('node-fetch');
const engine = require('./search');

const MAX_TOOL_CHARS = 6000;
function cap(s) { s = String(s || ''); return s.length > MAX_TOOL_CHARS ? s.slice(0, MAX_TOOL_CHARS) + '\n[truncated]' : s; }
function lines(items) { return items.map(x => '- ' + x).join('\n'); }
async function fetchJson(url, opts = {}) {
  const r = await fetch(url, { timeout: opts.timeout || 9000, headers: { 'User-Agent': 'QBrowser/1.2 (+https://q-browser.onrender.com; quantrexa.info@gamil.com)', 'Accept': 'application/json', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + url.split('/')[2]);
  return r.json();
}
async function fetchText(url, opts = {}) {
  const r = await fetch(url, { timeout: opts.timeout || 9000, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36', 'Accept': 'text/html,application/xml,text/xml,*/*', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + url.split('/')[2]);
  return r.text();
}
const dec = (s) => engine._internals.decodeHtml(s || '');

function fmtResults(data, withSnippet) {
  const res = (data && data.results) || [];
  if (!res.length) return 'No results found.';
  return lines(res.map(r => {
    let t = r.title + ' — ' + r.url + ' [' + (r.source || '') + ']';
    if (withSnippet && r.snippet) t += '\n  ' + String(r.snippet).slice(0, 240);
    if (r.duration) t += ' (' + Math.floor(r.duration / 60) + ':' + String(r.duration % 60).padStart(2, '0') + ')';
    return t;
  }));
}

// ------------------------------------------------------------- tool bodies
const implementations = {
  async web_search(a) {
    const d = await engine.webSearch(a.query, Math.min(parseInt(a.limit, 10) || 10, 25), 0);
    return 'Web search for "' + a.query + '" (sources: ' + (d.sourcesUsed || []).join(', ') + ', ' + d.total + ' results found):\n' + fmtResults(d, true);
  },
  async image_search(a) {
    const d = await engine.imageSearch(a.query, Math.min(parseInt(a.limit, 10) || 10, 25), 0);
    return 'Image search for "' + a.query + '":\n' + lines(((d.results) || []).map(r => r.title + ' — ' + r.image + ' (page: ' + r.url + ')'));
  },
  async video_search(a) {
    const d = await engine.videoSearch(a.query, Math.min(parseInt(a.limit, 10) || 10, 25), 0);
    return 'Video search for "' + a.query + '":\n' + fmtResults(d, false);
  },
  async news_search(a) {
    const d = await engine.newsSearch(a.query, Math.min(parseInt(a.limit, 10) || 10, 25), 0);
    return 'Latest news for "' + a.query + '":\n' + lines(((d.results) || []).map(r => r.title + ' — ' + r.url + ' [' + (r.source || '') + (r.publishedAt ? ', ' + r.publishedAt : '') + ']'));
  },
  async read_url(a) {
    const page = await engine.readPageText(a.url, 10000);
    return ('Title: ' + (page.title || a.url) + '\nURL: ' + page.url + '\n\n' + (page.text || '(no readable text found)')).slice(0, MAX_TOOL_CHARS);
  },
  async deep_research(a) {
    const job = engine.startDeepResearch(a.query);
    const deadline = Date.now() + 110000;
    let last = job;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 3000));
      last = engine.getDeepJob(job.id) || last;
      if (last.status === 'done' || last.status === 'failed') break;
    }
    if (last.status !== 'done') return 'Deep research still running or timed out. Last step: ' + (last.step || '');
    return cap('Deep research report on "' + a.query + '" (' + ((last.stats || {}).pagesRead || 0) + ' pages read):\n\n' + last.report + '\n\nSources:\n' + lines((last.sources || []).map(s => s.title + ' — ' + s.url)));
  },
  async search_suggestions(a) {
    const s = await engine.suggest(a.query);
    return s.length ? lines(s) : 'No suggestions.';
  },
  async wikipedia_lookup(a) {
    const title = String(a.title || a.query || '').trim();
    if (!title) throw new Error('title required');
    let j = await fetchJson('https://en.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages&exintro&explaintext&piprop=thumbnail&pithumbsize=400&titles=' + encodeURIComponent(title) + '&format=json&formatversion=2');
    let pages = (j.query && j.query.pages) || [];
    if (!pages.length || !pages[0].extract) {
      const s = await fetchJson('https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(title) + '&gsrlimit=3&prop=extracts|pageimages&exintro&explaintext&piprop=thumbnail&pithumbsize=400&format=json&formatversion=2');
      pages = (((s.query || {}).pages) || []).slice().sort((x, y) => (x.index || 0) - (y.index || 0));
    }
    if (!pages.length) return 'No Wikipedia article found.';
    const pg = pages[0];
    return lines(pages.slice(0, 3).map(x => x.title + ' — https://en.wikipedia.org/wiki/' + encodeURIComponent(String(x.title).replace(/ /g, '_')))) + '\n\nTop article: ' + pg.title + '\n' + String(pg.extract || '').slice(0, 5500);
  },
  async github_repos(a) {
    const j = await fetchJson('https://api.github.com/search/repositories?q=' + encodeURIComponent(a.query) + '&per_page=8&sort=stars');
    return lines((j.items || []).map(r => r.full_name + ' — ' + r.html_url + '\n  ' + (r.description || '') + ' ★' + r.stargazers_count + (r.language ? ' · ' + r.language : '')));
  },
  async gitlab_projects(a) {
    const j = await fetchJson('https://gitlab.com/api/v4/projects?search=' + encodeURIComponent(a.query) + '&per_page=8&order_by=star_count&sort=desc');
    return lines((Array.isArray(j) ? j : []).map(r => r.name_with_namespace + ' — ' + r.web_url + '\n  ' + (r.description || '') + ' ★' + r.star_count));
  },
  async hackernews(a) {
    const j = await fetchJson('https://hn.algolia.com/api/v1/search?query=' + encodeURIComponent(a.query) + '&hitsPerPage=8');
    return lines((j.hits || []).filter(h => h.title).map(h => h.title + ' — ' + (h.url || ('https://news.ycombinator.com/item?id=' + h.objectID)) + ' (' + (h.points || 0) + ' points, ' + (h.num_comments || 0) + ' comments, ' + String(h.created_at || '').slice(0, 10) + ')'));
  },
  async stackoverflow_qa(a) {
    const j = await fetchJson('https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=' + encodeURIComponent(a.query) + '&site=stackoverflow&pagesize=8');
    return lines((j.items || []).map(it => dec(it.title) + ' — ' + it.link + '\n  score ' + it.score + ', ' + it.answer_count + ' answers' + (it.is_answered ? ', answered' : '') + ', tags: ' + (it.tags || []).join(', ')));
  },
  async book_search(a) {
    const j = await fetchJson('https://openlibrary.org/search.json?q=' + encodeURIComponent(a.query) + '&limit=8&fields=title,author_name,first_publish_year,key', { timeout: 18000 });
    return lines((j.docs || []).map(d => d.title + ' — https://openlibrary.org' + d.key + '\n  ' + [d.author_name ? ('by ' + d.author_name.join(', ')) : '', d.first_publish_year ? ('first published ' + d.first_publish_year) : ''].filter(Boolean).join(' · ')));
  },
  async paper_search(a) {
    const [oa, cr, ax] = await Promise.allSettled([
      fetchJson('https://api.openalex.org/works?search=' + encodeURIComponent(a.query) + '&per-page=5&mailto=quantrexa.info@gamil.com'),
      fetchJson('https://api.crossref.org/works?query.bibliographic=' + encodeURIComponent(a.query) + '&rows=5&select=title,URL,author,published,DOI&mailto=quantrexa.info@gamil.com'),
      fetchText('https://export.arxiv.org/api/query?search_query=all:%22' + encodeURIComponent(a.query) + '%22&start=0&max_results=5&sortBy=relevance', { timeout: 12000 })
    ]);
    const out = [];
    if (oa.status === 'fulfilled') ((oa.value || {}).results || []).forEach(w => { const loc = w.primary_location || {}; out.push((w.title || '') + ' — ' + (loc.landing_page_url || w.doi || '') + ' (' + (w.publication_year || '') + ', OpenAlex)'); });
    if (cr.status === 'fulfilled') (((cr.value || {}).message || {}).items || []).forEach(it => out.push(((it.title || [])[0] || '') + ' — ' + (it.URL || '') + ' (Crossref)'));
    if (ax.status === 'fulfilled') {
      for (const m of String(ax.value).matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
        const blk = m[1];
        const t = (blk.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
        const id = (blk.match(/<id>([^<]+)<\/id>/) || [])[1];
        if (t && id) out.push(dec(t) + ' — ' + id.trim().replace(/^http:/, 'https:') + ' (arXiv)');
      }
    }
    return out.length ? lines(out.slice(0, 14)) : 'No papers found.';
  },
  async internet_archive(a) {
    const media = ['texts', 'movies', 'audio', 'image', 'software'].includes(a.media) ? a.media : 'texts';
    const u = 'https://archive.org/advancedsearch.php?q=' + encodeURIComponent('(' + a.query + ') AND mediatype:(' + media + ')') + '&fl[]=identifier,title,description,creator&rows=8&page=1&output=json';
    const j = await fetchJson(u, { timeout: 12000 });
    return lines((((j.response || {}).docs) || []).map(d => (d.title || a.query) + ' — https://archive.org/details/' + d.identifier + '\n  ' + String(d.description || '').replace(/<[^>]+>/g, ' ').slice(0, 200)));
  },
  async tv_shows(a) {
    const j = await fetchJson('https://api.tvmaze.com/search/shows?q=' + encodeURIComponent(a.query), { timeout: 12000 });
    return lines((Array.isArray(j) ? j : []).slice(0, 6).map(x => {
      const s = x.show || {};
      return s.name + ' — ' + s.url + '\n  ' + [s.status || '', s.premiered ? ('premiered ' + s.premiered.slice(0, 4)) : '', (s.genres || []).join(', '), s.rating && s.rating.average ? ('★' + s.rating.average) : '', s.network ? s.network.name : ''].filter(Boolean).join(' · ');
    }));
  },
  async music_podcasts(a) {
    const media = ['music', 'podcast', 'movie'].includes(a.type) ? a.type : 'music';
    const j = await fetchJson('https://itunes.apple.com/search?term=' + encodeURIComponent(a.query) + '&media=' + media + '&limit=8&country=IN');
    return lines(((j || {}).results || []).map(r => {
      if (media === 'podcast') return (r.collectionName || '') + ' — ' + (r.collectionViewUrl || '') + ' by ' + (r.artistName || '');
      return [r.trackName, r.artistName].filter(Boolean).join(' — ') + ' — ' + (r.trackViewUrl || '') + ' [' + (r.primaryGenreName || '') + ']';
    }));
  },
  async weather(a) {
    const city = String(a.city || '').trim();
    if (!city) throw new Error('city required');
    const geo = await fetchJson('https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(city) + '&count=1&language=en');
    const place = (geo.results || [])[0];
    if (!place) return 'City not found: ' + city;
    const f = await fetchJson('https://api.open-meteo.com/v1/forecast?latitude=' + place.latitude + '&longitude=' + place.longitude + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=' + encodeURIComponent(place.timezone || 'auto'));
    const WMO = { 0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'fog', 51: 'light drizzle', 53: 'drizzle', 55: 'dense drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 80: 'light showers', 81: 'showers', 82: 'violent showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };
    const c = f.current || {}, d = f.daily || {};
    const days = (d.time || []).slice(0, 4).map((t, i) => t + ': ' + (d.temperature_2m_min || [])[i] + '°–' + (d.temperature_2m_max || [])[i] + '°C, ' + (WMO[d.weather_code && d.weather_code[i]] || ''));
    return place.name + ', ' + (place.country || '') + ' (' + (place.admin1 || '') + ')\nNow: ' + c.temperature_2m + '°C, ' + (WMO[c.weather_code] || '') + ', humidity ' + c.relative_humidity_2m + '%, wind ' + c.wind_speed_10m + ' km/h (at ' + c.time + ' ' + (f.timezone || '') + ')\nNext days:\n' + lines(days);
  },
  async stock_quote(a) {
    let sym = String(a.symbol || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!sym) throw new Error('symbol required (e.g. AAPL, RELIANCE.NS, BTC-USD)');
    const isPlainUS = !sym.includes('.') && !sym.includes('-');
    let lastErr = null;

    // 1) Yahoo Finance chart (richest data when reachable; query1 then query2 host)
    const yahooAttempts = [
      { host: 'query1', s2: sym },
      { host: 'query2', s2: sym }
    ];
    for (let yi = 0; yi < yahooAttempts.length; yi++) {
      const { host, s2 } = yahooAttempts[yi];
      try {
        const j = await fetchJson('https://' + host + '.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(s2) + '?range=5d&interval=1d', { timeout: 6000 });
        const meta = (((j || {}).chart || {}).result || [])[0] && j.chart.result[0].meta;
        if (!meta || meta.regularMarketPrice == null) throw new Error('nodata');
        const prev = meta.chartPreviousClose || meta.previousClose;
        const chg = prev ? ((meta.regularMarketPrice - prev) / prev * 100) : null;
        return [meta.symbol + ' (' + (meta.fullExchangeName || meta.exchangeName || '') + ')',
          'Price: ' + meta.regularMarketPrice + ' ' + (meta.currency || ''),
          chg != null ? ('Change vs prev close: ' + chg.toFixed(2) + '%') : '',
          meta.regularMarketDayHigh != null ? ('Day range: ' + meta.regularMarketDayLow + ' – ' + meta.regularMarketDayHigh) : '',
          meta.fiftyTwoWeekHigh != null ? ('52-week range: ' + meta.fiftyTwoWeekLow + ' – ' + meta.fiftyTwoWeekHigh) : ''
        ].filter(Boolean).join('\n');
      } catch (e) {
        lastErr = e;
        if (e.message === 'nodata' && isPlainUS && yi === 1) yahooAttempts.push({ host: 'query1', s2: sym + '.NS' }, { host: 'query1', s2: sym + '.BO' });
      }
    }

    // 2) CNBC quote API (US plain symbols + India -IN/-BO formats) — datacenter-friendly public widget API
    const cnbcSym = isPlainUS ? sym : (sym.endsWith('.NS') ? sym.slice(0, -3) + '-IN' : (sym.endsWith('.BO') ? sym.slice(0, -3) + '-BO' : null));
    if (cnbcSym) {
      try {
        const j = await fetchJson('https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=' + encodeURIComponent(cnbcSym) + '&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json', { timeout: 6000 });
        const q = (((j || {}).FormattedQuoteResult || {}).FormattedQuote || [])[0];
        if (q && q.last) {
          return [q.symbol + ' — ' + (q.name || sym) + ' (' + (q.exchange || '') + ', via CNBC)',
            'Price: ' + q.last + ' ' + (q.currencyCode || 'USD') + (q.last_timedate ? ' (' + q.last_timedate + ')' : ''),
            q.change_pct ? ('Change: ' + q.change + ' (' + q.change_pct + ')') : '',
            (q.high && q.low) ? ('Day range: ' + q.low + ' – ' + q.high) : '',
            q.previous_day_closing ? ('Previous close: ' + q.previous_day_closing) : '',
            q.volume ? ('Volume: ' + q.volume) : ''
          ].filter(Boolean).join('\n');
        }
        throw new Error('empty CNBC response');
      } catch (e) { lastErr = e; }
    }

    // 3) TradingView scanner (works for US + NSE/BSE symbols)
    try {
      const tvSymbols = [];
      if (sym.endsWith('.NS')) tvSymbols.push('NSE:' + sym.slice(0, -3));
      else if (sym.endsWith('.BO')) tvSymbols.push('BSE:' + sym.slice(0, -3));
      else if (isPlainUS) tvSymbols.push('NASDAQ:' + sym, 'NYSE:' + sym);
      else tvSymbols.push(sym);
      for (const tvs of tvSymbols) {
        try {
          const j = await fetchJson('https://scanner.tradingview.com/symbol?symbol=' + encodeURIComponent(tvs) + '&fields=close,change,description', { timeout: 6000 });
          if (j && j.close != null) {
            return [tvs + ' — ' + (j.description || sym) + ' (via TradingView)',
              'Price: ' + j.close,
              j.change != null ? ('Change: ' + Number(j.change).toFixed(2) + '%') : ''
            ].filter(Boolean).join('\n');
          }
        } catch (e) { lastErr = e; }
      }
    } catch (e) { lastErr = e; }

    // 4) Google Finance page data (structured embedded array) — last-resort fallback
    try {
      const gfTries = [];
      if (sym.endsWith('.NS')) gfTries.push({ base: sym.slice(0, -3), ex: 'NSE' });
      else if (sym.endsWith('.BO')) gfTries.push({ base: sym.slice(0, -3), ex: 'BSE' });
      else if (isPlainUS) gfTries.push({ base: sym, ex: 'NASDAQ' }, { base: sym, ex: 'NYSE' });
      for (const t of gfTries) {
        try {
          const html = await fetchText('https://www.google.com/finance/quote/' + encodeURIComponent(t.base) + ':' + t.ex, { timeout: 12000, headers: { 'Accept-Language': 'en-IN,en;q=0.9' } });
          const re = new RegExp('\\["' + t.base + '","' + t.ex + '"\\],"([^"]*)",0,"([A-Z]{3})",\\[([\\d.]+),(-?[\\d.]+),(-?[\\d.]+)');
          const m = html.slice(0, 2000000).match(re);
          if (m) {
            return [t.base + ':' + t.ex + ' — ' + (m[1] || t.base) + ' (via Google Finance)',
              'Price: ' + m[3] + ' ' + m[2],
              'Change: ' + m[4] + ' (' + m[5] + '%)'
            ].filter(Boolean).join('\n');
          }
        } catch (e) { lastErr = e; }
      }
    } catch (e) { lastErr = e; }

    // 5) Nasdaq official API (plain US symbols)
    if (isPlainUS) {
      try {
        const j = await fetchJson('https://api.nasdaq.com/api/quote/' + encodeURIComponent(sym) + '/info?assetclass=stocks', { timeout: 6000, headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
        const d = (j || {}).data || {};
        const pd = d.primaryData || {};
        const price = parseFloat(String(pd.lastSalePrice || '').replace(/[$,]/g, ''));
        if (!Number.isFinite(price)) throw new Error('no price in Nasdaq response');
        const wk = (((d.keyStats || {}).fiftyTwoWeekHighLow) || {}).value || '';
        return [sym + ' — ' + (d.companyName || sym) + ' (' + (d.exchange || 'NASDAQ') + ', via Nasdaq)',
          'Price: ' + price + ' USD (' + (pd.lastTradeTimestamp || '') + ', market ' + (d.marketStatus || '') + ')',
          pd.percentageChange ? ('Change: ' + pd.percentageChange + ' (' + (pd.netChange || '') + ')') : '',
          wk ? ('52-week range: ' + wk) : '',
          pd.volume ? ('Volume: ' + pd.volume) : ''
        ].filter(Boolean).join('\n');
      } catch (e) { lastErr = e; }
    }
    throw new Error('Stock quote not found for ' + sym + ' (' + (lastErr && lastErr.message) + '). Try e.g. AAPL, RELIANCE.NS, INFY.NS, BTC-USD.');
  },
  async crypto_price(a) {
    const map = { btc: 'bitcoin', eth: 'ethereum', sol: 'solana', doge: 'dogecoin', xrp: 'ripple', ada: 'cardano', bnb: 'binancecoin' };
    let ids = String(a.ids || 'bitcoin,ethereum').toLowerCase().split(',').map(x => map[x.trim()] || x.trim()).filter(Boolean).slice(0, 8).join(',');
    try {
      const j = await fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=' + ids + '&vs_currencies=usd,inr&include_24hr_change=true');
      if (j && Object.keys(j).length) return lines(Object.entries(j).map(([k, v]) => k + ': $' + v.usd + ' / ₹' + v.inr + (v.usd_24h_change != null ? ' (' + Number(v.usd_24h_change).toFixed(2) + '% 24h)' : '')));
      throw new Error('empty CoinGecko response');
    } catch (e) {
      // Fallback: Kraken public ticker (USD) + Frankfurter INR rate.
      // CoinGecko rate-limits shared cloud IPs hard; Kraken usually doesn't.
      const pairs = { bitcoin: 'XXBTZUSD', ethereum: 'XETHZUSD', solana: 'SOLUSD' };
      const wanted = ids.split(',').filter(id => pairs[id]);
      if (!wanted.length) throw e;
      const [kj, fx] = await Promise.allSettled([
        fetchJson('https://api.kraken.com/0/public/Ticker?pair=' + wanted.map(id => pairs[id]).join(',')),
        fetchJson('https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR')
      ]);
      const inrRate = fx.status === 'fulfilled' && fx.value && fx.value.rates && fx.value.rates.INR ? fx.value.rates.INR : null;
      const res = (kj.status === 'fulfilled' && kj.value && kj.value.result) || {};
      const out = wanted.map(id => {
        const sym = Object.keys(res).find(k => res[k] && String(res[k].c && res[k].c[0]) !== 'undefined');
        const item = sym ? res[sym] : null;
        const byPair = res[pairs[id]];
        const last = byPair && byPair.c && parseFloat(byPair.c[0]);
        if (!Number.isFinite(last)) return null;
        const open = byPair.o ? parseFloat(byPair.o) : null;
        const chg = open ? (((last - open) / open) * 100).toFixed(2) + '% today' : '';
        return id + ': $' + last.toLocaleString('en-US') + (inrRate ? ' / ₹' + Math.round(last * inrRate).toLocaleString('en-IN') + ' (approx)' : '') + (chg ? ' (' + chg + ')' : '');
      }).filter(Boolean);
      if (!out.length) throw e;
      return lines(out) + '\n(via Kraken + Frankfurter)';
    }
  },
  async translate(a) {
    const text = String(a.text || '').slice(0, 450);
    if (!text) throw new Error('text required');
    const from = String(a.from || 'en').slice(0, 8), to = String(a.to || 'hi').slice(0, 8);
    const j = await fetchJson('https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=' + encodeURIComponent(from + '|' + to));
    const t = j && j.responseData && j.responseData.translatedText;
    return t ? ('"' + text + '" (' + from + ' → ' + to + '):\n' + t) : 'Translation failed.';
  },
  async rss_reader(a) {
    const url = String(a.url || '');
    if (!engine.isSafePublicUrl(url)) throw new Error('Invalid or unsafe URL');
    const xml = await fetchText(url, { timeout: 10000 });
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, Math.min(parseInt(a.limit, 10) || 10, 30));
    if (!items.length) {
      const atom = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0, 10);
      return atom.length ? lines(atom.map(m => { const t = (m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || ''; const l = (m[1].match(/<link[^>]*href="([^"]+)"/) || [])[1] || ''; return dec(t) + ' — ' + l; })) : 'No feed items found (maybe not an RSS/Atom feed).';
    }
    return lines(items.map(m => {
      const g = (tag) => dec((m[1].match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>')) || [])[1] || '');
      return g('title') + ' — ' + g('link') + (g('pubDate') ? ' [' + g('pubDate') + ']' : '');
    }));
  },
  async url_info(a) {
    const url = String(a.url || '');
    if (!engine.isSafePublicUrl(url)) throw new Error('Invalid or unsafe URL');
    const r = await fetch(url, { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36' } });
    let title = '', desc = '';
    try {
      const txt = (await r.text()).slice(0, 400000);
      title = dec((txt.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      desc = dec((txt.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']*)["']/i) || [])[1] || '');
    } catch (e) { /* headers-only info still returned below */ }
    return lines([
      'URL: ' + r.url,
      'Status: ' + r.status + ' ' + r.statusText,
      'Content-Type: ' + (r.headers.get('content-type') || ''),
      'Title: ' + title,
      'Description: ' + desc,
      'Server: ' + (r.headers.get('server') || '')
    ]);
  },
  async calculator(a) {
    let expr = String(a.expression || '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/\^/g, '**');
    if (!expr.trim() || !/^[0-9+\-*/().%\s]+$/.test(expr)) throw new Error('Expression me sirf numbers aur + - * / % ( ) allowed hain.');
    const val = Function('"use strict"; return (' + expr + ');')();
    if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error('Result calculate nahi ho paya.');
    return a.expression + ' = ' + Number(val.toPrecision(12));
  },
  async current_datetime(a) {
    const tz = String(a.timezone || '').trim();
    try {
      const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: tz || undefined, dateStyle: 'full', timeStyle: 'long' });
      return 'Abhi ka time (' + (tz || 'server local') + '): ' + fmt.format(new Date()) + '\nISO: ' + new Date().toISOString() + '\nUnix: ' + Math.floor(Date.now() / 1000);
    } catch (e) { throw new Error('Invalid timezone: ' + tz); }
  }
};

// ------------------------------------------------------------ tool schemas
const S = (props, required) => ({ type: 'object', properties: props, required: required || [] });
const P = (type, desc) => ({ type, description: desc });
const TOOL_DEFS = [
  { name: 'web_search', description: 'Search the web across many free sources (Bing, DuckDuckGo, Marginalia, Wikipedia, GitHub, news, books, papers). Use for current facts and finding pages.', parameters: S({ query: P('string', 'Search query'), limit: P('integer', 'How many results (default 10)') }, ['query']) },
  { name: 'image_search', description: 'Search images across the web (Bing Images, Openverse, Wikimedia, NASA). Returns image URLs and page URLs.', parameters: S({ query: P('string', 'Image search query'), limit: P('integer', 'How many images') }, ['query']) },
  { name: 'video_search', description: 'Search videos (YouTube, Bing Videos, Dailymotion, Internet Archive). Returns watch URLs, thumbnails and durations.', parameters: S({ query: P('string', 'Video search query'), limit: P('integer', 'How many videos') }, ['query']) },
  { name: 'news_search', description: 'Search latest news articles (Google News RSS, Hacker News).', parameters: S({ query: P('string', 'News query'), limit: P('integer', 'How many stories') }, ['query']) },
  { name: 'read_url', description: 'Read and extract the main text of a webpage URL. Use to inspect a specific page before answering about it.', parameters: S({ url: P('string', 'Full http(s) URL') }, ['url']) },
  { name: 'deep_research', description: 'Deep multi-step research (up to ~2 min): plans sub-queries, reads 20+ websites, follows links, returns a cited report. Use only for thorough research questions.', parameters: S({ query: P('string', 'Research topic/question') }, ['query']) },
  { name: 'search_suggestions', description: 'Get search query suggestions (Google/DuckDuckGo/Wikipedia autocomplete) for a partial query.', parameters: S({ query: P('string', 'Partial query') }, ['query']) },
  { name: 'wikipedia_lookup', description: 'Look up a Wikipedia article by exact title or topic and return its intro extract with the article URL.', parameters: S({ title: P('string', 'Article title or topic') }, ['title']) },
  { name: 'github_repos', description: 'Search public GitHub repositories by name/topic, sorted by stars.', parameters: S({ query: P('string', 'Repository search query') }, ['query']) },
  { name: 'gitlab_projects', description: 'Search public GitLab projects by name/topic, sorted by stars.', parameters: S({ query: P('string', 'Project search query') }, ['query']) },
  { name: 'hackernews', description: 'Search Hacker News stories (title, link, points, comments).', parameters: S({ query: P('string', 'Hacker News search query') }, ['query']) },
  { name: 'stackoverflow_qa', description: 'Search Stack Overflow questions (title, link, score, answered status, tags).', parameters: S({ query: P('string', 'Programming question query') }, ['query']) },
  { name: 'book_search', description: 'Search books on Open Library (title, author, first published year, book page).', parameters: S({ query: P('string', 'Book title/author/topic') }, ['query']) },
  { name: 'paper_search', description: 'Search academic papers across OpenAlex, Crossref and arXiv.', parameters: S({ query: P('string', 'Paper/topic query') }, ['query']) },
  { name: 'internet_archive', description: 'Search archive.org (texts, movies, audio, images, software) — free books, films, old media.', parameters: S({ query: P('string', 'Archive search query'), media: P('string', 'One of: texts, movies, audio, image, software (default texts)') }, ['query']) },
  { name: 'tv_shows', description: 'Search TV shows (name, years, genres, rating, network) on TVMaze.', parameters: S({ query: P('string', 'TV show name') }, ['query']) },
  { name: 'music_podcasts', description: 'Search Apple iTunes: music tracks, podcasts, or movies (type=music|podcast|movie).', parameters: S({ query: P('string', 'Song/artist/podcast/movie query'), type: P('string', 'music, podcast or movie (default music)') }, ['query']) },
  { name: 'weather', description: 'Get current weather and 4-day forecast for a city (temperature, condition, humidity, wind).', parameters: S({ city: P('string', 'City name e.g. Patna, Delhi, Mumbai') }, ['city']) },
  { name: 'stock_quote', description: 'Get a live stock quote (price, change, day/52-week range). Symbol examples: AAPL, RELIANCE.NS, INFY.NS, TCS.NS, BTC-USD.', parameters: S({ symbol: P('string', 'Ticker symbol') }, ['symbol']) },
  { name: 'crypto_price', description: 'Get live crypto prices in USD and INR (CoinGecko). ids like bitcoin,ethereum or short names btc,eth,sol.', parameters: S({ ids: P('string', 'Comma-separated coin ids/names, default bitcoin,ethereum') }, []) },
  { name: 'translate', description: 'Translate text between languages (MyMemory). Default English to Hindi. Language codes: en, hi, hinglish not supported, es, fr, ar, bn, ta, te...', parameters: S({ text: P('string', 'Text to translate'), from: P('string', 'Source language code (default en)'), to: P('string', 'Target language code (default hi)') }, ['text']) },
  { name: 'rss_reader', description: 'Read an RSS/Atom feed URL and list its latest items (title, link, date).', parameters: S({ url: P('string', 'Feed URL'), limit: P('integer', 'How many items') }, ['url']) },
  { name: 'url_info', description: 'Inspect a URL: final URL after redirects, HTTP status, content-type, page title and meta description.', parameters: S({ url: P('string', 'Full http(s) URL') }, ['url']) },
  { name: 'calculator', description: 'Evaluate a safe arithmetic expression (numbers and + - * / % parentheses ^). Use for any maths instead of guessing.', parameters: S({ expression: P('string', 'Math expression e.g. 12845*1.18 or (500+250)/3') }, ['expression']) },
  { name: 'current_datetime', description: 'Get the current date and time, optionally in a specific IANA timezone (e.g. Asia/Kolkata, America/New_York, UTC).', parameters: S({ timezone: P('string', 'IANA timezone, optional') }, []) }
];
const TOOL_NAMES = TOOL_DEFS.map(t => t.name);

async function executeTool(name, args) {
  const fn = implementations[name];
  if (!fn) throw new Error('Unknown tool: ' + name);
  const out = await fn(args || {});
  return cap(typeof out === 'string' ? out : JSON.stringify(out));
}

// ---------------------------------------------------------------- agent loop
async function groqToolCall(messages, toolChoice) {
  const apiKey = process.env.GROQ_API_KEY || '';
  if (!apiKey) throw new Error('GROQ_API_KEY not configured');
  const models = [...new Set([process.env.GROQ_MODEL || 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'].filter(Boolean))];
  let lastErr = null;
  for (const model of models) {
    try {
      const base = String(process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
      const r = await fetch(base + '/chat/completions', {
        method: 'POST', timeout: 35000,
        headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, messages,
          tools: TOOL_DEFS.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
          tool_choice: toolChoice || 'auto', temperature: 0.5, max_tokens: 1200
        })
      });
      const j = await r.json();
      if (!r.ok) { lastErr = new Error((j.error && j.error.message) || ('Groq HTTP ' + r.status)); continue; }
      return { json: j, model: j.model || model };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Groq tool call failed');
}

async function runAgentWithTools(messages) {
  const convo = [...messages];
  const toolsUsed = [];
  let lastModel = null;
  const lastUserMsg = [...convo].reverse().find(m => m.role === 'user');
  const lastUserText = String(lastUserMsg && lastUserMsg.content || '');
  const needsTool = /(price|weather|mausam|stock|share ka|share ki|crypto|bitcoin|ethereum|ticket|latest news|taaza|calculator|calculate|tool use|search karke|current time|current date|time kya|date kya|kitne hote|live rate)/i.test(lastUserText);
  let nudges = 0;
  let forceRequired = false;
  for (let round = 0; round < 7; round++) {
    const { json, model } = await groqToolCall(convo, forceRequired ? 'required' : 'auto');
    lastModel = model;
    forceRequired = false;
    const msg = (json.choices && json.choices[0] && json.choices[0].message) || {};
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      const content = String(msg.content || msg.reasoning || '').trim();
      const intentLike = /(tool|search|check kar|use karunga|use karta|let me|fetch|dhoondh|main .*karta hoon|calculation)/i.test(content);
      // Model said it will use a tool (or the question clearly needs hard facts)
      // but answered with text instead of a tool call: nudge it once or twice,
      // the second time forcing tool_choice=required. Never guess prices/dates/maths.
      if (needsTool && toolsUsed.length === 0 && nudges < 2) {
        nudges++;
        if (content) convo.push({ role: 'assistant', content });
        convo.push({ role: 'user', content: 'Text me sirf irada mat batao — abhi sahi tool ki FUNCTION CALL karo (weather/stock_quote/crypto_price/web_search/read_url/calculator jo bhi suit kare), phir usi tool ke asli result se jawab do. Numbers, prices, dates ya calculations guess mat karo.' });
        forceRequired = true;
        continue;
      }
      return { text: content, model: lastModel, toolsUsed };
    }
    convo.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
    for (const call of calls) {
      const name = call.function && call.function.name;
      let args = {};
      try { args = JSON.parse((call.function && call.function.arguments) || '{}'); } catch (e) { args = {}; }
      if (name && !toolsUsed.includes(name)) toolsUsed.push(name);
      let result;
      try { result = await executeTool(name, args); }
      catch (e) { result = 'Tool ' + name + ' failed: ' + e.message; }
      convo.push({ role: 'tool', tool_call_id: call.id, content: result });
    }
  }
  // tool rounds exhausted: one final plain answer using everything collected
  const out = await engine.groqChat(convo, { maxTokens: 900, temperature: 0.5, timeout: 30000 });
  return { text: out.text, model: out.model, toolsUsed };
}


// Deterministic intent routing: server detects weather/stock/crypto/maths/
// time/translate/news/question intents in the user message and executes the
// matching tool(s) itself. The model then only writes the final answer from
// real tool data — it can never "forget" to call a tool or guess numbers.
function prefetchForMessage(userText) {
  const msg = String(userText || '');
  const jobs = [];
  const push = (name, args) => { if (!jobs.some(j => j.name === name)) jobs.push({ name, args }); };

  // calculator: any arithmetic-looking expression with at least one operator
  const exprMatch = msg.replace(/×/g, '*').replace(/÷/g, '/').match(/\d[\d\s]*[+\-*/^%][0-9\s+\-*/().^%]*\d/);
  if (exprMatch) {
    const expr = exprMatch[0].trim().replace(/\s+/g, ' ');
    if (/[+\-*/^%]/.test(expr)) push('calculator', { expression: expr });
  }

  // weather
  if (/(weather|mausam|temperature|temprature|mosam)/i.test(msg)) {
    let city = '';
    const pats = [
      /weather\s+(?:in|for|of)\s+([A-Za-z][A-Za-z ]{0,30})/i,
      /([A-Za-z][A-Za-z ]{0,30}?)\s+(?:ka weather|mein mausam|ka mausam|weather batao)/i,
      /(?:mausam|mosam)\s+(?:in|for|kaisa|kaisi)?\s*([A-Za-z][A-Za-z ]{0,30})/i
    ];
    for (const re of pats) { const m = msg.match(re); if (m && m[1]) { city = m[1].trim(); break; } }
    if (!city) {
      const cleaned = msg.replace(/weather|mausam|mosam|temperature|temprature|batao|aaj|ka|ki|ke|in|for|of|kaisa|kaisi|hai|please|\?/gi, ' ').replace(/\s+/g, ' ').trim();
      if (cleaned && cleaned.split(' ').length <= 4) city = cleaned;
    }
    if (city) push('weather', { city });
  }

  // stock quote: explicit stock/share word + a ticker token, or price word + TICKER
  const tickerHits = msg.match(/\b[A-Z]{1,6}(?:\.(?:NS|BO|US))?\b/g) || [];
  const cleanTickers = tickerHits.filter(t => !['INR', 'USD', 'AI', 'I', 'A', 'API', 'URL', 'Q'].includes(t));
  if (/(stock|share|ticker)/i.test(msg) && cleanTickers.length) {
    push('stock_quote', { symbol: cleanTickers[0] });
  } else if (/(price|rate|bhav|kitna)/i.test(msg) && cleanTickers.length && /\b[A-Z]{2,}\b/.test(msg)) {
    push('stock_quote', { symbol: cleanTickers[0] });
  }

  // crypto
  const cryptoIds = [];
  if (/\b(bitcoin|btc)\b/i.test(msg)) cryptoIds.push('bitcoin');
  if (/\b(ethereum|eth)\b/i.test(msg)) cryptoIds.push('ethereum');
  if (/\b(solana|sol)\b/i.test(msg)) cryptoIds.push('solana');
  if (/\b(dogecoin|doge)\b/i.test(msg)) cryptoIds.push('dogecoin');
  if (cryptoIds.length) push('crypto_price', { ids: cryptoIds.join(',') });

  // current date/time
  if (/(time kya|date kya|aaj ka din|current time|current date|abhi ka time|samay kya|aaj ki date)/i.test(msg)) {
    push('current_datetime', { timezone: 'Asia/Kolkata' });
  }

  // translate: quoted text preferred
  if (/(translate|tarjuma|anuvad|meaning of|मतलब)/i.test(msg)) {
    const qm = msg.match(/["'“]([^"'”]{2,200})["'”]/);
    const hasHindiScript = /[\u0900-\u097F]/.test(msg);
    const toHi = /hindi|hindi me|हिन्दी|हिंदी/i.test(msg);
    if (qm) push('translate', { text: qm[1], from: hasHindiScript ? 'hi' : 'en', to: hasHindiScript ? 'en' : (toHi ? 'hi' : 'hi') });
  }

  // bare domain mentioned (without https://) -> read that page
  const urlTok = msg.match(/\b([a-z0-9-]+\.)+(com|org|net|in|io|dev|ai|co|edu|gov)(\/[^\s]*)?/i);
  if (urlTok && !jobs.some(j => j.name === 'read_url')) {
    let u = urlTok[0].replace(/\.$/, '');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    push('read_url', { url: u });
  }

  const already = jobs.map(j => j.name);
  // news intent
  if (/(latest news|taza|taaza|news batao|khabar batao|aaj ki news|news kya hai)/i.test(msg)) {
    const topic = msg.replace(/latest news|taza|taaza|news batao|khabar batao|aaj ki news|news kya hai|batao|please|\?/gi, '').replace(/\s+/g, ' ').trim();
    push('news_search', { query: topic || msg, limit: 8 });
  } else if (!already.length && !/^(hi|hello|hey|namaste|good\s+(morning|evening|night|afternoon))\b/i.test(msg.trim()) && !/(tum kaun|kaun ho|tumhara naam|who are you|what is your name)/i.test(msg) && /\?|kitna|kitne|price|ticket|kab hai|kaise|kya hota hai/i.test(msg) && msg.trim().length > 12) {
    // generic factual question -> web search first (model answers from real results)
    const q2 = msg.replace(/search karke|search karo|batao|please|\?/gi, '').replace(/\s+/g, ' ').trim();
    push('web_search', { query: q2 || msg, limit: 8 });
  }
  return jobs.slice(0, 3);
}

module.exports = { TOOL_DEFS, TOOL_NAMES, executeTool, runAgentWithTools, implementations, prefetchForMessage };
