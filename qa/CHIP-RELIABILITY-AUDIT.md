# Shark Club chip reconciliation and reliability audit

Independent audit of the poker engine and club settlement on `main` at commit `7442113`. Production source, house rules, bots, and the live database were not changed. All work is on `grok/quality-assurance`.

Reproduce the executed checks with:

```bash
node --import tsx qa/chip-reliability-audit.mts
```

The run on 21 December 2026 wrote `qa/chip-reliability-results.json`. That run recorded 28 passing checks and 3 failing checks. The local database was the in-memory PGlite database used when `DATABASE_URL` is empty. The live database was not opened.

This report does not certify the random number generator. The RNG upgrade is a proposal only, in `qa/RNG-UPGRADE-PROPOSAL.md`.

## Verdict

No Critical chip-engine defect was found in uncalled-bet refunds, side pots, split-pot odd chips, rake, Sit and Go settlement, multi-table prizes, Spin and Gold overlay or surplus, rebuy idempotency, scheduled cancellation refunds, or the cash-table conservation sample.

Three findings need a correction before the chip ledger can be treated as complete:

| ID | Severity | Finding |
|---|---|---|
| H1 | High | A hand that reaches showdown and is not settled stays unsettled after a table poll. The next hand does not start. |
| M1 | Medium | A bounty split across several knockout winners drops leftover pennies. |
| M2 | Medium | A bot knockout records the bounty and does not credit those chips to the bot fund. |

H1 and M1 were executed. M2 is from source inspection. Bot seats were not played in this audit.

## How to read the evidence

| Label | Meaning |
|---|---|
| Executed | The check was run against this commit on the local database or the hand engine |
| Inspected | The conclusion comes from reading the source |

The local PGlite driver serializes SQL on one session. The simultaneous-action check therefore shows that a second submission is rejected. It does not stage two overlapping Postgres transactions.

## Phase 1 — Chip accounting

### 1. Bounty rounding losses

**Executed.** The split used by `payBounties` was evaluated directly:

| Bounty | Winners | Lost |
|---|---|---|
| 1.01 | 2 | 0.01 |
| 1.01 | 3 | 0.02 |
| 10.33 | 3 | 0.01 |
| 50 | 1 | 0 |
| 50 | 2 | 0 |

**Executed.** A four-player bounty event with buy-in 33.33 and bounty 50% assigned a starting bounty of 16.66. `settleBusts` then paid that bounty to three knockout winners. Cash paid was 8.31 and the progressive bounty increase was 8.34, totalling 16.65. One penny was removed from the busted player and credited to nobody.

**Executed.** A separate bounty Sit and Go with a whole bounty of 50 conserved chips: prizes 200, bounties won 200, player balances 4000 to 4000.

**Inspected.** `payBounties` floors `bounty / winners` to the penny, zeroes the busted bounty first, and never assigns the remainder.

Recommended correction: give the leftover pennies to the knockout winners, one penny at a time, or return an unpayable remainder to the prize pool. Record the assignment in the ledger.

### 2. Multiple simultaneous eliminators

**Executed.** Two players busted in one staged hand. The player who had contributed 80 finished 3rd. The player who had contributed 25 finished 4th.

**Inspected.** `settleBusts` orders busted players by chips contributed in the stored hand, which for a busted player is the stack they started that hand with. Places count down from the number of players not yet placed, so two tables cannot award the same place.

### 3. Split pots and odd chips

**Executed.** Two equal 0.55 stacks went all-in with identical hands. The pot paid 0.52 and 0.53. Stacks plus rake 0.05 still totalled 1.10.

**Inspected.** `payWinners` floors each share and gives the last winner the remainder.

### 4. Tournament prize distributions

**Executed.** A 6-player event with buy-in 10.01 and payouts 50 / 30 / 20 produced a prize pool of 60.06. Places paid 30.04, 18.01, and 12.01. The prizes summed to the pool, and player chips returned to 6000.

**Executed.** A 4-player Sit and Go paid the whole 400 prize pool to first place. A 10-player, two-table event paid 800 and kept the 50 in fees as rake.

**Inspected.** Places below first are floored from the prize pool. The winner receives whatever remains, so flooring does not drop chips from the pool.

### 5. Tournament rebuys and add-ons

**Executed.** A busted player was offered a rebuy. The first call charged 110 and restored a 200 stack. The second call with the same hand number left the balance unchanged. The prize pool rose from 200 to 300.

**Executed.** `requestAddOn` on an open tournament table returned `No adding chips in tournaments`.

**Inspected.** The rebuy row is keyed by tournament, member, and hand. A retry that finds that row returns success without charging again. The debit, ledger line, prize-pool increase, fee, and restored stack commit in one transaction. Cash add-ons are refused for tournament tables before any chips move. Tournament add-ons are not a supported product action.

### 6. Jackpot contributions and payouts

**Executed.** The local jackpot was enabled only in the audit database. Twenty-four four-player hands added jackpot fees of 1.50, and the jackpot balance rose from 106.01 to 107.51. No natural jackpot hit occurred in that sample.

**Executed.** Jackpot fee splits of 20% to the backup pot conserved sample fees from 0.01 through 6. A pool of 100.01 paid 50.00, 25.00, and 12.50 plus 12.51.

**Executed.** A finished four-player hand was given a jackpot hit and then settled. The hit row recorded 113.21 paid, table chips rose from 2740 to 2853.21, and a second settle left the hit count at 1. The staged result still carried the previous hand's jackpot fee, so the paid amount was 1.20 above the balance read before settlement. The chip increase matched the hit record.

**Inspected.** A hand is claimed in `hand_economy` before rake and jackpot money move. The loser receives 50% and the winner 25%, both floored. The other dealt-in players share the remainder, and the last of them receives the leftover penny. After a hit, the backup pot becomes the next jackpot.

### 7. Rake deductions

**Executed.** An uncalled raise to 20, followed by two folds, left stacks plus rake 0.25 equal to 300. Eighty four-player all-in hands with a 5% rake, a 3 big-blind cap, and a 25% jackpot share all conserved `stacks + rake + jackpot fee = 800`. Fees collected in that sample were 480.

**Executed.** Eighty cash-table advances with 8 seated players kept wallets, table stacks, rake, and jackpot within 0.02 of the starting total.

**Inspected.** One rake and one cap are calculated for the whole hand, then split across side pots. The last pot receives the rounding remainder. Tournament tables are dealt with rake 0.

### 8. Side pots and multiple all-ins

**Executed.** 200 hands with stacks 10, 40, and 100, rake off, all went all-in. No hand created chips, the short stack never won more than 30, the middle stack never won more than 90, and the covering stack never finished below 60.

### 9. Duplicate settlement prevention

**Executed.** After a cash hand finished, two further table reads left rake at 126 and the jackpot at 0. A finished tournament was polled again and player chips stayed at 6000. A jackpot hit settled twice wrote one hit row.

**Inspected.** Settlement is claimed by `economy_hand_no` and by the `hand_economy` primary key. A failed settlement clears the claim so a later attempt can retry. Prize payment writes the finishing place, and `settleBusts` only selects players whose finishing place is still empty.

### 10. Complete chip conservation throughout tournaments

**Executed.**

| Event | Result |
|---|---|
| Sit and Go, 4 players, buy-in 100, fee 10 | Prizes 400, player chips 4000 to 3960, rake +40, places 1–4 |
| Bounty Sit and Go, bounty 50 | Prizes 200, bounties 200, chips unchanged |
| Multi-table, 10 players, 2 tables, buy-in 80, fee 5 | Prizes 800, chips 10000 to 9950 |
| Prize pennies, pool 60.06 | Prizes 60.06, chips unchanged |
| Interrupted 6-player event | Table chips 1080 after the first round, then prizes 360 and chips restored |

The three-way bounty split is the conservation exception in this phase.

### 11. Sit and Go and Spin and Gold accounting

**Executed.** The Sit and Go result is in the table above.

**Executed.** Spin and Gold finished with multiplier 3 and prize 300. Player chips, bot float, and rake all changed by 0, because three buy-ins of 100 funded a prize of 300. Earlier runs of the same check also finished at multiplier 2, where players were down 100, rake rose by 100, and float was unchanged, and at multiplier 10, where players were up 700 and bot float fell by 700. In each finished spin, player delta plus float delta plus rake delta was 0.

**Inspected.** The spin prize is buy-in times the multiplier. A prize above the collected buy-ins is taken from the bot fund. A prize below the collected buy-ins is added to club rake. If the bot fund cannot cover the overlay, the multiplier falls back to the number of seats and the prize equals the collected buy-ins. Spin seating and the multiplier both use `Math.random()`.

### 12. Tournament cancellation and refunds

**Executed.** Two players registered for a buy-in of 100 and a fee of 10. Balances fell from 2000 to 1780. A second registration by the same player was refused. Unregistering restored that player to 1000. Cancelling the scheduled event refunded both players, restored the combined balance to 2000, and returned the fees so the rake change was 0.

**Executed.** Cancelling a tournament that had already started was refused with `Only a tournament that hasn't started can be cancelled`. The event stayed `running`, and the two buy-ins stayed deducted.

**Inspected.** Cancellation claims `status = scheduled` before deleting entries, so a second cancel cannot refund twice. Unregister is limited to a scheduled event and reverses that player's fee. There is no refund path for a running tournament. Chips remain committed until the event finishes and pays places. That is a house-rule limit, and the finished events in this audit paid those pools in full.

## Phase 2 — Reliability

### Internet disconnections

**Executed.** With Time Bank cards set to 0 and the action clock moved back 60 seconds, the player to act was folded and the hand reached showdown. The timeout path checks if checking is free, and otherwise folds. A disconnect does not by itself remove the seat.

**Inspected.** Preflop time is 10 seconds, later streets 15 seconds, and Spin and Gold 12 seconds. One Time Bank card adds 10 seconds. The cron route advances open tables by running this timeout, pending leaves, and a trusted table read.

### Server restarts

**Executed.** After a cash hand, a fresh read of the stored runtime returned the same hand number.

**Executed.** A tournament was stopped after one round with 1080 chips still on the tables, then continued from the stored state to a finish. Prizes were 360 and player chips returned to the starting total. A further poll did not pay again.

**Inspected.** Hand state, stacks, tournament status, and settlement claims live in the database. A process restart recovers by reading that state. This audit did not kill a server process against Postgres. The local audit database is in memory and does not survive process exit.

### Players leaving during hands

**Executed.** During a preflop hand, `leaveTable` returned `Wait for the hand to finish`. `requestLeave` returned `after-hand`, and the player was still seated.

**Inspected.** A leave request marks the seat and the hand is played out. Cash-out waits until the street is waiting or showdown.

### Simultaneous player actions

**Executed.** Two identical `call` submissions for the player to act produced one success. The runtime version became 2 and the contributed chips were 4, the two blinds, which is the heads-up call result for that hand.

**Inspected.** `writeRuntime` updates only when the stored version matches the version that was read. A losing writer receives `Table updated — try again`.

### Repeated action submissions

**Executed.** The first call succeeded. The same player calling again received `Not your turn`.

### Interrupted tournament recovery

**Executed.** Covered with the restart check above. Stored table chips were intact, play resumed, and the prize pool was paid once.

**Executed.** A showdown that had not been settled was polled. Stacks stayed at 2740, the phase stayed `showdown`, hand 50 stayed unsettled, and the staged jackpot was not paid. See H1.

### Large multiplayer simulations

**Executed.** Eight players sat at one cash table and 80 hands were advanced with human actions only. Conservation breaks: 0. Busted seats were filled again between hands.

**Executed.** The 10-player tournament used two tables and paid every finishing place.

These samples are reliability checks. They are not a substitute for the million-hand dealing samples in the earlier fairness audit.

### Table closure during active games

**Executed.** A cash table was closed on the preflop street. Both players' balances returned from the hand, and the combined balance stayed 6000.

**Executed.** Voiding a hand restored stacks from 585 to 600, refunding the 5 and 10 already posted.

**Inspected.** Mid-hand cash close refunds stack plus the greater of contributed chips and the current bet. Tournament close forfeits table chips, because those chips are not club chips. The winner's prize is paid from the prize pool when the tournament finishes, not from the table stack.

## Findings and recommended corrections

### H1 — Unsettled showdown is not recovered by a poll

**Severity: High. Executed.**

Settlement of rake, jackpot fees, and a jackpot hit runs when the action or bot move that ends the hand calls `applyHandEconomy`, when a newly dealt hand is already at showdown, or when a player leaves during showdown. A trusted table poll does not settle a hand that is already at showdown and still unsettled. `beginNextHand` returns without dealing while `settled_hand_no` differs from `hand_no`.

In the executed check, a poll left the hand at showdown with `settled_hand_no = 0`. The jackpot was paid only after `leaveTable`, which does settle a showdown. The cron route uses the same poll. If the process stops after the showdown write and before settlement, and every player stays seated, the table can remain on that hand with rake and jackpot unpaid.

Recommended correction: at the start of a trusted table advance, settle a showdown whose hand number is not yet settled, then sync stacks. Keep the existing settlement claim so the recovery cannot pay twice. Add a test that writes a showdown, skips settlement, polls, and checks that rake, jackpot, and stacks move once.

### M1 — Bounty split drops pennies

**Severity: Medium. Executed.**

A 16.66 bounty shared by three winners accounted for 16.65. The missing penny is small, and it is a real chip loss. It appears whenever the bounty is not divisible by the number of knockout winners at penny precision, including whole-chip bounties split three ways.

Recommended correction: distribute `bounty - share * winners` as extra pennies, and include those pennies in the cash half or the progressive half under a written rule.

### M2 — Bot bounty cash is not credited

**Severity: Medium. Inspected. Not executed, so bot behaviour was left unchanged.**

Starting bounties are assigned only to members whose role is not bot. A bot can still win a pot and be treated as a knockout winner. `creditBounty` adds the amount to `bounties_won` and then returns for a bot, without adding the cash to `bot_float` or to a player balance. The busted bounty has already been set to zero. The cash half then has no owner.

Recommended correction: credit a bot's bounty cash to the bot fund, in the same way a bot's place prize is credited, and write the matching ledger line. Keep bot play and bot settings unchanged except for that settlement credit.

### L1 — A running tournament cannot be cancelled

**Severity: Low. Executed.**

Scheduled cancellation refunds buy-in and fee and reverses the fee. A running event refuses cancellation and keeps the buy-ins. The events finished in this audit paid the prize pool. An operator who needs to stop a running event has no refund transaction today.

Recommended correction: document that a started event plays to a finish, or add an admin abort that refunds each remaining player from the unpaid prize pool and any unpaid bounty, and reverses only fees that were not already earned. Do not change the current refund amounts until that rule is chosen.

## What this audit did not do

- It did not change production code, house rules, bots, or the live database.
- It did not deploy or merge.
- It did not implement the RNG change.
- It did not play bot seats.
- It did not kill a production server or drop a live network connection.
- It did not observe a natural bad-beat jackpot hit. The payout path was executed with a staged hit on a stored showdown.
- It did not certify the RNG.
