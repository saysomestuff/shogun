/* Shogun bot. Uses only information a real player would have:
   its own cards, face-up cards, the discard pile and card counts.
   It samples possible hidden cards ("determinization") and picks the action with the best average outcome. */
(function (root) {
  'use strict';
  const S = (typeof module !== 'undefined' && module.exports) ? require('./engine.js') : root.Shogun;

  const LEVELS = {
    easy:   { n: 1,  noise: 130, refs: 8,  handW: 3 },
    normal: { n: 10, noise: 6,   refs: 24, handW: 3 },
    hard:   { n: 24, noise: 1.5, refs: 40, handW: 3 }
  };

  function unknownPool(st, me) {
    const known = new Set(), P = st.players;
    P[me].hand.forEach(c => known.add(c.id));
    P[me].terr.forEach(t => t.forEach(c => known.add(c.id)));
    st.discard.forEach(c => known.add(c.id));
    P[1 - me].terr.forEach(t => t.forEach(c => { if (c.up) known.add(c.id); }));
    return S.makeDeck().filter(c => !known.has(c.id));
  }

  function determinize(st, me, pool) {
    const s = S.clone(st), o = 1 - me;
    const pl = S.shuffle(pool.map(S.cc));
    for (const t of s.players[o].terr) for (let k = 0; k < t.length; k++) if (!t[k].up) t[k] = pl.pop();
    s.players[o].hand = s.players[o].hand.map(() => pl.pop());
    s.deck = pl;
    s.phase = 'play'; s.turn = me; s.turnCount = 0;
    return s;
  }

  function mkRefs(pool, n) {
    const refs = [];
    for (let k = 0; k < n; k++) {
      const x = S.rand();
      const size = x < 0.45 ? 1 : x < 0.75 ? 2 : x < 0.95 ? 3 : 4;
      const a = [];
      const idx = new Set();
      while (a.length < Math.min(size, pool.length)) {
        const i = Math.floor(S.rand() * pool.length);
        if (!idx.has(i)) { idx.add(i); a.push(pool[i]); }
      }
      refs.push(a);
    }
    return refs;
  }

  function strength(army, ctx) {
    const key = army.map(c => c.r).sort((a, b) => a - b).join(',');
    let v = ctx.cache.get(key);
    if (v !== undefined) return v;
    let w = 0;
    for (const r of ctx.refs) { const x = S.compare(army, r).res; w += x > 0 ? 1 : x === 0 ? 0.5 : 0; }
    v = w / ctx.refs.length;
    ctx.cache.set(key, v);
    return v;
  }

  function handValue(c) { return c.r === 14 ? 12 : c.r >= 11 ? 6 : 2 + c.r * 0.2; }

  function evalState(s, ctx) {
    const me = ctx.me, o = 1 - me, P = s.players;
    const mine = P[me].terr.filter(t => t.length), theirs = P[o].terr.filter(t => t.length);
    if (!mine.length && !theirs.length) return 0;
    if (!theirs.length) return 10000;
    if (!mine.length) return -10000;
    let sc = 100 * (mine.length - theirs.length);
    for (const t of mine) sc += 40 * strength(t, ctx);
    for (const t of theirs) sc -= 40 * strength(t, ctx);
    sc += ctx.handW * (P[me].hand.length - P[o].hand.length);
    for (const c of P[me].hand) sc += handValue(c) * 0.5;
    return sc;
  }

  // The opponent gets one reply: its best attack (or doing nothing).
  function afterReply(s, ctx) {
    let worst = evalState(s, ctx);
    if (s.phase === 'over') return worst;
    const o = 1 - ctx.me;
    for (let i = 0; i < 4; i++) {
      if (!S.canAttack(s, o, i)) continue;
      const t = S.clone(s); t.phase = 'play'; t.turn = o; t.turnCount = 0;
      S.apply(t, o, { t: 'attack', from: i });
      const v = evalState(t, ctx);
      if (v < worst) worst = v;
    }
    return worst;
  }

  function candidates(st, me) {
    const pl = st.players[me], op = st.players[1 - me], out = [];
    if (S.canDraw(st)) out.push({ t: 'draw' });
    const seen = new Set(), uniq = [];
    for (const c of pl.hand) if (!seen.has(c.r)) { seen.add(c.r); uniq.push(c); }
    for (let i = 0; i < 4; i++) {
      if (pl.terr[i].length) {
        for (const c of uniq) out.push({ t: 'reinforce', card: c.id, terr: i });
        if (S.canAttack(st, me, i)) out.push({ t: 'attack', from: i });
        const sr = new Set();
        pl.terr[i].forEach((c, k) => {
          if (sr.has(c.r)) return; sr.add(c.r);
          for (const to of [i - 1, i + 1]) if (to >= 0 && to < 4) out.push({ t: 'move', from: i, idx: k, to });
        });
      }
      let hiddenDone = false;
      op.terr[i].forEach((c, k) => {
        if (!c.up) { if (hiddenDone) return; hiddenDone = true; }
        for (const u of uniq) out.push({ t: 'ranged', card: u.id, terr: i, idx: k });
      });
    }
    return out;
  }

  function chooseAction(st, me, level) {
    const cfg = LEVELS[level] || LEVELS.normal;
    const pool = unknownPool(st, me);
    const ctx = { me, refs: mkRefs(pool, cfg.refs), cache: new Map(), handW: cfg.handW };
    const cands = candidates(st, me);
    const worlds = [];
    for (let k = 0; k < cfg.n; k++) worlds.push(determinize(st, me, pool));
    let best = null, bs = -Infinity;
    for (const a of cands) {
      let tot = 0, ok = true;
      for (const w of worlds) {
        const s = S.clone(w);
        try { S.apply(s, me, a); } catch (e) { ok = false; break; }
        tot += afterReply(s, ctx);
      }
      if (!ok) continue;
      const sc = tot / worlds.length + (S.rand() * 2 - 1) * cfg.noise;
      if (sc > bs) { bs = sc; best = a; }
    }
    return best;
  }

  function chooseSetup(st, me) {
    const pl = st.players[me];
    const hand = pl.hand.slice().sort((a, b) => b.r - a.r);
    const placed = pl.terr.filter(t => t.length).length;
    const card = hand[Math.min(placed * 2, hand.length - 1)];
    const empty = [0, 1, 2, 3].filter(i => !pl.terr[i].length);
    return { card: card.id, slot: empty[Math.floor(S.rand() * empty.length)] };
  }

  const API = { LEVELS, chooseAction, chooseSetup };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.ShogunBot = API;
})(typeof window !== 'undefined' ? window : globalThis);
