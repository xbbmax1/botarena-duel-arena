// BotArena headless self-test: node test.mjs
// Verifies determinism, the 30-order / seat-swap structure, bid validity,
// leaderboard maths, version comparison, log validation, and that the app
// references no external URLs.
import { readFileSync, readdirSync } from 'node:fs';
import { buildIndex } from './build.mjs';
import { join } from 'node:path';
import {
  BOTS, runDuel, runLeague, compareVersions, validateLog, logHash,
  ordersForSeed, ORDERS_PER_MATCH, START_CAPACITY, COST_PER_CAPACITY,
} from './game/src/engine.js';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (detail ? ' — ' + detail : '')); }
}

// Determinism: same seed + bots -> identical log and hash, every pairing.
console.log('determinism');
for (const a of BOTS) {
  for (const b of BOTS) {
    if (a.id === b.id) continue;
    const l1 = runDuel('selftest-42', a.id, b.id);
    const l2 = runDuel('selftest-42', a.id, b.id);
    check(`${a.id} vs ${b.id} hash stable`, l1.hash === l2.hash, `${l1.hash} != ${l2.hash}`);
    check(`${a.id} vs ${b.id} log identical`,
      JSON.stringify(l1) === JSON.stringify(l2));
  }
}
const otherSeed = runDuel('selftest-43', 'taktik', 'marge');
const baseSeed = runDuel('selftest-42', 'taktik', 'marge');
check('different seed -> different orders/hash',
  otherSeed.hash !== baseSeed.hash &&
  JSON.stringify(otherSeed.orders) !== JSON.stringify(baseSeed.orders));

// Structure: exactly 30 orders, ranges, seat swap, identical order sequence.
console.log('structure');
const log = runDuel('arena-1', 'taktik', 'marge');
check('exactly 30 orders', log.orders.length === 30 && ORDERS_PER_MATCH === 30);
check('order sizes 1-5, caps 8-28',
  log.orders.every((o) => o.size >= 1 && o.size <= 5 && o.priceCap >= 8 && o.priceCap <= 28));
check('orders derived from seed only',
  JSON.stringify(ordersForSeed('arena-1')) === JSON.stringify(log.orders));
check('two matches of 30 rounds',
  log.matches.length === 2 && log.matches.every((m) => m.rounds.length === 30));
check('seats swapped in match 2',
  log.matches[0].seat1 === 'taktik' && log.matches[0].seat2 === 'marge' &&
  log.matches[1].seat1 === 'marge' && log.matches[1].seat2 === 'taktik');
check('same order sequence in both matches',
  log.matches[0].rounds.every((r, i) =>
    r.size === log.matches[1].rounds[i].size &&
    r.priceCap === log.matches[1].rounds[i].priceCap));

// Rules replayed independently from the log.
console.log('rules');
for (const match of log.matches) {
  const cap = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  let ok = true;
  for (const r of match.rounds) {
    if (r.cost !== COST_PER_CAPACITY * r.size) ok = false;
    const valid = r.bids.map((bid, s) =>
      bid !== null && Number.isInteger(bid) && bid > r.cost &&
      bid <= r.priceCap && r.size <= cap[s]);
    let winner = null;
    if (valid[0] && valid[1]) winner = r.bids[0] <= r.bids[1] ? 1 : 2; // tie -> seat 1
    else if (valid[0] || valid[1]) winner = valid[0] ? 1 : 2;
    if (winner !== r.winnerSeat) ok = false;
    if (winner !== null) {
      cap[winner - 1] -= r.size;
      score[winner - 1] += r.bids[winner - 1] - r.cost;
      if (r.profit !== r.bids[winner - 1] - r.cost) ok = false;
    } else if (r.profit !== 0) ok = false;
    if (r.capacityAfter[0] !== cap[0] || r.capacityAfter[1] !== cap[1]) ok = false;
    if (r.scoreAfter[0] !== score[0] || r.scoreAfter[1] !== score[1]) ok = false;
    if (cap[0] < 0 || cap[1] < 0) ok = false;
  }
  check(`match ${match.seat1} vs ${match.seat2} replays by the rules`, ok);
  check(`match scores recorded`, match.scores[match.seat1] === score[0] &&
    match.scores[match.seat2] === score[1]);
}
check('totals = sum of both matches',
  log.totals.taktik === log.matches[0].scores.taktik + log.matches[1].scores.taktik &&
  log.totals.marge === log.matches[0].scores.marge + log.matches[1].scores.marge);
check('winner is higher total (or draw)',
  (log.totals.taktik > log.totals.marge && log.winner === 'taktik') ||
  (log.totals.marge > log.totals.taktik && log.winner === 'marge') ||
  (log.totals.taktik === log.totals.marge && log.winner === null));
check('hash matches contents', logHash(log) === log.hash);
check('validateLog accepts own log', validateLog(log).ok);
const tampered = JSON.parse(JSON.stringify(log));
tampered.totals.taktik += 1;
check('validateLog rejects tampered log', !validateLog(tampered).ok);

// At least 4 deterministic bots, incl. the four named archetypes.
console.log('bots');
check('at least 4 built-in bots', BOTS.length >= 4, String(BOTS.length));
for (const id of ['sprint', 'marge', 'taktik', 'zufall-fix']) {
  check(`bot ${id} exists`, BOTS.some((b) => b.id === id));
}

// Leaderboard maths recomputed independently.
console.log('leaderboard');
const league = runLeague('league');
check('league duels = all pairs', league.duels.length === (BOTS.length * (BOTS.length - 1)) / 2);
let leagueOk = true;
for (const row of league.rows) {
  const mine = league.duels.filter((d) => d.botA === row.bot || d.botB === row.bot);
  const won = mine.filter((d) => d.winner === row.bot).length;
  const drawn = mine.filter((d) => d.winner === null).length;
  const lost = mine.length - won - drawn;
  const scoreFor = mine.reduce((s, d) => s + d.totals[row.bot], 0);
  if (row.played !== mine.length || row.won !== won || row.drawn !== drawn ||
      row.lost !== lost || row.points !== won * 3 + drawn ||
      row.scoreFor !== scoreFor ||
      Math.abs(row.avgScore - scoreFor / mine.length) > 1e-9) leagueOk = false;
}
check('W/D/L, points (3/1/0), avg score all recompute', leagueOk);
check('league sorted by points then avg score',
  league.rows.every((r, i) => i === 0 ||
    league.rows[i - 1].points > r.points ||
    (league.rows[i - 1].points === r.points && league.rows[i - 1].avgScore >= r.avgScore)));
check('league deterministic', JSON.stringify(runLeague('league')) === JSON.stringify(league));

// Version comparison: same opponents, same seeds.
console.log('version comparison');
const cmp = compareVersions('sprint', 'taktik', ['marge', 'zufall-fix', 'waechter'], 'compare-1');
check('three opponents compared', cmp.perOpponent.length === 3);
check('identical seeds for X and Y',
  cmp.perOpponent.every((r) => r.seed === `compare-1-vs-${r.opponent}`));
check('delta = Y total - X total', cmp.totals.delta === cmp.totals.y - cmp.totals.x);
check('changed orders listed with both bids',
  cmp.changedOrders.length > 0 &&
  cmp.changedOrders.every((c) => 'xBid' in c && 'yBid' in c && c.order >= 1 && c.order <= 30));

// No external URLs anywhere in the app.
console.log('offline');
const appFiles = ['game/index.html', ...readdirSync('game/src').map((f) => 'game/src/' + f)];
for (const file of appFiles) {
  const text = readFileSync(join(process.cwd(), file), 'utf8');
  const external = text.match(/https?:\/\/[^\s"'<>]+/g) || [];
  check(`${file} has no external URL`, external.length === 0, external.join(', '));
  check(`${file} has no fetch/XHR`, !/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(text));
}

// Inline copy in index.html must match game/src/* (file:// playability).
console.log('inline build');
const indexHtml = readFileSync('game/index.html', 'utf8');
const rebuilt = buildIndex(indexHtml,
  readFileSync('game/src/style.css', 'utf8'),
  readFileSync('game/src/engine.js', 'utf8'),
  readFileSync('game/src/app.js', 'utf8'));
check('index.html inline CSS/JS in sync with game/src (run node build.mjs if not)',
  rebuilt === indexHtml);
check('index.html loads no subresource files',
  !/<script[^>]+src=|<link[^>]+href=/.test(indexHtml));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
