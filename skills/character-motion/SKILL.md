---
name: character-motion
description: Tune 3D locomotion for Three.js and Unreal Engine 5.9. Use for gait, foot planting, foot sliding, toe clipping, weight shifts, running turns, braking, landing, live leg IK, gameplay collision and low hurdles on realistic or anime rigs.
---

# Character motion

Work on the game's own rig and licensed clips. Use realistic-humans for Humanoit or anime-characters for Mazat when the cast needs work. Use motion-reference for sourcing, action timing and mocap. Keep each character's existing movement and damage rules.

## Establish the baseline

Save the current pose path and a short fixed-input recording. Measure units, forward axis, each foot's ankle height at rest in its actual footwear, distance per full cycle, takeoff and touchdown times. Keep one owner for world motion. Sample either in-place clips with movement code or extracted root motion. Never advance both.

## Tune in the game

Read the [integration examples](integration.md). Keep a validated JSON profile per movement style, separate from animation and bone maps. Blend changes at runtime. Drive phase from accepted ground distance. Keep the existing walk and run phases when the source already does this. Preserve strafe aim and attack overlays. Reset contacts after teleports, jumps and rig swaps.

For Three.js use the [controller and leg solver](scripts/character-motion.mjs). For live terrain use the [Three.js setup](three-terrain.md) and [capsule motor and leg IK](scripts/terrain-three.mjs). Run fixed ticks against static colliders. Use the host motor if present. Restore, sample a fresh pose and solve contacts once before grip and cloth. For live Unreal use the [C++ driver](scripts/CharacterMotion.h), [terrain setup](terrain.md) and [leg IK and capsule sweeps](scripts/TerrainMotion.h). Let CharacterMovement own travel. Solve a fresh pose after movement. Check a blocked jump as well as a clear route with the [contact checker](scripts/check-terrain.mjs). For exact comparisons on the same skeleton use the [Unreal take reader](scripts/CharacterTake.h). Label recorded playback explicitly.

For sliding, gaps or clipping, measure shoe extents and flat ankle rotations. Compare peak forefoot drift and sole gap on matched stance frames at 30 and 60 Hz. Inspect swing clearance uphill and downhill. For weight shifts tune optional balance to the clip. Compare hip sway, inward lean and vertical pops on the same path.

For low hurdles require grounded approach, clear capsule path and stable landing. Keep manual jump working. Stop or go around when blocked. Ledges, vaults and climbs need separate actions.

## Prove it

Compare identical inputs with the same camera, frame rate, outfit and timing. Include walk to run, two direction changes, clearance, landing and braking. Check toe penetration, knee flips, planted ankle travel, hand contacts and silhouettes in motion. Test misses, blocked landings and different frame rates. Distinguish rendered replay, live control and measured gameplay performance. Save the profile and instructions to tune it.
