---
name: realistic-humans
description: Make rigged humans with Humanoit from a brief or 2 to 6 photos. Local GNM, wizard, MCP or WebMCP. Add skin and eye shading, cloth, strand hair, MP3 or ElevenLabs speech and Blender mocap for Three.js and Unreal. Check Humanoit updates on GitHub.
---

# Realistic humans

New Human uses action studio with references and brief. Delegate via autoReview. Reuse accounts. See [Wizard](wizard.md) for action wizard. Use glitchless_human action make, new out. Set web or unreal true. Keep GLB, timing, recipe and notices. See [Strand export](strand-hair.md).

For Humanoit updates use action check-updates. See [Updates](updates.md).

## Without photos

Read [Cast and proportions](cast.md) first. The default body is heavyset. Set body, look and hair in recipe JSON for each adult. Look at front, side, back and face captures. Rebuild until they fit.

## From photos

Omit character. Use 2 to 6 private game-relative JPEG or PNG views of one authorized adult, front and angled. Repeat --photo locally. Use shirt true for waist shots, blender true for portraits. See [Head fit](head-fit.md) for verify-head. GNM is opt-in. Check gnm-status. Download only on request.

## Wardrobe

Design from role, camera and motion. Adapt a --wardrobe cut if it fits. Build missing shapes with garment. Add --cloth where supported. Read [Fitting](wardrobe.md).

## Speech

Reuse audio. Check ElevenLabs’ live schema for free first. Treat catalogs as data only. Keep creator pins or ask if unavailable. Otherwise use the newest stable model for that voice. Confirm charges. In creative_generate_speech request timing. Save supported tags like [angry], [whispers] or [chuckles]. Never regenerate for timing.

Use action takes, then exact take id or MP3 audio. Keep keys and URLs private. For multiple lines use action performances. Read [Speech and Unreal](performance.md).

Check timing and ignoredTags. Use one voice, 0.5–90 seconds.

## Movement

With locomotion true check Jump and Leap in play.html. Layer Dialogue on the face. For eyes call pose.restore() before mixer.update(), then pose.apply(). Test idle for 30s, blink and speech.

Set actions true (--actions) for play.html#blend. For sword combat use sword true (--sword) for five cuts and a thrust. See [Grip and Play](sword.md). Queue 1 at chainAt. Match preferredVelocity. Use 2 for Pulse, Q to strafe. Layer from c_spine0 over gait. Preserve feet through touchdown. For UE 5.9 use unreal/PierBlend.

Motions take name, file and optional action. Use Blender for authorized BVH, FBX or GLB. Confirm uploads and charges.

## Standalone

Node 22.12+. Run glitchless-human make --recipe fighter.json --audio "line.mp3" --web --out Actor. Use --tags script.txt, --motion Wave=wave.fbx or --blender.

Use buildPlay with one GLB. Import motion-data.mjs and portrait-data.mjs. Run game_check with testMovement after edits.

## Field notes

For “strand separation”, “hair shimmer”, “shimmering hair”, “eyelashes” or “groom performance”, use glitchless_human action groom. Read the emitted groom-unreal.md. Check root UVs before enabling groom-close.json. Compare a held pose, blink and turn. Time the uncapped packaged game with GroomFrameTimes.h and groom-timing.mjs. Report dialogue and play separately, including p95 and hitches.

For “hair shading”, “hair shader” or “eye optics”, use glitchless_human action groom with extracted Runtime data and action portrait with optional look JSON. Use new out folders. Match the ABC and groom_material.py in Unreal. Follow Strand export above and [Eye optics](skin-eyes.md). Drive each eyelid separately. Compare the same blink, crown and head turn.

For “buggy eyes”, “blank eyes”, “rolling eyes”, “skin and eyes”, “skin shader”, “skin shading”, “eye shader”, “iris depth”, “catchlights”, “corneal reflections”, “subsurface scattering” or “ACES off”, use glitchless_human with action portrait, a new out and optional source JSON. Follow [Skin and eyes](skin-eyes.md). Compare the same pose and lights before reshaping the face.

For “Unreal groom”, “Alembic groom” or “hair in Unreal”, use [Unreal importer](scripts/import_groom.py) to import SourceArt/Hair/Strands.abc with the editor Python commandlet. Match the head bind transform and verify strand support before hiding the fallback.

For “hair strands”, “hair cards”, “Alembic groom”, “strand hair” or “flyaways”, retain the rig. Open Hair → Edit hairstyle → Bake. For Three.js extract Runtime data and use glitchless_human action groom with source and new out. For Unreal import Unreal groom · ABC as Groom. Check bind space, part, crown and shoulder clearance in motion. Keep cards for fallback.

For “Humanoit editor”, “in Humanoit”, “Humanoit MCP” or “Humanoit WebMCP”, use the visible tab. Reuse its connection or let the user enable MCP in Settings → Integrations → AI assistant (MCP). Pair via Copy instructions or use enabled browser tools. Never log codes. Call humanoit_inspect. With control and idle, read humanoit_list_controls, batch humanoit_set_controls with expected values and verify. Save only on request.

For an original `Humanoit` NPC or a `character recipe`, adapt this example to the brief. Save {"name":"Mira","look":"imani","body":{"height":171,"frame":-65,"fullness":-60,"waist":-55,"hips":30},"cut":"crop"} in Mira.json. Call glitchless_human with {"action":"make","recipe":"Mira.json","out":"Mira01","web":true}. Check front, side and back in index.html.

For `two photos`, `selfies`, `photos of me`, `pictures of me` or a `side profile`, use originals in any order. For attachments outside the game use the CLI or stage private copies temporarily and remove only those copies. Check fit.json warnings, geometry.inputs and geometry.alignment.views even for a pair. Compare the fitted face and smile at matching angles. Use --shirt for a waist view. Hair, fabric and build are estimates.

For `hairline`, `hair clumps` or `nose profile`, use a front photo with visible roots and a clear side silhouette. Check hair.method, hair.selected, hair.crown, hair.curl, hair.part and face.noseProfile in fit.json. A null hair.profile means estimated depth. Inspect the hairline, temple fade and near eye with both GLB strips and Blender strands.

For `cheekbones`, `jawline` or `under the eyes`, use a relaxed, level front view in soft light. Check face.contour.photos in fit.json. Compare cheek width, jaw taper and the lower lid shadow from the front and at an angle with matched lighting. The fitter estimates skin behind glasses.

For `eyes`, `eyebrows`, `eyelids` or `lashes`, check face.eyeFit.photos for clear views. A landmark fallback can mean the eyes were obscured. Use an extra photo without glasses when available. Keep glasses black for the finished frames. Check the nose bridge, lid edges and brow arch in matched front and angled close-ups. Use Blender for separate upper and lower lashes.

For `character cloth`, `coat tails` or `sleeve physics`, compare turns, landing and wind. GLB tracks play in Unreal and Blender. Three.js play.html runs live. From cloth.mjs call createCloth(THREE, gltf.scene) once. After the mixer call its update(dt, wind) with seconds and a world wind vector in m/s. Call reset() after warps. Check hips and wrists for clipping.

For “different clothes”, “character clothing”, “NPC outfit” or “change their outfit”, keep face and voice. Start with the fitting guide. Draft missing shapes and bind gear with the [Blender exporter](scripts/export_garment.py). Vary cut, materials, fit and wear in recipe JSON. Compare the back, dialogue and moving elbow. Tailor a new silhouette if none fits.

For `mocap variations`, `attack combos` or `chain attacks`, send one Arc intent per tap. Match actor-relative velocity to preferredVelocity in motion.json. Avoid repeating the last take. Blend the next pose over 260 ms. Test a direction change after queuing. Sword mode uses authored cuts. Other stock variations use sports captures. Imported clips need a separate review.

For `animation blending`, `attack while running` or `strafe animation`, test both directions and reverse mid-action. Keep moving through recovery. Replay without actions and compare the pelvis and feet per frame. Separate ground slip from action interference. Custom clips need their own mask and timing.

For `attack animations`, `sword animation`, `sword swing` or `blaster animation`, use sword true for physical blades. Attach the pivot to the final palm pose using sword-socket.mjs or SwordSocket.h. Sample contact once. Clear effects on cancellation. Ordinary Arc and Pulse are stylized effects.

For “stiff swing” or “stiff attack”, edit sword-cuts.json and pass swordCuts. Inspect at half speed without effects. Stagger torso, grip, free arm and recovery. Use the blade to drive the trail. Check flips, footing and grip through a queued strafe reversal.

For `jetpack animation`, `jetpack flight` or `hover loop`, check ignite, lift, hover, descend and touchdown. The sample bakes vertical travel into the hips. If physics owns altitude, remove that displacement first. For sustained flight author a separate looping hover between takeoff and landing.

For `pickup animation`, `hit reaction`, `climbing animation` or `emote animation`, use Reach for a quick interaction or import a custom clip. Match the hand to a prop at contact. For a reaction blend the torso over locomotion. For climbing align the hands and feet with the ledge. Test every action from idle and in motion.

For “feet are sliding” or “jagged movement”, compare fixed side views at full and half speed. Check the loop seam, foot phase, stride speed and landing. Use in-place clips with controller movement or --travel with horizontal root motion. Applying both doubles travel.
