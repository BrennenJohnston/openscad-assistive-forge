// =============================================================================
// Braille Charm — Parametric Braille Charm/Pendant Generator
// =============================================================================
// VERSION = 1.3.0 (OpenSCAD Assistive Forge)
// License: GPL-3.0-or-later
//          https://www.gnu.org/licenses/gpl-3.0.html
//
// A small charm, pendant, or zipper pull carrying one or two braille cells.
// The charm base (shapes, border, keychain hole / bail loop) is adapted from
// Nasif's Charm Maker (concept by Nasif Zaman, CC0); the bracelet_clip shape
// is adapted from the Forge's Bracelet Clip Charm (q_charm.scad, CC0; AAC
// bracelet charm prior art by Duy Do, UW WOOF3D,
// thingiverse.com/thing:7153594); the braille dot system (rounded dots,
// Unicode braille decoding) is adapted from the Braille Wedge Card STL
// Generator by Brennen Johnston
// (https://github.com/BrennenJohnston/braille-wedge-card-openscad). The
// dots keep to the ranges of ADA 703.3.1, as the Braille Sign's do: each
// slider covers only its range, and the model stops on a value outside it.
//
// Upstream: the standalone desktop version of this generator is
// Braille Charm STL Generator
// (https://github.com/BrennenJohnston/braille-charm-openscad), PolyForm
// Noncommercial; this Forge example is relicensed by the copyright holder to
// GPL-3.0-or-later.
//
// PRINT ORIENTATIONS — every shape exports already oriented for printing
//  • Angled (default for the pendant shapes): the charm leans back at
//    face_angle_deg (75 degrees: in CHI 2024 research, braille printed at
//    75 degrees or vertical was read faster than flat and rated more
//    comfortable, and near-vertical printing moves the layer seams off the
//    finger-contact surface). The bottom edge is sunk
//    bed_contact_mm into the bed and trimmed flat, so the first layer is a
//    real contact strip instead of a knife edge. A single slim break-away
//    support fin stands behind the charm, joined by tiny snap-off bridges
//    and grounded by a built-in brim, so the whole thing prints support-free
//    as ONE fused STL. Snap the fin off after printing.
//  • Flat: the charm lies on the bed with the dots facing up. Simple and
//    reliable; dot quality depends on your first layers.
//  • bracelet_clip (the DEFAULT shape): always prints STANDING VERTICALLY —
//    the C-clip profile lies on the bed (a "C" seen from above) and the
//    braille face is a vertical wall, so the dots print crisply with NO
//    support fin at all. The braille is rotated 90 degrees on the face so it
//    reads along the band when the clip is worn on a bracelet.
//    print_orientation, border, and attachment are ignored for this shape
//    (the clip is its own attachment). Large Charm / Small Charm presets
//    matching the original Bracelet Clip Charm ship with the example.
//
// HOW TO USE (in the Forge, the Braille translation panel does step 1 for you)
//  1. Put 1-2 Unicode braille characters in braille_chars (e.g. from
//     https://www.branah.com/braille-translator - Unicode output, NOT ASCII).
//  2. Pick charm_shape, size, border, and attachment. bracelet_clip has its
//     own size controls under [Bracelet Clip].
//  3. Pick print_orientation; for Angled, tune the fin under [Support Fin].
//  4. To print SEVERAL charms in one file (e.g. one charm per letter of a
//     word), set charm_layout = "All charms" under [Multi-Charm Layout] and
//     fill Charm_1..Charm_12 with the braille for each charm (empty slots
//     are skipped). The charms are laid out side by side along X,
//     charm_gap_mm apart. In the Forge the Braille translation panel fills
//     these for you.
//  5. Render (F6) -> File -> Export -> STL. Print as modeled — no rotation
//     needed in the slicer.
// =============================================================================

/* [Braille Text] */
// One or two Unicode braille characters (a capital indicator counts as a cell)
braille_chars = "⠠⠁";

/* [Multi-Charm Layout] */
// Render one charm (braille_chars) or every non-empty Charm_N below in one
// file, laid out side by side along X.
charm_layout = "Single"; // [Single, All charms]
// Gap between neighboring charm footprints in All-charms mode (mm)
charm_gap_mm = 5; // [0:0.5:50]
// Braille for charm 1 in All-charms mode (empty = skipped)
Charm_1 = "";
// Braille for charm 2
Charm_2 = "";
// Braille for charm 3
Charm_3 = "";
// Braille for charm 4
Charm_4 = "";
// Braille for charm 5
Charm_5 = "";
// Braille for charm 6
Charm_6 = "";
// Braille for charm 7
Charm_7 = "";
// Braille for charm 8
Charm_8 = "";
// Braille for charm 9
Charm_9 = "";
// Braille for charm 10
Charm_10 = "";
// Braille for charm 11
Charm_11 = "";
// Braille for charm 12
Charm_12 = "";

/* [Charm Shape] */
// Base shape of the charm. bracelet_clip (default) is a C-clip for silicone bracelets that always prints standing vertically with no support fin.
charm_shape = "bracelet_clip"; // [bracelet_clip, circle, square, rounded_rect, hexagon, oval]
// Width of the charm (mm)
charm_width = 30; // [15:1:60]
// Height of the charm (mm; ignored for circle, square, and hexagon)
charm_height = 30; // [15:1:60]
// Thickness of the charm body (mm)
charm_thickness = 3; // [1.5:0.5:8]
// Corner rounding for square and rounded rectangle shapes (mm)
corner_radius = 4; // [0:0.5:15]

/* [Bracelet Clip] */
// Length of the inner bracelet channel (mm) @depends(charm_shape==bracelet_clip)
clip_channel_length = 15; // [10:1:25]
// Clip height along the bracelet direction = the vertical print height (mm) @depends(charm_shape==bracelet_clip)
clip_height = 22; // [10:1:40]
// Front-to-back depth of the C-clip profile (mm) @depends(charm_shape==bracelet_clip)
clip_profile_depth = 8.65; // [6:0.05:15]
// Wall thickness of the clip (mm) @depends(charm_shape==bracelet_clip)
clip_wall_thickness = 2.25; // [1.25:0.25:4]
// Width of the opening between the clip legs (mm) @depends(charm_shape==bracelet_clip)
clip_gap_width = 3; // [2:0.5:8]
// Shift the gap opening left (-) / right (+) for asymmetric legs (mm) @depends(charm_shape==bracelet_clip)
clip_gap_offset = 2; // [-4:0.5:4]
// Outer corner rounding of the C profile (mm) @depends(charm_shape==bracelet_clip)
clip_corner_radius = 2; // [0:0.5:4]
// Inner channel corner rounding (mm) @depends(charm_shape==bracelet_clip)
clip_inner_radius = 1; // [0:0.25:3]
// Rounds every remaining profile edge, like the original clip's edge radius (mm) @depends(charm_shape==bracelet_clip)
clip_edge_radius = 1.0; // [0:0.25:3]
// Rounds the top rim of the printed clip, like the original clip's side edge radius. The bottom rim stays flat so the first layer keeps full bed contact. (mm) @depends(charm_shape==bracelet_clip)
clip_side_radius = 2.5; // [0:0.25:3]
// Braille rotation on the face (deg). The clip hangs sideways on a worn bracelet, so the braille is rotated 90 degrees to read along the band; flip the sign for the opposite clip-on direction. @depends(charm_shape==bracelet_clip)
clip_braille_rotation = 90; // [90, -90]
// Nudge the braille left (-) / right (+) across the face; 0 = centered (mm) @depends(charm_shape==bracelet_clip)
clip_braille_left_right = 0; // [-10:0.5:10]
// Nudge the braille down (-) / up (+) the face; 0 = centered (mm) @depends(charm_shape==bracelet_clip)
clip_braille_up_down = 0; // [-10:0.5:10]

/* [Border] */
// Add a raised border ring around the face
add_border = "yes"; // [yes, no]
// Border width (mm)
border_width = 1.5; // [0.5:0.5:4]
// Border height above the face (mm). Keep it below the dot height so the
// border never shields the dots from reading fingers.
border_height = 0.5; // [0.2:0.1:2.0]

/* [Attachment] */
// How the charm attaches to a chain, ring, or pin
attachment_type = "keychain_hole"; // [keychain_hole, bail_loop, none]
// Hole diameter (for keychain hole, mm)
hole_diameter = 4; // [2:0.5:8]
// Bail loop thickness (for bail loop, mm)
bail_thickness = 2; // [1:0.5:4]
// Bail loop inner radius (mm)
bail_inner_radius = 3; // [2:0.5:6]

/* [Print Orientation] */
// Angled (default) = the charm leans back at face_angle_deg with a break-away
// support fin (best dot quality, prints as modeled). Flat = dots face up on
// the bed. Ignored for bracelet_clip, which always prints vertically.
print_orientation = "Angled"; // [Angled, Flat]
// Face angle from the horizontal bed (deg) in Angled mode. 75 = CHI sweet spot.
face_angle_deg = 75; // [60:1:90]
// Flat first-layer contact strip (mm) in Angled mode: the leaning charm is
// sunk this far into the bed and trimmed flat, so the bottom edge meets the
// print surface with real area instead of a knife edge. 2 mm exposes the
// full charm cross-section plus a wide chord on curved outlines.
bed_contact_mm = 2.0; // [0.2:0.1:4]

/* [Support Fin (Angled)] */
// Break-away support fin behind the leaning charm (Angled mode only). When
// Off the bare leaning charm is exported (add slicer supports yourself).
// Defaults are slimmer than the wedge card's: a charm is a much smaller
// print, so one thin fin with two bridges is enough.
support_fin = "On"; // [On, Off]
// Horizontal gap between the charm's back face and the fin (mm)
fin_offset_mm = 1.0; // [0.2:0.05:10]
// Fin prism thickness along X (mm). Keep a multiple of nozzle width.
fin_thickness_mm = 0.8; // [0.2:0.05:10]
// Fin height as a fraction of the leaning charm height
fin_height_frac = 1.0; // [0.05:0.01:1]
// MINIMUM number of break-away bridges up the fin. Taller charms add more
// automatically (about one bridge per 10 mm of fin height).
bridge_count = 3; // [1:1:20]
// Bridge size along X (mm)
bridge_width_mm = 0.5; // [0.2:0.05:8]
// Bridge size along Z (mm)
bridge_height_mm = 0.5; // [0.2:0.05:8]
// How far each bridge merges into the charm back face (mm). 0.3-0.4 mm
// connects during the print but snaps off clean.
bridge_contact_mm = 0.3; // [0.1:0.05:3]
// Built-in brim flange width around the fin base (mm; 0 = no brim)
brim_width_mm = 1.5; // [0:0.25:25]
// Brim layer thickness (mm, ~1-2 layers)
brim_thickness_mm = 0.2; // [0.1:0.05:3]

/* [Braille Dot Shape] */
// Spacing between dots within a cell (mm). ADA 703.3.1: 2.3 to 2.5.
dot_spacing = 2.5; // [2.3:0.01:2.5]
// Horizontal spacing between cells (mm). ADA 703.3.1: 0.241 to 0.300 in (6.1 to 7.6 mm printed); the charm allows 6.1214 to 7.6.
cell_spacing = 7.0; // [6.13:0.01:7.6]

/* [Braille Dot Shape - Rounded] */
// Defaults stay ADA-legal: base_height + dome_height <= 0.9 mm, 1.6 mm base.
// Dot base diameter (mm). ADA 703.3.1: 1.5 to 1.6.
rounded_dot_base_diameter = 1.6; // [1.5:0.01:1.6]
// Rounded dot base height (mm)
rounded_dot_base_height   = 0.35; // [0:0.01:2]
// Rounded dome diameter (mm)
rounded_dot_dome_diameter = 1.4; // [0.5:0.01:3]
// Rounded dot dome height (mm)
rounded_dot_dome_height   = 0.35; // [0.1:0.01:2]

/* [Rendering Quality] */
// Sphere quality for rounded shapes
render_quality = "Medium"; // [Low, Medium, High]
// Number of segments for cone shapes
cone_segments = 40; // [8:1:64]

/* [Hidden] */
$fn = 64;

// =============================================================================
// CALCULATED VALUES
// =============================================================================

// The bracelet clip always prints standing vertically (C profile on the bed,
// braille on a vertical wall) — it needs no lean and no support fin.
clip_on = (charm_shape == "bracelet_clip");
angled_on = !clip_on && (print_orientation == "Angled");
fin_on = angled_on && ((support_fin == "On") || (support_fin == true));

quality_fn = (render_quality == "Low")    ? 24 :
             (render_quality == "Medium") ? 32 :
             (render_quality == "High")   ? 64 : 32;

// Effective outline dimensions. shape_h is the TRUE vertical extent of the
// outline (a flat-side hexagon from circle($fn=6) is only sin(60) of its
// width tall), used for attachment placement and the Angled-mode lean math.
effective_width  = charm_width;
effective_height =
    (charm_shape == "circle" || charm_shape == "square" || charm_shape == "hexagon")
        ? charm_width
        : charm_height;
shape_h = (charm_shape == "hexagon")
    ? charm_width * sin(60)
    : effective_height;

// Dot metrics
dot_total_height = rounded_dot_base_height + rounded_dot_dome_height;
DOT_FACE_EMBED = 0.02;

// Leaning geometry (Angled mode). The charm is built flat, then rotated 180
// degrees about Z and leaned back by rotate([-face_angle_deg, 0, 0]); this
// keeps the braille reading left-to-right and the attachment at the top.
// The lean maps the outline height to a vertical rise of shape_h*sin(angle)
// and a horizontal run of shape_h*cos(angle) (same math as the wedge card).
lean_height = shape_h * sin(face_angle_deg);
lean_run    = shape_h * cos(face_angle_deg);
// A leaned flat charm would touch the bed along a knife-edge line, so it is
// sunk by bed_contact_mm and cut flat at z=0, giving the bottom edge a real
// first-layer contact strip. For the plate-like shapes a sink of about
// charm_thickness*cos(angle) already exposes the full plate cross-section
// (~charm_thickness/sin(angle) deep) as first-layer area.
BED_SINK = bed_contact_mm;
// Lift so the lowest edge of the leaned charm rests on the bed (minus sink)
lean_lift   = (shape_h / 2) * sin(face_angle_deg) - BED_SINK;
// Y of the charm's BACK face (the z_local = 0 plane) at height z
function charm_back_y(z) = (lean_lift - z) / tan(face_angle_deg);

// Bracelet clip geometry (adapted from q_charm.scad). The C profile is drawn
// in the XY plane — gap opening toward -Y, flat braille wall toward +Y — and
// extruded straight up, so the exported STL already stands in its printing
// orientation: a "C" seen from above, braille on a vertical wall.
CLIP_MIN_INNER = 1.5;
clip_wall_eff  = min(clip_wall_thickness, (clip_profile_depth - CLIP_MIN_INNER) / 2);
clip_inner_d   = max(CLIP_MIN_INNER, clip_profile_depth - 2 * clip_wall_eff);
clip_outer_w   = clip_channel_length + 2 * clip_wall_eff;
clip_safe_ocr  = min(clip_corner_radius, clip_outer_w / 2 - 0.05, clip_profile_depth / 2 - 0.05);
clip_safe_icr  = min(clip_inner_radius, clip_inner_d / 2 - 0.1, clip_gap_width / 2 - 0.1);
// Rounding clamps mirror q_charm.scad so thin walls can never be erased
clip_safe_edge = min(clip_edge_radius, min(clip_wall_eff, clip_inner_d, clip_gap_width) / 2);
clip_safe_side = min(clip_side_radius,
                     min(clip_wall_eff, clip_inner_d, clip_gap_width, clip_height) / 2 - 0.1);
// Flat span of the braille wall between the rounded outer corners
clip_face_width = clip_outer_w - 2 * clip_safe_ocr;

// Multi-charm layout: the non-empty Charm_N strings, or braille_chars when
// charm_layout = Single (or when every Charm_N slot is empty).
multi_charm_on = (charm_layout == "All charms");
_charm_slots = [Charm_1, Charm_2, Charm_3, Charm_4, Charm_5, Charm_6,
                Charm_7, Charm_8, Charm_9, Charm_10, Charm_11, Charm_12];
_charm_values = [for (c = _charm_slots) if (len(c) > 0) c];
active_charms = (multi_charm_on && len(_charm_values) > 0)
    ? _charm_values
    : [braille_chars];
charms_count = len(active_charms);
// Longest charm in braille cells (drives the shared width diagnostics)
max_charm_cells = max([for (c = active_charms) len(c)]);

// Bed footprint of ONE charm along X. The bracelet clip stands with its C
// profile on the bed (clip_outer_w wide); pendant shapes span
// effective_width, widened by the fin brim when the Angled support fin is
// on (the fin is centered, so its brim only matters for very slim charms).
charm_footprint_w = clip_on
    ? clip_outer_w
    : (fin_on ? max(effective_width, fin_thickness_mm + 2 * brim_width_mm)
              : effective_width);
// In All-charms mode successive charms step along +X by this pitch, so
// neighboring footprints are separated by exactly charm_gap_mm.
charm_pitch_mm = charm_footprint_w + charm_gap_mm;
// Total bed width used by the whole All-charms layout
multi_total_width_mm = charms_count * charm_footprint_w
                     + (charms_count - 1) * charm_gap_mm;

// =============================================================================
// HELPER FUNCTIONS (braille decoding — shared with the wedge card)
// =============================================================================
function is_braille_char(c) = (c >= 10240 && c <= 10495);
function has_invalid_chars(str) =
    len(str) == 0 ? false :
    len([for (i = [0:len(str)-1]) if (!is_braille_char(ord(str[i]))) i]) > 0;
function get_dot_pattern(char) =
    let(code = ord(char))
    (code >= 10240 && code <= 10495) ?
        let(pattern = code - 10240)
        [
            (pattern % 2) >= 1 ? 1 : 0,
            floor(pattern / 2)  % 2 >= 1 ? 1 : 0,
            floor(pattern / 4)  % 2 >= 1 ? 1 : 0,
            floor(pattern / 8)  % 2 >= 1 ? 1 : 0,
            floor(pattern / 16) % 2 >= 1 ? 1 : 0,
            floor(pattern / 32) % 2 >= 1 ? 1 : 0
        ]
    : [0, 0, 0, 0, 0, 0];

// Dot offsets in the FLAT face frame (+X = reading direction, +Y = up):
// columns left/right of the cell center, rows top/middle/bottom.
dot_col_x_offsets = [-dot_spacing / 2, +dot_spacing / 2];
dot_row_y_offsets = [+dot_spacing, 0, -dot_spacing];
dot_positions     = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]];

// =============================================================================
// DOT MODULE (shared geometry with the wedge card)
// =============================================================================
module braille_dot_centered() {
    _total_height = rounded_dot_base_height + rounded_dot_dome_height;
    _dome_r = rounded_dot_dome_diameter / 2;
    _R_sphere = (_dome_r * _dome_r + rounded_dot_dome_height * rounded_dot_dome_height) / (2 * rounded_dot_dome_height);
    _center_z = rounded_dot_base_height + rounded_dot_dome_height - _R_sphere;
    _fuse = 0.02;
    translate([0, 0, -_total_height / 2]) {
        union() {
            translate([0, 0, (rounded_dot_base_height + _fuse) / 2])
            cylinder(
                h  = rounded_dot_base_height + _fuse,
                r1 = rounded_dot_base_diameter / 2,
                r2 = rounded_dot_dome_diameter / 2,
                center = true,
                $fn = cone_segments
            );
            intersection() {
                translate([0, 0, _center_z])
                sphere(r = _R_sphere, $fn = quality_fn);
                translate([0, 0, rounded_dot_base_height + _R_sphere])
                cube([_R_sphere * 4, _R_sphere * 4, _R_sphere * 2], center = true);
            }
        }
    }
}

// =============================================================================
// CHARM BASE (adapted from Nasif's Charm Maker)
// =============================================================================
// A corner radius of exactly half a side would leave offset() a square of no
// size to round, and the whole charm would be gone. A hair less still prints
// round.
function corner_radius_within(side) = min(corner_radius, side / 2 - 0.01);

module charm_base_2d() {
    if (charm_shape == "circle") {
        circle(d = effective_width);
    } else if (charm_shape == "oval") {
        scale([1, effective_height / effective_width])
            circle(d = effective_width);
    } else if (charm_shape == "hexagon") {
        // Vertices left/right, flat edges top and bottom (stable contact
        // line on the bed in Angled mode; vertical extent = width*sin(60))
        circle(d = effective_width, $fn = 6);
    } else if (charm_shape == "rounded_rect") {
        r = corner_radius_within(min(effective_width, effective_height));
        if (r > 0) {
            offset(r = r)
                square([effective_width - 2*r, effective_height - 2*r], center = true);
        } else {
            square([effective_width, effective_height], center = true);
        }
    } else {
        // square
        r = corner_radius_within(effective_width);
        if (r > 0) {
            offset(r = r)
                square([effective_width - 2*r, effective_width - 2*r], center = true);
        } else {
            square([effective_width, effective_width], center = true);
        }
    }
}

// Body and raised border are carved from ONE extrusion: extruding a separate
// border ring and stacking it on the body leaves the two outer walls
// coincident, and on curved outlines the 2D difference()'s re-tessellation
// exports T-junction open edges (non-watertight STL). Cutting the face
// recess out of a single taller solid has no coincident surfaces at all.
module charm_body() {
    if (add_border == "yes") {
        difference() {
            linear_extrude(height = charm_thickness + border_height)
                charm_base_2d();
            translate([0, 0, charm_thickness])
                linear_extrude(height = border_height + 1)
                    offset(r = -border_width)
                        charm_base_2d();
        }
    } else {
        linear_extrude(height = charm_thickness)
            charm_base_2d();
    }
}

module attachment_cut() {
    if (attachment_type == "keychain_hole") {
        hole_y = shape_h / 2 - hole_diameter / 2 - 1.5;
        translate([0, hole_y, -0.01])
            cylinder(d = hole_diameter, h = charm_thickness + border_height + 0.02);
    }
}

module attachment_add() {
    if (attachment_type == "bail_loop") {
        translate([0, shape_h / 2, charm_thickness / 2])
            rotate([0, 90, 0])
                rotate_extrude(angle = 180, $fn = 32)
                    translate([bail_inner_radius, 0, 0])
                        circle(d = bail_thickness);
    }
}

// =============================================================================
// BRAILLE DOTS ON THE FACE
// =============================================================================
// Cells are laid out along +X and centered on the face; the attachment sits
// above, so the dot block is nudged down slightly when a hole/bail is used.
braille_y_offset = (attachment_type == "none" || clip_on) ? 0 : -hole_diameter / 4;

// The braille block in a face-local frame: +X = reading direction, +Y = up
// the cell, +Z = out of the face, dot bases resting on the z = 0 plane
// (embedded DOT_FACE_EMBED so the union genuinely fuses with the body).
// chars is the Unicode braille string for THIS charm (multi-charm mode
// renders a different string per charm).
module braille_cells_local(chars) {
    cells = len(chars);
    if (cells > 0) {
        for (i = [0 : cells - 1]) {
            x_cell = (i - (cells - 1) / 2) * cell_spacing;
            dots = get_dot_pattern(chars[i]);
            for (d = [0:5]) {
                if (dots[d] == 1) {
                    dot_pos = dot_positions[d];
                    dot_x = x_cell + dot_col_x_offsets[dot_pos[1]];
                    dot_y = dot_row_y_offsets[dot_pos[0]];
                    translate([dot_x, dot_y, dot_total_height / 2 - DOT_FACE_EMBED])
                        braille_dot_centered();
                }
            }
        }
    }
}

module face_braille_dots(chars) {
    translate([0, braille_y_offset, charm_thickness])
        braille_cells_local(chars);
}

// =============================================================================
// COMPLETE FLAT CHARM
// =============================================================================
module flat_charm(chars) {
    difference() {
        union() {
            charm_body();
            attachment_add();
            face_braille_dots(chars);
        }
        attachment_cut();
    }
}

// =============================================================================
// BRACELET CLIP (adapted from the Bracelet Clip Charm, q_charm.scad)
// =============================================================================
// C-clip cross-section in the XY plane: a rounded outer rectangle minus the
// bracelet channel and the gap through the -Y wall. The +Y wall stays solid
// and carries the braille.
module clip_profile_2d() {
    max_gap_shift   = (clip_channel_length - clip_gap_width) / 2 - 1;
    safe_gap_offset = max(-max_gap_shift, min(clip_gap_offset, max_gap_shift));
    gap_ext = 10;
    difference() {
        offset(r = clip_safe_ocr)
            square([clip_outer_w - 2 * clip_safe_ocr,
                    clip_profile_depth - 2 * clip_safe_ocr], center = true);
        // Channel + gap slot, optionally smoothed at the inner corners
        offset(r = clip_safe_icr) offset(r = -clip_safe_icr)
            union() {
                square([clip_channel_length, clip_inner_d], center = true);
                translate([safe_gap_offset,
                           -clip_profile_depth / 2 + (clip_wall_eff - gap_ext) / 2])
                    square([clip_gap_width, clip_wall_eff + gap_ext], center = true);
            }
    }
}

// Edge rounding: a closing pass (offset out then in) rounds the remaining
// concave profile edges, matching q_charm's edge_rounded_profile().
module clip_edge_rounded_profile() {
    if (clip_safe_edge > 0)
        offset(r = clip_safe_edge) offset(r = -clip_safe_edge)
            clip_profile_2d();
    else
        clip_profile_2d();
}

// Extruded straight up from the bed: no supports needed, the C is
// self-supporting and the braille wall is vertical. The TOP rim is rounded
// with q_charm's stepped side-edge technique; the bottom rim intentionally
// stays sharp so the first layer keeps the profile's full bed contact.
module clip_body() {
    if (clip_safe_side > 0) {
        steps  = max(4, min(round($fn / 8), 12));
        body_h = clip_height - clip_safe_side;

        linear_extrude(height = body_h)
            clip_edge_rounded_profile();

        for (i = [0 : steps - 1]) {
            a  = 90 * i / steps;
            a2 = 90 * (i + 1) / steps;
            z0    = clip_safe_side * sin(a);
            sh    = clip_safe_side * (sin(a2) - sin(a)) + 0.01;
            inset = clip_safe_side * (1 - cos(a));

            translate([0, 0, body_h + z0])
                linear_extrude(height = sh)
                    offset(r = -inset)
                        clip_edge_rounded_profile();
        }
    } else {
        linear_extrude(height = clip_height)
            clip_edge_rounded_profile();
    }
}

// Braille on the vertical +Y wall. rotate([90, 0, 180]) maps the face-local
// frame (+X reading, +Y up, +Z out) to global (-X, +Z, +Y): to a viewer
// standing at +Y the text reads left-to-right with row 1 at the top. The
// extra clip_braille_rotation (default 90) then turns the cells sideways on
// the face, so the braille reads along the band when the clip is worn on a
// bracelet; the left/right and up/down nudges move the block from its
// centered default (positive = viewer's right / up).
module clip_braille_dots(chars) {
    translate([-clip_braille_left_right,
               clip_profile_depth / 2,
               clip_height / 2 + clip_braille_up_down])
        rotate([90, 0, 180])
            rotate([0, 0, clip_braille_rotation])
                braille_cells_local(chars);
}

module clip_charm(chars) {
    union() {
        clip_body();
        clip_braille_dots(chars);
    }
}

// =============================================================================
// ANGLED MODE — lean + break-away support fin (wedge-card technique)
// =============================================================================
// The flat charm is rotated 180 deg about Z, leaned back by
// rotate([-face_angle_deg, 0, 0]), and lifted onto the bed. Net effect:
// braille reads left-to-right at face_angle_deg, attachment at the top.
module leaning_charm(chars) {
    difference() {
        translate([0, 0, lean_lift])
            rotate([-face_angle_deg, 0, 0])
                rotate([0, 0, 180])
                    flat_charm(chars);
        // Trim the sunk sliver below the bed -> flat first-layer strip
        translate([0, 0, -shape_h])
            cube([4 * effective_width, 4 * shape_h, 2 * shape_h], center = true);
    }
}

// Actual top of the leaned charm above the bed (after the bed sink)
lean_top = lean_height - BED_SINK;
function fin_top_z() = fin_height_frac * lean_top;

// Bridges scale with the object: never fewer than bridge_count, plus one per
// ~10 mm of fin height so taller charms get proportionally more anchoring.
BRIDGE_AUTO_INTERVAL_MM = 10;
effective_bridge_count = max(bridge_count, ceil(fin_top_z() / BRIDGE_AUTO_INTERVAL_MM));

// Single central fin (x = 0): every charm outline reaches its full height on
// the center column, so the break-away bridges always land on charm material.
module support_fin_2d() {
    polygon([
        [-lean_run / 2 - fin_offset_mm, 0],
        [+lean_run / 2 - fin_offset_mm, 0],
        [-lean_run / 2 - fin_offset_mm, fin_top_z()]
    ]);
}

module support_fin() {
    translate([-fin_thickness_mm / 2, 0, 0])
        rotate([90, 0, 90])
            linear_extrude(height = fin_thickness_mm)
                support_fin_2d();
}

module fin_brim() {
    if (brim_width_mm > 0 && brim_thickness_mm > 0) {
        y_back  = -lean_run / 2 - fin_offset_mm;
        y_front = +lean_run / 2 - fin_offset_mm;
        y_lo = y_back - brim_width_mm;
        // Stop the brim short of the charm's bottom contact line so the
        // exported STL never has a self-touching boundary.
        y_hi = min(y_front + brim_width_mm, lean_run / 2 - 0.05);
        translate([-fin_thickness_mm / 2 - brim_width_mm, y_lo, 0])
            cube([fin_thickness_mm + 2 * brim_width_mm, y_hi - y_lo, brim_thickness_mm]);
    }
}

module fin_bridges() {
    eps = 0.01;
    top_clear = 0.1;
    n_bridges = effective_bridge_count;
    z_lo = min(max(bridge_height_mm, 2),
               max(fin_top_z() - bridge_height_mm / 2 - top_clear, bridge_height_mm / 2));
    z_hi = max(z_lo, fin_top_z() - bridge_height_mm / 2 - top_clear);
    for (k = [0 : n_bridges - 1]) {
        z_k = (n_bridges == 1)
            ? (z_lo + z_hi) / 2
            : z_lo + (z_hi - z_lo) * k / (n_bridges - 1);
        y_far  = -lean_run / 2 - fin_offset_mm - eps;      // into the fin spine
        y_near = charm_back_y(z_k) + bridge_contact_mm;    // merged into the charm
        translate([-bridge_width_mm / 2, y_far, z_k - bridge_height_mm / 2])
            cube([bridge_width_mm, y_near - y_far, bridge_height_mm]);
    }
}

module support_structure() {
    support_fin();
    fin_brim();
    fin_bridges();
}

// =============================================================================
// ADA RANGES
// =============================================================================
// The charm keeps the braille dot ranges the Braille Sign keeps. Each is the
// stricter of ADA 703.3.1's inch figure and its printed metric figure
// (docs/guides/BRAILLE_STANDARDS.md). Outside one the model stops.
ADA_DOT_BASE_MM         = [1.5, 1.6];      // 0.059 to 0.063 in; printed 1.5 to 1.6 mm
ADA_DOT_SPACING_MM      = [2.3, 2.5];      // 0.090 to 0.100 in; printed 2.3 to 2.5 mm
ADA_CELL_SPACING_MM     = [6.1214, 7.6];   // 0.241 to 0.300 in; printed 6.1 to 7.6 mm
ADA_DOT_HEIGHT_MM       = [0.635, 0.9];    // 0.025 to 0.037 in; printed 0.6 to 0.9 mm

function in_range(v, r) = v >= r[0] && v <= r[1];

assert(in_range(rounded_dot_base_diameter, ADA_DOT_BASE_MM),
       str("rounded_dot_base_diameter must be ", ADA_DOT_BASE_MM[0], " to ", ADA_DOT_BASE_MM[1], " mm (ADA 703.3.1)."));
assert(in_range(dot_spacing, ADA_DOT_SPACING_MM),
       str("dot_spacing must be ", ADA_DOT_SPACING_MM[0], " to ", ADA_DOT_SPACING_MM[1], " mm (ADA 703.3.1)."));
assert(in_range(cell_spacing, ADA_CELL_SPACING_MM),
       str("cell_spacing must be ", ADA_CELL_SPACING_MM[0], " to ", ADA_CELL_SPACING_MM[1], " mm (ADA 703.3.1, in inches and in millimeters)."));
assert(in_range(rounded_dot_base_height + rounded_dot_dome_height - DOT_FACE_EMBED, ADA_DOT_HEIGHT_MM),
       str("The dots must rise ", ADA_DOT_HEIGHT_MM[0], " to ", ADA_DOT_HEIGHT_MM[1], " mm above the charm: rounded_dot_base_height plus rounded_dot_dome_height (ADA 703.3.1, in inches and in millimeters)."));

// =============================================================================
// CONSOLE DIAGNOSTICS
// =============================================================================
// Extent of the braille block on the face (widest dot geometry included);
// in All-charms mode the longest charm string governs the fit checks.
_dot_block_w = (max_charm_cells - 1) * cell_spacing + dot_spacing + rounded_dot_base_diameter;
_dot_block_h = 2 * dot_spacing + rounded_dot_base_diameter;

echo(clip_on
    ? str("Braille charm: ", charms_count, " charm(s), up to ", max_charm_cells,
          " cell(s) on a bracelet_clip, ",
          clip_outer_w, " x ", clip_height, " mm vertical face")
    : str("Braille charm: ", charms_count, " charm(s), up to ", max_charm_cells,
          " cell(s) on a ", charm_shape, " ",
          effective_width, " x ", effective_height, " mm face"));
if (multi_charm_on)
    echo(str("Multi-charm layout: ", charms_count, " charm(s), ", charm_gap_mm,
             " mm apart; total bed width ", multi_total_width_mm, " mm"));
if (multi_charm_on && multi_total_width_mm > 250)
    echo(str("WARNING: the All-charms layout needs ", multi_total_width_mm,
             " mm of bed width, which may exceed common print beds. Reduce",
             " charm_gap_mm or print charms singly."));
for (c = active_charms) {
    if (len(c) > 2)
        echo(str("WARNING: \"", c, "\" has ", len(c),
                 " cells but a charm face is designed for 1-2. Use fewer",
                 " characters (a capital indicator counts as a cell)."));
    if (has_invalid_chars(c))
        echo(str("WARNING: \"", c, "\" contains non-braille characters.",
                 " Use Unicode braille (U+2800-U+28FF)."));
}
if (!clip_on && max_charm_cells > 0 &&
        _dot_block_w > effective_width - 2 * (add_border == "yes" ? border_width : 0))
    echo("WARNING: the braille block is wider than the charm face. Enlarge the charm or use fewer cells.");
// On the clip the braille is rotated 90 deg, so the cell run goes UP the
// face (limited by clip_height) and the cell height goes ACROSS it.
if (clip_on && max_charm_cells > 0 && _dot_block_w > clip_height - 2 * abs(clip_braille_up_down))
    echo("WARNING: the rotated braille block is taller than the clip. Increase clip_height or use fewer cells.");
if (clip_on && _dot_block_h > clip_face_width - 2 * abs(clip_braille_left_right))
    echo("WARNING: the braille cell is wider than the clip's flat wall. Lengthen the channel or reduce the corner rounding.");
if (clip_on) {
    echo("Bracelet clip: prints standing vertically as modeled - no supports, no fin.");
    if (attachment_type != "none" || add_border == "yes" || print_orientation == "Flat")
        echo("NOTE: bracelet_clip ignores print_orientation, add_border, and attachment_type (the clip is its own attachment).");
}
if (angled_on && attachment_type == "bail_loop")
    echo("NOTE: a bail loop prints poorly in Angled mode; keychain_hole is recommended.");
if (angled_on)
    echo(str("Angled mode: ", face_angle_deg, " deg lean, height ", lean_height,
             " mm, ", bed_contact_mm, " mm bed contact",
             fin_on ? str(", ", effective_bridge_count, " break-away bridges")
                    : ", NO support fin"));

// =============================================================================
// MAIN RENDERING — every branch exports already oriented for printing
// =============================================================================
// One charm, in its print orientation, carrying the given braille string.
module oriented_charm(chars) {
    if (clip_on) {
        clip_charm(chars);
    } else if (angled_on) {
        union() {
            leaning_charm(chars);
            if (fin_on) support_structure();
        }
    } else {
        flat_charm(chars);
    }
}

// In All-charms mode the charms march along +X, one footprint plus
// charm_gap_mm apart, so the full set prints in one job. Single mode is
// the k = 0 case (active_charms = [braille_chars]).
//
// The whole model is spun 180 deg about the vertical Z axis so the braille
// reading face points toward the default front view (-Y) instead of away
// from it. This is a pure rotation about the print's vertical axis, so bed
// contact, the lean, and the support fin are all unchanged — it still
// prints exactly as modeled.
rotate([0, 0, 180])
union() {
    for (k = [0 : charms_count - 1]) {
        translate([k * charm_pitch_mm, 0, 0])
            oriented_charm(active_charms[k]);
    }
}

// End of file
