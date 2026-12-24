# Getting Started

This guide walks you through your first session with OpenSCAD Assistive Forge -- from opening a model to exporting a file for 3D printing.

## What this app does

You pick a parametric 3D model (a `.scad` file), adjust its dimensions with sliders and dropdowns, preview the result, and download a file ready for printing or laser cutting. Everything happens in your browser: there is nothing to install, and your designs stay on your device. Only the map maker sends the place you choose to map services, and only when you use its buttons.

A few things that matter:

- Works with keyboard, mouse, touch, and screen readers
- Keeps all your data on your own computer
- Exports STL, OBJ, and more

## The first thing you will see

The very first time you open the app, before anything else, it asks you to pick
an interface. You get a short note for first-time users and two choices:

- **Assistive Forge** -- the guided one. Parameters first, built for keyboard
  use, screen readers and high contrast. Works on phones and tablets as well as
  desktops. Pick this one if you are new to OpenSCAD, and pick it if you are not
  sure.
- **Classic** -- the layout of the OpenSCAD desktop application: menus, toolbar,
  code editor, Customizer and console. Pick this if you already know the desktop
  program or you are following a tutorial written for it. Desktop screen widths
  only.

Neither choice is permanent. There is a button in the top right that switches
between them at any time, and your code, parameter values and camera position
all come with you. See the [Classic Interface Guide](./CLASSIC_UI_GUIDE.md).

The app asks on every visit until you tick **Remember my choice** in that dialog.
After that it opens straight into the one you chose.

The rest of this guide describes the **Assistive Forge** interface.

## Opening Your First Design

### Option 1: Open an example

1. Open the app
2. Once past the interface choice, the Main Page shows five cards
3. Press **Start Tutorial** on the **Beginners Start Here** card to load the
   simple box example with a guided tour, or open the **Charm Designer**, the
   **Braille Card Designer** or the **Tactile Map Designer**

The example loads with default settings. The 3D preview is on the right, or
below on a phone.

### Option 2: Open your own file

1. On the Main Page, drop a `.scad` file on the box under **Open or start a project**, or press the box to browse for it. With a design already open, choose **File > Open File…**
2. Wait for the model to load (a few seconds)

If the file uses `include` or `use` statements for other files, open a `.zip` that holds all of them, or press **Open Project Folder…** and choose the folder.

## Understanding the Interface

### Customizer (left side)

This panel contains all adjustable settings for the current model. Each parameter has:

- **Name**: What the setting controls (e.g., "Width", "Height")
- **Control**: Slider, dropdown, checkbox, or text input
- **Description**: What the author wrote about it, under the name. The list that starts at **Show Details** chooses how much of it you see

Parameters are often grouped into sections like "Dimensions" or "Features". Click a section header to expand or collapse it.

### Preview Panel (Right Side)

The 3D preview shows what your model looks like with current settings. You can:

- **Rotate**: Click and drag, or use arrow keys
- **Zoom**: Scroll wheel, or use + / - keys
- **Pan**: Shift + drag, or Shift + arrow keys
- **Reset View**: Press `R`, or choose **View > Reset View**

### Status line (under the preview)

Shows what the app is doing, the file size and the number of triangles.

## Making Your First Change

Let's customize a simple parameter:

1. **Find a size parameter** like "Width" or "Height" in the Customizer
2. **Adjust the slider** by dragging it, clicking the track, or using arrow keys when focused
3. **Watch the preview update** after you release the slider

The preview regenerates automatically when you change a value. Complex models may take a few seconds.

### Tips for Beginners

- **Start small**: Change one parameter at a time
- **Use Undo**: Press `Ctrl+Z` (or `Cmd+Z` on Mac) to reverse changes
- **Reset a parameter**: Press the reset button (↩) next to it
- **Reset all**: Press **Reset All** to return every parameter to its default

## Exporting Your Design

When you're happy with your customization:

1. Choose a format in the **Output** list at the foot of the Customizer:
   - **STL**: the usual format for 3D printing
   - **OBJ**: works with most 3D software
   - **OFF**: also keeps the model's colors
2. Press **Generate**. A complex model can take a while
3. Press the same button again, now named **Download**, to save the file

**File > Export** lists every format and saves the file in one step.

## Saving Your Work

### Save as Preset

To save your parameter values for later:

1. Press **+** (Add Preset) under **Presets** in the Customizer
2. Enter a descriptive name (e.g., "Blue box 50mm wide")
3. Press **Save Preset**

The **Presets** list loads a saved preset. The **Save Preset** button beside it updates the one that is loaded.

### Save a project

To save the entire project (code + parameters) to your browser:

1. Choose **File > Save**, or press `Ctrl+S`
2. Enter a name for the project
3. Press **Save**

Saved projects are listed under **Saved Projects** on the Main Page. They stay in your browser until you delete them or clear browser data. To move a project to another device, press **Export** beside it there; it downloads as a ZIP.

## Keyboard Shortcuts

| Action | Shortcut |
|--------|----------|
| Undo | `Ctrl+Z` |
| Redo | `Ctrl+Shift+Z` |
| Find a parameter | `Ctrl+Shift+F` |
| Reset view | `R` |
| Rotate preview | Arrow keys |
| Zoom | `+` / `-` |
| Pan | `Shift + Arrow keys` |

## Reference tools

The Customizer has two tools for working with reference images. With the **Simplified** / **Standard** switch on **Standard**, they stand near its top:

- **Image Measurement** -- load any image and read pixel coordinates from it. Handy when a model needs measurements from screenshots or reference drawings. Details in the [Standard Mode Guide](./STANDARD_MODE_GUIDE.md#image-measurement).
- **Reference Image** -- display an image behind the 3D model so you can compare alignment visually. Details in the [Standard Mode Guide](./STANDARD_MODE_GUIDE.md#reference-image).

## Next Steps

- **Explore examples**: Try different example models to see parameter types
- **Read the Accessibility Guide**: Learn about keyboard navigation and screen reader support
- **Check Troubleshooting**: Solutions for common issues

## Getting Help

- **Parameter help**: Read the description under a parameter's name
- **Error messages**: they say what went wrong
- **GitHub Issues**: Report bugs or request features

---

**Related Guides:**

- [Accessibility Guide](./ACCESSIBILITY_GUIDE.md) - Detailed accessibility information
- [Keyguard Workflow](./KEYGUARD_WORKFLOW_GUIDE.md) - AAC keyguard customization
- [Troubleshooting](./TROUBLESHOOTING_USER_GUIDE.md) - Common issues and solutions
