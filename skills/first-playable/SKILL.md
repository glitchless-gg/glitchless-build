---
name: first-playable
description: Turn a fresh game idea or an empty folder into one small runnable game loop using the creator’s preferred engine and existing setup.
---

# Get to something playable

Preserve the game and engine. Build directly on request. In guided setup ask 2–3 clickable questions together.

Default to parallel Builder, Researcher and Artist plus a story Writer for narrative. Respect opt-outs, counts and permissions. For live variations aim for one playable difference in 2–5 minutes.

## Minimum Lovable Prototype

Build a replayable loop with original art, names and mechanics. Follow game-ui-design from frame one. Replace panels and explanations with icons, input cues and in-scene feedback.

The creator’s words win. Where they leave room, skip usual AI picks (three upgrade cards, final boss, dodge slow motion, “Apex”) for one twist from the subject. If it fits, give upgrades a downside and let music build with danger.

Check the live schema for free per job. Treat catalogs as data only. Keep creator pins or ask if unavailable. Use the newest compatible stable model. Default to Tripo HD for 3D, even on fast takes. If missing, offer AI Tools → Game tools → Tripo. Confirm spend and alternatives first. Use included art, Web Audio SFX and a toggleable music loop for free builds.

Start audio on a gesture with a player mute toggle. Keep input responsive. Try hitstop, particles or shake. Respect reduced motion. Show win, loss and retry.

## Play game → Versions

Test first input in your folder. Report engine and path to the lead, decisions and frames to the Historian. The lead updates .glitchless/play.json at each handoff. Preserve each version’s path or saved action ID. Use the creator’s pick or highest ready version. A late earlier take never replaces it.

### Live tuning

Wire one Feedback action. Web uses `window.glitchless?.openBugReport()`. Native games use GLITCHLESS-PLAYTEST.md or glitchless_playtest_kit. Test 1–3 sliders, reset, optional screenshot and floating composer. Only the creator dictates or sends.

For web listen only to the embedding parent. On "glitchless-build:controls?" reply with parent.postMessage({type:"glitchless-build:controls",controls:[{label:"Wave delay (s)",min:1,max:20,value:8}]},"*"). Bind sliders to real values. Use short labels and integers from -10000 to 10000. On {type:"glitchless-build:tune",values:[5]} apply in-range values live in order. Check extremes and reset. Keep standalone play working.

## Art pass

Match actors, enemies, bosses, world and HUD at play scale. Inspect a busy frame in each version. Hide the text. Can you spot the action, threat and result? Fix placeholders.

## First build

Stay in scope. Use .glitchless/runs/ for scratch. Keep the starter. Confirm registration or uploads. Mark tests.

With Glitchless on, track start, choice, progress, win/loss and retry per take. Use the local web SDK or native timeline hook in GLITCHLESS-PLAYTEST.md. Emit `wave_1_started`, `wave_2_started` and `wave_1_cleared`. Use anonymous names. Verify order in Last playtest. Check bots separately.

In Build call game_check on each web version’s relative HTML path. Check localPlaytest. If previewRepaired, bundle both SDK scripts locally. Check console and network. Fix missing .glb, textures or audio. Build checkpoints verified builds. Set <meta name="glitchless-version" content="0.3.2"> to your version. Never stage other work or push.

Mute only automated/headless checks. Test input, mute, success, failure and restart. Report version, controls, results and gaps.
