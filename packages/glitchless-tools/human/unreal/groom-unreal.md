# Strand separation and shimmer in Unreal

Keep the character, animation, lights, camera, exposure, post process and output resolution fixed. Save a reference of the existing shot. Include a pause, a blink, a small head turn and a wider view. Record a second take at half playback speed from the same frames. A fast pan alone can hide shimmer.

## Match the groom

1. Bake Runtime data and Unreal groom · ABC from the same authorized Humanoit look. Use the ABC for the groom and the Runtime data export for the finish. Check units, bind pose, scalp fit, render strands, guides and any attachment. Confirm strand support before hiding the hair cards. Retain a working card fallback.
2. Keep `groom.json` and the original material for comparison. Use `groom-close.json` for a separate asset. Check the root UV layout in the Groom editor or exporter before enabling separation. `rootLayout` of `off` preserves the quieter gloss and pigment behavior without UV variation. Use `planar` for a smooth unwrap with V across neighboring locks. Use `polar` only for a scalp mapped as U = 0.5 + azimuth / (2π) and V = 0.5 + elevation / π. If UVs are absent, constant or discontinuous, keep it off and use groom-authored groups. Set `fileTint` above zero only when the Alembic includes valid linear strand colors.
3. With Groom, Alembic Groom Importer, compute skin cache and the editor Python plugins enabled, run the material helper from the generated folder. Use a fresh asset path. An explicit rebuild only applies to a generated material. Attach the resulting Hair material to the correct groom slot, enable stable rasterization on that groom, and verify the level and cooked assets.

```sh
export GLITCHLESS_GROOM_FINISH="$PWD/groom-close.json"
"$UNREAL_EDITOR" "$PROJECT" -unattended -nosound -nullrhi -run=pythonscript -script="$PWD/groom_material.py"
```

4. Start at Separation 0.55 and Glint 0.43 on a verified unwrap. Adjust the values in a dynamic material instance to keep adjacent strands reading as a lock under moving light. If the hair looks painted, inspect the original groom width, root UVs and overlaid cards before increasing contrast. If dark streaks break up at a hairpin, reduce Separation and FileTint. Tune Gain and the root and length colors for the actual lighting. Check the silhouette from both sides. Stable rasterization can make fine hair wider.
5. For compatible skinned lash ribbons only, verify U across the width, V from root to tip, a transverse mesh tangent, grayscale linear colors encoding density and the original blink morphs. Run `lash_material.py` in the same editor commandlet to create a separate coverage material at `/Game/PortraitGrooms/M_LashCoverage`. Set GLITCHLESS_LASH_MATERIAL for another path. Use GLITCHLESS_REBUILD_LASH=1 only for a generated asset. Assign it just to those ribbons. It uses the red channel, continuous edge opacity and a small bounded expansion fitted for a 42° horizontal portrait lens. Check LashSupport and LashDensity at all distances and through a closed blink. Leave textured cards or differently mapped lashes on their original shader.

## Scope expensive settings to the close-up

The example targets UE 5.9 desktop TAA with one standalone game viewport. Start with the existing native view as a control. The optional `GroomDialogue.h` helper temporarily requests 125% resolution, 145% history, 16 jitter positions, 0.032 current frame weight and 0.78 sharpening. It leaves a higher screen percentage intact. These are starting values for this TAA path. Keep TSR, third-party upscalers, dynamic resolution, split screens and editor viewports on their own settings. Console variables affect the whole process. Check the log after both entry and exit.

```cpp
// In a game mode header
TSharedPtr<struct FGroomDialogue> HairShot;

// In the implementation include GroomDialogue.h. Call on camera changes.
if (bClose && GetWorld()->WorldType == EWorldType::Game && !HairShot && FGroomDialogue::Supported())
{
    HairShot = MakeShared<FGroomDialogue>(FGroomDialogue::FOptions{});
    FGroomDialogue::Report(true);
}
else if (!bClose && HairShot)
{
    HairShot.Reset();
    FGroomDialogue::Report(false);
}
// Also call HairShot.Reset() from EndPlay.
```

On the tested Mac renderer the hair visibility pass used a single sample. Treat requested sample counts as settings to verify. If the lash tips trail a closing eye, raise the current frame weight slightly. If edges shimmer, test smaller glints and lower unconstrained per-fiber contrast. Check a stationary hold separately from the moving shot. A lower spatial contrast can make shimmer measurements look better while hiding useful detail.

## Measure the game

Include `GroomFrameTimes.h` in a Development game mode, create one FGroomFrameTimes per run, call `Sample(bClose)` once per rendered game tick and call `Save()` once at the end. The GROOM_TIMINGS log line gives the CSV path under Saved/GroomTimings. The timer records elapsed wall time. Its first interval starts on the first sample. Each interval belongs to the preceding view. Cuts include startup and the first 350 ms after each camera switch. This measures whole-frame throughput. Use Unreal Insights to isolate GPU costs.

Use an uncapped, rendered game at a verified output size. Prefer a packaged Development build. Disable VSync and dynamic resolution for diagnosis and check for presentation caps. Keep the same route, window, sound settings and quality in each run. Play full lines. Do not use fixed-step captures, null RHI, video encoders or screenshots for FPS. Warm the route and run the variants in reverse order on the second pass. Stop if another GPU workload makes the runs incomparable. Include baseline hair, the new groom at native settings, and the new dialogue settings. Add native cards if available to measure the strand cost separately.

```sh
node groom-timing.mjs --before old1.csv --after new1.csv --after new2.csv --before old2.csv
```

Report FPS as frames divided by wall time. Give mean, median, p95, p99 and worst frame times in milliseconds as well as the number above 33.3 ms. Inspect dialogue and play separately. The all-frames result includes the cuts. Check that both conversations, combat, loot and the return completed. Share the hardware, renderer, settings, run spread and any motion artifacts. Test lower settings on the actual target before choosing a crowd or handheld budget.

Match the first --before with the first --after and continue in that order, even when reversing the order of play. The comparison includes individual trials and warns if overall durations differ by over 10%, trial counts differ, or FPS changes direction between paired runs. These are checks to investigate. Nothing is dropped automatically. Keep raw runs, describe any load filter, and show the unfiltered result as well. When the sign changes or the spread is larger than the measured difference, report the range and avoid assigning a fixed FPS cost to that change.
