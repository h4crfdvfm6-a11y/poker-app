# Phone test checklist

Written on 29 December 2026 from the code on main (`a45423e`). Each line says what to tap, then what should happen.

**Before you start**

- Hold the phone upright. Use two phones if you can: one logged in as the club's owner, one as a player.
- Do a few lines at a time. You don't need to finish it in one go.
- If something is wrong, take a screenshot and write down the line number, the phone and the time.
- Play chips only. Use a test table, and close it when you finish.

**Short of time?** Do lines 1 to 5, 10 to 18, 40, 41 and 60 to 62.

## Joining and logging in

| # | Tap | What should happen |
| --- | --- | --- |
| 1 | Open sharkclub.uk | The home page fills the screen. Nothing is cut off at the top or bottom |
| 2 | Go into the club and tap **Log in or join the club**, then **New player** | It asks for a name, the club invite, a username and a password |
| 3 | Fill it in and tap **Join club** | You are in the club. Your chips show beside **My chips** |
| 4 | Tap **Log out**, then log in again | The same name and chips come back |
| 5 | Try a wrong password | A clear message. You are not logged in |
| 6 | Type an amount and tap **Ask**, under **Ask the club for chips** | It says you are waiting for the club |

## The club page

| # | Tap | What should happen |
| --- | --- | --- |
| 7 | Tap each tab: All, NLH, PLO, AoF, 6+, OFC, SNG, MTT. Swipe to reach the last ones | Only that kind of game shows |
| 8 | Tick **Running tables**, then **Hide full tables** | The list gets shorter. Untick them and everything comes back |
| 9 | Tap the jackpot board | The jackpot page opens with the rules and the last winners |

## A cash table

Use a No-Limit Hold'em table.

| # | Tap | What should happen |
| --- | --- | --- |
| 10 | Tap a table, then **SIT** on an empty seat | You take the seat. If a hand is being played, you are dealt in from the next one |
| 11 | Wait for your turn | The clock runs around your name box. FOLD, CHECK, CALL and RAISE TO are easy to read and tap |
| 12 | Move the slider, then tap **RAISE TO** | The amount on the button is the amount that goes in |
| 13 | Before your turn, tick **CHECK FOLD** | On your turn it checks if that is free. If not, it folds. (PR #204 takes these ticks away. After that, skip this line) |
| 14 | Let the clock run out | A Time Bank card adds 10 seconds. After that you are checked if it is free, or folded |
| 15 | After a hand, tap one of your cards beside **SHOW** | The other phone sees only that card |
| 16 | Tap ☰, type an amount and tap **Add chips** | The chips arrive now, or before the next hand |
| 17 | Tap ☰, then **Sit out next hand** | Your box says Sitting out. **I'M BACK — DEAL ME IN** brings you back |
| 18 | Tap ☰, then **Leave table** | You go back to the club. Your chips return to **My chips**, at once or when the hand ends |
| 19 | Lock the phone for a minute, then open it again | The table catches up by itself, and you still have your seat |
| 20 | Turn on flight mode for ten seconds, then turn it off | It says Reconnecting…, then the table comes back |
| 21 | In ☰, try Avatars, Felts, Tables & backgrounds, Cards and Sound | Each change shows straight away and is still there next time |
| 22 | In ☰, choose **Report a player** | You can choose a player and send a report |

## Each game

Open one table of each from **Create New Table** and play at least five hands.

| # | Game | What should happen |
| --- | --- | --- |
| 23 | No-Limit Hold'em | 2 cards. You can bet any amount up to all your chips |
| 24 | Pot-Limit Omaha | 4 cards. You can't bet more than the pot. Your hand uses exactly 2 of your cards |
| 25 | Pot-Limit Omaha 5 | 5 cards, all easy to see. No more than 7 seats |
| 26 | Pot-Limit Omaha 6 | 6 cards, all easy to see. No more than 6 seats |
| 27 | PLO Hi-Lo | When there is a low hand (five different cards, 8 or lower), the pot is split between high and low |
| 28 | Short Deck (6+) | No cards from 2 to 5. A flush beats a full house, and three of a kind beats a straight |
| 29 | All-in or Fold Hold'em | Before the flop you can only go all-in or fold |
| 30 | All-in or Fold Omaha | The same, with 4 cards |
| 31 | Bomb Pot Hold'em | Everyone puts in the same amount and the flop comes straight away |
| 32 | Open Face Chinese (Pineapple) | No more than 3 seats. Place 5 cards, then place 2 and discard 1 each time. Tap a card, then a slot, then **Confirm** |
| 33 | OFC Joker Ultimate | The same, with jokers. A bad order says Foul. A strong top row says Fantasyland next |
| 34 | A table with **Straddles** on. Tick Straddle in ☰ | From the next hand, your extra bet goes in when it is your turn to straddle |

## Tournaments

Create these in **Admin**, then **Tournaments**.

| # | Do this | What should happen |
| --- | --- | --- |
| 35 | Create a Sit & Go: 6 players, no bots. Register on two phones | The buy-in and fee leave your chips. **Unregister** gives them back |
| 36 | Press **Start now** | Both phones can tap **Go to your table**. Chips are plain numbers with no chip sign |
| 37 | Play until one player is left | The right places are paid. The prizes add up to the prize pool |
| 38 | Create one with **Repeat** and fill it | It starts by itself, and a new one opens |
| 39 | Create one with rebuys and lose all your chips | You have 30 seconds to rebuy or say no |
| 40 | Create a Spin & Gold with bots, register and start it | 3 players, fast blinds. The table shows the multiplier. The prize is the buy-in times that number |
| 41 | Create a multi-table one: 20 players, with bots | It starts on more than one table. When tables join up, your phone moves by itself |
| 42 | Stay until the final table | Your place, the next blinds and the average chips show in the middle of the table |
| 43 | Create one with **Bounty Hunters** and knock somebody out | You win half their bounty in club chips. The rest is added to your own bounty |
| 44 | **Tools**: pause a running tournament, then resume it | No new hand is dealt while it is paused |
| 45 | **Tournaments**: press **Stop & refund** on a running one | It asks first. Players still in get their share and their entry fee back |

## The jackpot

| # | Tap | What should happen |
| --- | --- | --- |
| 46 | Open the jackpot page | The Hold'em and Omaha jackpots show. The rules are easy to read |
| 47 | Open a table with the BAD BEAT tag | The jackpot shows at the top right of the table |
| 48 | In **Admin**, then **BBJP**, tap **Freeze hand**, then **Unfreeze** | The losing hand stays the same while it is frozen |

A real jackpot is too rare to wait for. The automatic tests cover the payout.

## Your own pages

| # | Tap | What should happen |
| --- | --- | --- |
| 49 | **My Data** | Hands, win or loss, VPIP and PFR show. They change after you play |
| 50 | **Hand History**, then one hand | The cards and every action show in order. Other players' cards show only if they were shown |
| 51 | **Leaderboard** | Names and results show. Yours is right |

## Running the club

Log in as the owner. The bar along the bottom has Inbox, Members, Counter, Data and Admin.

| # | Tap | What should happen |
| --- | --- | --- |
| 52 | **Inbox** | The request from line 6 is there. Send the chips, and the player's phone shows them |
| 53 | **Members**, then a player | Chips, fee, win or loss and hands show. You can save a note |
| 54 | **Members**, then **Applicants** | People asking to join show, with **Let in** and **Refuse** |
| 55 | **Counter**, tick a player, type an amount and tap **Send** | The club balance goes down and the player's chips go up by the same amount |
| 56 | **Claim Back** the same amount | Both numbers go back. **Trade Record** shows both moves |
| 57 | **Data**, then 1 Day, 7 Days, 14 Days | Games, profit and loss, and fee show for those days |
| 58 | **Admin**, then each game tab | The totals show. Save a pop-up message, and the other phone sees it once |
| 59 | The pencil beside **Notice** | Your message shows to everyone in the club |
| 60 | **+ Create New Table**, choose a game and tap **Create table with rake** | The table shows in the club |
| 61 | **Close table** while somebody is sitting there | They get their chips back |
| 62 | **Tools**, then look at **Chip check** | It shows no mismatches. Tap **Show every player**, and each one says OK |
| 63 | Log in on a normal player's phone and open `/admin/members` | It says only the owner and managers can see this |

**Do not tap Reset club** in Tools while testing. It is for starting the club again from nothing.

## Several clubs

| # | Tap | What should happen |
| --- | --- | --- |
| 64 | Tap ‹ at the top of the club page to open **My clubs**, then tap another club | Its own tables show, and your chips for that club |
| 65 | Type a Club ID and tap **Ask to join** | It waits for that club to let you in |

## When a new version goes live

Add a line here in the same pull request that adds a new button or screen.
