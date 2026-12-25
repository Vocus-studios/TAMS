# Handoff

Updated 2026-12-25. Phases 1 to 4 of 12 are built. **Next: phase 5 (plans, payments, invoices).** It needs an answer from the owner first, see below.

## What works

- One isolated Docker stack per academy, created with `pnpm tenant create <slug> "<name>" [Africa/Cairo]`.
- Sign-in, lockout, idle limits, "Remember me", password reset, invitations by email, device list.
- Arabic and English everywhere: screens, server messages, emails, notifications. Right-to-left layout in Arabic.
- Administrators manage sports, teams, venues, coaches, parents, players and other administrators, and link them to each other.
- Calendar by day, week and month. Administrators and coaches add, change and cancel sessions, single or weekly. A clash is refused and explained.
- **Attendance:** the coach marks present, late, excused or absent from the start of a session and locks the list when it is over. Families see their own
  player's mark after that. Only an administrator opens a locked list again.
- **Notifications:** reminders 24 hours and 1 hour before a session, every change and cancellation, and messages from coaches and administrators to teams.
  Each is in the person's inbox in the app and also goes out by email. "Everything sent" shows how far each one got.
- Nothing else exists yet (no payments, ratings, matches, chat), and the app does not pretend otherwise.

**Pushes to phones are written and tested against a stand-in, but nobody can receive one yet.** That needs the owner's Expo project and, for iPhones, an Apple
developer account. Then: the project's id in `apps/mobile/app.json` under `extra.eas.projectId`, and a native build.

## Redesign of 2026-12-25

The owner asked for colour instead of black and white. The look changed on every screen; routes, wording and rules did not. See `docs/DESIGN.md`.

- New: a side menu with Sign out on wide screens (from 1100), a home page with the coming week and shortcuts or messages, link previews and an icon (`apps/mobile/public`).
- The app as it was before: `../TAMS-backup-2026-12-25-before-redesign`. Delete it once the new look is accepted.
- `og:image` in `public/index.html` needs the full address of the web app before previews work in every chat app (12).
- Slashed zeros are on the web only. Native text takes one font at a time.
- Checked: all 108 browser tests. Two of them failed once on a busy machine because they did not wait long enough; both now wait, and passed 12 of 12.
- After the new home page and side menu: 107 of 108 passed. The last was signed out by another test using the same parent (see `qa/README.md`), and passed 4 of 4 alone.
- Not yet reviewed by someone who did not write it. Not seen on a real phone. The API did not change, so its own tests were not run again.

## Website and sample academy, 2026-12-25

- `/` is now a public website when nobody is signed in: a wheel of seven sports, a part for each, and Sign in. Its Sign in button fills in the academy
  code from `EXPO_PUBLIC_SITE_ACADEMY` in `apps/mobile/.env` (git-ignored; `demo` here). `noindex` stays until the facts on it are the academy's own.
- Missing there: how to join or get in touch. The owner has not given an address, phone number or email.
- `pnpm tenant sample <slug>` fills an empty academy with invented people (`apps/api/src/sample.ts`). `demo` has it: 7 sports, 14 coaches with 2 teams each,
  131 players, 79 parents, 6 weeks of attendance and 6 weeks ahead. `titan` is for the browser tests and fills up with their leftovers.
- Coaches are listed with their sports and teams and filtered by sport. Players are shown with their coaches and attendance (final lists only; a coach's count
  covers their own teams).
- Checked: API 124 tests, and every browser test passes, some only when run apart from others that use the same parent (`qa/README.md`). They found two faults,
  both fixed: "Sign in to a different academy" led to the website, and a coach with many sports lost the text beside the label. Reviewed by nobody else yet.

## Start it

1. `pnpm install`
2. `pnpm tenant build`, `pnpm tenant up titan`, and `pnpm tenant demo titan` for one test account per role
3. `pnpm --filter @tams/mobile web`, then http://localhost:8081, academy code `titan`

Passwords: `infra/tenants/<slug>/demo-accounts.json` (git-ignored). Outgoing mail: the address `tenant up` prints.

## Checked on 2026-12-24

- API: 121 tests. One of them fills an academy with 5,000 people: 40 reminders due together are written in 1.4 seconds, a message to all teams is accepted in
  0.8 seconds. Its limits are wider, because this machine is shared.
- Broken on purpose: 14 rules before the review and 7 of the fixes after it. Two were missed at first; tests were added, and all are caught now.
- Browser: 82 tests and 26 screenshot checks, in Chrome at phone and desktop size, against the production web build.
- Isolation: one academy attacks the other, all blocked.
- Independent review of phase 4: 14 findings, all accepted, answered below. The fixes themselves have not had a second review.

| Review finding | Answer |
|---|---|
| 1. Finding recipients took seconds and could freeze the server | Fixed. The search starts from the teams, and each reminder has a transaction of its own. Test: `size.test.ts` |
| 2, 3. "Changed" after "cancelled", and reminders for a session that moved | Fixed. A notice remembers the session as it was told, and is dropped when that is out of date |
| 4. One refused mail login lost the whole queue | Fixed. Only a refused address is final. Everything else is tried for about a day, or until the session is over |
| 5, 6. Two coaches overwrote each other, or locked marks they had not seen | Fixed. Each press and each lock sends what the screen showed, and is refused if that changed |
| 7. A slow mail server held up reminders and pushes | Fixed. Each has its own clock, and mail connections are kept open. `MAIL_CONNECTIONS` (10) sets how many. Not measured with a real provider |
| 8. The list stayed old after "the list changed" | Fixed, browser test |
| 9. Unseen notifications were marked as read | Fixed. The app sends the ones it showed |
| 10. "Everything sent" was slow | Fixed, counted in one go. Test: `size.test.ts` |
| 11. One wrong phone spoiled a batch of 100 | Fixed. A refused batch is split. That Expo refuses whole batches is from memory, not checked with them |
| 12. Signing out offline left the phone receiving | Changed, **not tested on a phone**. The phone stops listening itself. The academy's own record of that sign-in lasts until it expires (at most 30 days) |
| 13. Registering a phone while signing out failed | Fixed |
| 14. Vague notices and dead links | Fixed. Links carry the academy code and lead to the session after signing in. Before cancelling, the app says who will be told |

## Not checked

- **A real iPhone or Android phone, and a real push.** The app has never run as a native build; this machine has no Android SDK or emulator. See `qa/manual/`.
- **The Arabic wording**, by a native speaker.
- A real mail provider: its limits, and whether reminders land in spam.
- Screen readers, the largest text size, Safari, Firefox, load from many people at once.
- The manual and semi-automated lists. No person has judged anything with them yet.

## Known gaps, by the phase that closes them

- Nobody is told of a new session, and a family is not told when a coach is taken off a team. The BRD asks for neither.
- A person cannot switch off their own reminder emails; an administrator can, for the whole academy. Ask the owner.
- If the server dies in the second between sending an email and noting it, that email goes out twice. Never is worse than twice.
- A mark pressed without a connection is taken back and said, not kept for later.
- Emails open the web app, not the installed one. That needs the academy's own web address (12).
- Attendance over a season, and its reports (10).
- A clash message names at most 10 and says when there are more. Filters offer only active teams and coaches (10).
- A player in two teams can have two sessions at once. The BRD asks for coaches, teams and venues only.
- Old notifications are kept forever. No way to erase one person completely. No backups (11, before real data).
- No limit per network address, so one guess against each of many accounts is not slowed (12).
- The web build keeps its tokens in browser storage; an HttpOnly cookie is safer (12).
- No TLS in the local gateway. Production needs it before any real person signs in (12).
- `titan` and `rival` are test academies. Browser tests add records ending in a short code to `titan`.

## Waiting for the owner

See "Decisions waiting for the owner" in `docs/PLAN.md`. The project is not a git repository yet, so there is no history to go back to.

## Phase 5, first steps

1. Ask the owner for the country and the payment provider. Stripe is assumed in the plan and is not available everywhere. Read F7 and NFR-5.1 again.
2. Migrations `001` to `006` are in use. Everything new is `007` and up.
3. What can be built without the answer: plans, what each player owes, invoices, and payments in cash or by transfer (one person records, another verifies).
4. Keep money in whole minor units with its currency. Store each webhook by the provider's own id before acting on it, so a repeat changes nothing.
5. `tell()` in `apps/api/src/notifications` is ready for "payment due" and "payment received": add a kind to `words.ts`, in both languages.
