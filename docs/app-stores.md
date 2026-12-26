# Plan: Shark Club in the App Store and Google Play

Checked on 26 December 2026. Store rules change, so check the links again before paying for anything. This is a plan, not legal advice.

## The short version

1. **Start with Google Play.** It is cheaper, simpler, and can use the app we already have.
2. **Apple needs a registered company.** Apple has told developers that apps which simulate gambling can only come from company accounts, not from individuals. That is the first thing for the owner to decide.
3. **Expect an 18 rating** in both stores. The Terms already say 18 or over.
4. **Three things in the app must be ready first:** deleting an account inside the app, a real app feel for Apple, and a test login for the reviewers.
5. **Consider changing the £ sign on play chips.** Reviewers and players may take it for real money.

## What we have today

The app is a website that can be added to the home screen. It works on both iPhone and Android. There is no iPhone or Android app project yet. Phone notifications exist for club admins only.

## Ways to package it

| Way | Google Play | App Store | Work | Main problem |
| --- | --- | --- | --- | --- |
| **A. Leave it as a website** | No | No | None | Not in the stores |
| **B. Trusted Web Activity** ([guide][twa]): Google's own way to put a website in an app | Yes | No | Small | Android only |
| **C. Capacitor, loading the live site** | Possible | Risky | Medium | Capacitor says loading an outside address is [not meant for finished apps][capconfig]. Apple wants more than [a repackaged website][apple] (4.2) |
| **D. Capacitor, with the screens inside the app** | Yes | Best chance | Large | The screens and the server must be split. New versions need store updates |
| **E. Rewrite as a native app** | Yes | Yes | Very large | Two or three apps to look after |

**Recommendation:** B for Google Play first. Then D for Apple, once the owner has decided about the company. Do not start E.

### What each one means for the code

- **B:** a small Android project made by Google's Bubblewrap tool, plus one file on the site (`/.well-known/assetlinks.json`) that proves we own both. The app then updates itself whenever the site does.
- **D:** the pages are made on our server today, and the login uses a cookie on our own web address. Both need work before the screens can live inside an app. Do a small trial first: only the login, lobby and one table.

## Store rules that matter to us

### Play chips and gambling

- **Apple:** play-money poker is "simulated gambling": [betting without real money, or without game money that can be exchanged for real money][appleages].
- **Apple, company only:** guideline 5.1.1 (ix) says apps in highly regulated fields such as gambling [should be submitted by a legal entity, not an individual developer][apple]. A rejection message quoted by a developer says this [includes apps that simulate a gambling experience][applethread]. That post is from 2020 and is second-hand. We found no newer official page that says it as clearly, so ask Apple Developer Support before paying.
- **Google:** the gambling policy is about [real money, and games that take money and offer prizes with real value][googlegambling]. Shark Club does neither. Its simulated gambling line is about apps that show gambling adverts, which we do not.
- **Keep it this way:** chips can never be bought, sold, cashed out or swapped for prizes. Any change to that changes everything in this plan.

### Age ratings

- **Apple:** frequent simulated gambling is [18+ worldwide on current iPhones, and 17+ on older ones][appleages]. Korea is 19+.
- **Google Play:** the rating comes from a set of questions, and each region has its own rating body. For the UK that is PEGI. PEGI lists [simulated gambling under PEGI 18][pegi], for new games since 2020.
- Answer the questions honestly. A wrong rating can get the app removed.

### Deleting an account

- **Apple:** an app where people can create an account must let them [delete it inside the app][apple] (5.1.1 v).
- **Google:** needs [a way inside the app, and a web link too][googledelete].
- Today players must send an email. Issue #167 covers this. It must be finished before either store.

### Other rules

- **Chat (issue #193):** apps where players write to each other need [a filter, reporting, blocking and contact details][apple] (1.2). Players can already report others. They cannot block anyone yet. Launching without chat is easier.
- **Copying:** Apple does not allow [copying another app or small changes to one][apple] (4.1). Our own name, pictures and layout matter here. Issue #176 covers this.
- **Reviewer login:** Apple needs [a working test account][apple] (2.1), and a table where a hand can be played at once.
- **Notifications:** must be [optional][apple] (4.5.4).
- **Bots:** we found no rule about bots in the parts we read. A reviewer who plays will meet them, so be ready to explain them truthfully in the review notes. Whether to tell players is the owner's decision (issue #192).

## Notifications

- **Google Play (B):** the guide we read does not cover notifications. The current admin alerts must be tested on a real Android phone.
- **App Store (D):** the current web alerts would need to be replaced by Apple's own system.
- Player alerts such as "your tournament is starting" do not exist yet. They would be a good reason to have an app, and they help show Apple that it is more than a website.

## Building for iPhone without a Mac

Apple's build tools need a Mac, but it can be rented by the minute. [Prices from June 2026, updated September][ci]:

| Service | Cost |
| --- | --- |
| GitHub Actions | Free for public repositories, and ours is public. Otherwise about $0.06 a minute |
| Codemagic | 500 free minutes a month, then about $0.10 a minute |
| Xcode Cloud | 25 hours a month included with Apple's yearly fee |

**Recommendation:** GitHub Actions, or Codemagic if signing is easier there. The signing keys must be stored as secrets by the owner. They must never be put in this public repository. A real iPhone is still needed for testing.

## What it costs

| Item | Cost |
| --- | --- |
| Google Play account | [$25, once][googlefee] |
| Apple Developer Program | [$99 a year][applefee], for a person or a company |
| UK limited company, if needed for Apple | [£100 to set up online, then £50 a year][companyfee] for the yearly statement |
| D-U-N-S number, needed for a company account | [Free in most places][applefee] |
| iPhone builds | Likely free, see above |

A company also brings yearly accounts, a yearly statement and tax rules. An accountant can say what that would mean.

## What only the owner can do

1. Decide whether to set up a company for Apple, or stay with Google Play and the website.
2. Open and pay for the store accounts, and pass the identity checks.
3. Choose the name shown as the seller. With a personal Apple account it is [your legal name][applefee].
4. Choose the countries. Starting with the UK only is simplest, because rules on simulated gambling differ. Australia, for example, rates [even occasional simulated gambling R 18+][appleages] on Apple.
5. Answer the age rating and privacy questions truthfully.
6. Decide about the £ sign on play chips.
7. Approve each version before it is sent.

A new personal Google account must also run a test with [at least 12 testers for 14 days in a row][googletest] before it can publish. Club members could be the testers.

## Steps, in order

1. **Owner:** decide about the £ sign, the countries and the company.
2. **Build:** account deletion (issue #167), with its web page.
3. **Check:** the layout guide (issue #176), so nothing looks like another app.
4. **Build:** the Google Play version (B), aimed at [Android 16][googletarget], which new apps have needed since 31 August 2026.
5. **Test:** 12 testers for 14 days, then publish in the UK.
6. **Trial:** a small iPhone version (D) with login, lobby and one table.
7. **Decide:** carry on with Apple only if the trial works and the company question is settled.

## What we could not confirm

- Whether Apple still refuses every play-money poker app from a personal account.
- Whether a Google company account can skip the 12-tester rule. Google's page only talks about personal accounts.
- The exact Google Play rating, which is only known after answering the questions.
- How well option B handles notifications on real phones.

[apple]: https://developer.apple.com/app-store/review/guidelines/
[appleages]: https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/
[applethread]: https://developer.apple.com/forums/thread/662141
[applefee]: https://developer.apple.com/help/account/membership/program-enrollment/
[googlegambling]: https://support.google.com/googleplay/android-developer/answer/9877032?hl=en
[googledelete]: https://support.google.com/googleplay/android-developer/answer/13327111?hl=en
[googlefee]: https://support.google.com/googleplay/android-developer/answer/6112435?hl=en
[googletest]: https://support.google.com/googleplay/android-developer/answer/14151465?hl=en
[googletarget]: https://developer.android.com/google/play/requirements/target-sdk
[twa]: https://developer.chrome.com/docs/android/trusted-web-activity/quick-start
[capconfig]: https://capacitorjs.com/docs/config
[pegi]: https://www.pegi.info/what-do-the-labels-mean
[ci]: https://capawesome.io/blog/comparing-ci-cd-platforms-for-ios-apps/
[companyfee]: https://www.gov.uk/government/news/companies-house-fees-are-changing-from-1-february-2026
