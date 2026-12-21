---
name: photoreal-scenes
description: Build playable photorealistic spaces. Fix lighting, reflections, exposure and flicker with controlled gameplay comparisons. Offer concrete prompts to direct the next pass.
---

# Direct a walkable scene

Use the chosen engine, device and frame budget. Use the known action, approved references and a short route. Record the source. Confirm uploads, paid tools or long bakes first. Start with engine features. A custom renderer needs a reason.

## Pick one pass at a time

Adapt a line below to the creator’s location and camera. Offer one next experiment based on what they noticed. Keep the working version playable and wait for feedback before expanding the scope.

1. **Find the shot.** “Let me cross a rainy station to the last train. Match my reference from the stairs. Can I look back from the carriage?” Block in scale, lens, sightlines and collision. Give a playable view early. Spend detail on the return trip and places visible through openings.
2. **Check the bounce.** “Does the red canopy tint the shaded bench? Let me toggle just that contribution.” Pin the view and exposure. Isolate indirect light from direct sources. Try a small daylight bake for fixed surfaces. Invalidate it after changing openings.
3. **Get close.** “Slide past a puddle. The timetable should sharpen in the water and break up on scuffed stone.” Use evenly lit base color and aligned normals and roughness. Vary wear by contact and runoff. Try probes for the room and a local reflection for the key surface.
4. **Move a light.** “Sweep a lamp past the railings. Can I still read the sign through the mist?” Test moving shadows, reflected spill and thin walls for leaks. Keep the beam subtle.
5. **Change the story.** “A minute ago this café was full. What tells me that as I enter?” Pitch the walk before building. Put steam, chair positions and a fading announcement where they imply one event. Reuse props with variation.
6. **Link cause and effect.** “Do the stripes in the glass roof line up with the bands of light on the carriage?” Share one pattern between geometry, lighting and reflections. Inspect from two angles.
7. **Test weather in motion.** “Let me hear the storm from inside, then watch a train throw water from the tracks.” Drive ripples and spray from contact. Blend cached motion into live simulation only where needed. Check timing and seams. Test muted unless an audio check is requested.

## Keep a repeatable check

For a visual defect reproduce the camera position, facing and movement. Save two camera poses across the transition. Disable grain, shake and adaptive exposure. Check overlapping surfaces, visibility from the reflected camera and shadow changes separately. Restore normal settings and walk both ways.

Compare frame times and loads on the same route. Report resolution, texture memory, bake size and anything untested. Check ordinary displays before claiming HDR. Cull unseen detail first. Bound temporary bakes and captures outside source control. Keep approved assets and the last good bake.

## Field notes

“Dreary”, “dreadful”, “miserable”, “scary” or “gloomy”? Build the mood around one working light, a broken rhythm of shadows and small signs of neglect near the player. Keep hazards legible. Check the silhouette from the doorway.

“Too bright”, “dim the lights”, “way too bright”, “too dark” or “make it darker”? Compare the same camera before and after. Lock exposure, isolate the offending source, then adjust its reach or bounce. Keep a readable edge on what matters. Check again while moving.

“Room looks flat”, “scene looks flat”, “lighting looks flat”, “game looks flat” or “flat lighting”? Lock exposure. Use `motivated lighting` from a visible window or `practical lights`. Test one `directional light` or point / spot / rect / `area lights` for shape. Check one `point light` or `spot light` in isolation. Try a `bounce card` / `fill light` and `rim light` only if the subject disappears. Compare silhouettes in grayscale before adding `three-point lighting` or post effects.

“Room looks dead” or “lights feel fake”? Check scale, `physically based light units` (lux, lumens, candela) and `Kelvin color temperature`. Match `emissive lighting` to visible spill. Use `IES light profiles` for a fixture's beam, `light functions` / `gobos` / cookies for patterns and `LTC area lights` where supported. Move the receiver to check the shape.

“Shadows are pitch black” or “dark corners”? Check `global illumination` (GI) by isolating `multi-bounce indirect light` and `color bleeding`. For fixed rooms test `baked GI` with `lightmaps` and `light probes` for moving actors. For changeable openings test `real-time GI` if supported. Compare the same prop in and out of shade. Check seams before increasing bounces.

“Light doesn't follow” a moving door? Compare a fixed bake with dynamic options. `DDGI` (`Dynamic Diffuse Global Illumination`) uses probes. Inspect `irradiance volumes` or a `radiance cache` for stale lighting. `Surfel GI` and `voxel GI` (`VXGI`) use different scene representations. `Screen-space GI` (`SSGI`) depends on visible data. Test a `Lumen-style hybrid GI` solution only where the engine supports it. Turn away and reopen the door.

“Outside is too bright” or “indoors glows”? Check `sky light`, `skylight occlusion` and closed walls. Inspect `bent normals` and `spherical harmonics` (SH) lighting when available. For `image-based lighting` (`IBL`) check `HDRI environment lighting` orientation against shadows. For `physical sun & sky` and `time-of-day lighting` compare noon and dusk. Check `light portals` only if supported by the renderer.

“Lights tank FPS”? Repeat the worst camera view with small overlapping lights disabled. Check light counts per tile for `tiled lighting` or per cluster for `clustered forward` / `deferred lighting`. Compare `many-light sampling` such as `ReSTIR` or `MegaLights-style stochastic lighting` only if available. Check moving noise, missing shadows and GPU cost.

“Shadows pop” or “shadows crawl”? Walk across the seam. For `shadow maps` check `cascade blending` on `cascaded shadow maps` (`CSM`), resolution and bias before switching to `virtual shadow maps`. For `PCF soft shadows` compare a fixed filter to `PCSS` (`percentage-closer soft shadows`) where supported. Test `cloud shadows` separately.

“Objects look like they're floating” or “feet look detached”? Verify physical contact first. Check `shadow bias` / `slope bias` for separation and acne. Compare `contact shadows`, `screen-space shadows`, `distance field shadows`, `capsule shadows` or `ray-traced shadows` as appropriate. Move the caster off screen. For `light leaking prevention` inspect thin walls, gaps and normal direction.

“Corners look dirty”? Isolate `ambient occlusion` (AO) from direct shadow. Check `baked AO` for double darkening. Compare `SSAO`, `HBAO+`, `GTAO` or other `horizon-based occlusion` with `distance field AO` or `ray-traced AO` (`RTAO`) if supported. Test `specular occlusion` and `micro-shadowing` separately. Look for halos against the sky while moving.

“Reflections disappear”, “mirror cuts off” or “SSR reflections”? Pan the reflected object out of view. `Screen-space reflections` (SSR), `Hi-Z SSR` and `stochastic SSR` can lose it. Test `reflection probes` or `reflection captures` for fallback, `box-projected` / `parallax-corrected cubemaps` for rooms and `planar reflections` for a flat mirror. Measure `ray-traced reflections` or `hybrid reflections` (`SSR + RT fallback`) before switching.

“Everything looks shiny”? Rotate the camera and light separately. Check `Fresnel` response at grazing angles, roughness for `glossy reflections` and `specular highlights`, and `specular anti-aliasing` for shimmering detail. Inspect surface maps before replacing the lighting.

“Mountains look pasted on” or “no sense of depth”? Separate near, middle and far values with `aerial perspective`. Try `height fog` or `exponential height fog` before `volumetric fog`. For `god rays` / `light shafts` (`crepuscular rays`) test `froxel fog` against the sun and on fast turns. Keep foreground targets clear. Watch for banding, trails and sudden cutoffs.

“Sky feels fake”? Compare `physical sky atmosphere` (`Rayleigh scattering` and `Mie scattering`) to a `sky dome`. Align the sun, `volumetric clouds` and `cloud shadows`. At dusk check the star field / `night sky` and `moonlight`. For a `weather system` link rain / `snow particles`, `wind system`, `dust / haze` or `heat shimmer` to the same conditions. Check a doorway transition.

“Water looks like glass” or “water looks fake”? Use `refraction` and `depth-based water color` to read shallows. Align `water reflections`, `shoreline waves`, `foam` and `wet surfaces`. Try `Gerstner waves` for directed swells, `flow maps` for streams and contact `ripples` at the player. Consider an `FFT ocean` only at ocean scale. Cross the waterline to check `underwater fog` and `water caustics`.

“Colors look washed out” or “colours look washed out” or “lights blow out”? Pin exposure and `white balance` before changing `tone mapping`. Check `HDR rendering` and highlight detail. Compare one `filmic tone curve` (`ACES` or `AgX` where available), then `color grading` and `LUTs`. For `auto-exposure` / `eye adaptation` verify `EV100 exposure` limits and `local exposure` on a doorway crossing.

“Camera looks cheap” or “too much blur”? Match framing first. Check `cine camera` `focal length` / `sensor size`, then `physical camera` (aperture, shutter, ISO). Test `depth of field` (`DoF`), `bokeh` and `motion blur` at play speed. Watch fast edges with `per-object motion blur`. Toggle `bloom`, `lens flare`, `anamorphic flare`, `chromatic aberration`, `vignette`, `film grain`, `lens distortion` and `sharpening` individually. Keep controls and HUD sharp.
