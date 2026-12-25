# Architecture

Diagrams (open in a browser): `docs/diagrams/architecture.html`, `docs/diagrams/sign-in.html`.

## Shape

- **App:** Expo / React Native, one codebase for iOS, Android and desktop web. Four portals chosen by the account's role.
- **API:** Node.js, NestJS 11, Kysely over plain SQL migrations. One modular process per academy.
- **Data:** PostgreSQL 16, one server per academy.
- **Edge:** Caddy routes by the first part of the host name: `titan.<domain>` goes to academy `titan`.

## Isolation: one stack per academy

Each academy is its own Compose project (`infra/academy.compose.yml`) with its own API, database, volume, networks,
database password and JWT keys. No table has a `tenant_id`, so no forgotten filter can leak another academy's data.

| Attempt | What stops it |
|---|---|
| Reach another academy's database | It is on an internal network only its own API joins, and publishes no port |
| Use a token at another academy | Different signing keys, and the issuer names the academy |
| Break out of a hijacked API | Non-root, read-only filesystem, no Linux capabilities, memory and process limits, non-superuser database role |

`pnpm test:isolation titan rival` attacks one academy from inside the other and must stay green.

**The cost:** about 100 to 200 MB of memory per academy, and migrations run once per academy. That suits tens to a few
hundred academies. Thousands would need a cheaper tier; the API would not change, only how stacks are placed.

## Calendar

What the academy calls a session is an `event` in the code, because `sessions` already means who is signed in. Matches (phase 7) will be events too.

- **No double booking.** Three exclusion constraints in the database refuse overlapping events of one team, coach or venue. The API looks first, so it can
  say what is busy and when. A coach is not told which team, unless it is one of theirs.
- **Changes take turns.** Every change to the calendar, and removing a coach or archiving a team, first takes one lock per academy.
- **The academy's clock.** `ACADEMY_TIME_ZONE` and `ACADEMY_WEEK_START` in the academy's `api.env` (default Africa/Cairo, Saturday). The server turns days and
  hours into moments and back; the app only shows what it is given. An hour that the clocks skip is refused. Changing the zone later moves the clock time
  of every stored event, so set it before the first one.
- **Weekly series.** Each week is an event of its own. "And the ones after it" reaches events of the same series and team that are not cancelled and have not
  started. They take over only the fields that were changed; what was set on one of them alone stays. The form sends a mark of the later events it saw, and
  the change is refused if any of them moved since.
- **When a coach leaves** a team or is archived, their coming events stay and ask for another coach. When a team is archived, its coming events are cancelled and its people are told.
  An archived venue keeps its events and takes no new ones.

## Attendance

- A list is open from the start of a session and can be locked when it is over. Each mark is sent with the one the screen showed before, and a lock with the whole list as shown. Either is refused if somebody else changed it.
- Marking, locking and moving a session all lock the event's own row first, so a locked list cannot change afterwards. Only an administrator opens it again; both are in the audit log.
- A locked session cannot be edited. One with marks cannot change its team or move to a later time.

## Notifications

`tell()` writes them, the courier sends them (`apps/api/src/notifications`).

- **An outbox.** What to tell whom is written in the same transaction as the change it is about. A change that is refused is told to nobody; one that is saved is always told.
- **Facts, not sentences.** The database keeps what happened as it was then. `words.ts` makes the sentence in the reader's language: the one their app last used, or both when that is unknown.
- **One way per person.** A push to every phone that stays signed in ("Remember me"), otherwise an email. If no phone can be reached, an email takes over. No child's name is in an automatic notification, because pushes pass through Expo, Apple and Google.
- **The courier** runs inside the API every five seconds, with a clock each for reminders, pushes and emails, so a slow mail server holds up nothing else. It takes a batch for five minutes, so a second one leaves it alone and a crash only delays it. Emails are tried for about a day or until the session is over, pushes three times.
- **Out of date means not sent.** A notice keeps the session as it was told (`stateOf`). If that has changed by the time it leaves, it is dropped, because the newer change tells its own story.
- **Reminders** are looked for as "due and not done", so a restart loses none. What was reminded of is the event with its start, so a moved session is reminded of again, and a reminder written before a change is dropped.
- **One press, one message.** A change to a whole series is one notification that says how many sessions it reached.
- **Links** in emails carry the academy's code and lead on to the session after signing in. `sign-in.tsx` accepts only the pages emails lead to.
- **Settings:** `MAIL_CONNECTIONS` is how many emails go out at once (10). `EXPO_ACCESS_TOKEN` in `api.env` if the Expo project asks for one. The app needs the project's id in `app.json` under `extra.eas.projectId`; without it no phone is asked for permission.

## Sign-in

1. Attempts are counted *before* the password is checked, so parallel guesses cannot pass the limit of 5. Unknown accounts lock the same way. The count belongs to the email or username that was typed (ignoring case), so a lockout never reveals that the two are one account.
2. Argon2id passwords. The answer and the work done are the same for wrong, unknown, archived and not-yet-activated accounts.
3. A 10-minute access JWT and a refresh JWT used once. The previous refresh token still works until its successor is first used, so a lost response does not sign anyone out. After that, replaying it ends the session.
4. Every request checks the session row, so sign-out, archiving and role changes apply immediately.
5. Idle limit 30 minutes (12 hours in total), or 30 days (90 in total) with "Remember me". Without "Remember me" the app also signs itself out after 30 idle minutes, so an unattended screen does not stay readable.
6. Admins never set or see a password. People choose their own from a single-use emailed link.

Refresh rotation is adapted from brocoders/nestjs-boilerplate (MIT). It had no lockout, idle limit or reuse detection; those are ours.

## Who may see what

`apps/api/src/access.ts` holds the only two rules, one for players and one for teams, and every such query includes one. A record that is
not yours answers "not found", the same as one that does not exist.

| | Administrator | Coach | Parent | Player |
|---|---|---|---|---|
| Players | All | In the teams they coach | Their children | Themself |
| Team roster | All | Names, ages, injuries | Not shown | Names only |
| Calendar | All, and change | Their teams, and change | Their children's teams | Their teams |
| Attendance | All, reopen | Their teams: record, lock | Their children, once locked | Themself, once locked |
| Messages to teams | Send to any | Send to theirs | Receive | Receive |
| History of what was sent | All, with names | Their teams, numbers only | Own inbox | Own inbox |
| Coach's contact details | Yes | Yes | Name only | Name only |
| Parents' contact details | Yes | Yes | Not the other parent's | Not shown |
| Enrolment form | Edit | Read | Edit | Edit |

- A player is a profile, not an account. An administrator can give one an account; both are archived together.
- Archiving hides and signs out; it never removes a link. Only a sport can be deleted, and the database refuses while anything uses it.
- Emergency contacts are part of the enrolment form, so every linked parent sees them, whoever typed them. The form says so.
- When an administrator corrects an email, the old password, sessions and links all end, because a stranger may have used them.
- An academy always keeps one administrator who can sign in, also when two archive each other at the same moment.
- Forms send the `version` they were opened with. A save from an out-of-date form is refused, never merged silently.
- Locks are taken in one order: the calendar's turn (`lockSchedule`), sports, teams, players, users, password_tokens, sessions. People are locked
  `FOR NO KEY UPDATE`, so a row that only points at them, such as a booking or an audit line, never waits for them.
- Every change by an administrator, and every enrolment, is written to `audit_log`.

## Languages

- The app picks the device's language, and a person can switch. Phones change text direction only on a restart, so the language is fixed while
  the app runs and switching restarts it (`apps/mobile/src/i18n`).
- The app sends `Accept-Language` and the API answers in that language (`apps/api/src/messages.ts`). Emails carry both.
- Searches and unique names ignore letter case, Arabic vowel marks and spelling variants such as أ and ا (`fold()` in the database).

## Decided for later phases

- **Schedule conflicts:** PostgreSQL exclusion constraints on time ranges, not a check in code that two requests can both pass.
- **Reminders and jobs:** a job table in the same database (`FOR UPDATE SKIP LOCKED`). No Redis until a measurement asks for it.
- **Payments:** hosted checkout behind a small provider interface. The signed webhook, stored once by event id, is the only thing that marks an invoice paid. Money is integer minor units plus currency.
- **Chat:** WebSocket in the API, using the same guard. History in PostgreSQL.
- **Media:** one S3 bucket and key per academy.
