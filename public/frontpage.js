// ─── PERIOD FRONT PAGE ────────────────────────────────────────────────────
// Builds a front page "as it might have looked" from data we already have (the event, its Wikipedia text,
// its image, key figures, and the other events of the day). Nothing here calls an outside service, and
// nothing is invented: every word of the stories comes from the sources already on the page.
// The page says plainly that it is a Pable imagining, and points to the real newspapers when we have them.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  const DAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

  // The paper's look by era: name, price, type style
  function style(y) {
    if (y < 500)  return { cls: 'fp-ancient',  name: 'The Daily Tablet',   price: 'One Obol',      tag: 'Carved fresh each morning' };
    if (y < 1000) return { cls: 'fp-medieval', name: 'The Annals',         price: 'Free to all',   tag: 'Kept by the scribes' };
    if (y < 1450) return { cls: 'fp-medieval', name: 'The Chronicle',      price: 'Free to all',   tag: 'Copied by hand' };
    if (y < 1700) return { cls: 'fp-broadside',name: 'The Broadside',      price: 'One Farthing',  tag: 'Printed by the press' };
    if (y < 1800) return { cls: 'fp-gazette',  name: 'The Gazette',        price: 'Three Pence',   tag: 'Published by authority' };
    if (y < 1860) return { cls: 'fp-gazette',  name: 'The Daily Gazette',  price: 'One Cent',      tag: 'Latest intelligence' };
    if (y < 1920) return { cls: 'fp-herald',   name: 'The Daily Herald',   price: 'Two Cents',     tag: 'All the news that is fit to print' };
    if (y < 1964) return { cls: 'fp-news',     name: 'The Daily News',     price: 'Five Cents',    tag: 'Final edition' };
    return            { cls: 'fp-modern',   name: 'The Daily Record',   price: '',              tag: 'The day as it happened' };
  }

  // Pable flips all its content at midnight Pacific (2:00 AM Central), so the front page uses that same date
  function pacificMD() {
    const pv = window.PABLE_PREVIEW_DAY;                       // a preview day (testing): /?day=07-20
    if (pv) return { m: +pv.slice(0, 2) - 1, d: +pv.slice(3) };
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
      return { m: +parts.find(p => p.type === 'month').value - 1, d: +parts.find(p => p.type === 'day').value };
    } catch (_) { const n = new Date(); return { m: n.getMonth(), d: n.getDate() }; }
  }
  function dateLine(year) {
    const { m, d } = pacificMD();
    let wd = '';
    if (year >= 1800) {                    // weekday only where the calendar is unambiguous
      const dt = new Date(Date.UTC(2000, m, d)); dt.setUTCFullYear(year);
      wd = DAYS[dt.getUTCDay()] + ', ';
    }
    return `${wd}${MONTHS[m]} ${d}, ${year}`;
  }

  // Long headlines read better split: "World War II: The Battle of ..." → kicker "World War II", headline the rest
  function splitHeadline(text) {
    let t = String(text || '').replace(/\[\[.*?\]\]/g, '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
    let kicker = '';
    const m = /^([^:]{3,40}):\s+(.{12,})$/.exec(t);
    if (m) { kicker = m[1]; t = m[2]; }
    if (t.length > 130) { t = t.slice(0, 130); t = t.slice(0, t.lastIndexOf(' ')) + '…'; }
    return { kicker, text: t };
  }
  function headline(text) { return splitHeadline(text).text; }
  // Whole sentences only, so a story never starts mid-word. "St.", "c." and initials don't end a sentence.
  const NOT_END = /(?:^|\s)(?:St|Mt|Mr|Mrs|Ms|Dr|Jr|Sr|Gen|Col|Capt|Lt|Sgt|Gov|Sen|No|vs|etc|c|ca|[A-Z])\.$/;
  function sentences(text) {
    const parts = String(text || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["'”’)]*(?=\s|$)|[^.!?]+$/g) || [];
    const out = [];
    for (const p of parts) { if (out.length && NOT_END.test(out[out.length - 1].trim())) out[out.length - 1] += p; else out.push(p); }
    return out.map(x => x.trim()).filter(Boolean);
  }
  // The deck: as many whole sentences as fit (at least one); the story picks up at the next sentence
  function splitLede(par, max) {
    const ss = sentences(par);
    let n = 1, len = (ss[0] || '').length;
    while (n < ss.length && n < 2 && len + 1 + ss[n].length <= max) { len += 1 + ss[n].length; n++; }
    let deck = ss.slice(0, n).join(' ');
    if (deck.length > max + 120) { deck = deck.slice(0, max); deck = deck.slice(0, deck.lastIndexOf(' ')) + '…'; }
    return { deck, rest: ss.slice(n).join(' ') };
  }
  function firstSentences(text, n, max) {
    let out = sentences(text).slice(0, n).join(' ');
    if (out.length > max) { out = out.slice(0, max); out = out.slice(0, out.lastIndexOf(' ')) + '…'; }
    return out;
  }

  // ev: the event; g: its cached goodies; others: the day's other events
  window.frontPageHTML = function (ev, g, others) {
    const year = parseInt(ev.year) || 0;
    const st = style(year);
    const title = String(ev.text || '').replace(/\[\[.*?\]\]/g, '');
    const full = ev.fullText || ev.fullSummary || ev.pages?.[0]?.extract || '';
    const paras = full.split(/\n+/).map(p => p.trim()).filter(p => p.length > 60);
    if (!title || !paras.length) return '';                      // nothing real to print → no page

    const { deck: lede, rest: firstRest } = splitLede(paras[0], 320);
    // the drop cap always starts a new sentence at the start of a paragraph
    const rest = [firstRest, ...paras.slice(1, 5)].map(p => p.trim()).filter(p => p.length > 40 && /^[“"'‘(]?[A-Z0-9]/.test(p));
    const hl = splitHeadline(title);
    const img = (window.wmFix || (u => u))(ev.pages?.[0]?.thumbnail?.source || ev.pages?.[0]?.originalimage?.source || '', 500);
    const people = (ev.peopleSummaries || []).filter(p => p && p.name && p.extract).slice(0, 3);
    const alsoList = (others || []).filter(o => o && o.year && o.text && !(String(o.year) === String(ev.year) && String(o.text) === String(ev.text))).slice(0, 4);
    const real = (g && g.newspapers && g.newspapers.length) ? g.newspapers.length : 0;
    const wiki = ev.pages?.[0]?.content_urls?.desktop?.page || '';

    return `
    <article class="frontpage ${st.cls}" aria-label="Imagined front page for ${esc(dateLine(year))}">
      <div class="fp-top"><span>${esc(st.tag)}</span><span>${esc(dateLine(year))}</span><span>${esc(st.price)}</span></div>
      <h3 class="fp-masthead">${esc(st.name)}</h3>
      <div class="fp-rule"></div>
      <div class="fp-kicker">${esc(hl.kicker || 'Special report')}</div>
      <h4 class="fp-headline${hl.text.length > 80 ? ' fp-long' : ''}">${esc(hl.text)}</h4>
      <p class="fp-deck">${esc(lede)}</p>
      <div class="fp-body">
        <div class="fp-cols">${img ? `<figure class="fp-figure"><img src="${esc(toHttps(img))}" alt="${esc(title)}" loading="lazy" onerror="this.closest('figure').remove()"/><figcaption>${esc(headline(title))}. Image: Wikimedia Commons</figcaption></figure>` : ''}${rest.map((p, i) => `<p${i === 0 ? ' class="fp-dropcap"' : ''}>${esc(p)}</p>`).join('')}</div>
      </div>
      <div class="fp-boxes">
        ${people.length ? `<section class="fp-box"><h5>Persons of note</h5>${people.map(p => `<p><strong>${esc(p.name)}.</strong> ${esc(firstSentences(p.extract, 1, 150))}</p>`).join('')}</section>` : ''}
        ${alsoList.length ? `<section class="fp-box"><h5>Also on this day, in history</h5>${alsoList.map(o => `<p><strong>${esc(o.year)}.</strong> ${esc(headline(o.text))}</p>`).join('')}</section>` : ''}
        ${real ? `<section class="fp-box fp-real"><h5>The real coverage</h5><p>${real} actual newspaper page${real > 1 ? 's' : ''} from the days that followed ${real > 1 ? 'are' : 'is'} in the Newspapers section below.</p><p><a href="#g-newspapers" class="fp-jump">See them ↓</a></p></section>` : ''}
      </div>
      <footer class="fp-foot">An imagined front page assembled by Pable from ${wiki ? `<a href="${esc(wiki)}" target="_blank" rel="noopener">Wikipedia</a>` : 'Wikipedia'} text and Wikimedia images. It is not a real newspaper.</footer>
    </article>
    <div class="fp-actions"><button type="button" class="fp-print" onclick="printFrontPage()">🖨 Print this page</button></div>`;
  };

  window.printFrontPage = function () {
    document.body.classList.add('print-fp');
    const done = () => { document.body.classList.remove('print-fp'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
  };
})();
