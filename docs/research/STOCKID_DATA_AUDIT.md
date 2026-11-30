# Stock ID data audit (2026-11-30)

Trigger: a builder reported that his Stock ID said he had launched a stock-paired token on Clanker, which he had not.

## Finding: Builder trusted a field anyone can set
Clanker v5's `Launched` event records an `originalCreator`. Whoever starts a launch can put **any** wallet in that
field, so it alone never proves that wallet launched anything. Checked on chain for all 551 stored Clanker launches
(each launch transaction's sender and any ERC-4337 UserOperation in it):

| Who started the launch | Launches |
|---|---|
| The named creator, sending the transaction itself | 443 |
| The named creator's own smart wallet (ERC-4337) | 4 |
| Another wallet that named someone else as creator | 101 (one sender alone: 52) |
| Another wallet's smart wallet | 3 |

79 of the 295 wallets shown as Stock Builder had never started a launch themselves. Some may have asked a bot to
launch for them; the chain cannot show that, so the card no longer claims it (fail closed).

**Fix:** new append-only table `platform_launch_starters` (migration 027 + supabase/032; 026 added two columns that
027 drops unused, because `platform_launches` rows are append-only and cannot be updated). The robot records the
launch transaction's sender for every stored launch on each run (`recordStarters`); the 551 existing launches were
recorded by `scripts/backfill-launch-starter.ts`. Stock ID, the builders count and `/v1/adoption` use it: Builder only
when the creator started the launch; wallets only named by others get their normal label and the step line "named as
creator on N launch(es) another wallet started" (`clanker_named_by_others`). A launch with no starter record is never
counted.

## Every other card claim, re-derived from raw chain data
`node scripts/verify-stockid-cards.ts 25`: 25 random indexed wallets, compared the live card with plain `balanceOf` calls at the
card's block and with every `Transfer(to = wallet)` in any issued stock since the first mint (block 49,874,556).

| Claim | Source | Result |
|---|---|---|
| Stocks held, top holding | live `balanceOf` | 25/25 match |
| First stock received, first token, day joined, Pioneer | holder index | 25/25 match |
| Holder rank, "more stocks than %" | holder index (same data as above) | method consistent; index updated nightly |
| Contract vs wallet | `eth_getCode` + smart-wallet checks | unchanged |

Known limits, stated on the card's method notes: "held" and "first received" are true transfers, but anyone can send
a token to any address, so they show receipt, not intent. Ranks are as of the nightly index block.
