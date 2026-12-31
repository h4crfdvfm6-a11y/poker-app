# Layout guide: familiar places, Shark Club's own look

Checked on 26 December 2026 against main (`a43e0fd`). The screens were opened in a local copy at 395×713. The live site was not used.

**The rule in one line:** put things where club poker players expect them, but draw, colour and name them our own way.

Written from public descriptions of what club poker apps do (links at the end) and from Shark Club's own screens. No other app was opened, copied or taken apart. The public pages say little about exact positions, so where they are silent this guide keeps Shark Club's present place, or gives a recommendation.

## The most important findings

1. **Fixed: the check sound had a licence problem.** The old recording was for non-commercial use only. Since 31 December 2026 the knock is a new one that is free to use.
2. **Wide screens load a picture from an older outside address.** If that address stops, the background is lost. Phones held upright are not affected.
3. **The RAISE TO button can be too small for its words** on a short phone. Check on a real phone.
4. **There are two designs.** The club pages are navy and gold. The Admin tools and Shop still use an older bright blue look.
5. **Many code notes name other poker apps.** Players never see them, but the repo is public.

## Where each main thing goes

| Thing | Where it goes | Today |
| --- | --- | --- |
| Lobby filters | One row of game tabs above the table list, then on/off filters under it | Right place. The last tabs are off the edge, with no hint to swipe |
| Table list | The main part of the club page. Each row shows seats, blinds, buy-in and game | Right. On a phone it starts below the first screen |
| Tournaments | In the same list, with their own tabs | Right |
| Club menu (admins only) | A bar along the bottom of the club page | Right. It can be hidden |
| Members | Club menu, then a list with search, filter and sort, and a tab for people asking to join | Right |
| Counter | Club menu. Balance at the top, then send, take back and the record | Right |
| Club data | Club menu. Dates at the top, totals next, then games by day | Right |
| Table menu | ☰ in the top left of the table, opening from the bottom | Right place. The sections are in a drop-down, so they are hidden until tapped |
| Hand history | A button on the club page, and in the table menu | Right. From the table it takes several taps |
| Player's own stats | A button on the club page (My Data) | Right |
| Player card | Tap a player at the table. The card slides up from the bottom | Not built. See issue #185 |
| Action buttons | Along the bottom, near the thumb: fold on the left, raise on the right | Right |
| Bet size | Just above the action buttons, with a slider on the right | Right |
| Reactions | One tap from the table | In the table menu, below the seat controls |
| Leave and sit out | First section of the table menu, away from the action buttons | Right |

New features should go in the place this table gives. If a feature is not listed, add it here in the same pull request.

## Shark Club's own look

### Colours

Use these for every new screen. They come from `src/app/admin/hub.css`.

| Use | Colour |
| --- | --- |
| Page | Navy `#0a1430` |
| Top bar | Deep navy `#060d22` |
| Cards | `#13214a` and `#0f1b3d` |
| Lines | `#24356a` |
| Main text | `#eef1f8` |
| Quiet text | `#8e9bc0` |
| Gold, for the main button, chosen tab and key numbers | `#e9b949` |
| Up and down | Green `#3ccf7f`, red `#ff5d62`. Always with + or −, never colour alone |

- One gold button on a screen where possible, for the main thing to do.
- Do not use the older royal blue `#10069f` on new screens.

### Shapes

- Rounded cards with a thin line around them, 14 to 18 pixels round. No heavy shadows on club pages.
- Buttons at least 44 pixels high.
- The gold shark is the only badge. Do not stretch, recolour or redraw it.

### Icons

- Today the icons are the phone's own emoji, so they look different on iPhone and Android.
- Next step: one small set of our own line icons in gold, with one line thickness and rounded ends. Ideas: a shell for members, a chest for the counter, a tide line for data, a ship's wheel for settings.
- Always keep the word beside the icon.
- No bank notes, money bags or real money signs. Chips have no value.
- Amounts of club chips use Shark Club's own chip sign, a fin rising from two waves, chosen by the owner on 26 December 2026. Tournament chips are plain numbers.

### Pictures

- Sea scenes, brass, rope, wood and deep water. No casino logos, film characters or brands.
- The live table's photo, angle, background and chips are the owner's choice. Agents must not change them.
- Record where each new picture came from in the list below.

### Sounds

- Short, soft and natural: cards, chips, a knock on wood, water.
- Every sound must be made by us, or have a licence that allows use in a store app. Record it below.

### Wording

- Short, plain, friendly words. Say what will happen: "Leave table", not "Exit".
- Common poker words are fine because every app shares them: fold, blinds, VPIP, straddle.
- Do not reuse another app's own feature names, slogans or help text. Write our own.
- Say "chips". Never suggest chips can be bought, sold or cashed out.

## Every screen checked

| Screen | Hard to find or use | Too close to another app, or off our style | Suggested fix |
| --- | --- | --- | --- |
| Front page | Nothing | Nothing. Clearly ours | None |
| Club page | Tables start below the first screen. Notice, jackpot, name and chip request come first. SNG and MTT tabs are partly hidden | The order and coloured game strips were built to follow a similar app, as the code notes say. The colours and artwork are ours | Move the chip request next to My chips, and fade the edge of the tab row. Replace the vertical strip with our own game badge |
| My clubs | Nothing | Sea picture and older blue cards | Use the club page cards |
| My Data | Nothing | Plain, but ours | None |
| Hand History | Nothing | Nothing in the empty list. The replay was checked in code only | None |
| Leaderboard | Nothing | Note about bots goes against issue #195 | Fixed by issue #195 |
| Bad Beat Jackpot | Players may not know the board can be tapped | Nothing. The board is our own video | Add "Rules and winners ›" under the board |
| Shop | No page links to it | Older bright blue look. The fox, owl and crown do not fit the sea theme | Owner to decide: remove it, or restyle it and link it |
| Support, Privacy, Terms | Nothing | Nothing | None |
| Club Admin | "Tables, chips, members, rake & jackpot" is one long link. Members can be reached two ways | Nothing | Name it "Tables and tournaments" and open that tab |
| Members | The gold coin sits beside the fee when sorted by fee, so it looks like the player's chips | Nothing | Show the word for the number: Fee, Chips or Win / loss |
| Counter | Nothing | Bank note icon | Use a chest or chip icon |
| Club Data | It is called Game Data in Club Admin, and Data in the bottom bar | Nothing | Call it Club Data everywhere |
| Admin tools | Tabs run off the edge | Older bright blue look and shapes, different from the other admin pages | Move to the navy club style, one tab at a time |
| Table, cash | On a phone 713 high, RAISE TO took three lines and the amount slipped below the button. Tested with a stand-in font | Code notes say the cards, bets and buttons follow another app's style | Say RAISE, with the amount under it. Give the buttons our own gold and sea colours, if the owner agrees |
| Table menu | Eight sections in a drop-down | Nothing | Show the sections as a row of buttons, as on other pages |
| Tournament table | Checked in code only | Nothing found | Look at it on a phone. PR #205 changes the final table |
| Open Face table | Checked in code only | Nothing found | Look at it on a phone |

The £ sign is on many screens today. The draft PR "Shark Club's own chip sign instead of the £" replaces it, and the bank note icon, so they are not listed each time. The money bags 💰 shown when a jackpot is won are still there.

### Live table: report only

- The default room is a casino. The sea, lighthouse, cove and ship rooms already exist in the menu. **Owner to decide** whether a sea room should be the default for new players.
- Changing the photo, angle, background or chips is not suggested here.

## Where every picture, sound and icon came from

"Uploaded" means the file was added through the GitHub website, with no note about where it came from. "Made with AI" means the file itself carries a signed note saying so. **Unknown** means nothing in the file or its history says who made it.

### Pictures and video in `public/`

| Files | What we know | Status |
| --- | --- | --- |
| 10 sea animal avatars (`Great White Shark Captain-1.png` and the rest) | Uploaded 19 November 2026. Made with ChatGPT, says the file | Known |
| 4 card backs (`Monochrome`, `Silver`, `Coral`, `Amber`) | Uploaded 19 November 2026. Made with ChatGPT, says the file | Known |
| `card-back-green.png`, `card-back-blue.png` | Uploaded 20 November 2026. Made from the Amber card back, says a code note | Known |
| `Shark Club Beneath Schooling Fish.png` | Uploaded 19 November 2026. Made with ChatGPT, says the file | Known |
| `Shark_Club_Jackpot_Holdem.mp4`, `Shark_Club_Jackpot_Omaha.mp4`, `Shark_Club_Sea_Jackpot_Amber_Gold.mp4` | Added 21 December 2026. The files say Claude provided them. The first picture they were made from is not recorded | Partly known |
| `Shark_Club_Sea_Jackpot_Gold_Rain.mp4` | Uploaded 1 December 2026. Not used by any screen | **Unknown** |
| `app-icon.png`, `logo-gap65.png`, and the logo inside `src/lib/brand-logo.ts` | Uploaded November 2026. The owner's logo, say the code notes. Who drew it is not recorded | **Unknown** maker |
| `shark-club-home-small.jpg`, `home-water-small.mp4` | Uploaded 19 November 2026 | **Unknown** |
| `casino-table.jpg` and 5 `felt-` pictures | Uploaded 19 November 2026. The felts are the same photo in other colours | **Unknown** |
| 24 `room-` pictures (4 rooms, 6 colours each) | Uploaded 20 November 2026 | **Unknown** |
| 6 `chip-` pictures in `public/table` | Added 20 December 2026 in PR #141 as Shark Club artwork | Partly known |

`Shark_Club_Sea_Jackpot_Amber_Gold.mp4` is not used by any screen either.

### Pictures from outside the repo

Two places in the code point to an older outside address: `table-landscape.css` (screens 600 pixels wide or more) and `table-parts.tsx` (`landscape-casino.jpg`, for very wide screens). At 1024×768 the app did ask that address for its background. Suggested fix: use the copy already in `public/banners`. It could not be compared with the outside file, because that address is blocked here.

### Sounds

| File | What we know | Status |
| --- | --- | --- |
| Check knock, in `src/lib/check-knock.ts` | Chosen by the owner, 31 December 2026. Mixed from "Impact Sounds" by Kenney (www.kenney.nl). Licence CC0 | Fine, also in store apps. No credit needed |
| `card-deal.mp3`, `poker-chips.mp3` | Uploaded 19 November 2026. No maker or licence inside | **Unknown** |
| Short beeps | Made by our own code in `src/lib/sounds.ts` | Ours |

### Icons and letters

| Item | Source | Status |
| --- | --- | --- |
| Emoji and signs (👥 📊 ⚙️ ✉️ 💷 💰 🔊 🏆 🥇 🦑, reactions, ☰ ⌂ ✕) | The phone's own | Fine. Not Shark Club's own |
| Card suits ♠ ♥ ♦ ♣ | Ordinary letters and signs | Fine |
| The one drawing in `table-parts.tsx` | Drawn in code in this repo | Ours |
| Letter styles: Fraunces, Cinzel, Roboto Condensed, Manrope | Google Fonts, which are open source | Known |

### What the owner can do

Say where the **unknown** files came from: made with an AI tool, drawn by someone, or found online. Anything found online needs its licence checked before the app stores.

## Suggested order of work

1. Replace the knock sound, and stop loading pictures from outside.
2. Fix the RAISE button words, after a check on a real phone.
3. Bring the Admin tools and Shop into the navy and gold style.
4. Make our own icon set.
5. Take other apps' names out of code notes, a few at a time, when a file is being changed anyway. Leave old files in `migrations/` alone.

## Public pages read

- [How to create a club on three club apps](https://somuchpoker.com/news/how-to-create-your-own-online-poker-club-on-pppoker-pokerbros-or-upoker): club page contents, and the usual table settings
- [ClubGG review](https://www.pokerlistings.com/clubgg): stats and hand history in the player's own area, buttons and sliders for bets
- [Upoker review](https://worldpokerdeals.com/rakeback-deals/upoker-review): upright tables, several tables at once
- [Poker Mavens lobby](https://www.briggsoft.com/docs/pmavens/Client_Lobby.htm): game tabs with filters
- [Poker Mavens table](https://briggsoft.com/docs/pmavens/Client_Table.htm): table icons, tapping a player's name, sit out, history
