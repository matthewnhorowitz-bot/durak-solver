/* Engine test suite.
 *
 * Runs in the browser against the very same script the app ships — build.sh
 * concatenates parts/b_data.html, parts/c_rules.html and parts/d_solver.html
 * into test/index.html ahead of this file, so there is no second copy of the
 * engine to drift.
 *
 *   ./build.sh && open test/index.html
 */
(function(){

/* ---------- harness ---------- */
var passed = 0, failed = 0, fails = [];
var out = document.getElementById('out');
function line(text, cls){
  var el = document.createElement('div');
  if(cls) el.className = cls;
  el.textContent = text;
  out.appendChild(el);
  console.log(text);
}
/* Tests are queued and run one per tick. A synchronous sweep would lock the
   renderer for the whole suite, leaving no way to watch it or see partial
   results if one case hangs. */
var queue = [];
function test(name, fn){ queue.push({name: name, fn: fn}); }
function runQueue(done){
  var i = 0;
  (function step(){
    if(i >= queue.length) return done();
    var t = queue[i++], t0 = performance.now();
    try {
      t.fn();
      passed++;
      line('  ok   ' + t.name + '  (' + Math.round(performance.now() - t0) + 'ms)', 'ok');
    } catch(e){
      failed++; fails.push(t.name);
      line('  FAIL ' + t.name + '\n       ' + e.message, 'fail');
    }
    setTimeout(step, 0);
  })();
}
function assert(cond, msg){ if(!cond) throw new Error(msg || 'assertion failed'); }
function eq(a, b, msg){
  if(a !== b) throw new Error((msg || 'not equal') + ': got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b));
}

/* Match play is minutes of work, not seconds: every decision is hundreds of
   full games. It is the test that actually proves the solver is worth using, so
   it lives here rather than somewhere else — but it runs on request.
       test/index.html?strength   */
var STRENGTH = /strength/.test(location.search);
var CONFIGS = [];
for(var np = MIN_PLAYERS; np <= MAX_PLAYERS; np++) for(var cp = 1; cp <= 2; cp++) CONFIGS.push([np, cp]);

/* ---------- a deliberately naive reference ----------
 * Written against card *names* rather than the packed integers, and over an
 * expanded list of the hand rather than the count vector, so that a bug in the
 * encoding or in the count bookkeeping shows up as a disagreement instead of
 * being reproduced identically on both sides.
 */
function handList(st, p){
  var list = [];
  for(var c = 0; c < NCARDS; c++) for(var k = 0; k < st.hands[p][c]; k++) list.push(c);
  return list;
}
function refBeats(a, b, trumpSuit){
  var an = RANK_NAMES[a >> 2], as = SUIT_NAMES[a & 3];
  var bn = RANK_NAMES[b >> 2], bs = SUIT_NAMES[b & 3];
  var ai = RANK_NAMES.indexOf(an), bi = RANK_NAMES.indexOf(bn);
  if(as === bs) return ai > bi;
  return as === SUIT_NAMES[trumpSuit];
}
function refMoves(st){
  var p = st.turn, hand = handList(st, p), seen = {}, mv = [], i;
  var distinct = hand.filter(function(c){ if(seen[c]) return false; seen[c] = 1; return true; });

  if(st.phase === 'open'){
    for(i = 0; i < distinct.length; i++) mv.push('add:' + distinct[i]);
    return mv.sort();
  }
  if(st.phase === 'defend'){
    var u = -1;
    for(i = 0; i < st.cov.length; i++) if(st.cov[i] < 0){ u = i; break; }
    var target = st.atk[u];
    for(i = 0; i < distinct.length; i++) if(refBeats(distinct[i], target, st.trump)) mv.push('cover:' + distinct[i]);
    var anyCovered = false;
    for(i = 0; i < st.cov.length; i++) if(st.cov[i] >= 0) anyCovered = true;
    if(!anyCovered && st.atk.length < MAX_ATTACK){
      var nd = RULES.nextActive(st, st.defender);
      if(nd !== st.defender && st.atk.length + 1 <= st.hcount[nd]){
        for(i = 0; i < distinct.length; i++){
          if(RANK_NAMES[distinct[i] >> 2] === RANK_NAMES[target >> 2]) mv.push('pass:' + distinct[i]);
        }
      }
    }
    mv.push('take');
    return mv.sort();
  }
  /* throw / pileOn */
  var ranks = {};
  for(i = 0; i < st.atk.length; i++){
    ranks[RANK_NAMES[st.atk[i] >> 2]] = 1;
    if(st.cov[i] >= 0) ranks[RANK_NAMES[st.cov[i] >> 2]] = 1;
  }
  var uncovered = 0;
  for(i = 0; i < st.cov.length; i++) if(st.cov[i] < 0) uncovered++;
  var room = st.atk.length < MAX_ATTACK && uncovered + 1 <= st.hcount[st.defender];
  if(room) for(i = 0; i < distinct.length; i++) if(ranks[RANK_NAMES[distinct[i] >> 2]]) mv.push('add:' + distinct[i]);
  mv.push('decline');
  return mv.sort();
}
function keyOf(m){ return m.t === 'take' || m.t === 'decline' ? m.t : m.t + ':' + m.card; }

/* ---------- self-play driver ---------- */
/* Mixes the baseline policy with random legal moves so the sweep visits states
   a purely greedy table would never reach — takes it would never make, passes
   it would never choose, piles it would never build. */
function playRandomGame(players, copies, seed, hook){
  var rnd = mulberry32(seed);
  var st = RULES.newGame({players: players, copies: copies, seed: seed});
  var steps = 0;
  while(!st.finished){
    if(++steps > 40000) throw new Error('game did not terminate in 40000 moves');
    var moves = RULES.legalMoves(st);
    assert(moves.length > 0, 'no legal move in phase ' + st.phase);
    var mv = rnd() < 0.35 ? moves[Math.floor(rnd() * moves.length)] : RULES.greedyMove(st);
    if(hook) hook(st, moves, mv);
    RULES.applyMove(st, mv);
  }
  return {st: st, steps: steps};
}

/* ---------- card data ---------- */
test('card encoding round-trips for all 52 cards', function(){
  var seen = {};
  for(var r = 0; r < NRANKS; r++) for(var s = 0; s < NSUITS; s++){
    var c = cardOf(r, s);
    eq(rankOf(c), r, 'rank of ' + cardName(c));
    eq(suitOf(c), s, 'suit of ' + cardName(c));
    assert(!seen[c], 'duplicate id for ' + cardName(c));
    seen[c] = 1;
    eq(parseCard(cardCode(c)), c, 'parse of ' + cardCode(c));
    eq(parseCard(RANK_NAMES[r] + SUIT_WORDS[s]), c, 'parse of long form ' + cardName(c));
  }
  eq(Object.keys(seen).length, NCARDS);
  eq(parseCard('10h'), cardOf(8, 2));
  eq(parseCard('AS'), cardOf(12, 3));
  eq(parseCard('zz'), -1);
  eq(parseCard(''), -1);
  eq(parseCard('9'), -1, 'a rank with no suit is not a card');
});

test('beats() matches the naive name-based reference on every pair', function(){
  for(var trump = 0; trump < NSUITS; trump++){
    for(var a = 0; a < NCARDS; a++) for(var b = 0; b < NCARDS; b++){
      eq(RULES.beats(a, b, trump), refBeats(a, b, trump),
        cardName(a) + ' vs ' + cardName(b) + ' trump ' + SUIT_NAMES[trump]);
    }
  }
});

test('every supported table fits its deck with a draw pile left', function(){
  for(var i = 0; i < CONFIGS.length; i++){
    var np = CONFIGS[i][0], cp = CONFIGS[i][1];
    var info = tableauInfo(np, cp);
    assert(info.ok, np + 'p x' + cp + ' does not fit');
    eq(info.dealt + info.drawPile, info.total, 'accounting for ' + np + 'p x' + cp);
    assert(info.drawPile >= 1, 'no trump card left for ' + np + 'p x' + cp);
  }
  eq(tableauInfo(6, 1).drawPile, 10, '6 players on one deck');
  eq(tableauInfo(3, 2).drawPile, 83, '3 players on two decks');
});

test('the deal is conserved and the trump card is the last card in the deck', function(){
  for(var i = 0; i < CONFIGS.length; i++){
    var np = CONFIGS[i][0], cp = CONFIGS[i][1];
    var st = RULES.newGame({players: np, copies: cp, seed: 900 + i});
    assert(RULES.conserved(st), 'deal not conserved for ' + np + 'p x' + cp);
    for(var p = 0; p < np; p++) eq(st.hcount[p], HAND_SIZE, 'hand size seat ' + p);
    eq(st.deck.length, tableauInfo(np, cp).drawPile, 'draw pile for ' + np + 'p x' + cp);
    eq(st.deck[0], st.trumpCard, 'trump card sits at the bottom');
    eq(suitOf(st.trumpCard), st.trump, 'trump suit comes from the trump card');
  }
});

test('the traditional opening picks the lowest trump at the table', function(){
  for(var seed = 0; seed < 200; seed++){
    var st = RULES.newGame({players: 4, copies: 1, seed: seed, firstAttacker: 'lowestTrump'});
    var best = 99, who = -1;
    for(var p = 0; p < 4; p++) for(var r = 0; r < NRANKS; r++){
      if(st.hands[p][cardOf(r, st.trump)] > 0 && r < best){ best = r; who = p; }
    }
    if(who >= 0) eq(st.boutAttacker, who, 'seed ' + seed + ' should open on seat ' + who);
  }
});

/* ---------- move generation ---------- */
test('legal moves agree with the naive reference across thousands of states', function(){
  var states = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    for(var g = 0; g < 12; g++){
      playRandomGame(CONFIGS[i][0], CONFIGS[i][1], 4000 + i * 100 + g, function(st, moves){
        var mine = moves.map(keyOf).sort(), ref = refMoves(st);
        eq(mine.join(' '), ref.join(' '), 'phase ' + st.phase + ' seat ' + st.turn);
        states++;
      });
    }
  }
  assert(states > 5000, 'only checked ' + states + ' states');
  line('       (' + states + ' states cross-checked)', 'note');
});

test('the bout caps hold: five attack cards, never more than the defender holds', function(){
  var maxSeen = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    for(var g = 0; g < 25; g++){
      playRandomGame(CONFIGS[i][0], CONFIGS[i][1], 7000 + i * 100 + g, function(st, moves, mv){
        assert(st.atk.length <= MAX_ATTACK, 'bout grew to ' + st.atk.length + ' attack cards');
        if(st.atk.length > maxSeen) maxSeen = st.atk.length;
        var uncovered = RULES.uncoveredCount(st);
        assert(uncovered <= st.hcount[st.defender],
          uncovered + ' uncovered against a defender holding ' + st.hcount[st.defender]);
        if(mv.t === 'pass'){
          var nd = RULES.nextActive(st, st.defender);
          assert(st.atk.length + 1 <= st.hcount[nd], 'passed more cards than the next defender holds');
          assert(st.atk.length + 1 <= MAX_ATTACK, 'passed past the five-card cap');
        }
      });
    }
  }
  eq(maxSeen, MAX_ATTACK, 'the five-card cap was never actually reached, so it is untested');
});

test('passing chains around the table and only ever before a cover', function(){
  var chains = 0, longest = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    for(var g = 0; g < 25; g++){
      var run = 0;
      playRandomGame(CONFIGS[i][0], CONFIGS[i][1], 8100 + i * 100 + g, function(st, moves, mv){
        if(mv.t === 'pass'){
          for(var k = 0; k < st.cov.length; k++) assert(st.cov[k] < 0, 'passed after a cover was laid');
          eq(rankOf(mv.card), rankOf(st.atk[0]), 'passed with an off-rank card');
          run++; chains++;
          if(run > longest) longest = run;
        } else if(mv.t !== 'decline') run = 0;
      });
    }
  }
  assert(chains > 50, 'only ' + chains + ' passes seen; the rule is barely exercised');
  assert(longest >= 2, 'never saw a pass chained onward, so chaining is untested');
  line('       (' + chains + ' passes, longest chain ' + longest + ')', 'note');
});

test('the defender always acts on defend, and never on a throw-in window', function(){
  for(var i = 0; i < CONFIGS.length; i++){
    playRandomGame(CONFIGS[i][0], CONFIGS[i][1], 8800 + i, function(st){
      if(st.phase === 'defend') eq(st.turn, st.defender, 'someone else was asked to defend');
      if(st.phase === 'throw' || st.phase === 'pileOn'){
        assert(st.turn !== st.defender, 'the defender was offered a throw-in');
        assert(!st.out[st.turn], 'a finished player was offered a throw-in');
      }
      if(st.phase === 'open') eq(st.turn, st.boutAttacker, 'the wrong seat opened the bout');
      assert(!st.finished, 'moves were generated for a finished game');
    });
  }
});

/* ---------- conservation ---------- */
test('every card is accounted for after every single transition', function(){
  var moves = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    for(var g = 0; g < 45; g++){
      var r = playRandomGame(CONFIGS[i][0], CONFIGS[i][1], 5000 + i * 200 + g, function(st){
        assert(RULES.conserved(st), 'card census broke in phase ' + st.phase);
      });
      assert(RULES.conserved(r.st), 'card census broke at the end of the game');
      moves += r.steps;
    }
  }
  line('       (' + moves + ' transitions checked)', 'note');
});

/* ---------- termination, one config per case so no tick runs too long ---------- */
CONFIGS.forEach(function(cfg, idx){
  var np = cfg[0], cp = cfg[1];
  test(np + ' players on ' + (cp === 1 ? 'one deck' : 'two decks') + ': 1200 games end cleanly', function(){
    var duraks = new Int32Array(np), draws = 0, longest = 0, totalBouts = 0;
    for(var g = 0; g < 1200; g++){
      var r = playRandomGame(np, cp, 100000 + idx * 5000 + g);
      var st = r.st;
      assert(st.finished, 'game did not finish');
      assert(RULES.conserved(st), 'final census broken');
      assert(st.bouts <= 600, 'game ran to ' + st.bouts + ' bouts');
      if(st.draw){ draws++; }
      else {
        assert(st.durak >= 0 && st.durak < np, 'no durak named');
        eq(st.out[st.durak], 0, 'the durak was marked out');
        var others = 0;
        for(var p = 0; p < np; p++) if(p !== st.durak) others += st.out[p] ? 1 : 0;
        eq(others, np - 1, 'exactly one player should be left holding cards');
        assert(st.hcount[st.durak] > 0, 'the durak is holding nothing');
        duraks[st.durak]++;
      }
      totalBouts += st.bouts;
      if(st.steps > longest) longest = st.steps;
    }
    /* Nobody should be structurally doomed: with random-ish play every seat has
       to take a real share of the losses. */
    for(var p = 0; p < np; p++){
      assert(duraks[p] > 1200 / np / 4, 'seat ' + p + ' lost only ' + duraks[p] + ' of 1200');
    }
    line('       (draws ' + draws + ', mean bouts ' + (totalBouts / 1200).toFixed(1) +
         ', duraks by seat ' + Array.from(duraks).join('/') + ')', 'note');
  });
});

/* ==================== solver ==================== */

function expandHand(st, p){
  var list = [];
  for(var c = 0; c < NCARDS; c++) for(var k = 0; k < st.hands[p][c]; k++) list.push(c);
  return list;
}

/* Runs a real game while keeping, alongside it, the view one seat would
   actually have: public moves observed, own draws revealed, nothing else. */
function trackedGame(players, copies, seed, me, chooser, opts){
  opts = opts || {};
  var noise = opts.randomness === undefined ? 0.25 : opts.randomness;
  var truth = RULES.newGame({players: players, copies: copies, seed: seed});
  var info = SOLVER.newInfo({
    players: players, copies: copies, trumpCard: truth.trumpCard,
    me: me, myHand: expandHand(truth, me), firstAttacker: truth.boutAttacker,
  });
  var rnd = mulberry32(seed ^ 0x5eed), steps = 0, myTurns = 0, declines = 0;

  /* The engine skips offering a throw-in to anyone it can prove has no match.
     From one seat that proof is unavailable for the other players, so the
     advisor's view keeps offering and the user answers — which is exactly this
     loop, and exactly what happens at a real table. */
  function reconcile(){
    var guard = 0;
    while(!info.finished && (info.phase === 'throw' || info.phase === 'pileOn') &&
          (truth.finished || info.phase !== truth.phase || info.turn !== truth.turn)){
      if(++guard > 60) throw new Error('could not reconcile ' + info.phase + '@' + info.turn +
        ' with ' + truth.phase + '@' + truth.turn);
      SOLVER.observe(info, {t: 'decline'});
      declines++;
    }
    if(truth.finished) eq(info.finished, true, 'the true game ended but the tracked view did not');
  }

  function sync(){
    var mine = [];
    for(var c = 0; c < NCARDS; c++){
      var need = truth.hands[me][c] - info.hands[me][c];
      for(var k = 0; k < need; k++) mine.push(c);
    }
    if(mine.length) SOLVER.reveal(info, me, mine);
  }
  function agree(){
    /* The tracker must never have ruled out what actually happened: everything
       it claims as known is truly held, the unknown counts are exactly the rest
       of each hand, and the public record matches card for card. */
    var p, c;
    for(p = 0; p < players; p++){
      eq(info.hcount[p], truth.hcount[p], 'hand size drifted at seat ' + p);
      var unknown = 0;
      for(c = 0; c < NCARDS; c++){
        assert(info.hands[p][c] <= truth.hands[p][c],
          'tracker claims seat ' + p + ' holds ' + cardName(c) + ' and it does not');
        unknown += truth.hands[p][c] - info.hands[p][c];
      }
      eq(info.hands[p][UNKNOWN], unknown, 'unknown count wrong at seat ' + p);
      eq(info.out[p], truth.out[p], 'out flag drifted at seat ' + p);
    }
    for(c = 0; c < NCARDS; c++) eq(info.discard[c], truth.discard[c], 'discard drifted on ' + cardName(c));
    eq(info.atk.join(','), truth.atk.join(','), 'table attacks drifted');
    eq(info.cov.join(','), truth.cov.join(','), 'table covers drifted');
    eq(info.deck.length, truth.deck.length, 'draw pile drifted');
    for(var d = 0; d < info.deck.length; d++){
      if(info.deck[d] !== UNKNOWN) eq(info.deck[d], truth.deck[d], 'a named deck card is wrong');
    }
    eq(info.phase, truth.phase); eq(info.turn, truth.turn); eq(info.defender, truth.defender);
    assert(SOLVER.balanced(info), 'the unseen pool no longer fills the unknown slots');
  }

  sync(); agree();
  while(!truth.finished){
    if(++steps > 40000) throw new Error('game did not terminate');
    var mv;
    if(truth.turn === me && chooser){ myTurns++; mv = chooser(info, truth); }
    else {
      var moves = RULES.legalMoves(truth);
      mv = rnd() < noise ? moves[Math.floor(rnd() * moves.length)] : RULES.greedyMove(truth);
    }
    eq(info.phase, truth.phase, 'views out of step before a move');
    eq(info.turn, truth.turn, 'views out of step before a move');
    SOLVER.observe(info, mv);
    RULES.applyMove(truth, mv);
    reconcile();
    sync();
    agree();
    if(opts.onStep) opts.onStep(info, truth, steps);
  }
  return {truth: truth, info: info, steps: steps, myTurns: myTurns, declines: declines};
}

test('the tracker never rules out the truth, over full games from one seat', function(){
  var games = 0, ev = 0, evTrue = 0, known = 0, decl = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    for(var g = 0; g < 6; g++){
      var r = trackedGame(CONFIGS[i][0], CONFIGS[i][1], 20000 + i * 300 + g, g % CONFIGS[i][0], null);
      decl += r.declines;
      /* Evidence is soft, so it is measured rather than asserted — but if it
         were usually wrong it would be steering the sampler the wrong way. */
      for(var k = 0; k < r.info.evidence.length; k++){
        ev++;
        var e = r.info.evidence[k];
        var cost = SOLVER.evidenceCost(r.truth, [e]);
        if(cost === 0) evTrue++;
      }
      for(var p = 0; p < r.info.players; p++) for(var c = 0; c < NCARDS; c++) known += r.info.hands[p][c];
      games++;
    }
  }
  assert(games === CONFIGS.length * 6);
  line('       (' + games + ' games tracked, ' + decl + ' declines recorded, ' +
       ev + ' live inferences of which ' + evTrue + ' hold in the real hands)', 'note');
});

test('sampled worlds are legal completions, and the true world is reachable', function(){
  for(var i = 0; i < CONFIGS.length; i++){
    var players = CONFIGS[i][0], copies = CONFIGS[i][1];
    /* Stop part-way through a real game so there is a discard pile, a shrunken
       deck and some known-held cards for the sampler to respect. */
    var stopped = null;
    try {
      trackedGame(players, copies, 31000 + i, 0, function(info, truth){
        if(truth.bouts >= 4 && !stopped) stopped = {info: info, truth: truth};
        if(stopped) throw {halt: true};
        return RULES.greedyMove(truth);
      });
    } catch(e){ if(!e.halt) throw e; }
    if(!stopped) continue;
    var info = stopped.info, truth = stopped.truth;
    var pool = SOLVER.makePool(info), r2 = mulberry32(99 + i);
    for(var s = 0; s < 40; s++){
      var w = SOLVER.dealWorld(info, pool, r2);
      assert(RULES.conserved(w), 'sampled world is not a legal deal (' + players + 'p x' + copies + ')');
      eq(RULES.unknownTotal(w), 0, 'sampled world still has unknowns');
      for(var p = 0; p < players; p++) eq(w.hcount[p], info.hcount[p], 'sampled hand size wrong');
      for(var cc = 0; cc < NCARDS; cc++){
        assert(w.hands[0][cc] === info.hands[0][cc], 'sampling disturbed my own hand');
      }
    }
  }
});

test('the soft inferences beat chance, which is the only thing that makes them worth using', function(){
  /* Raw accuracy is the wrong yardstick. A take is only worth conditioning on
     if a world where it holds is more likely to be the real one than a world
     drawn blind — so each inference is scored against the base rate of blind
     deals satisfying it, not against 100%. Opponents here play the baseline
     policy straight, with no injected noise, so the measurement is of real
     play rather than of coin flips. */
  var stat = {take: {n: 0, hit: 0, base: 0, baseN: 0}, nothrow: {n: 0, hit: 0, base: 0, baseN: 0}};
  var rnd = mulberry32(0xca1);
  for(var i = 0; i < CONFIGS.length; i++){
    trackedGame(CONFIGS[i][0], CONFIGS[i][1], 61000 + i, 0, null, {
      randomness: 0,
      onStep: function(info, truth, step){
        if(!info.evidence.length || step % 7) return;
        var pool;
        try { pool = SOLVER.makePool(info); } catch(e){ return; }
        for(var k = 0; k < info.evidence.length; k++){
          var e = info.evidence[k], sk = stat[e.t];
          sk.n++;
          if(SOLVER.evidenceCost(truth, [e]) === 0) sk.hit++;
          for(var d = 0; d < 5; d++){
            var w = SOLVER.dealWorld(info, pool, rnd);
            sk.baseN++;
            if(SOLVER.evidenceCost(w, [e]) === 0) sk.base++;
          }
        }
      },
    });
  }
  ['take', 'nothrow'].forEach(function(t){
    var sk = stat[t];
    if(!sk.n){ line('       (' + t + ': never observed)', 'note'); return; }
    var acc = sk.hit / sk.n, base = sk.base / sk.baseN;
    line('       (' + t + ': holds in the real hand ' + (acc * 100).toFixed(0) +
         '% of the time vs ' + (base * 100).toFixed(0) + '% of blind deals, n=' + sk.n + ')', 'note');
    assert(acc > base + 0.05, t + ' carries no information: ' + (acc * 100).toFixed(0) +
      '% vs a ' + (base * 100).toFixed(0) + '% base rate — it should not be weighted at all');
  });
});

/* ---------- exact endgame ---------- */
/* An independent solver: no memo table, no budget, no key — so a wrong or
   colliding key in the real one shows up as a disagreement here. */
function bruteForce(st, budget){
  if(--budget.n < 0) throw new Error('brute force budget');
  if(st.finished){
    var v = [];
    for(var p = 0; p < st.players; p++){
      var u = SOLVER.utility(st, p);
      v.push(u.notDurak + SOLVER.RANK_WEIGHT * (1 - u.rank));
    }
    return v;
  }
  var moves = RULES.legalMoves(st), mover = st.turn, best = null;
  for(var i = 0; i < moves.length; i++){
    var s = RULES.cloneState(st);
    RULES.applyMove(s, moves[i]);
    var v2 = bruteForce(s, budget);
    if(!best || v2[mover] > best[mover]) best = v2;
  }
  return best;
}
/* A dry-deck position with every hand face up — the shape the exact solver is
   built for, and small enough that brute force can confirm it. */
function endgamePosition(players, cardsEach, seed){
  var rnd = mulberry32(seed);
  var deck = [];
  for(var c = 0; c < NCARDS; c++) deck.push(c);
  shuffle(deck, rnd);
  var trumpCard = deck.pop();
  var st = RULES.emptyState(players, 1, suitOf(trumpCard), trumpCard);
  st.deck = [];
  st.me = 0;
  for(var p = 0; p < players; p++) for(var k = 0; k < cardsEach; k++) RULES.give(st, p, deck.pop());
  for(var d = 0; d < deck.length; d++) st.discard[deck[d]]++;
  st.discard[trumpCard]++;
  st.evidence = [];
  RULES.startBout(st, 0);
  return st;
}

test('the exact endgame agrees with brute force, position for position', function(){
  var checked = 0, skipped = 0, nodes = 0;
  /* Without a memo table the reference blows up fast, so positions it cannot
     finish inside its budget are skipped rather than waited on — the point is
     to check the memoised solver against an independent one, on whatever
     positions both can reach. */
  for(var players = 2; players <= 3; players++){
    for(var cards = 2; cards <= 3; cards++){
      for(var seed = 0; seed < 7; seed++){
        var st = endgamePosition(players, cards, seed * 13 + players * 100 + cards);
        if(!SOLVER.endgameReady(st)) continue;
        assert(SOLVER.balanced(st), 'constructed position does not balance');
        var moves = RULES.legalMoves(st), want = {}, budget = {n: 25000}, ok = true;
        try {
          for(var i = 0; i < moves.length; i++){
            var s = RULES.cloneState(st);
            RULES.applyMove(s, moves[i]);
            want[keyOf(moves[i])] = bruteForce(s, budget)[0];
          }
        } catch(e){ ok = false; skipped++; }
        if(!ok) continue;
        nodes += 25000 - budget.n;
        var res = SOLVER.exact(st, {nodes: 200000});
        eq(res.mode, 'exact');
        for(var j = 0; j < res.moves.length; j++){
          var k = keyOf(res.moves[j].mv);
          assert(Math.abs(res.moves[j].score - want[k]) < 1e-9,
            'exact and brute force disagree on ' + SOLVER.moveLabel(res.moves[j].mv, st) +
            ': ' + res.moves[j].score + ' vs ' + want[k]);
        }
        checked++;
      }
    }
  }
  assert(checked >= 8, 'only ' + checked + ' endgames compared');
  line('       (' + checked + ' endgames solved both ways over ' + nodes +
       ' reference nodes, ' + skipped + ' too large for the reference)', 'note');
});

test('a solved endgame is reported as certain, not sampled', function(){
  var st = endgamePosition(2, 3, 4242);
  st.me = 0;
  var res = SOLVER.evaluate(st, {});
  eq(res.mode, 'exact', 'a dry two-hand endgame should be solved outright');
  assert(res.moves.length > 0);
  for(var i = 0; i < res.moves.length; i++){
    var nd = res.moves[i].notDurak;
    assert(nd === 0 || nd === 1, 'a fully known endgame should be certain, got ' + nd);
  }
});

/* ---------- does it actually play better? ---------- */
/* A paired trial. Opponents play the baseline policy with no injected noise, so
   for a given seed the whole game is deterministic apart from seat 0's own
   choices — which means the two arms see identical deals and identical
   opposition, and any difference in how often seat 0 ends up the durak is
   down to the decision rule alone. */
function trial(players, copies, games, seedBase, chooserFor){
  var losses = 0, decided = 0, draws = 0, decisions = 0, ms = 0, exacts = 0;
  for(var g = 0; g < games; g++){
    var r = trackedGame(players, copies, seedBase + g, 0, chooserFor && function(info, truth){
      var t0 = performance.now();
      var res = chooserFor(info, truth);
      ms += performance.now() - t0;
      decisions++;
      if(res.mode === 'exact') exacts++;
      return res.moves[0].mv;
    }, {randomness: 0});
    if(r.truth.draw) draws++;
    else { decided++; if(r.truth.durak === 0) losses++; }
  }
  return {rate: decided ? losses / decided : 0, losses: losses, decided: decided, draws: draws,
          decisions: decisions, ms: ms, exacts: exacts};
}

/* Walks a real game from seat 0's view and hands back the tracker's state at
   the first decision after `bouts` bouts — a genuine mid-game position, with a
   discard pile, a part-drawn deck and five hands still unknown. */
function midGameInfo(players, copies, seed, bouts){
  var held = null;
  try {
    trackedGame(players, copies, seed, 0, null, {randomness: 0, onStep: function(info, truth){
      if(!held && truth.bouts >= bouts && info.turn === 0 && !info.finished){
        held = RULES.cloneState(info);
        throw {halt: true};
      }
    }});
  } catch(e){ if(!e.halt) throw e; }
  return held;
}

test('a decision costs less than the time you have at a real table', function(){
  /* The heaviest ask the app ever gets: six hands over two decks, most of the
     pack still unseen, and every one of the other five seats unknown. */
  var info = midGameInfo(6, 2, 4711, 4);
  assert(info, 'never reached a mid-game decision');
  assert(SOLVER.poolSize(info) > 40, 'this position is not actually uncertain');
  var t0 = performance.now();
  var res = SOLVER.evaluate(info, {worlds: 400});
  var ms = Math.round(performance.now() - t0);
  eq(res.mode, 'sampled');
  eq(res.worlds, 400);
  assert(res.moves.length > 0, 'no moves offered');
  line('       (6 players, two decks, ' + SOLVER.poolSize(info) + ' cards unseen, ' +
       res.moves.length + ' candidate moves, 400 worlds: ' + ms + 'ms)', 'note');
  assert(ms < 3000, 'a decision took ' + ms + 'ms');
});

test('the recommendation is stable enough to trust twice in a row', function(){
  /* Same position, independent samples. If the top pick flips around between
     runs the number on screen is noise, not advice. */
  var info = midGameInfo(4, 1, 9001, 3);
  assert(info, 'never reached a mid-game decision');
  var a = SOLVER.evaluate(info, {worlds: 400, seed: 11});
  var b = SOLVER.evaluate(info, {worlds: 400, seed: 22});
  var spread = 0;
  for(var i = 0; i < a.moves.length; i++){
    var k = keyOf(a.moves[i].mv);
    for(var j = 0; j < b.moves.length; j++){
      if(keyOf(b.moves[j].mv) !== k) continue;
      spread = Math.max(spread, Math.abs(a.moves[i].score - b.moves[j].score));
    }
  }
  line('       (' + a.moves.length + ' moves; widest disagreement between two runs ' +
       spread.toFixed(3) + ')', 'note');
  assert(spread < 0.12, 'two runs of the same position disagreed by ' + spread.toFixed(3));
});

/* Sixty paired games per table size, in chunks so no single tick blocks the
   page for a minute. The chunks accumulate into one tally and a final case
   reads the verdict. */
(STRENGTH ? [[3, 1], [4, 1]] : []).forEach(function(cfg){
  var np = cfg[0], cp = cfg[1];
  var tally = {base: {losses: 0, decided: 0}, solved: {losses: 0, decided: 0, decisions: 0, ms: 0, exacts: 0}};
  var chunks = 4, per = 15;

  for(var ch = 0; ch < chunks; ch++){
    (function(ch){
      test(np + ' players: match play, games ' + (ch * per + 1) + '–' + ((ch + 1) * per), function(){
        var seedBase = 400000 + np * 1000 + cp * 97 + ch * per;
        var base = trial(np, cp, per, seedBase, null);
        var solved = trial(np, cp, per, seedBase, function(info){
          return SOLVER.evaluate(info, {worlds: 40});
        });
        tally.base.losses += base.losses; tally.base.decided += base.decided;
        tally.solved.losses += solved.losses; tally.solved.decided += solved.decided;
        tally.solved.decisions += solved.decisions; tally.solved.ms += solved.ms;
        tally.solved.exacts += solved.exacts;
        line('       (this chunk — baseline ' + base.losses + '/' + base.decided +
             ', solver ' + solved.losses + '/' + solved.decided + ')', 'note');
      });
    })(ch);
  }

  test(np + ' players: the solver loses less often than the baseline it rolls out with', function(){
    var b = tally.base.losses / tally.base.decided;
    var v = tally.solved.losses / tally.solved.decided;
    line('       (baseline durak ' + tally.base.losses + '/' + tally.base.decided + ' = ' +
         (b * 100).toFixed(0) + '%, solver ' + tally.solved.losses + '/' + tally.solved.decided +
         ' = ' + (v * 100).toFixed(0) + '%; ' + tally.solved.decisions + ' decisions at ' +
         Math.round(tally.solved.ms / tally.solved.decisions) + 'ms each, ' +
         tally.solved.exacts + ' solved exactly)', 'note');
    assert(v < b, 'the solver lost ' + (v * 100).toFixed(0) + '% against the baseline’s ' +
      (b * 100).toFixed(0) + '% — no better than the policy it rolls out with');
  });
});

/* ---------- deciding before the table gets round to you ---------- */
test('the look-ahead reaches your next decision without inventing anyone else’s card', function(){
  var reached = 0, refused = 0, checked = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    trackedGame(CONFIGS[i][0], CONFIGS[i][1], 77000 + i, 0, null, {
      randomness: 0,
      onStep: function(info, truth){
        if(info.finished || info.turn === 0) return;
        var ahead = SOLVER.nextOwnDecision(info);
        if(!ahead){ refused++; return; }
        reached++;
        /* Whatever it hands back has to be a position the solver can actually
           be asked about: my turn, my hand fully named, the books balancing. */
        eq(ahead.turn, 0, 'look-ahead stopped on the wrong seat');
        eq(ahead.hands[0][UNKNOWN], 0, 'look-ahead left me holding cards I have not named');
        assert(SOLVER.balanced(ahead), 'look-ahead position does not balance');
        assert(!ahead.finished, 'look-ahead ran past the end of the game');
        /* Your own hand is the one thing it must never touch — it is looking
           ahead, not playing for you. The discard may well grow: declining out
           a fully covered bout ends it, and seeing past that boundary is the
           point, not a bug. That only survives when nobody would draw, which
           the unknown-count check above already enforces. */
        for(var c = 0; c < NCARDS; c++){
          eq(ahead.hands[0][c], info.hands[0][c], 'look-ahead changed my hand');
        }
        eq(ahead.hcount[0], info.hcount[0], 'look-ahead changed my hand size');
        assert(RULES.legalMoves(ahead).length > 0, 'no move at the look-ahead position');
        if(checked++ < 40) SOLVER.evaluate(ahead, {worlds: 6});   /* it must be answerable */
      },
    });
  }
  assert(reached > 100, 'only reached ' + reached + ' look-ahead positions');
  line('       (' + reached + ' decisions reachable in advance, ' + refused +
       ' where an opponent would have had to act first)', 'note');
});

test('looking ahead agrees with what actually happens when nobody does throw in', function(){
  /* The provisional answer is only worth showing if it is the real answer in
     the case it assumes. Walk games, look ahead, then walk the declines for
     real and check the two positions are the same one. */
  var matched = 0;
  for(var i = 0; i < CONFIGS.length; i++){
    trackedGame(CONFIGS[i][0], CONFIGS[i][1], 78000 + i, 0, null, {
      randomness: 0,
      onStep: function(info, truth){
        if(info.finished || info.turn === 0) return;
        var ahead = SOLVER.nextOwnDecision(info);
        if(!ahead) return;
        var walked = RULES.cloneState(info), guard = 40;
        while(!walked.finished && walked.turn !== 0 && guard-- > 0){
          if(walked.phase !== 'throw' && walked.phase !== 'pileOn') return;
          RULES.applyMove(walked, {t: 'decline'});
        }
        eq(SOLVER.stateKey(ahead), SOLVER.stateKey(walked), 'look-ahead landed somewhere else');
        matched++;
      },
    });
  }
  assert(matched > 50, 'only compared ' + matched + ' positions');
});

test('the hand read counts every threat, and no card twice', function(){
  for(var i = 0; i < CONFIGS.length; i++){
    var players = CONFIGS[i][0], copies = CONFIGS[i][1];
    trackedGame(players, copies, 79000 + i, 0, null, {
      randomness: 0,
      onStep: function(info, truth){
        if(info.finished || info.hands[0][UNKNOWN] > 0) return;
        var it = SOLVER.handIntel(info);
        eq(it.cards.length, info.hcount[0], 'the hand read lost a card');
        /* Ground truth: count the beaters in the real hands and the real deck. */
        for(var k = 0; k < it.cards.length; k++){
          var c = it.cards[k].card, want = 0, d, p;
          for(d = 0; d < NCARDS; d++){
            if(!RULES.beats(d, c, info.trump)) continue;
            for(p = 1; p < players; p++) want += truth.hands[p][d];
            for(var q = 0; q < truth.deck.length; q++) if(truth.deck[q] === d) want++;
          }
          eq(it.cards[k].beaters, want, 'threat count wrong for ' + cardName(c));
        }
        /* And the trump tally has to agree with the same ground truth. */
        var trumpsOut = 0;
        for(var p2 = 1; p2 < players; p2++) for(var d2 = 0; d2 < NCARDS; d2++){
          if(suitOf(d2) === info.trump) trumpsOut += truth.hands[p2][d2];
        }
        for(var q2 = 0; q2 < truth.deck.length; q2++) if(suitOf(truth.deck[q2]) === info.trump) trumpsOut++;
        eq(it.trumpsOut, trumpsOut, 'trumps-outstanding wrong');
        /* A rank called spent must really be gone from every hand and the deck. */
        for(var r = 0; r < it.deadRanks.length; r++){
          for(var p3 = 1; p3 < players; p3++) for(var sx = 0; sx < NSUITS; sx++){
            eq(truth.hands[p3][it.deadRanks[r] * 4 + sx], 0,
               RANK_NAMES[it.deadRanks[r]] + ' called spent but seat ' + p3 + ' holds one');
          }
          for(var q3 = 0; q3 < truth.deck.length; q3++){
            assert(rankOf(truth.deck[q3]) !== it.deadRanks[r], 'a spent rank is still in the pile');
          }
        }
      },
    });
  }
});

runQueue(function(){
  line('');
  line(passed + ' passed, ' + failed + ' failed', failed ? 'fail' : 'ok');
  if(failed) line('failing: ' + fails.join(', '), 'fail');
  window.__testResult = {passed: passed, failed: failed, fails: fails, done: true};
});

})();
