# QA

| Layer | Who judges | Run |
|---|---|---|
| **Manual** | A person, with the checklist | `qa/manual/phase-1.md`, `phase-2.md`, `phase-3.md`, `phase-4.md` |
| **Semi-automated** | The script drives a real browser and prepares each state; a person answers yes or no | `pnpm qa:walk` |
| **Fully automated** | Nobody | `pnpm test`, `pnpm test:isolation titan rival`, `pnpm test:ui` |
| **UX/UI** | A designer's eye on fresh screenshots, after the detector | `pnpm qa:look`, then `docs/DESIGN.md` |
| **Review** | Someone (or an agent) who did not write the change | Findings are fixed or answered in `docs/HANDOFF.md` |

`test:ui`, `qa:look` and `qa:walk` need `pnpm tenant up titan`. On this machine set `QA_CHANNEL=chrome` to use the installed Chrome.

The browser tests build the web app and test that build. If something already answers on port 8081 they test that instead, so stop a
server that shows older code. They add records whose names end in a short code to the `titan` test academy.

The "two tabs" test in `portals.spec.ts` signs the test parent out of other devices. Another test that is using that parent at the same moment
is then signed out and fails. `arabic.spec.ts` opens that parent's inbox, which marks messages as read under `notifications.spec.ts`. So run a failure of that kind again alone before looking further.

Automated checks on what a screen looks like: the sign-in, password, portal and detail screens and the main forms are searched for leftover English in
Arabic; every portal and the administrator's main screens are checked for sideways scrolling and controls at least 48 high. New screens must be added to
`arabic.spec.ts` and `look.spec.ts`.

Rules: a bug gets a failing test before its fix. Tests use the real database and the real HTTP pipeline; only outgoing mail is replaced. Never point tests at a real academy.
