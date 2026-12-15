// ─── PABLE READING TOOLS ──────────────────────────────────────────────────
// The same read-along tools as Mel and Bonnie's Pantry, for the event article:
//   • Read to me — the device's own voice, with the sentence and word shaded as it goes
//   • Tap any word to hear it; while reading, tapping a word jumps the reading there
//   • Syllables (dots, alternating colors, extra space; longer words or every word)
//   • Easy-read text (Lexend, roomier spacing, warm background)
//   • Text size and line spacing
// Everything runs in the browser and on the device. Nothing is sent anywhere or recorded.
// Syllable breaks come from the open-source "hyphen" library (ISC license), served from /vendor.
(function () {
  const K = { opts: 'pable_read_opts', size: 'pable_read_size', easy: 'pable_read_easy', syll: 'pable_read_syll', rate: 'pable_read_rate' };
  const DEFAULTS = { dots: true, color: true, every: false, gap: false, line: 'normal' };
  const LINE = { snug: 1.45, normal: 0, roomy: 1.95, extra: 2.3 };   // 0 = the page's own spacing
  const RATES = [[0.6, 'Slow'], [0.8, 'Easy pace'], [1, 'Normal'], [1.2, 'Quick']];
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // ── preferences (this device only) ──
  const S = {
    size: parseInt(ls.get(K.size, ''), 10) || null,               // null = leave the page's own size alone
    easy: ls.get(K.easy, '0') === '1',
    syll: ls.get(K.syll, '0') === '1',
    rate: parseFloat(ls.get(K.rate, '1')) || 1,
    opts: (() => { try { return { ...DEFAULTS, ...(JSON.parse(ls.get(K.opts, '{}')) || {}) }; } catch (_) { return { ...DEFAULTS }; } })(),
    speaking: false, from: null, active: null, gen: 0, p: 0, c: 0,
    tools: null, content: null, paras: [], hyReady: !!window.PableHyphen
  };
  const save = () => {
    ls.set(K.size, S.size || ''); ls.set(K.easy, S.easy ? '1' : '0'); ls.set(K.syll, S.syll ? '1' : '0');
    ls.set(K.rate, String(S.rate)); ls.set(K.opts, JSON.stringify(S.opts));
  };

  // ── speech helpers ──
  const canSpeak = () => { try { return 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined'; } catch (_) { return false; } };
  function pickVoice() {
    try {
      const vs = window.speechSynthesis.getVoices().filter(v => /^en(-|_|$)/i.test(v.lang));
      return vs.find(v => v.localService && /en-US/i.test(v.lang)) || vs.find(v => v.localService) || vs.find(v => /en-US/i.test(v.lang)) || vs[0] || null;
    } catch (_) { return null; }
  }
  function sayWord(word, rate = 0.8) {
    if (!canSpeak()) return;
    const w = String(word).replace(/[^A-Za-z0-9'’-]/g, ''); if (!w) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(w); u.rate = rate; const v = pickVoice(); if (v) u.voice = v;
    window.speechSynthesis.speak(u);
  }
  // Long paragraphs are spoken a sentence or two at a time (some browsers stop long speech early).
  // A period after "St.", "Mr.", an initial ("J. R. R.") and the like doesn't end the sentence.
  const ABBR_END = /(?:^|[\s(“"'‘])(?:St|Mt|Mr|Mrs|Ms|Dr|Jr|Sr|Prof|Rev|Capt|Col|Gen|Lt|Sgt|Gov|Sen|Hon|vs|etc|No|Vol|Ch|Fig|c|ca|[A-Z])\.\s*$/;
  function chunksOf(text) {
    const out = []; const re = /[^.!?]+[.!?]+["'”’)]*\s*|[^.!?]+$/g; let m, cur = '', start = 0, pos = 0;
    const pieces = [];
    while ((m = re.exec(text)) && m[0]) {
      if (pieces.length && ABBR_END.test(pieces[pieces.length - 1])) pieces[pieces.length - 1] += m[0]; else pieces.push(m[0]);
    }
    for (const piece of pieces) {
      if (cur && (cur + piece).length > 220) { out.push({ text: cur, start }); start = pos; cur = ''; }
      cur += piece; pos += piece.length;
    }
    if (cur.trim()) out.push({ text: cur, start });
    return out.length ? out : [{ text, start: 0 }];
  }
  // What the voice should say ("St. Nicholas" as Saint Nicholas; "c. 1066" as circa 1066). map[i] is where
  // character i of the spoken text sits in the original, so the word shading stays in the right place.
  const SAY_AS = [[/\bSt\.(?=\s+[A-Z])/g, 'Saint'], [/\bMt\.(?=\s+[A-Z])/g, 'Mount'], [/\bDr\.(?=\s+[A-Z])/g, 'Doctor'],
                  [/\bMrs\.(?=\s)/g, 'Missus'], [/\bMr\.(?=\s)/g, 'Mister'], [/\bc\.(?=\s*\d)/g, 'circa'], [/\bca\.(?=\s*\d)/g, 'circa']];
  function sayable(text) {
    text = String(text || '');
    const hits = [];
    for (const [re, word] of SAY_AS) { re.lastIndex = 0; let m; while ((m = re.exec(text))) hits.push({ at: m.index, len: m[0].length, word }); }
    hits.sort((a, b) => a.at - b.at);
    let say = '', map = [], i = 0;
    for (const h of hits) {
      if (h.at < i) continue;
      for (; i < h.at; i++) { say += text[i]; map.push(i); }
      for (let j = 0; j < h.word.length; j++) { say += h.word[j]; map.push(h.at); }
      i = h.at + h.len;
    }
    for (; i < text.length; i++) { say += text[i]; map.push(i); }
    return { say, map };
  }

  // ── on-demand assets ──
  let hyphenLoad = null;
  function loadHyphen() {
    if (window.PableHyphen) { S.hyReady = true; return Promise.resolve(); }
    hyphenLoad = hyphenLoad || new Promise((ok, no) => { const s = document.createElement('script'); s.src = '/vendor/hyphen-en-us.js?v=1'; s.onload = () => { S.hyReady = !!window.PableHyphen; ok(); }; s.onerror = no; document.head.appendChild(s); });
    return hyphenLoad;
  }
  let lexend = false;
  function loadLexend() {
    if (lexend) return; lexend = true;
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Lexend:wght@400;600&display=swap'; document.head.appendChild(l);
  }

  // ── the article as tappable words ──
  const WORD_RE = /([A-Za-z0-9'’-]+)/g;
  function renderPara(i) {
    const P = S.paras[i]; if (!P) return;
    const el = P.el, text = P.text; el.textContent = ''; P.words = [];
    let last = 0, m; WORD_RE.lastIndex = 0;
    const so = S.opts, syl = S.syll && S.hyReady && window.PableHyphen;
    const plain = (t, s) => { const sp = document.createElement('span'); sp.textContent = t; sp.dataset.s = s; sp.className = 'rt-t'; el.appendChild(sp); P.words.push({ s, e: s + t.length, el: sp, word: false }); };
    while ((m = WORD_RE.exec(text))) {
      if (m.index > last) plain(text.slice(last, m.index), last);
      const w = m[0], sp = document.createElement('span'); sp.className = 'rt-w'; sp.dataset.p = i; sp.dataset.s = m.index; sp.title = 'Tap to hear this word';
      const pieces = syl && w.length > (so.every ? 2 : 3) ? window.PableHyphen.hyphenateSync(w, { hyphenChar: '·', minWordLength: so.every ? 3 : 5 }).split('·') : [w];
      pieces.forEach((pc, j) => {
        const ps = document.createElement('span'); ps.textContent = pc;
        if (pieces.length > 1 && so.color) ps.className = j % 2 ? 'rt-syl-b' : 'rt-syl-a';
        sp.appendChild(ps);
        if (j < pieces.length - 1) { const d = document.createElement('span'); d.className = 'rt-dot' + (so.gap ? ' rt-gap' : ''); d.textContent = so.dots ? '·' : ''; d.setAttribute('aria-hidden', 'true'); sp.appendChild(d); }
      });
      el.appendChild(sp); P.words.push({ s: m.index, e: m.index + w.length, el: sp, word: true });
      last = m.index + w.length;
    }
    if (last < text.length) plain(text.slice(last), last);
    P.activeSet = null;
  }
  const renderAll = () => { S.paras.forEach((_, i) => renderPara(i)); paint(); };

  // shading: the sentence being read, and the word inside it
  function paint() {
    S.paras.forEach(P => { if (P.painted) { P.words.forEach(w => w.el.classList.remove('rt-sent', 'rt-word')); P.painted = false; } });
    const a = S.active; if (!a) return;
    const P = S.paras[a.p]; if (!P) return;
    P.words.forEach(w => {
      if (w.s >= a.cs && w.s < a.ce) w.el.classList.add('rt-sent');
      if (a.w != null && w.word && w.s <= a.w && a.w < w.e) w.el.classList.add('rt-word');
    });
    P.painted = true;
  }
  function setActive(a) { S.active = a; paint(); }

  // ── Read to me ──
  function stop() {
    S.speaking = false; S.gen++;
    try { window.speechSynthesis.cancel(); } catch (_) {}
    S.active = null; if (S.paras.length) paint(); syncBar();
  }
  function speakAt(p, c = 0, skip = 0) {
    if (!S.speaking || p >= S.paras.length) { stop(); return; }
    const P = S.paras[p];
    if (!P.text.trim()) { speakAt(p + 1, 0); return; }
    const chunks = P.chunks || (P.chunks = chunksOf(P.text.replace(/\n/g, ' ')));
    if (c >= chunks.length) { speakAt(p + 1, 0); return; }
    const k = chunks[c]; S.p = p; S.c = c; const g = ++S.gen;
    const say = k.text.slice(skip), at0 = k.start + skip;
    setActive({ p, cs: at0, ce: k.start + k.text.length, w: null });
    if (c === 0 || skip) { try { P.el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (_) {} }
    const sv = sayable(say); const u = new SpeechSynthesisUtterance(sv.say); u.rate = S.rate; const v = pickVoice(); if (v) u.voice = v;
    u.onboundary = e => { if (e.name && e.name !== 'word') return; const o = sv.map[Math.min(e.charIndex, sv.map.length - 1)] ?? e.charIndex; if (S.active && S.active.p === p) setActive({ ...S.active, w: at0 + o }); };
    u.onend = () => { if (S.speaking && S.gen === g) speakAt(p, c + 1); };
    u.onerror = e => { if (e.error !== 'interrupted' && e.error !== 'canceled' && S.gen === g) stop(); };
    window.speechSynthesis.speak(u);
  }
  // starts at the word you tapped, or the first paragraph on screen
  function topPara() {
    for (let i = 0; i < S.paras.length; i++) { const r = S.paras[i].el.getBoundingClientRect(); if (r.bottom > 80) return i; }
    return 0;
  }
  function start() {
    if (!canSpeak() || !S.paras.length) return;
    try { window.speechSynthesis.cancel(); } catch (_) {}
    const at = S.from || { p: topPara(), c: 0, skip: 0 }; S.from = null;
    closeCard(); S.speaking = true; syncBar(); speakAt(at.p, at.c, at.skip || 0);
  }
  function chunkAt(p, pos) {
    const P = S.paras[p]; const ks = P.chunks || (P.chunks = chunksOf(P.text.replace(/\n/g, ' ')));
    let c = 0; ks.forEach((k, i) => { if (k.start <= pos) c = i; });
    return { c, k: ks[c], skip: ks[c] ? Math.max(0, pos - ks[c].start) : 0 };
  }

  // ── word card: tap a word to hear it again or see what it means (Merriam-Webster, cached on our server) ──
  let cardEl = null;
  function closeCard() { if (cardEl) { cardEl.remove(); cardEl = null; } }
  function showCard(word) {
    const w = String(word || '').replace(/[·]/g, '').replace(/’/g, "'").replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
    if (!w) return;
    closeCard();
    cardEl = document.createElement('div');
    cardEl.className = 'rt-card'; cardEl.setAttribute('role', 'region'); cardEl.setAttribute('aria-live', 'polite'); cardEl.setAttribute('aria-label', 'About the word ' + w);
    cardEl.innerHTML = `<div class="rt-card-top"><span class="rt-card-word">${esc(w)}</span>
      ${canSpeak() ? '<button type="button" class="rt-chip" data-c="say">🔊 Say it again</button>' : ''}
      <button type="button" class="rt-btn rt-primary" data-c="def">📖 What does it mean?</button>
      <button type="button" class="rt-chip" data-c="x" aria-label="Close">✕</button></div><div class="rt-card-body"></div>`;
    document.body.appendChild(cardEl);
    const body = cardEl.querySelector('.rt-card-body');
    cardEl.addEventListener('click', e => {
      const b = e.target.closest('[data-c]'); if (!b) return;
      if (b.dataset.c === 'x') return closeCard();
      if (b.dataset.c === 'say') return sayWord(w, Math.min(S.rate, 0.8));
      if (b.dataset.c === 'def') {
        if (!/^[A-Za-z][A-Za-z' -]{1,30}$/.test(w)) { body.textContent = 'I can only look up English words.'; return; }
        b.disabled = true; b.textContent = 'Looking…';
        fetch('/api/dictionary/' + encodeURIComponent(w.toLowerCase())).then(r => r.ok ? r.json() : []).then(list => {
          b.remove();
          const entries = (Array.isArray(list) ? list : []).filter(x => x && typeof x === 'object' && (x.shortdef || []).length);
          if (!entries.length) {
            const sug = (Array.isArray(list) ? list : []).filter(x => typeof x === 'string').slice(0, 5);
            body.innerHTML = `<p>I couldn’t find “${esc(w)}”.${sug.length ? ' Did you mean: ' + sug.map(esc).join(', ') + '?' : ''}</p>`;
            return;
          }
          const e0 = entries[0], pr = e0.hwi && e0.hwi.prs && e0.hwi.prs[0] && e0.hwi.prs[0].mw;
          body.innerHTML = `${(pr || e0.fl) ? `<div class="rt-card-meta">${pr ? esc(pr) : ''} ${e0.fl ? `<i>${esc(e0.fl)}</i>` : ''}</div>` : ''}
            <ol>${e0.shortdef.slice(0, 3).map(d => `<li>${esc(d)}</li>`).join('')}</ol>
            <div class="rt-card-src">Definitions from Merriam-Webster.</div>`;
        }).catch(() => { b.disabled = false; b.textContent = '📖 What does it mean?'; body.textContent = 'The dictionary didn’t answer. Try again in a minute.'; });
      }
    });
  }

  // Tapping a word says it and marks its sentence as where "Read to me" begins; while reading, it jumps the reading there
  function onWordTap(sp) {
    const p = +sp.dataset.p, pos = +sp.dataset.s, w = sp.textContent.replace(/·/g, '');
    const { c, k, skip } = chunkAt(p, pos);
    if (S.speaking) { S.gen++; try { window.speechSynthesis.cancel(); } catch (_) {} setTimeout(() => speakAt(p, c, skip), 60); return; }
    sayWord(w, Math.min(S.rate, 0.8)); showCard(w);
    S.from = { p, c, skip };
    if (k) setActive({ p, cs: pos, ce: k.start + k.text.length, w: pos });
    syncBar();
  }

  // ── look of the article ──
  function applyLook() {
    const c = S.content; if (!c) return;
    c.classList.toggle('rt-easy', S.easy);
    if (S.size) c.style.setProperty('--rt-size', S.size + 'px'); else c.style.removeProperty('--rt-size');
    const lh = LINE[S.opts.line || 'normal'];
    if (lh) c.style.setProperty('--rt-line', String(lh)); else c.style.removeProperty('--rt-line');
    c.classList.toggle('rt-sized', !!S.size); c.classList.toggle('rt-spaced', !!lh);
    if (S.easy) loadLexend();
  }
  const currentSize = () => S.size || Math.round(parseFloat(getComputedStyle(S.content.querySelector('p') || S.content).fontSize)) || 18;

  // ── toolbar ──
  function barHTML() {
    const speak = canSpeak();
    const rateLabel = (RATES.find(r => r[0] === S.rate) || [1, 'Normal'])[1];
    return `
      <div class="rt-row">
        ${speak ? `<button type="button" class="rt-btn rt-primary" id="rt-read">${S.speaking ? '⏸ Stop reading' : (S.from ? '🔊 Read from here' : '🔊 Read to me')}</button>
        <button type="button" class="rt-btn" id="rt-rate" aria-label="Reading speed: ${esc(rateLabel)}">${esc(rateLabel)}</button>` : ''}
        <button type="button" class="rt-btn${S.syll ? ' on' : ''}" id="rt-syll" aria-pressed="${S.syll}">Syl·la·bles</button>
        <button type="button" class="rt-btn${S.easy ? ' on' : ''}" id="rt-easy" aria-pressed="${S.easy}">Easy-read text</button>
        <button type="button" class="rt-btn" id="rt-opts" aria-expanded="false" aria-controls="rt-panel">⚙ Text &amp; syllables</button>
      </div>
      <div class="rt-hint" id="rt-hint" aria-live="polite">${speak ? (S.speaking ? 'Tap any word to jump the reading there.' : 'Tap a word to hear it, and Read to me starts from there.') : 'Your browser can’t read aloud, but syllables and easy-read text still work.'}</div>
      <div class="rt-panel" id="rt-panel" role="dialog" aria-label="Text and syllables" hidden></div>`;
  }
  function panelHTML() {
    const o = S.opts, size = currentSize();
    const chip = (on, label, id) => `<button type="button" class="rt-chip${on ? ' on' : ''}" data-act="${id}" aria-pressed="${!!on}">${label}</button>`;
    return `
      <div class="rt-lbl">Text size</div>
      <div class="rt-size"><button type="button" class="rt-step" data-act="smaller" aria-label="Smaller text">A</button>
        <input type="range" id="rt-range" min="14" max="44" step="1" value="${size}" aria-label="Text size"/>
        <button type="button" class="rt-step big" data-act="bigger" aria-label="Bigger text">A</button><span class="rt-px">${size}px</span></div>
      <div class="rt-lbl">Space between lines</div>
      <div class="rt-chips">${[['snug', 'Snug'], ['normal', 'Normal'], ['roomy', 'Roomy'], ['extra', 'Extra roomy']].map(([k, l]) => chip(o.line === k, l, 'line-' + k)).join('')}</div>
      <div class="rt-lbl">Syllables</div>
      <div class="rt-chips">${chip(S.syll, S.syll ? 'On' : 'Off', 'syll')}</div>
      <div class="rt-sub${S.syll ? '' : ' off'}">
        <div class="rt-chips">${chip(o.dots, 'Dots between', 'dots')}${chip(o.color, 'Color every other', 'color')}${chip(o.gap, 'Extra space', 'gap')}</div>
        <div class="rt-chips">${chip(!o.every, 'Longer words', 'longer')}${chip(o.every, 'Every word', 'every')}</div>
        <div class="rt-sample" aria-hidden="true">${['won·der·ful', 'ad·ven·ture'].map(w => w.split('·').map((p, j, a) => `<span class="${o.color && a.length > 1 ? (j % 2 ? 'rt-syl-b' : 'rt-syl-a') : ''}">${p}</span>${j < a.length - 1 ? `<span class="rt-dot${o.gap ? ' rt-gap' : ''}">${o.dots ? '·' : ''}</span>` : ''}`).join('')).join(' ')}</div>
      </div>
      <div class="rt-note">Readers with dyslexia, low vision or another print disability may qualify for free accessible books: <a href="https://help.archive.org/help/print-disability-access-general-information/" target="_blank" rel="noopener">Internet Archive</a> · <a href="https://www.loc.gov/nls/" target="_blank" rel="noopener">Library of Congress talking books</a>.</div>
      <button type="button" class="rt-btn rt-primary" data-act="done">Done</button>`;
  }
  function syncBar() {
    const t = S.tools; if (!t) return;
    const read = t.querySelector('#rt-read'); if (read) read.textContent = S.speaking ? '⏸ Stop reading' : (S.from ? '🔊 Read from here' : '🔊 Read to me');
    const hint = t.querySelector('#rt-hint'); if (hint && canSpeak()) hint.textContent = S.speaking ? 'Tap any word to jump the reading there.' : 'Tap a word to hear it, and Read to me starts from there.';
  }
  function refreshPanel() { const p = S.tools && S.tools.querySelector('#rt-panel'); if (p && !p.hidden) p.innerHTML = panelHTML(); }
  function refreshChips() {
    const t = S.tools; if (!t) return;
    t.querySelector('#rt-syll').classList.toggle('on', S.syll); t.querySelector('#rt-syll').setAttribute('aria-pressed', S.syll);
    t.querySelector('#rt-easy').classList.toggle('on', S.easy); t.querySelector('#rt-easy').setAttribute('aria-pressed', S.easy);
  }
  function setSyll(on) {
    S.syll = on; save();
    const go = () => { renderAll(); refreshChips(); refreshPanel(); };
    if (on && !window.PableHyphen) loadHyphen().then(go).catch(() => { S.syll = false; save(); go(); }); else go();
  }
  function act(a) {
    const o = S.opts;
    if (a === 'syll') return setSyll(!S.syll);
    if (a === 'dots' || a === 'color') { o[a] = !o[a]; if (!o.dots && !o.color) o[a === 'dots' ? 'color' : 'dots'] = true; }
    else if (a === 'gap') o.gap = !o.gap;
    else if (a === 'longer') o.every = false;
    else if (a === 'every') o.every = true;
    else if (a.startsWith('line-')) { o.line = a.slice(5); applyLook(); }
    else if (a === 'smaller') { S.size = Math.max(14, currentSize() - 1); applyLook(); }
    else if (a === 'bigger') { S.size = Math.min(44, currentSize() + 1); applyLook(); }
    else if (a === 'done') { const p = S.tools.querySelector('#rt-panel'); p.hidden = true; S.tools.querySelector('#rt-opts').setAttribute('aria-expanded', 'false'); return; }
    save(); if (S.syll) renderAll(); refreshPanel();
  }

  // ── attach to an event page ──
  function mount(toolsEl, contentEl) {
    stop(); closeCard(); S.tools = toolsEl; S.content = contentEl; S.from = null; S.active = null;
    // only what's on screen (the front page or the plain article), headline included
    const els = [...contentEl.querySelectorAll('.curated-context, .fp-headline, p')]
      .filter(e => !e.closest('.event-figure, .infobox-map-wrap, .fp-figure, [hidden]') && e.textContent.trim().length > 20);
    S.paras = els.map(el => { if (el.dataset.rtText == null) el.dataset.rtText = el.textContent; return { el, text: el.dataset.rtText, words: [], chunks: null }; });
    if (!S.paras.length) { toolsEl.hidden = true; return; }
    toolsEl.hidden = false; toolsEl.innerHTML = barHTML(); applyLook();
    renderAll();
    if (S.syll && !window.PableHyphen) loadHyphen().then(renderAll).catch(() => {});
    const q = id => toolsEl.querySelector(id);
    const read = q('#rt-read'); if (read) read.addEventListener('click', () => S.speaking ? stop() : start());
    const rate = q('#rt-rate'); if (rate) rate.addEventListener('click', () => {
      const i = RATES.findIndex(r => r[0] === S.rate); S.rate = RATES[(i + 1) % RATES.length][0]; save();
      rate.textContent = RATES.find(r => r[0] === S.rate)[1]; rate.setAttribute('aria-label', 'Reading speed: ' + rate.textContent);
      if (S.speaking) { const { p, c } = S; S.gen++; try { window.speechSynthesis.cancel(); } catch (_) {} setTimeout(() => speakAt(p, c), 50); }
    });
    q('#rt-syll').addEventListener('click', () => setSyll(!S.syll));
    q('#rt-easy').addEventListener('click', () => { S.easy = !S.easy; save(); applyLook(); refreshChips(); });
    q('#rt-opts').addEventListener('click', e => {
      const p = q('#rt-panel'); p.hidden = !p.hidden; e.currentTarget.setAttribute('aria-expanded', String(!p.hidden));
      if (!p.hidden) p.innerHTML = panelHTML();
    });
    q('#rt-panel').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) act(b.dataset.act); });
    q('#rt-panel').addEventListener('input', e => { if (e.target.id === 'rt-range') { S.size = +e.target.value; applyLook(); save(); const px = q('#rt-panel .rt-px'); if (px) px.textContent = S.size + 'px'; } });
    if (!contentEl._rtBound) { contentEl._rtBound = true; contentEl.addEventListener('click', e => { const w = e.target.closest('.rt-w'); if (w) onWordTap(w); }); }
  }

  window.ReadTools = { mount, stop: () => { stop(); closeCard(); } };
  window.addEventListener('popstate', () => { stop(); closeCard(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeCard(); });
  window.addEventListener('pagehide', stop);
  if (canSpeak()) { try { window.speechSynthesis.onvoiceschanged = () => {}; } catch (_) {} }
})();
