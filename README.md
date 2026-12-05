# pixeltronic.dev portfolio

A static portfolio with an optional, separately hosted AI page guide. The site can be read and its contact links used without the guide service.

## Source and generated files

Edit `portfolio-template.html` for the home page, `styles.css` for the styles every page shares (colour tokens, the top bar, the theme button), `orbit.css` for the home page, and `access.html` / `privacy.html` for the supporting pages. `avatar-poster.jpg`, `og-image.png` and the icons (`favicon.svg`, `favicon.ico`, `apple-touch-icon.png`) are required build inputs. `favicon.svg` is the icon source; after changing it, run `npm run build:icons` to regenerate the `.ico` and touch icon. `404.html`, `robots.txt` and `sitemap.xml` ship as-is; `404.html` is served for missing paths at any depth, so its local URLs must stay root-relative.

Markup that every page repeats lives in `partials/`: the head boilerplate with the theme bootstrap script, the analytics tags, the top bar and the theme button. A page pulls one in with `<!-- include: partials/name.html -->` alone on its line; a partial may include another. The build expands includes before it validates a page, so a change to a partial reaches every page that uses it. `theme-toggle.js` defines the `<theme-toggle>` element that wires the theme button on every page; the button stays hidden until that script has run.

Each page declares a Content-Security-Policy `<meta>` tag. Inline scripts are allowed only by SHA-256 hash, and a unit check fails if an inline script changes without its hash. Put new page logic in a `.js` file instead (see `access.js`). The home page policy leaves `connect-src`, `media-src` and `img-src` open to `https:`/`wss:` because the guide's WebRTC provider picks its media servers at runtime.

`npm run build:portfolio` validates the inputs before writing `index.html` and the release directory, `dist/`. The root `index.html` and files in `dist/` are tracked generated outputs: rebuild them after source changes and include the resulting changes with the source commit. Do not edit the generated copies independently.

`orbit.js`, `avatar-adapter.js` and `theme-toggle.js` start with `// @ts-check` and carry JSDoc types; `jsconfig.json` holds the compiler settings for editors and for `npm run check:types`, which is part of `npm run check`. Nothing is compiled: the browser runs these files as written.

The build uses Node's standard library. `cv-content.css` and `avatar-test.html` are legacy resources, not release inputs. The latter loads the live guide and is not an automated test.

## Local checks

Use Node.js 22 or newer and npm. Install the locked development tools:

```sh
npm ci
npx playwright install chromium firefox webkit
```

On a fresh Linux runner, Playwright may also need its operating-system dependencies; use `npx playwright install --with-deps chromium firefox webkit` there.

```sh
npm run build:portfolio
npm run check
```

The check suite combines dependency-free Node checks, a type check of the annotated scripts, and Playwright browser regressions in Chromium, Firefox, and WebKit. Build first: the checks deliberately do not rebuild for you. Unit checks reject stale generated files, and browser checks serve the existing `dist/` on port 4173. Set `PORT` to use another port when that one is taken. The parts can also be run separately:

```sh
npm run check:unit
npm run check:types
npm run check:browser
```

Browser regressions use local pages and intercept external requests. They must not submit real access requests, start paid guide sessions, or depend on live fonts, analytics, or provider availability. Keep assertions on user-visible behavior: focus visibility, menu dismissal, form validation and failure recovery, readable theme colors, and narrow-screen overflow. Build checks cover missing or invalid inputs and generated-output consistency.

CI installs the locked tools and browser engines, builds, runs `npm run check`, then runs `git diff --exit-code -- index.html dist` so an omitted generated update fails the job. After all checks pass, it packages that same `dist/` as the `github-pages` artifact with one-day retention. Branch and pull-request runs exercise packaging without publishing.

Windows WebKit omits links from native Tab traversal, including on an isolated HTML page. Its four keyboard-link cases are explicitly skipped on Windows and required on Linux CI; Chromium and Firefox still run them. On macOS the tests use WebKit's Option+Tab link-navigation shortcut. A local engine launch failure is an environment failure, not a passing test; the complete three-engine CI run remains required.

## Publishing

Production is hosted on GitHub Pages at `https://pixeltronic.dev/`. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**, with the existing custom domain and HTTPS enabled. The local `.openai/hosting.json` binding is not the production publishing path. GitHub Actions Pages deployments use the repository's custom-domain setting; the root `CNAME` file is not part of the release artifact.

A push to `main` runs the checks and packages `dist/`, then the dependent `deploy` job publishes that exact artifact through the `github-pages` environment. Failed or cancelled checks prevent deployment. The environment permits only `main`, and only the deployment job receives Pages write and OIDC permissions through `GITHUB_TOKEN`; no personal access token is needed. Main runs are serialized so a slower earlier build cannot publish after a newer build. Superseded feature-branch checks can be cancelled.

For the initial migration, validate the workflow MR and its packaged artifact, then switch the Pages source from branch publishing to GitHub Actions before merging. The merge triggers the first gated deployment. Verify the deployed home, access and privacy pages, their assets, and the custom domain after the deployment succeeds. For a rollback, revert the source and generated files in a reviewed MR and let the same checks and deployment workflow publish it.

## Preview

After building, serve only the release directory on loopback:

```sh
npm run preview
```

Open `http://127.0.0.1:4173/` (or the port given in `PORT`). A normal browser preview downloads the live guide JavaScript, Google Fonts, and Cloudflare Analytics. Use the offline browser tests for a preview that blocks those requests. Do not use the access form with real contact details during verification.

The guide is loaded from `https://avatar.pixeltronic.dev/widget/avatar.js`; its backend and provider integrations live outside this repository. The static page hides its guide controls until the custom element is available. `avatar-adapter.js` is the only file that knows the widget: it prefers the widget's host API (a `snapshot` property, `snapshotchange` and `focusinput` events, `toggleRecording()` and `interrupt()`) and falls back to reading the widget's named shadow parts for a deployed widget that predates that API. `tests/browser/orbit-api.spec.mjs` covers the first contract and `tests/browser/orbit.spec.mjs` the second; once the deployed widget has the API, the fallback and its tests can be removed. The access form sends JSON to the separately hosted `/api/access-request` endpoint only after submission. If JavaScript is unavailable, the form remains disabled and offers an email fallback.

## Release acceptance

Before merging a release to `main` (which automatically publishes after successful checks):

1. Run the full checks and inspect the diff for source/generated parity. Review only the intended files; local tool state and design reference images are not release assets.
2. Inspect desktop and narrow mobile layouts in light and dark themes, with keyboard navigation and reduced motion. Check the home, access, and privacy pages.
3. Deliberately verify the real fonts and guide's initial dialog separately from the offline tests. Opening a dialog is not proof that video, audio, permissions, or provider requests work.
4. For changes affecting the guide, verify its open panel and recovery states on the intended physical devices and browsers. A mocked widget, a mobile viewport, or an emulated browser engine does not establish physical-device behavior. Starting a real session requires an authorized pass key and permission for provider usage.
5. Confirm that GitHub Pages uses GitHub Actions, the `github-pages` environment permits `main`, and the custom domain and HTTPS remain configured. `dist/` is the release artifact; a local hosting binding or `CNAME` alone does not prove where production currently points.

Keep any unperformed acceptance checks visible in the change description. Never report a live service, real device, or production deployment as verified from offline tests alone. `overflow-x: clip` also requires a supported browser; Safari versions before 16 need separate consideration.

The privacy page documents both initial external downloads and optional session requests. Backend retention and provider behavior must be checked against the owning service when changed; a frontend build cannot verify them.
