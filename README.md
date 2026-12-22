[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/xbbmax1/botarena-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/xbbmax1/botarena-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

# BotArena — a replayable sealed-bid duel arena

A complete, offline browser app. Open `game/index.html` in desktop Chrome and play —
no build step, no server, no network requests.

## The game

Deterministic bots bid blind on delivery orders:

- One duel = exactly **30 orders**, played twice over the identical order sequence
  with the **seats swapped** for the second match.
- Each order needs **1–5 capacity** and has a **price cap of 8–28 cents**.
- Each bot starts every match with **24 capacity**; fulfilling an order costs
  **3 cents per capacity unit**.
- On each order both bots see the order size, the price cap and their own remaining
  capacity, then submit a hidden integer bid or pass.
- A bid is valid only if it is an integer, strictly above cost, at or below the
  price cap, and the bot still has enough capacity.
- The **lowest valid bid wins**; a tie goes to the fixed seat priority (seat 1).
  The winner spends the capacity and earns `bid − cost`.
- The duel winner is the higher total over both matches; equal totals are a draw.

Everything is derived from the duel seed, so the same seed and the same two bots
always produce the identical duel log — fingerprinted by a short hash shown in the
arena and replay views.

## The five views

1. **Arena live duel** — pick bot A, bot B and a seed; play / pause / step forward /
   step back through all 60 orders (30 + 30 seat-swapped), watching both bids, the
   winner, remaining capacity and the live score.
2. **Replay** — open any finished duel by seed and step through it order by order,
   with the reason each order was won or lost. Seed and duel-log hash stay on screen.
3. **Leaderboard** — round-robin league of all built-in bots; every pair plays a
   full duel (both seats). Wins/draws/losses, league points (win 3, draw 1) and
   average score per duel.
4. **Version comparison** — bot X vs bot Y against the same three opponents on the
   same seeds: score difference, result changes, and the list of individual orders
   whose outcome changed.
5. **Developer** — the bot interface (`create(seed, seat) → bid(state) → integer | null`),
   documentation of the built-in bots, and full duel-log JSON export / import
   (imports are hash-verified and open in Replay).

## Built-in bots

- **Sprint** — low price, high volume; bids barely above cost and burns capacity fast.
- **Marge** — margin or nothing; only bids when the cap leaves real margin.
- **Taktik** — prices by scarcity: remaining capacity vs orders still to come.
- **Zufall-fix** — seeded pseudo-random bids that replay exactly.
- **Wächter** — small parcels, steady margin; guards its capacity.

## Layout

- `game/index.html` — the app page (static, offline; CSS/JS inlined by
  `build.mjs` so it also plays straight from `file://`).
- `game/src/engine.js` — the deterministic engine (pure functions, no DOM):
  orders, bots, duels, league, version comparison, log hashing/validation.
- `game/src/app.js`, `game/src/style.css` — the five views.
- `main.ts` — Node 22 entry point: copies `game/` and `screenshots/` to `/output`
  and writes `/output/dossier.json` with the vendored make.fun library
  (`vendor/makefun-game.ts`, copied verbatim).
- `screenshots/` — four real screenshots of the app (long edge ≤ 1280 px).
- `test.mjs` — headless self-test of the engine (determinism, 30 orders, seat swap,
  leaderboard maths, no external URLs).

After editing `game/src/*`, re-inline with `node build.mjs`.
Run the self-test with `node test.mjs`. Run the entry point locally with
`mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`.

## License

MIT — see `LICENSE`. All code is original; the only vendored file is make.fun's own
`vendor/makefun-game.ts`.
