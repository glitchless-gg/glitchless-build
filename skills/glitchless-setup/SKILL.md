---
name: glitchless-setup
description: Wire game-specific events into the first playable and verify local play. Connect a game to Glitchless Cloud only on request.
---

# Connect the right game

Start locally with the first playable if Glitchless is enabled. Respect opt-outs and discussion-only requests. Keep play offline and Cloud off until the creator explicitly approves the destination and upload.

## Measure the first loop

Read the game and pick one design question. Can a player place a tower before the first breach? Give each builder the same short event names across takes. Wire the actual state changes, once each time they happen. Follow a run from start through the key choice, a progress or friction point, distinct outcomes and retry.

For tower defense try wave_started, tower_placed, breach_before_first_tower, wave_won, wave_lost and retry. Fire the breach event once per run only if it happens before placement. Counts alone cannot tell you the order. For a puzzle, count first_match, hint_used, board_solved and reset instead. Adapt to this game. A reset mid-run is separate from losing. Reuse existing events. Avoid per-frame, hit or raw input logs.

## Local wiring

Each version needs its own kit in its playable root. Use up to 16 fixed snake_case names of 40 characters max. No attributes, identifiers, secrets or free text.

- Web loads ./assets/glitchless.js then ./glitchless.build.js before game code. No ../ paths. Initialize once, intake null. Call window.glitchless?.track("tower_placed") at successful placement. Keep SDK level calls.
- Native builds need the local timeline hook even with the release SDK present. Follow GLITCHLESS-PLAYTEST.md. Keep Godot override.cfg, register the same autoload in project.godot because exports ignore the override, and use GlitchlessPlaytest.track. Unity uses GlitchlessPlaytest.Track. Unreal enables both plugins and calls Track on the playtest subsystem. Map Roblox server and client scripts and use playtest.track on the server. For an absent kit use glitchless_playtest_kit. Preserve edits and check older kits for these hooks. Keep remote reporting off.

## Verify locally

Run the actual version muted in Play game. Test choices, loss, retry and win. Check Last playtest for frames and up to 96 timed events in order. Check synthetic runs separately, never overwrite the creator’s history. Verify no intake requests. Report counts or missing proof. Only include saved results in chat when requested. No Cloud signup pitch.

## Only for requested Cloud setup

Check existing initialization, game ID and destination privately. Confirm the workspace via glitchless_list_games and prefer an exact ID or unique clear match. Never infer from folder alone. Use AI Tools to connect. Confirm the intended game, workspace and authorization before glitchless_create_game. Follow the engine instructions. Use only the public client configuration. Preserve consent and anonymity. Mark testers and bots. Verify a fresh test and expected gameplay event for the right build. If missing, check the destination, version, time range, filters and intake errors. Report what arrived and what remains unverified.
