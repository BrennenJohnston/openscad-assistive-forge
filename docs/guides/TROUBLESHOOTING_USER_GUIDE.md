# Troubleshooting Guide

Solutions for common issues when using OpenSCAD Assistive Forge.

## Quick Fixes

Before diving into specific issues, try these common solutions:

1. **Refresh the page** (`Ctrl+R` or `Cmd+R`)
2. **Clear browser cache** (especially after updates)
3. **Try a different browser** (Chrome often works best)
4. **Check your internet connection**

---

## Model and Rendering Issues

### Model Won't Load

**Symptoms:** File selected but nothing happens, or "Failed to load" error.

**Solutions:**

1. **Check file format**: The app opens `.scad` and `.zip` files, project folders, `.stl` files (to look at only) and `.json` presets
2. **Check file size**: 5 MB for a single `.scad` file, 250 MB for a `.zip`. If
   you open a whole folder instead, the caps are 2,000 files and 500 MB. Above
   200 files or 150 MB, expect slower renders
3. **Check ZIP structure**: If using includes, ensure file paths in code match ZIP structure
4. **Try the example models**: If examples work, the issue is with your file

### Preview Shows Nothing / Black Screen

**Symptoms:** Parameters load but preview area is empty or black.

**Solutions:**

1. **Check for model errors**: Look for red error banners
2. **Press Preview** (`F5`): Automatic preview may be off
3. **Check WebGL**: Your browser may have WebGL disabled
   - Go to `chrome://gpu` (Chrome) or `about:support` (Firefox)
   - Look for "WebGL" status
4. **Update graphics drivers**: Outdated drivers can cause WebGL issues

### Render Takes Too Long / Never Completes

**Symptoms:** "Rendering..." message stays indefinitely, or very slow.

**Solutions:**

1. **Lower the preview quality**: In **Preview Settings & Info**, choose "Fast (lower resolution)"
2. **Simplify the model**: High `$fn` values dramatically increase render time
3. **Check for infinite loops**: Some parameter combinations may cause loops
4. **Wait longer**: Complex models can take 30+ seconds
5. **Check memory**: Yellow/red warnings indicate memory pressure

### "WASM Error" or "OpenSCAD Error"

**Symptoms:** Error message mentioning WASM, OpenSCAD, or geometry issues.

**Solutions:**

1. **Check OpenSCAD syntax**: The code may have syntax errors
2. **Check for non-manifold geometry**: Boolean operations on invalid shapes fail
3. **Reduce complexity**: Very complex models may exceed memory limits
4. **Refresh and retry**: WASM can sometimes enter bad state

### A Model Fails and the Dialog Offers Another Engine

**Symptoms:** The error dialog says the failure may be the rendering engine's rather than the model's, and offers the official OpenSCAD engine.

The app runs its own build of OpenSCAD's engine (the Forge engine); OpenSCAD's own builds are there to try when it may be the cause. In the order I would try them:

1. **Download and try it** (or **Try it**, once it is kept): the status line counts the download, then the same start or render runs again on the official engine. If the model works now, you can keep using that engine; Preferences > Advanced > Engine shows which one is in use.
2. **An older official snapshot**, if the official engine fails too: the next dialog lists the three older snapshots with their download sizes. A model that worked before may work on the snapshot it was made with.
3. **Back to the Forge engine**, in that dialog or in Preferences > Advanced > Engine, when no official engine helps.

**Not now** keeps the Forge engine; the dialog does not ask again until you open another file. Downloaded engines stay in this browser until you remove them in Preferences or use Clear cache & reload.

If no engine works, please send me the model and the engine named in the status line (or in Preferences > Advanced > Engine) when it failed, as [Still Having Issues?](#still-having-issues) describes.

---

## Parameter Issues

### Parameters Not Showing

**Symptoms:** Model loads but parameter panel is empty.

**Solutions:**

1. **Check how the value is written**: a plain value shows as a number or text box, and a range after it makes a slider. A calculated value does not show
   ```openscad
   width = 50;            // a number box
   height = 50; // [10:100]  a slider
   depth = width * 2;     // calculated, not shown
   ```
2. **Check for Hidden group**: Parameters in `/* [Hidden] */` don't show

### Slider Won't Move / Stuck

**Symptoms:** Clicking or dragging slider has no effect.

**Solutions:**

1. **Try keyboard**: Focus the slider and use arrow keys
2. **Check range**: Value may already be at min/max
3. **Refresh page**: UI state may be corrupted

### Parameter Changes Not Affecting Preview

**Symptoms:** Adjusting parameters doesn't change the model.

**Solutions:**

1. **Check Automatic preview**: It may be off in **Preview Settings & Info**
2. **Press Preview** (`F5`): Draws the model with the values as they are
3. **Check parameter usage**: The parameter may not be used in geometry

### Values Reset After Refresh

**Symptoms:** Your parameter changes disappear when you refresh.

**Solutions:**

1. **Save a preset**: Press **+** under **Presets** to keep the values
2. **Save the project**: Choose **File > Save**, or press `Ctrl+S`
3. **Check browser storage**: Your browser may be clearing storage
4. **Private/Incognito mode**: Storage doesn't persist in private mode

---

## Export Issues

### Export Button Not Working

**Symptoms:** Clicking export format button does nothing.

**Solutions:**

1. **Wait for render**: Export requires successful render first
2. **Check for errors**: Fix any model errors before export
3. **Check popup blocker**: Browser may be blocking download
4. **Try different format**: Some formats may not work with certain models

### Downloaded File Empty or Corrupt

**Symptoms:** File downloads but won't open in slicer software.

**Solutions:**

1. **Check for model errors**: Errors can produce invalid output
2. **Try different format**: OBJ if STL fails, or vice versa
3. **Check file size**: Very small file suggests export failed
4. **Re-render and export**: Sometimes second attempt works

### 2D Export (SVG/DXF) Produces Nothing

**Symptoms:** SVG or DXF export yields empty file.

**Solutions:**

1. **Check model is 2D**: SVG/DXF only work with 2D models (using `projection()` or 2D primitives)
2. **Use 3D format**: If model is 3D, use STL or OBJ instead

---

## Performance Issues

### App Running Slowly

**Symptoms:** Interface laggy, parameters slow to respond.

**Solutions:**

1. **Close other tabs**: Free up browser memory
2. **Lower the preview quality**: "Fast (lower resolution)" asks the least of your computer
3. **Simplify model**: Reduce complexity if possible
4. **Try Chrome**: Often faster than other browsers

### Memory Warning Appeared

**Symptoms:** Yellow or red banner about memory usage.

**Solutions:**

1. **Yellow warning**: 
   - Dismiss and continue (monitoring)
   - Consider reducing model complexity
2. **Red critical warning**:
   - Save your work immediately
   - Export STL if needed
   - Consider reloading in recovery mode
3. **Use "Reduce Quality" button**: Lower quality uses less memory
4. **Disable auto-preview**: Click the button in warning banner

### App Crashed / Page Unresponsive

**Symptoms:** Page freezes, "Page Unresponsive" message.

**Solutions:**

1. **Wait 30-60 seconds**: May be processing complex render
2. **Force close tab**: If truly stuck, close and reopen
3. **Use recovery mode**: Add `?recovery=true` to URL
4. **Report the issue**: Note what you were doing when it crashed

---

## Editor Issues (Expert Mode)

### Editor Not Loading

**Symptoms:** Switched to Expert Mode but no editor appears.

The editor ships with the app and is not downloaded from anywhere, so this is
not a network problem.

**Solutions:**

1. **Reload the page**
2. **Check the console** (`F12` → Console) and include any error if you report it
3. **Not a fault:** if your system's "increase contrast" setting is on, you get
   the plain text editor instead of the colored one. That is deliberate

### Code Changes Not Syncing to Parameters

**Symptoms:** Edited code but Standard Mode shows old values.

**Solutions:**

1. **Check syntax**: Code must be valid to parse
2. **Save and switch**: Press `Ctrl+S` then switch modes
3. **Check annotation format**: Parameters need correct comments
4. **Use simple values**: Expressions can't sync (fall back to raw mode)

### Syntax Highlighting Missing

**Symptoms:** Code appears but all one color.

**Solutions:**

1. **Check the file type**: only `.scad` content is colored
2. **Check which editor you have**: with your system's increase-contrast setting
   on you get the plain text editor, whose coloring is lighter by design
3. **Reload the page** if the text was pasted in and never colored

---

## Accessibility Issues

### Screen Reader Not Announcing Changes

**Symptoms:** Using NVDA/JAWS/VoiceOver but not hearing updates.

**Solutions:**

1. **Check live regions**: Status messages use ARIA live regions
2. **Check screen reader settings**: Ensure live regions are enabled
3. **Focus the element**: Some announcements require focus
4. **Try different browser**: NVDA works best with Firefox, JAWS with Chrome

### Keyboard Navigation Not Working

**Symptoms:** Tab key doesn't move focus as expected.

**Solutions:**

1. **Press Escape first**: May be in a modal or trapped focus
2. **Check for modals**: Close any open dialogs
3. **Check browser mode**: Some modes capture keyboard
4. **Tab through entire page**: Focus may be in unexpected location

### High Contrast Mode Not Activating

**Symptoms:** Clicked HC button but colors unchanged.

**Solutions:**

1. **Check system settings**: May conflict with OS high contrast
2. **Try theme toggle**: Click Light/Dark buttons to reset
3. **Refresh page**: Theme state may be stuck

---

## Browser-Specific Issues

### Firefox Issues

**Common Firefox issues:**

1. **WebGL may be disabled**: Check `about:config` → `webgl.disabled`
2. **WASM may be slow**: Firefox WASM is sometimes slower than Chrome
3. **File downloads**: May prompt for save location each time

### Safari Issues

**Common Safari issues:**

1. **SharedArrayBuffer**: May not be available (affects threading)
2. **File input**: Sometimes finicky; try drag-and-drop
3. **LocalStorage**: More restrictive in private mode

### Edge Issues

**Common Edge issues:**

1. **Similar to Chrome**: Edge uses same engine, most issues same
2. **Enterprise policies**: IT policies may block features

---

## Still Having Issues?

### Before Reporting a Bug

1. **Try incognito/private mode**: Rules out extensions and cached data
2. **Try different browser**: Identifies browser-specific issues
3. **Check console for errors**: Press `F12` → Console tab
4. **Note steps to reproduce**: What exactly did you do?

### How to Report

Open an issue on [GitHub Issues](https://github.com/BrennenJohnston/openscad-assistive-forge/issues) with:

1. **Browser and version** (e.g., Chrome 120)
2. **Operating system** (e.g., Windows 11, macOS 14)
3. **Steps to reproduce** (numbered list)
4. **What you expected** vs **What happened**
5. **Console errors** (if any)
6. **Screenshots** (if visual issue)

### Get Help

- **GitHub Discussions**: For questions and community help
- **GitHub Issues**: For bugs and feature requests

---

**Related Guides:**

- [Getting Started](./GETTING_STARTED.md) - Basic usage
- [Standard Mode Guide](./STANDARD_MODE_GUIDE.md) - Parameter customization
- [Expert Mode Guide](./EXPERT_MODE_GUIDE.md) - Code editing
- [Accessibility Guide](./ACCESSIBILITY_GUIDE.md) - AT support
