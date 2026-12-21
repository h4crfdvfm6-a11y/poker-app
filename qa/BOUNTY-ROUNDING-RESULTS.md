# Bounty rounding — before and after

Branch: `cursor/bounty-rounding-b91d`  
Base: `main` at `7442113`

Local calculation and local tests only. No live database, merge, or production deploy.

## Before the fix

`payBounties` used:

```
share = floor((bounty / knockers) * 100) / 100
cash = floor((share / 2) * 100) / 100
```

Remainder pennies were dropped. Measured on `main`:

| Bounty | Winners | Paid | Lost |
| --- | --- | --- | --- |
| 1.00 | 3 | 0.99 | 0.01 |
| 1.01 | 3 | 0.99 | 0.02 |
| 0.05 | 2 | 0.04 | 0.01 |
| 2.50 | 3 | 2.49 | 0.01 |
| 10.00 | 1 | 10.00 | 0.00 |
| 0.01 | 3 | 0.00 | 0.01 |
| 50.00 | 2 | 50.00 | 0.00 |
| 7.77 | 4 | 7.76 | 0.01 |

The existing tournament test allowed up to 0.10 of bounty loss, so it could pass while chips disappeared.

## After the fix

`splitBounty` converts the bounty to whole cents, sorts winner ids, and gives each remainder penny to the next sorted winner. Each share is halved in cents; an odd cent stays on that winner's bounty.

`node --import tsx --test src/lib/bounty-split.test.ts src/lib/bounty.test.ts`

```
ok 1 - a bounty split keeps every cent and gives remainder pennies to the first sorted winners
ok 2 - several bounty values and winner counts account for the whole bounty
ok 3 - the same winners get the same pennies regardless of winner order
ok 4 - the previous floor split dropped remainder pennies
ok 5 - PLO Bounty Hunters tournament pays every bounty and the prize pool
```

The tournament check now requires the 450 bounty total exactly.

Full suite after the fix: 126 passed, 1 skipped, 0 failed. `tsc --noEmit` passed.

## Not changed

Bot bounty cash is still recorded and still not credited to the bot float. Bot identification and bot behaviour are unchanged. Showdown recovery is a separate draft.
