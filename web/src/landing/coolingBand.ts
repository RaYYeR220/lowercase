/**
 * The landing's hero object: a real hostile co-parenting message typed out, checked by a hairline
 * sweep, its hot words cooling in place (weight, width, colour, CAPS to lowercase) while every fact
 * stays locked where it is, then the calmer version forming below. Hover a cooled word to re-heat it.
 */

type Tok = { text: string; type: 'fact' | 'hot' | 'text'; reason?: string; caps?: boolean };
type Word = HTMLSpanElement & { _tok: Tok; _t: HTMLSpanElement; _reason?: HTMLSpanElement; _hotW: number; _coolW: number; _run: Word[] | null };
type Parts = { words: Word[]; chars: HTMLSpanElement[]; cws: HTMLSpanElement[]; runs: Word[][]; hots: Word[] };

const LOCK =
  '<svg class="lk" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.25" y="5.25" width="7.5" height="5.5" rx="1" fill="none" stroke="currentColor" stroke-width="1.25"/><path d="M4 5.25V3.9a2 2 0 0 1 4 0v1.35" fill="none" stroke="currentColor" stroke-width="1.25"/></svg>';

// {fact}  [hot span|reason]  [continuation|^]
const LINES = [
  {
    o: "[You ALWAYS do this.|absolute] {Leo} has to be picked up {Fri} at {6pm}, not {7pm}, and if you can't manage that [maybe stop pretending you're the organized one.|sarcasm]",
    c: "Please pick {Leo} up {Fri} at {6pm}, not {7pm}. Let me know if that time doesn't work.",
  },
  {
    o: "I paid {$86} for {Leo}'s {soccer cleats} [because apparently I'm the only one who reads the school emails.|blame] Your {60%} is {$51.60}. [Not that I expect to see it.|sarcasm]",
    c: "I paid {$86} for {Leo}'s {soccer cleats}. Your {60%} is {$51.60}. The receipt is in expenses.",
  },
  {
    o: "[Last time you were late to EVERY handoff.|old grievance] {Fri} {6pm} means {6pm}, not {6:40}. [I'm not waiting at|blame] {Lincoln Elementary} [for an hour again.|^]",
    c: "Handoff is {Fri} at {6pm} at {Lincoln Elementary}. Please be on time, not {6:40}. Text me if you're running late.",
  },
  {
    o: '[Wow, thanks for telling me|sarcasm] {Leo} had a {fever} at {11pm}. [Super helpful.|sarcasm] Is he going to school {Monday} or not?',
    c: "Thanks for letting me know about {Leo}'s {fever} at {11pm}. Is he going to school {Monday}? Let me know when you can.",
  },
  {
    o: "You want me to cover {40%} of {$120} for {Ava}'s party on {Sat Dec 5} [that I wasn't even invited to?|blame] [Classic.|sarcasm]",
    c: "Before I pay {40%} of the {$120} for {Ava}'s party on {Sat Dec 5}, can you send the receipt? I'd also like to be invited next time, if that's possible.",
  },
  {
    o: "{Ava}'s {recital} is {Sat} at {2pm}, [and NO, you don't get to bring your new boyfriend.|blame] [Try thinking about her for once.|insult]",
    c: "{Ava}'s {recital} is {Sat} at {2pm}. I'd prefer it be just the two of us there for her. Can we talk about it before Saturday?",
  },
];

const curly = (s: string) => s.replace(/'/g, '’');
const plain = (s: string) => curly(s.replace(/\{([^}]+)\}/g, '$1').replace(/\[([^\]|]+)\|[^\]]*\]/g, '$1'));

function parse(src: string) {
  const segs: { type: 'text' | 'fact' | 'hot'; text: string; reason?: string }[] = [];
  const re = /\{([^}]+)\}|\[([^\]|]+)\|([^\]]*)\]/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(src))) {
    if (m.index > last) segs.push({ type: 'text', text: src.slice(last, m.index) });
    if (m[1] !== undefined) segs.push({ type: 'fact', text: m[1] });
    else segs.push({ type: 'hot', text: m[2], reason: m[3] === '^' ? '' : m[3] });
    last = re.lastIndex;
  }
  if (last < src.length) segs.push({ type: 'text', text: src.slice(last) });
  return segs;
}

/** Groups = tokens with no whitespace between them, kept on one row. */
function groups(src: string): Tok[][] {
  const out: Tok[][] = [[]];
  parse(src).forEach((seg) => {
    if (seg.type === 'fact') {
      out[out.length - 1].push({ text: seg.text, type: 'fact' });
      return;
    }
    let first = true;
    seg.text.split(/(\s+)/).forEach((p) => {
      if (p === '') return;
      if (/^\s+$/.test(p)) {
        if (out[out.length - 1].length) out.push([]);
        return;
      }
      const caps = /^[A-Z]{2,}[.,!?]*$/.test(p);
      out[out.length - 1].push({ text: p, type: seg.type === 'hot' || caps ? 'hot' : 'text', reason: seg.type === 'hot' && first ? seg.reason : '', caps });
      first = false;
    });
  });
  return out.filter((g) => g.length);
}

export function mountCoolingBand(band: HTMLElement): () => void {
  const q = <T extends HTMLElement>(sel: string) => band.querySelector(sel) as T;
  const lineEl = q<HTMLDivElement>('.line');
  const calmEl = q<HTMLParagraphElement>('.calm');
  const calmWrap = q<HTMLDivElement>('.calmwrap');
  const calmLabel = q<HTMLSpanElement>('.calmlabel');
  const pool = q<HTMLDivElement>('.pool');
  const ghosts = q<HTMLDivElement>('.ghosts');
  const sr = q<HTMLParagraphElement>('.sr');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let run = 0;
  let hovering = false;
  let disposed = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  };
  const sleep = (ms: number) => new Promise<void>((r) => later(r, ms));
  async function wait(ms: number, token: number) {
    await sleep(ms);
    if (token !== run || disposed) throw new Error('stopped');
  }

  function build(L: (typeof LINES)[number]): Parts {
    lineEl.innerHTML = '';
    lineEl.classList.remove('out');
    lineEl.classList.add('notrans');
    const words: Word[] = [];
    const chars: HTMLSpanElement[] = [];
    groups(L.o).forEach((g, gi) => {
      if (gi) lineEl.appendChild(document.createTextNode(' '));
      const ge = document.createElement('span');
      ge.className = 'g';
      g.forEach((tok) => {
        const w = document.createElement('span') as Word;
        w.className = 'w ' + tok.type;
        const t = document.createElement('span');
        t.className = 't';
        [...curly(tok.text)].forEach((ch) => {
          const c = document.createElement('span');
          c.className = 'c';
          c.textContent = ch;
          c.dataset.u = ch;
          t.appendChild(c);
          chars.push(c);
        });
        w.appendChild(t);
        if (tok.type === 'fact') w.insertAdjacentHTML('beforeend', LOCK);
        if (tok.reason) {
          const r = document.createElement('span');
          r.className = 'reason';
          r.textContent = tok.reason;
          w.appendChild(r);
          w._reason = r;
        }
        w._tok = tok;
        w._t = t;
        ge.appendChild(w);
        words.push(w);
      });
      lineEl.appendChild(ge);
    });
    // Every word box is locked at its hot width, so cooling never moves a fact.
    words.forEach((w) => {
      w._hotW = w.getBoundingClientRect().width;
      w.style.width = w._hotW.toFixed(2) + 'px';
    });
    const hots = words.filter((w) => w._tok.type === 'hot');
    const lower = (w: Word, on: boolean) =>
      w.querySelectorAll<HTMLSpanElement>('.c').forEach((c) => (c.textContent = on ? (c.dataset.u ?? '').toLowerCase() : (c.dataset.u ?? '')));
    hots.forEach((w) => {
      w.classList.add('cooled');
      if (w._tok.caps) lower(w, true);
    });
    hots.forEach((w) => (w._coolW = w._t.getBoundingClientRect().width));
    hots.forEach((w) => {
      w.classList.remove('cooled');
      lower(w, false);
    });
    // Runs: consecutive hot words on one row; cooled words close up and the air gathers at the run's end.
    const base = lineEl.getBoundingClientRect();
    let runArr: Word[] | null = null;
    let prevTop: number | null = null;
    let prevHot = false;
    const runs: Word[][] = [];
    words.forEach((w) => {
      const top = Math.round(w.getBoundingClientRect().top - base.top);
      const isHot = w._tok.type === 'hot';
      if (isHot && prevHot && top === prevTop && runArr) runArr.push(w);
      else if (isHot) {
        runArr = [w];
        runs.push(runArr);
      }
      w._run = isHot ? runArr : null;
      prevTop = top;
      prevHot = isHot;
    });
    void lineEl.offsetWidth;
    lineEl.classList.remove('notrans');
    calmEl.innerHTML = '';
    calmWrap.classList.remove('out');
    calmLabel.classList.remove('on');
    const cws: HTMLSpanElement[] = [];
    groups(L.c).forEach((g, gi) => {
      if (gi) calmEl.appendChild(document.createTextNode(' '));
      const ge = document.createElement('span');
      ge.className = 'cw';
      g.forEach((tok) => {
        const s = document.createElement('span');
        if (tok.type === 'fact') s.className = 'cf';
        s.textContent = curly(tok.text);
        ge.appendChild(s);
      });
      calmEl.appendChild(ge);
      cws.push(ge);
    });
    sr.textContent = 'Original: ' + plain(L.o) + ' Calmer version: ' + plain(L.c);
    return { words, chars, cws, runs, hots };
  }

  function applyRun(r: Word[]) {
    let off = 0;
    r.forEach((w) => {
      w.style.transform = off ? `translateX(${(-off).toFixed(2)}px)` : '';
      const cur = w.classList.contains('cooled') && !w.classList.contains('reheat') ? w._coolW : w._hotW;
      off += Math.max(0, w._hotW - cur);
    });
  }

  function rows(words: Word[]) {
    const base = lineEl.getBoundingClientRect();
    const map = new Map<number, { top: number; bottom: number; left: number; right: number }>();
    words.forEach((w) => {
      const r = w.getBoundingClientRect();
      const k = Math.round(r.top - base.top);
      if (!map.has(k)) map.set(k, { top: r.top - base.top, bottom: r.bottom - base.top, left: r.left - base.left, right: r.right - base.left });
      const o = map.get(k)!;
      o.left = Math.min(o.left, r.left - base.left);
      o.right = Math.max(o.right, r.right - base.left);
      o.bottom = Math.max(o.bottom, r.bottom - base.top);
    });
    return [...map.values()].sort((a, b) => a.top - b.top);
  }

  function bindHover(parts: Parts) {
    parts.hots.forEach((w) => {
      const on = () => {
        if (!w.classList.contains('cooled') || w.classList.contains('reheat') || !w._run) return;
        w._run.forEach((x) => x.style.setProperty('--d', '.5s'));
        w.classList.add('reheat');
        w.querySelectorAll<HTMLSpanElement>('.c').forEach((c) => (c.textContent = c.dataset.u ?? ''));
        applyRun(w._run);
      };
      const off = () => {
        if (!w.classList.contains('reheat') || !w._run) return;
        w._run.forEach((x) => x.style.setProperty('--d', '.6s'));
        w.classList.remove('reheat');
        applyRun(w._run);
        if (w._tok.caps) {
          [...w.querySelectorAll<HTMLSpanElement>('.c')].forEach((c, i) =>
            later(() => {
              if (!w.classList.contains('reheat')) c.textContent = (c.dataset.u ?? '').toLowerCase();
            }, 120 + i * 45),
          );
        }
      };
      w.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && on());
      w.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && off());
      w.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse') (w.classList.contains('reheat') ? off : on)();
      });
    });
  }

  function settle(parts: Parts) {
    lineEl.classList.add('notrans');
    parts.chars.forEach((c) => c.classList.add('in'));
    parts.words.forEach((w) => {
      if (w._tok.type === 'fact') w.classList.add('lock');
      if (w._tok.type === 'hot') {
        w.classList.add('flag', 'cooled');
        if (w._tok.caps) w.querySelectorAll<HTMLSpanElement>('.c').forEach((c) => (c.textContent = (c.dataset.u ?? '').toLowerCase()));
      }
      w._reason?.classList.add('on');
    });
    parts.runs.forEach(applyRun);
    parts.cws.forEach((c) => c.classList.add('in'));
    calmLabel.classList.add('on');
    pool.style.setProperty('--heatlvl', '.25');
    void lineEl.offsetWidth;
    lineEl.classList.remove('notrans');
  }

  const GH: HTMLDivElement[] = [];
  let gi = 0;
  function setupGhosts() {
    ghosts.innerHTML = '';
    GH.length = 0;
    const n = innerWidth < 600 ? 4 : 5;
    for (let i = 0; i < n; i++) {
      const g = document.createElement('div');
      g.className = 'ghost';
      g.style.top = 6 + i * (88 / (n - 1)) + '%';
      g.style.transform = 'translate(-50%,-50%)';
      g.style.left = (i % 2 ? 38 : 62) + '%';
      ghosts.appendChild(g);
      GH.push(g);
    }
  }
  function pushGhost(L: (typeof LINES)[number]) {
    const g = GH[gi % GH.length];
    gi++;
    g.classList.remove('on');
    later(() => {
      g.textContent = plain(L.o) + '   ' + plain(L.o);
      g.classList.add('on');
    }, 500);
  }
  function seed() {
    [LINES[3], LINES[4], LINES[5], LINES[1], LINES[2]].forEach((L) => {
      const g = GH[gi % GH.length];
      gi++;
      if (!g) return;
      g.textContent = plain(L.o) + '   ' + plain(L.o);
      g.classList.add('on');
    });
  }

  async function play(idx: number, token: number, first: boolean) {
    const L = LINES[idx];
    const parts = build(L);
    bindHover(parts);
    if (reduce) {
      settle(parts);
      return;
    }
    pool.style.setProperty('--heatlvl', '1');
    const caret = document.createElement('span');
    caret.className = 'caret';
    const per = first ? 10 : 14;
    for (let i = 0; i < parts.chars.length; i++) {
      const c = parts.chars[i];
      c.classList.add('in');
      c.after(caret);
      if (i % 2 === 1) await wait(per * 2, token);
    }
    await wait(700, token);
    caret.remove();
    const rs = rows(parts.words);
    const sweeps: HTMLDivElement[] = [];
    rs.forEach((r, i) => {
      const s = document.createElement('div');
      s.className = 'sweep';
      s.style.left = r.left + 'px';
      s.style.width = r.right - r.left + 'px';
      s.style.top = r.bottom + 2 + 'px';
      lineEl.appendChild(s);
      sweeps.push(s);
      later(() => s.classList.add('go'), 20 + i * 230);
    });
    const lineBox = lineEl.getBoundingClientRect();
    parts.words.forEach((w) => {
      const r = w.getBoundingClientRect();
      const ri = Math.max(0, rs.findIndex((x) => Math.abs(x.top - (r.top - lineBox.top)) < 4));
      const row = rs[ri];
      const frac = (r.left - lineBox.left - row.left) / Math.max(1, row.right - row.left);
      const t = 20 + ri * 230 + frac * 420;
      if (w._tok.type === 'fact') later(() => token === run && w.classList.add('lock'), t);
      if (w._tok.type === 'hot') later(() => token === run && w.classList.add('flag'), t);
    });
    await wait(260 + rs.length * 230 + 220, token);
    sweeps.forEach((s) => s.classList.add('off'));
    pool.style.setProperty('--heatlvl', '.25');
    parts.runs.forEach((runArr, ri) => {
      later(() => {
        if (token !== run) return;
        runArr.forEach((w) => {
          w.style.setProperty('--d', '1.15s');
          w.classList.add('cooled');
          if (w._tok.caps) {
            [...w.querySelectorAll<HTMLSpanElement>('.c')].forEach((c, j) =>
              later(() => {
                if (token === run && !w.classList.contains('reheat')) c.textContent = (c.dataset.u ?? '').toLowerCase();
              }, 240 + j * 70),
            );
          }
          if (w._reason) later(() => w._reason?.classList.add('on'), 380);
        });
        applyRun(runArr);
      }, ri * 120);
    });
    await wait(parts.runs.length * 120 + 1100, token);
    calmLabel.classList.add('on');
    parts.cws.forEach((c, i) => later(() => token === run && c.classList.add('in'), 120 + i * 42));
    await wait(160 + parts.cws.length * 42 + 700, token);
    await wait(2700, token);
    while (hovering) await wait(250, token);
    lineEl.classList.add('out');
    calmWrap.classList.add('out');
    pushGhost(L);
    await wait(560, token);
  }

  async function loop() {
    const token = ++run;
    let i = 0;
    let first = true;
    try {
      if (reduce) {
        await play(0, token, true);
        return;
      }
      for (;;) {
        await play(i, token, first);
        first = false;
        i = (i + 1) % LINES.length;
      }
    } catch {
      // stopped: a newer run or unmount
    }
  }

  const enter = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') hovering = true;
  };
  const leave = () => (hovering = false);
  band.addEventListener('pointerenter', enter);
  band.addEventListener('pointerleave', leave);

  let started = false;
  let lastW = innerWidth;
  let rz: ReturnType<typeof setTimeout> | undefined;
  const restart = () => {
    if (disposed) return;
    setupGhosts();
    seed();
    void loop();
  };
  const onResize = () => {
    if (Math.abs(innerWidth - lastW) < 40) return;
    lastW = innerWidth;
    clearTimeout(rz);
    rz = setTimeout(restart, 250);
  };
  addEventListener('resize', onResize);
  const onFonts = () => started && restart();
  const fontsReady = document.fonts?.load
    ? Promise.all([document.fonts.load('700 48px "Instrument Sans"', 'You ALWAYS do this'), document.fonts.load('400 48px "Instrument Sans"', 'Leo has to be')]).catch(() => undefined)
    : Promise.resolve();
  void Promise.race([fontsReady, sleep(4000)]).then(() => {
    started = true;
    restart();
  });
  document.fonts?.addEventListener('loadingdone', onFonts);

  return () => {
    disposed = true;
    run++;
    timers.forEach(clearTimeout);
    timers.clear();
    clearTimeout(rz);
    removeEventListener('resize', onResize);
    document.fonts?.removeEventListener('loadingdone', onFonts);
    band.removeEventListener('pointerenter', enter);
    band.removeEventListener('pointerleave', leave);
  };
}
