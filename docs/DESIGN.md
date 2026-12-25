# Design rules

**The app is a painted court.** White page, one blue in three coats, and colour photographs seen through a window the shape
of a stadium. **The home page is for work, not decoration:** the owner rejected one that was only a photograph and large tiles. Set by the owner on 2026-12-25, replacing the black and white design of the day before.
Reference: "Wild Pil" (motionsites.ai/?prompt=wild-pill-hero), from the `motionsites-web-builder` plugin: its window, its large
tight type and its opening movement. Words, colours and photographs are our own.

## Colour

- **Every shape has the same hue** (about 219). Tokens are in `apps/mobile/src/theme.ts`; never write a colour in a screen.
- The coat says where you are (`paintOf`): `court` for when and where, `deep` for people, `night` for teams, sports and your account.
- Other hues come from photographs. `problem` is red, and only ever for the text of a problem.
- **Urgency is in the words**, never in a colour alone: "3 new", "Injured", "Cancelled", "Needs a coach".
- Shadows take the colour of what casts them (`shadow`). Only the main button has one.
- There are no gradients today. If one is needed, ease it over several stops, so that it has no visible edge.
- No 3D, no illustrations. Not green and orange: the owner rejected that palette.

## Layout

- **Few alignment lines.** An inside page has one column (`measure`): titles, buttons, fields and lists share its two edges.
- **Highlights stick out.** The shape behind a row or a chosen link is wider than the column, so its words stay on the line.
- **A button keeps to one line.** Buttons that belong together share a line, and move to a second one only on a narrow phone.
- Nothing scrolls sideways, from 320 wide upwards.
- Full-screen heights on the web use `svh`, so the page does not jump when a phone's address bar hides.
- From 1100 wide, `Nav` stands beside every page: who is signed in, every part of the academy, and **Sign out, always in view**.
  On a phone, Sign out is in the opening of the home page.
- The home page opens with the name, the photograph and the main actions. Under it: the next 7 days, then what that person does or reads most.
- `PageTitle` paints the top of every other page.
- One filled button per view: the main action. Everything else is a text button. Lists have hairlines, not cards.

## Type

- Hanken Grotesk, and IBM Plex Sans Arabic in Arabic, with taller lines and no letter spacing. Weights 500, 600 and 800.
- **No thin or small text:** nothing under 15 or lighter than 500.
- **Zeros are slashed**, for codes, times and dates. Hanken Grotesk has no such zero, so on the web digits come from `TamsDigits`.
- Quote marks hang outside the edge where the browser can do that (Safari). They stay ordinary characters, so screen readers are not affected.

## The website

- `/` for whoever is not signed in (`apps/mobile/src/site`, web only). The owner asked for the hero of befit.uz: a circle in parts. Ours has seven sports.
- A mouse moves over the wheel and clicks. **A finger goes around it, and letting go opens the sport it is on.** In the middle or outside nothing opens.
- The words, ages and places in `src/i18n` and `src/site/sports.ts` match the invented `demo` academy. They must become the academy's own before it goes live.

## Movement and access

- In the app, one movement: the window opens once, when it starts. On the website, the wheel and going into a sport. At least 24 frames a second (60 measured). None with reduced motion.
- Things that overlap fade as one group: set the opacity on their parent, not on each.
- **The keyboard focus ring always shows:** dark on the page, white on paint (`onPaint`). Styles: `apps/mobile/public/index.html`.
- Touch targets at least 48. Text contrast at least 4.5:1. Labels stay visible above fields.

## Words

- Never show a feature that does not exist yet, sample data, or an invented number.
- Say what happened and what to do next. No "Oops", no "Welcome back!".
- Both languages, both directions. Never build a sentence from pieces, and keep emails, phone numbers and dates left to right.
- The browser does not swap a style that names a side: use `end` from the theme.

## Photographs

In colour, one clear subject. No recognisable faces (no model release), no identifiable children, no other club's name or badge.
WebP under 500 KB, source recorded in `THIRD_PARTY.md`. Best replacement for all of them: the academy's own photos, with consent.

Before finishing any screen: run the `unslop-anything` skill's detector, then look at the screenshots in `qa/ux/shots`.
