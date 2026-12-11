# BTC Ledger — strategy

Bounty: make.fun `u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`
($50, 1st $30 / 2nd $14 / 3rd $6, no entry fee).
Score = final BTC × (1 − worst drawdown), starting from 1 BTC, on 288 fifteen-minute
candles of ETH, SOL and RAY quoted in BTC (final window 2026-12-11 12:15 UTC to
2026-12-14 12:00 UTC, recorded after entries close — it is unseen data).
Every trade pays 0.3% and must be 20–100% of total holdings, filled at the next
candle's open. At least one filled trade is required to take a prize.

## What the practice window taught us

The practice window (2026-12-01 to 2026-12-04, same pools) is the only data we
can see. In it, all three alts rose 7–9% against BTC while BTC itself fell ~11%
in USD — but the rise was uneven, and the house momentum baseline (buy 20% on
every up candle, sell 100% on every down candle, 440 trades) scored only
0.621 BTC: fees alone cost it ~0.23 BTC and its worst drawdown was 21%.

Three facts drive the design:

1. **Fees dominate.** A round trip costs 0.6% plus the 0.3% forced sale at the
   end. A trade needs an expected move well above 1% to be worth it, so the bot
   must trade rarely.
2. **15-minute returns mean-revert slightly** (lag-1 autocorrelation about −0.13
   for ETH/SOL in practice). Chasing single-candle spikes loses money.
3. **Longer momentum is weak but real.** After a +0.5% three-hour move, the next
   candle averaged about +0.06% vs +0.03% unconditional — a small edge that only
   pays if entries are selective and exits protect the downside.

## Rules

Per asset, independently, in log-price space (prices are exact integer pBTC
strings; only the signal math uses floats, deterministically):

- **Warm-up:** no signal before 24 candles (6h).
- **Enter** (buy 20% of total holdings, the minimum) only when all hold:
  - 3-hour log-return (12 candles) > +2.0%
  - 1-hour log-return (4 candles) > 0
  - fast EMA (8 candles, 2h) above slow EMA (24 candles, 6h)
  - last candle's return < +1.2% (do not chase a spike)
- **Exit** (sell 100%) on the first of:
  - price 2% below its peak since entry (trailing stop)
  - price 2% below entry (stop-loss)
  - 3-hour momentum below −1%, or fast EMA below slow EMA with negative 1-hour momentum
  - a +6% winner whose 1-hour momentum has stalled (≤ +0.1%)
- **Cooldown:** 8 steps (2h) after a sell before re-entering the same asset.
- **Late fallback:** if no buy has been decided by step 240, the entry bar drops
  to a +0.3% three-hour move with the trend filter still on. An entry with no
  filled trade ranks below every entry that traded and takes no prize, so one
  small, still-filtered trade is strictly better than none.
- **Position cap:** at most one 20% position per asset, so at most 60% of
  holdings is ever in alts and at least 40% stays in BTC.
- **No trades on the last step** (step 287): an order decided there never fills.

## Practice-window results (local simulator + official grade-local)

| Bot | Score (BTC) | Final BTC | Worst drawdown | Trades |
| --- | --- | --- | --- | --- |
| Hold (0 trades, ineligible) | 1.000 | 1.000 | 0.0% | 0 |
| House momentum baseline | 0.621 | 0.788 | 21.2% | 440 |
| This bot, simulator | 1.023 | 1.032 | 0.9% | 8 |
| This bot, `grade-local --driver process` | _see report_ | | | |

Split-half check (same parameters, fresh 1 BTC each half): first half
0.997, second half 1.023 — the edge is not one lucky trade, and the first half
loses almost nothing (0.4% drawdown, 2 trades), which is the behaviour we want
if the final window trends down: stay mostly in BTC, lose little.

## What we deliberately did not do

- No fitting to the final window (it does not exist yet); parameters were chosen
  from the fee arithmetic and the split-half behaviour, not by maximising the
  full-window practice score. Raising the entry bar to +3% scores 1.021 on
  practice but was rejected as over-tuning to one window's big move.
- No leverage, no full-size bets, no per-candle trading, no randomness, no
  network, no clock: the two grading runs must (and do) agree exactly.
