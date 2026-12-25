# TAMS build plan

Source of requirements: `TAMS- BRD (1).pdf`. Feature and NFR numbers below are the BRD's.

Twelve phases. A phase is done only when its acceptance checks pass on phone and desktop, all QA layers have run, a
reviewer has read the change, and `docs/HANDOFF.md` is updated. Phases ship in order; each leaves a working product.

| # | Phase | BRD | Done when |
|---|---|---|---|
| 1 | **Foundation, isolation, sign-in, four portals** | F1, NFR-1.1 | Built. See HANDOFF for what is verified. |
| 2 | Sports, teams, coaches, players, parents, enrolment | F2.1 to F2.5 | A sport in use cannot be deleted. A parent sees only linked children. Every list searches and filters on the server. Archive never orphans a record. **Built, see HANDOFF.** |
| 3 | Sessions calendar and conflict detection | F3.1 | Two parallel requests for the same coach, team or venue cannot both be saved (database exclusion constraint). Day, week and month views. **Built, see HANDOFF.** |
| 4 | Attendance and notifications | F6.1 | 24 h and 1 h reminders are sent once each, survive a restart, and follow a moved session. A locked list cannot change. Every send is in the history with its delivery status. **Built, see HANDOFF.** Pushes wait for decision 6. |
| 5 | Plans, payments, invoices | F7, NFR-5.1 | Card details never touch our servers. A repeated or reordered webhook cannot double-credit. A parent pays only for their own child. Offline payments name who recorded and who verified them. |
| 6 | Performance metrics and ratings | F3.2, F4 | Coaches rate only players who attended and only in their teams. Trend and side-by-side comparison. CSV export opens safely in a spreadsheet. |
| 7 | Matches and competitions | F5 | Line-up, live events, result and standings agree with each other after an edit. |
| 8 | Chat | F6.2 | Membership follows the roster within one request. A removed player loses access at once. Coach-to-child messages are visible to the linked parent. |
| 9 | Media library | F3.3, NFR-6.1 | Direct upload to a per-academy S3 bucket. Type checked by content. Links expire. |
| 10 | Dashboards and reports | F8 | Every number on a dashboard equals the same query run by hand. CSV, PDF, Word, print, scheduled delivery. |
| 11 | Privacy and data protection | NFR-1.2, 5.2 | Export and erase one person across database, media and backups. Encryption at rest. Consent recorded for minors. |
| 12 | Load, recovery, store release | NFR-2, 3, 4 | 5,000 concurrent users at target speed. A restore has been rehearsed. Tested on real iOS and Android phones. |

## Languages

Arabic and English, decided by the owner on 2026-12-24. Every phase ships both, with right-to-left layout in Arabic.
Text lives in `apps/mobile/src/i18n` and `apps/api/src/messages.ts`; a missing translation does not compile.
What people type (names, teams, sports, notes) is stored and shown once, as typed.

## The four portals

| | Administrator | Coach | Parent | Player |
|---|---|---|---|---|
| People, teams, sports | Manage all | View own teams | View own children | View own team |
| Schedule and matches | Manage all | Manage own teams | View children's | View own |
| Attendance | View, unlock | Record, lock | View children's | View own |
| Payments | Plans, offline payments, refunds | None | **Pay**, see receipts | Pay only if an adult who pays for themself |
| Performance | View all | Rate own players | View children's | View own |
| Messages | Broadcast, moderate | Teams, their parents | Child's coach, teams | Team, coach |

The API enforces this table. The app only hides what the API would refuse.

## Decisions waiting for the owner

1. **"I need 12"** in the original request was ambiguous. It is read here as twelve phases. Correct this if it meant something else.
2. **Payment provider.** The BRD diagram names Stripe/PayPal. Stripe is assumed for phase 5. Its availability depends on the academy's country, which the BRD does not state.
3. **Country and clock.** New academies start on Africa/Cairo time with weeks from Saturday. Correct this if the academy is elsewhere.
4. **Kinds of session.** The BRD names none. Training, fitness, tactics and player trial were chosen.
5. **Real photographs.** The five current photos are licensed stock. The academy's own replace them one for one.
6. **Expo project and Apple developer account.** Needed for notifications on phones, and later for the app stores. Until then everything goes by email.
7. **Reminder emails.** Should each parent be able to switch them off, or only the administrator for everyone, as now?
