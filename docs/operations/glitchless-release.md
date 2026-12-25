# Glitchless Build desktop release

Work from a clean copy of the reviewed desktop source. The private development tree can contain optional art, models, and internal tooling that must stay out of public packages. A release does not require a Glitchless Cloud account, an agent subscription, or any game files.

## Build a local candidate

Use the Node and pnpm versions in [package.json](../../package.json) and a recent stable Rust toolchain with the native target. Run on each target OS with the corresponding Node architecture.

| Host              | Prerequisites                                                                  | Output                      |
| ----------------- | ------------------------------------------------------------------------------ | --------------------------- |
| Apple silicon Mac | Xcode command line tools, Swift and Rust                                       | DMG and ZIP                 |
| Windows x64       | Visual Studio C++ build tools, Spectre libraries, Windows SDK, Python and Rust | NSIS installer              |
| Ubuntu 24.04 x64  | Rust, build-essential, pkg-config, libsecret-1-dev, ImageMagick and GTK 3      | AppImage and Debian package |

Intel Mac and Windows ARM64 are compatibility checks. Verify the native dependencies and launch on each before advertising them. On Apple silicon with Rosetta installed, add the Rust target with `rustup target add x86_64-apple-darwin` and run `pnpm run studio:release --intel` for a local Intel rehearsal. Some optional agent and speech integrations need separate platform support.

```sh
pnpm install --frozen-lockfile
pnpm run studio:release
```

Use `xvfb-run -a pnpm run studio:release` on headless Linux. The [manual workflow](../../.github/workflows/glitchless-desktop.yml) lists the packages. Build verifies the bundled skills and SDKs, compiles the client and server, checks native payloads and opens the packaged app with an isolated first-run profile and muted audio. It checks the game screen at 1320 px and 375 px. A successful run leaves only the candidate files and SHA256SUMS under `release/<version>/<platform>-<arch>/`. A second run preserves that folder. Use a new working directory or version for a separate candidate.

The default is a local test build with no public update feed. Every Mac package requires the [configured Developer ID Application team](../../GLITCHLESS.md#build-the-mac-preview). Build checks the team, certificate type and app identity before exporting. Local candidates skip notarization. Windows is unsigned and Linux has no repository signature. Nothing is published.

On macOS, ShipIt may install an update as root. The Mac packaging hook sets directories and executables to 0755 and data files to 0644 after signing. The release check extracts the actual update ZIP and rejects permissions that would prevent a different user from opening the app. Before publishing, test **Install** from the previous signed version against a local feed and confirm that the new version opens automatically.

## Build the server for other computers

When someone adds a computer over SSH, Build runs a script there that downloads `t3-<version>-<platform>.tar.gz` from the release with the same version as their app, then checks it against that release's SHA256SUMS. A release without these files leaves SSH setup broken for that version.

```sh
pnpm run studio:release --server
```

Run it on Ubuntu 24.04 x64 with `patchelf` and `libatomic1` added to the desktop prerequisites, on Ubuntu 24.04 ARM64 and on an Apple silicon Mac. Each needs its own host. It starts the finished server without Node on the PATH, checks the bundled game tools and writes the archive to `release/<version>/server-<platform>-<arch>/`. For the Mac archive, set `T3CODE_CLI_MAC_SIGN_IDENTITY` to the Developer ID Application identity. Without it the server is signed ad hoc. Work from a folder whose path is fine to publish: Node records the build path inside the server.

Add the archives to the release and to its one combined SHA256SUMS. Keep the `t3-` file names: the app asks for them by name.

## Glitchless Human

All desktop packages include the character kit, its notices and five offline models. A player can make a rigged character, fit reference photos or animate a recorded line without a separate install. Optional hosted services and the live editor have their own connection requirements.

The packager reads the [reviewed inventory](../../scripts/lib/glitchless-human.json). It uses models already in the prepared kit or downloads missing ones from the listed upstream sources into the staging directory. The five downloads total about 223 MiB. To package without contacting model hosts, set `GLITCHLESS_HUMAN_MODELS` to a prepared `runtime` directory containing `voice/` and `photo/`. An explicit directory must contain all five models. The packager checks SHA-256 digests in staging and again in the unpacked desktop application. An incomplete or modified kit fails the build.

When upgrading the kit, review the actual files, model sources and attribution before updating the inventory. Keep local games, personal references and voice takes out of the kit. Verify a clean release with a stock character and a synthetic voice sample.

## Check the Linux app menu

On Omarchy or another Linux desktop, verify the AppImage, allow it to run, move it to `~/Applications/` and open it once. Search for **Glitchless Build** in the app launcher. The same integration works in `$XDG_DATA_HOME/glitchless-build/` (normally `~/.local/share/glitchless-build/`). A copy in Downloads can run without creating a menu shortcut. Keep the version-free filename for in-place updates.

Check that the launcher opens the installed file after an update and only one item appears. Build leaves existing custom shortcuts and package launchers alone. To uninstall the shortcut, move or remove the AppImage and delete the generated `$XDG_DATA_HOME/applications/glitchless-build.desktop` file marked `X-Glitchless-AppImage=true`. To keep the AppImage in place and hide its menu entry, add `NoDisplay=true` to the generated file. The separate `gg.glitchless.build.desktop` entry handles sign-in links and stays hidden.

## Signing and updates

An app built without a repository stays offline for public updates. Previews through 0.1.62 also forced the updater off at startup. Install a feed-enabled release manually once before expecting update alerts. Keep the same app identity and profile directory. Use stable `vX.Y.Z` releases for stable installs. A tag or a source push alone cannot deliver an app update.

The packaged smoke test exercises the updater against a temporary loopback feed in a fresh profile. It offers the running version and then a simulated newer version. It checks the sidebar alert and the download button in Settings at desktop and phone widths. It serves no binaries. Rehearse a signed download, failure recovery and restart separately before distribution. Leave `T3CODE_DISABLE_AUTO_UPDATE` unset for that rehearsal. An explicit opt-out or machine policy takes precedence.

Only sign a reviewed source revision. Use a protected runner and keep secrets outside the checkout. The commands below contact external signing or notarization services when explicitly invoked with `--signed`. They never publish a GitHub release. Replace `OWNER/REPOSITORY` with the actual public Build repository or omit the repository flag to disable updates.

- **macOS** needs a Developer ID Application identity and one notarytool Keychain profile named by `APPLE_KEYCHAIN_PROFILE`. Alternatively set `APPLE_API_KEY` to the private file path together with `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`. Use `pnpm run studio:release --signed --repository OWNER/REPOSITORY`. The signed app is submitted to Apple before packaging. Build verifies the stapled app from the ZIP, submits and staples the signed DMG and checks Gatekeeper. Keep the ZIP with its blockmap and manifest for updates. [Apple distribution guide](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).
- **Windows** needs an Azure Artifact Signing certificate profile and the TrustedSigning PowerShell module. Use the Azure tenant, client and signing variables listed in the workflow with `pnpm run studio:release --signed --repository OWNER/REPOSITORY`. The final installer must have a valid Authenticode signature. Check the publisher on a clean Windows machine.
- **Linux** uses `pnpm run studio:release --repository OWNER/REPOSITORY`. Verify the AppImage executable bit after download and test the Debian package through apt. Authenticate the release checksum list separately with the distribution key before public distribution.

The manual GitHub Actions workflow uses read-only repository permissions. First run it with distribution disabled on the reviewed public tree. Mac jobs without signing credentials compile and test without producing a package. Use environment-scoped secrets only in a protected `desktop-signing` environment with required reviewers and default-branch restrictions. Set the `GLITCHLESS_MAC_TEAM_ID` environment variable in GitHub Actions to the same Apple Team ID used locally. `CSC_LINK` holds a base64 Developer ID certificate export and `APPLE_API_KEY` holds the key contents. The workflow writes the latter to a temporary file. A distribution run creates candidates for the three primary targets, plus compatibility checks. It retains artifacts for seven days. Anyone with repository read access may be able to download workflow artifacts. Never run it with private material. No workflow creates tags or publishes to GitHub Releases.

## Before making downloads public

1. Run `pnpm run sdks:check` with a network. It fails when a bundled game SDK is behind its published release, including a new major or minor version that waits for a Build release. Packaging only checks the bundled snapshot, offline. Review the exported license, notices, SDK revisions, optional tool rights, and generated dependency notices. Scan the exact public source and binaries for private files, personal paths and credentials. Start a clean public history. Retain upstream attribution.
2. Confirm the desktop version matches the reviewed tag. Check that the collection includes the `linux-x64`, `linux-arm64` and `darwin-arm64` server archives. Verify each SHA256SUMS against its own directory, then record one signed checksum list for the exact collection. Preserve every update manifest, installer filename and blockmap. Never mix in the unsigned compatibility builds or merge two same-named manifests by overwriting one.
3. On fresh machines, install from the final artifacts, open alongside an existing T3 Code install, connect an agent, create and play a browser game, send F8 feedback and open References and Assets. Check the private local SDK session and verify that no Cloud account is required. Check protocol callbacks, uninstall and reinstall without changing game files. Add a Linux computer over SSH and start a thread there. Smoke tests alone do not establish these results.
4. Test an upgrade between two signed versions, a rejected corrupt download and recovery with a disposable profile. Check game data, previous threads and credentials after migration. Keep a last-known-good installer and back up profiles before rollback. Earlier preview installs have no public feed and need a manual first install.
5. Only after separate approval, publish the reviewed source and the matching verified downloads. Check a clean download from the public URL before announcing support.
