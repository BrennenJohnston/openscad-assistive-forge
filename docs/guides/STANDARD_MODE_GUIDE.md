# Standard Mode Guide

Standard Mode is the full view of the Assistive Forge interface; Simplified, the default, hides the working panels. This guide covers parameter types, presets, exports, image measurement, the reference overlay, and the drawing editor.

---

## Parameter Types

### Sliders (Numeric Parameters)

Sliders control numeric values like dimensions, counts, and percentages.

**How to adjust:**
- Drag the slider handle
- Click anywhere on the slider track
- Use arrow keys when focused (fine control)
- Type a value in the number input (if shown)

**Keyboard controls:**
- `Left/Down Arrow`: Decrease by step
- `Right/Up Arrow`: Increase by step
- `Page Down`: Decrease by 10 steps
- `Page Up`: Increase by 10 steps
- `Home`: Set to minimum
- `End`: Set to maximum

### Dropdowns (Selection Parameters)

Dropdowns let you choose from predefined options.

**How to use:**
1. Click the dropdown to open the list
2. Click an option to select it
3. Or use keyboard: `Up/Down` to navigate, `Enter` to select

### Checkboxes (Boolean Parameters)

Checkboxes toggle features on or off.

**How to use:**
- Click to toggle
- Or press `Space` when focused

### Text Inputs

Text inputs accept custom strings (labels, names, etc.).

**How to use:**
1. Click the input field
2. Type your text
3. Press `Tab` or `Enter` to apply

### Vector Parameters

Vector parameters control multiple related values (like X, Y, Z coordinates).

**How to use:**
- Adjust each component individually
- Tab between components
- Arrow keys adjust the focused component

**Example:** A "Size" vector might have Width (X), Depth (Y), and Height (Z) inputs.

---

## Working with Parameters

### Parameter Groups

Models with many parameters organize them into collapsible groups:

- Click a group header to expand/collapse
- Groups help you focus on related settings
- Some models have "Basic" and "Advanced" groups

### Parameter Help

Most parameters come with a description from the model's author. The list that starts at **Show Details** chooses where it stands:

- **Show Details**: under the name
- **Inline Details**: beside the name
- **Hide Details**: behind a **?** button; `Escape` closes it
- **Description Only**: in place of the name

### Resetting Parameters

**Reset one parameter:**
- Press the **↩** button next to the parameter

**Reset all parameters:**
- Press **Reset All**, above the parameters
- It asks before resetting

### Undo and Redo

Every parameter change is tracked:

- **Undo**: `Ctrl+Z` (or `Cmd+Z` on Mac)
- **Redo**: `Ctrl+Shift+Z` (or `Cmd+Shift+Z`)

Undo history includes the last 50 changes.

---

## Preview Controls

### Camera Movement

| Action | Mouse | Keyboard |
|--------|-------|----------|
| Rotate | Click + drag | Arrow keys |
| Zoom | Scroll wheel (toward the center of the view) | `+` / `-` |
| Pan | Shift + drag | `Shift + Arrow` |
| Reset | **View > Reset View** | `R` |

To zoom toward the mouse pointer instead, turn on **Zoom toward the mouse
pointer** in Preferences > 3D View.

### Auto-Rotate

Auto-rotate slowly spins the model for presentation:

1. Open **Preview Settings & Info** and turn on the **Auto-rotate** switch,
   or choose **View > Auto-rotate**
2. Set the speed with the **Auto-rotate speed** slider under the switch,
   from 0.6 to 18 degrees per second
3. Turn the switch off, or choose **View > Auto-rotate** again, to stop

**Note:** Auto-rotate is disabled if you have "Reduce Motion" enabled in your system settings.

### Preview Quality

Quality affects render detail and speed:

| Quality | What it is for |
|---------|----------------|
| **Desktop quality (default)** | Curves as smooth as desktop OpenSCAD draws them |
| **Performance (auto)** | Lowers the quality by itself when a model is slow to draw |
| **Balanced (~50%)** | About half the detail, for a model that is a little slow |
| **Fast (lower resolution)** | The quickest, while you try values out |

Change it under **Preview quality** in **Preview Settings & Info**.

### Model Colors

Preview colors can be customized:

1. Open **Preview Settings & Info**
2. Turn on **Override** beside **Model Color**
3. Choose a color
4. Note: This is preview only; exported models use their defined colors

### Your View Settings Are Per Interface

The Assistive Forge and Classic interfaces each remember their own viewing
preferences: grid on and off and its size and color, axes and tick
markings, edges, measurements, the status bar, model color and appearance,
auto-rotate, and Classic's color scheme. Changing one of these in Classic
never changes it in the Forge interface, and switching interfaces brings
back each side's own saved look. Your code, parameter values, and camera
position stay the same across both interfaces, so you always see the same
object in the same pose. In Classic, the grid is controlled from
**Preferences ▸ 3D View**.

---

## Presets

Presets save your parameter values for reuse.

### Saving a Preset

1. Adjust parameters to your desired values
2. Press **+** (Add Preset) under **Presets** in the Customizer
3. Enter a descriptive name
4. Press **Save Preset**

After that, the **Save Preset** button beside the list updates the preset that is loaded.

### Loading a Preset

1. Click the **Presets** dropdown
2. Select a saved preset
3. Parameters update immediately

### Managing Presets

- **Copy**: Press **⧉** to make a new preset from the loaded one
- **Rename**: Copy it under the new name, then delete the old one
- **Delete**: Press **−** to delete the loaded preset

### Sharing Presets

There are two ways, and I would start with the link when the design is one the app comes with:

- **Copy Link** copies a link that opens the design with your settings.
- **Import / Export** saves your presets for this model to one file with **Export All Presets**. The other person opens the same model and chooses that file with **Import Presets**.

---

## Projects

Projects save everything: code, parameters, and metadata.

### Saving a Project

1. Choose **File > Save**, or press `Ctrl+S`
2. Enter a project name
3. Press **Save**. The project is kept in this browser

### Loading a Project

1. On the Main Page, find the project under **Saved Projects**
2. Press **Load**
3. Everything restores: code, parameters, and settings

### Working in a Folder on Your Computer

In Chrome and Edge on a computer, **Connect Folder** on the Main Page opens a design straight from a folder. Nothing is copied: the folder holds the project.

- What another program changes there shows here by itself.
- **Save** writes what you edited into the folder: the code, the companion files, and your presets, in the file desktop OpenSCAD reads. Until you save, the folder stays as it was.
- When both sides changed the same file, you are asked which one to keep.
- When the folder cannot be written, you can download your version instead.

### Exporting and Importing Projects

To move a project to another device, press **Export** on it under Saved Projects. On the other device, press **Import** there and choose the ZIP.

The project's presets travel with it. If the other device already has a preset of the same name for that design, it keeps its own.

### Project vs Preset

| Feature | Preset | Project |
|---------|--------|---------|
| Saves parameters | Yes | Yes |
| Saves code | No | Yes |
| Portable | **Import / Export** in Presets, or **Copy Link** | ZIP export from Saved Projects |
| Use case | Same model, different settings | Complete backup |

---

## Exporting

### Available Formats

| Format | Extension | Best For |
|--------|-----------|----------|
| **STL** | `.stl` | 3D printing (most common) |
| **OBJ** | `.obj` | Most 3D software. Holds no color here |
| **3MF** | `.3mf` | Not available in this browser build — use STL or OBJ, which slicers accept |
| **OFF** | `.off` | Keeping the model's colors |
| **WRL** | `.wrl` | Keeping the model's colors, for software that reads VRML. In **File > Export** |
| **AMF** | `.amf` | Slicers that ask for it. Holds one part and no color here |
| **SVG** | `.svg` | Laser cutting (2D only) |
| **DXF** | `.dxf` | CNC/laser cutting (2D only) |
| **PDF** | `.pdf` | Not available in this browser build. Export as SVG, open it in a browser and print it to PDF |

### Export Process

1. Choose a format in the **Output** list at the foot of the Customizer
2. Press **Generate** and wait for the model
3. Press the same button again, now named **Download**

**File > Export** lists every format and saves the file in one step.

### Export Quality

Export quality is chosen from the **File** menu, under **Export Quality**: Model default, Smoother, Smoother still, or Smoothest. It starts at Model default each session and is independent of the preview quality setting. Preview quality never affects exported files.

The three steps draw rounder curves than the model asks for, in a larger file, where the model leaves the roundness open. A model that sets its own `$fn` keeps it at every step, except that a very high `$fn` is brought down to the step's own limit.

### 2D Export (SVG/DXF)

For models designed for laser cutting:

1. Ensure the model produces 2D output
2. Choose **File > Export**, then SVG or DXF
3. Open in vector software (Inkscape, Illustrator) or send to laser cutter

---

## Working with Files

### Supported File Types

| Type | Description |
|------|-------------|
| `.scad` | OpenSCAD source file |
| `.zip` | Multiple files (for `include`/`use`) |
| A folder | The same, without zipping it |
| `.stl` | A finished model, to look at only |
| `.json` | Presets |

### Multi-File Projects

If your model uses `include` or `use` statements:

1. Create a `.zip` containing all `.scad` files
2. Maintain the folder structure referenced in the code
3. Upload the `.zip` file

### File Size Limits

| What you open | Limit |
|---|---|
| A single `.scad` file | 5 MB |
| A `.zip` project | 250 MB |
| An STL you are only viewing | 250 MB |
| A folder | 2,000 files and 500 MB |

Above 200 files or 150 MB a folder still opens, but it renders more slowly,
because every file the model depends on has to be handed to the OpenSCAD engine
before it can start.

### The drawing editor

When you give a design an SVG, the app checks whether it needs preparation.
OpenSCAD imports an SVG as one 2D shape, so a drawing with several shapes
needs a decision about each one. A badge next to the file input says what
happened:

- **SVG Ready** (green): one shape, or prepared without questions
- **Needs review** (amber): several shapes, so the editor opens for you
- **Unsupported features** (red): gradients, clip paths or other features
  that cannot be flattened

**Two ways in.** The Drawing editor button in the Customizer's header, beside
Undo and Redo, opens the editor from anywhere on the tile: on the design the
model shows, on a picture still to be converted (its crop view), or, with
nothing chosen, on an empty editor that asks for a picture. The file control
has a button of its own, Open the drawing editor, that stands whatever the
control holds; while the badge offers its own button, that one is the way in.

**One picture.** The editor shows what your drawing will print as, with the
list of shapes beside it. **Compare with original** shows the before and
after side by side.

**Roles.** Each shape has one of three roles:

- **On**: the shape prints, at its layer, raised or engraved as the layer's
  style says
- **Cut out**: cut out of the shape it sits in, like the inside of an O
- **Off**: left out

The role control shows all three words, so what you read and what a screen
reader reads are the same. Arrow keys move between them.

Where the design has layers (the charm, the Logo Plate), each row has one
menu instead: **Layer 1**, **Layer 2** and **Layer 3**, each saying where its
surface stands at the design's own depths ("Layer 2, 1.6 mm up", or "mm in"
for an engraved layer), then **Cut out** and **Off**. A layer is On at that
layer. Every shape starts on layer 1, and three layers are always offered.

With layers, the picture paints every On shape in its layer's color: layer 1
deep blue, layer 2 orange, layer 3 yellow-green, each lighter than the last
so the order reads in grayscale too. A Cut out is paper with a dashed edge.
A shape turned Off keeps its layer's color, muted under a diagonal hatch, so
you can see it is still there. The legend under the picture names each.

**Choosing shapes.** The list and the picture point at each other: move over
a row and its shape lights up in the drawing; move over the drawing and its
row is marked. Click either to choose it. Ctrl (Cmd on a Mac) adds or removes
a shape, Shift takes a range, and Ctrl+A chooses every shape while the list
is focused. **Delete selected** appears with the number chosen. With several
shapes chosen, the switch or menu on any chosen row sets all of them, and
the editor says how many.

On a touch screen, one finger scrolls the page and two fingers zoom and pan
the picture. A tap chooses a shape. **Fit**, **+** and **−** do the same
without pinching. Pressing inside an outline chooses whatever is under your
finger, usually the background behind it, because an outline is the line
itself, not the space inside it. The mark that appears as you move shows
which shape you are about to choose.

**More, on each row.** Each row has a **More** button holding the shape's
offset and **Delete**.

**Offset, on each row.** The offset under More thickens or thins a shape by
a distance in millimeters, in steps of 0.05 mm. Plus is always more ink: a
filled shape grows on every side, a hole shrinks, and a drawn line, which is
two rows in the list (its outline and the inside edge that is Cut out),
grows thicker on both sides when both rows get the same plus. Minus is less
ink. Small steps smooth a shaky hand-drawn line. A line grows by the offset
on each side, so a line that should print 0.5 mm wide needs about half of
what it lacks: 0.2 mm for a 0.1 mm hairline. At 1 mm on a drawing a few
millimeters wide the lines swallow the spaces between them and the drawing
becomes one solid shape, which is the tool doing what it says. The charm's
own **Offset** slider, in the Design group, thickens the whole design the
same way and steps by the same 0.05 mm, as does the Logo Plate's.
**Thicken lines**, under the count of thin shapes, sets it for you: to the
Offset that brings the thinnest line that prints up to 0.5 mm, in the
slider's own steps. Gaps and cut-outs shrink by as much as the lines grow,
so small details thicken too. **Undo thicken** puts the Offset back.

**Reset** puts every row back: the roles as Forge first read them, every
offset to 0, every shape on layer 1, and says so.

**Design width.** The number in the editor's header is the width the charm
will print the drawing at. The charm sets it from its own size, so you do
not have to; type a width only to see what would change at another size.
The thin-line measures and the shape sizes all use it.

**Reopening.** Apply saves your choices with the design, and the editor
opens as you left it: the same roles, offsets, layers and removals, the
combined result already there and Apply ready at once. The first change you
make combines again. Moving the design on the charm does not change the
drawing; changing its scale does, because the offsets are in millimeters.

**The result combines by itself.** Combining shapes into one outline is the
slow step, and its cost depends on how complicated the shapes are, not on how
many there are: two hundred rectangles take a tenth of a second, two hundred
curves half a second. Forge combines the drawing a third of a second after
your last change, off the page's own thread, and says so under the picture:
"Combining 146 shapes, about 2 seconds. Apply is ready when they are
combined." You can keep choosing while it works. Apply and Save wait for the
result, and a change made while it combines starts it again. After the first
combine on your machine, the estimate is based on that measurement. Above a
thousand shapes, Forge asks you to simplify the drawing first and names both
numbers.

**Removing shapes.** Off leaves a shape in the list but out of the result. To
take shapes out of the list:

| Action | How |
|--------|-----|
| Remove one shape | **More** on its row, then **Remove from list** |
| Remove the chosen shapes | Choose them, then **Remove from list** |
| Remove every shape below a size | Type a size in **Smaller than … mm²** and press **Delete those** |
| Keep only the biggest | Type a number in **Keep largest …** and press **Delete the rest** |
| Put the last removal back | **Undo delete** (one step, this session only) |

Sizes are the box around each shape at the design width, so a long thin
line measures big. Removals are saved with the project.

**Undo and Redo.** The two buttons above the list, or `Ctrl+Z` and `Ctrl+Y`,
take back or bring again what you did to the shapes: a role, a layer, an
offset, a removal or a Reset. Each says what it changed. They work on this
drawing until you close the editor, and leave the design's own settings alone.

**Shapes too thin to print.** Forge measures every shape at the width the
charm will print the drawing: the charm's design box, which the editor's
width box starts at. It counts the shapes under half a millimeter and says so
above the list: "33 shapes are thinner than 0.5 mm at 12 mm wide and may not
print." Each such row carries a **thin** mark, and a screen reader hears why:
too thin to print, or too small to trace clearly, which means under three
pixels in the picture. Nothing is changed for you. **Turn those off** sets
every flagged shape to Off in one press, **Turn those back on** puts them
back, and any single row can be turned back on by hand. The floor and the
width are numbers you can change.

**Editor controls:**

| Action | How |
|--------|-----|
| Change a role | Click **On**, **Cut out** or **Off**, or use arrow keys |
| Choose a shape | Click its row or the shape itself; Ctrl or Cmd adds, Shift takes a range |
| Choose every shape | Ctrl+A (Cmd+A on a Mac) with the list focused |
| Turn the chosen shapes off | Delete or Backspace |
| See the effect | The result combines on its own after each change |
| See the model instead of the drawing | The **Drawing / Model** switch in the toolbar |
| Draw the model with the drawing as it stands | **Render preview**, in the Model view |
| Walk the picture's shapes | Arrow keys on the picture; Enter or Space chooses one |
| Move the picture | Shift and an arrow key, the arrow keys alone in the **Hand** tool (H), or a drag on empty ground |
| Zoom the picture | Plus and minus on the picture; 0 fits the whole drawing |
| Crop the picture | **Crop** in the toolbar, then **Save crop** |
| Apply changes | **Apply** |
| Save it as a file | **Save SVG** (and **Save DXF** through the standalone door) |
| Keep the original | **Keep original** (bypasses preparation) |
| Reset roles | **Reset** returns to the automatic first pass (this does not bring deleted shapes back) |
| Shut what is open | `Escape` shuts the innermost thing: a row's **More** menu, the crop view, then the editor |
| Close the editor | **Close**, or `Escape` when nothing smaller is open |

**The Drawing / Model switch.** The switch in the editor's toolbar swaps
between the drawing and the model it makes: the charm, the Logo Plate or
your own project. Every role, removal and layer is still there when you
switch back. While the editor is open, previews are drawn at draft quality;
your own quality setting returns when you close it.
In the Model view, **Render preview** draws the model with the drawing as it
stands, without applying anything. A note says it is a draft, and Close puts
the model back. Apply is the only thing that changes your design.

**The wall.** A picture with a colored background arrives with that
background as one big shape, the wall. Its row starts as **Off**. A patch of
wall closed in by the artwork, like the inside of an A, becomes a **Cut
out**, and every other color is **On**, so the charm carries the drawing
rather than a plate with the drawing cut out of it. Turn the wall on if you
want it.

**Crop.** **Crop** in the toolbar opens a crop view in the drawing's place:
the kept rectangle clear, the rest shaded, and four sliders named **Top**,
**Bottom**, **Left** and **Right**, each a share of the picture from 0 to 90
percent, with a number box beside each. The sentence under the picture says
what stays. **Save crop** applies it: a traced picture is cropped in its
pixels and traced again, and an uploaded drawing is clipped shape by shape. A
crop starts the shape list over. **Undo crop** puts the picture back, one
step, for this session. **Cancel** or `Escape` leaves the drawing as it was.

**If the result looks like a solid blob:** everything set to On is merged
into one shape. When a drawing has an outline around its detail, merging
fills the outline and swallows the detail. Set the interior shapes to
**Off**, or to **Cut out** to cut them out.

**Warnings.** Unsupported features are listed in the editor's warnings. A
path with only a stroke and no fill cannot take part in the combining, and
its row carries a warning.

Your roles and the prepared drawing are saved with the project.

### Opening and saving a DXF

The editor takes `.dxf` as well as SVG and photos, and can save one back.
Forge's own OpenSCAD engine does the converting, in your browser. On a 40 x
25 mm drawing, DXF in and DXF out each took about 0.3 seconds.

Open a DXF from the welcome screen's **Edit a drawing or photo** line or
**Design > Open a drawing in the editor…**. Forge says it is converting, then
the editor opens with each shape listed. **Save as DXF** sits beside **Save
edited SVG**.

A drawing that has been through the editor is rebuilt from its shapes, and
the rebuilt size can differ slightly: that 40 x 25 mm file came back 40.3 by
25.35. The app reports the saved size. If the difference matters for a fit,
take the SVG instead and convert it with your own tool.

OpenSCAD's DXF import reads drawing entities only. Text, dimensions and other
annotations are not read, so a file made only of those arrives empty, and
Forge says so. Export the drawing again with its outlines as geometry, or
send an SVG.

This is separate from **Export for laser cutting** in the keyguard guide,
which exports a model you are customizing.

### Choosing what to keep from a photo

A photo is traced before it becomes a shape, and tracing has to decide what
counts as a line. **What to keep from the picture** offers four answers
wherever a picture enters Forge:

| Choice | What it keeps | Best for |
|--------|---------------|----------|
| **Line art** (the default) | The drawn lines. The color behind them is dropped. | Communication symbols, line drawings, and photos of a printed symbol |
| **Solid shape** | The outline of the whole picture, filled in. | Very small pieces, and a photo where the shapes matter more than the lines |
| **Light and dark** | Whatever is darker than the background. What Forge did before. | A plain pencil drawing on white paper |
| **Colors** | The picture separated into flat colors, one shape per color, with the color behind the picture as the wall. | A colored drawing or a logo whose colors are the point |

**Why Line art is the default.** Communication symbols are black line work
over a colored fill, and the fill carries meaning. Judging by brightness
alone puts a blue field and the black drawing on it in the same bucket, and
they merge: a black person symbol inside a blue square came back as a plain
blue square with the person gone. Line art asks two questions, is it dark and
is it close to gray, so black strokes survive and colored fills do not.

Two sliders, each with a number box beside it:

- **How dark counts as a line**: higher keeps more of the picture, lower
  keeps only the darkest strokes.
- **How colorful is still a line**: lower rejects colored fills more firmly.
  Raise it if a colored line is being dropped. Line art only.

After every change Forge says what happened: how many shapes it found, how
much of the picture became ink, and whether anything looks wrong, such as
almost nothing kept, or so much kept that the result will print as one
block. If the picture had a single color behind its lines, Forge names it,
so you can pick a filament near it. It says nothing when the picture has
several fills, because their average is a color that is in none of them.

**Tracing starts and stops when you say so.** The picture is shown with a
**Start conversion** button under it. While it works, a dialog stands in
front of the page with the stages by name (reading the picture, tracing the
shapes, preparing the drawing, updating the charm), a moving bar and a
**Cancel** that stops it at any stage and gives you the picture back. A
picture small enough to be done in a moment starts by itself when chosen,
and shows the dialog only if it takes longer. A setting changed afterwards
never starts a conversion by itself: it offers **Convert again**. When the
drawing needs a look, the editor opens once the dialog has gone.

**A photo of a printed symbol.** A camera picture is not a file: it has
paper grain, uneven light and far more pixels than a charm can use, and
traced as it comes it turns into thousands of specks. When the picture came
from a camera (no transparent background, grain, and a ground that is
lighter on one side than the other), Forge works it at the size the charm
can print, forty pixels for every millimeter, smooths it first, and leaves
out specks smaller than a tenth of a square millimeter. It says what it did:
"Worked at 413 px wide, the size a 10.3 mm design can use." and "132 specks
smaller than 0.1 mm² at 10.3 mm wide were left out." Two switches under the
modes, **Smooth the picture first** and **Leave out specks under 0.1 mm²**,
start on for a camera picture and off for a file, so a logo's small letters
are never taken for grain. Turn one off and press Convert again if a mark
that mattered was lost.

**A small picture printed large.** A diagram 300 pixels across on a map
450 mm wide prints each pixel a millimeter and a half across: found at that
size, a thin line comes out in steps and small lettering runs together.
When Line art or Solid shape is chosen and a pixel would print wider than
about half a millimeter, Forge enlarges the picture smoothly first, up to
four times, and finds the lines in that. It says so: "Enlarged to 1200 px
wide first, so its lines stay smooth at 450 mm." The sliders work as
before, on the enlarged picture.

**Lines that touch.** The wires of a circuit diagram touch, so a drawing
of one converts as one shape, on one layer. In Line art, **Separate the
lines**, under the modes, sets them apart so each can go on a layer of its
own, or, in **Edit a drawing or photo**, be kept or turned off on its own;
the way a drawing comes apart is in
[the map guide](TACTILE_MAP_GUIDE.md#lines-that-touch). On a charm, a plate
or in **Edit a drawing or photo**, the marks that stay whole as lettering are
those under 40 pixels of the picture, not under 15 mm, because a design's
printed size is often chosen after it is converted. The switch starts on; turn it off and press
Convert again to keep the lines as they are.

**Crop first.** A photograph of a page is mostly page. **Crop first**,
beside Start conversion, opens the editor's crop view on the photograph
before anything is converted: four sliders take an edge off, the sentence
says what is kept, and **Save crop** converts the part you kept. Cancel or
Escape closes it with nothing converted. After a conversion the same button
reads **Crop** and traces the picture again from the kept part; Undo crop
puts it back.

**Too many shapes.** The editor lists up to a thousand shapes. A picture
that traces into more is refused before anything is prepared: the card says
how many it found and what to try (Solid shape, fewer colors, or a closer
crop), nothing is sent to the charm, and Convert again waits under it.
Cancel lands at every stage, including while the drawing is prepared.

Before you commit, Forge takes a **quick look** at a thumbnail and says
roughly what it will find: how busy the drawing is and how much of it will
become ink. It is a forecast, not a promise. For a photo it says so, and
suggests cropping first to the part you want.

**Stock icons: the caption comes off.** Icons from symbol libraries usually
carry a line of credit along the bottom, and across nine of them the caption
was 76 to 97 percent of the shapes in the drawing. Traced as it is, it
becomes forty-odd tiny specks along the bottom edge of a charm. Forge finds
that line and takes it off, says so, and offers **Undo** in case the drawing
really did end in a row of small marks. It only fires when the marks look
like a caption: enough of them, all small, all low down, all in one band.
Removing the caption removes no obligation: if the icon's license asks for
credit, you still owe it, and the panel says so.

**Lines too thin to print.** Forge measures the thinnest line at the width
the charm will print it and says so in the editor: under about half a
millimeter a line may not print, or may be too faint to feel. On a charm
every shape is measured too (see "Shapes too thin to print" above). It is a
sentence, not an action.

**Nothing is uploaded.** Tracing and every choice above happen in your
browser. You are responsible for having the right to use any image you
bring. [ARASAAC](https://arasaac.org/),
[Mulberry Symbols](https://mulberrysymbols.org/) and
[Blissymbolics](https://blissymbolics.org/) publish openly licensed sets;
check each set's license before you share what you make.

### Editing a drawing with no design open

You do not need an OpenSCAD project to use the editor. Three doors open it on a
file of its own:

- the upload area on the welcome screen: drop the drawing or photo there, or
  choose it;
- the **Edit a drawing or photo** line inside **Explore Features &
  Accessibility** on the welcome screen, and
- **Design > Open a drawing in the editor…**, once a design is open.

All of them accept an SVG, a DXF or a photo saved as PNG or JPG. A photo is
traced first, the same way a photo dropped into a file parameter is. The editor
then opens on it with **Save edited SVG** as its main action, and the file you
save is named after the one you opened -- `bird-drawing.png` comes back as
`bird-drawing-edited.svg`.

Nothing is uploaded anywhere. The tracing, the editing and the saving all happen
in your browser, and your original file is never changed.

### A drawing sent by a link

A link can bring a drawing with it. Opened, it loads the design the link names,
puts the drawing into the design's picture setting, converts a picture or a DXF
behind the usual dialog and Cancel, and opens the editor on it. Edit, press
Apply, and the charm or plate shows your edits; export the STL, or save the
edited drawing. The design parameters take `.dxf` now as well as SVG, PNG and
JPG, from a link or from the file picker.

---

## Image Measurement

Some models need pixel-based measurements -- for example, coordinates from a screenshot of a tablet app. The Image Measurement tool lets you load any image, move a crosshair around, and read X/Y pixel coordinates.

### How to use it

1. Open **Image Measurement** near the top of the Customizer, or choose **Window > Image Measurement**
2. Click **Browse** or drag an image onto the canvas (PNG, JPG, WebP, or GIF)
3. Move the mouse over the image to see coordinates update live, or focus the canvas and use arrow keys (1 px per press, Shift for 10 px steps)
4. Press **Copy X** or **Copy Y** to copy a value, then go to the parameter you want and paste it

The image dimensions show up next to the Browse button so you can verify the file wasn't resized.

**Keyboard**: Press Enter while the canvas is focused to pin the mark where it is, and Enter again to let it go. Scroll to zoom. Shift+drag to pan.

---

## Reference Image

The Reference Image puts any image behind the 3D model in the preview so you can compare visually.

### Setting it up

1. Open **Reference Image** near the top of the Customizer, or choose **Window > Reference Image**
2. Pick an image from your project files, or upload one
3. Toggle **Show overlay** on
4. Enter the overlay's real-world width and height in mm

### Fine-tuning

- **Opacity slider** -- make the image more or less transparent
- **Fit to model** -- auto-sizes the image to match the model's footprint
- **Center** -- snaps the image back to the origin
- **Offset / Rotation** -- nudge or rotate for a better fit

### Which surface it sits against

**Sits against** chooses the height the image is drawn at, by naming a surface
rather than asking for a number:

| Choice | Where the image goes |
|--------|----------------------|
| **Under the plate** | Just below the build plate. The default, and where it has always been |
| **Build plate** | Level with the plate itself |
| **Top of the model** | Just above the model's highest face, which is what you want when tracing something onto the top of a charm. It follows the model, so it moves when the model changes |
| **A height I choose** | Type the height in mm |

### Cropping

A photograph of a page is mostly page. **Crop** lets you keep the part you
want by typing the edges, with the picture beside the numbers showing the same
rectangle. If you type something that will not fit, the number is pulled back
to what actually fits, so the boxes always say what will really happen.

Cropping never changes your picture. It saves a copy named after the original
(`bird.png` becomes `bird-crop.png`), leaves the original in the list, and
points the overlay at the copy.

### Using it as a design

**Use as design** hands the image you have been tracing against to one of the
model's design parameters. It goes in the same way a file you chose by hand
would: a photograph is traced, the preparation editor opens if the drawing
needs it, and the design's proportions are measured at the same moment. If the
model has more than one design slot, you choose which one.

### The position is saved with the project

The image's position, rotation, size and chosen surface are saved **with the
project**, so reopening it later puts the reference back where you left it.
The image comes back too when it is one of the project's own files. One you
uploaded in this panel is not stored with the project, so choose it again.
Opacity and color are settings for how you like to work, so they stay the
same across every project rather than traveling with one.

Your images never leave your device. Cropping, tracing and measuring all
happen in your browser.

### A note on accessibility

The overlay is purely visual -- screen reader users won't perceive it. If you need non-visual verification, use the Image Measurement tool to check dimensions by the numbers instead.

---

## Memory and Performance

### Memory Warnings

Complex models use significant memory. The figure under the preview is what the
last drawing took, and the app warns you at different levels:

| Level | From | What Happens |
|-------|------|--------------|
| **Warning** | 400 MB | Yellow badge appears; consider simplifying |
| **High** | 800 MB | Yellow banner with suggestions |
| **Critical** | 1,200 MB | Red banner; save your work. The first time in a visit, automatic preview is turned off; you can turn it on again |

### Reducing Memory Usage

1. **Lower the preview quality**: "Fast (lower resolution)" while you try values out
2. **Reduce $fn**: If you can edit code, lower resolution values
3. **Simplify model**: Fewer features = less memory
4. **Close other tabs**: Free up browser memory

### Recovery Mode

If the app stops twice in a row while it is starting, the next visit opens in
recovery mode:

- A notice at the top says so. Your design and its settings are still there.
- For that visit, automatic preview is off and the preview quality is Fast, so
  nothing heavy is drawn until you ask for it. The notice has a button that
  turns automatic preview back on.
- Your own choices are not changed; the next visit uses them again.

---

## Tips and Best Practices

### For Beginners

1. Start with example models to learn the interface
2. Change one parameter at a time
3. Use Undo liberally (`Ctrl+Z`)
4. Save presets before major changes

### For Iteration

1. Lower the preview quality when a model is slow. It never changes the file you export
2. Save presets at milestones
3. Use descriptive preset names

### For Collaboration

1. Share presets as a file or a link ([Sharing Presets](#sharing-presets))
2. Document parameter choices in notes
3. Include model version info in preset names

---

## Troubleshooting

### Preview Not Updating

- Check that **Automatic preview** is on (a memory warning can turn it off)
- Press **Preview** (`F5`)
- Lower the preview quality

### Export Failed

- Wait for render to complete first
- Check for model errors (red error messages)
- Try a different export format

### Model Looks Wrong

- Reset parameters to defaults
- Check for conflicting parameter values
- Review parameter help text for valid ranges

### Slow Performance

- Lower the preview quality
- Close other browser tabs
- Try a different browser (Chrome often fastest)
- Reduce model complexity if possible

---

**Related Guides:**

- [Getting Started](./GETTING_STARTED.md) - First-time user introduction
- [Expert Mode Guide](./EXPERT_MODE_GUIDE.md) - Code editing interface
- [Accessibility Guide](./ACCESSIBILITY_GUIDE.md) - Keyboard and screen reader use
- [Troubleshooting](./TROUBLESHOOTING_USER_GUIDE.md) - Common issues and solutions
