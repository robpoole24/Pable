/* ═══════════════════════════════════════════════════════════════════════
   PABLE v3 — app.js
   Full rabbit-hole goodies: people, places, coins, full articles,
   layered YouTube, primary sources, About section w/ Mr. Pable tribute
   ═══════════════════════════════════════════════════════════════════════ */

// ─── State ────────────────────────────────────────────────────────────
let todayEvents   = [];
let selectedEvent = null;
let sealBroken    = false;
let cpiCache      = null;
let currentView   = 'list'; // 'list' | 'event' | 'about'

// ─── HTTPS enforcer — fixes mixed content on all image URLs ─────────
function toHttps(url) {
  if (!url) return url;
  return url.replace(/^http:\/\//, 'https://');
}

// ─── Vocabulary sets ──────────────────────────────────────────────────
const ARCHAIC_WORDS = new Set([
  'henceforth','whereupon','hitherto','thereof','whereby','herein',
  'forthwith','thenceforth','whence','thither','hither','perchance',
  'forsooth','sennight','fortnight','farthing','groat','musket',
  'arquebus','trebuchet','ballista','catapult','phalanx','centurion',
  'praetor','consul','tribune','legate','prefect','serf','vassal',
  'liege','fealty','suzerainty','fiefdom','redcoat','minuteman',
  'dragoon','hussar','cuirassier','pikeman','galleon','brigantine',
  'frigate','carrack','privateer','corsair','apotheosis','hegemony',
  'satrap','vizier','caliph','emir','inquisition','heresy','crusade',
  'indulgence','schism','papal','plague','pestilence','miasma',
  'alchemy','astrolabe','quadrant','sextant','parchment','vellum',
  'illuminated','codex','papyrus','manuscript','siege','rampart',
  'bastion','castle','manor','guild','charter','parliament','jury',
  'verdict','liberty','republic','tyranny','empire','senate',
  'dictator','patrician','plebeian','gladiator','catapult','trebuchet',
  'longbow','crossbow','hauberk','destrier','palfrey','joust','melee'
]);

const STOP_WORDS = new Set([
  'about','after','again','against','along','already','also','although',
  'always','among','another','around','became','because','been','before',
  'being','between','both','could','during','every','first','following',
  'found','give','given','having','however','include','into','known',
  'later','least','less','made','make','many','more','most','much',
  'must','near','never','next','none','noted','often','once','only',
  'onto','other','over','part','place','same','several','since','small',
  'some','still','such','than','that','their','them','then','there',
  'these','they','this','those','through','time','under','until','upon',
  'used','very','were','what','when','where','while','which','will',
  'with','within','would','year','years','your','have','from','were'
]);

// ─── Init ─────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  loadTodayEvents();

  // Global image lightbox — click any .image-item img to view full size
  document.body.addEventListener('click', e => {
    const img = e.target.closest('.image-item img') || e.target.closest('.met-img');
    if (!img) return;
    const modal = document.createElement('div');
    modal.className = 'lightbox-modal';
    modal.innerHTML = `
      <div class="lightbox-backdrop"></div>
      <div class="lightbox-content">
        <img src="${img.src}" alt="${img.alt}" class="lightbox-img"/>
        <div class="lightbox-caption">${img.alt || img.closest('.image-item')?.querySelector('.image-caption')?.textContent || ''}</div>
        <button class="lightbox-close" aria-label="Close">✕</button>
      </div>`;
    document.body.appendChild(modal);
    requestAnimationFrame(() => modal.classList.add('lightbox-open'));
    const close = () => { modal.classList.remove('lightbox-open'); setTimeout(()=>modal.remove(), 300); };
    modal.querySelector('.lightbox-close').addEventListener('click', close);
    modal.querySelector('.lightbox-backdrop').addEventListener('click', close);
    document.addEventListener('keydown', function esc(e) { if(e.key==='Escape'){close();document.removeEventListener('keydown',esc);} });
  });

  // Browser back/forward button support
  window.addEventListener('popstate', e => {
    const state = e.state || { view: 'list' };
    if (state.view === 'list') {
      currentView = 'list'; selectedEvent = null; sealBroken = false;
      renderEventList();
    } else if (state.view === 'event' && state.eventIndex != null) {
      const ev = todayEvents[state.eventIndex];
      if (ev) { currentView = 'event'; openEvent(ev, false); }
      else { currentView = 'list'; renderEventList(); }
    } else if (state.view === 'about') {
      currentView = 'about'; showAbout(false);
    } else {
      currentView = 'list'; renderEventList();
    }
  });
});

// Push a new history state without triggering popstate
function pushState(view, extra = {}) {
  const state = { view, ...extra };
  const titles = {
    list:  'Pable — This Day in History',
    event: 'Pable — Event',
    about: 'Pable — About'
  };
  history.pushState(state, titles[view] || 'Pable', window.location.pathname);
}

function enterApp() {
  const splash = document.getElementById('splash');
  const appEl  = document.getElementById('app');
  splash.classList.add('hidden');
  setTimeout(() => {
    splash.style.display = 'none';
    appEl.style.display  = 'block';
    // Replace current history entry so back from list goes to splash, not off-app
    history.replaceState({ view: 'list' }, 'Pable', window.location.pathname);
    renderApp();
  }, 500);
}

// ─── SHELL ────────────────────────────────────────────────────────────
function renderApp() {
  const today     = PREVIEW_DAY ? new Date(2000, +PREVIEW_DAY.slice(0, 2) - 1, +PREVIEW_DAY.slice(3)) : new Date();
  const monthName = today.toLocaleString('en-US', { month: 'long' });
  const day       = today.getDate();
  const year      = today.getFullYear(); // kept for internal use

  document.getElementById('app').innerHTML = `<!-- Pable v5.4 -->
    <div class="pable-root">
      <div class="pable-header">
        <div class="pable-header-eyebrow">
          <button class="about-btn" onclick="showAbout()">About</button>
        </div>
        <h1 class="pable-wordmark">Pable</h1>
      </div>
      <div class="pable-date-banner">This Day in History — ${monthName} ${day}${AHEAD_DATE ? ' · built ahead' : PREVIEW_DAY ? ' · preview' : ''}</div>
      <div id="main-content"></div>
    </div>
  `;
  renderEventList();
}

// ─── PREVIEW DAYS (testing) ───────────────────────────────────────────
// /?day=07-20 shows a day built with POST /api/preview/build, instead of today
// /?date=2027-01-07 shows a day already built ahead for going live (see /api/ahead/status)
const AHEAD_DATE = ((new URLSearchParams(location.search).get('date') || '').match(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) || [''])[0];
const PREVIEW_DAY = AHEAD_DATE ? AHEAD_DATE.slice(5) : ((new URLSearchParams(location.search).get('day') || '').match(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) || [''])[0];
const DAY_Q = AHEAD_DATE ? `?date=${AHEAD_DATE}` : PREVIEW_DAY ? `?day=${PREVIEW_DAY}` : '';
window.PABLE_PREVIEW_DAY = PREVIEW_DAY;

// ─── LOAD EVENTS ──────────────────────────────────────────────────────
async function loadTodayEvents() {
  try {
    const res = await fetch('/api/events/today' + DAY_Q);
    const data = await res.json();
    // Guard against error responses
    if (!Array.isArray(data)) {
      console.error('Events API returned non-array:', data);
      document.getElementById('main-content').innerHTML =
        '<div style="padding:40px;text-align:center;color:var(--brown)">Loading history… please refresh in a moment.</div>';
      // Retry after 5 seconds
      setTimeout(loadTodayEvents, 5000);
      return;
    }
    // Most historically significant first (server scores readers + language editions).
    // Events cached before impact scoring existed have no score, so they stay oldest-to-newest.
    const hasImpact = data.some(e => e.impact && typeof e.impact.score === 'number');
    // The server sets the order (best first, with the top few all different kinds of story) as `rank`
    const hasRank = data.some(e => typeof e.rank === 'number');
    todayEvents = hasRank
      ? data.slice().sort((a,b) => (a.rank ?? 99) - (b.rank ?? 99))
      : hasImpact
      ? data.slice().sort((a,b) => (b.impact?.score ?? -1) - (a.impact?.score ?? -1))
      : data.slice().sort((a,b) => (parseInt(a.year)||0) - (parseInt(b.year)||0));
    if (document.getElementById('main-content')) renderEventList();
  } catch (e) {
    console.error('Events load failed:', e);
    setTimeout(loadTodayEvents, 5000); // retry on network error
  }
}

// ─── EVENT LIST ───────────────────────────────────────────────────────
function renderEventList() {
  closeVideoModal();
  const content = document.getElementById('main-content');
  if (!content) return;
  if (!todayEvents.length) {
    content.innerHTML = `<div class="loading-ink" style="padding:40px">Consulting the archives…</div>`;
    return;
  }
  content.innerHTML = `
    <div class="section-label">20 Events · Ranked by Historical Impact</div>
    ${todayEvents.map((ev, i) => eventCardHTML(ev, i)).join('')}
    <div class="source-footer">
      Events · Wikipedia On This Day<br>
      Images · Wikimedia · DPLA · Smithsonian · Europeana · NASA<br>
      Video · YouTube Data API v3 · Internet Archive<br>
      Newspapers · Chronicling America (LOC, 1770–1963)<br>
      Etymology · Merriam-Webster · Books · Open Library · Google Books · Gutenberg<br>
      Music · Open Opus · MusicBrainz · Internet Archive Audio<br>
      Coins · Nomisma · Wikimedia Commons · The Met · Numista<br>
      Inflation · FRED CPIAUCSL · Maps · OpenStreetMap · Leaflet
    </div>
  `;
  document.querySelectorAll('.event-card').forEach((card, i) => {
    // The list is shown oldest-first, but goodies are stored in the server's own order
    const evWithIdx = { ...todayEvents[i], _cacheIndex: todayEvents[i]._goodieIndex ?? i };
    card.addEventListener('click', () => openEvent(evWithIdx, true));
    card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openEvent(evWithIdx, true); } });   // keyboard and screen readers
  });
}

function eraLabel(year) {
  const y = parseInt(year) || 0;
  if (y < 500)   return 'Ancient';
  if (y < 1000)  return 'Early Medieval';
  if (y < 1400)  return 'Medieval';
  if (y < 1600)  return 'Renaissance';
  if (y < 1776)  return 'Early Modern';
  if (y < 1900)  return 'Modern Era';
  if (y < 1950)  return 'Early 20th C.';
  if (y < 2000)  return 'Late 20th C.';
  return 'Contemporary';
}

function eventCardHTML(ev, i) {
  const year    = ev.year || '?';
  const title   = (ev.text || 'Historical Event').replace(/\[\[.*?\]\]/g,'');
  const extract = ev.fullSummary || ev.pages?.[0]?.extract || '';
  const thumb   = ev.pages?.[0]?.thumbnail?.source || '';
  return `
    <div class="event-card" data-index="${i}" role="button" tabindex="0" aria-label="${escH(`${year}: ${String(title).replace(/<[^>]+>/g, '')}`)}">
      ${thumb ? `<img class="event-card-thumb" src="${thumb}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
      <div class="event-card-inner">
        <div class="event-card-era">${eraLabel(year)}</div>
        <div class="event-card-year">${year}</div>
        <div class="event-card-title">${title}</div>
        <div class="event-card-teaser">${extract.substring(0,200)}${extract.length>200?'…':''}</div>
        <div class="event-card-open-hint">Explore this event ↓</div>
      </div>
    </div>
  `;
}

// ─── OPEN EVENT ───────────────────────────────────────────────────────
function openEvent(ev, pushHistory = true) {
  selectedEvent = ev;
  sealBroken    = false;
  currentView   = 'event';
  // Push history state so browser back works
  if (pushHistory) {
    const idx = todayEvents.indexOf(ev);
    pushState('event', { eventIndex: idx });
  }

  const year     = ev.year || '?';
  const title    = (ev.text || '').replace(/\[\[.*?\]\]/g,'');
  const fullText = ev.fullText || ev.fullSummary || ev.pages?.[0]?.extract || '';
  const wikiUrl  = ev.pages?.[0]?.content_urls?.desktop?.page || '';

  // Split full article into paragraphs, take up to 6
  const paragraphs = fullText.split(/\n+/).filter(p=>p.trim().length>40).slice(0,6);

  try { ReadTools.stop(); } catch (_) {}
  closeVideoModal();
  const heroSrc = wmFix(ev.pages?.[0]?.thumbnail?.source || ev.pages?.[0]?.originalimage?.source || '', 960);
  const figure = heroSrc ? `
        <figure class="event-figure">
          <img src="${escH(toHttps(heroSrc))}" alt="${escH(title)}" loading="lazy" onerror="this.closest('figure').remove()"/>
          <figcaption>${escH(title)} · Wikipedia</figcaption>
        </figure>` : '';

  // The story opens as the period front page (the same Wikipedia text, set like a newspaper); the plain article is one tap away
  let fpTop = '';
  try { fpTop = (typeof frontPageHTML === 'function') ? frontPageHTML(ev, {}, todayEvents) : ''; } catch (e) { console.warn('front page', e); }
  let viewPref = 'paper';
  try { viewPref = localStorage.getItem('pable_view') === 'plain' ? 'plain' : 'paper'; } catch (_) {}

  document.getElementById('main-content').innerHTML = `
    <div class="event-expanded">
      <div class="event-expanded-header">
        <div class="event-expanded-era">${eraLabel(year)}</div>
        <div class="event-expanded-year">${year}</div>
        <div class="event-expanded-title">${title}</div>
      </div>
      <button class="back-btn" id="back-btn">← All Events</button>
      <div class="event-layout no-rail" id="event-layout">
        <aside class="video-rail" id="video-rail" aria-label="Videos about this event" hidden></aside>
        <div class="event-main">
          <div class="read-tools" id="read-tools" role="region" aria-label="Reading tools" hidden></div>
          ${fpTop ? `<div class="view-switch" role="group" aria-label="How to show the story">
            <button type="button" class="vs-btn" data-view="paper" aria-pressed="${viewPref === 'paper'}">📰 Front page</button>
            <button type="button" class="vs-btn" data-view="plain" aria-pressed="${viewPref !== 'paper'}">📄 Plain article</button>
          </div>` : ''}
          <div class="event-summary" id="event-summary">
            ${fpTop ? `<div class="fp-lead" id="fp-lead"${viewPref === 'paper' ? '' : ' hidden'}>${fpTop}</div>` : ''}
            <div class="plain-article" id="plain-article"${fpTop && viewPref === 'paper' ? ' hidden' : ''}>
            ${ev.curated?.context ? `<div class="curated-context">${ev.curated.context}</div>` : ''}
            ${figure}
            ${ev.infoboxMapUrl ? `
              <div class="infobox-map-wrap">
                <img src="${ev.infoboxMapUrl}" class="infobox-map" alt="Map of ${title}" loading="lazy"/>
                <div class="infobox-map-caption">Map · Wikipedia</div>
              </div>` : ''}
            ${paragraphs.map(p=>`<p>${p}</p>`).join('')}
            ${wikiUrl ? `<a class="wiki-link" href="${wikiUrl}" target="_blank" rel="noopener">Full Wikipedia article →</a>` : ''}
            </div>
          </div>
          <div class="seal-wrapper">
            <div id="wax-seal" class="seal-img-wrap" role="button" tabindex="0" aria-label="Break the seal and open the goodies">
              <img id="seal-img" src="wax_seal.png" alt="Wax Seal" class="seal-img"/>
            </div>
            <div class="seal-label" id="seal-label">Break the Seal · Open the Goodies</div>
          </div>
          <div id="goodies-container"></div>
        </div>
      </div>
    </div>
  `;

  // Videos are cached server-side, so the rail can fill in right away (before the seal is broken)
  getGoodies(ev).then(g => { if (selectedEvent === ev || selectedEvent?._cacheIndex === ev._cacheIndex) renderVideoRail(g, ev); });

  const mountTools = () => { try { ReadTools.mount(document.getElementById('read-tools'), document.getElementById('event-summary')); } catch (e) { console.warn('read tools', e); } };
  mountTools();
  document.querySelectorAll('.view-switch .vs-btn').forEach(b => b.addEventListener('click', () => {
    const v = b.dataset.view;
    try { localStorage.setItem('pable_view', v); } catch (_) {}
    document.getElementById('fp-lead').hidden = v !== 'paper';
    document.getElementById('plain-article').hidden = v === 'paper';
    document.querySelectorAll('.view-switch .vs-btn').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.view === v)));
    mountTools();
  }));
  // when the cached goodies arrive, point the front page at the real newspapers (if there are any)
  if (fpTop) getGoodies(ev).then(g => {
    const n = g && g.newspapers ? g.newspapers.length : 0;
    const boxes = document.querySelector('#fp-lead .fp-boxes');
    if (!n || !boxes || boxes.querySelector('.fp-real') || selectedEvent !== ev) return;
    boxes.insertAdjacentHTML('beforeend', `<section class="fp-box fp-real"><h5>The real coverage</h5><p>${n} actual newspaper page${n > 1 ? 's' : ''} from the days that followed ${n > 1 ? 'are' : 'is'} in the Historic Newspapers section, once you break the seal.</p></section>`);
  });

  document.getElementById('back-btn').addEventListener('click', () => {
    try { ReadTools.stop(); } catch (_) {}
    history.back(); // triggers popstate → renders event list
  });
  document.getElementById('wax-seal').addEventListener('click', breakSeal);
  document.getElementById('wax-seal').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); breakSeal(); } });
}

function breakSeal() {
  if (sealBroken) return;
  sealBroken = true;

  const wrap  = document.getElementById('wax-seal');
  const img   = document.getElementById('seal-img');
  const label = document.getElementById('seal-label');

  wrap.style.cursor = 'default';
  label.textContent = 'Opening…';

  // Swap static PNG for animated GIF — browser plays it automatically from frame 1
  img.src = 'WaxSealRemoval.gif';

  // Wait for GIF to finish playing, then fade out and load goodies
  // Adjust this timeout to match your GIF's actual duration
  setTimeout(() => {
    wrap.style.transition  = 'opacity 0.5s ease, transform 0.5s ease';
    wrap.style.opacity     = '0';
    wrap.style.transform   = 'scale(0.85) translateY(-8px)';
    label.style.transition = 'opacity 0.3s ease';
    label.style.opacity    = '0';
    setTimeout(() => {
      // Collapse seal area completely — no gap
      const wrapper = document.querySelector('.seal-wrapper');
      if (wrapper) wrapper.style.display = 'none';
      loadAllGoodies(selectedEvent);
    }, 500);
  }, 3000); // exactly matches GIF duration
}

// ─── LOAD ALL GOODIES — fetches pre-cached server-side data ──────────
async function loadAllGoodies(ev) {
  try {
  const container = document.getElementById('goodies-container');
  const year      = parseInt(ev.year) || new Date().getFullYear();
  const title     = (ev.text||'').replace(/\[\[.*?\]\]/g,'');
  const fullText  = ev.fullText || ev.fullSummary || ev.pages?.[0]?.extract || '';
  const pageTitle = ev.pages?.[0]?.title || '';
  const coords    = ev.coordinates || ev.pages?.[0]?.coordinates;
  const people    = ev.peopleSummaries || [];
  const entities  = ev.entities || { people: [] };

  // Fetch pre-cached goodies — always ready, built at midnight server-side
  const cachedGoodies = await getGoodies(ev);
  ev = { ...ev, goodies: cachedGoodies };

  const keyword     = pageTitle || title.split(' ').slice(0,5).join(' ');
  const isSpace     = /nasa|apollo|space|astronaut|rocket|moon|mars|orbit|satellite|shuttle|gemini|iss|hubble/i.test(title+fullText);
  // OCRE only covers Roman Imperial coins 27BCE–476CE — restrict strictly to ancient era
  const isRoman     = year < 500 && year > -100 &&
    /roman|caesar|augustus|legion|senate|consul|gladiator|colosseum|carthage/i.test(title+fullText);
  const isMedieval  = year >= 500 && year < 1500;
  const hasRecording = year >= 1877;
  const hasNewsVideo = year >= 1950;
  const currencyMention = extractCurrencyMention(fullText);
  const archaicTerms    = extractArchaicTerms(title+' '+fullText);

  // Curated resources — must come before queryExpansion which references curatedPeopleNames
  const curated = ev.curated || { videos: [], books: [], coins: [], context: null };
  const curatedPeopleNames = curated.people?.map(p => p.name) || [];

  // Key figure names — use enriched peopleSummaries first, fall back to entity extraction
  const titlePeople = people.length
    ? people.map(p => p.name).slice(0,3)
    : entities.people?.slice(0,3) || [];

  // Build fallback YouTube queries
  const fallbackQuery1 = curatedPeopleNames[0] || titlePeople[0] || keyword.split(' ').slice(0,3).join(' ');
  const fallbackQuery2 = curatedPeopleNames[1] || `${eraLabel(year)} history ${keyword.split(' ').slice(0,2).join(' ')}`;

  // Query expansion — now safe to reference curatedPeopleNames
  const queryExpansion = ev.queryExpansion || [keyword, ...curatedPeopleNames].filter(Boolean);

  // Pre-create ordered slots — goodies fill their slot when ready
  // This guarantees consistent order regardless of API response timing
  const GOODIE_ORDER = [
    'g-video-curated', 'g-figures', 'g-alive', 'g-images', 'g-fun', 'g-met', 'g-artifacts',
    'g-coins', 'g-cooking', 'g-yt-docs', 'g-yt-news', 'g-archive-video',
    'g-archive-audio', 'g-newsreels', 'g-newspapers', 'g-primary', 'g-etymology',
    'g-thesaurus', 'g-life', 'g-music', 'g-books', 'g-inflation',
    'g-map', 'g-nasa', 'g-gdelt', 'g-nyt', 'g-guardian', 'g-newsdata', 'g-texts'
  ];
  container.innerHTML = `
    <div class="goodies-title">Pable's Goodies</div>
    <div class="goodies-reveal" id="goodies-grid">
      ${GOODIE_ORDER.map(id => `<div id="${id}"></div>`).join('')}
    </div>
  `;

  const grid = document.getElementById('goodies-grid');

  // Merge curated people names into query list — these are the most precise
  const queryPeople = curatedPeopleNames.length ? curatedPeopleNames : titlePeople;
  // isModern flag — news APIs only useful for recent events
  const isModern = year >= 1950;
  const hasNewspaper = year >= 1770 && year <= 1963;

  // Render from pre-cached server-side goodies — no API calls needed
  const g = ev.goodies || {};
  const renderTasks = [];

  // 0. Curated videos
  if (curated.videos?.length) renderTasks.push(loadCuratedVideos(grid, curated.videos));

  // 1. Key figures
  renderTasks.push(loadPeopleDossiers(grid, people, year, curated.people));

  // Fun History and Cooking of the Era: their own sliders, spaced apart in the goodies
  {
    const seenV = new Set((g.youtubeVideos || []).filter(v => !isFunChannel(v)).map(v => v.id));
    const fun = [...(g.funVideos || []), ...(g.youtubeVideos || []).filter(isFunChannel)].filter(v => v.id && !seenV.has(v.id) && seenV.add(v.id));
    if (fun.length) fillSlot('g-fun', '🎭', 'Fun History', videoSliderHTML('fun', fun, FUN_NOTE), 'Weird History · History Buffs · Drunk History');
    const cook = (g.periodVideos || []).filter(v => v.id && !seenV.has(v.id) && seenV.add(v.id));
    if (cook.length) fillSlot('g-cooking', '🍲', 'Cooking & Life of the Era', videoSliderHTML('cook', cook, ''), 'Tasting History · Townsends · The Victorian Way · Handed Down Kitchen and more');
    const reels = (g.newsreels || []).filter(v => v.id && !seenV.has(v.id) && seenV.add(v.id));
    // a later event about someone the newsreels filmed: their reels from the archive, dated so it's clear they're earlier
    const archive = reels.length && reels[0].archive;
    if (archive) reels.forEach(r => { if (r.year && !String(r.title).includes(String(r.year))) r.title = `${r.title} (${r.year})`; });
    if (reels.length) fillSlot('g-newsreels', '🎞', archive ? 'From the Newsreel Archive' : 'Newsreels of the Day',
      videoSliderHTML('reels', reels, archive ? `${reels[0].about} in the newsreels, from years before this event. The language and views are those of the day.` : 'Shown in cinemas at the time. The language and views are those of the day.'),
      'British Pathé · Universal Newsreels · AP Archive · British Movietone · The Newsreel Archive · Periscope Film');
    if (fun.length || cook.length || reels.length) setTimeout(initVideoSliders, 0);
  }

  // 1b. Who else was alive that day (cached from server)
  if (g.contemporaries?.length) {
    const card = p => `
        <a class="alive-card" href="${escH(p.url)}" target="_blank" rel="noopener">
          ${p.img ? `<img src="${escH(wmFix(toHttps(p.img), 250))}" alt="" loading="lazy" onerror="this.outerHTML='<span class=&quot;alive-noimg&quot; aria-hidden=&quot;true&quot;>👤</span>'"/>` : '<span class="alive-noimg" aria-hidden="true">👤</span>'}
          <span class="alive-name">${escH(p.name)}</span>
          <span class="alive-years">${escH(p.born)}–${escH(p.died ?? '')} · age ${escH(p.age)}</span>
          <span class="alive-desc">${escH(p.desc || '')}</span>
        </a>`;
    // grouped (newer builds): in their prime · children then, famous later · the oldest still living
    const groups = [['prime', `Also alive on this day in ${escH(year)}`], ['young', 'Just kids then — famous later'], ['elder', 'The oldest still living']];
    const grouped = g.contemporaries.some(p => p.group);
    const html = grouped
      ? groups.map(([k, label]) => { const list = g.contemporaries.filter(p => p.group === k); return list.length ? `<p class="alive-lede">${label}:</p><div class="alive-grid">${list.map(card).join('')}</div>` : ''; }).join('')
      : `<p class="alive-lede">Famous people alive on this very day in ${escH(year)}:</p><div class="alive-grid">${g.contemporaries.map(card).join('')}</div>`;
    fillSlot('g-alive','🕰','Who Else Was Alive', html, 'Wikidata · Wikipedia');
  }

  // 2. Images (cached from server)
  if (g.images?.length || g.dplaImages?.length) {
    const imgs = [...(g.images||[]), ...(g.dplaImages||[])].slice(0,10);
    const html = `<div class="images-grid">${imgs.map(img=>`
      <div class="image-item">
        <img src="${toHttps(img.url)}" alt="${img.caption||''}" loading="lazy"
          onerror="this.closest('.image-item').style.display='none'"/>
        <div class="image-caption">${img.caption||''}<span class="img-source">${img.source||''}</span></div>
      </div>`).join('')}</div>`;
    fillSlot('g-images','🖼','Images & Artwork',html,'Wikimedia Commons · DPLA · Smithsonian');
  }

  // 2b. Art (paintings, sculpture, prints) and artifacts (tools, weapons, everyday objects) of the period (cached).
  //     Each section only appears if it has something in it.
  if (g.art?.length) {
    const isArt = a => (a.cat ? a.cat === 'art' : true);          // older caches have no category: treat as art
    const fine = g.art.filter(isArt), things = g.art.filter(a => !isArt(a));
    if (fine.length) {
      fillSlot('g-met','🎨','Art of the Era', pictureGrid(fine),
        sourceList(fine) + ' · paintings, sculpture, prints & manuscripts · public domain & open collections');
    }
    if (things.length) {
      fillSlot('g-artifacts','🏺','Artifacts of the Era',
        `<p class="goodie-context">Tools, weapons and everyday objects from the time and place.</p>${pictureGrid(things)}`,
        sourceList(things) + ' · public domain & open collections');
    }
  }

  // 3. Coins (cached)
  if (g.coins?.length) {
    const paper = g.coins.some(c => c.kind === 'note');
    const html = `<p class="goodie-context">${paper ? 'Coins and paper money' : 'Money'} from the time and place of this event.</p>${pictureGrid(g.coins)}`;
    fillSlot('g-coins','💰','Money of the Era',html, sourceList(g.coins));
  }

  // 4. YouTube videos are shown in the right-hand video rail (renderVideoRail), not here.

  // 5. Archive video (cached)
  if (g.archiveVideo?.length) {
    const html = g.archiveVideo.map(v=>`
      <a href="https://archive.org/details/${v.identifier}" target="_blank" class="video-item">
        <div class="video-thumb-placeholder">▶</div>
        <div>
          <div class="video-title">${(v.title||'').substring(0,90)}</div>
          <div class="video-source">Internet Archive · Free</div>
        </div>
      </a>`).join('');
    fillSlot('g-archive-video','📽','Archival Film',html,'Internet Archive (archive.org)');
  }

  // 6. Archive audio (cached)
  if (g.archiveAudio?.length) {
    const html = g.archiveAudio.map(a=>`
      <div class="audio-item">
        <div class="audio-title">${(a.title||'').substring(0,80)}</div>
        <audio controls preload="metadata" style="width:100%;margin-top:6px">
          <source src="/api/audio/proxy?url=${encodeURIComponent(a.audioUrl)}" type="audio/mpeg">
        </audio>
      </div>`).join('');
    fillSlot('g-archive-audio','🔊','Voices & Recordings',html,'Internet Archive (archive.org)');
  }

  // 7. Newspapers (cached) — a flip-through newsstand; the page about the event is highlighted when we know where it is
  if (g.newspapers?.length) {
    const fromIA = g.newspapers.some(p => p.pageImg), fromLoC = g.newspapers.some(p => !p.pageImg);
    fillSlot('g-newspapers','📰','Historic Newspapers', newsstandHTML(g.newspapers),
      [fromLoC && 'Chronicling America · Library of Congress', fromIA && 'Internet Archive'].filter(Boolean).join(' · ') + ' · Tap a page to read the whole paper');
    initNewsstands();
  }

  // 8. Primary sources (cached)
  if (g.primarySources?.length) {
    const html = g.primarySources.map(b=>`
      <div class="book-item">
        <div class="book-spine" style="background:#8B4513"></div>
        <div style="flex:1">
          <div class="book-title"><a href="${b.url}" target="_blank">${b.title}</a></div>
          <div class="book-author">${b.author}</div>
          <span class="book-type">${b.source} · Free to Read</span>
          <a href="${b.url}" target="_blank" class="archive-link" style="font-size:11px;display:inline-block;margin-top:4px">📖 Read free →</a>
        </div>
      </div>`).join('');
    fillSlot('g-primary','📜','Primary Sources & Chronicles',html,'Project Gutenberg');
  }

  // 9. Etymology (still client-side — lightweight MW calls)
  // Words of the Era: words that entered English around this time (built on the server, checked against
  // Merriam-Webster's first known use). The old fixed list only for early events, where it suits.
  if (g.wordsOfEra?.length) renderWordsOfEra(g.wordsOfEra, year);
  else if (year < 1700 && archaicTerms.length) {
    renderTasks.push(loadEtymology(grid, archaicTerms));
    if (ARCHAIC_WORDS.has(archaicTerms[0])) renderTasks.push(loadThesaurus(grid, archaicTerms[0]));
  }

  // 10. Life & Society (client-side Wikipedia — fast, no quota)
  renderTasks.push(loadLifeAndSociety(grid, keyword, year, fullText, curatedPeopleNames));

  // 11. Music of the time and place (cached)
  const mu = g.music;
  if (mu && (mu.recordings?.length || mu.composers?.length || mu.videos?.length)) {
    const player = (r) => {
      const src = r.proxy ? `/api/audio/proxy?url=${encodeURIComponent(r.url)}` : toHttps(r.url);
      return `<audio controls preload="none" style="width:100%;margin-top:4px"><source src="${escH(src)}"></audio>`;
    };
    const credit = (r) => [r.performer, r.license].filter(Boolean).map(escH).join(' · ')
      + (r.link ? ` · <a href="${escH(r.link)}" target="_blank" rel="noopener">${escH(r.source||'source')}</a>` : '');
    let html = mu.styles?.length ? `<p class="goodie-context">${mu.styles.map(escH).join(' · ')}</p>` : '';
    if (mu.recordings?.length) {
      html += `<div class="music-subhead">Listen</div>` + mu.recordings.map(r => `
        <div class="music-item"><div class="music-icon">♪</div>
          <div style="flex:1">
            <div class="music-title">${escH(r.title)}</div>
            <div class="music-composer">${credit(r)}</div>
            ${player(r)}
          </div></div>`).join('');
    }
    if (mu.composers?.length) {
      html += `<div class="music-subhead">Composers of the day</div>` + mu.composers.map(c => `
        <div class="music-item">
          ${c.portrait ? `<img src="${escH(toHttps(c.portrait))}" class="composer-portrait" onerror="this.style.display='none'"/>` : '<div class="music-icon">♪</div>'}
          <div style="flex:1">
            <div class="music-title">${c.url ? `<a href="${escH(c.url)}" target="_blank" rel="noopener">${escH(c.name)}</a>` : escH(c.name)}</div>
            <div class="music-composer">${c.born ?? '?'}–${c.died ?? ''}${c.countries?.length ? ' · ' + escH(c.countries[0]) : ''}</div>
            ${c.recording ? `<div class="music-composer" style="margin-top:4px">♪ ${escH(c.recording.title)}</div>${player(c.recording)}
              <div class="music-composer" style="font-size:10px">${credit(c.recording)}</div>` : ''}
          </div></div>`).join('');
    }
    if (mu.videos?.length) {
      html += `<div class="music-subhead">Hear it performed</div>` + videoCarousel(mu.videos);
    }
    fillSlot('g-music','🎵','Music of the Era', html, 'Wikimedia Commons · Internet Archive · Wikidata · YouTube');
  }

  // 12. Books (cached)
  if (g.books?.length) {
    const colors = ['#8B4513','#4A3728','#2C1A0E','#A07840','#6B3A2A','#3D2B1A'];
    const html = g.books.map((b,i)=>`
      <div class="book-item">
        <div class="book-cover">
          ${b.coverUrl
            ? `<img src="${toHttps(b.coverUrl)}" alt="${b.title||''}" loading="lazy"
                onerror="this.parentElement.innerHTML='<div class=\'book-cover-placeholder\' style=\'background:${colors[i%colors.length]}\'></div>'">`
            : `<div class="book-cover-placeholder" style="background:${colors[i%colors.length]}"></div>`}
        </div>
        <div style="flex:1">
          <div class="book-title">${b.url?`<a href="${b.url}" target="_blank">${b.title}</a>`:b.title}</div>
          <div class="book-author">${b.author||''}${b.year?' · '+b.year:''}</div>
          ${b.url&&(b.source==='Project Gutenberg'||b.source==='Open Library'||b.source==='Curated')
            ? `<a href="${b.url}" target="_blank" class="archive-link" style="font-size:11px">📖 Read free →</a>` : ''}
          <div class="book-note" style="font-size:10px;opacity:0.6;margin-top:2px">${b.source||''}</div>
        </div>
      </div>`).join('');
    fillSlot('g-books','📚','Reading List',html,'Open Library · Google Books');
  }

  // 13. Guardian (cached)
  // The New York Times at the time (1851 to today)
  if (g.nyt?.length) {
    const html = `<p class="goodie-context">What the Times reported in the days around the event.</p>` + g.nyt.map(r => `
      <div class="newspaper-item">
        ${r.thumbnail ? `<img src="${escH(toHttps(r.thumbnail))}" class="newspaper-thumb" style="height:70px;object-fit:cover;margin-bottom:6px" loading="lazy" onerror="this.style.display='none'"/>` : ''}
        <div class="newspaper-title"><a href="${escH(r.url)}" target="_blank" rel="noopener">${escH(r.headline || '')}</a></div>
        <div class="newspaper-meta">${escH(r.date || '')} · The New York Times${r.section ? ' · ' + escH(r.section) : ''}</div>
        ${r.summary ? `<div class="newspaper-snippet">${escH(r.summary.length > 220 ? r.summary.slice(0, 218) + '…' : r.summary)}</div>` : ''}
      </div>`).join('');
    fillSlot('g-nyt', '🗞', 'The New York Times', html, 'The New York Times Article Search API · nytimes.com links may ask you to subscribe');
  }

  if (g.guardian?.length) {
    const html = g.guardian.map(r=>`
      <div class="newspaper-item">
        ${r.thumbnail?`<img src="${toHttps(r.thumbnail)}" class="newspaper-thumb" style="height:70px;object-fit:cover;margin-bottom:6px" loading="lazy" onerror="this.style.display='none'"/>` : ''}
        <div class="newspaper-title"><a href="${r.url}" target="_blank">${r.headline||''}</a></div>
        <div class="newspaper-meta">${r.date||''} · The Guardian</div>
        ${r.trail?`<div class="newspaper-snippet">${r.trail.substring(0,120)}…</div>`:''}
      </div>`).join('');
    fillSlot('g-guardian','📰','The Guardian',html,'The Guardian Open Platform');
  }

  // 14. Inflation (client-side FRED — fast cached CPI data)
  if (currencyMention) renderTasks.push(loadInflation(grid, currencyMention, year));

  // 15–16. Map (Leaflet: street + satellite) with NASA imagery merged in for space events
  if (coords) renderTasks.push(loadMap(grid, coords, keyword, year, ev.infoboxMapUrl, isSpace, cachedGoodies?.historicMaps || []));
  else if (isSpace) renderTasks.push(loadNASA(grid, keyword, year));

  await Promise.allSettled(renderTasks);

  if (!grid.children.length) {
    grid.innerHTML = `<div class="empty-state" style="padding:20px 24px">No additional resources found. Try the Wikipedia article linked above.</div>`;
  }
  } catch(err) {
    const c = document.getElementById('goodies-container');
    if (c) c.innerHTML += `<div style="padding:20px;color:darkred;background:#fff8f0;font-family:monospace;font-size:12px;border:1px solid red;margin:10px">
      <b>Debug error:</b> ${err.message}<br><pre>${(err.stack||'').substring(0,500)}</pre></div>`;
    console.error('loadAllGoodies crash:', err);
  }
}

// ─── GOODIES PREFETCH (shared by the video rail and the goodies grid) ──
const goodiesCache = new Map();
function getGoodies(ev) {
  if (ev.goodies && ev.goodies._ready) return Promise.resolve(ev.goodies);
  const idx = ev._cacheIndex ?? null;
  if (idx === null) return Promise.resolve(ev.goodies || {});
  if (!goodiesCache.has(idx)) {
    goodiesCache.set(idx, fetch(`/api/goodies/${idx}` + DAY_Q)
      .then(r => r.ok ? r.json() : (ev.goodies || {}))
      .catch(() => { goodiesCache.delete(idx); return ev.goodies || {}; }));
  }
  return goodiesCache.get(idx);
}

// ─── NEWSSTAND ─────────────────────────────────────────────────────────
// A paper: { url, paper, place, date, snippet,
//            iiif,            // Library of Congress image service base for the page (optional)
//            hl: [{x,y,w,h}], // where the event is mentioned, as fractions (0–1) of the page (optional)
//            region: {x,y,w,h}, // the article's area as percentages of the page (optional)
//            imageUrl }       // fallback picture for older cached items
let newsPapers = [];
// Pictures come through our own server (fetched from the Library of Congress once, then kept); sizes match npImageUrls() in newspapers.js
const npImg = u => `/api/np/img?u=${encodeURIComponent(u)}`;
const npRegion = r => `pct:${r.x.toFixed(2)},${r.y.toFixed(2)},${r.w.toFixed(2)},${r.h.toFixed(2)}`;
function newsImg(p, mode, big = false) {
  // Internet Archive pages: whole page only (their server can't crop), with the story's words marked
  if (p.pageImg) return { src: npImg(`${p.pageImg}_w${big ? 2400 : 1200}.jpg`), boxes: (p.hl || []).map(h => ({ x: h.x * 100, y: h.y * 100, w: h.w * 100, h: h.h * 100 })) };
  if (!p.iiif) return { src: toHttps(p.imageUrl || ''), boxes: [] };
  if (mode === 'article' && p.region) {
    const r = p.region;
    const boxes = (p.hl || []).map(h => ({ x: (h.x * 100 - r.x) / r.w * 100, y: (h.y * 100 - r.y) / r.h * 100, w: h.w * 10000 / r.w, h: h.h * 10000 / r.h }));
    return { src: npImg(`${p.iiif}/${npRegion(r)}/${big ? '!2800,2800' : '!1400,1400'}/0/default.jpg`), boxes };
  }
  return { src: npImg(`${p.iiif}/full/${big ? '!2400,3600' : '!1200,1800'}/0/default.jpg`), boxes: (p.hl || []).map(h => ({ x: h.x * 100, y: h.y * 100, w: h.w * 100, h: h.h * 100 })) };
}
const hlHTML = boxes => boxes.map(b => `<span class="ns-hl" style="left:${b.x.toFixed(2)}%;top:${b.y.toFixed(2)}%;width:${b.w.toFixed(2)}%;height:${b.h.toFixed(2)}%" aria-hidden="true"></span>`).join('');
const paperLabel = p => p.paper || p.partof || (p.title || '').replace(/^Image \d+ of /, '') || 'Historic newspaper';
function newsstandHTML(papers) {
  newsPapers = papers;
  return `<div class="newsstand" data-i="0" data-mode="page">
    <div class="ns-stage">
      <button class="ns-nav ns-prev" aria-label="Previous newspaper">‹</button>
      <div class="ns-view" id="ns-view" aria-live="polite"></div>
      <button class="ns-nav ns-next" aria-label="Next newspaper">›</button>
    </div>
    <div class="ns-bar">
      <span class="ns-count" id="ns-count"></span>
      <span class="ns-modes" id="ns-modes">
        <button class="ns-mode" data-mode="article">The story</button>
        <button class="ns-mode" data-mode="page">Full page</button>
      </span>
      <button type="button" class="ns-read" id="ns-read">📖 Read it here</button>
    </div>
    <div class="ns-snippet" id="ns-snippet"></div>
  </div>`;
}
function renderNewsstand(root) {
  const i = +root.dataset.i, mode = root.dataset.mode;
  const p = newsPapers[i]; if (!p) return;
  const useMode = (mode === 'article' && p.region) ? 'article' : 'page';
  const { src, boxes } = newsImg(p, useMode);
  const view = root.querySelector('#ns-view');
  view.innerHTML = `
    <figure class="ns-page">
      <button type="button" class="ns-imgwrap" aria-label="Open ${escH(paperLabel(p))} to read">
        <img src="${escH(src)}" alt="${escH(`${paperLabel(p)}, ${p.date || ''}`)}" loading="lazy"/>
        ${hlHTML(boxes)}
        <span class="ns-loading" aria-hidden="true">Loading the page…</span>
      </button>
      <figcaption><strong>${escH(paperLabel(p))}</strong>${p.place ? ' · ' + escH(p.place) : ''}${p.date ? ' · ' + escH(p.date) : ''}</figcaption>
    </figure>`;
  const img = view.querySelector('img');
  img.addEventListener('load', () => img.parentElement.classList.add('loaded'));
  img.addEventListener('error', () => {            // the story crop failed: try the whole page, then give up quietly
    if (useMode === 'article') { const alt = newsImg(p, 'page'); if (img.src.indexOf(encodeURIComponent('/full/')) < 0) { img.src = alt.src; img.parentElement.querySelectorAll('.ns-hl').forEach(e => e.remove()); return; } }
    img.parentElement.classList.add('failed');
  });
  view.querySelector('.ns-imgwrap').addEventListener('click', () => openNewsReader(i, useMode, view.querySelector('.ns-imgwrap')));
  root.querySelector('#ns-count').textContent = `${i + 1} of ${newsPapers.length}`;
  root.querySelector('#ns-read').onclick = e => openNewsReader(i, useMode, e.currentTarget);
  root.querySelector('#ns-snippet').textContent = p.snippet ? '…' + p.snippet.slice(0, 240) + '…' : '';
  const modes = root.querySelector('#ns-modes');
  modes.style.display = (p.iiif && p.region) ? '' : 'none';
  modes.querySelectorAll('.ns-mode').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === useMode)));
  const multi = newsPapers.length > 1;
  root.querySelectorAll('.ns-nav').forEach(b => b.style.visibility = multi ? '' : 'hidden');
}
function initNewsstands() {
  document.querySelectorAll('.newsstand').forEach(root => {
    if (root.dataset.ready) return; root.dataset.ready = '1';
    const go = d => { root.dataset.i = (+root.dataset.i + d + newsPapers.length) % newsPapers.length; renderNewsstand(root); };
    root.querySelector('.ns-prev').addEventListener('click', () => go(-1));
    root.querySelector('.ns-next').addEventListener('click', () => go(1));
    root.querySelectorAll('.ns-mode').forEach(b => b.addEventListener('click', () => { root.dataset.mode = b.dataset.mode; renderNewsstand(root); }));
    root.tabIndex = 0;
    root.addEventListener('keydown', e => { if (e.target === root && e.key === 'ArrowLeft') go(-1); else if (e.target === root && e.key === 'ArrowRight') go(1); });
    renderNewsstand(root);
  });
}

// ─── NEWSPAPER READER: the whole paper, on Pable ─────────────────────────
// The story (cropped, words marked) or the full page, any page of the issue, zoom and drag, and the article as text.
let npr = null;
function openNewsReader(i, mode, opener) {
  closeNewsReader();
  const p = newsPapers[i]; if (!p) return;
  npr = { i, mode: (mode === 'article' && p.region) ? 'article' : 'page', pg: p.page || 0, zoom: 1, opener: opener || document.activeElement };
  const m = document.createElement('div');
  m.className = 'npr'; m.id = 'npr'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
  m.innerHTML = `
    <div class="npr-top">
      <button type="button" class="npr-btn" data-a="prevPaper" aria-label="Previous newspaper">‹ Paper</button>
      <div class="npr-title" id="npr-title"></div>
      <button type="button" class="npr-btn" data-a="nextPaper" aria-label="Next newspaper">Paper ›</button>
      <button type="button" class="npr-btn npr-x" data-a="close" aria-label="Close the newspaper">✕</button>
    </div>
    <div class="npr-tools">
      <span class="npr-group" id="npr-modes"><button type="button" class="npr-btn" data-a="article">The story</button><button type="button" class="npr-btn" data-a="page">Full page</button></span>
      <span class="npr-group" id="npr-pages"><button type="button" class="npr-btn" data-a="prevPage" aria-label="Previous page">‹</button><span id="npr-pgnum"></span><button type="button" class="npr-btn" data-a="nextPage" aria-label="Next page">›</button></span>
      <span class="npr-group"><button type="button" class="npr-btn" data-a="out" aria-label="Zoom out">−</button><span id="npr-zoom">100%</span><button type="button" class="npr-btn" data-a="in" aria-label="Zoom in">+</button><button type="button" class="npr-btn" data-a="fit">Fit</button></span>
    </div>
    <div class="npr-body">
      <div class="npr-view" id="npr-view" tabindex="0" aria-label="Newspaper page. Drag or use the arrow keys to move around."><div class="npr-imgwrap" id="npr-imgwrap"></div></div>
      <aside class="npr-text" id="npr-text"></aside>
    </div>`;
  document.body.appendChild(m);
  document.body.classList.add('modal-open');
  m.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b) nprAct(b.dataset.a); });
  document.addEventListener('keydown', nprKeys);
  // drag to move around a zoomed page
  const view = m.querySelector('#npr-view');
  let drag = null;
  view.addEventListener('pointerdown', e => { if (e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, l: view.scrollLeft, t: view.scrollTop }; view.setPointerCapture(e.pointerId); view.classList.add('dragging'); });
  view.addEventListener('pointermove', e => { if (!drag) return; view.scrollLeft = drag.l - (e.clientX - drag.x); view.scrollTop = drag.t - (e.clientY - drag.y); });
  const end = () => { drag = null; view.classList.remove('dragging'); };
  view.addEventListener('pointerup', end); view.addEventListener('pointercancel', end);
  view.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); nprAct(e.deltaY < 0 ? 'in' : 'out'); }, { passive: false });
  renderNewsReader();
  m.querySelector('.npr-x').focus();
}
function nprAct(a) {
  if (!npr) return;
  const p = newsPapers[npr.i], pages = p.pages || [];
  if (a === 'close') return closeNewsReader();
  if (a === 'prevPaper' || a === 'nextPaper') { const n = newsPapers.length; npr.i = (npr.i + (a === 'nextPaper' ? 1 : -1) + n) % n; const q = newsPapers[npr.i]; npr.pg = q.page || 0; npr.mode = 'page'; npr.zoom = 1; }
  else if (a === 'article' || a === 'page') { npr.mode = a; npr.zoom = 1; if (a === 'article') npr.pg = p.page || 0; }
  else if (a === 'prevPage' || a === 'nextPage') { if (!pages.length) return; npr.pg = Math.max(0, Math.min(pages.length - 1, npr.pg + (a === 'nextPage' ? 1 : -1))); npr.mode = 'page'; npr.zoom = 1; }
  else if (a === 'in') npr.zoom = Math.min(4, +(npr.zoom + 0.5).toFixed(1));
  else if (a === 'out') npr.zoom = Math.max(1, +(npr.zoom - 0.5).toFixed(1));
  else if (a === 'fit') npr.zoom = 1;
  renderNewsReader();
}
const npSrcText = p => p.pageImg ? 'Original at the Internet Archive' : 'Original at the Library of Congress';
function renderNewsReader() {
  const m = document.getElementById('npr'); if (!m || !npr) return;
  const p = newsPapers[npr.i], pages = p.pages || [];
  const onStoryPage = !pages.length || npr.pg === (p.page || 0);
  const big = npr.zoom > 1.4;
  let src, boxes;
  if (npr.mode === 'article' && p.region) ({ src, boxes } = newsImg(p, 'article', big));
  else if (onStoryPage) ({ src, boxes } = newsImg(p, 'page', big));
  else { src = npImg(p.pageImg ? `${pages[npr.pg]}_w${big ? 2400 : 1200}.jpg` : `${pages[npr.pg]}/full/${big ? '!2400,3600' : '!1200,1800'}/0/default.jpg`); boxes = []; }
  m.setAttribute('aria-label', `${paperLabel(p)}, ${p.date || ''}`);
  m.querySelector('#npr-title').innerHTML = `<strong>${escH(paperLabel(p))}</strong>${p.place ? ' · ' + escH(p.place) : ''}${p.date ? ' · ' + escH(p.date) : ''} <span class="npr-of">(${npr.i + 1} of ${newsPapers.length})</span>`;
  m.querySelectorAll('[data-a="prevPaper"],[data-a="nextPaper"]').forEach(b => b.hidden = newsPapers.length < 2);
  m.querySelector('#npr-modes').hidden = !p.region;
  m.querySelectorAll('#npr-modes .npr-btn').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.a === npr.mode)));
  m.querySelector('#npr-pages').hidden = npr.mode !== 'page' || pages.length < 2;
  m.querySelector('#npr-pgnum').textContent = pages.length ? `Page ${npr.pg + 1} of ${pages.length}` : '';
  m.querySelector('#npr-zoom').textContent = Math.round(npr.zoom * 100) + '%';
  const wrap = m.querySelector('#npr-imgwrap');
  wrap.style.width = (npr.zoom * 100) + '%';
  wrap.innerHTML = `<img src="${escH(src)}" alt="${escH(`${paperLabel(p)}, ${p.date || ''}${npr.mode === 'page' && pages.length ? ', page ' + (npr.pg + 1) : ''}`)}" draggable="false"/>${hlHTML(boxes)}<span class="ns-loading">Loading the page…</span>`;
  const img = wrap.querySelector('img');
  img.addEventListener('load', () => wrap.classList.add('loaded'));
  img.addEventListener('error', () => wrap.classList.add('failed'));
  wrap.classList.remove('loaded', 'failed');
  const text = m.querySelector('#npr-text');
  const paras = String(p.article || '').split(/\n{2,}/).map(t => t.trim()).filter(Boolean);
  text.innerHTML = paras.length ? `
      <h3>The article, as printed</h3>
      <p class="npr-note">Read from the scan by computer, so some words come out garbled. Compare with the picture.</p>
      <div class="npr-article">${paras.map(t => `<p>${escH(t)}</p>`).join('')}</div>
      <a class="npr-src" href="${escH(p.url || '#')}" target="_blank" rel="noopener">${npSrcText(p)}</a>`
    : `<p class="npr-note">${p.snippet ? escH('…' + p.snippet + '…') : ''}</p><a class="npr-src" href="${escH(p.url || '#')}" target="_blank" rel="noopener">${npSrcText(p)}</a>`;
  m.querySelector('.npr-body').classList.toggle('no-text', !paras.length && !p.snippet);
}
function nprKeys(e) {
  if (!npr) return;
  if (e.key === 'Escape') return closeNewsReader();
  const view = document.getElementById('npr-view');
  if (document.activeElement === view && npr.zoom > 1) {
    const d = 60;
    if (e.key === 'ArrowLeft') { view.scrollLeft -= d; e.preventDefault(); } else if (e.key === 'ArrowRight') { view.scrollLeft += d; e.preventDefault(); }
    else if (e.key === 'ArrowUp') { view.scrollTop -= d; e.preventDefault(); } else if (e.key === 'ArrowDown') { view.scrollTop += d; e.preventDefault(); }
    return;
  }
  if (e.key === '+' || e.key === '=') nprAct('in'); else if (e.key === '-') nprAct('out');
  else if (e.key === 'ArrowRight' && npr.mode === 'page') nprAct('nextPage'); else if (e.key === 'ArrowLeft' && npr.mode === 'page') nprAct('prevPage');
}
function closeNewsReader() {
  const m = document.getElementById('npr');
  document.removeEventListener('keydown', nprKeys);
  if (!m) { npr = null; return; }
  const opener = npr && npr.opener;
  m.remove(); document.body.classList.remove('modal-open'); npr = null;
  if (opener && document.contains(opener)) opener.focus();
}

// ─── VIDEO RAIL + MODAL PLAYER ─────────────────────────────────────────
// "Fun History" channels: entertaining, sometimes cheeky or salty — labelled so parents can decide.
const FUN_CHANNELS = /weird history|history buffs|drunk history/i;
const isFunChannel = v => FUN_CHANNELS.test(v.channel || '');
const FUN_NOTE = 'Fun History: entertaining takes on the past. Some language may not be suitable for children.';
let railVideos = [];
let modalOpener = null;

function renderVideoRail(g, ev) {
  const rail = document.getElementById('video-rail');
  const layout = document.getElementById('event-layout');
  if (!rail || !layout) return;
  const seen = new Set();
  // the rail is the real history; Fun History and Cooking of the Era get their own sliders in the goodies
  railVideos = (g.youtubeVideos || []).filter(v => v.id && !isFunChannel(v) && !seen.has(v.id) && seen.add(v.id)).map(v => ({ ...v, tag: '' })).slice(0, 50);
  if (!railVideos.length) { rail.hidden = true; layout.classList.add('no-rail'); return; }
  const anyFun = false;
  rail.innerHTML = `
    <div class="video-rail-head">▶ Videos</div>
    <div class="video-rail-list" role="list">
      ${railVideos.map((v, i) => `
        <button class="rail-card" role="listitem" data-i="${i}" aria-label="Play video: ${escH(v.title)}, from ${escH(v.channel || 'YouTube')}">
          <span class="rail-thumb"><img src="${escH(toHttps(v.thumb || `https://img.youtube.com/vi/${v.id}/mqdefault.jpg`))}" alt="" loading="lazy"/><span class="yt-play">▶</span></span>
          <span class="rail-title">${escH((v.title || '').substring(0, 80))}</span>
          <span class="rail-channel">${escH(v.channel || '')}${isFunChannel(v) ? ' <em class="fun-badge">Fun History</em>' : ''}${v.tag ? ` <em class="rail-tag">${escH(v.tag)}</em>` : ''}</span>
        </button>`).join('')}
    </div>
    ${anyFun ? `<div class="fun-note">${escH(FUN_NOTE)}</div>` : ''}`;
  rail.hidden = false;
  layout.classList.remove('no-rail');
  rail.querySelectorAll('.rail-card').forEach(b => b.addEventListener('click', () => openVideoModal(railVideos[+b.dataset.i], b)));
}

// A horizontal slider of videos inside the goodies (Fun History, Cooking of the Era)
const sliderVideos = {};
function videoSliderHTML(key, list, note) {
  sliderVideos[key] = list;
  return `<div class="vslider" data-key="${key}">
    <button type="button" class="vs-nav vs-prev" aria-label="Scroll back">‹</button>
    <div class="vslider-track" role="list">
      ${list.map((v, i) => `
        <button class="rail-card vslider-card" role="listitem" data-i="${i}" aria-label="Play video: ${escH(v.title)}, from ${escH(v.channel || 'YouTube')}">
          <span class="rail-thumb"><img src="${escH(toHttps(v.thumb || `https://img.youtube.com/vi/${v.id}/mqdefault.jpg`))}" alt="" loading="lazy"/><span class="yt-play">▶</span></span>
          <span class="rail-title">${escH((v.title || '').substring(0, 80))}</span>
          <span class="rail-channel">${escH(v.channel || '')}</span>
        </button>`).join('')}
    </div>
    <button type="button" class="vs-nav vs-next" aria-label="Scroll forward">›</button>
  </div>${note ? `<div class="fun-note">${escH(note)}</div>` : ''}`;
}
function initVideoSliders() {
  document.querySelectorAll('.vslider').forEach(root => {
    if (root.dataset.ready) return; root.dataset.ready = '1';
    const track = root.querySelector('.vslider-track'), list = sliderVideos[root.dataset.key] || [];
    const step = () => Math.max(200, track.clientWidth * 0.8);
    root.querySelector('.vs-prev').addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));
    root.querySelector('.vs-next').addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));
    track.querySelectorAll('.vslider-card').forEach(b => b.addEventListener('click', () => openVideoModal(list[+b.dataset.i], b)));
  });
}

function openVideoModal(v, opener) {
  closeVideoModal();
  modalOpener = opener || null;
  const m = document.createElement('div');
  m.className = 'vmodal'; m.id = 'vmodal';
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', v.title || 'Video');
  m.innerHTML = `
    <div class="vmodal-box">
      <button class="vmodal-x" id="vmodal-x" aria-label="Close video">✕</button>
      <div class="vmodal-frame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(v.id)}?autoplay=1&rel=0&cc_load_policy=1&playsinline=1&hl=en${v.start ? `&start=${+v.start}` : ''}"
        title="${escH(v.title || 'YouTube video')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>
      <div class="vmodal-meta">
        <div class="vmodal-title">${escH(v.title || '')}</div>
        <div class="vmodal-channel">${escH(v.channel || '')}${isFunChannel(v) ? ' <em class="fun-badge">Fun History</em>' : ''}
          · <a href="https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}${v.start ? `&t=${+v.start}s` : ''}" target="_blank" rel="noopener">Watch on YouTube</a></div>
        ${v.start ? `<div class="vmodal-chapter">Starts at ${Math.floor(v.start / 3600) ? Math.floor(v.start / 3600) + ':' + String(Math.floor(v.start / 60) % 60).padStart(2, '0') : Math.floor(v.start / 60)}:${String(v.start % 60).padStart(2, '0')}${v.chapter ? ` — ${escH(v.chapter)}` : ''}</div>` : ''}
        ${isFunChannel(v) ? `<div class="fun-note">${escH(FUN_NOTE)}</div>` : ''}
      </div>
    </div>`;
  m.addEventListener('click', e => { if (e.target === m) closeVideoModal(); });
  document.body.appendChild(m);
  document.body.classList.add('modal-open');
  document.getElementById('vmodal-x').addEventListener('click', closeVideoModal);
  document.getElementById('vmodal-x').focus();
  document.addEventListener('keydown', modalKeys);
}
function modalKeys(e) { if (e.key === 'Escape') closeVideoModal(); }
function closeVideoModal() {
  const m = document.getElementById('vmodal');
  document.removeEventListener('keydown', modalKeys);
  if (!m) return;
  m.remove();                       // removing the iframe also stops playback
  document.body.classList.remove('modal-open');
  if (modalOpener && document.contains(modalOpener)) modalOpener.focus();
  modalOpener = null;
}

// ─── HELPERS ──────────────────────────────────────────────────────────
// Wikipedia thumbnails come small; ask for a sharper size
// Wikimedia only serves pictures at standard widths now; any other width mostly fails ("429 Use thumbnail steps").
// So every Wikimedia picture is asked for at the next standard width up.
const WM_STEPS = [20, 40, 60, 120, 250, 330, 500, 960, 1280, 1920, 3840];
const wmStep = w => WM_STEPS.find(x => x >= w) || 3840;
function wmFix(url, min = 0) {
  if (!url) return url;
  let u = String(url);
  if (/upload\.wikimedia\.org\/.+\/thumb\//.test(u)) u = u.replace(/\/(\d+)px-([^/]+)$/, (m, n, rest) => `/${wmStep(Math.max(+n, min))}px-${rest}`);
  if (/(commons|\w+)\.wikimedia\.org\/wiki\/Special:FilePath\/|wikipedia\.org\/wiki\/Special:FilePath\//.test(u)) u = u.replace(/([?&]width=)(\d+)/, (m, k, n) => k + wmStep(Math.max(+n, min)));
  return u;
}
function bigThumb(url, w = 250) { return wmFix(url, w); }
// Safety net: fix any Wikimedia picture added to the page anywhere (coins, art, music, people) before it loads
(function watchWikimediaImages() {
  const fix = img => { const s = img.getAttribute('src'); if (s && /wikimedia\.org|wikipedia\.org/.test(s)) { const f = wmFix(s); if (f !== s) img.setAttribute('src', f); } };
  const scan = n => { if (n.nodeType !== 1) return; if (n.tagName === 'IMG') fix(n); else n.querySelectorAll?.('img').forEach(fix); };
  const start = () => { scan(document.body); new MutationObserver(ms => ms.forEach(m => m.type === 'attributes' ? fix(m.target) : m.addedNodes.forEach(scan))).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] }); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
function escH(s) {
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function sourceList(items) {
  return [...new Set(items.map(i => i.source).filter(Boolean))].join(' · ');
}
// Picture grid for coins / art — each picture links to the museum's own page
function pictureGrid(items) {
  return `<div class="images-grid">${items.map(c => {
    const img = `<img src="${escH(toHttps(c.url))}" alt="${escH(c.caption)}" loading="lazy"
        onerror="this.closest('.image-item').style.display='none'"/>`;
    return `<div class="image-item">
        ${c.link ? `<a href="${escH(c.link)}" target="_blank" rel="noopener">${img}</a>` : img}
        <div class="image-caption">${escH(c.caption)}<span class="img-source">${escH(c.source)}</span></div>
      </div>`;
  }).join('')}</div>`;
}
// Swipeable row of videos; tapping one plays it right in the card
function videoCarousel(videos) {
  return `<div class="yt-carousel">${videos.map(v => `
    <div class="yt-card" data-id="${escH(v.id)}">
      <button class="yt-thumb" onclick="playYouTube(this)" aria-label="Play ${escH(v.title)}">
        <img src="${escH(toHttps(v.thumb || `https://img.youtube.com/vi/${v.id}/mqdefault.jpg`))}" alt="" loading="lazy"/>
        <span class="yt-play">▶</span>
      </button>
      <div class="yt-title">${escH((v.title||'').substring(0,90))}</div>
      <div class="yt-channel">${escH(v.channel||'')}</div>
    </div>`).join('')}</div>`;
}
function playYouTube(btn) {
  const card = btn.closest('.yt-card');
  const id = card?.dataset.id;
  if (!id) return;
  btn.outerHTML = `<div class="yt-frame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0"
    title="YouTube video" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
}
function goodieCard(icon, title, bodyHTML, sourceNote='') {
  const div = document.createElement('div');
  div.className = 'goodie-section';
  div.innerHTML = `
    <div class="goodie-section-header"><span class="goodie-icon">${icon}</span>${title}</div>
    <div class="goodie-body">
      ${bodyHTML}
      ${sourceNote?`<div class="goodie-source">${sourceNote}</div>`:''}
    </div>`;
  return div;
}
function appendGoodie(grid, icon, title, html, source='') {
  grid.appendChild(goodieCard(icon, title, html, source));
}

// fillSlot — fills a named ordered slot (global scope so all goodie functions can use it)
function fillSlot(slotId, icon, title, bodyHTML, sourceNote='') {
  const slot = document.getElementById(slotId);
  if (!slot) return;
  slot.innerHTML = '';
  const card = goodieCard(icon, title, bodyHTML, sourceNote);
  slot.appendChild(card);
}
function extractCurrencyMention(text) {
  const pats = [/\$[\d,]+(?:\.\d+)?(?:\s?(?:million|billion|trillion))?/i,
    /£[\d,]+(?:\.\d+)?(?:\s?(?:million|billion))?/i,
    /[\d,]+\s(?:million|billion)?\s?(?:dollars?|pounds?|francs?|ducats?|shillings?|denarii|talents?)/i];
  for (const p of pats) { const m=text.match(p); if(m) return m[0]; }
  return null;
}
function extractArchaicTerms(text) {
  const words = text.toLowerCase().replace(/[^a-z\s]/g,'').split(/\s+/);
  const found = [];
  for (const w of words) {
    if (ARCHAIC_WORDS.has(w) && !found.includes(w)) { found.push(w); if(found.length>=4) break; }
  }
  return found;
}
function musicEpoch(year) {
  if (year < 1400)  return 'Medieval';
  if (year < 1600)  return 'Renaissance';
  if (year < 1750)  return 'Baroque';
  if (year < 1820)  return 'Classical';
  if (year < 1910)  return 'Romantic';
  return null;
}
function loadScript(src) {
  return new Promise(r => {
    if (document.querySelector(`script[src="${src}"]`)) return r();
    const s = document.createElement('script'); s.src=src; s.onload=r;
    document.head.appendChild(s);
  });
}
function loadCSS(href) {
  return new Promise(r => {
    if (document.querySelector(`link[href="${href}"]`)) return r();
    const l = document.createElement('link'); l.rel='stylesheet'; l.href=href; l.onload=r;
    document.head.appendChild(l);
  });
}

// ─── GOODIE 1: KEY FIGURES ────────────────────────────────────────────
// Uses curated people list when available; falls back to API entity extraction
// Filters strictly to human figures — never shows places or objects
async function loadPeopleDossiers(grid, people, year, curatedPeople=[]) {
  // If we have curated people definitions, fetch their Wikipedia summaries
  if (curatedPeople?.length) {
    const fetched = await Promise.all(curatedPeople.map(async p => {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(p.wikiTitle)}`,
          { headers: { 'User-Agent': 'PableHistoryApp/3.0 (educational; robpoole24@gmail.com)' } }
        ).then(r => r.json());
        if (res.type === 'disambiguation' || !res.extract) return null;
        // Only show if Wikipedia confirms this is a person
        const desc = (res.description || '').toLowerCase();
        const isPerson = /king|queen|emperor|count|duke|prince|general|pope|sultan|president|founder|commander|lord|earl|baron|knight|ruler|monarch|leader|minister|chancellor|bishop|archbishop|cardinal|tsar|pharaoh|caliph|vizier|senator|consul|tribune|knight/.test(desc);
        if (!isPerson && !p.role) return null;
        return {
          name: res.title,
          role: p.role || res.description || '',
          extract: res.extract?.substring(0, 350) || '',
          thumbnail: res.thumbnail?.source || null,
          url: res.content_urls?.desktop?.page || null
        };
      } catch { return null; }
    }));
    const valid = fetched.filter(Boolean);
    if (valid.length) {
      const html = valid.map(p => `
        <div class="person-card">
          ${p.thumbnail
            ? `<img class="person-portrait" src="${escH(toHttps(bigThumb(p.thumbnail)))}" alt="${escH(p.name)}" loading="lazy" onerror="this.outerHTML='<div class=&quot;person-portrait-placeholder&quot;>👤</div>'"/>`
            : '<div class="person-portrait-placeholder">👤</div>'}
          <div class="person-info">
            <div class="person-name">${p.name}</div>
            <div class="person-role">${p.role}</div>
            <div class="person-extract">${p.extract}</div>
            ${p.url ? `<a href="${p.url}" target="_blank" class="archive-link">Wikipedia →</a>` : ''}
          </div>
        </div>`).join('');
      fillSlot('g-figures', '👑', 'Key Figures', html, 'Wikipedia');
      return;
    }
  }

  // Fallback: API-extracted people — filter strictly to humans
  if (!people.length) return;
  const PLACE_WORDS = /comune|municipality|city|town|village|country|region|district|province|county|kingdom|empire|battle|island|mountain|river|sea|ocean|war|island/i;
  const PERSON_WORDS = /king|queen|count|duke|prince|emperor|general|sultan|pope|ruler|president|founder|commander|lord|baron|leader|minister|bishop|archbishop|tsar|pharaoh|caliph|senator|consul|knight/i;
  const humanPeople = people.filter(p => p.confirmed ||
    (PERSON_WORDS.test(p.extract || '') && !PLACE_WORDS.test(p.extract?.split('.')[0] || ''))
  ).slice(0, 5);
  if (!humanPeople.length) return;

  const html = humanPeople.map(p => `
    <div class="person-card">
      ${p.thumbnail
        ? `<img class="person-portrait" src="${escH(toHttps(bigThumb(p.thumbnail)))}" alt="${escH(p.name)}" loading="lazy" onerror="this.outerHTML='<div class=&quot;person-portrait-placeholder&quot;>👤</div>'"/>`
        : '<div class="person-portrait-placeholder">👤</div>'}
      <div class="person-info">
        <div class="person-name">${p.name}</div>
        ${p.role || p.born != null ? `<div class="person-role">${escH(p.role||'')}${p.born != null ? ` · ${p.born < 0 ? -p.born+' BC' : p.born}–${p.died == null ? '' : p.died < 0 ? -p.died+' BC' : p.died}` : ''}</div>` : ''}
        <div class="person-extract">${p.extract || ''}</div>
        ${p.url ? `<a href="${p.url}" target="_blank" class="archive-link">Wikipedia →</a>` : ''}
      </div>
    </div>`).join('');
  fillSlot('g-figures', '👑', 'Key Figures', html, 'Wikipedia');
}

// ─── GOODIE 2: IMAGES ─────────────────────────────────────────────────
async function loadImages(grid, keyword, year, isSpace, people=[]) {
  const images = [];
  // Use specific figure names for medieval/ancient events — NOT the battle name
  // "Roger II of Sicily" returns relevant images; "Battle of Nocera" returns generic war images
  const isOldEvent = parseInt(year) < 1900;
  const queries = isOldEvent && people.length
    ? [...people.slice(0,2), keyword]   // figures first for old events
    : [keyword, ...people.slice(0,2)];  // event first for modern events

  const [wikiRes, dplaRes, siRes, euroRes] = await Promise.allSettled([
    Promise.all(queries.map(q => fetchWikimediaImages(q))),
    fetch(`/api/dpla?q=${encodeURIComponent(keyword)}&page_size=4`).then(r=>r.json()).catch(()=>({docs:[]})),
    fetch(`/api/smithsonian?q=${encodeURIComponent(keyword)}&rows=4`).then(r=>r.json()).catch(()=>({response:{rows:[]}})),
    year < 1900 ? fetch(`/api/europeana?q=${encodeURIComponent(keyword)}&rows=5`).then(r=>r.json()).catch(()=>({items:[]})) : Promise.resolve({items:[]}),
  ]);

  if (wikiRes.status==='fulfilled') {
    wikiRes.value.flat().forEach(i => images.push(i));
  }
  if (dplaRes.status==='fulfilled') {
    (dplaRes.value.docs||[]).filter(d=>d.object).slice(0,3).forEach(d=>images.push({
      url:d.object, caption:(d.sourceResource?.title?.[0]||'DPLA').substring(0,80), source:'DPLA'
    }));
  }
  if (siRes.status==='fulfilled') {
    (siRes.value.response?.rows||[])
      .filter(r=>r.content?.descriptiveNonRepeating?.online_media?.media?.[0]?.thumbnail)
      .slice(0,3).forEach(r=>images.push({
        url:toHttps(r.content.descriptiveNonRepeating.online_media.media[0].thumbnail),
        caption:(r.title||'Smithsonian').substring(0,80), source:'Smithsonian'
      }));
  }
  if (euroRes.status==='fulfilled') {
    (euroRes.value.items||[]).filter(i=>i.edmPreview?.[0]).slice(0,4).forEach(i=>images.push({
      url:i.edmPreview[0],
      caption:(Array.isArray(i.title)?i.title[0]:i.title||'Europeana').substring(0,80),
      source:'Europeana'
    }));
  }

  // Met Museum — public domain, high-res, era-matched
  const metImgs = await fetchMetMuseum(keyword, year, people);
  images.push(...metImgs);

  const display = images.filter((img,i,a)=>a.findIndex(x=>x.url===img.url)===i).slice(0,30);
  if (!display.length) return;

  const html = `<div class="images-grid">${display.map(img=>`
    <div class="image-item">
      <img src="${img.url}" alt="${img.caption}" loading="lazy" onerror="this.closest('.image-item').style.display='none'"/>
      <div class="image-caption">${img.caption}<span class="img-source">${img.source||''}</span></div>
    </div>`).join('')}</div>`;
  fillSlot('g-images','🖼','Images & Artwork',html,'The Met · Wikimedia Commons · DPLA · Smithsonian · Europeana');
}

async function fetchWikimediaImages(keyword) {
  try {
    const q = encodeURIComponent(keyword);
    const data = await fetch(`https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${q}&gsrnamespace=6&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=500&format=json&origin=*&gsrlimit=8`).then(r=>r.json());
    return Object.values(data.query?.pages||{})
      .filter(p=>{
        const url = p.imageinfo?.[0]?.url || '';
        const title = (p.title||'').toLowerCase();
        if (!url || /\.(svg|gif)$/i.test(url)) return false;
        if (/flag|icon|button|logo|portrait.*cricket|cricket.*portrait|football|soccer|basketball|baseball|tennis/i.test(title)) return false;
        return true;
      })
      .slice(0,5).map(p=>({
        url:toHttps(p.imageinfo[0].url),
        caption:(p.imageinfo[0].extmetadata?.ImageDescription?.value||p.title||'').replace(/<[^>]+>/g,'').substring(0,80),
        source:'Wikimedia'
      }));
  } catch { return []; }
}

// Met Museum department IDs mapped to era/topic
// Full list: 3=Ancient Near East, 4=Arms & Armor, 6=Asian Art, 7=Cloisters,
//  9=Drawings & Prints, 10=Egyptian, 11=European Paintings, 12=European Sculpture,
//  13=Greek & Roman, 14=Islamic, 17=Medieval, 18=Musical Instruments, 21=Modern
function metDepartmentsForEvent(year, keyword) {
  const depts = [];
  const kw = (keyword||'').toLowerCase();
  const y  = parseInt(year) || 0;

  // Topic-specific overrides
  if (/egypt|pharaoh|pyramid|nile|cleopatra|ramesses|tutankhamun/i.test(kw)) depts.push(10);
  if (/greek|roman|caesar|augustus|gladiator|colosseum|sparta|athen|olymp/i.test(kw)) depts.push(13);
  if (/islam|ottoman|caliphate|mosque|sultan|saracen|moorish|arab/i.test(kw)) depts.push(14);
  if (/medieval|crusade|knight|castle|feudal|monastery|norman|byzantine/i.test(kw)) depts.push(17,7);
  if (/armor|sword|battle|siege|weapon|cannon|musket|lance|shield/i.test(kw)) depts.push(4);
  if (/music|instrument|harpsichord|lute|viol|trumpet|organ/i.test(kw)) depts.push(18);
  if (/china|japan|india|asia|buddhist|ming|tang|samurai|mongol/i.test(kw)) depts.push(6);

  // Era-based fallbacks if no topic match
  if (!depts.length) {
    if (y < -500)        depts.push(13, 10, 3);   // Classical antiquity + Egypt + ANE
    else if (y < 500)    depts.push(13, 12, 3);   // Roman + European + ANE
    else if (y < 1000)   depts.push(17, 7, 14);   // Medieval + Cloisters + Islamic
    else if (y < 1400)   depts.push(17, 7, 11);   // Medieval + Cloisters + European
    else if (y < 1600)   depts.push(11, 12, 9);   // European paintings + sculpture + drawings
    else if (y < 1800)   depts.push(11, 12, 9);   // Same
    else if (y < 1900)   depts.push(11, 21, 9);   // European + Modern + drawings
    else                 depts.push(21, 11, 9);   // Modern + European + drawings
  }
  return [...new Set(depts)].slice(0,3);
}

async function fetchMetMuseum(keyword, year, people=[]) {
  const BASE = 'https://collectionapi.metmuseum.org/public/collection/v1';
  const images = [];
  const y = parseInt(year) || 0;

  // Build search queries — event keyword + key people names
  const queries = [keyword, ...people.slice(0,2)].filter(Boolean);
  const deptIds = metDepartmentsForEvent(year, keyword);

  // Date range: bracket ±75 years around event, clamped to reasonable bounds
  const dateBegin = Math.max(y - 75, -3000);
  const dateEnd   = Math.min(y + 75,  2025);
  const dateParam = y !== 0 ? `&dateBegin=${dateBegin}&dateEnd=${dateEnd}` : '';
  const deptParam = deptIds.length ? `&departmentId=${deptIds.join('|')}` : '';

  for (const q of queries) {
    if (images.length >= 6) break;
    try {
      // Search with hasImages + isPublicDomain to ensure displayable results
      const searchUrl = `${BASE}/search?q=${encodeURIComponent(q)}&hasImages=true&isPublicDomain=true${deptParam}${dateParam}`;
      const search = await fetch(searchUrl).then(r=>r.json());
      const ids = (search.objectIDs || []).slice(0, 6);
      if (!ids.length) continue;

      // Fetch object details in parallel
      const objects = await Promise.all(
        ids.map(id => fetch(`${BASE}/objects/${id}`).then(r=>r.json()).catch(()=>null))
      );

      for (const obj of objects) {
        if (!obj || !obj.primaryImageSmall || images.length >= 8) continue;
        // Build a rich caption
        const parts = [obj.title, obj.artistDisplayName, obj.objectDate, obj.culture].filter(Boolean);
        const caption = parts.join(' · ').substring(0, 100);
        images.push({
          url:     toHttps(obj.primaryImageSmall),
          caption,
          source:  'The Met',
          metUrl:  obj.objectURL,
          dept:    obj.department
        });
      }
    } catch {}
  }
  return images;
}

// ─── GOODIE 2b: MET MUSEUM ARTIFACTS ────────────────────────────────
// Dedicated goodie showing artifacts, weapons, manuscripts, and art
// from The Met with full metadata and links to their collection pages
async function loadMetArtifacts(grid, keyword, year, people=[]) {
  const BASE = 'https://collectionapi.metmuseum.org/public/collection/v1';
  const y = parseInt(year) || 0;
  const deptIds = metDepartmentsForEvent(year, keyword);
  const dateBegin = Math.max(y - 100, -3000);
  const dateEnd   = Math.min(y + 100,  2025);
  const dateParam = y !== 0 ? `&dateBegin=${dateBegin}&dateEnd=${dateEnd}` : '';
  const deptParam = deptIds.length ? `&departmentId=${deptIds.join('|')}` : '';

  // Try isHighlight first (curator-selected important works), fall back to general
  const queries = [keyword, ...people.slice(0,1)].filter(Boolean);
  const artifacts = [];
  const seenIds   = new Set();

  for (const q of queries) {
    if (artifacts.length >= 6) break;
    for (const highlight of [true, false]) {
      if (artifacts.length >= 6) break;
      try {
        const highlightParam = highlight ? '&isHighlight=true' : '';
        const url = `${BASE}/search?q=${encodeURIComponent(q)}&hasImages=true&isPublicDomain=true${deptParam}${dateParam}${highlightParam}`;
        const search = await fetch(url).then(r=>r.json());
        const ids = (search.objectIDs||[]).filter(id=>!seenIds.has(id)).slice(0,5);
        if (!ids.length) continue;

        const objects = await Promise.all(
          ids.map(id => { seenIds.add(id); return fetch(`${BASE}/objects/${id}`).then(r=>r.json()).catch(()=>null); })
        );

        for (const obj of objects) {
          if (!obj || !obj.primaryImageSmall) continue;
          artifacts.push(obj);
          if (artifacts.length >= 6) break;
        }
      } catch {}
    }
  }

  if (!artifacts.length) return;

  const html = artifacts.map(obj => `
    <div class="met-artifact">
      <a href="${obj.objectURL||'#'}" target="_blank" class="met-img-link">
        <img src="${obj.primaryImageSmall}" alt="${obj.title||''}" loading="lazy"
          class="met-img" onerror="this.closest('.met-artifact').style.display='none'"/>
      </a>
      <div class="met-info">
        <div class="met-title">
          <a href="${obj.objectURL||'#'}" target="_blank">${(obj.title||'Untitled').substring(0,80)}</a>
        </div>
        ${obj.artistDisplayName ? `<div class="met-artist">${obj.artistDisplayName}${obj.artistDisplayBio?' · '+obj.artistDisplayBio.substring(0,50):''}</div>` : ''}
        <div class="met-meta">
          ${[obj.objectDate, obj.medium, obj.culture, obj.department].filter(Boolean).map(s=>s.substring(0,40)).join(' · ')}
        </div>
        ${obj.dimensions ? `<div class="met-dims">${obj.dimensions.substring(0,60)}</div>` : ''}
      </div>
    </div>`).join('');

  fillSlot('g-met','🏛️','The Met Collection',html,'The Metropolitan Museum of Art · Public Domain · metmuseum.org');
}

// ─── GOODIE 0: CURATED VIDEOS ────────────────────────────────────────
// Specific known videos for this event — always shown when matched
async function loadCuratedVideos(grid, videos) {
  if (!videos?.length) return;
  const html = videos.map(v => `
    <a href="https://youtube.com/watch?v=${v.id}" target="_blank" class="video-item">
      <img class="video-thumb-img"
        src="https://img.youtube.com/vi/${v.id}/mqdefault.jpg"
        alt="${v.title}" onerror="this.style.display='none'"/>
      <div>
        <div class="video-title">${v.title}</div>
        <div class="video-channel">${v.channel}</div>
        <div class="video-source">YouTube · ${v.type === 'short' ? 'Short' : v.type === 'speech' ? 'Primary Source' : 'Documentary'}</div>
      </div>
    </a>`).join('');
  fillSlot('g-video-curated', '🎬', 'Video — This Event', html, 'YouTube · Curated');
}

// ─── GOODIE 3: COINS ─────────────────────────────────────────────────
async function loadCoins(grid, keyword, people=[], isRoman=false, curatedCoins=[]) {
  const coinImages = [];

  // 0. Curated coins — specific known coins for this event (highest priority)
  if (curatedCoins?.length) {
    curatedCoins.forEach(c => coinImages.push(c));
    // If we have enough curated coins, skip API calls (they often return wrong results)
    if (coinImages.length >= 4) {
      const html = `
        <p class="goodie-context">Coinage from the rulers and regions involved in this event.</p>
        <div class="images-grid">${coinImages.map(c=>`
          <div class="image-item">
            <img src="${c.url}" alt="${c.caption}" loading="lazy" onerror="this.closest('.image-item').style.display='none'"/>
            <div class="image-caption">${c.caption}<span class="img-source">${c.source||''}</span></div>
          </div>`).join('')}</div>`;
      fillSlot('g-coins','💰','Money of the Era',html,'Curated · Wikimedia Commons');
      return;
    }
  }

  // 0b. OCRE for strictly ancient Roman events only (27 BCE – 476 CE)
  if (isRoman && coinImages.length < 4) {
    const romanQuery = people[0]?.split(' ')[0] || keyword.split(' ')[0];
    try {
      const r = await fetch(`/api/ocre?q=${encodeURIComponent(romanQuery)}`);
      if (r.ok) {
        const data = await r.json();
        (data.results||[]).filter(c=>c.thumbnail).slice(0,4).forEach(c=>coinImages.push({
          url: c.thumbnail,
          caption: (c.label || 'Roman Imperial coin') + (c.date ? ` · ${c.date}` : ''),
          source: 'OCRE'
        }));
      }
    } catch (e) { console.warn('OCRE error (non-fatal):', e.message); }
  }

  // 1. Numista API — use emperor/ruler name not event name for better results
  // Response: { count, types: [{ id, title, issuer:{name}, min_year, max_year,
  //   obverse_thumbnail, reverse_thumbnail }] }
  // Use people names for coin search — much more accurate than event keywords
  // e.g. "Frederick Barbarossa" finds his coins; "Friedrich Barbarossa arrives at Niš" doesn't
  const coinPeople = people.length ? people : [keyword.split(' ').slice(0,3).join(' ')];
  const numistaQueries = [
    ...coinPeople.slice(0,2),
    // Also try first 2 words of keyword as fallback
    keyword.split(' ').slice(0,2).join(' ')
  ];
  for (const q of numistaQueries) {
    try {
      const data = await fetch(`/api/numista?q=${encodeURIComponent(q)}&count=6`).then(r=>r.json());
      (data.types||[]).forEach(t => {
        const label = [t.title, t.issuer?.name, t.min_year ? `${t.min_year}${t.max_year&&t.max_year!==t.min_year?'–'+t.max_year:''}` : ''].filter(Boolean).join(' · ');
        if (t.obverse_thumbnail) coinImages.push({ url: t.obverse_thumbnail, caption: label, source: 'Numista' });
        if (t.reverse_thumbnail) coinImages.push({ url: t.reverse_thumbnail, caption: label + ' (reverse)', source: 'Numista' });
      });
    } catch {}
    if (coinImages.length >= 4) break;
  }

  // 2. Wikimedia numismatic search — fills gaps
  if (coinImages.length < 4) {
    const wikiQueries = [
      ...people.slice(0,2).map(p => p + ' coin numismatic'),
      keyword.split(' ').slice(0,2).join(' ') + ' medieval coin'
    ];
    for (const q of wikiQueries) {
      const imgs = await fetchWikimediaImages(q);
      coinImages.push(...imgs);
      if (coinImages.length >= 6) break;
    }
  }

  // 3. OCRE — strictly ancient Roman only
  if (isRoman && coinImages.length < 4) {
    try {
      const q = people[0] || keyword.split(' ')[0];
      const r = await fetch(`/api/ocre?q=${encodeURIComponent(q)}`);
      if (r.ok) {
        const data = await r.json();
        (data.results||[]).filter(c=>c.thumbnail).slice(0,3).forEach(c=>coinImages.push({
          url: c.thumbnail,
          caption: c.label || 'Roman Imperial coin',
          source: 'OCRE'
        }));
      }
    } catch (e) { console.warn('OCRE error (non-fatal):', e.message); }
  }

  const display = coinImages.filter((c,i,a)=>a.findIndex(x=>x.url===c.url)===i).slice(0,8);
  if (!display.length) return;

  const html = `
    <p class="goodie-context">Coinage from the rulers and regions involved in this event — a direct window into the economy, iconography, and self-image of the period.</p>
    <div class="images-grid">${display.map(c=>`
      <div class="image-item">
        <img src="${c.url}" alt="${c.caption}" loading="lazy" onerror="this.closest('.image-item').style.display='none'"/>
        <div class="image-caption">${c.caption}<span class="img-source">${c.source||''}</span></div>
      </div>`).join('')}</div>`;
  fillSlot('g-coins','💰','Money of the Era',html,'Numista · Wikimedia Numismatic · OCRE (Roman Coins)');
}

// ─── GOODIE 4: YOUTUBE DOCS ───────────────────────────────────────────
async function loadYouTubeDocs(grid, keyword, fallback1, fallback2, fallback3=null) {
  try {
    const params = new URLSearchParams({ q: keyword, fallback1, fallback2, ...(fallback3?{fallback3}:{}), type:'docs' });
    const data = await fetch(`/api/youtube?${params}`).then(r=>r.json());
    const items = data.items||[];
    if (!items.length) return;
    const html = items.slice(0,5).map(v=>`
      <a href="https://youtube.com/watch?v=${v.id.videoId}" target="_blank" class="video-item">
        <img class="video-thumb-img" src="${v.snippet.thumbnails?.medium?.url||''}" alt="" onerror="this.style.display='none'"/>
        <div>
          <div class="video-title">${v.snippet.title.substring(0,90)}</div>
          <div class="video-channel">${v.snippet.channelTitle}</div>
          <div class="video-source">YouTube</div>
        </div>
      </a>`).join('');
    fillSlot('g-yt-docs','🎬','Documentaries & Educational Video',html,'YouTube Data API v3');
  } catch {}
}

// ─── GOODIE 5: YOUTUBE NEWS ──────────────────────────────────────────
async function loadYouTubeNews(grid, keyword, fallback1) {
  try {
    const params = new URLSearchParams({ q: keyword, fallback1, type:'news' });
    const data = await fetch(`/api/youtube?${params}`).then(r=>r.json());
    const items = (data.items||[]).filter(v=>
      /news|bbc|cnn|nbc|abc|cbs|pbs|reuters|ap\b|channel\s*4|itv|sky|report|footage/i
        .test(v.snippet.channelTitle+' '+v.snippet.title+' '+(v.snippet.description||''))
    );
    if (!items.length) return;
    const html = items.slice(0,4).map(v=>`
      <a href="https://youtube.com/watch?v=${v.id.videoId}" target="_blank" class="video-item">
        <img class="video-thumb-img" src="${v.snippet.thumbnails?.medium?.url||''}" alt="" onerror="this.style.display='none'"/>
        <div>
          <div class="video-title">${v.snippet.title.substring(0,90)}</div>
          <div class="video-channel">${v.snippet.channelTitle}</div>
          <div class="video-source">YouTube · News</div>
        </div>
      </a>`).join('');
    fillSlot('g-yt-news','📺','News Coverage',html,'YouTube Data API v3');
  } catch {}
}

// ─── GOODIE 6: ARCHIVE VIDEO ─────────────────────────────────────────
async function loadArchiveVideo(grid, keyword, queries=[]) {
  try {
    // Try multiple query variants for better coverage
    const searchTerms = queries.length ? queries : [keyword];
    let docs = [];
    for (const q of searchTerms.slice(0,3)) {
      const data = await fetch(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}+mediatype:movies&fl[]=identifier,title,description&sort[]=downloads+desc&rows=4&output=json`).then(r=>r.json());
      const found = data.response?.docs || [];
      for (const d of found) {
        if (!docs.find(x => x.identifier === d.identifier)) docs.push(d);
      }
      if (docs.length >= 5) break;
    }
    const data = { response: { docs } };
    const items = data.response?.docs||[];
    if (!items.length) return;
    const html = items.slice(0,4).map(v=>`
      <a href="https://archive.org/details/${v.identifier}" target="_blank" class="video-item">
        <div class="video-thumb-placeholder">▶</div>
        <div>
          <div class="video-title">${(v.title||'Untitled').substring(0,90)}</div>
          <div class="video-source">Internet Archive · Free</div>
        </div>
      </a>`).join('');
    fillSlot('g-archive-video','📽','Archival Film',html,'Internet Archive (archive.org)');
  } catch {}
}

// ─── GOODIE 7: ARCHIVE AUDIO ─────────────────────────────────────────
async function loadArchiveAudio(grid, keyword, queries=[]) {
  try {
    const searchTerms = queries.length ? queries : [keyword];
    let allItems = [];
    for (const q of searchTerms.slice(0,2)) {
      const data = await fetch(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}+mediatype:audio&fl[]=identifier,title&sort[]=downloads+desc&rows=4&output=json`).then(r=>r.json());
      const found = data.response?.docs || [];
      for (const d of found) {
        if (!allItems.find(x => x.identifier === d.identifier)) allItems.push(d);
      }
    }
    const items = allItems;
    if (!items.length) return;
    const audioItems = await Promise.all(items.slice(0,3).map(async item=>{
      try {
        const meta = await fetch(`https://archive.org/metadata/${item.identifier}`).then(r=>r.json());
        const file = (meta.files||[]).find(f=>/\.(mp3|ogg)$/i.test(f.name));
        return { title:item.title, identifier:item.identifier,
                 audioUrl:file?`https://archive.org/download/${item.identifier}/${file.name}`:null };
      } catch { return {title:item.title,identifier:item.identifier,audioUrl:null}; }
    }));
    const html = audioItems.map(a=>`
      <div class="audio-item">
        <div class="audio-title">${(a.title||'Untitled').substring(0,80)}</div>
        ${a.audioUrl
          ? `<audio controls preload="metadata" style="width:100%;margin-top:6px"><source src="/api/audio/proxy?url=${encodeURIComponent(a.audioUrl)}" type="audio/mpeg"></audio>`
          : `<a href="https://archive.org/details/${a.identifier}" target="_blank" class="archive-link">Listen on archive.org →</a>`}
      </div>`).join('');
    fillSlot('g-archive-audio','🔊','Voices & Recordings',html,'Internet Archive (archive.org)');
  } catch {}
}

// ─── GOODIE 8: NEWSPAPERS ────────────────────────────────────────────
async function loadNewspapers(grid, keyword, year) {
  try {
    // Strict date filter — only show papers contemporary with the event
    // (within 3 years before or 5 years after)
    const startYear = Math.max(year - 3, 1770);
    const endYear   = Math.min(year + 5, 1963);
    const data = await fetch(`https://www.loc.gov/collections/chronicling-america/?andtext=${encodeURIComponent(keyword)}&start_date=${startYear}-01-01&end_date=${endYear}-12-31&fo=json`).then(r=>r.json());
    const results = data.results||[];
    if (!results.length) return;
    const html = results.slice(0,4).map(r=>`
      <div class="newspaper-item">
        ${r.image_url?.[0]?`
          <a href="${r.url||'#'}" target="_blank" class="newspaper-page-link">
            <img src="${r.image_url[0]}" class="newspaper-thumb" alt="Newspaper page"
              onerror="this.style.display='none'" loading="lazy"/>
            <div class="newspaper-zoom">🔍 Click to read full page</div>
          </a>`:''}
        <div class="newspaper-title"><a href="${r.url||'#'}" target="_blank">${(r.title||'').substring(0,80)}</a></div>
        <div class="newspaper-meta">${r.date||''} · ${r.partof?.[0]||'Chronicling America'}</div>
        ${r.description?.[0]?`<div class="newspaper-snippet">${r.description[0].substring(0,160)}…</div>`:''}
      </div>`).join('');
    fillSlot('g-newspapers','📰','Historic Newspapers',html,'Chronicling America · Library of Congress · 1770–1963');
  } catch {}
}

// ─── GOODIE 9: PRIMARY SOURCES ───────────────────────────────────────
async function loadPrimarySources(grid, keyword, year, people=[]) {
  // For old events, search by figure names — much more accurate than event keyword
  // "Roger II" → real primary sources; "Battle of Nocera" → generic battle books
  const primaryQueries = people.length
    ? [...people.slice(0,2), ...keyword.split(' ').slice(0,2)]
    : keyword.split(' ').slice(0,3);
  const queries = [...new Set(primaryQueries)].slice(0,3);

  const books = [];
  const seen  = new Set();

  for (const q of queries) {
    try {
      const data = await fetch(`https://gutendex.com/books/?search=${encodeURIComponent(q)}`).then(r=>r.json());
      (data.results||[]).filter(b=>{
        // Require the search term to appear in the TITLE, not just author name
        const title = (b.title||'').toLowerCase();
        const qwords = q.toLowerCase().split(' ').filter(w=>w.length>4);
        return qwords.some(w => title.includes(w));
      }).forEach(b=>{
        if(seen.has(b.id)) return; seen.add(b.id);
        books.push({
          id:b.id, title:b.title,
          author:b.authors?.[0]?.name||'Unknown',
          url:`https://gutenberg.org/ebooks/${b.id}`,
          formats: b.formats
        });
      });
    } catch {}
  }

  // Also check Internet Archive texts
  try {
    const data = await fetch(`https://archive.org/advancedsearch.php?q=${encodeURIComponent(keyword)}+mediatype:texts+date:[${year-100}+TO+${year+100}]&fl[]=identifier,title,creator&sort[]=downloads+desc&rows=4&output=json`).then(r=>r.json());
    (data.response?.docs||[]).forEach(b=>{
      books.push({ title:b.title, author:b.creator||'Unknown',
                   url:`https://archive.org/details/${b.identifier}`,
                   source:'Internet Archive' });
    });
  } catch {}

  if (!books.length) return;

  const html = books.slice(0,6).map(b=>`
    <div class="book-item">
      <div class="book-spine" style="background:#8B4513"></div>
      <div style="flex:1">
        <div class="book-title"><a href="${b.url}" target="_blank">${b.title}</a></div>
        <div class="book-author">${b.author}</div>
        <span class="book-type">${b.source||'Project Gutenberg'} · Free to Read</span>
        <a href="${b.url}" target="_blank" class="archive-link" style="font-size:11px;margin-top:4px;display:inline-block">📖 Read free →</a>
      </div>
    </div>`).join('');
  fillSlot('g-primary','📜','Primary Sources & Chronicles',html,'Project Gutenberg · Internet Archive');
}

// ─── GOODIE 10: WORDS OF THE ERA ─────────────────────────────────────
function renderWordsOfEra(list, year) {
  const html = `<p class="word-lede">Words that were new around ${escH(year)}:</p>` + list.map(e => `
    <div class="word-item">
      <div><span class="word-term">${escH(e.word)}</span><span class="word-pos">${escH(e.pos || '')}</span>
        ${e.firstUse ? `<span class="word-first">first known use: ${escH(e.firstUse)}</span>` : ''}
        <button type="button" class="word-say" data-w="${escH(e.word)}" aria-label="Hear ${escH(e.word)}">🔊</button></div>
      ${e.definition ? `<div class="word-definition">${escH(e.definition)}</div>` : ''}
      ${e.note ? `<div class="word-note">${escH(e.note)}</div>` : ''}
      ${e.etymology ? `<div class="word-etymology">⟐ Where it comes from: ${escH(e.etymology)}</div>` : ''}
    </div>`).join('');
  fillSlot('g-etymology', '📜', 'Words of the Era', html, 'Merriam-Webster Collegiate Dictionary · first known use and etymology');
  document.querySelectorAll('#g-etymology .word-say').forEach(b => b.addEventListener('click', () => {
    try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(b.dataset.w); u.rate = 0.85; speechSynthesis.speak(u); } catch (_) {}
  }));
}

// ─── GOODIE 10b: ETYMOLOGY (early events) ────────────────────────────
async function loadEtymology(grid, terms) {
  const entries = await Promise.all(terms.map(async word=>{
    try {
      const data = await fetch(`/api/dictionary/${encodeURIComponent(word)}`).then(r=>r.json());
      if (!Array.isArray(data)||!data[0]||typeof data[0]==='string') return null;
      const entry = data[0];
      const etText = entry.et?.[0]?.[1]?.replace(/\{[^}]+\}/g,'').replace(/\*/g,'').trim();
      if (!etText) return null;
      return { word:entry.hwi?.hw?.replace(/\*/g,'')||word, pos:entry.fl||'',
               etymology:etText, definition:entry.shortdef?.[0]||'' };
    } catch { return null; }
  }));
  const valid = entries.filter(Boolean);
  if (!valid.length) return;
  const html = valid.map(e=>`
    <div class="word-item">
      <div><span class="word-term">${e.word}</span><span class="word-pos">${e.pos}</span></div>
      <div class="word-etymology">⟐ ${e.etymology}</div>
      ${e.definition?`<div class="word-definition">${e.definition}</div>`:''}
    </div>`).join('');
  fillSlot('g-etymology','📜','Words of the Era',html,'Merriam-Webster Collegiate Dictionary');
}

// ─── GOODIE 11: THESAURUS ────────────────────────────────────────────
async function loadThesaurus(grid, word) {
  try {
    const data = await fetch(`/api/thesaurus/${encodeURIComponent(word)}`).then(r=>r.json());
    if (!Array.isArray(data)||!data[0]||typeof data[0]==='string') return;
    const entry = data[0];
    const syns = entry.meta?.syns?.[0]?.slice(0,8)||[];
    const ants = entry.meta?.ants?.[0]?.slice(0,4)||[];
    if (!syns.length) return;
    const html = `
      <div class="word-term">${entry.hwi?.hw?.replace(/\*/g,'')||word}</div>
      <div style="margin-top:8px"><span class="word-pos">Synonyms</span>
        <div class="thes-words">${syns.map(s=>`<span class="thes-word">${s}</span>`).join('')}</div>
      </div>
      ${ants.length?`<div style="margin-top:8px"><span class="word-pos">Antonyms</span>
        <div class="thes-words">${ants.map(s=>`<span class="thes-word antonym">${s}</span>`).join('')}</div>
      </div>`:''}`;
    fillSlot('g-thesaurus','🔤','Period Thesaurus',html,'Merriam-Webster Thesaurus');
  } catch {}
}

// ─── GOODIE 12: LIFE & SOCIETY ───────────────────────────────────────
// Pull Wikipedia articles on the key places/regions for social context
async function loadLifeAndSociety(grid, keyword, year, fullText, curatedPeopleNames=[]) {
  // Build a set of context queries — things worth knowing about the world of this event
  // Use Wikipedia search (not direct title lookup) so we find real articles, not 404s
  const contextItems = [];

  // 1. Kingdom / Duchy / region — extract multi-word proper nouns that are places
  //    Pattern: "Kingdom of X", "Duchy of X", "County of X", "City of X", "Republic of X"
  const regionPat = /(Kingdom|Duchy|County|Principality|Republic|Empire|City|Emirate|Caliphate|Sultanate)\s+of\s+([A-Z][a-zA-Z\s]{2,20}?)(?=[,\.\s])/g;
  let m;
  while ((m = regionPat.exec(fullText)) !== null) {
    const region = `${m[1]} of ${m[2].trim()}`;
    if (!contextItems.find(c => c.query === region)) {
      contextItems.push({ label: region, query: region, type: 'place' });
      if (contextItems.length >= 2) break;
    }
  }

  // 2. If we have curated people, add social-context queries for their kingdoms/eras
  //    e.g. "Norman Sicily" for Roger II, "Medieval Capua" for Robert II of Capua
  if (contextItems.length < 2 && curatedPeopleNames.length) {
    // Build era-aware regional context queries
    const eraWord = year < 500 ? 'Ancient' : year < 1000 ? 'Early Medieval'
      : year < 1400 ? 'Medieval' : year < 1600 ? 'Renaissance' : '';
    // Extract the main geographic noun from keyword
    const geoWord = keyword.split(/\s+/).find(w =>
      w.length > 4 && /^[A-Z]/.test(w) &&
      !['Battle','War','Treaty','Siege','Death','Birth','Fall','Rise'].includes(w)
    );
    if (geoWord && eraWord) {
      contextItems.push({ label: `${eraWord} ${geoWord}`, query: `${eraWord} ${geoWord}`, type: 'context' });
    }
  }

  // 3. Fallback — use the event keyword itself searched via Wikipedia
  if (!contextItems.length) {
    contextItems.push({ label: keyword.split(' ').slice(0,3).join(' '), query: keyword, type: 'context' });
  }

  // Fetch Wikipedia summaries using SEARCH not direct title — avoids 404s
  const summaries = await Promise.all(contextItems.slice(0,2).map(async item => {
    try {
      // Search Wikipedia for best matching article
      const searchRes = await fetch(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(item.query)}&srlimit=1&format=json&origin=*`
      ).then(r => r.json());

      const topResult = searchRes.query?.search?.[0];
      if (!topResult) return null;

      // Fetch summary for the actual article found
      const encoded = encodeURIComponent(topResult.title.replace(/ /g,'_'));
      const data = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`,
        { headers: { 'User-Agent': 'PableHistoryApp/3.0 (educational; robpoole24@gmail.com)' } }
      ).then(r => r.json());

      if (!data.extract || data.type === 'disambiguation') return null;

      // Sanity check — make sure the result is actually relevant
      // (search sometimes returns unrelated articles)
      const queryWords = item.query.toLowerCase().split(' ').filter(w => w.length > 3);
      const titleLower = data.title.toLowerCase();
      const relevant   = queryWords.some(w => titleLower.includes(w));
      if (!relevant) return null;

      return {
        label:     item.label,
        title:     data.title,
        extract:   data.extract.substring(0, 450),
        url:       data.content_urls?.desktop?.page,
        thumbnail: data.thumbnail?.source
      };
    } catch { return null; }
  }));

  const valid = summaries.filter(Boolean);
  if (!valid.length) return;

  const html = `
    <p class="goodie-context">The world behind this event — kingdoms, territories, and context.</p>
    ${valid.map(s => `
      <div class="society-item">
        ${s.thumbnail ? `<img src="${s.thumbnail}" class="society-thumb" onerror="this.style.display='none'" loading="lazy"/>` : ''}
        <div class="society-name">${s.title}</div>
        <div class="society-extract">${s.extract}</div>
        ${s.url ? `<a href="${s.url}" target="_blank" class="archive-link">Read more →</a>` : ''}
      </div>`).join('')}`;
  fillSlot('g-life', '🏘️', 'Life & Society', html, 'Wikipedia');
}

// ─── GOODIE 13: MUSIC ────────────────────────────────────────────────
async function loadMusic(grid, year, keyword) {
  const epoch = musicEpoch(year);

  // For early modern era (colonial/revolutionary), also search for fife and drum music
  const isColonialEra = year >= 1700 && year <= 1820;

  if (epoch) {
    // For colonial era, try fife and drum first via Archive
    if (isColonialEra) {
      try {
        const archiveData = await fetch(`https://archive.org/advancedsearch.php?q=(fife+drum+OR+"colonial+music"+OR+"revolutionary+war+music")+mediatype:audio&fl[]=identifier,title&sort[]=downloads+desc&rows=4&output=json`).then(r=>r.json());
        const colonialItems = archiveData.response?.docs || [];
        if (colonialItems.length) {
          const colonialAudio = await Promise.all(colonialItems.slice(0,3).map(async item=>{
            const meta = await fetch(`https://archive.org/metadata/${item.identifier}`).then(r=>r.json()).catch(()=>({files:[]}));
            const file = (meta.files||[]).find(f=>/\.mp3$/i.test(f.name));
            return file ? { title: item.title, identifier: item.identifier,
              audioUrl: `https://archive.org/download/${item.identifier}/${encodeURIComponent(file.name)}` } : null;
          }));
          const validColonial = colonialAudio.filter(Boolean);
          if (validColonial.length) {
            const html = validColonial.map(a=>`
              <div class="music-item">
                <div class="music-icon">🥁</div>
                <div style="flex:1">
                  <div class="music-title">${(a.title||'').substring(0,70)}</div>
                  <div class="music-composer">Colonial / Revolutionary Era</div>
                  <audio controls preload="metadata" style="width:100%;margin-top:4px">
                    <source src="/api/audio/proxy?url=${encodeURIComponent(a.audioUrl)}" type="audio/mpeg">
                  </audio>
                </div>
              </div>`).join('');
            fillSlot('g-music', '🥁', 'Music of the Colonial Era', html, 'Internet Archive');
            // Still continue to load classical composers below
          }
        }
      } catch {}
    }

    try {
      const data = await fetch(`https://api.openopus.org/composer/list/epoch/${epoch}.json`).then(r=>r.json());
      const allComposers = (data.composers||[]).filter(c=>{
        const born=parseInt(c.birth), died=parseInt(c.death)||9999;
        return born<=year+100 && died>=year-100;
      });
      if (!allComposers.length) return;

      // Shuffle to avoid always showing the same composers
      const shuffled = allComposers.sort(() => Math.random() - 0.5).slice(0, 8);
      // We'll try up to 8 and keep first 4 that have working audio
      const composers = shuffled;

      const withAudio = await Promise.all(composers.map(async c=>{
        try {
          const q  = encodeURIComponent(c.complete_name);
          const ar = await fetch(`https://archive.org/advancedsearch.php?q=${q}+mediatype:audio&fl[]=identifier,title&sort[]=downloads+desc&rows=4&output=json`).then(r=>r.json());
          // Try multiple items to find one with a real MP3
          for (const item of (ar.response?.docs||[])) {
            const meta = await fetch(`https://archive.org/metadata/${item.identifier}`).then(r=>r.json());
            const file = (meta.files||[]).find(f=>/\.mp3$/i.test(f.name) && f.name);
            if (file) {
              return { ...c,
                audioUrl: `https://archive.org/download/${item.identifier}/${encodeURIComponent(file.name)}`,
                audioTitle: item.title||null,
                archiveId: item.identifier
              };
            }
          }
          return {...c, audioUrl:null};
        } catch { return {...c,audioUrl:null}; }
      }));

      // Filter to composers with working audio, fall back to archive link, show max 4
      const validComposers = withAudio.filter(c => c).slice(0, 4);
      const html = validComposers.map(c=>`
        <div class="music-item">
          ${c.portrait?`<img src="${c.portrait}" class="composer-portrait" onerror="this.style.display='none'"/>`:'<div class="music-icon">♪</div>'}
          <div style="flex:1">
            <div class="music-title">${c.complete_name}</div>
            <div class="music-composer">${epoch} · ${c.birth?.substring(0,4)||'?'}–${c.death?.substring(0,4)||'present'}</div>
            ${c.audioUrl && c.audioUrl.endsWith('.mp3')
              ? `<div class="audio-label">${(c.audioTitle||'').substring(0,60)}</div>
                 <audio controls preload="metadata" style="width:100%;margin-top:4px"
                   onloadedmetadata="if(this.duration===0||isNaN(this.duration)){this.style.display='none';this.nextElementSibling.style.display='block'}"
                   ><source src="/api/audio/proxy?url=${encodeURIComponent(c.audioUrl)}" type="audio/mpeg"></audio>
                 <a href="${c.archiveId?'https://archive.org/details/'+c.archiveId:'#'}" target="_blank" class="archive-link" style="display:none">Listen on archive.org →</a>`
              : c.archiveId
                ? `<a href="https://archive.org/details/${c.archiveId}" target="_blank" class="archive-link">Listen on archive.org →</a>`
                : `<div class="music-note">Search IMSLP.org for free scores</div>`}
          </div>
        </div>`).join('');
      fillSlot('g-music','🎵',`Music of the ${epoch}`,html,'Open Opus · Internet Archive · IMSLP');
    } catch {}
  } else {
    // Post-1910 — MusicBrainz
    try {
      const data = await fetch(`https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(keyword)}&limit=4&fmt=json`,
        {headers:{'User-Agent':'PableHistoryApp/3.0 (educational; robpoole24@gmail.com)'}}).then(r=>r.json());
      const recs = data.recordings||[];
      if (!recs.length) return;
      const html = recs.map(r=>`
        <div class="music-item">
          <div class="music-icon">♪</div>
          <div style="flex:1">
            <div class="music-title">${r.title}</div>
            <div class="music-composer">${r['artist-credit']?.[0]?.artist?.name||'Various'}</div>
          </div>
        </div>`).join('');
      fillSlot('g-music','🎵','Music',html,'MusicBrainz');
    } catch {}
  }
}

// ─── GOODIE 14: BOOKS ────────────────────────────────────────────────
async function loadBooks(grid, keyword, eventTitle, people=[], year=0, curatedBooks=[]) {
  const books = [], seen = new Set();

  // 0. Curated books — specific known works for this event (always shown first)
  if (curatedBooks?.length) {
    curatedBooks.forEach(b => {
      seen.add(b.title?.toLowerCase());
      books.push({ ...b, source: 'Curated' });
    });
  }

  // Build targeted queries using figure names for old events
  // This prevents "Battle of X" returning generic "battle" books
  const isAncient = parseInt(year) < 1800;
  const bookQueries = isAncient && people.length
    ? [...people.slice(0,2), ...keyword.split(' ').slice(0,2)]
    : [keyword, ...people.slice(0,1)];
  const queries = [...new Set(bookQueries)].filter(Boolean);

  for (const q of queries) {
    // Open Library
    try {
      const data = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=6&fields=key,title,author_name,first_publish_year,cover_i,subject`).then(r=>r.json());
      (data.docs||[]).filter(b=>{
        const t=(b.title||'').toLowerCase();
        const qwords = q.toLowerCase().split(' ').filter(w=>w.length>4);
        // Must match in the actual title — subject tag matching caused false positives
        return qwords.some(w => t.includes(w));
      }).slice(0,3).forEach(b=>{
        const key=b.title?.toLowerCase(); if(seen.has(key)) return; seen.add(key);
        books.push({ title:b.title, author:b.author_name?.[0]||'Unknown', year:b.first_publish_year,
          coverUrl:b.cover_i?`https://covers.openlibrary.org/b/id/${b.cover_i}-M.jpg`:null,
          url:b.key?`https://openlibrary.org${b.key}`:null, source:'Open Library' });
      });
    } catch {}

    // Google Books
    try {
      const data = await fetch(`/api/books?q=${encodeURIComponent(q)}&maxResults=4`).then(r=>r.json());
      (data.items||[]).forEach(item=>{
        const vol=item.volumeInfo, t=(vol.title||'').toLowerCase();
        const qwords = q.toLowerCase().split(' ').filter(w=>w.length>3);
        if (!qwords.some(w => t.includes(w) || (vol.description||'').toLowerCase().includes(w))) return;
        const key=t; if(seen.has(key)) return; seen.add(key);
        books.push({ title:vol.title, author:vol.authors?.[0]||'Unknown',
          year:vol.publishedDate?.substring(0,4),
          coverUrl:toHttps(vol.imageLinks?.thumbnail)||null, url:vol.infoLink||null,
          source:'Google Books' });
      });
    } catch {}

    if (books.length >= 20) break;
  }

  if (!books.length) return;
  const colors = ['#8B4513','#4A3728','#2C1A0E','#A07840','#6B3A2A','#3D2B1A'];
  const html = books.slice(0,20).map((b,i)=>`
    <div class="book-item">
      <div class="book-cover">
        ${b.coverUrl
          ? `<img src="${b.coverUrl}" alt="${b.title}" loading="lazy" onerror="this.parentElement.innerHTML='<div class=\'book-cover-placeholder\' style=\'background:${colors[i%colors.length]}\'></div>'">`
          : `<div class="book-cover-placeholder" style="background:${colors[i%colors.length]}"></div>`}
      </div>
      <div style="flex:1">
        <div class="book-title">${b.url?`<a href="${b.url}" target="_blank">${b.title}</a>`:b.title}</div>
        ${b.url && (b.source==='Project Gutenberg'||b.source==='Open Library'||b.source==='Curated')
          ? `<a href="${b.url}" target="_blank" class="archive-link" style="font-size:11px">📖 Read free →</a>` : ''}
        <div class="book-author">${b.author}${b.year?` · ${b.year}`:''}</div>
        <div class="book-note" style="font-size:10px;opacity:0.6;margin-top:2px">${b.source}</div>
      </div>
    </div>`).join('');
  fillSlot('g-books','📚','Reading List',html,'Open Library · Google Books');
}

// ─── GOODIE 15: INFLATION ────────────────────────────────────────────
async function loadInflation(grid, mention, year) {
  if (year < 1913) {
    const anchors = {1:0.02,500:0.12,1000:0.20,1200:0.25,1400:0.28,1500:0.38,
      1600:0.55,1650:0.72,1700:0.85,1750:1.0,1770:1.12,1780:1.45,
      1800:1.60,1830:1.40,1850:1.50,1865:2.20,1880:1.45,1900:1.60,1910:1.80};
    const ys=Object.keys(anchors).map(Number).sort((a,b)=>a-b);
    const nearest=ys.reduce((p,c)=>Math.abs(c-year)<Math.abs(p-year)?c:p);
    const mult=Math.round(314/anchors[nearest]);
    fillSlot('g-inflation','💰','What It Cost — Then & Now',`
      <div class="money-display">
        <div class="money-mention">"${mention}"</div>
        <div class="money-original">as mentioned · ${year}</div>
        <div class="money-arrow">↓</div>
        <div class="money-modern">≈ ×${mult.toLocaleString()} in today's dollars</div>
        <div class="money-note">Historical price research anchors · pre-FRED era</div>
      </div>`,'Historical CPI anchors · BLS / MeasuringWorth research');
    return;
  }
  try {
    if (!cpiCache) {
      const data = await fetch('/api/fred/cpi').then(r=>r.json());
      cpiCache = data.observations||[];
    }
    const ev=cpiCache.find(o=>o.date.startsWith(String(year)));
    const mod=cpiCache[cpiCache.length-1];
    if (!ev||!mod||ev.value==='.'||mod.value==='.') return;
    const mult=(parseFloat(mod.value)/parseFloat(ev.value)).toFixed(1);
    fillSlot('g-inflation','💰','What It Cost — Then & Now',`
      <div class="money-display">
        <div class="money-mention">"${mention}"</div>
        <div class="money-original">as mentioned · ${year}</div>
        <div class="money-arrow">↓</div>
        <div class="money-modern">≈ ×${mult} in ${mod.date.substring(0,4)}</div>
        <div class="money-note">FRED CPIAUCSL Series · St. Louis Fed</div>
      </div>`,'Federal Reserve Bank of St. Louis · FRED');
  } catch {}
}

// ─── GOODIE 16: MAP ──────────────────────────────────────────────────
async function loadMap(grid, coords, keyword, year, infoboxMapUrl=null, nasaToo=false, oldMaps=[]) {
  const lat = Number(coords.lat), lon = Number(coords.lon);
  if (!isFinite(lat) || !isFinite(lon)) return;
  const mapId = `map-${Date.now()}`;
  const worldview = `https://worldview.earthdata.nasa.gov/?v=${(lon-4).toFixed(2)},${(lat-2.5).toFixed(2)},${(lon+4).toFixed(2)},${(lat+2.5).toFixed(2)}`;
  oldMaps = (oldMaps || []).filter(m => m && m.annotation);
  const thenNow = oldMaps.length ? `
    <div class="thennow" id="${mapId}-tn">
      <div class="tn-maps" role="group" aria-label="Old maps of this place">
        ${oldMaps.map((m, i) => `<button type="button" class="tn-chip${i ? '' : ' active'}" data-i="${i}" aria-pressed="${i ? 'false' : 'true'}" title="${escH(m.label)} · ${escH(m.provider)}"><b>${escH(m.year)}</b> ${escH(m.label.length > 48 ? m.label.slice(0, 46) + '…' : m.label)}</button>`).join('')}
      </div>
      <label class="tn-slider"><span>Then</span>
        <input type="range" min="0" max="100" value="0" step="0.5" aria-label="Swipe from the old map to today's map"/>
        <span>Now</span></label>
      <div class="tn-caption" aria-live="polite"></div>
    </div>` : '';
  fillSlot('g-map', '🗺', oldMaps.length ? 'Then vs. Now — Where This Happened' : 'Where This Happened — and Where It Is Today', `
    <p class="goodie-context">${oldMaps.length
      ? `An old map of this place, laid over today's map. Drag the divider to the right to uncover the place as it is today, or pick another map.`
      : 'Switch to satellite view to see the place as it looks now.'}</p>
    ${thenNow}
    ${infoboxMapUrl ? `
      <div class="map-historic">
        <img src="${escH(infoboxMapUrl)}" alt="Historical map" loading="lazy" onerror="this.closest('.map-historic').remove()"/>
        <div class="infobox-map-caption">Historical map · Wikipedia</div>
      </div>` : ''}
    <div id="${mapId}" class="live-map" role="application" aria-label="Map of ${escH(keyword)}"></div>
    <div class="map-links">
      <a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}&zoom=8" target="_blank" rel="noopener" class="archive-link">OpenStreetMap →</a>
      <a href="${worldview}" target="_blank" rel="noopener" class="archive-link">NASA Worldview (satellite today) →</a>
      <a href="https://www.davidrumsey.com/luna/servlet/view/search?q=${encodeURIComponent(keyword)}" target="_blank" rel="noopener" class="archive-link">Historical maps (Rumsey) →</a>
    </div>
    <div id="${mapId}-nasa"></div>
  `, `OpenStreetMap · Esri World Imagery · Leaflet · NASA · David Rumsey Historical Maps · Wikipedia${oldMaps.length ? ' · Old maps warped by Allmaps (allmaps.org)' : ''}`);
  await Promise.all([
    loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'),
    loadCSS('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css')
  ]);
  setTimeout(() => {
    try {
      const street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
        { attribution: '© OpenStreetMap contributors', maxZoom: 19 });
      const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        { attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community', maxZoom: 18 });
      const map = L.map(mapId, { scrollWheelZoom: false, layers: [street], zoomAnimationThreshold: 1 }).setView([lat, lon], 7);
      L.control.layers({ 'Map today': street, 'Satellite today': satellite }, null, { collapsed: false }).addTo(map);
      const pin = L.marker([lat, lon]).addTo(map).bindPopup(`<b>${escH(keyword)}</b><br>${escH(year)}`);
      if (!oldMaps.length) pin.openPopup();
      if (oldMaps.length) startThenNow(map, mapId, oldMaps, lat, lon);
    } catch (e) { console.error('Leaflet:', e); }
  }, 150);
  if (nasaToo) await loadNASA(grid, keyword, year, `${mapId}-nasa`);
}

// ─── Then vs. Now: an old map warped over today's map (Allmaps), with a fade slider ───
async function startThenNow(map, mapId, oldMaps, lat, lon) {
  const box = document.getElementById(`${mapId}-tn`); if (!box) return;
  const caption = box.querySelector('.tn-caption'), slider = box.querySelector('input[type=range]');
  if (!window.AllmapsLeaflet) await new Promise(r => {
    const el = document.createElement('script'); el.src = '/vendor/allmaps-leaflet.js?v=1';
    el.onload = el.onerror = r; setTimeout(r, 20000); document.head.appendChild(el);
  });
  if (!window.AllmapsLeaflet || !document.createElement('canvas').getContext('webgl2')) { box.remove(); return; }
  // Swipe: the old map covers the view; dragging right uncovers today's map up to the divider.
  if (!map.getPane('thenPane')) { map.createPane('thenPane'); map.getPane('thenPane').style.zIndex = 250; }
  const pane = map.getPane('thenPane');
  const layer = new AllmapsLeaflet.WarpedMapLayer(undefined, { pane: 'thenPane' }).addTo(map);
  const holder = map.getContainer();
  const divider = document.createElement('div');
  divider.className = 'tn-divider'; divider.setAttribute('aria-hidden', 'true');
  divider.innerHTML = '<div class="tn-handle"><span>‹</span><span>›</span></div>';
  holder.appendChild(divider);
  L.DomEvent.disableClickPropagation(divider);
  const clip = () => {
    const size = map.getSize(), x = Math.round(size.x * slider.value / 100);
    const nw = map.containerPointToLayerPoint([x, 0]), se = map.containerPointToLayerPoint([size.x, size.y]);
    pane.style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${nw.x}px)`;
    divider.style.left = `${x}px`;
    divider.classList.toggle('at-start', x < 20); divider.classList.toggle('at-end', x > size.x - 20);
  };
  slider.value = 0;
  slider.addEventListener('input', clip);
  map.on('move zoom resize viewreset', clip);
  let dragging = false;
  const toSlider = e => { const r = holder.getBoundingClientRect(); slider.value = Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)); clip(); };
  divider.addEventListener('pointerdown', e => { dragging = true; divider.setPointerCapture(e.pointerId); map.dragging.disable(); e.preventDefault(); });
  divider.addEventListener('pointermove', e => { if (dragging) toSlider(e); });
  const stop = () => { if (dragging) { dragging = false; map.dragging.enable(); } };
  divider.addEventListener('pointerup', stop); divider.addEventListener('pointercancel', stop);
  clip();
  let current = null, token = 0;
  const show = async i => {
    const m = oldMaps[i], my = ++token;
    box.querySelectorAll('.tn-chip').forEach((c, j) => { c.classList.toggle('active', j === i); c.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
    caption.textContent = `Loading ${m.year} map…`;
    try {
      if (current) layer.clear();
      current = m;
      await layer.addGeoreferenceAnnotationByUrl(m.annotation);
      if (my !== token) return;
      const b = layer.getBounds();
      if (b) { map.fitBounds(b, { maxZoom: 15, padding: [8, 8] }); if (!map.getBounds().contains([lat, lon])) map.setView([lat, lon], map.getZoom()); }
      clip();
      caption.innerHTML = `<b>${escH(m.year)}</b> · ${escH(m.label)} · ${escH(m.provider)} · <a href="https://viewer.allmaps.org/?url=${encodeURIComponent(m.annotation)}" target="_blank" rel="noopener">open full map →</a>`;
    } catch (e) {
      if (my !== token) return;
      const chip = box.querySelector(`.tn-chip[data-i="${i}"]`); if (chip) chip.remove();
      const next = [...box.querySelectorAll('.tn-chip')][0];
      if (next) show(+next.dataset.i); else box.remove();
    }
  };
  box.querySelectorAll('.tn-chip').forEach(c => c.addEventListener('click', () => show(+c.dataset.i)));
  show(0);
}

// ─── NASA imagery — shown inside the map section when there is one, else as its own section ───
async function loadNASA(grid, keyword, year, mergeInto = null) {
  try {
    const data = await fetch(`https://images-api.nasa.gov/search?q=${encodeURIComponent(keyword)}&media_type=image&page_size=4`).then(r=>r.json());
    const items=(data.collection?.items||[]).filter(i=>i.links?.[0]?.href).slice(0,4);
    if (!items.length) return;
    const html=`<div class="images-grid">${items.map(i=>`
      <div class="image-item">
        <img src="${escH(toHttps(i.links[0].href))}" alt="${escH(i.data?.[0]?.title||'NASA image')}" loading="lazy" onerror="this.closest('.image-item').style.display='none'"/>
        <div class="image-caption">${escH((i.data?.[0]?.title||'NASA').substring(0,60))}<span class="img-source">NASA</span></div>
      </div>`).join('')}</div>`;
    const host = mergeInto && document.getElementById(mergeInto);
    if (host) host.innerHTML = `<div class="music-subhead">NASA imagery</div>${html}`;
    else fillSlot('g-nasa','🚀','NASA Imagery',html,'NASA Image and Video Library · nasa.gov');
  } catch {}
}

// ═══════════════════════════════════════════════════════════════════════
// ABOUT SECTION
// ═══════════════════════════════════════════════════════════════════════
function showAbout(pushHistory = true) {
  if (pushHistory) pushState('about');
  currentView = 'about';
  const content = document.getElementById('main-content');
  content.innerHTML = `
    <div class="about-container">
      <button class="back-btn" onclick="history.back()">← Back to Events</button>

      <!-- Tab bar -->
      <div class="about-tabs">
        <button class="about-tab active" id="tab-pable" onclick="switchAboutTab('pable')">Mr. Pable</button>
        <button class="about-tab" id="tab-app" onclick="switchAboutTab('app')">About the App</button>
      </div>

      <!-- MR. PABLE TAB -->
      <div id="about-pable" class="about-panel">
        <div class="pable-tribute">
          <div class="tribute-photo-wrap">
            <img src="mrpable.webp" alt="William John Pable Jr." class="tribute-photo"
              onerror="this.parentElement.innerHTML='<div class=\'tribute-photo-placeholder\'>W.P.</div>'"/>
          </div>
          <div class="tribute-name">William (Bill) John Pable, Jr.</div>
          <div class="tribute-dates">September 8, 1940 — October 8, 2025</div>
          <div class="tribute-titles">
            Senior Chief Petty Officer, U.S. Navy · U.S. Navy Reserve (20+ years)<br>
            8th Grade U.S. History & Social Studies · Webster Stanley Middle School, Oshkosh<br>
            30 years in the classroom · Assistant Principal
          </div>
        </div>

        <div class="tribute-bio">
          <p>Bill Pable was born in Oshkosh, Wisconsin and never really left — not because he had to stay, but because he chose to pour himself into it. He graduated from the University of Wisconsin–Oshkosh with a degree in Elementary Education, earned his Masters from UW–Madison, served his country as a Navy Senior Chief Petty Officer, and then spent thirty years doing what he was built for: teaching.</p>

          <p>His 8th grade U.S. History classroom at Webster Stanley Middle School was not a passive place. He brought Colonial America alive with records, coins, battleground maps, period music, and a stack of assignments he called "Goodies" — thirty pages of immersive work due in three weeks. Overwhelming for some. A challenge the rest of us still remember.</p>

          <p>Outside the classroom, Bill was an avid golfer, an organist and pianist, a fisherman, a Packers fan, and a piano tuner throughout Northeast Wisconsin in retirement. He and his wife Joan — "the neighbor girl" he married in 1968 and kept for 57 years — loved traveling to Europe and Australia, and spent winters as snowbirds in Fort Myers, Florida.</p>

          <p>He passed away on October 8, 2025, after a long illness. He was 85.</p>

          <p>This app is dedicated to him. Pable's Goodies lives on.</p>
        </div>

        <a href="https://www.thenorthwestern.com/obituaries/pwix1300874" target="_blank" class="tribute-obit-link">
          Read his obituary in The Northwestern →
        </a>

        <!-- Paul Harvey section -->
        <div class="harvey-section">
          <div class="harvey-header">
            <div class="harvey-icon">📻</div>
            <div>
              <div class="harvey-title">And Now — The Rest of the Story</div>
              <div class="harvey-sub">Paul Harvey · A classroom favorite of Mr. Pable's</div>
            </div>
          </div>
          <div class="harvey-bio">
            <p>For decades, Paul Harvey's radio broadcasts reached 24 million listeners a day on more than 1,200 stations. His signature segment — <em>The Rest of the Story</em> — told the hidden backstory behind famous names and events, always ending with the reveal of who you'd been listening to all along.</p>
            <p>Mr. Pable played Harvey's segments in his classroom. If you've ever heard that voice — that cadence, those deliberate pauses — you understand why a history teacher loved it. Harvey had a gift for making history feel personal, surprising, and just a little miraculous.</p>
            <p>Harvey described himself as an independent, but his worldview leaned conservative — a conservatism of an earlier era, rooted in patriotism and plain-spoken values, before the word came to mean something different. Mr. Pable shared that sensibility. They both believed in the dignity of the American story, earnestly told.</p>
          </div>
          <a href="https://www.youtube.com/watch?v=QiOuE5yeJV0&list=PL1g6RlLtWFQAOdz-jIX0dKhJWhu_4bAcb"
            target="_blank" class="harvey-playlist-btn">
            🎙 Listen to Paul Harvey's The Rest of the Story →
          </a>
        </div>
      </div>

      <!-- APP TAB -->
      <div id="about-app" class="about-panel" style="display:none">
        <div class="app-about-section">
          <div class="app-about-logo">
            <img src="pablemainlogo.png?v=2" alt="Pable" style="width:160px;height:auto"/>
          </div>
          <h2 class="app-about-title">Pable — The History App Full of Goodies</h2>
          <p class="app-about-body">Pable is a free, ad-free history app that presents each day's most historically significant events across all of human history — from ancient Rome to the Space Age — with an immersive set of primary sources, images, video, music, books, maps, and archival materials we call Pable's Goodies.</p>

          <h3 class="app-about-subhead">Privacy & Data</h3>
          <p class="app-about-body">Pable collects no personal data, requires no account, displays no advertisements, and does not track your usage. Events are cached server-side and served to all users identically. No user data is stored, transmitted, or sold. Ever.</p>

          <h3 class="app-about-subhead">Data Sources</h3>
          <p class="app-about-body">Pable aggregates publicly available data from Wikipedia, the Digital Public Library of America, the Smithsonian Institution, Europeana, NASA, the Library of Congress (Chronicling America), Internet Archive, YouTube, Open Library, Project Gutenberg, MusicBrainz, Open Opus, OCRE, Numista, the St. Louis Fed FRED database, and Merriam-Webster. All content remains the property of its respective sources.</p>

          <h3 class="app-about-subhead">Contact</h3>
          <p class="app-about-body">
            Pable is a product of Altruistic Apps.<br>
            <a href="mailto:contactaltruisticapps@gmail.com" class="archive-link">contactaltruisticapps@gmail.com</a><br>
            <a href="https://www.altruisticapps.com" target="_blank" class="archive-link">altruisticapps.com →</a>
          </p>

          <h3 class="app-about-subhead">Terms of Service</h3>
          <p class="app-about-body">Pable is provided as-is for educational and personal use. Content is sourced from public APIs and is subject to the terms of each respective data provider. Altruistic Apps makes no warranties regarding the accuracy or completeness of third-party content.</p>
        </div>
      </div>
    </div>
  `;
}

function switchAboutTab(tab) {
  document.getElementById('about-pable').style.display = tab==='pable' ? 'block' : 'none';
  document.getElementById('about-app').style.display   = tab==='app'   ? 'block' : 'none';
  document.getElementById('tab-pable').classList.toggle('active', tab==='pable');
  document.getElementById('tab-app').classList.toggle('active',   tab==='app');
}

// ─── GOODIE 18: GDELT BROADCAST NEWS ─────────────────────────────────
// TV news clips from CNN, NBC, BBC, PBS etc — post-2009 events only
async function loadGDELT(grid, queries) {
  try {
    // Try each query variant until we get results
    for (const q of queries.slice(0, 3)) {
      const data = await fetch(`/api/gdelt/tv?q=${encodeURIComponent(q)}&maxrecords=5`).then(r=>r.json());
      const clips = data.clips || data.items || [];
      if (!clips.length) continue;

      const html = clips.slice(0, 5).map(c => `
        <a href="${c.url || c.previewUrl || '#'}" target="_blank" class="video-item">
          ${c.preview_url || c.thumbnail
            ? `<img class="video-thumb-img" src="${toHttps(c.preview_url || c.thumbnail)}" alt="" onerror="this.style.display='none'"/>`
            : '<div class="video-thumb-placeholder">📺</div>'}
          <div>
            <div class="video-title">${(c.show || c.title || 'News Clip').substring(0,80)}</div>
            <div class="video-channel">${c.station || c.network || 'Broadcast News'}</div>
            <div class="video-source">GDELT · Internet Archive TV Archive</div>
          </div>
        </a>`).join('');
      fillSlot('g-gdelt', '📡', 'Broadcast News Coverage', html, 'GDELT Project · TV News Archive (2009–2024)');
      return;
    }
  } catch {}
}

// ─── GOODIE 19: THE GUARDIAN ─────────────────────────────────────────
async function loadGuardian(grid, queries) {
  try {
    for (const q of queries.slice(0, 3)) {
      // Try video content first, then general articles
      for (const tag of ['type/video', '']) {
        const params = new URLSearchParams({ q, pageSize: 5, ...(tag ? { tag } : {}) });
        const data = await fetch(`/api/guardian?${params}`).then(r=>r.json());
        const results = data.response?.results || [];
        if (!results.length) continue;

        const html = results.map(r => `
          <div class="newspaper-item">
            ${r.fields?.thumbnail
              ? `<a href="${r.webUrl}" target="_blank">
                  <img src="${toHttps(r.fields.thumbnail)}" class="newspaper-thumb" style="height:80px;object-fit:cover" onerror="this.style.display='none'" loading="lazy"/>
                </a>`
              : ''}
            <div class="newspaper-title"><a href="${r.webUrl}" target="_blank">${r.fields?.headline || r.webTitle}</a></div>
            <div class="newspaper-meta">${r.webPublicationDate?.substring(0,10) || ''} · The Guardian</div>
            ${r.fields?.trailText ? `<div class="newspaper-snippet">${r.fields.trailText.replace(/<[^>]+>/g,'').substring(0,120)}…</div>` : ''}
          </div>`).join('');
        fillSlot('g-guardian', '📰', 'The Guardian', html, 'The Guardian Open Platform');
        return;
      }
    }
  } catch {}
}

// ─── GOODIE 20: NEWSDATA.IO ───────────────────────────────────────────
async function loadNewsData(grid, queries) {
  try {
    for (const q of queries.slice(0, 2)) {
      const data = await fetch(`/api/newsdata?q=${encodeURIComponent(q)}`).then(r=>r.json());
      const articles = (data.results || []).filter(a => a.title && a.link);
      if (!articles.length) continue;

      // Separate video articles from text
      const videoArticles = articles.filter(a => a.video_url);
      const textArticles  = articles.filter(a => !a.video_url).slice(0, 4);
      const display = [...videoArticles.slice(0, 2), ...textArticles].slice(0, 5);

      const html = display.map(a => `
        <div class="newspaper-item">
          ${a.image_url ? `<img src="${toHttps(a.image_url)}" class="newspaper-thumb" style="height:70px;object-fit:cover;margin-bottom:6px" onerror="this.style.display='none'" loading="lazy"/>` : ''}
          <div class="newspaper-title">
            <a href="${a.video_url || a.link}" target="_blank">
              ${a.video_url ? '▶ ' : ''}${(a.title || '').substring(0,90)}
            </a>
          </div>
          <div class="newspaper-meta">${a.pubDate?.substring(0,10) || ''} · ${a.source_id || 'NewsData'}</div>
          ${a.description ? `<div class="newspaper-snippet">${a.description.substring(0,120)}…</div>` : ''}
        </div>`).join('');
      fillSlot('g-newsdata', '🗞️', 'News Coverage', html, 'NewsData.io');
      return;
    }
  } catch {}
}

// ─── GOODIE 21: INTERNET ARCHIVE TEXTS & MAGAZINE RACK ───────────────
// Searches print media — magazines (NatGeo, Life, Time), books, pamphlets
async function loadArchiveTexts(grid, queries, year) {
  try {
    for (const q of queries.slice(0, 3)) {
      // Search Magazine Rack first for richer publications
      const [magData, textData] = await Promise.allSettled([
        fetch(`/api/archive/texts?q=${encodeURIComponent(q)}&collection=magazine_rack&rows=4`).then(r=>r.json()),
        fetch(`/api/archive/texts?q=${encodeURIComponent(q)}&rows=4`).then(r=>r.json()),
      ]);

      const mags  = magData.status  === 'fulfilled' ? magData.value.response?.docs  || [] : [];
      const texts = textData.status === 'fulfilled' ? textData.value.response?.docs || [] : [];

      // Merge, deduplicate, prefer magazines
      const seen = new Set();
      const items = [];
      for (const item of [...mags, ...texts]) {
        if (!seen.has(item.identifier) && item.title) {
          seen.add(item.identifier);
          items.push(item);
        }
      }
      if (!items.length) continue;

      const html = items.slice(0, 6).map(item => `
        <div class="book-item">
          <div class="book-cover">
            <a href="https://archive.org/details/${item.identifier}" target="_blank">
              <img src="https://archive.org/services/img/${item.identifier}"
                style="width:48px;height:64px;object-fit:cover;border:1px solid var(--gold)"
                onerror="this.parentElement.innerHTML='<div class=\'book-cover-placeholder\' style=\'background:var(--brown)\'></div>'"
                loading="lazy"/>
            </a>
          </div>
          <div style="flex:1">
            <div class="book-title">
              <a href="https://archive.org/details/${item.identifier}" target="_blank">
                ${(item.title || 'Untitled').substring(0,80)}
              </a>
            </div>
            <div class="book-author">${(item.creator || '').substring(0,50)}${item.date ? ' · ' + item.date.substring(0,4) : ''}</div>
            <span class="book-type">Internet Archive · Free to Read</span>
          </div>
        </div>`).join('');

      const hasMags = mags.length > 0;
      fillSlot('g-texts', '📖', hasMags ? 'Magazines & Print Media' : 'Historical Texts & Documents', html,
        'Internet Archive · ' + (hasMags ? 'Magazine Rack · ' : '') + 'Open Library');
      return;
    }
  } catch {}
}
