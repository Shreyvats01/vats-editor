# Continuous Integration

The repository has three workflows in `.github/workflows/`:

| File | Purpose |
| :--- | :--- |
| `ci.yaml` | Every check of the repository: Rust, the WebAssembly engine, lint and types, builds, browser tests, and the demo site. |
| `release.yaml` | Opens or updates the version pull request, and publishes the packages once it is merged. |
| `fuzz.yaml` | Searches the Markdown and HTML readers for input that breaks them. |

Shared setup lives in `.github/actions/setup-workspace`, which installs pnpm and Node.js 22 and the locked dependencies. Dependabot (`.github/dependabot.yml`) proposes weekly updates to the pinned action versions.

## When each workflow runs

| Event | What runs |
| :--- | :--- |
| Pull request | CI, all jobs except the site. |
| Push to `main` | CI. The site is published only if every check passed. |
| Run workflow, on any branch | CI, for checking a branch before it has a pull request. |
| CI completed on `main` | Release. It does nothing when CI failed. |
| Push that changes `crates/vats-convert`, and every night | Fuzzing, for a minute per target on push and twenty minutes per target at night. |

## What the jobs check

| Job | Protects | Commands |
| :--- | :--- | :--- |
| `rust` | Formatting, Clippy warnings, and the Rust tests, including the damaged inputs given to the readers. | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` |
| `engine` | The WebAssembly build, agreement with ProseMirror on 20,000 random edits, and the download size. | `build:wasm`, `test:compare`, `size` |
| `javascript` | Lint and types of every package, that every package builds, and the demo page's download size. | `pnpm lint`, `pnpm typecheck`, `pnpm build`, `build:page`, demo `size` |
| `browsers` | Engine tests and interface tests in Chromium (desktop and Pixel 7), Firefox, and WebKit (desktop and iPhone 15). | `test:browser` in the engine and the demo |
| `web-e2e` | Version 1 (`apps/web`) on its production build. | `pnpm test:e2e` |
| `pages` | The demo site. Main only. | Static export, then GitHub Pages |

The `engine` job builds the WebAssembly files once and shares them as an artifact named `engine-wasm`. The `javascript` and `browsers` jobs download it, because the types and the tests import those files.

The `browsers` jobs keep the screenshots of failed tests as artifacts named `failed-<browser>` for seven days. The engine artifact is kept for three days.

## Running the same checks locally

Install the dependencies, then run these from the repository root:

```bash
pnpm install --frozen-lockfile
cargo fmt --all --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
pnpm --filter @vats-editor/engine build:wasm   # needed by the typecheck and the tests below
pnpm --filter @vats-editor/engine test:compare
pnpm lint
pnpm typecheck
pnpm build
pnpm --filter vats-editor-demo build:page
pnpm --filter @vats-editor/engine test:browser
pnpm --filter vats-editor-demo test:browser
pnpm --filter vats-next-app test:e2e
```

`build:wasm` needs the Rust toolchain named in `rust-toolchain.toml` and `wasm-bindgen-cli` 0.2.131, which must match the crate version in `Cargo.lock`.

The browser tests need the browsers once: `pnpm --filter @vats-editor/engine exec playwright install --with-deps`. To run only some browsers, set `BROWSERS`, for example `BROWSERS=chromium,phone`.

## Repository settings the pipeline depends on

- **GitHub Pages:** the source must be "GitHub Actions", and the `github-pages` environment must allow deployments from `main`.
- **Release:** under Settings, Actions, General, "Allow GitHub Actions to create and approve pull requests" must be on. Without it the release job fails when it opens the version pull request.
- **npm trusted publishing:** the publisher configured on npmjs.com must name the workflow file `release.yaml`. Renaming the file breaks publishing.
- **Branch protection:** none is set on `main`, so these checks report results but do not block a merge. Mark the `CI` jobs as required once the pipeline has proven itself.

## Choices and known gaps

- Every action, including GitHub's own `actions/*` ones, is pinned to a full commit SHA with the release in a comment, so an update is always a reviewed change.
- Runners use Node.js 22, the version used locally.
- The formatter is not part of CI. The version 2 packages pass `biome format`, but the version 1 packages (`apps/web` and `packages/headless`) do not yet, and enforcing it would change files that are otherwise unrelated.
- Real phones are not part of CI. The phone profiles simulate Android and iPhone devices. The manual phone checklist remains the check for real devices.
- The release job uses `changesets/action` 1.x, the last major that keeps the input names used here. Moving to 2.x also needs Changesets CLI 3.
