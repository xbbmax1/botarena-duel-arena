// BotArena UI — five views over the deterministic engine in engine.js.
// Everything is computed locally from seeds; there are no network requests.
import {
  BOTS, botById, runDuel, runLeague, compareVersions, duelSteps,
  stateAfterSteps, reasonText, validateLog, START_CAPACITY,
} from './engine.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const botName = (id) => botById(id).name;

// ------------------------------------------------------------- tab switch
const tabs = [...document.querySelectorAll('.tab')];
function showView(name) {
  tabs.forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) =>
    v.classList.toggle('active', v.id === 'view-' + name));
}
tabs.forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

function fillBotSelect(el, selected) {
  el.innerHTML = BOTS.map((b) =>
    `<option value="${b.id}"${b.id === selected ? ' selected' : ''}>${esc(b.name)} — ${esc(b.tagline)}</option>`,
  ).join('');
}

// ---------------------------------------------------------- duel viewer
// One renderer shared by Arena (live playback) and Replay (stepping).
// `shown` = number of the 60 steps already revealed (0..60).
function renderDuel(prefix, log, shown) {
  const steps = duelSteps(log);
  const { totals, capacity } = stateAfterSteps(log, shown);
  const current = shown > 0 ? steps[shown - 1] : null;
  const next = shown < steps.length ? steps[shown] : null;
  const focus = current || next;
  const match = focus ? focus.match : log.matches[0];
  const round = current ? current.round : null;

  $(prefix + '-seed-label').textContent = log.seed;
  $(prefix + '-hash').textContent = log.hash;
  const phaseEl = $(prefix + '-phase');
  if (shown >= steps.length) {
    phaseEl.textContent = log.winner
      ? `Final — ${botName(log.winner)} wins the duel ${log.totals[log.botA]} : ${log.totals[log.botB]}`
      : `Final — draw ${log.totals[log.botA]} : ${log.totals[log.botB]}`;
  } else if (shown === 30) {
    phaseEl.textContent = 'Match 1 done — seats swap, same 30 orders again';
  } else {
    const m = (focus ? focus.matchIndex : 0) + 1;
    phaseEl.textContent = `Match ${m} of 2 · seat 1: ${botName(match.seat1)} · seat 2: ${botName(match.seat2)}`;
  }
  const prog = $(prefix + '-progress');
  if (prefix === 'arena') {
    const inMatch = shown <= 30 ? shown : shown - 30;
    prog.textContent = `Order ${inMatch} / 30 · step ${shown} / 60`;
    $('arena-progress-bar').style.width = (shown / 60) * 100 + '%';
  } else {
    prog.textContent = `Step ${shown} / 60`;
    $('replay-slider').value = shown;
  }

  // Bot cards: botA left, botB right, whichever seat they currently hold.
  for (const [side, botId] of [['a', log.botA], ['b', log.botB]]) {
    const bot = botById(botId);
    const seat = match.seat1 === botId ? 1 : 2;
    const cap = capacity[botId];
    let bidHtml = '<span class="amount">—</span><span class="verdict">sealed bid not yet revealed</span>';
    let bidClass = 'bid';
    let cardClass = 'bot-card card';
    if (round) {
      const bid = round.bids[seat - 1];
      const invalid = round.invalid[seat - 1];
      const won = round.winnerBot === botId;
      if (won) { bidClass += ' won'; cardClass += ' winner'; }
      if (bid === null) {
        bidClass += ' pass';
        bidHtml = `<span class="amount">PASS</span><span class="verdict">${won ? '' : 'did not bid on this order'}</span>`;
      } else {
        const verdict = won
          ? `wins the order · +${round.profit}¢ profit`
          : invalid
            ? `invalid: ${esc(invalid.replaceAll('-', ' '))}`
            : round.reason === 'tie-seat-priority'
              ? 'tied bid — seat 1 has priority'
              : 'valid, but not the lowest';
        bidHtml = `<span class="amount">${bid}¢</span><span class="verdict">${verdict}</span>`;
      }
    }
    $(`${prefix}-card-${side}`).className = cardClass;
    $(`${prefix}-card-${side}`).innerHTML = `
      <div class="seat">Seat ${seat}${seat === 1 ? ' · tie priority' : ''}</div>
      <div class="name">${esc(bot.name)}</div>
      <div class="tagline">${esc(bot.tagline)}</div>
      <div class="score">${totals[botId]}<small> ¢ total</small></div>
      <div class="capbar"><div style="width:${(cap / START_CAPACITY) * 100}%"></div></div>
      <div class="caplabel">capacity left this match: <b>${cap}</b> / ${START_CAPACITY}</div>
      <div class="${bidClass}">${bidHtml}</div>`;
  }

  // Centre order card.
  const orderEl = $(prefix + '-order');
  if (!focus) {
    orderEl.innerHTML = `<div class="kicker">Duel complete</div>
      <div class="final">${log.winner ? esc(botName(log.winner)) + ' wins' : 'Draw'}<br>
      ${log.totals[log.botA]}¢ : ${log.totals[log.botB]}¢</div>
      <p class="hint">Seed <span class="mono">${esc(log.seed)}</span> ·
      hash <span class="mono hash">${log.hash}</span> — replay it any time, it never changes.</p>`;
  } else {
    const r = focus.round;
    const label = current
      ? `Match ${focus.matchIndex + 1} · order ${r.index + 1} of 30`
      : `Next: match ${focus.matchIndex + 1} · order ${r.index + 1} of 30`;
    const reason = current
      ? (r.winnerBot
          ? `${esc(botName(r.winnerBot))} takes it — ${esc(reasonText(r.reason))} (+${r.profit}¢)`
          : `Nobody takes it — ${esc(reasonText(r.reason))}`)
      : 'Both bots see this order and their own remaining capacity, then bid blind.';
    orderEl.innerHTML = `
      <div class="kicker">${label}</div>
      <div class="parcels">${'▦'.repeat(r.size)}</div>
      <div class="big">Delivery order #${r.index + 1}</div>
      <div class="order-facts">
        <div class="fact"><b>${r.size}</b><span>capacity needed</span></div>
        <div class="fact"><b>${r.priceCap}¢</b><span>price cap</span></div>
        <div class="fact"><b>${r.cost}¢</b><span>cost (3¢ × ${r.size})</span></div>
        <div class="fact"><b>${r.priceCap - r.cost > 0 ? '+' + (r.priceCap - r.cost) + '¢' : 'none'}</b><span>max margin</span></div>
      </div>
      <div class="reason">${reason}</div>`;
  }

  // Feed of revealed orders with reasons.
  const feed = $(prefix + '-feed');
  if (shown === 0) {
    feed.innerHTML = '<div class="empty">No orders revealed yet — press Play or Step.</div>';
  } else {
    feed.innerHTML = steps.slice(0, shown).map((s, i) => {
      const r = s.round;
      const bidTxt = (seat) => (r.bids[seat - 1] === null ? 'pass' : r.bids[seat - 1] + '¢');
      const result = r.winnerBot
        ? `<b>${esc(botName(r.winnerBot))}</b> +${r.profit}¢`
        : 'lapsed';
      return `<div class="row${i === shown - 1 ? ' current' : ''}">
        <span class="no">M${s.matchIndex + 1}·#${r.index + 1}</span>
        <span>size ${r.size}, cap ${r.priceCap}¢ · ${esc(botName(s.match.seat1))} ${bidTxt(1)} vs
        ${esc(botName(s.match.seat2))} ${bidTxt(2)} → ${result}
        <span class="sub">(${esc(reasonText(r.reason))})</span></span></div>`;
    }).join('');
    feed.scrollTop = feed.scrollHeight; // scroll inside the feed, never the page
  }
}

// ----------------------------------------------------------------- arena
const arena = { log: null, shown: 0, timer: null };
function arenaNew() {
  stopArena();
  arena.log = runDuel($('arena-seed').value.trim() || 'arena-1', $('arena-a').value, $('arena-b').value);
  arena.shown = 0;
  renderDuel('arena', arena.log, arena.shown);
  syncPlayButton();
}
function arenaStep(delta) {
  arena.shown = Math.max(0, Math.min(60, arena.shown + delta));
  renderDuel('arena', arena.log, arena.shown);
  if (arena.shown >= 60) stopArena();
  syncPlayButton();
}
function stopArena() {
  if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
}
function syncPlayButton() {
  $('arena-play').textContent = arena.timer ? '⏸ Pause' : (arena.shown >= 60 ? '↺ Replay' : '▶ Play');
}
$('arena-new').addEventListener('click', arenaNew);
$('arena-step').addEventListener('click', () => { stopArena(); arenaStep(1); });
$('arena-back').addEventListener('click', () => { stopArena(); arenaStep(-1); });
$('arena-play').addEventListener('click', () => {
  if (arena.timer) { stopArena(); syncPlayButton(); return; }
  if (arena.shown >= 60) arena.shown = 0;
  arena.timer = setInterval(() => arenaStep(1), Number($('arena-speed').value));
  syncPlayButton();
  arenaStep(1);
});
$('arena-speed').addEventListener('change', () => {
  if (!arena.timer) return;
  stopArena();
  arena.timer = setInterval(() => arenaStep(1), Number($('arena-speed').value));
  syncPlayButton();
});

// ---------------------------------------------------------------- replay
const replay = { log: null, shown: 0 };
function replayLoad(log) {
  replay.log = log || runDuel(
    $('replay-seed').value.trim() || 'arena-1', $('replay-a').value, $('replay-b').value);
  replay.shown = 0;
  renderDuel('replay', replay.log, replay.shown);
}
function replayStep(delta) {
  replay.shown = Math.max(0, Math.min(60, replay.shown + delta));
  renderDuel('replay', replay.log, replay.shown);
}
$('replay-load').addEventListener('click', () => replayLoad());
$('replay-step').addEventListener('click', () => replayStep(1));
$('replay-back').addEventListener('click', () => replayStep(-1));
$('replay-end').addEventListener('click', () => { replay.shown = 60; renderDuel('replay', replay.log, 60); });
$('replay-slider').addEventListener('input', (e) => {
  replay.shown = Number(e.target.value);
  renderDuel('replay', replay.log, replay.shown);
});

// ---------------------------------------------------------------- league
function runLeagueView() {
  const prefix = $('league-seed').value.trim() || 'league';
  const { rows, duels } = runLeague(prefix);
  $('league-table').innerHTML = `<div class="scroll-x"><table>
    <thead><tr><th>#</th><th>Bot</th><th>Played</th><th>Won</th><th>Drawn</th><th>Lost</th>
    <th>League points</th><th>Avg score / duel</th><th>Score for</th><th>Against</th><th>Diff</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr class="${i === 0 ? 'champion' : ''}">
      <td>${i + 1}</td>
      <td>${esc(botName(r.bot))} <span class="sub">${esc(botById(r.bot).tagline)}</span></td>
      <td>${r.played}</td><td>${r.won}</td><td>${r.drawn}</td><td>${r.lost}</td>
      <td><b>${r.points}</b></td><td>${r.avgScore.toFixed(1)}¢</td>
      <td>${r.scoreFor}¢</td><td>${r.scoreAgainst}¢</td>
      <td>${r.diff >= 0 ? '+' : ''}${r.diff}¢</td></tr>`).join('')}
    </tbody></table></div>
    <p class="hint">Points: win 3, draw 1, loss 0. Every duel is the same 30 orders played
    twice with seats swapped, so seat priority can never decide the league.</p>`;
  $('league-duels').innerHTML = `<div class="scroll-x"><table>
    <thead><tr><th>Duel</th><th>Seed</th><th>Score</th><th>Winner</th><th>Log hash</th></tr></thead>
    <tbody>${duels.map((d) => `<tr>
      <td>${esc(botName(d.botA))} vs ${esc(botName(d.botB))}</td>
      <td class="mono">${esc(d.seed)}</td>
      <td>${d.totals[d.botA]}¢ : ${d.totals[d.botB]}¢</td>
      <td>${d.winner ? `<span class="win">${esc(botName(d.winner))}</span>` : '<span class="draw">draw</span>'}</td>
      <td class="mono hash">${d.hash}</td></tr>`).join('')}
    </tbody></table></div>`;
}
$('league-run').addEventListener('click', runLeagueView);

// --------------------------------------------------------------- compare
function selectedOpponents() {
  return [...document.querySelectorAll('#compare-opps input:checked')].map((i) => i.value);
}
function refreshOpponentPicks() {
  const x = $('compare-x').value;
  const y = $('compare-y').value;
  const previous = new Set(selectedOpponents());
  const candidates = BOTS.filter((b) => b.id !== x && b.id !== y);
  $('compare-opps').innerHTML = candidates.map((b) => `
    <label><input type="checkbox" value="${b.id}"
      ${previous.size === 0 || previous.has(b.id) ? 'checked' : ''}> ${esc(b.name)}</label>`).join('');
  // Keep exactly three opponents ticked when possible.
  const boxes = [...document.querySelectorAll('#compare-opps input')];
  let ticked = boxes.filter((b) => b.checked);
  for (const b of boxes) {
    if (ticked.length <= 3) break;
    if (b.checked) { b.checked = false; ticked = boxes.filter((c) => c.checked); }
  }
}
function runCompareView() {
  const x = $('compare-x').value;
  const y = $('compare-y').value;
  const opps = selectedOpponents().slice(0, 3);
  if (opps.length === 0) {
    $('compare-table').innerHTML = '<p class="hint">Tick at least one opponent.</p>';
    $('compare-changed').innerHTML = '';
    return;
  }
  const cmp = compareVersions(x, y, opps, $('compare-seed').value.trim() || 'compare-1');
  const resultCell = (r) => `<span class="${r.result}">${r.result}</span> ${r.score}¢ : ${r.oppScore}¢`;
  $('compare-table').innerHTML = `<div class="scroll-x"><table>
    <thead><tr><th>Opponent (same seed for both)</th><th>${esc(botName(x))} (X)</th>
    <th>${esc(botName(y))} (Y)</th><th>Score Δ (Y − X)</th><th>Result changed?</th></tr></thead>
    <tbody>${cmp.perOpponent.map((r) => `<tr>
      <td>${esc(botName(r.opponent))} <span class="sub mono">${esc(r.seed)}</span></td>
      <td>${resultCell(r.x)} <span class="sub mono">#${r.x.hash}</span></td>
      <td>${resultCell(r.y)} <span class="sub mono">#${r.y.hash}</span></td>
      <td><b>${r.scoreDelta >= 0 ? '+' : ''}${r.scoreDelta}¢</b></td>
      <td>${r.resultChanged ? '<span class="draw">yes</span>' : 'no'}</td></tr>`).join('')}
      <tr class="champion"><td>Total over ${opps.length} opponents</td>
      <td>${cmp.totals.x}¢</td><td>${cmp.totals.y}¢</td>
      <td>${cmp.totals.delta >= 0 ? '+' : ''}${cmp.totals.delta}¢</td><td></td></tr>
    </tbody></table></div>`;
  $('compare-changed').innerHTML = cmp.changedOrders.length === 0
    ? '<p class="hint">No order changed outcome — the two versions bid identically here.</p>'
    : `<p class="hint">${cmp.changedOrders.length} of ${opps.length * 60} orders changed
       (different bid, different winner, or different profit).</p>
       <div class="scroll-x"><table>
       <thead><tr><th>Vs</th><th>Match · order</th><th>Size / cap</th>
       <th>${esc(botName(x))} bid</th><th>${esc(botName(y))} bid</th>
       <th>${esc(botName(x))} outcome</th><th>${esc(botName(y))} outcome</th></tr></thead>
       <tbody>${cmp.changedOrders.slice(0, 60).map((c) => `<tr>
         <td>${esc(botName(c.opponent))}</td>
         <td>M${c.match} · #${c.order}</td>
         <td>${c.size} / ${c.priceCap}¢</td>
         <td>${c.xBid === null ? 'pass' : c.xBid + '¢'}</td>
         <td>${c.yBid === null ? 'pass' : c.yBid + '¢'}</td>
         <td>${c.xWon ? `<span class="win">won +${c.xProfit}¢</span>` : '—'}</td>
         <td>${c.yWon ? `<span class="win">won +${c.yProfit}¢</span>` : '—'}</td></tr>`).join('')}
       </tbody></table></div>
       ${cmp.changedOrders.length > 60 ? `<p class="hint">Showing first 60 of ${cmp.changedOrders.length} changed orders.</p>` : ''}`;
}
$('compare-run').addEventListener('click', runCompareView);
$('compare-x').addEventListener('change', refreshOpponentPicks);
$('compare-y').addEventListener('change', refreshOpponentPicks);

// ------------------------------------------------------------------- dev
$('dev-bots').innerHTML = BOTS.map((b) => `
  <div class="bot-doc"><b>${esc(b.name)}</b><span class="tag">${esc(b.tagline)}</span>
  <p>${esc(b.description)}</p></div>`).join('');

function devLog() {
  return runDuel($('dev-seed').value.trim() || 'arena-1', $('dev-a').value, $('dev-b').value);
}
$('dev-export').addEventListener('click', () => {
  const log = devLog();
  $('dev-json').value = JSON.stringify(log, null, 2);
  $('dev-status').textContent =
    `Exported ${log.seed}: ${botName(log.botA)} vs ${botName(log.botB)}, hash ${log.hash}, ` +
    `${log.totals[log.botA]}¢ : ${log.totals[log.botB]}¢.`;
});
$('dev-download').addEventListener('click', () => {
  if (!$('dev-json').value.trim()) $('dev-export').click();
  const blob = new Blob([$('dev-json').value], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'botarena-duel-log.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
function importLogText(text) {
  let log;
  try {
    log = JSON.parse(text);
  } catch (err) {
    $('dev-status').textContent = 'Import failed: not valid JSON (' + err.message + ').';
    return;
  }
  const check = validateLog(log);
  if (!check.ok) {
    $('dev-status').textContent = 'Import rejected: ' + check.errors.join('; ') + '.';
    return;
  }
  $('dev-status').textContent =
    `Imported and verified: seed ${log.seed}, hash ${log.hash} matches contents. ` +
    'Opening it in Replay…';
  $('replay-seed').value = log.seed;
  fillBotSelect($('replay-a'), log.botA);
  fillBotSelect($('replay-b'), log.botB);
  replayLoad(log);
  showView('replay');
}
$('dev-import').addEventListener('click', () => importLogText($('dev-json').value));
$('dev-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  $('dev-json').value = text;
  importLogText(text);
});

// ------------------------------------------------------------------ init
fillBotSelect($('arena-a'), 'taktik');
fillBotSelect($('arena-b'), 'marge');
fillBotSelect($('replay-a'), 'taktik');
fillBotSelect($('replay-b'), 'marge');
fillBotSelect($('compare-x'), 'sprint');
fillBotSelect($('compare-y'), 'taktik');
fillBotSelect($('dev-a'), 'taktik');
fillBotSelect($('dev-b'), 'marge');
refreshOpponentPicks();
arenaNew();
replayLoad();
runLeagueView();
runCompareView();

// Deep links (also how the screenshots were taken):
//   #view=replay&seed=arena-1&a=taktik&b=marge&step=42
//   #view=arena&seed=final-7&a=sprint&b=waechter&step=17
//   #view=league | #view=compare&x=sprint&y=taktik&seed=compare-1
(function applyHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const view = params.get('view');
  if (!view) return;
  const seed = params.get('seed');
  const step = Math.max(0, Math.min(60, Number(params.get('step') || 0)));
  if (view === 'arena') {
    if (params.get('a')) fillBotSelect($('arena-a'), params.get('a'));
    if (params.get('b')) fillBotSelect($('arena-b'), params.get('b'));
    if (seed) $('arena-seed').value = seed;
    arenaNew();
    arena.shown = step;
    renderDuel('arena', arena.log, arena.shown);
    syncPlayButton();
  } else if (view === 'replay') {
    if (params.get('a')) fillBotSelect($('replay-a'), params.get('a'));
    if (params.get('b')) fillBotSelect($('replay-b'), params.get('b'));
    if (seed) $('replay-seed').value = seed;
    replayLoad();
    replay.shown = step;
    renderDuel('replay', replay.log, replay.shown);
  } else if (view === 'compare') {
    if (params.get('x')) fillBotSelect($('compare-x'), params.get('x'));
    if (params.get('y')) fillBotSelect($('compare-y'), params.get('y'));
    if (seed) $('compare-seed').value = seed;
    refreshOpponentPicks();
    runCompareView();
  } else if (view === 'league' && seed) {
    $('league-seed').value = seed;
    runLeagueView();
  }
  showView(view);
})();
