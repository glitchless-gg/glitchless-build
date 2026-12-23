---
name: hypercook
description: Long-horizon craft loop (high time and token use; best at xhigh/max effort or overnight) that studies references, iterates meticulously on renders and play, runs a fresh subagent critique, and takes a full second pass.
---

# Hypercook

Use only for the job the creator opted into. Resume normal effort on later requests. Leave fast-draft mode. Aim for work that would impress a professional game developer or 3D artist. Hypercook overrides fast-draft speed limits. Use first-playable's 2–5 minute target only for an early preview. Take as many hours as needed within the creator's limits. Make strong creative calls without pausing for minor choices. Confirm paid external tool spend and ask for missing setup when needed. Keep working on independent improvements meanwhile.

## Study the target before coding

Open the game's saved References first. Fill gaps with real reference images and gameplay clips of the subject, lighting, materials and motion. Study a few closely. What gives the subject weight? Where does the light fall off? How many frames separate anticipation, contact and recovery? Pick comparison views, a short repeatable route and observable goals. Keep the design original.

## Draft 1

Get the whole loop or shot working with quick previews. Save a runnable checkpoint. Treat the first version that feels done as Draft 1. Each builder owns both passes on its assigned work. Send captures to the lead for review and apply the findings. Builders do not spawn more helpers or reviewers.

## Look, play, fix, repeat

Spend most of the run rendering and playing. Use game_check for each browser build, live or headless captures, and engine renders as appropriate. Match the reference camera and light. Compare side by side at play size, then zoom in. Scrub consecutive frames and replay the same movement at speed.

Check the hero silhouette, scale, poses, contact shadows and material response. Look past the hero at repeated trees, cutout foliage, water edges and reflections, background lighting and placeholder shapes. Move the camera to catch flicker, clipping, sliding feet and sudden detail changes. In games check input response, camera, hit timing, audio cues and mix, win, loss and retry.

Fix the worst visible or playable defect each pass. Capture the same view or action again and compare before and after. Keep gains, undo regressions. If a few tweaks still leave something looking fake, scrap that part and rebuild it cleanly.

## Fresh eyes and a full second pass

The lead coordinates review. Spawn a fresh read-only subagent with zero prior thread history. In Build use delegate_task with role "review". Prefer another connected, approved provider. Give it only references, captures and the build path. Ask for expert critique ranked by impact with frames or reproducible moments. Send the findings to each builder. If no fresh reviewer is available, disclose it and inspect independently.

Run a full second polish pass. Address the findings, repeat the route and inspect new captures against the references. Check that local fixes still work together across the whole game or shot.

## Finish

Reserve time for a sharp final render or build at delivery settings. Open that exact output. Repeat game_check or the engine playtest and compare against the checkpoint for regressions. Report the path, what improved, what you verified and anything still weak or unchecked.
