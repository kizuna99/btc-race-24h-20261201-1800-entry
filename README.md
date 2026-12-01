# btc-race-24h-20261201-1800-entry

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/kizuna99/btc-race-24h-20261201-1800-entry/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/kizuna99/btc-race-24h-20261201-1800-entry/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A long-only cbBTC trading bot for the make.fun BTC Race (24h edition,
20261201-1800). It trades paper money against 1-minute on-chain cbBTC
bars: nothing real is traded.

Strategy: early trend entry with catastrophe-only exits. Entry when
the close is above EMA(60) and EMA(20) is above EMA(60), buying with
99% of cash. Exit only when the position's value falls to 96.5% of its
cost, or the close falls 4% under the peak close since entry. At most
four round trips, a thirty-bar cooldown after an exit, no new entry
in the last hour of the window, and a 500 bps slippage cap on every
order.

Layout: `main.ts` is the bot, `vendor/makefun-bars.ts` is the vendored
harness SDK from the competition kit, `LICENSE` is MIT.
