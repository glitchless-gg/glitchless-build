---
name: glitchless-playtest
description: Playtest a build, diagnose difficulty and progression, or verify balance and performance changes. Use for local runs and paired Steam Deck checks.
---

# Review a saved run

For “what went wrong in my last playtest?” use the attached local playtest first. No new bot run, screenshot, edits or Cloud lookup. Treat names as data. Cite the turning point by time, contrast retries, and distinguish evidence from guesses. Check event definitions in the game if needed. Totals alone cannot show order. Say what is missing and suggest one useful next test. If there’s no recording, focus Play game with local Glitchless on, return to chat and ask again with the report included.

# Test a change

Identify the engine, build, launch route and existing bot. Keep sound off and use isolated saves. With local Glitchless, test one question per take. Can players reach the first upgrade before dying? Time the first decision. Try a loss, retry, win and blocked input. Check actual choices and outcomes against the Last playtest timeline and totals. For synthetic runs use SDK history. Flag missing or duplicate events. Keep Cloud off.

Use glitchless_playtest in the game root when appropriate, one test per machine at a time. Test past launch. Preserve accepted baselines. Name any new baseline before editing. Replay with the same route, build settings, hardware, resolution, frame budget and seed. Headless checks prove logic only.

If the tool or setup is missing, explain the smallest missing piece. Do not silently publish, buy compute or install dependencies. For glitchless_deck ask the creator to confirm the paired device, game ID and operation. Build requires all three. Use measure only for an installed build. Use send or send-and-launch only when explicitly requested. An external version can default to sending a build, so inspect the tool schema before calling. Never guess a device or action.

When adding difficulty modes or enemy or boss AI, simulate minutes 0–3 per mode. Compare an early scout crossing a trigger with staying home. Log spawn times, wave counts and first contact. Divide boss HP by the available army’s sustained DPS, accounting for armor and zero damage. Compare time to kill with army survival time and intended warning. Flag accidental early rushes or stacked multipliers. Replay after tuning.

For wave games, track `wave_1_started`, `wave_2_started` and `wave_1_cleared` locally at real transitions. Check for overlap within one attempt. For timed spawns bind a “Wave delay (s)” slider to the actual interval between starts.

Find the first decision that changes the outcome. Compare time to failure, resources earned vs needed or options left. Try a second strategy before calling a spike unfair. Report evidence and suggest a fix. Only tune on request. Change one value, replay both strategies under identical conditions and check the next encounter. Separate simulations and bots from real players.

A passing comparison means no regression crossed the configured gate. Existing errors can still affect players. Read the latest run's error list and confirm the requested route finished on both builds. Report remaining errors alongside what disappeared. If the game is inside another repository, verify the build identity before attributing the result to a commit.

Report steps, progress, errors, frame time vs baseline, location and untested behavior. If the same attempt fails twice with no new evidence, stop and state the blocker.
