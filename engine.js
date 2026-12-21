/* Shogun rules engine. Player 0 = human, player 1 = bot.
   Territory index t (0..3) of a player faces territory 3-t of the opponent. */
(function (root) {
  'use strict';
  const SYM = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const LBL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const MAX_TURNS = 300; // total turns before a stalemate is declared
  let rng = Math.random;
  function setRng(f) { rng = f; }
  function rand() { return rng(); }
  function rl(r) { return LBL[r] || String(r); }
  function cname(c) { return rl(c.r) + SYM[c.s]; }
  function cc(c) { return { id: c.id, r: c.r, s: c.s, up: !!c.up }; }

  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function makeDeck() {
    const d = []; let id = 0;
    for (const s of ['S', 'H', 'D', 'C']) for (let r = 2; r <= 14; r++) d.push({ id: id++, r, s, up: false });
    return d;
  }
  function clone(st) {
    return {
      deck: st.deck.map(cc), discard: st.discard.map(cc),
      players: st.players.map(p => ({ hand: p.hand.map(cc), terr: p.terr.map(t => t.map(cc)) })),
      phase: st.phase, turn: st.turn, winner: st.winner, turnCount: st.turnCount,
      placed: st.placed, setupNext: st.setupNext, stalemate: !!st.stalemate
    };
  }

  function newGame(starter) {
    const st = {
      deck: shuffle(makeDeck()), discard: [],
      players: [{ hand: [], terr: [[], [], [], []] }, { hand: [], terr: [[], [], [], []] }],
      phase: 'setup', placed: 0, setupNext: starter, turn: null, winner: null, turnCount: 0, stalemate: false
    };
    for (let i = 0; i < 9; i++) { st.players[0].hand.push(st.deck.pop()); st.players[1].hand.push(st.deck.pop()); }
    return st;
  }

  function placeSetup(st, p, cardId, slot) {
    if (st.phase !== 'setup' || st.setupNext !== p) throw new Error('Not your turn to place');
    const pl = st.players[p];
    const k = pl.hand.findIndex(c => c.id === cardId);
    if (k < 0) throw new Error('Card not in hand');
    if (!pl.terr[slot] || pl.terr[slot].length) throw new Error('That territory is taken');
    const c = pl.hand.splice(k, 1)[0]; c.up = false;
    pl.terr[slot].push(c);
    st.placed++;
    st.setupNext = 1 - p;
    if (st.placed === 8) { st.phase = 'play'; st.turn = p; } // whoever placed last goes first
  }

  /* ---------- battle ---------- */
  function analyze(army) {
    let aces = 0, num = 0, sum = 0; const cmd = [];
    for (const c of army) {
      if (c.r === 14) aces++;
      else if (c.r >= 11) cmd.push(c.r);
      else { num++; sum += c.r; }
    }
    cmd.sort((a, b) => b - a);
    return { aces, cmd, num, sum };
  }
  // res: 1 = first army wins, -1 = second wins, 0 = tie
  function compare(a, d) {
    const A = analyze(a), D = analyze(d);
    if (A.aces !== D.aces) {
      const res = A.aces > D.aces ? 1 : -1;
      return { res, reason: 'more aces (' + Math.max(A.aces, D.aces) + ' vs ' + Math.min(A.aces, D.aces) + ')' };
    }
    if ((A.num > 0) !== (D.num > 0)) {
      return { res: A.num > 0 ? 1 : -1, reason: 'it has numeral cards and the other army has none' };
    }
    if (A.cmd.length !== D.cmd.length) {
      const res = A.cmd.length > D.cmd.length ? 1 : -1;
      return { res, reason: 'more commanders (' + Math.max(A.cmd.length, D.cmd.length) + ' vs ' + Math.min(A.cmd.length, D.cmd.length) + ')' };
    }
    for (let i = 0; i < A.cmd.length; i++) {
      if (A.cmd[i] !== D.cmd[i]) {
        const res = A.cmd[i] > D.cmd[i] ? 1 : -1;
        return { res, reason: 'higher commander (' + rl(Math.max(A.cmd[i], D.cmd[i])) + ' beats ' + rl(Math.min(A.cmd[i], D.cmd[i])) + ')' };
      }
    }
    if (A.sum !== D.sum) {
      const res = A.sum > D.sum ? 1 : -1;
      return { res, reason: 'higher numeral total (' + Math.max(A.sum, D.sum) + ' vs ' + Math.min(A.sum, D.sum) + ')' };
    }
    return { res: 0, reason: 'the armies are exactly matched' };
  }

  function canDraw(st) { return st.deck.length + st.discard.length > 0; }
  function canAttack(st, p, i) { return st.players[p].terr[i].length > 0 && st.players[1 - p].terr[3 - i].length > 0; }
  function armyCount(st, p) { return st.players[p].terr.filter(t => t.length).length; }
  function lowest(cards) { let m = cards[0]; for (const c of cards) if (c.r < m.r) m = c; return m; }
  function discardCards(st, cards) { for (const c of cards) { c.up = false; st.discard.push(c); } }

  function battle(st, p, i) {
    const q = 1 - p, j = 3 - i;
    const a = st.players[p].terr[i], d = st.players[q].terr[j];
    a.forEach(c => { c.up = true; }); d.forEach(c => { c.up = true; });
    const aSnap = a.map(cc), dSnap = d.map(cc);
    const cmp = compare(a, d);
    let result, surv = null;
    if (cmp.res === 0) {
      result = 'tie';
      discardCards(st, a.concat(d));
      st.players[p].terr[i] = []; st.players[q].terr[j] = [];
    } else {
      const all = a.concat(d);
      surv = lowest(all);
      discardCards(st, all.filter(c => c !== surv));
      surv.up = true;
      if (cmp.res > 0) { result = 'attacker'; st.players[p].terr[i] = [surv]; st.players[q].terr[j] = []; }
      else { result = 'defender'; st.players[q].terr[j] = [surv]; st.players[p].terr[i] = []; }
    }
    return { type: 'battle', p, from: i, defTerr: j, aCards: aSnap, dCards: dSnap, result, reason: cmp.reason, survivor: surv ? cc(surv) : null };
  }

  /* ---------- actions ---------- */
  function apply(st, p, a) {
    if (st.phase !== 'play') throw new Error('Game is not in play');
    if (st.turn !== p) throw new Error('Not your turn');
    const pl = st.players[p], q = 1 - p, opp = st.players[q];
    let ev;
    switch (a.t) {
      case 'reinforce': {
        const k = pl.hand.findIndex(c => c.id === a.card);
        if (k < 0) throw new Error('Card not in hand');
        if (!pl.terr[a.terr] || !pl.terr[a.terr].length) throw new Error('You can only reinforce an existing army');
        const c = pl.hand.splice(k, 1)[0]; c.up = false;
        pl.terr[a.terr].push(c);
        ev = { type: 'reinforce', p, terr: a.terr, size: pl.terr[a.terr].length, card: cc(c) };
        break;
      }
      case 'attack': {
        if (!canAttack(st, p, a.from)) throw new Error('There is no army to attack there');
        ev = battle(st, p, a.from);
        break;
      }
      case 'ranged': {
        const k = pl.hand.findIndex(c => c.id === a.card);
        if (k < 0) throw new Error('Card not in hand');
        const tgt = opp.terr[a.terr] && opp.terr[a.terr][a.idx];
        if (!tgt) throw new Error('No such target');
        const disc = pl.hand.splice(k, 1)[0];
        const destroyed = tgt.r <= disc.r;
        const tsnap = cc(tgt), dsnap = cc(disc);
        if (destroyed) { opp.terr[a.terr].splice(a.idx, 1); discardCards(st, [tgt]); } else tgt.up = true;
        discardCards(st, [disc]);
        ev = { type: 'ranged', p, disc: dsnap, target: tsnap, terr: a.terr, idx: a.idx, destroyed };
        break;
      }
      case 'move': {
        const src = pl.terr[a.from];
        if (!src || !src[a.idx]) throw new Error('No such card');
        if (a.to < 0 || a.to > 3 || Math.abs(a.from - a.to) !== 1) throw new Error('Cards can only move to an adjacent territory');
        const c = src.splice(a.idx, 1)[0];
        const merged = pl.terr[a.to].length > 0;
        pl.terr[a.to].push(c);
        ev = { type: 'move', p, from: a.from, to: a.to, card: cc(c), merged };
        break;
      }
      case 'draw': {
        if (!canDraw(st)) throw new Error('No cards left to draw');
        if (!st.deck.length) { st.deck = shuffle(st.discard.map(cc)); st.discard = []; }
        const c = st.deck.pop();
        pl.hand.push(c);
        ev = { type: 'draw', p, card: cc(c) };
        break;
      }
      default: throw new Error('Unknown action');
    }
    const alive = [armyCount(st, 0) > 0, armyCount(st, 1) > 0];
    if (!alive[0] || !alive[1]) {
      st.phase = 'over';
      st.winner = (!alive[0] && !alive[1]) ? 'draw' : (alive[0] ? 0 : 1);
    } else {
      st.turn = q; st.turnCount++;
      if (st.turnCount >= MAX_TURNS) { st.phase = 'over'; st.winner = 'draw'; st.stalemate = true; }
    }
    return ev;
  }

  function checkInvariant(st) {
    const ids = [];
    st.deck.forEach(c => ids.push(c.id)); st.discard.forEach(c => ids.push(c.id));
    st.players.forEach(p => { p.hand.forEach(c => ids.push(c.id)); p.terr.forEach(t => t.forEach(c => ids.push(c.id))); });
    if (ids.length !== 52 || new Set(ids).size !== 52) throw new Error('Card conservation broken: ' + ids.length);
  }

  const API = { SYM, LBL, MAX_TURNS, setRng, rand, rl, cname, cc, shuffle, makeDeck, clone, newGame, placeSetup,
    analyze, compare, canDraw, canAttack, armyCount, apply, checkInvariant };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.Shogun = API;
})(typeof window !== 'undefined' ? window : globalThis);
