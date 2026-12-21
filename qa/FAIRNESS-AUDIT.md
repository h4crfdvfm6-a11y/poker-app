# Shark Club poker fairness and mathematical correctness audit

Independent audit of `main` at commit `7442113` (`Stop labeling opened games as bot games`).

This assignment changed no production code, database, bot settings, or deployment. The objective is preparation for a later independent RNG and fairness certification. This report does not replace an accredited testing laboratory.

Reproduce the large simulations with:

```bash
node --import tsx qa/fairness-audit.mts
```

Machine-readable results from the run on 21 December 2026 are in `qa/fairness-results.json`.

## Verdict

No Critical defect was found in card dealing, hand evaluation, side pots, uncalled-bet refunds, or hand-level chip conservation.

The dealing path produced no duplicate cards and no seat, human, or bot bias in the samples below. Hand evaluation for Texas Hold'em, PLO4, PLO5, PLO6, Hi-Lo, and Short Deck matched an independent checker.

The main certification blocker is the random source. Every shuffle uses `Math.random()`. That generator is not a cryptographic RNG, and the engine stores no seed or deck transcript that a laboratory could replay.

## How to read the evidence

| Label | Meaning |
|---|---|
| Executed | A test or simulation was run against this commit |
| Inspected | Conclusion comes from reading the source |
| Existing suite | `npm test` on this commit: 122 passed, 1 skipped |

## Scope executed

| Test | Volume | Result |
|---|---|---|
| Fisher-Yates shuffles of a 52-card deck | 1,000,000 | 0 damaged decks |
| NLH 9-max deals through `startHand` | 1,000,000 | 0 duplicates, 0 incomplete decks |
| PLO4 deals | 200,000 | 0 duplicates |
| PLO5 deals | 200,000 | 0 duplicates |
| PLO6 deals | 200,000 | 0 duplicates |
| PLO Hi-Lo deals | 100,000 | 0 duplicates |
| Short Deck deals | 200,000 | 0 duplicates |
| NLH board run-outs, all five board cards | 250,000 | 0 duplicates |
| Stack and jackpot independence deals | 150,000 + 150,000 | 0 duplicates; ace rates stayed near 4/52 |
| Independent hand-evaluation comparison | 40,000 NLH, 40,000 each of PLO4/5/6, 40,000 lows, 40,000 Short Deck | 0 mismatches |
| Hi-Lo payout check | 1,500 all-in hands | 1,500 chip-conserving; half, quarter, and scoop splits matched |
| Random chip-conservation hands | 32,000 across 8 games | 0 failures |
| Bot hidden-information mutation | 5,000 decisions | 0 decisions changed when opponents' cards and the undealt deck were altered |
| Tournament prize arithmetic | 55 prize pools | every pool paid out in full |
| Existing automated suite | 123 tests | 122 passed, 1 skipped |

## Findings

### High

#### H1. The shuffle is not certification-grade, and a hand cannot be replayed from a stored seed

**Inspected.** `shuffle()` in `src/lib/poker/cards.ts` is Fisher-Yates driven by `Math.random()`. `startHand()` shuffles a fresh deck and nothing else. Node's `Math.random()` is not a cryptographic generator. The hand state keeps the remaining deck on the server, but the club does not store a seed, a shuffle transcript, or a commitment that an auditor can replay after the hand.

**Executed.** 1,000,000 shuffles produced 52 unique cards every time. The worst deck-position chi-square was 78.15 (51 degrees of freedom, approximate p = 0.0086). No deck position fell below p = 0.001. Frequency alone does not make `Math.random()` suitable for certification.

**Correction.** Draw shuffle indices from a CSPRNG, store the seed or the shuffled deck with the hand record, and keep that record out of every player response. A laboratory will also want a documented seeding, reseeding, and failure procedure.

### Medium

#### M1. Short Deck ranks a straight above three of a kind

**Executed.** The engine ranks `T-9-8-7-6` above three eights. Flush still beats a full house, and `A-6-7-8-9` is a straight. 40,000 Short Deck showdowns matched an independent checker that uses the same ranking.

Many 6+ rooms rank three of a kind above a straight, because trips are rarer in a 36-card deck. Confirm the club rule before certification. If the intended rule is trips over straights, the Short Deck comparator needs that change.

#### M2. A split bounty can lose one or two pennies

**Executed** against the same arithmetic as `payBounties()` in `src/lib/mtt.ts`.

| Bounty | Knockers | Amount distributed | Pennies lost |
|---|---|---|---|
| 1.00 | 3 | 0.99 | 0.01 |
| 1.01 | 2 | 1.00 | 0.01 |
| 1.01 | 3 | 0.99 | 0.02 |
| 10.33 | 3 | 10.32 | 0.01 |

The busted bounty is set to zero before the shares are paid, so the remainder is not kept on the player. The existing bounty test already allows a small difference and notes that a cent can be lost on a split.

**Correction.** Give the leftover penny to one knocker, or keep it on the prize pool, and assert that every bounty reconciles to the penny.

#### M3. A bot that knocks a player out does not receive the cash half of the bounty in the bot fund

**Inspected.** Tournament prizes for a bot are added to `club_rake.bot_float`. `creditBounty()` records `bounties_won` and then returns when the knocker is a bot, without crediting `bot_float` or a member balance. Starting bounties are assigned only to members whose role is not `bot`, but a bot can still knock out a human and inherit half of that bounty.

The existing bounty test checks recorded `bounties_won`, not club balances. This audit did not run a live balance reconciliation for that path.

**Correction.** Credit a bot's bounty cash to `bot_float`, the same way a bot prize is credited, and add a ledger assertion.

#### M4. The table response still tells the client which seats are bots

**Inspected.** The table screen no longer labels bots, but `getTableView()` still includes `isBot` on every seat. A player who reads the table response can identify bots and change strategy. Hole cards stay masked. This is an information leak about seat identity, not a leak of hidden cards.

**Correction.** Omit `isBot` from player and spectator responses. Keep the flag on the server for bot actions and settlement.

#### M5. The bad-beat jackpot treats only the second-best hand as the losing hand

**Inspected.** After showdown, hands are sorted best first. A jackpot hit requires the second hand to meet the trigger and the hole-card rules. If the qualifying hand finishes third, the jackpot does not trigger.

**Correction.** Define the club rule in writing. If any beaten qualifying hand should count, scan every losing hand rather than only the runner-up.

#### M6. An unattended hand advances only when something polls the table

**Inspected.** Hand state is stored in `table_runtime`. A timeout checks when that is free and otherwise folds. Leaving during a hand marks the player to leave and tries to play the hand out for up to 10 seconds. The cron route advances open tables only when `CRON_SECRET` is set and the caller presents it. If nobody is watching and cron is not running, the hand stays where it is until the next poll. Chips remain in the stored hand. They are not paid out early.

**Correction.** Confirm the production cron is scheduled, and let the play-out continue until the hand ends rather than stopping at 10 seconds.

### Low

#### L1. The odd chip goes to the last tied winner in seat order

**Executed.** Heads-up, both players held the same board hand. The pot was 1.10, rake was 0.05, and the net pot was 1.05. Seat 1 received 0.52 and seat 2 received 0.53. Chips and rake still added up to 1.10.

`payWinners()` floors each share and gives the remainder to the last tied winner. Tied hands keep the seat-array order. Common live-poker practice gives the odd chip to the first tied winner left of the button.

**Correction.** Pay the odd chip to the first tied seat clockwise from the button.

#### L2. Pots that end before a showdown are still raked

**Executed.** Heads-up, the button folded. The pot after the uncalled big blind was returned was 2.00, rake was 0.10, and the big blind received 1.90. Some rooms take no rake when every opponent folds before the flop.

**Correction.** Confirm the club rule. If the rule is no flop, no drop, skip rake on those hands.

#### L3. Hi-Lo gives the odd cent to the high half

**Executed.** 1,500 PLO Hi-Lo all-in hands conserved every chip. Exclusive high/low splits, quartered pots, and scoops all matched the half-pot rule. When the net pot is odd, the low half is floored and the high half receives the extra cent.

#### L4. Rake is rounded down to the penny

**Inspected and executed.** Rake uses `Math.floor` to the penny, then the cap. The jackpot share is taken out of that rake. In one constructed hand the pot produced rake 4.50 and a jackpot fee 1.50, which together equal the 6.00 cap. Rounding down favours the players by less than one penny and does not create chips.

## The 13 investigation areas

### 1. Card shuffling and statistical distribution

**Inspected.** `freshDeck()` builds 52 unique cards. `shortDeck()` builds 36. `shuffle()` is an unbiased Fisher-Yates loop when the random source is uniform. Deal order pops from the end of that deck, with one burn before the flop, turn, and river.

**Executed.** 1,000,000 shuffles and 1,000,000 NLH deals. Expected ace rate is 4/52 = 0.076923. NLH seat ace rates ranged from 0.076549 to 0.077160. The largest single-card frequency deviation on a seat was 1.63%. Seat chi-square p-values ranged from 0.020 to 0.860. With nine seats, a lowest p of 0.020 is consistent with ordinary sampling. No seat failed a 0.001 screen.

Board cards from 250,000 run-outs were also consistent with a uniform deck. Flop, turn, and river p-values were all above 0.19.

### 2. Equal distribution between seats, humans, and bots

**Inspected.** Hole cards are dealt one at a time to every active seat. The deal loop does not read `isBot`, stack size, or seat label.

**Executed.** In the 1,000,000 NLH deals, human seats received an ace at rate 0.076910 and bot seats at rate 0.076808. PLO4, PLO5, PLO6, Hi-Lo, and Short Deck human and bot ace rates stayed similarly close. Short Deck ace rate is higher because the deck has 36 cards; humans 0.111355 and bots 0.111079.

### 3. Duplicate cards and deck integrity

**Executed.** Across the shuffle run, the NLH million, the variant deals, the board run-outs, and the 32,000 played hands, every dealt card was unique and every deck stayed complete. The existing stress suite also asserts this.

### 4. Bot access to hidden cards or future board cards

**Inspected.** `decideBotAction()` receives the full server state, which contains every hole card and the undealt deck. The decision code reads the acting bot's own hole cards, the public board, the pot, stack sizes, and the count of live opponents. It does not read another seat's card ranks or `state.deck`.

`maskState()` replaces other players' hole cards with `"xx"` unless the viewer owns them or the hand is at showdown and that player did not fold. Hand history applies the same rule. The table response does not include the deck.

**Executed.** 5,000 bot decisions were unchanged after opponents' hole cards and the remaining deck were rewritten. 4,290 of those decisions changed when the bot's own cards were replaced with pocket aces, so the check was sensitive to the cards the bot is allowed to see.

### 5. Hand evaluation

**Executed.** An independent evaluator agreed with the engine on:

- 40,000 NLH seven-card hands
- 40,000 PLO4, 40,000 PLO5, and 40,000 PLO6 hands, each using exactly two hole cards and three board cards
- 40,000 Hi-Lo lows, including the 8-or-better rule, ace-low, and the rejection of paired lows
- 40,000 Short Deck hands, including flush over full house and the A-6-7-8-9 wheel

Constructed cases also passed: royal flush over the wheel, full house over flush in Hold'em, Omaha refusing a third hole card, and Hi-Lo accepting A-2-3-4-5.

Short Deck trip-versus-straight ranking is finding M1.

### 6. Side pots and multiple all-ins

**Executed.** 400 three-way all-in hands with stacks 10, 40, and 100 paid the short stack at most 30, the middle stack at most 90, and left the covering stack at least 60. Every hand conserved 150 chips. The 32,000-hand random run, which included short stacks on purpose, also conserved chips. The existing suite covers the same side-pot shape.

### 7. Split pots and odd chips

**Executed.** A three-way royal-flush tie conserved the pot, and winner shares differed by at most one penny. The odd-chip recipient is finding L1. Hi-Lo half, quarter, and scoop payouts matched the expected split in 1,500 hands.

### 8. Rake and jackpot deductions

**Executed.** A large heads-up pot with a 10% rake and a 3 BB cap took rake 6.00. With a 25% jackpot share, the same pot took club rake 4.50 and jackpot fee 1.50. The jackpot share came out of the rake. Jackpot backup rounding on sample fees conserved the fee.

**Inspected.** One rake and one cap are calculated for the whole hand, then split across side pots. The last pot receives any rounding remainder.

### 9. Uncalled bets

**Executed.** A raise to 20 followed by two folds returned the uncalled portion. Rake was 0.25 on the called pot, and the three stacks plus rake still totalled 300. In 32,000 random hands, the highest contribution never exceeded the second-highest after settlement. The existing suite covers the short all-in refund and the three-way cover fold.

### 10. Chip conservation

**Executed.** 32,000 random hands across NLH, PLO4, PLO5, PLO6, Hi-Lo, Short Deck, All-in or Fold, and Bomb Pot all satisfied:

`starting stacks = ending stacks + rake + jackpot fee`

No stack went negative, and every stack stayed on a penny. 1,500 Hi-Lo hands with rake off also conserved chips. Squid antes leave the hand pot and are settled later by the table code; the existing squid tests cover the ante itself. This audit did not re-simulate squid settlement end to end.

### 11. Disconnections and interrupted hands

**Inspected.** See M6. A player cannot cash out while a hand is running. The existing funding tests cover that lock. The hand itself stays in the database until it finishes.

This audit did not drop a live production connection. The conclusion is from the timeout, leave, and cron source, plus the existing cash-out tests.

### 12. Tournament elimination and payouts

**Executed.** Automatic payouts for 20 players are 40 / 25 / 16 / 11 / 8. Across 55 combinations of field size and prize pool, including pools with pennies, the floored place prizes plus the winner's remainder always equalled the prize pool. Example: a 33.33 pool for 20 players paid 13.35, 8.33, 5.33, 3.66, and 2.66.

**Inspected.** Players who bust in the same hand are ordered by chips committed, which for a busted player is the stack they started that hand with. The winner receives whatever remains of the prize pool. The existing suite finished a 20-player multi-table tournament, an admin payout change, a 9-player sit-and-go, and a bounty tournament whose prize pool summed to the collected pool.

Bounty penny loss is M2. Bot bounty cash is M3.

### 13. Jackpots, balances, and previous results

**Inspected.** `startHand()` shuffles from a new deck. Its inputs are the seats, stacks, blinds, rake settings, jackpot settings, and game type. The shuffle call does not receive balances, the jackpot pool, or previous results. Jackpot settings affect fees and hit detection after the cards are dealt.

**Executed.** 150,000 six-max deals with seat 1 on a 2-chip stack and the jackpot off produced a seat-1 ace rate of 0.076583. 150,000 deals with seat 1 on a 5,000-chip stack and the jackpot on produced a seat-1 ace rate of 0.077047. Both samples had zero duplicate cards, and every seat passed the same chi-square screen used above.

## Recommended order of corrections

1. Replace `Math.random()` with a CSPRNG and store a replayable shuffle record. This is the certification gate.
2. Reconcile bounty pennies and bot bounty cash against the club ledger.
3. Remove `isBot` from player responses.
4. Write down the Short Deck, odd-chip, uncalled-rake, and jackpot-loser rules, then align the engine with those rules.
5. Confirm unattended tables are advanced by cron, and keep the hand play-out running until the hand ends.

## What this audit did not do

- It did not certify the RNG.
- It did not inspect the live production database or change it.
- It did not deploy, merge, or disable bots.
- It did not measure long-run predictability of `Math.random()` beyond frequency tests.
- It did not re-run Open Face Chinese poker as part of the million-hand sample. OFC uses the same shuffle function. Its draft cards are hidden from other players in the table view.
- Disconnect behaviour was inspected in source and checked against existing cash-out tests. A live network drop was not staged.
