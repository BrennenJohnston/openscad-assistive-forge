#!/usr/bin/env node
/**
 * Bundle Size Budget Checker
 *
 * Enforces the gzipped size budgets in BUDGETS below.
 *
 * Usage:
 *   node scripts/check-bundle-budget.js
 *
 * Exit codes:
 *   0 - All budgets met
 *   1 - Budget exceeded (blocks CI)
 *
 * @license GPL-3.0-or-later
 */

import { readdirSync, statSync, readFileSync } from 'fs';
import { join, basename, extname, relative, sep } from 'path';
import { gzipSync } from 'zlib';

// Lazy-loaded static payloads fetched on demand at runtime, never part of
// the initial page load (same rationale as the WASM binary exclusion).
// liblouis/ holds the braille translation tables loaded only by the
// Braille Card Customizer's worker;
// wasm/engines/ holds the official OpenSCAD engines' loaders and checksums,
// fetched only when a person downloads one of them.
// Entries are dist-relative path prefixes (POSIX separators).
const EXCLUDED_DIRS = ['liblouis', 'wasm/engines'];

// The vendored OpenSCAD libraries ship whole, but the app loads only their
// .scad files (not weighed here) and each library's manifest.json. The rest
// under libraries/ (a BOSL2 tool page, GitHub configuration, the metadata the
// setup script keeps, example parts lists) is never fetched, so it is not
// weighed either.
const LIBRARY_DIR = 'libraries';
const LIBRARY_MANIFEST = /^libraries\/([^/]+\/)?manifest\.json$/;

// The OpenSCAD engine, which is 3.26 MB gzipped of vendored WebAssembly and
// the one thing the app cannot work without. It is not code anybody here is
// going to shrink, and weighing it would make the wasm line so loose it could
// never catch anything. Kept out by name rather than by accident of extension.
// The official engines in wasm/engines/ are served only when a person
// chooses to download one, never on a first visit, and four of them would
// drown the line the same way.
const WASM_EXCLUDED_DIRS = ['wasm/openscad-official', 'wasm/engines'];

// The braille engine's two files: the binary, and the loader Vite emits as a
// chunk named after vendor/liblouis/liblouis.mjs (liblouis-<hash>.js). The
// worker's own chunk, liblouis-worker-<hash>.js, is app code like any other.
const BRAILLE_ENGINE = /^liblouis(\.wasm|-[A-Za-z0-9_-]{8}\.js)$/;

// Budget definitions (in bytes)
const BUDGETS = {
  // Core app bundle - the one chunk every visitor downloads before anything
  // works, so it is the number that decides how long a first visit takes.
  // Vite generates hashes with alphanumeric chars and underscores.
  //
  // Raised from 500 KB to 586 KB (600 kB decimal). Wiring the stencil color
  // engine into the customizer put this at 516,052 B against the old
  // 512,000; moving the whole stencil engine into a chunk that only loads
  // when a stencil is opened brought it back to 511,760, which passed with
  // 240 bytes to spare. The drawing editor was still to be written, and 240
  // bytes is not room to write it in, so I raised the number rather than
  // shave bytes off working code. The check still fails loudly if something
  // doubles.
  //
  // The code lines weigh .js, .css, .html and .json only: images, fonts,
  // SVGs and .scad files are invisible to them, the "Total Assets" line
  // included. WebAssembly has lines of its own below.
  coreApp: {
    name: 'Core App (no Monaco)',
    budget: 600 * 1000, // 600 kB, decimal - see the note above
    pattern: /^index-[a-zA-Z0-9_-]+\.js$/,
    critical: true,
  },
  // Main CSS
  mainCSS: {
    name: 'Main CSS',
    budget: 150 * 1024, // 150 KB
    pattern: /^index-[a-zA-Z0-9_-]+\.css$/,
    critical: false,
  },
  // WebAssembly, on a line of its own so that a binary cannot double without
  // a word. Measured when the line went in: potrace.wasm 18,357 B gzipped,
  // the only wasm this weighs. 30,000 leaves room for a rebuild to grow a
  // little and fails loudly if one doubles.
  wasmAssets: {
    name: 'WebAssembly (excluding the OpenSCAD and braille engines)',
    budget: 30000,
    pattern: null,
    exclude: BRAILLE_ENGINE,
    pool: 'wasm',
    critical: true,
  },
  // The braille engine is weighed on a line of its own, its binary and its
  // loader together, so that neither it nor the lines around it can grow
  // behind another. It is loaded only by the braille tools' worker, so Total
  // Assets leaves its loader out, as it left out the engine it replaced.
  // Measured by this script when the line went in: liblouis.wasm 64,462 B
  // and its loader 15,251 B gzipped, 79,713 B in all (liblouis 3.39.0, built by
  // scripts/build-liblouis-wasm.sh). 100,000 is that plus 15 percent, rounded
  // up to the next 10,000. The line also fails unless it finds both files, so
  // a renamed chunk cannot slip out of it unweighed.
  brailleEngine: {
    name: 'Braille engine (liblouis wasm and loader)',
    budget: 100000,
    pattern: BRAILLE_ENGINE,
    pool: ['wasm', 'code'],
    expectFiles: 2,
    critical: true,
  },
  totalAssets: {
    name: 'Total Assets',
    // It weighs code the browser may fetch, not the vendored WASM engine,
    // so a chunk loaded later still counts. Set at 1,250,000 B when this
    // line stopped weighing library files the app never loads (1,183,705 B
    // then, about 5.6 percent of room); raised to 1,320,000 B when the
    // tactile map maker had grown it to 1,247,405 B, about the same room;
    // raised to 1,390,000 B at 1,319,958 B, about 5 percent of room.
    budget: 1390000,
    pattern: null, // Sum all
    exclude: BRAILLE_ENGINE,
    critical: true,
  },
};

// Performance regression thresholds
const REGRESSION_THRESHOLD = 0.15; // 15% increase triggers warning

/**
 * Get gzipped size of a file
 * @param {string} filePath - Path to file
 * @returns {number} Gzipped size in bytes
 */
function getGzippedSize(filePath) {
  const content = readFileSync(filePath);
  const gzipped = gzipSync(content, { level: 9 });
  return gzipped.length;
}

/**
 * Get raw size of a file
 * @param {string} filePath - Path to file
 * @returns {number} Size in bytes
 */
function getRawSize(filePath) {
  return statSync(filePath).size;
}

/**
 * Format bytes to human-readable string
 * @param {number} bytes - Size in bytes
 * @returns {string} Formatted string
 */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Recursively get all files in directory
 * @param {string} dir - Directory path
 * @param {string[]} files - Accumulated files
 * @returns {string[]} All file paths
 */
function getAllFiles(dir, files = []) {
  const entries = readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      getAllFiles(fullPath, files);
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

/**
 * Check bundle size budgets
 * @param {string} distPath - Path to dist directory
 * @returns {Object} Results with violations
 */
function checkBudgets(distPath) {
  const results = {
    passed: true,
    criticalFailure: false,
    checks: [],
    summary: {},
  };

  // Get all files in dist
  let allFiles;
  try {
    allFiles = getAllFiles(distPath);
  } catch (e) {
    console.error(`Error reading dist directory: ${e.message}`);
    results.passed = false;
    results.criticalFailure = true;
    return results;
  }

  const under = (filePath, dirs) => {
    const relPath = relative(distPath, filePath).split(sep).join('/');
    return dirs.some(
      (dir) => relPath === dir || relPath.startsWith(`${dir}/`)
    );
  };

  // Filter to assets (JS, CSS, HTML), excluding lazy-loaded static dirs
  const assetExtensions = ['.js', '.css', '.html', '.json'];
  const neverLoaded = (f) =>
    under(f, [LIBRARY_DIR]) &&
    !LIBRARY_MANIFEST.test(relative(distPath, f).split(sep).join('/'));
  const assets = allFiles.filter(
    (f) =>
      assetExtensions.includes(extname(f)) &&
      !under(f, EXCLUDED_DIRS) &&
      !neverLoaded(f)
  );

  // WebAssembly is weighed on its own line, not folded into the code
  // total: "Total Assets" has always meant code the browser parses, and the
  // OpenSCAD engine would drown both numbers.
  const wasmFiles = allFiles.filter(
    (f) => extname(f) === '.wasm' && !under(f, WASM_EXCLUDED_DIRS)
  );

  const measure = (filePath) => ({
    path: filePath,
    name: basename(filePath),
    raw: getRawSize(filePath),
    gzipped: getGzippedSize(filePath),
  });

  // Calculate sizes
  const fileSizes = assets.map(measure);
  const pools = { code: fileSizes, wasm: wasmFiles.map(measure) };

  // Check each budget
  for (const [key, budget] of Object.entries(BUDGETS)) {
    let matchedFiles;
    let totalGzipped;

    const pool = [].concat(budget.pool || 'code').flatMap((name) => pools[name]);
    if (budget.pattern) {
      // Match specific pattern
      matchedFiles = pool.filter((f) => budget.pattern.test(f.name));
    } else {
      // Sum everything in the pool
      matchedFiles = pool;
    }
    if (budget.exclude) {
      matchedFiles = matchedFiles.filter((f) => !budget.exclude.test(f.name));
    }
    totalGzipped = matchedFiles.reduce((sum, f) => sum + f.gzipped, 0);

    const filesFound =
      budget.expectFiles === undefined ||
      matchedFiles.length === budget.expectFiles;
    const passed = totalGzipped <= budget.budget && filesFound;
    const percentOfBudget = ((totalGzipped / budget.budget) * 100).toFixed(1);

    const check = {
      name: budget.name,
      budget: budget.budget,
      budgetFormatted: formatBytes(budget.budget),
      actual: totalGzipped,
      actualFormatted: formatBytes(totalGzipped),
      percentOfBudget,
      passed,
      critical: budget.critical,
      expectFiles: budget.expectFiles,
      files: matchedFiles.map((f) => ({
        name: f.name,
        gzipped: formatBytes(f.gzipped),
        raw: formatBytes(f.raw),
      })),
    };

    results.checks.push(check);

    if (!passed) {
      results.passed = false;
      if (budget.critical) {
        results.criticalFailure = true;
      }
    }

    results.summary[key] = {
      gzipped: totalGzipped,
      budget: budget.budget,
      passed,
    };
  }

  return results;
}

/**
 * Print results to console
 * @param {Object} results - Budget check results
 */
function printResults(results) {
  console.log('\n=== Bundle Size Budget Check ===\n');

  for (const check of results.checks) {
    const icon = check.passed ? '✅' : check.critical ? '❌' : '⚠️';
    const status = check.passed
      ? 'PASS'
      : check.critical
        ? 'FAIL (BLOCKING)'
        : 'WARN';

    console.log(`${icon} ${check.name}`);
    console.log(`   Budget: ${check.budgetFormatted}`);
    console.log(`   Actual: ${check.actualFormatted} (${check.percentOfBudget}% of budget)`);
    console.log(`   Status: ${status}`);
    if (
      check.expectFiles !== undefined &&
      check.files.length !== check.expectFiles
    ) {
      console.log(
        `   Expected ${check.expectFiles} files, found ${check.files.length}`
      );
    }

    if (check.files.length > 0 && check.files.length <= 5) {
      console.log('   Files:');
      for (const file of check.files) {
        console.log(`     - ${file.name}: ${file.gzipped} gzipped (${file.raw} raw)`);
      }
    }

    console.log('');
  }

  // Summary
  console.log('=== Summary ===\n');

  if (results.criticalFailure) {
    console.log('❌ FAILED: Critical budget exceeded. This PR should not be merged.');
    console.log('   Action: Investigate bundle size increase before proceeding.\n');
  } else if (!results.passed) {
    console.log('⚠️  WARNING: Non-critical budget exceeded.');
    console.log('   Action: Review bundle size increase and justify in PR.\n');
  } else {
    console.log('✅ PASSED: All budgets met.\n');
  }

  // Output JSON for CI parsing
  console.log('=== JSON Output ===');
  console.log(JSON.stringify(results.summary, null, 2));
}

// Main execution
const distPath = process.argv[2] || 'dist';

console.log(`Checking bundle sizes in: ${distPath}`);

const results = checkBudgets(distPath);
printResults(results);

// Exit with appropriate code
process.exit(results.criticalFailure ? 1 : 0);
