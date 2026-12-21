# Proposal: cryptographic shuffle for Shark Club

This is a proposal only. `Math.random()` is still the shuffle source on commit `7442113`. Nothing in this document has been implemented.

The earlier fairness audit found no dealing bias in the samples it ran. The certification blocker is the generator itself. `Math.random()` is not a cryptographic generator, and the engine stores no seed or deck transcript that a laboratory can replay.

## Current source

`src/lib/poker/cards.ts` shuffles with Fisher-Yates. The default random function is `Math.random()`:

```ts
export function shuffle<T>(arr: T[], rnd: () => number = Math.random): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
```

`startHand` in `src/lib/poker/engine.ts` calls `shuffle` for the Hold'em and Omaha decks, including Short Deck. Open Face Chinese poker calls the same function from `src/lib/poker/ofc.ts`.

Other `Math.random()` uses are outside card order: tournament seating in `src/lib/tournament.ts`, the Spin and Gold multiplier in `src/lib/club.ts`, and bot choice in `src/lib/poker/bots.ts`. Bot choice is out of scope for this proposal and should stay unchanged until a separate decision. Seating and the spin multiplier affect tournament outcomes and should be moved in the same change set as the shuffle, still without changing bot behaviour.

## Recommended generator

Use the Node.js `crypto` module, which is the platform library already available to this Next.js server. Do not add a third-party RNG package.

Preferred draw:

```ts
import { randomInt } from "node:crypto";

// Uniform integer in 0 .. maxExclusive-1, with rejection of biased ranges
// handled inside randomInt.
const j = randomInt(i + 1);
```

`crypto.randomInt(max)` returns an integer in `[0, max)`. It is the right primitive for Fisher-Yates. `Math.floor(random() * (i + 1))` on a floating value from `Math.random()` is the current source of both predictability and a small modulo bias.

`crypto.getRandomValues` is acceptable if the code needs raw bytes, for example in a browser bundle. The deal runs on the server, so `randomInt` is the better default. If raw bytes are used, convert them with rejection sampling. Do not use `byte % n` when `n` does not divide 256.

Do not seed the production shuffle from `Date.now()`, a hand number, or a player id. The operating system generator is the seed.

Keep the optional `rnd` argument so existing tests can inject a deterministic function. Production callers should omit it and receive the cryptographic draw.

## Implementation considerations

1. Change only the default draw inside `shuffle`. Leave deck construction, burn cards, and dealing order as they are.
2. Call the new draw from Hold'em, Omaha, Short Deck, and Open Face Chinese. Those games already share `shuffle`.
3. Replace tournament seating and the spin multiplier with `randomInt` in the same release, and leave bot selection on its current function until that behaviour is reviewed separately.
4. Generate the shuffle on the server only. Never accept a client deck, seed, or card order.
5. Store a replay record for each dealt hand: hand id, table id, game type, deck size, the ordered card ids after the shuffle, and the generator name `crypto.randomInt`. Store the record in the same transaction that writes the dealt hand. Do not store a seed, because there is no application seed to store.
6. Keep hole cards out of every response that is not the owning player. The existing mask already hides other players' cards. The replay record must be admin-only.
7. Fail the deal if `randomInt` throws. Do not fall back to `Math.random()`.
8. Do not log card order to the browser console or to a public hand history while the hand is live.

A laboratory will also ask how a shuffle can be verified after the fact. The stored deck order is the practical record. A commit-reveal scheme, publishing a hash of the deck before the hand and the deck after the hand, can be added later if the certifier requires player-visible verification. It is not required to replace `Math.random()`.

## Testing requirements

Before the change is released:

- Unit-test Fisher-Yates with a fixed injected sequence and confirm the permutation matches a known result.
- Draw at least 1,000,000 cryptographic shuffles of a 52-card deck and of a 36-card Short Deck. Reject any deck with a duplicate, a missing card, or a wrong length.
- Repeat the existing fairness screens: seat ace rate, chi-square on ranks, and duplicate-card count. The cryptographic shuffle should stay inside the same bounds. A pass on those screens does not certify the generator.
- Force `randomInt` to throw in a test double and confirm the hand is not dealt and no chips move.
- Confirm a client cannot supply the deck.
- Confirm the replay record matches the cards actually dealt, and confirm a player response does not include that record or another player's hole cards.
- Confirm Open Face Chinese uses the same generator.
- Run the existing engine suite, including the chip-conservation stress test.
- Measure deal latency before and after the change on a 9-seat table. Record p50 and p99 for `startHand`.

After release, keep one production hand record from a non-public review environment and replay it in the laboratory harness.

## Performance impact

A 52-card Fisher-Yates needs 51 integer draws. `crypto.randomInt` is slower than `Math.random()`, and the cost is still small next to the database write that stores the hand. The expected effect on table latency is well below the current action and poll intervals.

Measure it rather than assume it. If a deal ever batches many tables, draw each shuffle independently. Do not reuse one random stream across tables.

`randomInt` is synchronous and does not need a network call. It does not change chip accounting.

## Preparation for independent RNG certification

A testing laboratory will usually ask for:

- The generator name, version, and the exact call site.
- Evidence that every card index is uniform, including the rejection rule.
- Evidence that the server, and not the client, produces the deck.
- A description of seeding, reseeding, and failure behaviour.
- A stored hand record that can be matched to the dealt cards.
- Separation between the card generator and any bot or cosmetic randomness.
- Access to source and to a build that matches the deployed commit.
- A statement of what the house can see, and when.

Prepare a short RNG dossier with those items, the test output above, and the fairness audit. Do not claim certification from internal tests. The laboratory performs that assessment.

Also document the remaining non-card uses of `Math.random()` and whether each one is in the certification scope. Card order, tournament seating, and the spin multiplier should be in scope. Bot decisions should be listed as out of scope only if the house rules say bots are not part of the certified game.

## What not to do

- Do not implement this change as part of the audit.
- Do not replace `Math.random()` with a home-made generator.
- Do not use `Math.random()` as a fallback.
- Do not change bot identification, bot behaviour, or bot settings as part of the shuffle change.
- Do not publish live hole cards or the unused deck to players.
