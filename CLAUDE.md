# TAMS

Sports academy management: admin, coach, parent and player portals. Read `docs/HANDOFF.md` first: it says what is built,
what is verified and what comes next. Then `docs/PLAN.md` for the phase you are on.

## Where things are

- `apps/api`: NestJS + Kysely. Schema changes are new files in `migrations/`; never edit one that has shipped.
- `apps/mobile`: Expo app for iOS, Android and web. Screens in `app/`, the rest in `src/`.
- `infra`: one Docker stack per academy. `infra/tenants/` holds secrets: never print, commit or copy it.
- `qa/README.md`: the QA layers and how to run each.

## Commands

- `pnpm tenant build`, then `pnpm tenant up titan`: API at http://titan.tams.localhost:8100
- `pnpm --filter @tams/mobile web`: app at http://localhost:8081
- `pnpm test`, `pnpm test:isolation titan rival`, `QA_CHANNEL=chrome pnpm test:ui`

After changing the API, run `pnpm tenant build` and `pnpm tenant up <slug>`, or the browser tests run against the old one.

## Rules

- Follow the `karpathy-guidelines` skill for code and `docs/DESIGN.md` for every screen. Run `unslop-anything` before finishing UI.
- A route is closed unless marked `@Public()`. Check ownership in the query itself, and test that another person's record is refused.
- Money, attendance, scores and stats shown to people are always real. Never ship sample data or a control that does nothing.
- Other projects run on this machine (coolify, vsos). Leave their containers and ports alone.
- End each phase by updating `docs/HANDOFF.md`, after an independent review.
