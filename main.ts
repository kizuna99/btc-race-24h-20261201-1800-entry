// BTC race bot, improvement candidate for the 20261201-1800 edition.
//
// What the standing entry does well is sit: it waits for a confirmed
// uptrend, buys once, and only leaves on a catastrophe. Measurement on
// this edition's dev window showed two places where that design leaves
// money on the table, and this candidate addresses exactly those two:
//
//   1. Late first entry. The trend gate (close above EMA(60) with
//      EMA(20) above EMA(60)) only turns true after the recovery from
//      an early dip is already well under way. A second, earlier gate
//      watches for the recovery itself: the close crosses back above
//      EMA(20) while that average is rising again and the price is
//      still below EMA(60). That is the signature of a dip that has
//      stopped falling, bought at dip prices instead of trend prices.
//      The catastrophe stops below are what make an early entry like
//      this acceptable: if the "recovery" was a dead bounce, the loss
//      is cut near -3.5% and the trip budget ends the experiment.
//   2. Idle cash. The standing entry sizes at 99% of cash for no
//      risk reason; the format's own weight cap is 100% of equity.
//      This candidate deploys the full cash balance on entry.
//
// Everything else is deliberately unchanged in spirit: exits are
// catastrophe-only (a hard stop at 96.5% of cost in integer units, and
// a 4% fall from the highest close since entry), at most four round
// trips, thirty bars of cooldown after an exit, no fresh entry at or
// after bar 1380, and a 500 bps slippage cap on every order. Sweeps on
// this window showed every tighter exit (profit locks, trailing
// stops, late-window locks) churns through the window's ordinary
// 1-2% dips and ends far behind simply holding, so none is included.
//
// Long-only, one position, $1,000 of paper capital. All decisions are
// float64 EMA recurrences plus integer comparisons on the stop, so
// two runs over the same bars produce the same orders.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 20;
const SLOW_SPAN = 60;
const WARMUP_BARS = SLOW_SPAN + 10;
const RISE_LOOKBACK = 10;
const HARD_STOP_NUM = 965n;
const HARD_STOP_DEN = 1000n;
const TRAIL_DROP = 0.04;
const COOLDOWN_BARS = 30;
const MAX_ROUND_TRIPS = 4;
const LAST_ENTRY_SEQ = 1380;
const SLIPPAGE_CAP_BPS = 500;

let barsSeen = 0;
let emaFast: number | null = null;
let emaSlow: number | null = null;
const emaFastTrail: number[] = [];
let peakSinceEntry: number | null = null;
let wasAboveFast = false;
let completedTrips = 0;
let seqOfLastExit = -1_000_000;
let seqOfLastBuy = -1_000_000;

function updateEma(previous: number | null, value: number, span: number): number {
  if (previous === null) return value;
  const weight = 2 / (span + 1);
  return value * weight + previous * (1 - weight);
}

await runBars({
  onBatch(state, batch) {
    let sawOurSymbol = false;
    for (const bar of batch.bars) {
      if (bar.symbol !== SYMBOL) continue;
      sawOurSymbol = true;
      barsSeen += 1;
      const closeValue = Number(bar.c);
      emaFast = updateEma(emaFast, closeValue, FAST_SPAN);
      emaSlow = updateEma(emaSlow, closeValue, SLOW_SPAN);
      // Only the lookback window is ever read back, so the trail is
      // kept at that length instead of growing with the window.
      emaFastTrail.push(emaFast);
      if (emaFastTrail.length > RISE_LOOKBACK + 1) emaFastTrail.shift();
    }
    if (!sawOurSymbol || state.warmingUp) return [];
    if (emaFast === null || emaSlow === null || barsSeen < WARMUP_BARS) return [];

    const latestClose = state.close(SYMBOL);
    if (latestClose === null) return [];
    const closeNow = Number(latestClose);
    const seq = state.seq;

    const position = state.positions.get(SYMBOL);
    if (position !== undefined) {
      if (peakSinceEntry === null || closeNow > peakSinceEntry) {
        peakSinceEntry = closeNow;
      }
      wasAboveFast = closeNow > emaFast;
      const valueNow = state.value(SYMBOL, position.qty);
      const hardStopHit = valueNow * HARD_STOP_DEN <= position.cost * HARD_STOP_NUM;
      const trailHit =
        peakSinceEntry !== null && closeNow <= peakSinceEntry * (1 - TRAIL_DROP);
      if (!hardStopHit && !trailHit) return [];
      completedTrips += 1;
      seqOfLastExit = seq;
      peakSinceEntry = null;
      const orders: OrderInput[] = [
        { side: 'sell', symbol: SYMBOL, qty: position.qty, max_slippage_bps: SLIPPAGE_CAP_BPS },
      ];
      return orders;
    }

    peakSinceEntry = null;
    const aboveFast = closeNow > emaFast;
    const crossedUp = aboveFast && !wasAboveFast;
    wasAboveFast = aboveFast;
    if (seq >= LAST_ENTRY_SEQ || completedTrips >= MAX_ROUND_TRIPS) return [];
    if (seq - seqOfLastExit < COOLDOWN_BARS) return [];
    if (seq - seqOfLastBuy < 3) return [];

    const trendPresent = closeNow > emaSlow && emaFast > emaSlow;
    let recoveryPresent = false;
    if (crossedUp && closeNow < emaSlow && emaFastTrail.length > RISE_LOOKBACK) {
      // "Rising again" is judged against the fast average as it stood
      // RISE_LOOKBACK bars ago: a flat or still-falling average means
      // the cross is noise inside a continuing fall, not a recovery.
      // A stricter slope threshold was measured and rejected: it
      // delayed the entry past the dip prices this gate exists for.
      const emaFastBefore = emaFastTrail[emaFastTrail.length - 1 - RISE_LOOKBACK];
      recoveryPresent = emaFast > emaFastBefore;
    }
    if (!trendPresent && !recoveryPresent) return [];

    const notional = state.cash;
    if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    seqOfLastBuy = seq;
    return [
      { side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: SLIPPAGE_CAP_BPS },
    ];
  },
});
