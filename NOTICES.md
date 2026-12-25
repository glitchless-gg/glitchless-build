# Glitchless Build notices

This is an independent, unofficial derivative of T3 Code. It is unaffiliated with T3 Tools. The upstream [source revision](https://github.com/pingdotgg/t3code/tree/64fe9a63cd58b36bf61ef950796c1a2f7fcfcbff) supplies the base application. Its copyright and MIT notice remain in [LICENSE](LICENSE). Existing internal package, command, schema and protocol names identify the upstream interfaces. An upstream download or support link applies to that upstream service. See [TRADEMARK.md](TRADEMARK.md).

The Glitchless controller mark and mascot identify Glitchless. The studio scene, pixel crew and covers are Build artwork. The [game guides](skills/README.md) were written for this repository. No personal agent configurations, private skill trees, licensed example libraries or game account credentials are required to read them.

## Optional assets

The public source uses procedural device frames. The upstream Apple device meshes have no established redistribution license and are excluded. Include only independently cleared assets in a custom build.

The desktop app includes [Glitchless Human](packages/glitchless-tools/human/README.md) 0.28.0 for offline character generation, photo fitting and dialogue animation. Its [MIT license](packages/glitchless-tools/human/LICENSE) covers the Glitchless code. The kit retains separate credits, licenses and change notices for Humanoit, Meta Momentum Human Rig, Three.js, MediaPipe, HuBERT, Wav2Vec2, ONNX Runtime and other components under `packages/glitchless-tools/human/runtime/{notices,photo,voice,wizard}`. See also the motion and portrait notices in `src/`, the license in `src/photo/upstream/` and the original character references in `looks/`. Keep these files with the kit. The five model files are resolved at packaging time using the [pinned inventory](scripts/lib/glitchless-human.json).

## Creative services

The public source uses category icons for creative services and name badges for external MCP clients. The optional PNG files under `apps/web/src/components/mcp/logos` are excluded. A local build can use provider marks for identification. Only use files you have permission to distribute. Providers have not endorsed this client. The code license gives no permission to use a trademark. Check the provider's current brand terms before redistribution. For a separately branded deployment use your own artwork, callback registration and client identity.

| Optional local file in `apps/web/src/components/game-tools/provider-marks` | Provider source                                                                                                                                      |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `elevenlabs.svg`                                                           | [ElevenLabs brand kit](https://elevenlabs.io/brand)                                                                                                  |
| `fal.png`                                                                  | [fal site](https://fal.ai/) and [favicon](https://cdn.prod.website-files.com/6a72ef21c470312422dea9b3/6adae13a70a66b6d479f659e_fal-icon-favicon.png) |
| `meshy.webp`                                                               | [Meshy media kit](https://www.meshy.ai/media-kit)                                                                                                    |
| `suno.png`                                                                 | [Suno site icon](https://cdn-o.suno.com/favicon-192x192.png)                                                                                         |
| `tripo.png`                                                                | [Tripo Studio site icon](https://www.tripo3d.ai/)                                                                                                    |

## Packages

New browser games use [glitchless 0.9.4](https://www.npmjs.com/package/glitchless/v/0.9.4). While online, Build can give new games a later patch release of a bundled SDK, with its license. The SDK license is included with the runtime. The [public native SDK snapshot](https://github.com/glitchless-gg/glitchless/tree/65e5cc674cef854343f5ae3922114a36668cdc58) is copyright 2026 The Glitchless authors, MIT licensed. Each kit retains its license. Run `node scripts/build-game-sdks.mjs` to check the snapshot offline. To reproduce it, pass a checkout of that revision as the only argument.

The local game tools use [glitchless-mcp](https://www.npmjs.com/package/glitchless-mcp), [glitchless-ui](https://www.npmjs.com/package/glitchless-ui), [glitchless-board](https://www.npmjs.com/package/glitchless-board) and [glitchless-deck](https://www.npmjs.com/package/glitchless-deck). See [the manifest](packages/glitchless-tools/package.json) for pinned versions and each package for its license. Outfit is distributed through [Fontsource](https://fontsource.org/fonts/outfit). Its OFL notice accompanies the package. Retain all applicable third-party license files when distributing a binary.

The [third-party notices](third-party-licenses/) include copies of the game tool and Outfit licenses. See [the Words fork notes](apps/web/deps/README.md) for the source and revisions behind the vendored web dependency. Keep the upstream copyright notices and each component’s license with redistributed copies.
