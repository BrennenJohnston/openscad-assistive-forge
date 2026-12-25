/**
 * Library Test Example
 * Demonstrates using OpenSCAD library bundles (MCAD)
 * @license CC0-1.0 (Public Domain)
 */

// This example uses MCAD library for rounded boxes
use <MCAD/boxes.scad>;

/*[Dimensions]*/
// Box width (mm)
width = 45; // [20:100]

// Box depth (mm)
depth = 35; // [20:100]

// Box height (mm)
height = 28; // [10:50]

// Corner radius (mm)
radius = 4; // [1:15]

/*[Options]*/
// Box style. Rounded is drawn with the MCAD library, Simple is a plain cube.
style = "Rounded"; // [Simple, Rounded]

/*[Hidden]*/
// Fragment number for curves
$fn = 64;

/*[Style Options]*/
// Round only the sides (faster) or all edges including top/bottom
sidesonly = true; // [true, false]

// Main module
module main() {
    if (style == "Rounded") {
        // Use MCAD's rounded box function
        // roundedCube(size, r, sidesonly, center)
        // - size: [x, y, z] dimensions
        // - r: corner radius
        // - sidesonly: true = round only vertical edges, false = round all edges
        roundedCube([width, depth, height], radius, sidesonly, center = true);
    } else {
        // Simple cube for comparison
        cube([width, depth, height], center=true);
    }
}

// Render
main();
