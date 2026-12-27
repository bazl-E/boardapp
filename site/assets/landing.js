// The landing page: the hero demo (with a cursor that shows how it works), the feature tabs, the flow, the
// terminal and the assistant chat. Everything respects "reduce motion": scenes then show their end state.
(function () {
  const reduce = !!window.BOARDAPP_REDUCED_MOTION;
  const $ = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const inView = (el, cb, opts) => {
    if (!('IntersectionObserver' in window)) return cb(true);
    const io = new IntersectionObserver((es) => es.forEach((e) => cb(e.isIntersecting, io)), opts || { threshold: 0.35 });
    io.observe(el);
    return io;
  };

  /* ---------------- hero demo ---------------- */
  const STATUSES = ['To Do', 'In progress', 'Done'];
  const COLORS = { 'To Do': 'var(--todo)', 'In progress': 'var(--doing)', Done: 'var(--done)' };
  const PEOPLE = { AS: '#7048e8', BK: '#0c8599', CL: '#d9480f' };
  const items = [
    { n: 12, title: 'Fix sign-in redirect', status: 'In progress', points: 3, labels: 'bug, auth', who: 'BK' },
    { n: 14, title: 'Sprint report as CSV', status: 'To Do', points: 2, labels: 'reports', who: 'AS' },
    { n: 9, title: 'Avatars on cards', status: 'Done', points: 1, labels: 'board', who: 'AS' },
    { n: 15, title: 'Morning email digest', status: 'To Do', points: 5, labels: 'notifications', who: 'CL' }
  ];
  const history = { 12: ['moved this from To Do to In progress'], 14: ['added this to Sprint 3'], 9: ['moved this from In progress to Done', 'closed this as completed'], 15: ['added this to Sprint 3'] };
  let selected = 12;
  let moved = null;
  let firstRender = true;
  let apiTimer = null;
  const demo = $('demo');
  const board = $('board');
  const cols = [...board.querySelectorAll('.col')];
  const counts = new Map();

  function render() {
    let i = 0;
    for (const col of cols) {
      col.querySelectorAll('.card').forEach((c) => c.remove());
      const here = items.filter((it) => it.status === col.dataset.status);
      const badge = col.querySelector('[data-count]');
      const prev = counts.get(col.dataset.status);
      badge.textContent = here.length;
      if (prev !== undefined && prev !== here.length && !reduce) {
        badge.classList.remove('bump');
        void badge.offsetWidth;
        badge.classList.add('bump');
      }
      counts.set(col.dataset.status, here.length);
      for (const it of here) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'card' + (firstRender && !reduce ? ' enter' : '');
        b.style.setProperty('--i', String(i++));
        b.draggable = true;
        b.dataset.n = String(it.n);
        b.setAttribute('aria-pressed', String(it.n === selected));
        b.setAttribute('aria-label', `WEB-${it.n} ${it.title}, ${it.status}`);
        b.innerHTML = '<span class="t"></span><span class="k"><span class="dot"></span><span class="key"></span><span class="av"></span></span>';
        b.querySelector('.t').textContent = it.title;
        b.querySelector('.key').textContent = `WEB-${it.n}`;
        b.querySelector('.dot').style.background = COLORS[it.status];
        const av = b.querySelector('.av');
        av.textContent = it.who;
        av.style.background = PEOPLE[it.who];
        b.addEventListener('click', () => { selected = it.n; render(); });
        b.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', String(it.n)); e.dataTransfer.effectAllowed = 'move'; selected = it.n; });
        col.appendChild(b);
      }
    }
    firstRender = false;
    const it = items.find((x) => x.n === selected);
    $('gh-title').textContent = it.title;
    $('gh-num').textContent = `#${it.n}`;
    $('gh-status').textContent = it.status;
    $('gh-points').textContent = it.points;
    $('gh-labels').textContent = it.labels;
    const closed = it.status === 'Done';
    const st = $('gh-state');
    if (st.classList.contains('closed') !== closed && !reduce) {
      st.classList.remove('pop');
      void st.offsetWidth;
      st.classList.add('pop');
    }
    st.textContent = closed ? 'Closed' : 'Open';
    st.classList.toggle('closed', closed);
    const tl = $('gh-timeline');
    tl.innerHTML = '';
    const lines = history[it.n].slice(-3);
    lines.forEach((line, idx) => {
      const li = document.createElement('li');
      li.textContent = `you ${line}`;
      if (idx === lines.length - 1 && moved === it.n) li.className = 'new';
      tl.appendChild(li);
    });
    const idx = STATUSES.indexOf(it.status);
    $('move-left').disabled = idx === 0;
    $('move-right').disabled = idx === STATUSES.length - 1;
    $('move-left').setAttribute('aria-label', `Move WEB-${it.n} left`);
    $('move-right').setAttribute('aria-label', `Move WEB-${it.n} right`);
  }

  function snapshot() {
    const m = new Map();
    for (const c of board.querySelectorAll('.card')) m.set(c.dataset.n, c.getBoundingClientRect());
    return m;
  }

  // FLIP: every card slides from where it was to where it is now; the moved card is "carried".
  function flip(before, carried) {
    if (reduce) return;
    for (const c of board.querySelectorAll('.card')) {
      const r0 = before.get(c.dataset.n);
      if (!r0) continue;
      const r1 = c.getBoundingClientRect();
      const dx = r0.left - r1.left;
      const dy = r0.top - r1.top;
      if (!dx && !dy) continue;
      c.classList.remove('enter');
      c.style.transition = 'none';
      c.style.transform = `translate(${dx}px, ${dy}px)`;
      if (c.dataset.n === String(carried)) c.classList.add('lifted');
      c.getBoundingClientRect();
      c.style.transition = '';
      c.style.transform = '';
      const done = () => c.classList.remove('lifted');
      c.addEventListener('transitionend', done, { once: true });
      setTimeout(done, 900);
    }
  }

  function typeApi(text) {
    const el = $('gh-api');
    clearInterval(apiTimer);
    if (reduce) { el.textContent = text; return; }
    let i = 0;
    el.textContent = '';
    const caret = document.createElement('span');
    caret.className = 'caret';
    apiTimer = setInterval(() => {
      i += 2;
      el.textContent = text.slice(0, i);
      el.appendChild(caret);
      if (i >= text.length) { clearInterval(apiTimer); setTimeout(() => caret.remove(), 1200); }
    }, 22);
  }

  function move(n, to) {
    const it = items.find((x) => x.n === n);
    if (!it || it.status === to) return;
    const from = it.status;
    const before = snapshot();
    it.status = to;
    history[n].push(`moved this from ${from} to ${to}`);
    if (to === 'Done') history[n].push('closed this as completed');
    if (from === 'Done') history[n].push('reopened this');
    selected = n;
    moved = n;
    render();
    flip(before, n);
    const dd = $('gh-status');
    dd.classList.add('flash');
    requestAnimationFrame(() => requestAnimationFrame(() => dd.classList.remove('flash')));
    let call = `updateProjectV2ItemFieldValue(Status: "${to}")`;
    if (to === 'Done') call += ' + closeIssue(COMPLETED)';
    if (from === 'Done') call += ' + reopenIssue';
    typeApi(call);
  }

  for (const col of cols) {
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', () => col.classList.remove('over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('over');
      move(Number(e.dataTransfer.getData('text/plain')), col.dataset.status);
    });
  }
  $('move-left').addEventListener('click', () => { const it = items.find((x) => x.n === selected); move(selected, STATUSES[STATUSES.indexOf(it.status) - 1]); });
  $('move-right').addEventListener('click', () => { const it = items.find((x) => x.n === selected); move(selected, STATUSES[STATUSES.indexOf(it.status) + 1]); });
  render();
  $('gh-api').textContent = 'Waiting for a change';

  // The cursor plays a few moves, then hands over. Any touch, click, key or drag by the person stops it.
  const ghost = $('ghost');
  let auto = !reduce && window.matchMedia('(min-width: 641px)').matches;
  let visible = false;
  let running = false;
  function stopAuto() {
    if (!auto) return;
    auto = false;
    ghost.classList.remove('on', 'down');
    board.style.removeProperty('--move-ms');
  }
  ['pointerdown', 'keydown', 'dragstart', 'wheel'].forEach((ev) => demo.addEventListener(ev, (e) => { if (e.isTrusted) stopAuto(); }, { passive: true }));
  function cursorTo(x, y, ms) {
    ghost.style.transitionDuration = `${ms}ms, 300ms`;
    ghost.style.transform = `translate(${x}px, ${y}px)`;
    return wait(ms);
  }
  function pointOf(el) {
    const d = demo.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return [r.left - d.left + r.width * 0.62, r.top - d.top + r.height * 0.5];
  }
  async function step(n, to) {
    if (!auto) return false;
    let card = board.querySelector(`.card[data-n="${n}"]`);
    await cursorTo(...pointOf(card), 750);
    if (!auto) return false;
    selected = n;
    render();
    ghost.classList.add('down');
    card = board.querySelector(`.card[data-n="${n}"]`);
    card.classList.add('lifted');
    await wait(260);
    if (!auto) return false;
    board.style.setProperty('--move-ms', '760ms');
    move(n, to);
    const landed = board.querySelector(`.card[data-n="${n}"]`);
    const d = demo.getBoundingClientRect();
    const r = landed.getBoundingClientRect();
    await cursorTo(r.left - d.left + r.width * 0.62, r.top - d.top + r.height * 0.5, 760);
    ghost.classList.remove('down');
    board.style.removeProperty('--move-ms');
    await wait(1900);
    return auto;
  }
  async function play() {
    if (running || !auto) return;
    running = true;
    await wait(1700);
    const d = demo.getBoundingClientRect();
    ghost.style.transitionDuration = '0ms, 0ms';
    ghost.style.transform = `translate(${d.width * 0.55}px, ${d.height + 10}px)`;
    ghost.getBoundingClientRect();
    if (auto) ghost.classList.add('on');
    const script = [[14, 'In progress'], [12, 'Done'], [15, 'In progress']];
    for (const [n, to] of script) {
      while (auto && !visible) await wait(300);
      if (!(await step(n, to))) break;
    }
    if (auto) {
      ghost.classList.remove('on');
      auto = false;
      const t = $('yourturn');
      t.classList.add('on');
      setTimeout(() => t.classList.remove('on'), 3200);
    }
    running = false;
  }
  inView(demo, (v) => { visible = v; if (v) play(); }, { threshold: 0.5 });

  /* ---------------- feature tabs ---------------- */
  const show = $('show');
  const tabs = [...show.querySelectorAll('[role="tab"]')];
  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clearLater = () => { while (timers.length) clearTimeout(timers.pop()); };
  let autoTabs = !reduce;
  let showVisible = false;

  function typeInto(el, parts, speed, done) {
    // parts: [text, className?] pieces typed one character at a time
    el.innerHTML = '';
    if (reduce) {
      for (const [t, cls] of parts) { const s = document.createElement('span'); if (cls) s.className = cls; s.textContent = t; el.appendChild(s); }
      return done && done();
    }
    let p = 0;
    let c = 0;
    let span = null;
    const tick = () => {
      if (p >= parts.length) return done && done();
      const [t, cls] = parts[p];
      if (!span) { span = document.createElement('span'); if (cls) span.className = cls; el.appendChild(span); }
      span.textContent = t.slice(0, ++c);
      if (c >= t.length) { p++; c = 0; span = null; }
      later(tick, speed);
    };
    tick();
  }

  function countUp(el, to, dec, ms) {
    if (reduce) { el.textContent = to.toFixed(dec); return; }
    const t0 = performance.now();
    const f = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = (to * e).toFixed(dec);
      if (k < 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }

  const scenes = {
    'p-board': (p) => {
      const lim = p.querySelector('[data-lim]');
      lim.textContent = '2 of 3';
      lim.classList.remove('full');
      later(() => { lim.textContent = '3 of 3'; lim.classList.add('full'); }, reduce ? 0 : 1550);
    },
    'p-sprint': (p) => {
      const pts = p.querySelector('[data-pts]');
      const bl = p.querySelector('[data-bl]');
      pts.textContent = '8 points';
      bl.textContent = '3 items';
      later(() => { bl.textContent = '2 items'; }, reduce ? 0 : 1100);
      later(() => { pts.textContent = '11 points'; pts.classList.remove('bump'); void pts.offsetWidth; pts.classList.add('bump'); }, reduce ? 0 : 1500);
    },
    'p-reports': (p) => {
      p.querySelectorAll('[data-count-to]').forEach((b, i) => {
        b.textContent = '0';
        later(() => countUp(b, Number(b.dataset.countTo), Number(b.dataset.dec || 0), 1200), reduce ? 0 : 500 + i * 250);
      });
    },
    'p-search': (p) => {
      const typed = p.querySelector('[data-typed]');
      const ac = p.querySelector('[data-ac]');
      const count = p.querySelector('[data-rcount]');
      const rows = [...p.querySelectorAll('.rrow')];
      ac.classList.remove('on');
      count.classList.remove('on');
      rows.forEach((r) => r.classList.remove('on'));
      const head = [['status', 'kw'], [' = '], ['"In progress"', 'str'], [' AND ', 'kw'], ['assignee', 'kw'], [' = ']];
      const finish = () => {
        later(() => {
          ac.classList.remove('on');
          const s = document.createElement('span');
          s.className = 'str';
          s.textContent = 'currentUser()';
          typed.appendChild(s);
          count.classList.add('on');
          rows.forEach((r, i) => later(() => r.classList.add('on'), reduce ? 0 : 200 + i * 140));
        }, reduce ? 0 : 900);
      };
      typeInto(typed, head, 45, () => { ac.classList.add('on'); finish(); });
    },
    'p-notify': (p) => {
      const rows = [...p.querySelectorAll('.nrow')];
      const badge = p.querySelector('[data-badge]');
      const bell = p.querySelector('[data-bell]');
      rows.forEach((r) => r.classList.remove('on'));
      badge.classList.remove('on');
      badge.textContent = '0';
      rows.forEach((r, i) => later(() => {
        r.classList.add('on');
        badge.textContent = String(i + 1);
        badge.classList.add('on');
        if (!reduce) { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); }
      }, reduce ? 0 : 450 + i * 750));
    },
    'p-code': (p) => {
      const steps = [...p.querySelectorAll('[data-dev]')];
      const pr = p.querySelector('[data-pr]');
      const card = p.querySelector('[data-devcard]');
      const deploy = p.querySelector('[data-deploy]');
      steps.forEach((s) => s.classList.remove('on'));
      deploy.classList.remove('on');
      pr.textContent = 'Open';
      pr.className = 'prs open';
      card.textContent = 'In progress';
      card.classList.remove('done');
      const t = (ms) => (reduce ? 0 : ms);
      steps.forEach((s, i) => later(() => s.classList.add('on'), t(400 + i * 700)));
      const after = 400 + steps.length * 700;
      later(() => { pr.textContent = 'Merged'; pr.className = 'prs merged'; }, t(after + 300));
      later(() => { card.textContent = 'Done'; card.classList.add('done'); }, t(after + 900));
      later(() => deploy.classList.add('on'), t(after + 1600));
    },
    'p-ticket': (p) => {
      const subs = [...p.querySelectorAll('[data-sub]')];
      const prog = p.querySelector('[data-prog]');
      const label = p.querySelector('[data-subs]');
      const time = p.querySelector('[data-time]');
      const logged = p.querySelector('[data-logged]');
      subs.forEach((s) => s.classList.remove('done'));
      prog.style.width = '33%';
      label.textContent = '1 of 3 done';
      time.style.width = '0';
      logged.textContent = '0h logged of 4h';
      subs.forEach((s, i) => later(() => {
        s.classList.add('done');
        prog.style.width = `${Math.round(((i + 2) / 3) * 100)}%`;
        label.textContent = `${i + 2} of 3 done`;
      }, reduce ? 0 : 700 + i * 800));
      later(() => { time.style.width = '75%'; logged.textContent = '3h logged of 4h'; }, reduce ? 0 : 900);
    }
  };

  function select(tab, opts) {
    clearLater();
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      const panel = $(t.getAttribute('aria-controls'));
      panel.hidden = !on;
      const scene = panel.querySelector('.scene');
      if (on) {
        scene.classList.remove('play');
        panel.classList.remove('enter');
        void panel.offsetWidth;
        if (!reduce) panel.classList.add('enter');
        scene.classList.add('play');
        scenes[panel.id] && scenes[panel.id](panel);
      }
    }
    if (opts && opts.focus) tab.focus();
    if (opts && opts.user) stopTabs();
    restartBar();
  }
  function restartBar() {
    const bar = show.querySelector('.tab[aria-selected="true"] .bar i');
    if (!bar) return;
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
  }
  function stopTabs() { autoTabs = false; show.classList.remove('auto'); }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t, { user: true }));
    t.addEventListener('keydown', (e) => {
      let j = null;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      if (e.key === 'Home') j = 0;
      if (e.key === 'End') j = tabs.length - 1;
      if (j !== null) { e.preventDefault(); select(tabs[j], { focus: true, user: true }); }
    });
    const bar = t.querySelector('.bar i');
    bar.addEventListener('animationend', () => {
      if (!autoTabs || t.getAttribute('aria-selected') !== 'true') return;
      select(tabs[(i + 1) % tabs.length]);
    });
  });
  show.addEventListener('pointerenter', () => show.classList.add('paused'));
  show.addEventListener('pointerleave', () => show.classList.remove('paused'));
  show.addEventListener('focusin', () => show.classList.add('paused'));
  show.addEventListener('focusout', () => show.classList.remove('paused'));
  let firstShow = true;
  inView(show, (v) => {
    showVisible = v;
    if (v && firstShow) { firstShow = false; select(tabs[0]); }
    if (autoTabs) show.classList.toggle('auto', v);
  }, { threshold: 0.3 });

  /* ---------------- the flow ---------------- */
  const flow = $('flow');
  if (!reduce) inView(flow, (v) => flow.classList.toggle('run', v), { threshold: 0.4 });

  /* ---------------- terminal ---------------- */
  const term = $('term');
  const cmds = [
    ['git clone https://github.com/bazl-E/boardapp', 'Cloning into \'boardapp\'... done.'],
    ['cd boardapp && pnpm install', 'Packages installed.'],
    ['pnpm run deploy', 'Published. Open your address and sign in.']
  ];
  function line(html) { const s = document.createElement('span'); s.className = 'line'; s.innerHTML = html; term.appendChild(s); return s; }
  function esc(t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  let termDone = false;
  function runTerm() {
    if (termDone) return;
    termDone = true;
    term.innerHTML = '';
    if (reduce) { cmds.forEach(([c, out]) => { line(`<span class="p">$ </span>${esc(c)}`); line(`<span class="ok">${esc(out)}</span>`); }); return; }
    let k = 0;
    const next = () => {
      if (k >= cmds.length) { line('<span class="p">$ </span><span class="caret"></span>'); return; }
      const [c, out] = cmds[k++];
      const l = line('<span class="p">$ </span>');
      const txt = document.createElement('span');
      const caret = document.createElement('span');
      caret.className = 'caret';
      l.append(txt, caret);
      let i = 0;
      const tick = () => {
        txt.textContent = c.slice(0, ++i);
        if (i < c.length) return setTimeout(tick, 28);
        caret.remove();
        setTimeout(() => { line(`<span class="ok">${esc(out)}</span>`); setTimeout(next, 380); }, 420);
      };
      setTimeout(tick, 250);
    };
    next();
  }
  inView(term, (v, io) => { if (v) { runTerm(); io && io.disconnect(); } }, { threshold: 0.6 });

  /* ---------------- assistant chat ---------------- */
  const chat = $('chat');
  let chatDone = false;
  function runChat() {
    if (chatDone) return;
    chatDone = true;
    const seq = [...chat.querySelectorAll('.msg, .tool')];
    if (reduce) { seq.forEach((el) => el.classList.add('on', 'done')); return; }
    let t = 300;
    for (const el of seq) {
      const at = t;
      setTimeout(() => el.classList.add('on'), at);
      if (el.hasAttribute('data-tool')) { setTimeout(() => el.classList.add('done'), at + 900); t += 1100; }
      else t += el.classList.contains('me') ? 900 : 1000;
    }
  }
  inView(chat, (v, io) => { if (v) { runChat(); io && io.disconnect(); } }, { threshold: 0.5 });
  /* ---------------- any repository as a board ---------------- */
  // A self-hosted copy shows its own address in the swap.
  if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') document.querySelectorAll('[data-site-host]').forEach((el) => (el.textContent = location.host));
  const swapForm = $('swap-form');
  if (swapForm) {
    const input = $('swap-input');
    const msg = $('swap-msg');
    const hint = msg.innerHTML;
    // A pasted link (https, git@ or ssh, any page of the repository) or just owner/repo.
    const REPO = /^(?:(?:(?:https?|ssh):\/\/)?(?:git@)?(?:www\.)?github\.com[/:])?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/(?!\.{1,2}(?:[/?#]|$))([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/(?:issues|pull)\/(\d{1,8}))?(?:[/?#].*)?$/;
    swapForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const m = REPO.exec(input.value.trim());
      if (!m) {
        input.setAttribute('aria-invalid', 'true');
        msg.classList.add('err');
        msg.textContent = 'Paste a repository link such as github.com/owner/repo, or just owner/repo.';
        input.focus();
        return;
      }
      location.href = `/${m[1]}/${m[2]}${m[3] ? `/issues/${m[3]}` : ''}`;
    });
    input.addEventListener('input', () => {
      if (!msg.classList.contains('err')) return;
      input.removeAttribute('aria-invalid');
      msg.classList.remove('err');
      msg.innerHTML = hint;
    });
  }
  const addr = $('addr');
  if (addr && reduce) addr.classList.add('in');
})();
