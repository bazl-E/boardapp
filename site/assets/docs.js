// Help desk behaviour, shared by every page in site/help/: copy buttons, the table of contents that follows the
// section in view, the FAQ accordions and the help search. No libraries.
(function () {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Copy buttons on every code block inside .code.
  for (const box of document.querySelectorAll('.code')) {
    const pre = box.querySelector('pre');
    if (!pre) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy';
    b.textContent = 'Copy';
    b.setAttribute('aria-label', 'Copy the command');
    b.addEventListener('click', async () => {
      const text = pre.innerText.replace(/\n$/, '');
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const r = document.createRange();
        r.selectNodeContents(pre);
        const s = getSelection();
        s.removeAllRanges();
        s.addRange(r);
        try { document.execCommand('copy'); } catch { /* the text stays selected for a manual copy */ }
      }
      b.textContent = 'Copied';
      b.dataset.done = '';
      setTimeout(() => { b.textContent = 'Copy'; delete b.dataset.done; }, 1600);
    });
    box.appendChild(b);
  }

  // Table of contents: open on wide screens, folded on phones; highlights the section in view.
  const toc = document.querySelector('.toc');
  if (toc) {
    const det = toc.querySelector('details');
    const wide = window.matchMedia('(min-width: 961px)');
    const sync = () => { if (det) det.open = wide.matches; };
    sync();
    wide.addEventListener('change', sync);
    const links = [...toc.querySelectorAll('ol a[href^="#"]')];
    const byId = new Map(links.map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
    const sections = [...byId.keys()].map((id) => document.getElementById(id)).filter(Boolean);
    const mark = (id) => { for (const [k, a] of byId) a.setAttribute('aria-current', String(k === id)); };
    if (sections.length) {
      const pick = () => {
        let cur = sections[0];
        for (const s of sections) if (s.getBoundingClientRect().top <= 140) cur = s;
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) cur = sections[sections.length - 1];
        mark(cur.id);
      };
      let ticking = false;
      window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => { ticking = false; pick(); });
      }, { passive: true });
      pick();
    }
    for (const a of links) a.addEventListener('click', () => { if (det && !wide.matches) det.open = false; });
  }

  // FAQ accordions: a button per question, linkable by the question's id.
  const faqs = [...document.querySelectorAll('.faq')];
  function setOpen(item, open) {
    const btn = item.querySelector('button');
    btn.setAttribute('aria-expanded', String(open));
    item.classList.toggle('open', open);
    const ans = item.querySelector('.ans');
    if (open) ans.removeAttribute('inert');
    else ans.setAttribute('inert', '');
  }
  for (const item of faqs) {
    const btn = item.querySelector('button');
    setOpen(item, false);
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      setOpen(item, open);
      if (open && history.replaceState) history.replaceState(null, '', `#${item.id}`);
    });
  }
  function openFromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    const el = document.getElementById(id);
    if (el && el.classList.contains('faq')) {
      setOpen(el, true);
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }
  }
  if (faqs.length) {
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
  }

  // Help search: filters the guide cards and the FAQ as you type.
  const input = document.getElementById('help-search');
  if (input) {
    const status = document.getElementById('search-status');
    const none = document.getElementById('no-results');
    const cards = [...document.querySelectorAll('.card[data-search]')];
    const groups = [...document.querySelectorAll('.faq-group')];
    const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
    const textOf = new Map();
    for (const el of [...cards, ...faqs]) textOf.set(el, norm(`${el.textContent} ${el.dataset.search || ''}`));
    function run() {
      const words = norm(input.value).split(/\s+/).filter(Boolean);
      const hit = (el) => words.every((w) => textOf.get(el).includes(w));
      let n = 0;
      for (const c of cards) { c.hidden = words.length > 0 && !hit(c); if (!c.hidden) n++; }
      for (const f of faqs) { f.hidden = words.length > 0 && !hit(f); if (!f.hidden) n++; }
      for (const g of groups) g.hidden = !g.querySelector('.faq:not([hidden])');
      if (!words.length) status.textContent = '';
      else status.textContent = n === 1 ? '1 result' : `${n} results`;
      none.hidden = !words.length || n > 0;
    }
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { input.value = ''; run(); } });
    // "/" jumps to the search box, as in the app.
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); input.focus(); }
    });
    if (input.value) run();
  }
})();
