// Q Proxy — server-side web proxy powering Q Browser's private browsing mode.
// Pages are fetched by the Q server (websites see the server IP, never the
// user's), links/assets are rewritten to stay inside Q Browser, frame-busting
// headers are stripped, and an optional WebRTC block is injected. This is
// what makes Q Browser behave like Chrome (tabs, in-app navigation) without
// ever handing a click off to the system browser.
const fetch = require('node-fetch');

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function isSafePublicUrl(u) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol)) return false;
    const h = x.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^127\.|^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^169\.254\.|^0\./.test(h)) return false;
    if (h === '::1' || h.startsWith('fe80:')) return false;
    return true;
  } catch (e) { return false; }
}

function proxyUrlFor(absUrl, rtc) {
  return '/api/proxy?url=' + encodeURIComponent(absUrl) + (rtc ? '&rtc=0' : '');
}

function rewriteUrl(val, baseUrl, rtc) {
  const v = String(val || '').trim();
  if (!v || v.startsWith('#') || /^(data:|blob:|javascript:|mailto:|tel:|about:)/i.test(v)) return val;
  try {
    const abs = new URL(v, baseUrl);
    if (!/^https?:$/.test(abs.protocol)) return val;
    return proxyUrlFor(abs.href, rtc);
  } catch (e) { return val; }
}

function rewriteHtml(html, baseUrl, rtc) {
  let base = baseUrl;
  const baseM = html.match(/<base[^>]+href=["']([^"']+)["']/i);
  if (baseM) { try { base = new URL(baseM[1], baseUrl).href; } catch (e) {} }
  let out = html.replace(/<base[^>]*>/gi, '');
  const attrRe = /\b(href|src|action|poster)\s*=\s*("([^"]*)"|'([^']*)')/gi;
  out = out.replace(attrRe, (m, attr, quoted, dq, sq) => {
    const val = dq !== undefined ? dq : sq;
    const q = dq !== undefined ? '"' : "'";
    return attr + '=' + q + rewriteUrl(val, base, rtc) + q;
  });
  out = out.replace(/\bsrcset\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, quoted, dq, sq) => {
    const val = dq !== undefined ? dq : sq;
    const q = dq !== undefined ? '"' : "'";
    const rewritten = val.split(',').map(part => {
      const bits = part.trim().split(/\s+/);
      if (!bits[0] || bits[0].startsWith('data:')) return part;
      bits[0] = rewriteUrl(bits[0], base, rtc);
      return bits.join(' ');
    }).join(', ');
    return 'srcset=' + q + rewritten + q;
  });
  return out;
}

function rewriteCss(css, baseUrl, rtc) {
  return css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi, (m, dq, sq, uq) => {
    const val = (dq !== undefined ? dq : sq !== undefined ? sq : uq || '').trim();
    const rw = rewriteUrl(val, baseUrl, rtc);
    return 'url("' + rw + '")';
  });
}

function injectBridge(html, rtc) {
  // Storage shim first (before site scripts): sandboxed opaque-origin frames
  // throw on localStorage/serviceWorker access and many sites crash blank.
  // An in-memory shim keeps those sites alive without giving them access to
  // the real Q app storage (different origin by design).
  const shim = '<script>(function(){try{var store={};var ls={getItem:function(k){return k in store?store[k]:null;},setItem:function(k,v){store[k]=String(v);},removeItem:function(k){delete store[k];},clear:function(){store={};},key:function(i){return Object.keys(store)[i]||null;}};Object.defineProperty(ls,"length",{get:function(){return Object.keys(store).length;}});try{Object.defineProperty(window,"localStorage",{value:ls,configurable:true});}catch(e){}try{Object.defineProperty(window,"sessionStorage",{value:ls,configurable:true});}catch(e){}try{var jar="";Object.defineProperty(document,"cookie",{get:function(){return jar;},set:function(v){try{var p=String(v).split(";")[0];var nm=p.split("=")[0];var rest=jar?jar.split("; "):[];var fd=false;for(var i=0;i<rest.length;i++){if(rest[i].split("=")[0]===nm){rest[i]=p;fd=true;}}if(!fd&&nm)rest.push(p);jar=rest.join("; ");}catch(e){}},configurable:true});}catch(e){}try{Object.defineProperty(navigator,"serviceWorker",{value:undefined,configurable:true});}catch(e){}}catch(e){}})();</script>';
  const script = '<script>(function(){try{'
    + 'window.open=function(u){try{parent.postMessage({type:"qproxy-open",url:u},"*");}catch(e){}return null;};'
    + 'document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[target=_blank]"):null;if(a&&a.href){e.preventDefault();try{parent.postMessage({type:"qproxy-open",url:a.href},"*");}catch(err){}}},true);'
    + (rtc ? 'try{window.RTCPeerConnection=undefined;window.webkitRTCPeerConnection=undefined;window.RTCIceCandidate=undefined;}catch(e){}' : '')
    + '}catch(e){}})();</script>';
  const combined = shim + script;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + combined);
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, combined + '</head>');
  return combined + html;
}

async function handleProxy(req, res) {
  const rawUrl = String(req.query.url || '');
  const rtc = req.query.rtc === '0';
  if (!rawUrl || !isSafePublicUrl(rawUrl)) return res.status(400).type('text/plain').send('Q Proxy: invalid or unsafe URL.');

  // collect POST body (urlencoded/multipart pass-through, capped)
  let bodyBuf = null;
  if (req.method === 'POST') {
    const chunks = [];
    let size = 0;
    await new Promise((resolve) => {
      req.on('data', (c) => { size += c.length; if (size <= 2 * 1024 * 1024) chunks.push(c); });
      req.on('end', resolve);
      req.on('error', resolve);
    });
    bodyBuf = Buffer.concat(chunks);
  }

  let target = rawUrl;
  let method = req.method;
  let finalUrl = target;
  let upstream = null;
  for (let hop = 0; hop <= 5; hop++) {
    const headers = {
      'User-Agent': BROWSER_UA,
      'Accept': req.headers.accept || 'text/html,*/*',
      'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9'
    };
    if (bodyBuf && bodyBuf.length) headers['Content-Type'] = req.headers['content-type'] || 'application/x-www-form-urlencoded';
    upstream = await fetch(target, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : bodyBuf, redirect: 'manual', timeout: 20000 });
    if ([301, 302, 303, 307, 308].includes(upstream.status) && upstream.headers.get('location')) {
      const loc = new URL(upstream.headers.get('location'), target).href;
      if (!isSafePublicUrl(loc)) return res.status(400).type('text/plain').send('Q Proxy: unsafe redirect.');
      target = loc;
      if ([301, 302, 303].includes(upstream.status)) { method = 'GET'; bodyBuf = null; }
      finalUrl = target;
      continue;
    }
    finalUrl = target;
    break;
  }
  if (!upstream) return res.status(502).type('text/plain').send('Q Proxy: upstream failed.');

  const ctype = String(upstream.headers.get('content-type') || 'application/octet-stream');
  const isHtml = /text\/html/i.test(ctype);
  const isCss = /text\/css/i.test(ctype);

  res.status(upstream.status);
  res.setHeader('Content-Type', ctype);
  if (isHtml) res.setHeader('Cache-Control', 'no-store');
  else res.setHeader('Cache-Control', 'public, max-age=3600');
  // Deliberately do NOT forward upstream framing/security headers.

  if (isHtml || isCss) {
    let text = await upstream.text();
    if (text.length > 3000000) text = text.slice(0, 3000000);
    if (isHtml) {
      text = rewriteHtml(text, finalUrl, rtc);
      text = injectBridge(text, rtc);
    } else {
      text = rewriteCss(text, finalUrl, rtc);
    }
    return res.send(text);
  }

  const clen = parseInt(upstream.headers.get('content-length') || '0', 10);
  if (clen && clen > 15 * 1024 * 1024) return res.status(413).type('text/plain').send('Q Proxy: file too large.');
  upstream.body.on('error', () => { try { res.end(); } catch (e) {} });
  return upstream.body.pipe(res);
}

module.exports = { handleProxy, isSafePublicUrl, rewriteHtml, rewriteCss };
