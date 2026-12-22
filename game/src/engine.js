// BotArena engine — deterministic sealed-bid delivery-order duels.
// Pure functions, no DOM, no network, no Math.random, no Date. The same
// seed + the same two bots always produce the identical duel log, in the
// browser and under Node (the self-test imports this file directly).
//
// Rules (the whole game):
//   * One duel = one sequence of exactly 30 delivery orders, played twice:
//     match 1 with bot A in seat 1 / bot B in seat 2, then match 2 over the
//     identical order sequence with the seats swapped.
//   * Each order needs 1-5 capacity and has a price cap of 8-28 cents.
//   * Each bot starts every match with 24 capacity. Fulfilling an order
//     costs 3 cents per capacity unit.
//   * On every order both bots see the order size, the price cap and their
//     own remaining capacity, then submit a hidden integer bid or pass.
//   * A bid is valid only if it is an integer, strictly above cost
//     (3 * size), at or below the price cap, and the bot still has enough
//     capacity for the order.
//   * The lowest valid bid wins the order; a tie goes to the fixed seat
//     priority (seat 1). The winner spends the capacity and earns
//     bid - cost. Nobody valid -> the order lapses.
//   * The duel winner is the higher total score over both matches;
//     equal totals are a draw.

export const ORDERS_PER_MATCH = 30;
export const START_CAPACITY = 24;
export const COST_PER_CAPACITY = 3;
export const MIN_SIZE = 1;
export const MAX_SIZE = 5;
export const MIN_PRICE_CAP = 8;
export const MAX_PRICE_CAP = 28;

// ---------------------------------------------------------------- hashing

/** FNV-1a 32-bit over a string, as 8 hex chars. */
export function fnv1a(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= text.charCodeAt(i) >> 8;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Canonical JSON: sorted keys, no spaces — one spelling per value. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

/** Short readable hash of a duel log (the log without its own hash field). */
export function logHash(log) {
  const { hash, ...rest } = log;
  return fnv1a(canonicalJson(rest));
}

// ------------------------------------------------------------------- PRNG

/** Seed string -> uint32 (FNV-1a based, then a final avalanche). */
export function seedToInt(seed) {
  let h = 0x811c9dc5;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}

/** mulberry32: tiny deterministic PRNG, returns floats in [0, 1). */
export function mulberry32(intSeed) {
  let a = intSeed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 30 orders of a duel, derived only from the seed. */
export function ordersForSeed(seed) {
  const rng = mulberry32(seedToInt('botarena-orders:' + String(seed)));
  const orders = [];
  for (let i = 0; i < ORDERS_PER_MATCH; i++) {
    const size = MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1));
    const priceCap = MIN_PRICE_CAP + Math.floor(rng() * (MAX_PRICE_CAP - MIN_PRICE_CAP + 1));
    orders.push({ size, priceCap });
  }
  return orders;
}

// ------------------------------------------------------------------- bots
//
// Bot interface (also documented on the Developer page):
//   create(seed, seat) -> bid(state) -> integer bid in cents, or null to pass.
// `state` is everything a bot may see on one order:
//   { orderIndex, ordersTotal, ordersRemaining, size, priceCap, cost,
//     costPerCapacity, myCapacity, myScore, seat }
// Bots never see the opponent's bid, capacity or score (sealed bid).
// A bot must be deterministic for a given (seed, seat): no Math.random.

function clampBid(state, bid) {
  if (bid === null || bid === undefined) return null;
  if (state.size > state.myCapacity) return null;
  if (state.priceCap <= state.cost) return null; // no profitable valid bid exists
  return Math.max(state.cost + 1, Math.min(state.priceCap, Math.round(bid)));
}

export const BOTS = [
  {
    id: 'sprint',
    name: 'Sprint',
    tagline: 'Low price, high volume',
    description:
      'Bids barely above cost (cost + 1 + 15% of the margin) on every order it can ' +
      'carry. Wins almost every contested order, but earns little each time and burns ' +
      'through its 24 capacity fast.',
    create() {
      return (state) => clampBid(state, state.cost + 1 + Math.round((state.priceCap - state.cost) * 0.15));
    },
  },
  {
    id: 'marge',
    name: 'Marge',
    tagline: 'Margin or nothing',
    description:
      'Only bids when the price cap leaves at least 4 cents of margin, and then asks ' +
      'for a little over half of that margin. Loses cheap orders on purpose, keeps ' +
      'capacity for the profitable ones.',
    create() {
      return (state) => {
        const margin = state.priceCap - state.cost;
        if (margin < 4) return null;
        return clampBid(state, state.cost + Math.max(3, Math.round(margin * 0.55)));
      };
    },
  },
  {
    id: 'taktik',
    name: 'Taktik',
    tagline: 'Prices by scarcity',
    description:
      'Watches its remaining capacity against the orders still to come. Capacity-rich ' +
      'late in the match it bids aggressively; capacity-poor it raises its margin ' +
      'demand and skips bulky low-margin orders.',
    create() {
      return (state) => {
        const margin = state.priceCap - state.cost;
        if (margin < 1) return null;
        const perOrder = state.myCapacity / Math.max(1, state.ordersRemaining);
        let frac;
        if (perOrder > 1.1) frac = 0.08; // plenty of capacity: grab volume
        else if (perOrder > 0.7) frac = 0.18;
        else if (perOrder > 0.4) frac = 0.32;
        else frac = 0.5; // scarce: only worth it at a fat margin
        if (perOrder <= 0.4 && margin < 4) return null;
        if (state.size >= 4 && perOrder <= 0.7 && margin < 6) return null;
        return clampBid(state, state.cost + Math.max(1, Math.round(margin * frac)));
      };
    },
  },
  {
    id: 'zufall-fix',
    name: 'Zufall-fix',
    tagline: 'Seeded dice, fixed forever',
    description:
      'A pseudo-random bidder whose dice are seeded by the duel seed and seat, so its ' +
      '"random" bids replay exactly. Passes about one order in five, otherwise bids ' +
      'uniformly between cost + 1 and the price cap.',
    create(seed, seat) {
      const rng = mulberry32(seedToInt('botarena-zufall:' + String(seed) + ':seat' + seat));
      return (state) => {
        const roll = rng();
        if (state.size > state.myCapacity || state.priceCap <= state.cost) return null;
        if (roll < 0.2) return null;
        const span = state.priceCap - state.cost; // bids cost+1 .. priceCap
        return state.cost + 1 + Math.floor(rng() * span);
      };
    },
  },
  {
    id: 'waechter',
    name: 'Wächter',
    tagline: 'Small parcels, steady margin',
    description:
      'Guards its capacity: takes only orders of size 1-2 (size 3 when the margin is ' +
      'fat), asks for roughly half the available margin, and is still standing with ' +
      'capacity left when the sprinters run dry.',
    create() {
      return (state) => {
        const margin = state.priceCap - state.cost;
        if (margin < 3) return null;
        if (state.size > 3) return null;
        if (state.size === 3 && margin < 9) return null;
        return clampBid(state, state.cost + Math.max(2, Math.round(margin * 0.45)));
      };
    },
  },
];

export function botById(id) {
  const bot = BOTS.find((b) => b.id === id);
  if (!bot) throw new Error('unknown bot: ' + id);
  return bot;
}

// ------------------------------------------------------------------ duel

/** Why a bid does not count, or null when it is valid. */
export function invalidReason(bid, state) {
  if (bid === null || bid === undefined) return 'pass';
  if (!Number.isInteger(bid)) return 'not-an-integer';
  if (bid <= state.cost) return 'at-or-below-cost';
  if (bid > state.priceCap) return 'above-price-cap';
  if (state.size > state.myCapacity) return 'not-enough-capacity';
  return null;
}

const REASON_TEXT = {
  'lower-bid': 'lower valid bid wins',
  'tie-seat-priority': 'tied bids — seat 1 has fixed priority',
  'only-valid-bid': 'only valid bid',
  'both-pass': 'both bots passed — order lapses',
  'no-valid-bid': 'no valid bid — order lapses',
};

export function reasonText(code) {
  return REASON_TEXT[code] || code;
}

/**
 * One match: `seat1Id` in seat 1 (tie priority), `seat2Id` in seat 2,
 * over the given orders. Bot instances are created fresh from the seed.
 */
export function runMatch(seed, orders, seat1Id, seat2Id) {
  const bidders = [botById(seat1Id).create(seed, 1), botById(seat2Id).create(seed, 2)];
  const ids = [seat1Id, seat2Id];
  const capacity = [START_CAPACITY, START_CAPACITY];
  const score = [0, 0];
  const rounds = [];

  for (let i = 0; i < orders.length; i++) {
    const { size, priceCap } = orders[i];
    const cost = COST_PER_CAPACITY * size;
    const states = [0, 1].map((s) => ({
      orderIndex: i,
      ordersTotal: orders.length,
      ordersRemaining: orders.length - i,
      size,
      priceCap,
      cost,
      costPerCapacity: COST_PER_CAPACITY,
      myCapacity: capacity[s],
      myScore: score[s],
      seat: s + 1,
    }));
    const bids = [bidders[0](states[0]), bidders[1](states[1])];
    const invalid = [invalidReason(bids[0], states[0]), invalidReason(bids[1], states[1])];
    const valid = [invalid[0] === null, invalid[1] === null];

    let winnerSeat = null; // 1 | 2 | null
    let reason;
    if (valid[0] && valid[1]) {
      if (bids[0] < bids[1]) { winnerSeat = 1; reason = 'lower-bid'; }
      else if (bids[1] < bids[0]) { winnerSeat = 2; reason = 'lower-bid'; }
      else { winnerSeat = 1; reason = 'tie-seat-priority'; }
    } else if (valid[0] || valid[1]) {
      winnerSeat = valid[0] ? 1 : 2;
      reason = 'only-valid-bid';
    } else {
      reason = bids[0] == null && bids[1] == null ? 'both-pass' : 'no-valid-bid';
    }

    let profit = 0;
    if (winnerSeat !== null) {
      const w = winnerSeat - 1;
      profit = bids[w] - cost;
      capacity[w] -= size;
      score[w] += profit;
    }

    rounds.push({
      index: i,
      size,
      priceCap,
      cost,
      bids: [bids[0] ?? null, bids[1] ?? null],
      invalid,
      winnerSeat,
      winnerBot: winnerSeat === null ? null : ids[winnerSeat - 1],
      reason,
      profit,
      capacityAfter: [capacity[0], capacity[1]],
      scoreAfter: [score[0], score[1]],
    });
  }

  return {
    seat1: seat1Id,
    seat2: seat2Id,
    rounds,
    scores: { [seat1Id]: score[0], [seat2Id]: score[1] },
    capacityLeft: { [seat1Id]: capacity[0], [seat2Id]: capacity[1] },
  };
}

/**
 * A full duel: the seed's 30 orders played twice, seats swapped.
 * Returns the complete duel log including its short hash.
 */
export function runDuel(seed, botAId, botBId) {
  const orders = ordersForSeed(seed);
  const match1 = runMatch(seed, orders, botAId, botBId);
  const match2 = runMatch(seed, orders, botBId, botAId);
  const totals = {
    [botAId]: match1.scores[botAId] + match2.scores[botAId],
    [botBId]: match1.scores[botBId] + match2.scores[botBId],
  };
  const winner =
    totals[botAId] > totals[botBId] ? botAId : totals[botBId] > totals[botAId] ? botBId : null;
  const log = {
    format: 'botarena-duel-log/v1',
    seed: String(seed),
    botA: botAId,
    botB: botBId,
    rules: {
      ordersPerMatch: ORDERS_PER_MATCH,
      startCapacity: START_CAPACITY,
      costPerCapacity: COST_PER_CAPACITY,
      tieBreak: 'seat-1-priority',
      seatsSwappedSecondMatch: true,
    },
    orders,
    matches: [match1, match2],
    totals,
    winner, // bot id, or null for a draw
  };
  log.hash = logHash(log);
  return log;
}

/** Flatten a duel log into 60 steps (match 1 rounds, then match 2 rounds). */
export function duelSteps(log) {
  const steps = [];
  log.matches.forEach((match, m) => {
    match.rounds.forEach((round) => steps.push({ matchIndex: m, match, round }));
  });
  return steps;
}

/**
 * Running totals (botA / botB) after the first `upto` steps of a duel,
 * plus each bot's capacity in the match the step belongs to.
 */
export function stateAfterSteps(log, upto) {
  const steps = duelSteps(log);
  const totals = { [log.botA]: 0, [log.botB]: 0 };
  let capacity = { [log.botA]: START_CAPACITY, [log.botB]: START_CAPACITY };
  for (let i = 0; i < Math.min(upto, steps.length); i++) {
    const { match, round } = steps[i];
    if (round.winnerBot) totals[round.winnerBot] += round.profit;
    capacity = {
      [match.seat1]: round.capacityAfter[0],
      [match.seat2]: round.capacityAfter[1],
    };
  }
  return { totals, capacity };
}

// ------------------------------------------------------------ leaderboard

/**
 * Round-robin league: every pair of built-in bots plays one duel (which
 * already covers both seats) on a seed derived from the pair.
 * League points: win 3, draw 1, loss 0. Sorted by points, then avg score.
 */
export function runLeague(seedPrefix = 'league') {
  const table = new Map(
    BOTS.map((b) => [
      b.id,
      { bot: b.id, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0, scoreAgainst: 0 },
    ]),
  );
  const duels = [];
  for (let i = 0; i < BOTS.length; i++) {
    for (let j = i + 1; j < BOTS.length; j++) {
      const a = BOTS[i].id;
      const b = BOTS[j].id;
      const seed = `${seedPrefix}-${a}-vs-${b}`;
      const log = runDuel(seed, a, b);
      duels.push({ seed, botA: a, botB: b, totals: log.totals, winner: log.winner, hash: log.hash });
      for (const [me, opp] of [[a, b], [b, a]]) {
        const row = table.get(me);
        row.played += 1;
        row.scoreFor += log.totals[me];
        row.scoreAgainst += log.totals[opp];
        if (log.winner === me) { row.won += 1; row.points += 3; }
        else if (log.winner === null) { row.drawn += 1; row.points += 1; }
        else row.lost += 1;
      }
    }
  }
  const rows = [...table.values()].map((r) => ({
    ...r,
    avgScore: r.played ? r.scoreFor / r.played : 0,
    diff: r.scoreFor - r.scoreAgainst,
  }));
  rows.sort((x, y) => y.points - x.points || y.avgScore - x.avgScore || y.diff - x.diff);
  return { rows, duels };
}

// ------------------------------------------------------- version compare

/**
 * Compare bot X and bot Y against the same opponents on the same seeds.
 * For each opponent both versions play a full duel on the identical seed,
 * so any difference comes from the bot, not the orders. Returns per-opponent
 * results plus the list of individual orders whose outcome changed.
 */
export function compareVersions(botXId, botYId, opponentIds, seedBase = 'compare') {
  const perOpponent = [];
  const changedOrders = [];
  for (const opp of opponentIds) {
    const seed = `${seedBase}-vs-${opp}`;
    const logX = runDuel(seed, botXId, opp);
    const logY = runDuel(seed, botYId, opp);
    const outcome = (log, me) =>
      log.winner === me ? 'win' : log.winner === null ? 'draw' : 'loss';
    perOpponent.push({
      opponent: opp,
      seed,
      x: { score: logX.totals[botXId], oppScore: logX.totals[opp], result: outcome(logX, botXId), hash: logX.hash },
      y: { score: logY.totals[botYId], oppScore: logY.totals[opp], result: outcome(logY, botYId), hash: logY.hash },
      scoreDelta: logY.totals[botYId] - logX.totals[botXId],
      resultChanged: outcome(logX, botXId) !== outcome(logY, botYId),
    });
    // Order-by-order diff from the compared bot's point of view. In both
    // duels the compared bot is botA, so seat layout is identical.
    for (let m = 0; m < 2; m++) {
      for (let i = 0; i < ORDERS_PER_MATCH; i++) {
        const rx = logX.matches[m].rounds[i];
        const ry = logY.matches[m].rounds[i];
        const view = (r, me) => ({
          bid: r.winnerBot === me || true ? (m === 0 ? r.bids[0] : r.bids[1]) : null,
          won: r.winnerBot === me,
          profit: r.winnerBot === me ? r.profit : 0,
        });
        const vx = view(rx, botXId);
        const vy = view(ry, botYId);
        if (vx.won !== vy.won || vx.profit !== vy.profit || vx.bid !== vy.bid) {
          changedOrders.push({
            opponent: opp,
            seed,
            match: m + 1,
            order: i + 1,
            size: rx.size,
            priceCap: rx.priceCap,
            xBid: vx.bid,
            yBid: vy.bid,
            xWon: vx.won,
            yWon: vy.won,
            xProfit: vx.profit,
            yProfit: vy.profit,
          });
        }
      }
    }
  }
  const sum = (k) => perOpponent.reduce((s, r) => s + r[k].score, 0);
  return {
    botX: botXId,
    botY: botYId,
    opponents: opponentIds,
    perOpponent,
    changedOrders,
    totals: { x: sum('x'), y: sum('y'), delta: sum('y') - sum('x') },
  };
}

// ------------------------------------------------------------ log import

/** Validate an imported duel log; returns {ok, errors[], hashMatches}. */
export function validateLog(log) {
  const errors = [];
  if (!log || typeof log !== 'object') return { ok: false, errors: ['not a JSON object'], hashMatches: false };
  if (log.format !== 'botarena-duel-log/v1') errors.push('format is not botarena-duel-log/v1');
  if (typeof log.seed !== 'string') errors.push('seed missing');
  if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_MATCH)
    errors.push('orders must be exactly ' + ORDERS_PER_MATCH);
  if (!Array.isArray(log.matches) || log.matches.length !== 2) errors.push('matches must be 2');
  else {
    log.matches.forEach((m, i) => {
      if (!Array.isArray(m.rounds) || m.rounds.length !== ORDERS_PER_MATCH)
        errors.push(`match ${i + 1} must have ${ORDERS_PER_MATCH} rounds`);
    });
    if (log.matches[0] && log.matches[1]) {
      if (log.matches[0].seat1 !== log.matches[1].seat2 || log.matches[0].seat2 !== log.matches[1].seat1)
        errors.push('second match does not swap seats');
    }
  }
  const hashMatches = typeof log.hash === 'string' && logHash(log) === log.hash;
  if (!hashMatches) errors.push('hash does not match log contents');
  return { ok: errors.length === 0, errors, hashMatches };
}
