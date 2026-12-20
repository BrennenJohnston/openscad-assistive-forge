<p align="center">
  <img src="assets/OpenSCAD Assistive Web Forge Logo_large.png" alt="OpenSCAD Assistive Web Forge Logo" width="200">
</p>

# OpenSCAD Assistive Forge

[![Tests](https://github.com/BrennenJohnston/openscad-assistive-forge/actions/workflows/test.yml/badge.svg?branch=develop)](https://github.com/BrennenJohnston/openscad-assistive-forge/actions/workflows/test.yml)
[![Latest release](https://img.shields.io/github/v/release/BrennenJohnston/openscad-assistive-forge)](https://github.com/BrennenJohnston/openscad-assistive-forge/releases/latest)
[![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE)

A browser based OpenSCAD "Customizer" that tries to be usable with keyboards, screen readers, high contrast, and small screens.

- **Live demo**: <https://openscad-assistive-forge.pages.dev/>
- **Docs index**: [docs/README.md](docs/README.md)
- **What's new**: [version 5, with pictures](docs/updates/WHATS_NEW_v5.md)

![The Simplified interface: a Customizer panel with presets and three parameter groups on the left, and a 3D preview of an open box with its lid on the right](docs/updates/images/forge-model-open.png)

## Why this exists

Because I work in the assistive technology field, I love parametric OpenSCAD models, but the usual workflow of installing several apps, copy and pasting settings, and trying to understand a new UI is a barrier for a lot of people, especially folks who rely on assistive tech like clinicians, caregivers, people living with a disability or anyone who just need "a few dimensions changed".

So this is my attempt at removing a few of those barriers and hopefully opening up opportunities to deliver more custom models to everyone.

## What it does

- **Runs OpenSCAD in your browser** (WebAssembly in a Web Worker)
- **Builds a parameter UI** from OpenSCAD Customizer annotations
- **Previews the model** (Three.js) and lets you orbit/pan/zoom
- **Exports** STL/OBJ/OFF/AMF, plus SVG/DXF for laser cutting
- **Supports multi-file projects** via `.zip` (for `include` / `use`)
- **Keeps your designs local** (no accounts, no uploads, no backend). The
  Tactile Map Designer asks OpenStreetMap services for map data when you
  press its buttons;
  [Site Facts](docs/deploying/SITE_FACTS.md#what-the-site-connects-to)
  lists every one.

## Built-in tools

The welcome screen ships with ready-to-use customizers -- no `.scad` file needed:

- **Braille Card Designer** -- type plain text and get 3D-printable braille;
  translation (Unified English Braille, Grade 1 / Grade 2) runs entirely
  on-device via liblouis 3.39.0 compiled to WebAssembly, and a braille editor
  takes hand corrections, braille ASCII and six-key entry. Three variants: a
  card that prints leaning back at 75° with break-away supports, a small
  charm/pendant/zipper pull, and a two-part tactile sign with raised letters
  and braille, built to the figures of ADA 703, whose braille dot ranges the
  card and the charm keep too. See the
  [Braille Card guide](docs/guides/BRAILLE_CARD_GUIDE.md) and the
  [Braille sign standards](docs/guides/BRAILLE_STANDARDS.md).
- **Tactile Map Designer** -- turn the ground around an address, the walk
  between two places (on foot, or to and from a bus or train), or a line
  drawing of a station, campus or building into a map read by touch: up to
  three raised levels, symbols at a size a finger can tell apart, a raised
  title, a north cue and channels for braille label tape, split into plates
  that fit your printer and rendered into one zip. The street maps are
  drafted from OpenStreetMap. See the
  [Tactile Map guide](docs/guides/TACTILE_MAP_GUIDE.md) and the
  [Tactile map symbols](docs/guides/TACTILE_MAP_SYMBOLS.md).
- **Charm Designer** -- design wearable charms, pendants, and logo plates
  with engraved or raised icons, including C-clip charms that snap onto
  silicone bracelets. Import your own SVG, DXF or photo, or pick from the
  built-in library.

![The Braille Sign in the app: the text box reads Room 101, and the preview shows a letter plate with ROOM 101 in raised capitals above a braille plate with the same text in braille dots](docs/updates/images/braille-sign.png)

## Two interfaces

The first time you open the app it asks which interface you want, and you can
switch at any time from the button in the top right:

- **Assistive Forge** -- a guided, parameter-first interface built for screen
  readers, keyboard use, and people new to OpenSCAD. It has a Simplified view,
  the default, and a Standard view with the working panels. Light, dark, and
  high contrast themes.
- **Classic** -- the layout of the OpenSCAD desktop application: the same menus,
  toolbar, editor, Customizer, and console. For people who already know the
  desktop program or are following a tutorial written for it. Desktop widths
  only, and it keeps the desktop's light appearance.

Both open the same files and produce the same geometry. See the
[Classic interface guide](docs/guides/CLASSIC_UI_GUIDE.md).

## Accessibility notes (the short version)

I treat accessibility bugs as "real bugs". A few highlights:

- Keyboard-first interaction, visible focus, skip-link-ish navigation
- Screen reader friendly form markup + status announcements
- Light / dark / high-contrast modes (and Windows forced-colors support)
- Respects reduced motion

More detail lives in the [accessibility guide](docs/guides/ACCESSIBILITY_GUIDE.md).

## Install as a desktop app (offline use)

You don't need to install anything to use this -- but you can. Visit the live
demo, click your browser's install icon (right side of the address bar in
Chrome or Edge), and you have a desktop app that lives in your Start menu /
Applications folder and works fully offline -- it's just a website your
browser remembers.

See the [offline guide](docs/guides/RUN_OFFLINE_GUIDE.md) for full
instructions, including a "before you travel" workshop checklist.

## Curious how it handles safety and privacy?

[Site Facts](docs/deploying/SITE_FACTS.md) lays it out: the Content Security Policy verbatim,
the (very short) data-handling story, exactly what the site connects to,
the supply-chain controls, and the accessibility conformance work. All of
it is verifiable against the files it cites.

## Status

I maintain the project alone, so two things to know before you rely on it:

- Very complex models can be slow. That is mostly OpenSCAD running in a browser.
- Phones work, but I consider them supported, not optimized.

The [changelog](CHANGELOG.md) has every release.

## Develop locally

```bash
git clone https://github.com/BrennenJohnston/openscad-assistive-forge.git
cd openscad-assistive-forge
npm install
npm run dev
```

Then open `http://localhost:5173`.

## Docs (where to start)

- [Deployment](docs/deploying/DEPLOYMENT.md)
- [Testing](docs/developing/TESTING.md)
- [Troubleshooting](docs/developing/TROUBLESHOOTING.md)
- [Parameter schema](docs/specs/PARAMETER_SCHEMA_SPEC.md)

## Contributing

If you found a bug, confusing UI, or a missing accessibility affordance: please open an issue. PRs are welcome too -- small and focused is easiest for me to review.

The [contributing guide](.github/CONTRIBUTING.md) has the details.

## AI tools

See [How I use AI tools](docs/project/AI_USE.md).

## License

OpenSCAD Assistive Forge, Copyright (C) 2026 Brennen Johnston.

This program is free software: you can redistribute it and/or modify it
under the terms of the GNU General Public License as published by the Free
Software Foundation, either version 3 of the License, or (at your option)
any later version. It is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. The full license text
is in [LICENSE](LICENSE).

## Credits

This project stands on a lot of good work:

- [OpenSCAD](https://openscad.org/)
- [OpenSCAD WASM builds](https://github.com/openscad/openscad-wasm)
- [OpenSCAD Playground](https://github.com/openscad/openscad-playground) (helpful reference UI)
- [Three.js](https://threejs.org/)
- [liblouis](https://liblouis.io/) braille translator
- [Tony Fast](https://github.com/tonyfast) -- expert accessibility feedback

See [CREDITS.md](CREDITS.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full list.
