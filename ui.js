(function () {
  'use strict';
  const S = window.Shogun, B = window.ShogunBot;
  const $ = id => document.getElementById(id);
  const SYM = S.SYM;

  let G = null;              // engine state
  let ui = { card: null, sel: null, slot: null }; // card = hand card id; sel = {t,k} own stack card
  let log = [];
  let busy = false;          // true while the bot moves or an overlay is open
  let timers = [];

  /* ---------- helpers ---------- */
  const colMine = t => t + 1;       // my territory t sits in screen column t+1
  const colOpp = t => 4 - t;        // opponent territory t sits in screen column 4-t
  const colOf = (owner, t) => owner === 0 ? colMine(t) : colOpp(t);
  const who = p => p === 0 ? 'You' : 'Bot';
  function sortedHand(h) { return h.slice().sort((a, b) => b.r - a.r || a.s.localeCompare(b.s)); }
  function cardTxt(c) { return S.rl(c.r) + SYM[c.s]; }
  function later(fn, ms) { const t = setTimeout(fn, ms); timers.push(t); return t; }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2200); }
  function addLog(s) { log.unshift(s); if (log.length > 30) log.pop(); }

  function cardHTML(c, o) {
    o = o || {};
    const style = o.k !== undefined ? `style="--k:${o.k};z-index:${o.z}"` : '';
    const data = o.data || '';
    if (o.back) return `<div class="card back ${o.cls || ''}" ${style} ${data}></div>`;
    const red = c.s === 'H' || c.s === 'D';
    return `<div class="card face ${red ? 'red' : ''} ${o.veil ? 'veil' : ''} ${o.cls || ''}" ${style} ${data}>` +
      `<span class="tl">${S.rl(c.r)}<br>${SYM[c.s]}</span><span class="ctr">${SYM[c.s]}</span>${o.veil ? '<span class="eye">hidden</span>' : ''}</div>`;
  }
  function armyHTML(cards) { return `<div class="cards">${cards.map(c => cardHTML(c)).join('')}</div>`; }

  /* ---------- rendering ---------- */
  function myTurn() { return G && G.phase === 'play' && G.turn === 0 && !busy; }
  function setupTurn() { return G && G.phase === 'setup' && G.setupNext === 0 && !busy; }

  function terrHTML(owner, t) {
    const cards = G.players[owner].terr[t];
    const n = cards.length;
    let cls = 'terr', inner;
    const canTargetTerr = (() => {
      if (setupTurn()) return owner === 0 && n === 0;
      if (!myTurn() || owner !== 0) return false;
      if (ui.card != null) return n > 0;                       // reinforce
      if (ui.sel) return Math.abs(ui.sel.t - t) === 1;         // move
      return false;
    })();
    if (canTargetTerr) cls += ' tgt';
    if (setupTurn() && owner === 0 && ui.slot === t && n === 0) cls += ' pick';
    if (myTurn() && ui.sel && owner === 1 && t === 3 - ui.sel.t && n > 0) cls += ' tgt'; // attack target
    if (!n) {
      inner = `<div class="slot">${owner === 0 ? colMine(t) : ''}</div>`;
    } else {
      const h = `calc(var(--cw)*1.4 + ${n - 1} * var(--cw)*.36)`;
      inner = `<div class="stack" style="height:${h}">` + cards.map((c, k) => {
        const z = owner === 0 ? k + 1 : n - k;
        const hidden = !c.up;
        let o = { k, z, data: `data-o="${owner}" data-k="${k}"` };
        let extra = '';
        if (myTurn() && ui.card != null && owner === 1) extra += ' tgtc';
        if (owner === 0 && ui.sel && ui.sel.t === t && ui.sel.k === k) extra += ' sel';
        o.cls = extra;
        if (owner === 1) return hidden ? cardHTML(c, Object.assign({ back: true }, o)) : cardHTML(c, o);
        return cardHTML(c, Object.assign({ veil: hidden }, o));
      }).join('') + '</div>';
    }
    return `<div class="${cls}" data-o="${owner}" data-t="${t}">${inner}</div>`;
  }

  function render() {
    // rows: screen column c shows my terr c and opp terr 3-c
    $('meRow').innerHTML = [0, 1, 2, 3].map(t => terrHTML(0, t)).join('');
    $('oppRow').innerHTML = [0, 1, 2, 3].map(c => terrHTML(1, 3 - c)).join('');
    const hand = sortedHand(G.players[0].hand);
    $('hand').innerHTML = hand.map(c => cardHTML(c, { cls: ui.card === c.id ? 'sel' : '', data: `data-h="${c.id}"` })).join('') ||
      '<span style="color:var(--mut);font-size:13px;align-self:center">Your hand is empty. Draw a card.</span>';
    $('botInfo').textContent = `${G.players[1].hand.length} cards in hand`;
    $('meInfo').textContent = `${G.players[0].hand.length} cards in hand`;
    $('deckInfo').textContent = `Deck ${G.deck.length} · Discard ${G.discard.length}`;
    $('turnInfo').textContent = G.phase === 'play' ? `Turn ${G.turnCount + 1}` : '';
    $('log').innerHTML = log.map(s => `<div>${s}</div>`).join('');
    const canAtk = myTurn() && ui.sel && S.canAttack(G, 0, ui.sel.t);
    $('bAttack').disabled = !canAtk;
    $('bAttack').textContent = canAtk ? `Attack from column ${colMine(ui.sel.t)}` : 'Attack';
    $('bDraw').disabled = !(myTurn() && S.canDraw(G));
    $('bCancel').disabled = !(ui.card != null || ui.sel || ui.slot != null);
    $('status').innerHTML = statusText();
    try { window.claude?.hot?.snapshot?.(() => ({ G, log, level: $('level').value })); } catch (e) {}
  }

  function statusText() {
    if (!G) return '';
    if (G.phase === 'setup') {
      if (G.setupNext === 0) return `<b>Set-up:</b> pick a card from your hand, then tap an empty slot to place it face-down. (${4 - G.players[0].terr.filter(t => t.length).length} to go)`.replace('pick a card from your hand, then tap an empty slot to place it face-down.', 'choose a card and an empty slot (in either order) to place it face-down.');
      return '<b>Set-up:</b> the bot is placing a card…';
    }
    if (G.phase === 'over') return '<b>Game over.</b>';
    if (G.turn === 1 || busy) return 'Bot\'s turn…';
    if (ui.card != null) return '<b>Card selected.</b> Tap one of <b>your armies</b> to reinforce, or tap a <b>bot card</b> to snipe it with a ranged attack (the card is discarded).';
    if (ui.sel) {
      const c = G.players[0].terr[ui.sel.t][ui.sel.k];
      const atk = S.canAttack(G, 0, ui.sel.t) ? ' Tap the highlighted bot army (or Attack) to attack,' : '';
      return `<b>${c ? cardTxt(c) : 'Card'} selected</b> in column ${colMine(ui.sel.t)}.${atk} or tap an adjacent column to move this card there.`;
    }
    return '<b>Your turn.</b> Do one thing: tap a hand card (reinforce / ranged), tap a card in your army (attack / move), or draw.';
  }

  /* ---------- overlay ---------- */
  function showOverlay(html, onClose, noClose) {
    $('ovBox').innerHTML = html;
    $('overlay').hidden = false;
    busy = true;
    const b = $('ovBox').querySelector('[data-close]');
    if (b) b.onclick = () => { $('overlay').hidden = true; busy = false; onClose && onClose(); };
  }
  function closeOverlay() { $('overlay').hidden = true; }

  function battleOverlay(ev, cont) {
    const me = ev.p === 0;
    const aName = me ? 'Your army' : 'Bot\'s army', dName = me ? 'Bot\'s army' : 'Your army';
    const aCol = colOf(ev.p, ev.from), dCol = colOf(1 - ev.p, ev.defTerr);
    let res, cls;
    if (ev.result === 'tie') { res = 'Tie. Both armies are discarded.'; cls = ''; }
    else {
      const winnerP = ev.result === 'attacker' ? ev.p : 1 - ev.p;
      cls = winnerP === 0 ? 'win' : 'lose';
      res = (winnerP === 0 ? 'You win the battle' : 'Bot wins the battle') + ' — ' + ev.reason + '.';
    }
    const surv = ev.survivor ? `<p>${cardTxt(ev.survivor)} survives and stands face-up in column ${ev.result === 'attacker' ? colOf(ev.p, ev.from) : colOf(1 - ev.p, ev.defTerr)}.</p>` : '';
    showOverlay(`<h2>⚔ Battle in column ${aCol}</h2>
      <div class="armies">
        <div class="army ${ev.result === 'attacker' ? 'won' : ''}"><div class="lbl">${aName} (attacker)</div>${armyHTML(ev.aCards)}</div>
        <div class="army ${ev.result === 'defender' ? 'won' : ''}"><div class="lbl">${dName} (defender)</div>${armyHTML(ev.dCards)}</div>
      </div><div class="res ${cls}">${res}</div>${surv}
      <div class="btnrow"><button class="primary" data-close>Continue</button></div>`, cont);
  }

  function rangedOverlay(ev, cont) {
    const me = ev.p === 0;
    const col = colOf(1 - ev.p, ev.terr);
    const out = ev.destroyed ? 'The target is destroyed.' : 'The target survives, but is now face-up.';
    showOverlay(`<h2>🏹 Ranged attack</h2>
      <p>${me ? 'You discard' : 'The bot discards'} <b>${cardTxt(ev.disc)}</b> against ${me ? 'the bot\'s' : 'your'} card in column ${col}:</p>
      <div class="armies"><div class="army"><div class="lbl">Discarded</div>${armyHTML([ev.disc])}</div><div class="army ${ev.destroyed ? '' : 'won'}"><div class="lbl">Target</div>${armyHTML([ev.target])}</div></div>
      <div class="res ${ev.destroyed ? (me ? 'win' : 'lose') : (me ? 'lose' : 'win')}">${out}</div>
      <div class="btnrow"><button class="primary" data-close>Continue</button></div>`, cont);
  }

  /* ---------- game flow ---------- */
  function describe(ev) {
    const p = ev.p, a = who(p);
    switch (ev.type) {
      case 'reinforce': return p === 0 ? `You reinforced column ${colMine(ev.terr)} with ${cardTxt(ev.card)}.` : `Bot reinforced its army in column ${colOpp(ev.terr)} (now ${ev.size} cards).`;
      case 'draw': return `${a} drew a card.`;
      case 'move': return p === 0 ? `You moved ${cardTxt(ev.card)} from column ${colMine(ev.from)} to ${colMine(ev.to)}.` : `Bot moved a card from column ${colOpp(ev.from)} to ${colOpp(ev.to)}.`;
      case 'battle': {
        if (ev.result === 'tie') return `Battle in column ${colOf(ev.p, ev.from)}: tie, both armies lost.`;
        const w = ev.result === 'attacker' ? ev.p : 1 - ev.p;
        return `Battle in column ${colOf(ev.p, ev.from)}: ${who(w)} won (${ev.reason}).`;
      }
      case 'ranged': return `${a} discarded ${cardTxt(ev.disc)} against ${cardTxt(ev.target)} in column ${colOf(1 - p, ev.terr)}: ${ev.destroyed ? 'destroyed' : 'it survived'}.`;
    }
    return '';
  }

  function handleEvent(ev) {
    addLog(describe(ev));
    render();
    const cont = () => afterEvent();
    if (ev.type === 'battle') battleOverlay(ev, cont);
    else if (ev.type === 'ranged') rangedOverlay(ev, cont);
    else afterEvent();
  }

  function afterEvent() {
    busy = false;
    if (G.phase === 'over') { render(); endOverlay(); return; }
    render();
    if (G.turn === 1) botTurn();
  }

  function endOverlay() {
    let title, msg;
    if (G.winner === 0) { title = '🏆 Victory!'; msg = 'The bot has no armies left. You are the Shogun.'; }
    else if (G.winner === 1) { title = 'Defeat'; msg = 'You have no armies left. The bot wins.'; }
    else if (G.stalemate) { title = 'Stalemate'; msg = 'Neither side could finish the other off within ' + S.MAX_TURNS + ' turns. Draw.'; }
    else { title = 'Draw'; msg = 'Both of your last armies were destroyed together.'; }
    showOverlay(`<h2>${title}</h2><p>${msg}</p><div class="btnrow"><button data-close>Close</button><button class="primary" id="again">Play again</button></div>`, null);
    $('again').onclick = () => { closeOverlay(); newGame(); };
  }

  function humanAct(a) {
    if (!myTurn()) return;
    let ev;
    try { ev = S.apply(G, 0, a); } catch (e) { toast(e.message); return; }
    ui = { card: null, sel: null, slot: null };
    handleEvent(ev);
  }

  function botTurn() {
    busy = true;
    render();
    later(() => {
      let a = null, ev;
      try { a = B.chooseAction(G, 1, $('level').value); } catch (e) { console.error(e); }
      try {
        if (!a) a = S.canDraw(G) ? { t: 'draw' } : null;
        ev = S.apply(G, 1, a);
      } catch (e) {
        console.error(e);
        for (let i = 0; i < 4 && !ev; i++) if (S.canAttack(G, 1, i)) ev = S.apply(G, 1, { t: 'attack', from: i });
      }
      busy = false;
      if (ev) handleEvent(ev);
    }, 650);
  }

  function botSetup() {
    if (!G || G.phase !== 'setup' || G.setupNext !== 1) { if (G && G.phase === 'play' && G.turn === 1) botTurn(); return; }
    busy = true; render();
    later(() => {
      const m = B.chooseSetup(G, 1);
      S.placeSetup(G, 1, m.card, m.slot);
      busy = false;
      render();
      if (G.phase === 'play') { addLog(`All armies placed. ${who(G.turn)} ${G.turn === 0 ? 'go' : 'goes'} first.`); render(); if (G.turn === 1) botTurn(); }
      else botSetup();
    }, 500);
  }

  function newGame() {
    clearTimers(); closeOverlay(); busy = false;
    ui = { card: null, sel: null, slot: null }; log = [];
    const starter = Math.random() < 0.5 ? 0 : 1;
    G = S.newGame(starter);
    addLog(starter === 0 ? 'New game. You place first.' : 'New game. The bot places first.');
    render();
    botSetup();
  }

  /* ---------- input ---------- */
  $('hand').addEventListener('click', e => {
    const el = e.target.closest('[data-h]');
    if (!el || !G) return;
    if (!(myTurn() || setupTurn())) return;
    const id = +el.dataset.h;
    if (setupTurn() && ui.slot != null) { placeSetupCard(id, ui.slot); return; }
    ui.card = ui.card === id ? null : id; ui.sel = null;
    render();
  });

  function placeSetupCard(id, t) {
    ui.card = null; ui.slot = null;
    try { S.placeSetup(G, 0, id, t); } catch (err) { toast(err.message); render(); return; }
    render();
    if (G.phase === 'play') { addLog(`All armies placed. ${who(G.turn)} ${G.turn === 0 ? 'go' : 'goes'} first.`); render(); if (G.turn === 1) botTurn(); }
    else botSetup();
  }

  function boardClick(e) {
    if (!G || G.phase === 'over') return;
    const terr = e.target.closest('.terr');
    if (!terr) return;
    const o = +terr.dataset.o, t = +terr.dataset.t;
    const cardEl = e.target.closest('.card[data-k]');
    const k = cardEl ? +cardEl.dataset.k : null;

    if (setupTurn()) {
      if (o !== 0) return;
      if (G.players[0].terr[t].length) { toast('That slot is taken'); return; }
      if (ui.card == null) { ui.slot = ui.slot === t ? null : t; render(); return; }
      placeSetupCard(ui.card, t);
      return;
    }
    if (!myTurn()) return;

    if (o === 0) {
      if (ui.card != null) {
        if (!G.players[0].terr[t].length) { toast('You can only reinforce an existing army'); return; }
        humanAct({ t: 'reinforce', card: ui.card, terr: t }); return;
      }
      if (ui.sel && Math.abs(ui.sel.t - t) === 1) {
        humanAct({ t: 'move', from: ui.sel.t, idx: ui.sel.k, to: t }); return;
      }
      if (k !== null) {
        ui.sel = (ui.sel && ui.sel.t === t && ui.sel.k === k) ? null : { t, k };
        render();
      }
      return;
    }
    // opponent's territory
    if (ui.card != null) {
      if (k === null) return;
      humanAct({ t: 'ranged', card: ui.card, terr: t, idx: k }); return;
    }
    if (ui.sel && t === 3 - ui.sel.t && G.players[1].terr[t].length) {
      humanAct({ t: 'attack', from: ui.sel.t }); return;
    }
    if (ui.sel) toast('Attacks go straight across: pick the army directly opposite');
    else toast('Pick a hand card first to snipe, or one of your own cards to attack');
  }
  $('oppRow').addEventListener('click', boardClick);
  $('meRow').addEventListener('click', boardClick);

  $('bAttack').onclick = () => { if (myTurn() && ui.sel && S.canAttack(G, 0, ui.sel.t)) humanAct({ t: 'attack', from: ui.sel.t }); };
  $('bDraw').onclick = () => humanAct({ t: 'draw' });
  $('bCancel').onclick = () => { ui = { card: null, sel: null, slot: null }; render(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && G) { ui = { card: null, sel: null, slot: null }; render(); } });
  $('bNew').onclick = () => {
    if (G && G.phase !== 'over' && G.turnCount > 0) {
      showOverlay('<h2>Start a new game?</h2><p>Your current game will be lost.</p><div class="btnrow"><button data-close>Keep playing</button><button class="primary" id="yes">New game</button></div>', () => { busy = false; render(); if (G.turn === 1 && G.phase === 'play') botTurn(); });
      $('yes').onclick = () => { newGame(); };
    } else newGame();
  };

  $('bDiscard').onclick = () => {
    if (!G) return;
    const d = G.discard.slice().sort((a, b) => b.r - a.r);
    const was = busy;
    showOverlay(`<h2>Discard pile (${d.length})</h2><p style="color:var(--mut)">Everyone can see these. Useful for counting what the bot might still hold.</p>
      <div class="pile">${d.map(c => cardHTML(c)).join('') || '<i>Empty</i>'}</div>
      <div class="btnrow"><button class="primary" data-close>Close</button></div>`, () => { busy = was; });
  };

  $('bRules').onclick = () => {
    const was = busy;
    showOverlay(`<h2>Rules</h2>
      <p><b>Goal:</b> destroy every army the bot has. You lose when none of your four territories holds a card.</p>
      <p><b>Set-up:</b> 9 cards each. Take turns placing one card face-down in each of your four territories. Whoever places last moves first. Only you can see your face-down cards (shown greyed).</p>
      <p><b>Each turn do exactly one:</b></p>
      <ul>
        <li><b>Reinforce:</b> add a hand card face-down to one of your armies.</li>
        <li><b>Attack:</b> one army attacks the army straight across from it (same column). Both armies are revealed and fight.</li>
        <li><b>Ranged:</b> discard a hand card to hit one specific card in a bot army. It is revealed; if its rank is equal or lower it is destroyed.</li>
        <li><b>Move:</b> shift one card to the next column, into an empty slot or an existing army.</li>
        <li><b>Draw:</b> take a card (the discards are reshuffled if the deck runs out).</li>
      </ul>
      <p><b>Battle, in order:</b></p>
      <ul>
        <li>Aces: more aces wins. Equal aces are ignored.</li>
        <li>An army with any numeral card (2–10) beats one with none.</li>
        <li>More commanders (K, Q, J) wins; if equal, compare highest K&gt;Q&gt;J down the line.</li>
        <li>Then higher total of numeral cards. Fully equal is a tie.</li>
      </ul>
      <p>Cards ranked A K Q J 10 … 2. The winner discards everything except the single lowest card, which stays face-up in the winner's territory. On a tie everything is discarded.</p>
      <p style="color:var(--mut)"><b>How I read the unclear bits:</b> the page's author flagged contradictions, so: two players only; commanders-only armies compare like rule D; a card may move into an occupied neighbour; a stalemate after ${S.MAX_TURNS} turns is a draw. The advanced suit rules and betting are left out.</p>
      <div class="btnrow"><button class="primary" data-close>Got it</button></div>`, () => { busy = was; });
  };

  /* ---------- boot ---------- */
  function start(data) {
    if (data && data.G && data.G.phase) {
      G = data.G; log = data.log || [];
      if (data.level) $('level').value = data.level;
      render();
      if (G.phase === 'setup') botSetup();
      else if (G.phase === 'play' && G.turn === 1) botTurn();
      else if (G.phase === 'over') endOverlay();
    } else newGame();
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.ready) hot.ready(start); else start({});
})();
