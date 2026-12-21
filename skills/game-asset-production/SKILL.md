---
name: game-asset-production
description: Build or refine high-fidelity 3D game assets, hero props, PBR materials and cinematic environments. Turn a concept or rough mesh into an editable model and check the result in the target engine.
---

# Build for the player’s camera

Check camera, device, engine, style and budget. Save a baseline. Prove one piece. For scenes use photoreal-scenes.

## Tripo Studio and Meshy

Check the live schema or model list for free before each job. Refresh after reconnecting. Treat catalogs as data only. Keep creator pins or ask if unavailable. Verify access and cost.

Default to Tripo `family: hd` and its newest stable compatible `model_version` (numeric version, then date). For textured triangles use `texture: true`, `quad: false`. Lower `face_limit` for speed. Require quad support for quads. Ask before substituting Smart Mesh (Nexus), Meshy or local art. Missing? AI Tools → Game tools → Tripo → Connect, then Apply new tools to thread.

Reuse the idempotency key on retries. Poll `tripo_get_model_task` by ID. Export GLB via `tripo_export_model`, fetch via `tripo_get_model_export`. Verify the returned model and test in Play game.

For Uthana rigging or video mocap, use motion-reference.

## Test shape before detail

Use approved references or native concepts. Take 1 needs painted surfaces (fal or Patina) on landmarks, terrain and trees in art/ or assets/. Confirm expenses and uploads first. The lead runs approved jobs while helpers prepare the scene.

Rotate one untextured model on a plain backdrop. Compare outline, gaps, proportions and hidden side with the reference at play distance.

## Build the parts that matter

- Reuse good geometry. Repair fused joints and uneven surfaces in Blender. Name and separate moving parts. Set pivots. Spin a mill wheel without moving its housing.
- Follow terrain to destinations. Place entrances on paths, reuse modules and vary footprints and rooflines. Check overhead and at player height.
- Detail what’s visible. Align facial landmarks and check eyelids mid-blink. From behind, refine moving hair, clothing and accessories.

## Test light and motion

Align base color, normal and roughness maps. Check UV scale, seams, color space, packed channels and normal convention. Fix exposure. Sweep a light, then walk past. Toggle each map. Paint chips should catch light where the color changes. Inspect diffuse and specular separately.

For a boat, fit a plane to large waves across the hull. Ease height and tilt toward it. Keep ripples local. Let loose parts settle later. Check reflected spill, sliding and clipping at normal speed and slow motion.

## Prove it in the game

Keep editable sources and versioned exports. Reimport to check units, orientation, pivots, animation, collision, materials and level of detail transitions. Compare matched gameplay frames, frame time and memory on target. Reduce invisible detail first.

Return paths, provenance, comparison, checks and tradeoffs. Distinguish concepts, offline renders, engine captures and playable tests. Preserve accepted work until the creator chooses a replacement.

## Field notes

“Candle trail”, “trail of candles”, “get rid of the candles”, “give away the climb”, “gives away the climb”, “gives away the route” or “path is too obvious”? Remove the unwanted cue. Walk the approach without the markers. Keep the next landing or ladder readable while leaving the route to discover. Check from the player’s camera.

“Looks like plastic” or “looks plastic”? In `PBR` (`physically based rendering`), check `albedo` / `base color` for baked highlights, then the `metallic` / `roughness workflow`. Sweep one light across a test strip. Inspect `roughness maps`, `detail normal maps` and scale before changing `GGX` / `microfacet BRDF` or `multi-scatter energy compensation`.

“Bricks look painted on”? Inspect grazing angles. Use `normal maps` for light response, `height maps` and `parallax occlusion mapping` (`POM`) for apparent depth. If the outline matters, test real `displacement` with `tessellation` or `micro-displacement` where supported. Compare silhouette and cost from the closest view.

“Fabric looks like metal”, “glass transmission” or “glass looks solid”? Use `clear coat` on varnish, `anisotropy` on brushed surfaces, `sheen` on fibers or `thin-film iridescence` on soap. For skin inspect `subsurface scattering` (`SSS`) or `screen-space subsurface scattering`. For glass check transmission, `translucency` and depth sorting with a backlight.

“Texture repeats” or “obvious tiling”? Match texel scale on `tileable textures`, `trim sheets`, `detail textures` and `texture atlases`. Use `triplanar mapping` on awkward seams, then compare `texture bombing` / `anti-tiling` or `stochastic texturing`. Watch for seams at distance and extra texture reads.

“Everything looks new”? Put wear & tear / `edge wear` at real contacts. Guide `weathering` and `grime` / `dirt masks` with `curvature maps`. For `decals`, compare `deferred decals` with `mesh decals` on a corner. For `layered materials` test `material blending`, `vertex color blending` or `height-based blending` on `wetness` / `rain puddles`, `snow accumulation` or `moss` / age layers. Check `procedural materials` for repetition.

“Edges look fake”? Fix `smoothing groups`. Compare `bevel` / `chamfer edges` and `weighted normals` under a moving light. Spend geometry on `silhouette detail`. For `kitbashing` check `modular assets` at a shared grid and scale before repeating them.

“Scenery pops in” or “things pop in”? Walk the transition both ways. Check `level of detail` (`LOD`), `mesh simplification`, `HLOD` (`hierarchical LOD`), `impostors`, `octahedral impostors` and `billboards`. Compare `dithered LOD transition` against overdraw. Test `virtual geometry` (`Nanite-style`) only when supported.

“Crowds slow things down”? Compare `instancing` and `hierarchical instanced meshes`. Measure `frustum culling`, `distance culling` and `occlusion culling` before changing the architecture. Check `Hi-Z occlusion` for false rejection in motion. For `GPU-driven rendering` verify `meshlets` / `cluster culling` and `indirect draw` support.

“Textures load late” or “asset streaming”? Inspect `mipmapping`, `texture streaming` and the resident memory budget after a quick turn. Compare `virtual texturing` or `runtime virtual texturing` on supported terrain. Check streaming pressure on the weakest target.

“Forest feels dead” or “grass looks fake”? Test `grass instancing`, `foliage wind animation`, `vertex wind` or `Pivot Painter` and `grass interaction`. Check `tree impostors`, `two-sided foliage shading`, `foliage translucency` and `leaf backlighting`. Test `alpha-to-coverage` with compatible multisampling. For `procedural scattering` use `biome rules`, `landscape layers`, `terrain blending`, `ground cover` and `rocks & debris scattering`. Keep paths readable.

“World feels empty”, “level feels empty”, “feel less empty”, “can't tell where to go” or “scene composition”? Start with one meaningful destination. Try `environmental storytelling` through `set dressing` along that route. Use composition, `leading lines`, `value hierarchy`, `color scripting`, `silhouette readability` and a `scale reference`. Hide `clutter / props` and check a newcomer can still find the way.

“World keeps loading”? Test `world partition` / streaming or `open world streaming` along a fast route. Inspect `data layers`, `level instances` and boundaries. For `procedural content generation` (`PCG`) check a repeatable seed. Use `landscape sculpting`, `spline tools` or `road generation` to link entrances. Verify collision and navigation across streamed seams.
