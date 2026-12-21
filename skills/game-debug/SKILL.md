---
name: game-debug
description: Reproduce a local crash, stuck state, flicker, input bug or slowdown, then verify a focused change on the same build route.
---

# Reproduce the problem locally

Start with the game and the exact symptom. Check what changed and locate its run instructions. Keep saves and fixtures isolated, sound muted and any baseline intact. No account, store connection or asset generation is needed to start investigating a local problem.

Find the smallest action sequence that exposes the issue. Record the build, scene, inputs and expected result. Try the game's test mode, existing replay or local bot. Inspect relevant errors and capture the failing frame when possible. If the issue is visual, check transforms, camera, layer ordering, animation and render state before replacing the art. For a slowdown, separate simulation time from rendering and compare the same route at fixed resolution.

When a fix is requested, make the smallest change that addresses the observed cause. Add a regression check when practical. Repeat the same route and report the direct evidence. If you cannot reproduce it, name the missing condition and the cheapest test to distinguish the remaining explanations. If the same attempt stalls twice, stop and ask for that detail.

Do not infer what happened to live players from one local run. Use connected analytics only if the creator asks about player behavior and the intended game is known.

## Field notes

“First explosion stutters”, “why does the first explosion stutter”, “first time I cast” or “hitches the first time”? Compare the first encounter with repeats. Record shader compilation, pipeline creation and asset reads separately. Check `shader caching` and `PSO precaching` for missing pipeline state objects when supported. Replay after a clean start without deleting the creator's caches.

“Frame rate tanks” or “too many draw calls”? Derive the `frame budget` in ms as 1000 divided by target FPS. Compare slow frames with normal ones. Use `GPU profiling` to find costly passes, CPU traces for submission and simulation. Test `draw call batching` for submission, `overdraw reduction` for layered pixels, `memory streaming` for residency spikes. Recheck latency and visual quality.

“Double image”, “trails behind”, “edges shimmer” or “camera jitter”? Pause, pan, then reverse. For `TAA` (`temporal anti-aliasing`), inspect jitter, `motion vectors`, disocclusion and `temporal reprojection`. Compare native resolution with supported `TSR` (`Temporal Super Resolution`), `DLSS`, `FSR` or `XeSS` upscaling. Test `MSAA`, `FXAA` or `SMAA` as appropriate. Measure base FPS and input delay separately from `dynamic resolution` and `frame generation`.

“Ray tracing is slow”? Check `hardware ray tracing` support and isolate cost by effect. Separate `BVH` (`bounding volume hierarchy`) work on instances and meshes (`TLAS` / `BLAS`) from `ray queries` / `inline ray tracing`. Compare `RT global illumination` (`RTGI`), `RT reflections`, `RT shadows`, `RT translucency` and `RT caustics` individually. Use `path tracing` as a reference only where practical.

“Sparkles in the dark”? Compare a still frame and moving camera with `denoising` off and on. Separate sampling noise from history trails. Check `importance sampling` and `blue noise sampling` before increasing rays. For `SVGF` / `temporal denoiser` or `NRD-style denoising`, inspect depth, normals, motion and history validity.

“GPU always busy”? Use the `render graph` and timings to find dependencies and memory stalls. Try `async compute` only for overlap the timeline supports. Check platform support and image quality before `variable rate shading`. Verify resource binding is the bottleneck before considering `bindless rendering`. Compare on target hardware.
