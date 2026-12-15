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

  function headline(text) {
    let t = String(text || '').replace(/\[\[.*?\]\]/g, '').replace(/\s+/g, ' ').trim().replace(/[.]+$/, '');
    if (t.length > 96) { t = t.slice(0, 96); t = t.slice(0, t.lastIndexOf(' ')) + '…'; }
    return t;
  }
  function firstSentences(text, n, max) {
    const s = String(text || '').replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+(?=\s|$)/g) || [String(text || '')];
    let out = s.slice(0, n).join(' ').trim();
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

    const lede = firstSentences(paras[0], 2, 320);
    const rest = paras.slice(0, 5).map((p, i) => i === 0 ? p.slice(lede.length).trim() : p).filter(p => p.length > 40);
    const img = (ev.pages?.[0]?.originalimage?.source || ev.pages?.[0]?.thumbnail?.source || '').replace(/\/(\d+)px-/, (m, w) => `/${Math.max(+w, 640)}px-`);
    const people = (ev.peopleSummaries || []).filter(p => p && p.name && p.extract).slice(0, 3);
    const alsoList = (others || []).filter(o => o && o.year && o.text && !(String(o.year) === String(ev.year) && String(o.text) === String(ev.text))).slice(0, 4);
    const real = (g && g.newspapers && g.newspapers.length) ? g.newspapers.length : 0;
    const wiki = ev.pages?.[0]?.content_urls?.desktop?.page || '';

    return `
    <article class="frontpage ${st.cls}" aria-label="Imagined front page for ${esc(dateLine(year))}">
      <div class="fp-top"><span>${esc(st.tag)}</span><span>${esc(dateLine(year))}</span><span>${esc(st.price)}</span></div>
      <h3 class="fp-masthead">${esc(st.name)}</h3>
      <div class="fp-rule"></div>
      <div class="fp-kicker">Special report</div>
      <h4 class="fp-headline">${esc(headline(title))}</h4>
      <p class="fp-deck">${esc(lede)}</p>
      <div class="fp-body">
        ${img ? `<figure class="fp-figure"><img src="${esc(toHttps(img))}" alt="${esc(title)}" loading="lazy" onerror="this.closest('figure').remove()"/><figcaption>${esc(headline(title))}. Image: Wikimedia Commons</figcaption></figure>` : ''}
        <div class="fp-cols">${rest.map((p, i) => `<p${i === 0 ? ' class="fp-dropcap"' : ''}>${esc(p)}</p>`).join('')}</div>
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
