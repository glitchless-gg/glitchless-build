# Contributing to Glitchless Build

Glitchless Build is an independent fork of [T3 Code](https://github.com/pingdotgg/t3code). Use this project's issue tracker for bugs in Build. Follow [Security](SECURITY.md) for vulnerability reports.

## One problem

Start with the steps a creator takes, what they expect, and what actually happened. Include the operating system, Build version, game engine and agent if relevant. Use a small example you can share. Remove private game files, transcripts, credentials, screenshots of sign-in flows and personal paths.

Keep each pull request focused on one change. For a port from upstream, link the original commit, preserve attribution and explain the Build-specific behavior you checked. Discuss larger changes before investing in them.

## Local setup

Use Git, Node 26.14.0 and pnpm 12.26.0. Start in a clean checkout. Use a disposable Build home and a separate sample game. In Bash or Zsh run

```sh
export GLITCHLESS_BUILD_HOME="$(mktemp -d)"
pnpm install --frozen-lockfile
pnpm run dev:build --browser
```

In PowerShell run

```powershell
$env:GLITCHLESS_BUILD_HOME = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
pnpm install --frozen-lockfile
pnpm run dev:build --browser
```

Stop the development server in its own terminal. Keep the generated pairing URL private. Use synthetic data and mock providers for tests. The public tree targets the web, server and desktop workspaces. Upstream files may still describe mobile clients and hosted infrastructure outside this distribution.

## Verifying

Run the checks that exercise your change. For example, changes to a game guide should pass

```sh
pnpm run skills:check
node scripts/build-game-sdks.mjs
pnpm exec vp test run packages/shared/src/gameSkills.test.ts
```

Edit guides under [skills](skills/README.md). Run `pnpm run skills:generate` when a guide changes and include the refreshed catalog. Keep machine-specific paths, account details and private prompts out of the guides.

For a UI change, check the interaction in a browser on desktop and at 375 px. Keep games muted in automated tests. Reuse existing UI components and localization patterns. For a permission or data change, include a regression test covering the boundary. See the [testing guide](docs/internals/15_testing.md).

In the pull request, list checks and platforms tested, screenshots with synthetic content where useful, and any gaps. Keep signing identities, provider artwork, games, recordings and build artifacts out of source control. See [desktop packaging](docs/operations/glitchless-release.md) for local installer checks.

Contribute only material you have permission to share under this project's [MIT license](LICENSE). Retain relevant [notices](NOTICES.md) and respect the [upstream trademark policy](TRADEMARK.md).
