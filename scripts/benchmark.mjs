// Q Search benchmark — fixed queries, prints top-5 + simple expectation checks.
// Usage: npm run benchmark [-- http://127.0.0.1:3211]   (default: live site)
const BASE = (process.argv[2] || process.env.QB_BASE_URL || 'https://q-browser.onrender.com').replace(/\/$/, '');

const CASES = [
  { q: 'taj mahal ticket price', label: 'ticket price (official/ticket sites in top 5)', expect: /gov\.|ticket|tourism|asi/i },
  { q: 'best smartphone under 20000 india 2026', label: 'best phone (review/news sites in top 5)', expect: /digit|gadgets360|moneycontrol|smartprix|91mobiles|gsmarena|cashify|technosports|moneycontrol/i },
  { q: 'artificial intelligence kya hai', label: 'hindi factual (no junk blogs in top 3)' },
  { q: 'quantum computing applications', label: 'tech factual' },
  { q: 'python tutorial for beginners', label: 'tutorial (docs/tutorial sites in top 5)', expect: /w3schools|geeksforgeeks|programiz|realpython|freecodecamp|tutorialspoint|mozilla|python\.org/i },
  { q: 'india gate ticket price timings', label: 'ticket timings (official in top 5)', expect: /gov\.|ticket|timing|tourism/i },
  { q: 'iphone 16 price in india', label: 'product price (stores/news in top 5)', expect: /apple|amazon|flipkart|moneycontrol|gadgets360|ndtv|news|price/i },
  { q: 'latest technology news today', label: 'news today (news sites in top 5)', expect: /ndtv|aajtak|hindustan times|hindustantimes|news18|zee news|zeenews|bbc|the hindu|thehindu|india today|indiatoday|reuters|wired|cnn/i },
  { q: 'github browser automation library', label: 'code (github in top 5)', expect: /github\.com/i },
  { q: 'ashoka the great history', label: 'history factual' }
];

let pass = 0, fail = 0, scored = 0;
for (const c of CASES) {
  const url = BASE + '/api/search/web?q=' + encodeURIComponent(c.q) + '&limit=10';
  const t = Date.now();
  try {
    const r = await fetch(url);
    const d = await r.json();
    const res = d.results || [];
    console.log('\n=== ' + c.q + '  [' + (Date.now() - t) + 'ms, total ' + (d.total ?? '?') + ', sources: ' + (d.sourcesUsed || []).join(', ') + ']');
    res.slice(0, 5).forEach((x, i) => console.log('  ' + (i + 1) + '. [' + (x.kind || '') + '/' + (x.source || '') + '] ' + String(x.title || '').slice(0, 80)));
    if (c.expect || c.expectKind) {
      scored++;
      const top5 = res.slice(0, 5);
      const ok = c.expectKind
        ? top5.some(x => x.kind === c.expectKind)
        : top5.some(x => c.expect.test(String(x.url || '') + ' ' + String(x.title || '') + ' ' + String(x.source || '')));
      console.log('  CHECK ' + c.label + ': ' + (ok ? 'PASS ✅' : 'FAIL ❌'));
      if (ok) pass++; else fail++;
    }
  } catch (e) {
    console.log('\n=== ' + c.q + ' ERROR ' + e.message);
    fail++;
  }
}
console.log('\nBenchmark done: ' + pass + '/' + scored + ' checks passed' + (fail ? ' (' + fail + ' failed incl. errors)' : ''));
