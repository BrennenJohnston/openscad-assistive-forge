# The Main Page

The Main Page is what you land on with no project open. It opens and keeps
your projects, offers five things to start with, and has a collapsed section
explaining who the app is built for.

*Verified against `index.html` on 2026-12-24.*

## What is on it

### Cards you see straight away

Five, in this order:

| Card | Its button does |
|---|---|
| **Main Page Tour** | Starts a guided tour of the page itself. Loads no model. |
| **Beginners Start Here** | Loads the `simple-box` example and starts the introductory tour. Also has an "Open Help" link to the Workflow page. |
| **Charm Designer** | Opens the `q-charm` example -- design a charm, pendant or zipper pull. |
| **Braille Card Designer** | Opens the `braille-sign` example -- type text, get printable braille. |
| **Tactile Map Designer** | Opens the `tactile-map` example -- a map around an address, of the walk between two places, or from your own drawing. |

Only the first two start a tutorial. The others open a ready-made tool.

### "Explore Features & Accessibility"

Below those sits a disclosure with that heading, **collapsed by default**.
It opens on **Edit a drawing or photo, with no design open**, a door to the
drawing editor, then four short lines on how the app is built, then six more
cards:

- Explore Features
- Advanced Makers
- Keyboard-Only Users
- Low Vision Users
- Voice Input Users
- Screen Reader Users

These are **not** tutorials and they load no model. Each describes who it is for,
lists what the app offers that group, and has a single button that opens the
relevant page of the in-app Help guide. They exist so that someone who needs
high contrast, or uses only a keyboard, can find out what is there without
reading a manual.

## Why it is shaped this way

Showing five cards and hiding six keeps the first screen short. A long
screen is a long way to travel with a screen reader or a switch, and the six
hidden cards are reference material, one keystroke away.

## Implementation

### Tutorial Sandbox System

Module: `src/js/tutorial-sandbox.js`

All role paths launch a spotlight coachmark tutorial after loading the example.

This applies to the two cards that start a tour -- Main Page Tour and
Beginners Start Here. The Main Page Tour skips the loading step, because it
tours the page you are already on.

```mermaid
flowchart TB
    User[User presses a tour button] --> Load[Load example SCAD]
    Load --> Tutorial[tutorial-sandbox.js]
    Tutorial --> Spotlight[Create SVG spotlight overlay]
    Tutorial --> Panel[Show tutorial panel]
    Tutorial --> Arrow[Position arrow to target]
    
    Panel --> Step[Display current step]
    Step --> Action[User completes action]
    Action --> Check{Action complete?}
    Check -->|Yes| Next[Next step]
    Check -->|No| Wait[Wait for action]
    Wait --> Action
    Next --> Done{Final step?}
    Done -->|No| Step
    Done -->|Yes| Close[Close tutorial]
    
    User2[User presses Escape] --> Close
    User2[User clicks X button] --> Close
```

Features include:

- Step-by-step walkthroughs (14 steps on the Main Page, 18 for beginners)
- Floating panel with smart positioning
- SVG spotlight with cutout around target (click-through enabled)
- Arrow pointer from panel to target element
- Keyboard navigation (Arrow keys, Escape, Tab)
- ARIA-friendly with live announcements
- Step gating for "Try this" actions
- Reduced motion and forced-colors support
- Mobile-responsive (panel docks to bottom on small screens)
- Focus restoration on close

### Tutorial Content Structure

Each tutorial follows this pattern:
- **Step 1:** Welcome/overview (what you'll learn, exit hint)
- **Steps 2-N:** Feature spotlights with action prompts
- **Final step:** Completion summary and next steps

Guidelines:
- Keep text short and scannable
- Use `<strong>` for element names
- Use `<kbd>` for keyboard shortcuts
- Completion actions should be simple (one click, one change)

The introductory tour uses the `simple-box` example. The Main Page Tour uses
no example at all.

The app remembers which tours you have finished or dismissed, so a tour you have
already seen does not offer itself again.

## Related Documentation

- [Accessibility Guide](ACCESSIBILITY_GUIDE.md) - Full accessibility features reference
- [Keyguard Workflow Guide](KEYGUARD_WORKFLOW_GUIDE.md) - Keyboard-first workflow
- [Testing](../developing/TESTING.md) - Test commands
