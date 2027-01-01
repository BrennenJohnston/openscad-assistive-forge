# Accessibility Guide

**OpenSCAD Assistive Forge** works for everyone -- whether you use assistive technologies, have limited vision, or prefer keyboard-only navigation. This guide walks you through role-specific tips so you can get the most out of the customizer.

## Quick Navigation

- [For Blind and Low Vision Users](#for-blind-and-low-vision-users)
- [For Clinicians and Caregivers](#for-clinicians-and-caregivers)
- [For Novice Makers](#for-novice-makers)
- [For Voice Input Users](#for-voice-input-users)
- [For Game Controller Users](#for-game-controller-users)
- [General Accessibility Features](#general-accessibility-features)

---

## For Blind and Low Vision Users

The OpenSCAD Assistive Forge is designed with screen reader users in mind and provides multiple ways to access 3D model customization without needing to see the visual preview.

### Keyboard Navigation

#### Essential Keyboard Shortcuts

- **Tab** / **Shift+Tab**: Navigate between interactive elements
- **Arrow Keys**: Rotate 3D preview (when preview has focus)
- **Shift + Arrow Keys**: Pan 3D preview
- **+** / **-**: Zoom in/out on 3D preview
- **Space**: Turn the Auto-rotate switch on or off (when it has focus, in Preview Settings & Info)
- **Ctrl+Z**: Undo last parameter change
- **Ctrl+Shift+Z**: Redo parameter change
- **Escape**: Close open modals or tooltips

#### Navigating the Interface

1. **Skip to Content**: Press Tab immediately after page load to activate the "Skip to main content" link
2. **Customizer** (desktop left): All model parameters with their controls  
   **Mobile**: The **Customizer** button opens it, at the start of the Preview Settings row when the phone is upright and at the start of the header when it is sideways
3. **Preview Settings & Info** (top of preview): Status, stats, and settings  
   **Mobile**: Use the "Preview Settings & Info" toggle button; held upright, the settings drop over the preview as a see-through sheet, and the grip across its bottom edge sets its height (Up and Down arrows, Shift for larger steps, Home and End), which is kept
   - **Auto-rotate**: a switch under Automatic preview; View > Auto-rotate does the same
   - **Auto-rotate speed**: the slider under it, from 0.6 to 18 degrees per second
4. **Camera Controls** (desktop right panel) or **Camera** drawer in the bar at the foot of the screen (mobile)
   - **Reset View** and **View All**: the centers of the Rotate and Pan D-pads on desktop; Reset and View All beside Zoom on mobile
5. **Status Updates**: Announced automatically via screen reader

### Screen Reader Features

#### Live Region Announcements

The app provides automatic announcements for:

- Parameter value changes (with debouncing to avoid spam)
- Model render status (in progress, complete, error)
- File upload results
- Library loading status
- Camera movement actions
- Auto-rotate state changes (enabled/disabled)
- Preset loading confirmations
- SVG preparation editor open/close and fullscreen state changes
- SVG preparation preview updates (foreground/hole counts after role changes)

#### Helpful Landmarks

- `role="region"` on major sections with labels
- `role="status"` for render status updates
- `role="dialog"` for modal interactions
- `aria-live="polite"` for non-disruptive updates

### The drawing editor

The drawing editor is keyboard accessible and built to be listened to. When a
drawing needs a look, the editor opens with focus on its own name, "Drawing
editor", and says so; through the standalone door (the **Edit a drawing or
photo** line on the welcome screen, or **Open a drawing in the editor…** in the
Design menu) it is the whole screen.

#### Keyboard Controls

| Key | Action |
|-----|--------|
| `Tab` / `Shift+Tab` | Move between the toolbar, the picture's controls and the shapes list. The list is entered once: at a row, then that row's buttons, then out |
| `Up` / `Down`, `Home` / `End` | On a row of the shapes list, go to the row before or after it, or to the first or last |
| `Arrow keys` | Switch between On / Cut out / Off within a row's role group (On / Off where the drawing is one compound path) |
| `Ctrl+A` (`Cmd+A`) | Choose every shape, with the list focused |
| `Delete` / `Backspace` | In the list, turn off the shape you are on, or every chosen shape when it is one of them. On the picture, turn off the chosen shapes |
| `Ctrl`-click / `Cmd`-click, `Shift`-click | Add a row or a shape to the choice, or take a range |
| `On` / `Cut out` / `Off` on a chosen row | Sets every chosen shape, and the announcement counts them ("3 shapes, Off. 4 shapes are On.") |
| `+` / `-` | Zoom the picture in and out; **Fit**, **+** and **-** under the picture do the same |
| `Escape` | Shut the innermost thing that is open: a row's **More** menu, then the crop view, then the editor |

In the crop view the four rows are native sliders: arrow keys move them, and
each has a number box beside it for an exact value. Focus lands on **Top**
when the view opens and returns to **Crop** when it closes.

#### Screen Reader Behavior

- The editor is a labeled `region` landmark named "Drawing editor"; the
  shapes panel's list is named "Shapes" and each row is named by its shape,
  its role in the word the control uses, how large it is beside the whole
  drawing and where (for example "Shape 3, On. Small, top left"). A shape
  that the drawing itself names keeps that name, without size and place
- A row's **More** button says which row it belongs to, and Escape shuts the
  menu without leaving the editor
- `Tab` enters the shapes list at the row you were on last, or the shape you
  chose or came to on the picture. Before that it is the first shape that is On
- Choosing rows is said as a sentence, once per change ("Shape 4 selected.",
  "3 of 7 shapes selected.", "All 7 shapes selected.", "Nothing selected."),
  and **Remove from list** carries the count in its own name
- A change says once how things are after it: `Delete` says "Shape 4, Off. 5
  shapes are On.", and Undo says "Undone. Shape 4, On. 6 shapes are On." A
  role button says itself, and "5 shapes are On." follows it
- An arrow key on the picture says the shape it comes to, or "No shape that
  way."
- The result combines by itself after a change; the sentence under the
  picture says how many shapes and about how long ("Combining 146 shapes,
  about 2 seconds. Apply is ready when they are combined."). "Preview
  updated." follows when the wait was longer than 2 seconds, or when the
  change left the count of shapes as it was
- Shapes too thin to print are counted in a status region above the list
  ("33 shapes are thinner than 0.5 mm at 12 mm wide and may not print."), and
  each such row is described as "too thin to print" or "too small to trace
  clearly" after its name; **Turn those off** and **Turn those back on** say what they
  did
- The crop view announces "Crop view open. Four sliders take an edge off the
  picture." on opening, each slider is described by one help sentence and by
  the sentence that says what stays, and Save crop, Cancel and Undo crop each
  say what happened ("Cropped. 37 shapes.", "Crop canceled. Your drawing is
  unchanged.", "Crop undone. 206 shapes.")
- The Drawing / Model switch is a radio group named "View"; switching says
  "Showing the model." or "Showing the drawing." once, and the note under the
  model view is read once and stays findable
- Warnings appear in a `role="status"` live region, and a shape carrying a
  warning reads it beside its name
- Color swatches are decorative (`aria-hidden="true"`)

#### The standalone door

Through the standalone door there is no model behind the editor and nothing
to Tab out to, so the editor traps focus: `Tab` and `Shift+Tab` cycle within
it, and `Escape` is the way out once nothing smaller is open. Focus returns to
the door that opened it.

### Forced Colors Mode (Windows High Contrast)

The app fully supports Windows High Contrast mode and other OS-enforced color schemes:

- All UI elements remain visible with system colors
- Focus indicators use outlines (not suppressed box-shadows)
- Borders are explicitly defined on all interactive elements
- No information is conveyed by color alone

### Enhanced Contrast Mode

Toggle High Contrast mode within the app:

Press the **HC** button at the right of the menu bar, or `Ctrl+Shift+H`.

Features:
- Larger text (12-17% increase)
- Thicker borders (2-3px)
- Stronger focus indicators (4px)
- WCAG AAA contrast ratios (7:1)

### Non-Visual Model Information

When a model is rendered, the following information is available:

- **Status**: what the app is doing, in the status line under the preview
- **File size and triangles**: beside it
- **Width, depth, height and volume**: in **Preview Settings & Info**, once **View > Show Measurements** is on

### Tips for Screen Reader Users

1. **Start with Examples**: Load an example model to get familiar with the interface
2. **Use Parameter Groups**: Models with many parameters are organized into collapsible groups
3. **Presets**: save configurations you use often as presets
4. **Undo**: Ctrl+Z undoes parameter changes
5. **Help Text**: Many parameters have a description under their name

#### Configurations

The app is built and measured against NVDA with Firefox, JAWS with Chrome or
Edge, VoiceOver with Safari, and TalkBack with Chrome. With NVDA and Chrome on
Windows, the words spoken were also checked step by step, in the Customizer,
the braille tools, the map maker, the tutorials and the error messages. The
other pairs are measured, not listened to. If you use one of these and
something reads wrongly, please report it.

---

## For Clinicians and Caregivers

If you're customizing assistive devices (like AAC keyguards) for clients, this section will help you use the customizer efficiently in a clinical setting.

### Keyguard Workflow

See the dedicated [Keyguard Workflow Guide](./KEYGUARD_WORKFLOW_GUIDE.md) for step-by-step instructions on customizing AAC keyguards.

### Preset Sharing for Collaboration

#### Saving Client Configurations

1. Adjust parameters for your client's needs
2. Press **+** (Add Preset) under **Presets** in the Customizer
3. Name it descriptively (e.g., "Grid 4x5 - 15mm holes")
4. Press **Save Preset**

#### Sharing Presets Between Sessions

Presets are kept in this browser. To carry them to another device:

1. Press **Import / Export** under **Presets**, then **Export All Presets**
2. Send yourself the file
3. On the other device, open the same model, press **Import / Export**, then **Import Presets**, and choose the file

### Quick Iteration for Trial Fittings

1. Start with a preset closest to your client's device
2. Adjust 1-2 key parameters (e.g., hole size, rail height)
3. Press **Generate**, then **Download**
4. 3D print test piece
5. Note adjustments needed
6. Reload preset and adjust
7. Repeat until perfect fit

### Color Considerations for CVI Users

Some AAC keyguards are used by clients with Cortical Visual Impairment (CVI) who benefit from high-contrast colors:

- Many AAC keyguard models support a `color` parameter
- Black keyguards often provide best contrast against device screens
- Use the "Model Color" picker in Preview Settings to test colors visually

### Multi-Client Management

Best practices for managing multiple client configurations:

- Use clear preset names with client initials and device info
- Document parameter values in client records
- Keep each client's presets backed up in their file (Presets > Import / Export)
- Review and update presets after each assessment

---

## For Novice Makers

New to 3D modeling and parametric customization? This section explains the basics.

### What Are Parameters?

Parameters are the adjustable values that control your 3D model. Common examples:

- **Size** (width, height, depth in millimeters)
- **Thickness** (wall thickness, typically 2-5mm)
- **Resolution** (detail level; higher = smoother curves but slower rendering)
- **Quantities** (how many holes, slots, or features)

#### Understanding Units

- Most models use **millimeters (mm)**
- 1 inch = 25.4mm
- Your 3D printer's build volume is typically listed in mm

### Safe Starting Values

If you're unsure what values to use:

1. **Start with defaults**: The model's author chose sensible defaults
2. **Make small changes**: Adjust one parameter at a time
3. **Use the Reset button**: Returns parameter to its default value
4. **Undo if needed**: Ctrl+Z undoes your last change

### Common Parameter Types

- **Slider**: Drag or use arrow keys to adjust numeric values
- **Dropdown**: Select from predefined options
- **Checkbox**: Toggle features on/off
- **Text**: Enter custom text or values

### What If I Break Something?

You cannot break anything permanently:

- **Reset All**: Returns everything to defaults
- **Undo**: Reverses your last change (Ctrl+Z)
- **Reload Page**: Worst case, refresh your browser

### Getting Help

- **Parameter descriptions**: Under each parameter's name, when its author wrote one
- **Features Guide**: **Help > Features Guide**
- **Error Messages**: Read carefully. They often explain what went wrong
- **Example Models**: Try the built-in examples to learn how parameters work

---

## For Voice Input Users

If you use voice input software (Dragon NaturallySpeaking, Windows Voice Control, macOS Voice Control), this section ensures you can use all features.

### Speakable Interface Elements

All interactive elements have visible text labels or accessible names:

- **Buttons**: Named clearly ("Generate", "Save Preset", etc.)
- **Inputs**: Labeled with parameter names
- **Dropdowns**: Labeled with setting names

### Voice Command Tips

#### Common Commands (vary by software)

- "Click Generate" - Start rendering
- "Click Add Preset" - Save the current configuration under a new name
- "Click Reset All" - Reset parameters to defaults
- "Press Tab" - Navigate to next element
- "Press Enter" - Activate focused button

#### Parameter Adjustment

For numeric parameters:

- "Click [parameter name]" to focus
- "Type [number]" to set value
- "Press Enter" or "Press Tab" to apply

### Known Limitations

- **3D Preview Camera**: Voice commands for rotating the camera may be challenging. Use the on-screen camera control buttons instead.
- **Slider Drag**: Use keyboard (+/- or arrow keys) instead of "drag" commands

### Recommended Setup

1. Ensure all buttons and inputs have keyboard focus
2. Use voice commands to navigate via Tab
3. Use keyboard shortcuts for frequent actions (Ctrl+Z, etc.)
4. Enable "Show Keyboard Focus" in your OS accessibility settings

## For Game Controller Users

A game controller can move through the interface and turn the 3D view, with
no keyboard or mouse. Connect it and press any button; the status line says
when it is found. **Keys > Controller** names the controller, shows a picture
of its buttons, and lists what each button does. Keys opens from the Keys
button in the header, from Help > Keyboard Shortcuts, or with Ctrl+Shift+K;
Preferences > Controller has a button that opens it too.

### Three presets

Each preset gives the buttons to one part of the work, and the View button
steps to the next one, Camera, Customizer, Menus and round again, saying
which is on. The table uses the names an Xbox controller prints.
Keys > Controller shows your own controller's names.

| Action | Camera | Customizer | Menus |
|---|---|---|---|
| Press the focused control | A | A | A |
| Back, as Escape does | B | B | B |
| D-pad | turn and tilt the view a step | the arrow keys, to the focused control (a slider steps) | the arrow keys, to the focused control |
| LB and RB | the previous and next standard view (Front, Right, Back, Left, Top, Bottom) | the previous and next parameter | the previous and next control, as Shift+Tab and Tab do |
| LT and RT | zoom out and in, by how far each is pressed | the previous and next parameter group | the previous and next part of the window |
| X | Reset View | the focused parameter back to its default | zoom out |
| Y | View All | Generate | zoom in |
| Menu | Full Screen | Full Screen | Full Screen |
| View | the next preset | the next preset | the next preset |

In every preset the right stick turns the view the way you push it and the
left stick pans it, at the same speed whatever the computer's frame rate.
Camera is the preset you start with. No preset gives Keys a button; give it
one in Keys > Controller if you want one, and it opens on the Controller
tab. A held direction or bumper repeats after half a second, as a held key
does, and focus shows the same ring the keyboard gives.

### Moving between the parts of the window

The triggers in Menus jump from one part of the window to the next: the
header, the menu bar, the theme row, the Customizer, the Preview Settings
row, the 3D view, the camera controls, the Generate row and the messages
drawer. In Classic they are the header, the menu bar, the toolbar, the
editor, the Customizer, the 3D view, the view toolbar, the Console and the
status bar. When a part is open, a jump lands on its first control after its
own open and close button, so the Customizer starts at its first action.

The D-pad sends the arrow keys to a control that uses them: a slider, a
list, a row of the shapes list, radio buttons, a menu, tabs, a text field, the
code editor or the 3D view. On a control that does nothing with arrow keys (a button, a group
header, a link or a checkbox), Up and Down step to the previous or next
control in the same part instead. A control the controller moves to is
scrolled into view, clear of the Customizer's title.

### Changing a button

In Keys > Controller, **Change** beside an action waits five seconds for the
next button you press; Escape stops the wait. If another action had that
button, it takes the one you replaced, so every action keeps a button.
**Reset to preset** puts the preset's buttons back, and your choices are kept
for your next visit. **Controller layout** names the buttons as Xbox,
PlayStation, Nintendo or generic controllers print them; it follows the
controller you connect until you choose one. On a Nintendo controller the
button printed A presses and the one printed B goes back. Anything you
unlock later that has controller buttons of its own adds its table here.

### Your own presets

Below Reset to preset, **Your presets** keeps the buttons you have set under
a name of your own: type a name and press **Save preset** or Enter. Your
presets join the Preset list after the three built-in ones, and the View
button steps through them after Menus. Saving under a name you already used
replaces that preset. **Delete this preset** shows while one of yours is
chosen; its buttons stay in use until you choose another preset.
**Export presets** saves all of yours in one file, `controller-presets.json`,
and **Import presets** adds the presets from such a file, replacing any of
yours with the same name. The file keeps your presets through a cleared
browser or carries them to another one. A file from an earlier version still
loads; an action added since then starts with no button.

### Joy-Cons

A single Joy-Con works held sideways, with SL and SR on top, or upright. The
first time one connects, the app asks which; **One Joy-Con, held** in
Keys > Controller changes it. Its stick turns the view, its four round
buttons pan, SR zooms in and SL zooms out. The trigger (ZR or ZL) presses the
control that has focus, the side button (R or L) goes back, Plus or Minus is
Full Screen, Home or Capture opens Keys, and pressing the stick resets the
view.

With both Joy-Cons connected, the browser joins them into one controller, and
the app asks once how you want to use them (**Two Joy-Cons** in
Keys > Controller changes it):

- **Together, as one controller**: held upright, like any full controller,
  with the three presets.
- **Left only** or **Right only**: that Joy-Con held sideways, as on its own;
  the other one does nothing.
- **Separately**: one in each hand. The right Joy-Con moves the view as a
  single one does. The left one works the Customizer: its four buttons step a
  slider or choose in a list, its stick moves between parameters (up and
  down) and groups (left and right), SL and SR step between parameters, ZL
  presses and L goes back.

Keys > Controller shows **One Joy-Con, held** and **Two Joy-Cons** while its
**Controller layout** is Nintendo, as it is when a Joy-Con connects and no
other layout was chosen.

### Testing your controller

Under the status line, **Test your controller** shows the controller as the
browser reports it: its name, whether its buttons follow the standard
layout, and how many buttons and axes it has. That is the controller the
app listens to: the first gamepad it finds, then whichever one you last
pressed a button on. Any other device the browser lists is named after it,
under **Also connected**; software for a 3D mouse, for one, can add a
virtual joystick there. Below that it names what you
hold right now, each button with its number in brackets, a trigger with how
far it is pressed, and a stick with both of its axes. **Start the test**
takes every press for itself, so a press only shows there and a screen
reader says it once, and nothing else in the app moves; B can be tested
without closing the dialog. The test stops after 10 seconds without a press,
with Escape, or with **Stop the test**. If a button does the wrong thing, the
names and numbers the test shows are the best thing to report.

---

## Color System and Visual Accessibility

### Accessible Color Palette

The OpenSCAD Assistive Forge uses an accessible color system built on [Radix Colors](https://www.radix-ui.com/colors), designed to meet **WCAG 2.2 AA** standards for normal themes and **WCAG AAA (7:1)** standards for high contrast mode.

#### Color Palette

- **Yellow (Accent)**: Primary brand color for buttons, links, and highlights
- **Green (Success)**: Successful operations and positive states
- **Teal (Info)**: Informational messages and secondary actions
- **Red (Error)**: Errors and destructive actions
- **Amber (Warning)**: Warnings and caution states
- **Neutral (Slate)**: Text, backgrounds, and borders

All colors are carefully selected to:
- Meet WCAG contrast requirements
- Be distinguishable for color blind users
- Work across light, dark, and high contrast themes
- Never convey information by color alone (WCAG 1.4.1)

### Theme Options

#### Light Theme

- Default theme with light backgrounds and dark text
- Optimized for bright environments
- WCAG 2.2 AA compliant (4.5:1 for text, 3:1 for UI elements)

#### Dark Theme

- Dark backgrounds with light text
- Reduces eye strain in low-light conditions
- Same contrast requirements as light theme
- Automatically activates based on system preference (if not manually set)

#### High Contrast Mode

Toggle via the "HC" button in the header.

Features:
- **WCAG AAA** compliant (7:1 contrast for text)
- Larger text sizes (12-17% increase)
- Thicker borders (2-3px instead of 1px)
- Stronger focus indicators (4px instead of 3px)
- Brand-neutral colors for maximum contrast

Available in both light and dark variants.

#### Optional Monochrome Render Mode

An optional monochrome rendering mode is available for users who prefer a
terminal-style view or need additional visual clarity. To keep the interface
lightweight, this mode is not part of the default settings panel.

If you need this mode for accessibility, please contact the maintainers or
open an issue and we will provide guidance.

### Focus Indicators

Focus indicators use **brand-neutral blue** (#0052cc in light mode, #66b3ff in dark mode) for:
- Consistency with OS conventions
- Clear distinction from brand yellow
- Optimal contrast against all backgrounds

All focus indicators meet **WCAG 2.4.13 Focus Appearance** requirements:
- Minimum 3px thickness (4px in high contrast mode)
- 3:1 contrast against adjacent colors
- Visible outline or box-shadow

### Skip Link

The skip link uses **AAA-compliant** colors for high contrast mode:
- Light mode: `#0047b3` background with white text (7:1 or better)
- Dark mode: `#66b3ff` background with black text (7:1 or better)

### Color Blindness Considerations

The palette stays distinguishable across common color vision deficiencies:

- **Deuteranopia/Protanopia (Red-Green)**: Yellow and green have sufficient brightness difference
- **Tritanopia (Blue-Yellow)**: Teal provides clear distinction from yellow
- **All Types**: Icons and text accompany all color-coded states

No information is conveyed by color alone (WCAG 1.4.1). All states include icons: success has checkmarks, error has X icons, warning has warning icons, info has info icons.

### Contrast Testing

The color system includes automated tests:
- WCAG 2.x contrast ratios (4.5:1 for text, 3:1 for UI)
- WCAG AAA ratios for high contrast mode (7:1)
- APCA (future WCAG 3.0) informational checks

Tests run automatically with `npm test`.

### System Preferences

The app respects system-level accessibility preferences:

#### prefers-color-scheme

Automatically switches between light and dark themes based on your OS setting (unless manually overridden).

#### prefers-contrast

When "Increase Contrast" is enabled in your OS:
- Borders become thicker
- Focus indicators are enhanced
- Text contrast is increased
- Colors remain brand-appropriate

#### forced-colors (Windows High Contrast)

When Windows High Contrast or other OS color schemes are active:
- All colors map to system colors (Canvas, CanvasText, LinkText, etc.)
- Focus uses outline instead of box-shadow
- Borders are explicitly visible on all interactive elements
- No information is lost

#### prefers-reduced-motion

When "Reduce Motion" is enabled:
- Animations are disabled or minimized
- Transitions are instant
- Auto-rotate feature is blocked from enabling (protects motion-sensitive users)
- If auto-rotate is running when preference changes, it is automatically disabled

### Color Resources

For detailed information:
- **System Overview**: See [Color System Guide](./COLOR_SYSTEM_GUIDE.md)
- **Token Reference**: Check `src/styles/semantic-tokens.css`

---

## General Accessibility Features

### Built-in features

- Keyboard navigation: full functionality without a mouse
- Screen reader support: ARIA labels and live regions on all interactive elements
- High contrast mode: toggle via HC button (top-right)
- Forced colors support: works with OS-enforced color schemes
- Focus indicators: always visible on all interactive elements (WCAG 2.2)
- Reduced motion: respects `prefers-reduced-motion` setting
- Touch targets: all buttons meet 44x44px minimum size
- Undo/Redo: parameter history with Ctrl+Z/Ctrl+Shift+Z
- Presets: save and recall frequently-used configurations
- Persistent values: parameters remembered between sessions

### Standards

The target is WCAG 2.2 Level AA, which also covers Section 508 and EN 301
549. The status of each criterion is recorded in the VPAT and the conformance
decisions under `docs/accessibility/vpat/`.

### Browser Recommendations

For best accessibility experience:

- **Windows**: Firefox + NVDA or Chrome/Edge + JAWS
- **macOS**: Safari + VoiceOver
- **Linux**: Firefox + Orca
- **Mobile**: Safari (iOS) or Chrome (Android) with built-in screen readers

### Reporting Accessibility Issues

If you encounter an accessibility barrier:

1. Check this guide for workarounds
2. Try an alternative browser/AT combination
3. Report the issue on our [GitHub Issues page](https://github.com/BrennenJohnston/openscad-assistive-forge/issues)
4. Include:
   - Your OS and browser
   - Assistive technology (if applicable)
   - Steps to reproduce the issue

---

## Additional Resources

- [Keyguard Workflow Guide](./KEYGUARD_WORKFLOW_GUIDE.md) - Detailed AAC keyguard customization
- [Testing](../developing/TESTING.md) - How to run unit/e2e tests
- [Standard Mode Guide](./STANDARD_MODE_GUIDE.md) - Overview of all features
- [Deployment](../deploying/DEPLOYMENT.md) - Cloudflare Pages notes
