// BTC Ledger bot — make.fun bounty u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4
//
// Strategy in one line: only buy a strong, confirmed 3-hour uptrend in ETH/SOL/RAY
// quoted in BTC, hold it with a 2% trailing stop / 2% stop-loss, and otherwise sit
// in BTC. Few trades, small size, drawdown first. See STRATEGY.md for the full
// reasoning, parameters and practice-window results.
//
// Protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   In:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//        Prices are integer strings in pBTC per whole unit; one line per asset per
//        15-minute step, in the order ETH, SOL, RAY. BTC itself is never sent.
//   Out: exactly one decision per input line, flushed before the next line is read:
//        {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//        N is a whole number 20..100 (% of total holdings). Anything else counts as hold.
//   Read lines until stdin ends, then exit. Deterministic: no randomness, no time,
//   no network, no floats that depend on the machine — the two grading runs agree.
//
// Grader runs `node /bot/main.ts` with this directory mounted at /bot (Node 22).
// One file, no imports, erasable TypeScript.

const STEP_MS = 15 * 60_000;
const HOLD = { action: "hold" } as const;

// --- Parameters (chosen on the practice window, see STRATEGY.md) ---
const WARMUP = 24; // candles (6h) before any signal
const EMA_FAST_N = 8; // 2h
const EMA_SLOW_N = 24; // 6h
const MOM12_BUY = 0.02; // 3h log-return must exceed +2% to enter
const MOM12_FALLBACK = 0.003; // late-window fallback (see below)
const MOM4_BUY = 0.0; // 1h log-return must be non-negative
const SPIKE_CAP = 0.012; // do not chase a single candle up more than +1.2%
const BUY_PCT = 20; // % of total holdings per entry (the minimum)
const TRAIL = 0.02; // sell if price falls 2% from its peak since entry
const STOP = 0.02; // sell if price falls 2% below entry
const MOM12_SELL = -0.01; // sell if 3h momentum turns below -1%
const TAKE_PROFIT = 0.06; // sell a +6% winner whose 1h momentum has stalled
const COOLDOWN = 8; // steps (2h) after a sell before re-entering the same asset
const FALLBACK_STEP = 240; // if no buy has been decided by step 240, relax the
// entry bar once: an entry with no filled trade ranks below every entry that
// traded and takes no prize, so one small, still trend-filtered trade beats none.
const LAST_TRADE_STEP = 286; // an order decided on step 287 never fills

interface AssetView {
  logs: number[]; // log closes, one per candle seen
  emaFast: number;
  emaSlow: number;
  held: boolean;
  pending: { side: "buy" | "sell"; t: number } | null;
  entry: number; // log price at fill (the next candle's open), 0 when flat
  peak: number; // highest log close since entry
  cooldownUntil: number; // step index
}

const views = new Map<string, AssetView>();
let stepIndex = -1;
let lastT = -1;
let buysDecided = 0;

function viewFor(asset: string): AssetView {
  let v = views.get(asset);
  if (v === undefined) {
    v = {
      logs: [],
      emaFast: 0,
      emaSlow: 0,
      held: false,
      pending: null,
      entry: 0,
      peak: 0,
      cooldownUntil: -1,
    };
    views.set(asset, v);
  }
  return v;
}

function emaUpdate(prev: number, value: number, n: number): number {
  const k = 2 / (n + 1);
  return value * k + prev * (1 - k);
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  if (tNum !== lastT) {
    stepIndex += 1;
    lastT = tNum;
  }
  const v = viewFor(asset as string);

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected and
  // nothing changed. Either way the pending slot is now spent.
  if (v.pending !== null && tNum === v.pending.t + STEP_MS) {
    v.held = v.pending.side === "buy";
    if (v.held) {
      // Filled at this candle's open; use the open as the entry price.
      v.entry = Math.log(Number(open));
      v.peak = v.entry;
    } else {
      v.entry = 0;
      v.peak = 0;
    }
  }
  v.pending = null;

  const closeNum = Number(close);
  if (!(closeNum > 0)) return HOLD; // a zero/negative close would poison log/EMA state
  const logClose = Math.log(closeNum);
  v.logs.push(logClose);
  if (v.logs.length === 1) {
    v.emaFast = logClose;
    v.emaSlow = logClose;
  } else {
    v.emaFast = emaUpdate(v.emaFast, logClose, EMA_FAST_N);
    v.emaSlow = emaUpdate(v.emaSlow, logClose, EMA_SLOW_N);
  }
  if (v.held && logClose > v.peak) v.peak = logClose;
  if (stepIndex >= LAST_TRADE_STEP) return HOLD;
  if (v.logs.length < WARMUP) return HOLD;

  const n = v.logs.length;
  const mom12 = logClose - v.logs[n - 13];
  const mom4 = logClose - v.logs[n - 5];
  const last = logClose - v.logs[n - 2];

  if (!v.held) {
    const trendUp = v.emaFast > v.emaSlow;
    const strong =
      mom12 > MOM12_BUY && mom4 > MOM4_BUY && trendUp && last < SPIKE_CAP;
    const fallback =
      buysDecided === 0 &&
      stepIndex >= FALLBACK_STEP &&
      mom12 > MOM12_FALLBACK &&
      trendUp &&
      last < SPIKE_CAP;
    if (stepIndex >= v.cooldownUntil && (strong || fallback)) {
      v.pending = { side: "buy", t: tNum };
      buysDecided += 1;
      return { action: "buy", pct: BUY_PCT };
    }
    return HOLD;
  }

  // Held: exit on trailing stop, stop-loss, momentum reversal, EMA flip with
  // negative 1h momentum, or a stalled +6% winner.
  const gain = logClose - v.entry;
  const fromPeak = logClose - v.peak;
  if (
    fromPeak < -TRAIL ||
    gain < -STOP ||
    mom12 < MOM12_SELL ||
    (v.emaFast < v.emaSlow && mom4 < 0) ||
    (gain > TAKE_PROFIT && mom4 <= 0.001)
  ) {
    v.pending = { side: "sell", t: tNum };
    v.cooldownUntil = stepIndex + 1 + COOLDOWN;
    return { action: "sell", pct: 100 };
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString("utf8");
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
  }
}
