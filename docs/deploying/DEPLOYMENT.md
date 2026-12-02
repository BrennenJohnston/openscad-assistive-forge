# Deployment Guide

This guide covers deploying OpenSCAD Assistive Forge to various hosting platforms and setting up operational monitoring.

## Overview

OpenSCAD Assistive Forge is a static Vite site with special requirements:

- **Cross-Origin Isolation**: recommended, not required -- see below
- **Security Headers**: CSP, HSTS, and other protective headers
- **Large Assets**: the OpenSCAD WASM binary is about 10 MB and needs proper caching

---

## Quick Start (Cloudflare Pages)

### 1. Build

```bash
npm install
npm run build
```

Output is in `dist/`.

### 2. Configure Cloudflare Pages

| Setting | Value |
|---------|-------|
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node version | 18 or 20 |

### Fonts for `text()` Support

The OpenSCAD `text()` function requires Liberation Sans/Mono TTF fonts at
runtime. These fonts are **gitignored** (`public/fonts/*.ttf`) and must be
downloaded before each build.

A `prebuild` npm lifecycle hook runs automatically before every `npm run build`:

```json
"prebuild": "node scripts/download-wasm.js --strict && node scripts/setup-libraries.js"
```

The first script downloads the 4 required Liberation font files from GitHub
releases into `public/fonts/`, which Vite then copies to `dist/fonts/`. It
short-circuits if fonts are already present (fast file-existence check). The
second stages OpenSCAD libraries into `public/libraries/` (see
`scripts/README.md`). The braille engine and its tables need no step: they are
committed (`public/wasm/liblouis/`, `vendor/liblouis/`, `public/liblouis/`), as
built from source by `scripts/build-liblouis-wasm.sh`.

**Requirements:**
- The build environment must have outbound HTTPS access to `github.com`
- In `--strict` mode, the build **fails** if any font is missing (preventing
  silent deployment of a broken `text()` function)
- For local development, `npm run setup-wasm` downloads fonts without
  `--strict` (lenient — proceeds even if fonts fail to download)

### Official OpenSCAD Engines

The same first script downloads the four official OpenSCAD WebAssembly
snapshots a person can choose instead of the Forge engine (2026.10.18,
2026.04.03, 2026.01.03 and 2025.03.25), from
`https://files.openscad.org/snapshots/`. `public/wasm/engines.json` pins
each zip's address, size and SHA-256, and the size and SHA-256 of the two
files inside it. The script checks every byte, keeps the zips in
`build/engines-cache/` so a second build downloads nothing, and writes each
engine to `public/wasm/engines/<id>/` (gitignored), which Vite copies to
`dist/wasm/engines/`. The site serves them itself, so the headers below need
no change, and a browser fetches one only when a person chooses it.

**Requirements:**
- Outbound HTTPS access to `files.openscad.org` (about 13 MB, once)
- In `--strict` mode the build **fails** if a zip cannot be downloaded or
  any byte differs from the manifest; `npm run setup-wasm` warns instead,
  and the app runs with the Forge engine alone

**To pin a newer snapshot:**
1. Download its `OpenSCAD-<date>-WebAssembly-web.zip` from
   `https://files.openscad.org/snapshots/` and note its size and SHA-256.
2. Unzip it and note the size and SHA-256 of `openscad.js` and
   `openscad.wasm`.
3. Add an entry to `public/wasm/engines.json` in the shape of the others
   (`id` `official-YYYY-MM-DD`, `name`, `date`, `snapshot`, `path`, `zip`,
   `files`). The first official entry is the one the error dialog offers
   first.
4. Run `npm run setup-wasm`, then the engine tests
   (`tests/unit/download-engines.test.js`, `tests/e2e/engine-choice.spec.js`,
   `tests/e2e/engine-fault-ladder.spec.js`).

### 3. Deploy (Cloudflare Git Integration)

This repo uses Cloudflare's built-in GitHub integration. Pushes to `main`
trigger a production deployment automatically; pull requests get preview
deployments. No API tokens or GitHub secrets are required.

Verify settings at Cloudflare Dashboard → Pages → openscad-assistive-forge
→ Settings → Builds & deployments:

| Setting | Value |
|---------|-------|
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node.js version | 20 |

Mismatched settings here will cause the site to serve raw source files
instead of the built application.

---

## Required Headers

These headers are configured in `public/_headers` and copied to `dist/` during build.

### Cross-Origin Isolation (Required)

```
/*
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp
  Cross-Origin-Resource-Policy: cross-origin
```

**Why we send them:** they enable `SharedArrayBuffer`, which a future threaded
OpenSCAD build could use. They cost nothing to send and keep that door open.

**They are not required.** MEASURED on 2026-08-04 against a static server
sending no COOP or COEP headers at all: `crossOriginIsolated` was `false` and
`SharedArrayBuffer` was unavailable, and the WASM engine still initialized, the
preview still rendered real geometry, and there were no console errors -- both
on a cold visit and on an offline reload afterwards. The full record is in
[`audit/offline-pwa-spike-results.md`](../archive/audit/offline-pwa-spike-results.md).

This matters for anyone hosting on an intranet share or a locked-down file
server that cannot set headers: **that works.** Serve the contents of `dist/`
over plain HTTP with correct MIME types, have the user open it once while
connected, and the service worker takes care of the rest.

(`file://` is a different matter and is out of scope -- browsers refuse ES
modules from it.)

### Security Headers (Recommended)

The CSP is in **enforcing mode**. See `public/_headers` for the full policy. Key directives:

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' data: https://raw.githubusercontent.com https://media.githubusercontent.com https://*.github.io https://*.gitlab.io https://*.pages.dev https://tiles.openstreetmap.us https://overpass-api.de https://maps.mail.ru https://nominatim.openstreetmap.org https://s3.amazonaws.com https://api.transitous.org; worker-src 'self' blob:; child-src 'self' blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests
  X-Content-Type-Options: nosniff
  X-Frame-Options: SAMEORIGIN
  Referrer-Policy: strict-origin-when-cross-origin
```

`X-Frame-Options: SAMEORIGIN` allows same-origin iframe embedding (vs `DENY` which blocks all). `style-src` does not need `'unsafe-inline'`: CodeMirror injects its CSS in a `<style>` element that this policy blocks, and the app re-homes those rules into a constructable stylesheet, which CSP does not govern. Expect exactly one `style-src-elem` console violation, from that blocked element.

### Missing Paths

Pages answers a path the site does not have with the app, as it does for any site with no top-level `404.html`; the app lives at `/` alone, its links carrying their choices after a `?`. `public/_redirects` holds no catch-all rule: one would also answer a missing code file under `/assets/` with the app's page, under the year-long cache header of a real file, which a browser keeps. `public/assets/404.html` answers such a file "not found" instead (404, which Pages marks `no-store`), so a page opened while an update is still spreading over the host can ask again and get the file.

---

## Alternative Hosting Platforms

### Netlify

Create `netlify.toml`:

```toml
[build]
  command = "npm run build"
  publish = "dist"

[[headers]]
  for = "/*"
  [headers.values]
    Cross-Origin-Opener-Policy = "same-origin"
    Cross-Origin-Embedder-Policy = "require-corp"
    Cross-Origin-Resource-Policy = "cross-origin"
```

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name your-domain.com;

    root /var/www/openscad-forge/dist;
    index index.html;

    # Cross-Origin Isolation
    add_header Cross-Origin-Opener-Policy "same-origin" always;
    add_header Cross-Origin-Embedder-Policy "require-corp" always;
    add_header Cross-Origin-Resource-Policy "cross-origin" always;

    # Security Headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;

    # SPA routing
    location / {
        try_files $uri $uri/ /index.html;
    }

    # Cache WASM files
    location ~* \.wasm$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
}
```

### Apache

`.htaccess`:

```apache
<IfModule mod_headers.c>
    Header set Cross-Origin-Opener-Policy "same-origin"
    Header set Cross-Origin-Embedder-Policy "require-corp"
    Header set Cross-Origin-Resource-Policy "cross-origin"
    Header set Strict-Transport-Security "max-age=31536000; includeSubDomains"
    Header set X-Content-Type-Options "nosniff"
    Header set X-Frame-Options "DENY"
</IfModule>

<IfModule mod_rewrite.c>
    RewriteEngine On
    RewriteBase /
    RewriteRule ^index\.html$ - [L]
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteRule . /index.html [L]
</IfModule>
```

---

## Deployment Verification

### Essential Checks

After deploying, verify:

1. **Cross-Origin Isolation**
   ```javascript
   // In browser console
   window.crossOriginIsolated // should be true
   ```

2. **WASM Loading**
   - Load an example model
   - Adjust a parameter
   - Verify preview updates

3. **Export Functionality**
   - Generate STL
   - Download completes successfully

4. **Security Headers**
   - Visit [securityheaders.com](https://securityheaders.com)
   - Enter your URL
   - Target: Grade A or better

### Automated Health Check

```bash
# Check cross-origin headers
curl -I https://your-domain.com/ | grep -i "cross-origin"

# Check WASM is accessible
curl -I https://your-domain.com/wasm/openscad-official/openscad.wasm

# Check redirect works
curl -I https://your-domain.com/some-path
```

---

## Caching Strategy

### Recommended Cache Headers

| Asset Type | Cache Duration | Notes |
|------------|----------------|-------|
| HTML | no-cache | Always fetch fresh |
| JS/CSS (hashed) | 1 year | Immutable with hash |
| WASM | 1 year | Large, rarely changes |
| Fonts | 1 year | Immutable |
| Images | 1 week | May update |

Cloudflare Pages handles this automatically. For other platforms, configure explicitly.

---

## Environment Configuration

### Environment Variables

None required. The application is entirely client-side.

### Feature Flags

Control features via URL parameters in development:

```
https://your-domain.com/?flag_expert_mode=true
https://your-domain.com/?flag_monaco_editor=false
```

For production rollouts, use the feature flag system's percentage-based rollout.

---

## Monitoring and Operations

### Health Monitoring

Set up monitoring for:

| Check | Frequency | Alert Threshold |
|-------|-----------|-----------------|
| Site availability | 1 minute | 2 consecutive failures |
| Response time | 5 minutes | P95 > 3 seconds |
| SSL certificate | Daily | < 14 days to expiry |

### Error Monitoring

Browser errors can be monitored via:

1. **Cloudflare Analytics**: Automatic for Pages deployments
2. **Custom error handler**: Implement in application if needed
3. **CSP reports**: Configure report-uri directive

### Performance Monitoring

Key metrics to track:

| Metric | Target | How to Measure |
|--------|--------|----------------|
| Time to Interactive | < 3s | Lighthouse CI |
| First Contentful Paint | < 1.5s | Lighthouse CI |
| Largest Contentful Paint | < 2.5s | Lighthouse CI |
| Core Web Vitals | Pass | Google Search Console |

### Operational Runbooks

For incident response procedures, see:
- `docs/deploying/ROLLBACK_RUNBOOK.md` -- rollback and recovery procedures
- `docs/deploying/SECURITY_ADMIN_GUIDE.md` -- security configuration and incident handling

---

## Rollback Procedures

### Cloudflare Pages

1. Go to Cloudflare Dashboard → Pages → Your Project
2. Click "Deployments"
3. Find the last known-good deployment
4. Click "..." → "Rollback to this deployment"

### Git-based Rollback

A revert is a change like any other: a pull request into `develop`, the
checks, then `main` moved forward. The steps are in the
[Rollback Runbook](./ROLLBACK_RUNBOOK.md), procedure 3. `main` refuses a
direct push and a force-push.

### Emergency: Static File Rollback

Keep a ZIP of the last known-good `dist/` folder. In emergency:

1. Extract the backup
2. Upload directly to CDN or hosting
3. Bypass CI/CD if needed

---

## Troubleshooting Deployment

### `window.crossOriginIsolated === false`

**Cause:** Headers not being applied.

**Fix:**
1. Check `_headers` file exists in `dist/`
2. Verify hosting platform is processing headers file
3. Check for conflicting headers in CDN/proxy

### 404 on Page Refresh

**Cause:** A `404.html` at the top of `dist/`: Pages then answers every missing path with it instead of the app.

**Fix:**
1. Check no `404.html` sits at the top of `dist/` (the one in `dist/assets/` is meant)
2. Test: `curl -I https://your-domain.com/some-path` should return 200

### WASM Fails to Load

**Cause:** Missing files or CORS issues.

**Fix:**
1. Verify WASM files exist: `ls dist/wasm/openscad-official/`
2. Check CORS headers on WASM response
3. Check console for specific error message

### `text()` Function Not Working

**Cause:** Liberation font TTF files are missing from `dist/fonts/`.

**Diagnosis:**
1. Open DevTools Network tab, filter by `.ttf`
2. Check if font requests return `Content-Type: font/ttf` (not `text/html`)
3. If fonts return HTML content, the host's answer for a missing path (the app's page) is masking a 404

**Fix:**
1. Ensure the `prebuild` hook is present in `package.json`
2. Verify the build environment has outbound HTTPS to `github.com`
3. Rebuild: `npm run build` (the `prebuild` hook downloads fonts automatically)
4. Check `dist/fonts/` contains the 4 TTF files:
   - `LiberationSans-Regular.ttf`
   - `LiberationSans-Bold.ttf`
   - `LiberationSans-Italic.ttf`
   - `LiberationMono-Regular.ttf`

### Cloudflare Web Analytics beacon blocked (expected)

The deployed console may show a CSP violation for
`https://static.cloudflareinsights.com/beacon.min.js`. Cloudflare Pages
auto-injects its Web Analytics beacon into served pages; our CSP
(`public/_headers`) blocks third-party scripts **by design** and must not be
loosened for it (project security rule).

**Owner decision (2026-08-05): Web Analytics stays DISABLED for now.**
To turn off the injection (dashboard, not repo — no rebuild needed):
either *Workers & Pages → this project → Metrics tab → Web Analytics →
Disable*, or *account sidebar → Analytics & Logs → Web Analytics →
Manage site (openscad-assistive-forge.pages.dev) → Remove site / turn off
Automatic setup*. Verify with a hard refresh: the beacon CSP violation
disappears. `wrangler.toml` carries no analytics config.

**Future work — privacy-first usage telemetry (planned, not started):**
a FIRST-PARTY anonymous ping instead of any third-party script: a
same-origin Pages Function feeding Workers Analytics Engine with a small
owner-approved event set (`app_loaded`, `wasm_ready`, `wasm_failed`,
`render_ok`, `render_failed` + coarse browser family / error category).
No cookies, no identifiers, no IPs stored, no CSP change (same-origin
`connect-src 'self'` already covers it). Counts app loads and
success/failure rates — not distinct individuals (deduplicating people
would require an identifier, which we deliberately do not use). Ship
with a one-line transparency note in the use statement, text
owner-approved before release.

### CSP Violations

**Cause:** Security policy blocking resources.

**Fix:**
1. Check browser console for CSP errors
2. Review `Content-Security-Policy` header
3. Add necessary directives for blocked resources
4. Test with `Content-Security-Policy-Report-Only` first if unsure, then switch to enforcing

---

## Related Documentation- [Security Admin Guide](./SECURITY_ADMIN_GUIDE.md) - Security configuration details
- [Testing](../developing/TESTING.md) - Pre-deployment testing
- [Troubleshooting](../developing/TROUBLESHOOTING.md) - Developer troubleshooting