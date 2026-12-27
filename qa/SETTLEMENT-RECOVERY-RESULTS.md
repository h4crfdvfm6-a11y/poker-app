# Showdown recovery — before and after

Branch: `grok/settlement-recovery`  
Base: `main` at `7442113`  
Command: `node --import tsx --test src/lib/settlement-recovery.test.ts`

Local database only. No live database, merge, or production deploy.

## Before the fix

`main` settlement code, with the new recovery test:

```
not ok 1 - an interrupted showdown recovers on the next poll and pays once
error: poll settles the interrupted showdown
0 !== 1
```

A poll left `settled_hand_no` at 0 after the showdown had already been written. The next hand could not start until a player left.

## After the fix

```
ok 1 - an interrupted showdown recovers on the next poll and pays once
```

The same test then checks:

- a seated poll settles the interrupted showdown
- simultaneous polls pay rake and the jackpot fee once
- one `hand_fees` row and one `hand_economy` row
- stacks + rake + jackpot fee stay equal to the 400 buy-in
- a lost settled mark restores stacks without paying again
- the next hand starts after the showdown pause
- a hand record written before the money move is not written again
- a settlement claim taken before the money row still settles once

Full suite after the fix: 123 passed, 1 skipped, 0 failed. `tsc --noEmit` passed.

## Not changed

Bots, bot accounting, RNG, betting rules, rake rates, and payout rules.
