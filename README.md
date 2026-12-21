<p align="center">
  <a href="https://www.glitchless.gg/build.html">
    <picture>
      <source srcset=".github/readme/logo-dark.svg" media="(prefers-color-scheme: dark)">
      <source srcset=".github/readme/logo-light.svg" media="(prefers-color-scheme: light)">
      <img src=".github/readme/logo-light.svg" alt="Glitchless Build" width="320">
    </picture>
  </a>
</p>

<p align="center">
  <b>The most fun way to build games.</b><br>
  Free, open-source desktop app that turns the AI subscription you already have into your own game studio. Prompt a game, swarm your AI crew, play the versions, and keep going until it's fun.
</p>

<p align="center">
  <a href="https://github.com/glitchless-gg/glitchless-build/releases/latest"><img alt="Download the latest Glitchless Build release" src="https://img.shields.io/github/v/release/glitchless-gg/glitchless-build?label=download&color=2EE6A6&labelColor=14213D&style=flat-square" /></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/glitchless-gg/glitchless-build?style=flat-square" /></a>
  <a href="https://www.glitchless.gg/build.html"><img alt="Website" src="https://img.shields.io/badge/website-glitchless.gg%2Fbuild-2EE6A6?style=flat-square&labelColor=14213D" /></a>
</p>

<p align="center">
  <a href="https://www.glitchless.gg/build.html">
    <img src=".github/readme/banner.png" alt="Glitchless Build — open-source desktop app for making games with Unreal Engine, Unity, Godot, Roblox and Three.js, powered by your own AI subscriptions" width="100%">
  </a>
</p>

---

### Get Glitchless Build

**Download Glitchless Build 0.1.91**

- [macOS (Apple silicon)](https://github.com/glitchless-gg/glitchless-build/releases/download/v0.1.91/Glitchless-Build-0.1.91-arm64.dmg)
- [Windows (64-bit)](https://github.com/glitchless-gg/glitchless-build/releases/download/v0.1.91/Glitchless-Build-0.1.91-x64.exe)
- [Linux (x64 AppImage)](https://github.com/glitchless-gg/glitchless-build/releases/download/v0.1.91/Glitchless-Build-x86_64.AppImage)
- [Linux (.deb)](https://github.com/glitchless-gg/glitchless-build/releases/download/v0.1.91/Glitchless-Build-0.1.91-amd64.deb)

[All releases](https://github.com/glitchless-gg/glitchless-build/releases) · [SHA256SUMS](https://github.com/glitchless-gg/glitchless-build/releases/download/v0.1.91/SHA256SUMS) · [Run from source](#run-from-source)

Build is free and open source under the MIT license. You pay only your own AI provider. Glitchless Cloud is optional and separate.

Want to see how it works before downloading? Try the interactive **Potato Bowling** web demo at [glitchless.gg/build#demo](https://www.glitchless.gg/build.html#demo).

### What it does

→ **Use the AI you already pay for** — sign in to Claude Code, Codex, Antigravity, or Grok Build with zero token markup, and mix models across agents\
→ **Swarm your AI crew** — build multiple playable versions in parallel and watch your crew work live in **Crew Studio**\
→ **Pick your engine, keep your game** — Three.js / Browser, Godot, Unity, Unreal Engine, or Roblox in an ordinary local Git project folder\
→ **One-click creative tools** — connect ElevenLabs, Suno, fal, Tripo, Meshy, Uthana, plus local Godot 4, Blender, and Aseprite\
→ **Built to make games feel good** — live **Assets** board (Keep or Redo art, sound, and 3D models), **Real References**, an auto-updating **Game Plan / Storyboard**, pre-packed **Pro Game Skills**, live in-game tuning sliders, and **F8** voice feedback while you play\
→ **Stream-safe out of the box** — one-click **Broadcast Mode** masks API keys, emails, file paths, and terminals (`F9` instant cover), plus an optional **OBS Spectator Overlay** with custom pixel crew themes

### Creative tools & local editors

Connect only the tools you use, or skip them all. Every integration runs on your own account or local install:

| Category                        | Tools                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Coding agents                   | Claude Code, Codex, Antigravity, Grok Build                                                                         |
| Voices & sound effects          | ElevenLabs                                                                                                          |
| Music                           | Suno                                                                                                                |
| Images, textures & video        | fal                                                                                                                 |
| 3D models, textures & animation | Tripo, Meshy, Uthana                                                                                                |
| Local engines & editors         | Godot 4, Unity, Unreal Engine, Roblox Studio, Blender, Aseprite                                                     |
| Playtest telemetry (optional)   | [Glitchless SDK](https://www.npmjs.com/package/glitchless) (local run events, errors & slow frames; Cloud optional) |

### Pre-packed game skills

Build ships with a portable [game skills pack](skills/README.md) that translates plain player feedback (_"my jump feels floaty"_, _"lighting looks flat"_) into concrete engine techniques — covering first playable loops, game UI, Godot mobile, image generation, [photorealistic scenes](skills/photoreal-scenes/SKILL.md), local debugging, and playtesting.

### Run from source

Install Git and Node with npm, then clone the repository and launch the browser workspace from the repository root:

```sh
./start-build --browser
```

The launcher installs the pinned toolchain in this checkout if necessary. On Windows, or if you manage your own Node and pnpm versions, use **Node 26.14.0** and **pnpm 12.26.0**:

```sh
pnpm install --frozen-lockfile
pnpm run skills:check
pnpm run dev:build --browser
```

Pair the local browser when prompted (keep the pairing link private), sign in to your coding agent, choose **Add a game**, and open a folder you trust. Agent commands run with your account's permissions — start in a disposable project folder to try it out.

### Documentation & contributing

- [Setup, packaging & troubleshooting](GLITCHLESS.md) — browser launcher, provider details, permission limits, and local testing
- [Building for macOS, Windows and Linux](docs/operations/glitchless-release.md) — native packaging and release operations
- [Game skills pack](skills/README.md) — portable guides included with Build
- [Contributing](CONTRIBUTING.md) — local checks and pull requests

### Independent fork & licensing

Glitchless Build is an **independent, unofficial fork** of [T3 Code](https://github.com/pingdotgg/t3code/tree/64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff). T3 Tools does not sponsor or endorse this project. Glitchless Build has its own app identity, icon, and profiles.

This distribution includes the desktop client, web workspace, server, SDK snapshots, portable game guides and [Glitchless Human](packages/glitchless-tools/human/README.md). The [desktop packager](docs/operations/glitchless-release.md#glitchless-human) verifies and includes five models so character fitting and dialogue animation work offline. Mobile client workspaces, hosted infrastructure and optional third-party artwork are excluded.

The source and game guides are licensed under the [MIT license](LICENSE). Provider names and marks identify integrations; each service controls its own availability, accounts, permissions, and charges.

---

[Website](https://www.glitchless.gg/build.html) · [Security](SECURITY.md) · [Notices](NOTICES.md) · [Trademark policy](TRADEMARK.md) · [MIT license](LICENSE)
