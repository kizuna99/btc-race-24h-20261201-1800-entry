// BTC race bot for the 20261201-1800 edition: early trend entry with
// catastrophe-only exits (the v4 design measured in this project's prep).
//
// Reasoning, in short: on a trending window every routine exit pays the
// round trip again (about a quarter of a percent at full size) and then
// misses the rest of the move, so this bot enters as soon as a trend is
// actually present and then simply sits. The only exits guard against a
// genuine reversal, not against noise:
//   - Entry: the close is above EMA(60) and EMA(20) is above EMA(60);
//     the first qualifying bar buys with 99% of the cash on hand.
//   - Hard stop: the position's value at the latest close falls to
//     96.5% of its cost, roughly 3.2% under the fill price once the buy
//     drag is counted.
//   - Trailing catastrophe stop: the close falls 4% under the highest
//     close seen since entry.
//   - At most four round trips, thirty bars of cooldown after an exit,
//     no new entry at or after bar 1380, and every order capped at
//     500 bps of slippage.
// Long-only, one position, $1,000 of paper capital. The EMAs are plain
// float64 recurrences, so two runs on the same bars give the same
// orders; the bot reads only what the harness sends it.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const FAST_SPAN = 20;
const SLOW_SPAN = 60;
const WARMUP_BARS = SLOW_SPAN + 10;
const HARD_STOP_NUM = 965n;
const HARD_STOP_DEN = 1000n;
const TRAIL_DROP = 0.04;
const COOLDOWN_BARS = 30;
const MAX_ROUND_TRIPS = 4;
const LAST_ENTRY_SEQ = 1380;
const CASH_FRACTION = 99n;
const SLIPPAGE_CAP_BPS = 500;

let barsSeen = 0;
let emaFast: number | null = null;
let emaSlow: number | null = null;
let peakSinceEntry: number | null = null;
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
      const valueNow = state.value(SYMBOL, position.qty);
      // Integer-exact hard stop: value <= 96.5% of cost, no float rounding
      // at the boundary, so the decision is identical on every run.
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
    if (seq >= LAST_ENTRY_SEQ || completedTrips >= MAX_ROUND_TRIPS) return [];
    if (seq - seqOfLastExit < COOLDOWN_BARS) return [];
    if (seq - seqOfLastBuy < 3) return [];

    const trendPresent = closeNow > emaSlow && emaFast > emaSlow;
    if (!trendPresent) return [];

    const notional = (state.cash * CASH_FRACTION) / 100n;
    if (notional < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    seqOfLastBuy = seq;
    return [
      { side: 'buy', symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: SLIPPAGE_CAP_BPS },
    ];
  },
});
