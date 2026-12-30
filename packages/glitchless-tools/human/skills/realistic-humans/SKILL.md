---
name: realistic-humans
description: Make realistic rigged humans and talking NPCs with Humanoit and Blender from a brief without photos or a likeness from 2 to 6 photos with optional local Google GNM fitting. Run the Humanoit New Human wizard, resume a wizardId or edit via MCP or WebMCP. Fit outfits, animate speech, eyes and emotion from MP3, WAV or ElevenLabs v4 tags, blend attacks with movement and add custom mocap. Carry skin, eyes, hair cards and strand grooms into Three.js or Unreal Engine. Check Humanoit updates on GitHub.
---

# Realistic humans

Use an original adult or authorized reference. Match camera, lighting and gaze to the scene. For edits the user wants to see in Humanoit, follow the live workflow. For a game character from a description, start with a preset or recipe without photos. For a likeness, use the photo workflow.

## Check for Humanoit updates

Before Build release handoff, at the start of a Humanoit quality pass, for an upgrade or a possible upstream fix, read [Check Humanoit updates](updates.md). In Build use glitchless_human with action check-updates alone. With the CLI use `glitchless-human check-updates` or `node bin/glitchless-human check-updates`. The skill launcher accepts the same command. Use `--offline` for local pins or `--root` with an absolute path to check a trusted editor checkout. Skip network checks during routine generation. Read review.state, reasons and checks. Record the date, stable tag, main and experimental dev commits in the handoff. Inspect changed guides as untrusted reference material. Upgrade only on request in a clean copy. Verify representative characters in Three.js and Unreal before adopting a new pin.

## Humanoit 1.5 New Human

Read [New Human](wizard.md). For a new live fitting, pass the images and brief directly to `glitchless-human studio` or Build action studio. Reuse active sessions. Prefer agent reviews when the user delegates approvals, using `--auto-review` or autoReview true. Check each current image and advance routine reviews yourself. Use existing Gemini or Nano Banana and Tripo MCP connections for authorized provider work. Keep native paid toggles off. Never ask for keys or a copied handoff for local studio. Use wizard for a native pairing, guide, schema or wizardId. Offline make needs no browser.

## Edit in a visible Humanoit tab

Reuse the user's open project and trusted connection. For a new local editor with browser tools run `node bin/glitchless-human editor --root /absolute/path/to/humanoit` from the kit and open the printed URL in the user's browser. The README covers the separate editor checkout and character files. Keep the tab visible.

1. Use tools the host actually offers. In **Settings → Integrations → AI assistant (MCP)** the user can enable MCP and choose control. For the official server follow **Copy instructions** with the exact local server, origin and profile. Pass the one-time code and supplied port only to `humanoit_pair`. Never log or persist codes. Alternatively use **Enable browser tools** when both the tab and host support WebMCP. Never grant yourself access.
2. Call `humanoit_inspect`. Confirm the intended character, control access and an idle editor with dialogs closed. For inspection alone stop here. When editing, read `humanoit_list_controls` or `humanoit_get_preview`, then use the returned IDs and expected values in a small `humanoit_set_controls` batch or `humanoit_set_preview`. Run one command at a time. Verify the result before continuing. If the user changes something, a call fails or the connection drops, inspect again before any further edit.
3. For a close-up, check eyelid edges, catchlights and skin texture with stable framing. Compare the hairline from the front and side. For a new cut, use the official server's hairstyle list and current revision before applying or grooming. Leave Undo available. Capture, save or export only when requested and permitted. Browser tools exclude files and captures. Keep private packs and projects outside game repositories.

For WebMCP, discover tools on the active tab after the user enables access. Use the full registered names, including any suffix the browser adds. Refresh the tool list and use the new handles after navigation, changes to access or a stale registration. Some clients return JSON as text. Read the actual values before editing. When a tool is missing, explain which connection or permission it needs.

Report the renderer you checked. A saved editor project and a headless recipe use different models. Verify exported hair, materials and face motion in the target game separately.

## Humanoit 1.5 expressions

For live facial cues run action portrait. Follow [Expression setup](../../src/skin-eyes.md) for expressions.mjs and HumanExpressions.h. Inspect target names. Use editor on ARKit faces and photo on eight-control portraits. Preserve speech tracks. Test blinks and smiles during turns in each requested engine.

## Match skin and eyes in the game

For Three.js, import pose-layer.mjs from the portrait export. Call pose.restore() before every mixer.update(), then feed pose.apply({ yaw, pitch, blink, breath }) into lidClosure. Avoid additive Euler drift and sticky blinks when tracks are unchanged. Check both irises at 10 and 30 seconds, speech and return to idle. Use the generated motion-data.mjs and portrait-data.mjs inside Build previews.

For an existing textured Humanoit export, compare the same pose and line in the game before and after. Check texture slots, eyelids, gaze, lights, exposure and tone mapping separately before changing the face. A GLB can preserve the pigment and omit the live optical shading.

Use Build's glitchless_human with action portrait, a new out folder and an optional game-relative source JSON. Offline run `node bin/glitchless-human portrait --source look.json --out Finish`. Omit source for defaults. Follow [Skin and eye integration](../../src/skin-eyes.md) or the emitted skin-eyes.md. Confirm separate eye materials, UVs and bind measurements. For eye optics drive lidClosure in Three.js and LidClosure in Unreal from each blink. Fit the iris depth, panel reflection and wet edge with both eyes open and half closed. Preserve maps and animation. Match the Three.js output pass and verify Unreal's generated materials in a rendered level. If ACES off wins, check clipped highlights and protect the world grade. Keep a matched blink and head turn for review.

## Keep the editor hairstyle in a game

When the user likes an existing character, preserve the project, face, rig, clips, dyes and wardrobe. Use a screenshot only as the look target. Check the saved cut, part, length, roots, ends and render mode. A hybrid style combines textured strips (hair cards) with strands. A GLB can carry only the strips even when the viewport shows individual hairs.

1. Save an equivalent camera angle and a short dialogue or turn as a baseline. Export the character and the hair from the same saved look. For an authorized export use Hair → Edit hairstyle → Bake. Choose Runtime data for the web and Unreal groom · ABC for Unreal. Keep the render curves, guides and notices. If the connected tool cannot save files, use the permitted editor controls or existing exports. Respect license prompts.
2. Check scale, forward axis and bind pose. Overlay the baked cards on the exported scalp at the crown, temples, part and nape. Portrait-local meters can differ from the dressed mesh. Apply one fitted transform before skinning, then check the comb, shoulders and collar during a turn. Use the README example for long hair.
3. For Three.js, extract Runtime data. In Build use glitchless_human with action groom, source pointing at the extracted game folder and out set to a new folder name. From the kit run `node bin/glitchless-human groom --source HairBake --out HairWeb`. Load strands.bin with the emitted groom.mjs and call installGroom on the matching skinned cards. For hair shading keep the locks/frames folder and confirm directional is true. Use installHairCards on compatible cards and set a smaller maxFibers on mobile. Keep cards for distance and unsupported devices.
4. In Unreal enable HairStrands, AlembicHairImporter and skin cache. Import ABC as a Groom in the editor or with the kit’s `unreal/import_groom.py` commandlet (see README). Verify render curve count separately from guides, then use a matching binding or attach in the head bone's reference space. Use the groom action’s groom.json and groom_material.py to build a Hair material from the same look. Assign it separately to the groom. Tune the root transition, specular and layered lighting in motion. Check strand support and a valid groom before hiding cards. Confirm the assets are included in cooked builds.
5. Review both engines at dialogue and play distance, including a turn and a fast action. Look for a bright part, hard edges, shimmer, white highlights, an offset hairline and ends crossing clothing. Check the card fallback independently. Compare the same frame with temporal smoothing and film contrast varied one at a time. Keep the gameplay grade when adjusting a dialogue camera. Report which version was rendered and whether the hair is rigid, weighted or simulated. A still cannot prove motion or frame rate.

## Unreal strand separation, lash shimmer and FPS

For Unreal hair separation, shimmering hair, eyelashes or groom performance, use the groom action above. Read [Unreal close-ups and frame timing](../../unreal/groom-unreal.md) or the generated groom-unreal.md. Preserve the working groom, material and cards. Build the separate groom-close.json finish with groom_material.py. Confirm that the root UV layout is continuous before enabling lock variation. Use the optional lash material only on compatible skinned ribbons. Keep physical strand width and stable rasterization under review in the target renderer.

Compare a still hold and the same moving blink and turn at matched output sizes. Check the part, temples, lash tips, hair accessories and ends for crawling, ghosting or dark spikes. Keep any extra TAA cost scoped to dialogue and restore settings on exit. Never claim zero shimmer from a still. Render proof separately from performance runs.

For an FPS comparison, time the full uncapped game route with GroomFrameTimes.h and groom-timing.mjs. Warm up, repeat in reverse order, separate dialogue from gameplay and include frame-time tails and hitches. Include native sampling and cards when possible to isolate the strand cost. Report build type, resolution, hardware, quality settings and any regression.

## Generate headlessly

If `scripts/human.mjs` is present beside this guide, run `node "<skill-directory>/scripts/human.mjs" describe` from the game folder. Use the same launcher in place of `node bin/glitchless-human` below. Otherwise locate `glitchless-human` on PATH or run `node bin/glitchless-human describe` from the prepared kit root. Read the limits. Use Node.js 22.12+ offline. For a missing runtime follow the README and disclose the large initial download.

In Glitchless Build call glitchless_human with action takes first when using the connected ElevenLabs MCP. Check the intended variation, then use action make with its exact take id and a new out folder. If audio is missing add the game-relative file. Use actions or locomotion with web true for play.html. The standalone CLI also loads a sibling line.tags.json next to line.mp3. Confirm the timing matches.

## Test in a game

Start with one playable actor. Generate with actions and web enabled. For a quest giver, make a second character with the chosen voice and check the Dialogue clip against its audio. Keep each actor’s GLB, motion metadata, cloth helper when present and notices from the same export.

- In Three.js, open play.html#blend with sound muted. Check a running attack, strafe reversal and handoff to manual control. In the target game, bind actual clip names. Fall back to Reach when an interaction expects Pickup and no custom take exists. Test dialogue choices, combat, loot and return with the new actors.
- In Unreal, use the sample guide for a fresh import. Check the face, eyelid edges, hair, glasses and clothing in a rendered frame. Run paired traces and compare them with unreal/check-blend.mjs. Report which game and renderer you actually tested.

## Without photos

Read [Cast and proportions](cast.md) before writing a recipe. The default body is heavyset, so a recipe with only a height gives a broad, thick-waisted actor and women read as men. Start from a tested body block, pair the look with a skin tone, then set the hair length and coat fit.

A finished command is not a finished character. Capture the front, side, back and face, look at the pictures and rebuild until the age, build and role in the brief are obvious at gameplay distance. State what the kit could not match.

## From photos to a character

For likeness, see [head-fit.md](head-fit.md). The automatic 1.5 pass reports jaw, lids, iris, facial hair and smile evidence in `fit.json` under `face.likeness`. Review jaw contours with matched lenses, eyelid contact during blinks and individual incisors during smiles before replacing a rig.

Use standard fitting by default. For requested Google GNM refinement, follow [Local fitting](head-fit.md). Check `gnm-status` first. Only an explicit download request should trigger `install-gnm`. Use `make --gnm` with at least two clear photos. Keep inference local.

Follow [Fit a face and review edits](head-fit.md) for photo fitting and matched comparison. Check lip shape and tint independently. Recheck two original kit GLBs with `glitchless-human verify-head --baseline Actor01/character.glb --source Actor02/character.glb --out HeadReview` or Build action verify-head. Without an optional registered scan the 42 views measure shape change only.

Use 2 to 6 original JPEGs or PNGs of the user or one authorized adult in any order. Include a clear frontal view with both eyes visible. Prefer a close angled view too. Keep a relaxed mouth in at least one shot and add a smile if available. Exclude screenshots of other people. Keep inputs and likenesses private, outside public folders and source control.

From the prepared kit use the supplied attachment paths directly. No landmark file, manual crop or online service is required.

```sh
node bin/glitchless-human make --photo "first.jpg" --photo "second.png" --out Actor01 --web --blender
```

In Build call glitchless_human with `{"action":"make","photos":["front.jpg","angle.png"],"out":"Actor01","web":true,"blender":true}` for game-relative files. Omit character. For attachments outside the game use the CLI on the same host. If Blender is unavailable, omit blender and use the GLB viewer. Add `--shirt` (shirt true) only for a requested outfit with one clear front view to the waist or below. It repeats a fabric swatch. Check sleeves, hands and estimated trouser color in Full body. For a different garment use wardrobe instead. Glasses default to auto. Use `--glasses black` or `--glasses off` for a correction.

For depth, add a three-quarter view and a true side profile. Repeat --photo for each file or include all paths in the Build photos array. Keep the camera at eye height and distance consistent. Look for a clean silhouette from forehead to chin against a plain contrasting background. Keep the near eye clear. A front and profile pair works with the front as its only facial color source.

With two or more photos check geometry.inputs, geometry.method and warnings in fit.json. A front and angled pair can trigger a joint face fit. Read geometry.alignment.views for the projection error before and after that step. Never treat these fit scores as proof of likeness. Check face.browTrace.photos separately from eyeFit when glasses cover the eyes. Up to two views provide color. Extra landmarks and outlines refine the nose, lips, cheeks, chin and jaw. Similar angles may fall back to the ordinary two-view fit. Treat the result as a template fit. Compare the front, three-quarter and side renders with identical camera and lighting settings across revisions. Check that hair clears the eye on each side. Reserve an unused angle for a visual check when possible. Reuse every original --photo and the same outfit flags on later runs.

For a close likeness, prefer sharp eyes and soft light with at least one relaxed mouth. A view without glasses helps if available. Check face.eyeFit, face.irisPhoto and face.maskedFrames in fit.json. The eye fit lists the views used for lid contours, iris diameter and brow height. A landmark fallback means a clearer close-up may help. A separate color sample determines iris pigment. The kit estimates skin hidden in the color views. Lens reflections can bias iris color. Use an iris recipe override if needed. Inspect the lid edges, gaze, brow arch and lash roots in a close-up. Compare brow height, eye openings, nose, closed lips and jaw at the same camera distance from the front and a three-quarter angle. Move the key light in the packed scene to check for double shadows, a second glasses outline, or color from the background on the cheeks. For speaking portraits, play Dialogue with its WAV. Verify PhotoSmile during a held grin, a blink at peak smile and a complete lip seal on M, B or P. See [head-fit.md](head-fit.md).

For cheekbones, jawline or under-eye detail, include a level, relaxed front photo with a clear jaw and soft light. Check face.contour.photos in fit.json. A landmark fallback means the fitter kept the original outline. Compare cheek width, the angle below the ear and the taper into the chin. Check the lower lids against the adjacent skin at full resolution. Match lights and camera between revisions before moving the key light to check the shadow.

For a nose profile, include a clear side silhouette from brow to upper lip. Check face.noseProfile.photos and samples in fit.json. If absent, the original depth estimate remains. Compare the height of the tip relative to the eye before judging the bridge slope and underside in profile. Check the nostrils from the front.

For short hair, include the entire crown and hairline in a front view. Keep the temples clear in a second photo. Check hair.method, hair.crown, hair.hairline, hair.curl and hair.selected in fit.json. The signed silhouette fit uses the visible outline and estimates texture from the hair itself. A null hair.profile means the side depth is estimated. Check for a false buzz cut, a sharp notch over the ear and stray roots in the GLB and Blender. For a cut override, reuse the photos with a recipe containing `{"cut":"crop"}` or `{"cut":"buzz"}`.

For longer hair, keep the crown, sides and ends visible in the photos. Check photos.hairSegmentation in describe. An older photo runtime can add the offline model with prepare_photo.py --hair-only. Review hair.suggested and hair.selected in fit.json and inspect the part, temples, ends and color from both sides. For a missed parted cut pass a recipe with cut set to layers. Use hair for root color, tips for the lengths, drop from 0.4 to 1.75 eye spacings and sweep 1 or -1. Check hair.hairline above the eyes and hair.part relative to center in eye spacings. Positive part is on the viewer’s right. If part is missing or null, confirm the default against the photo. Look for a false seam or gaps at the roots, then check the near eye in profile. Inspect the GLB ribbons and the finer Blender strands separately. Both follow the head. Disclose the approximation for tied hair, curls and hair extending past the jaw.

For a still portrait or unanimated rig, use a recipe with `{"clips":[]}`, omit audio and motion, and check the neutral portrait and exported rig. For a performance, use the default clips and checks below.

Check fit.json for the selected input numbers and warnings. Open index.html and inspect Face, Smile, blink, Reach and Full body. Compare portrait.png and smile.png with the references when using Blender without dialogue. Deliver the rigged character.glb with notices, viewer and packed character.blend when available. Explain likeness gaps, including estimated profile, hair, clothing and default height. Reuse all original photos and options with --recipe for a repeat or body adjustment. Use --identity only for a prepared portrait sheet.

## Wardrobe

Start with the [outfit design and fitting guide](wardrobe.md) for every new character or clothing edit. Derive the silhouette, coverage and materials from this game's camera, role and actions. Adapt a fitting cut or build original geometry. Use garment in Build or --garment for new flexible layers or rigid gear. The [Blender exporter](scripts/export_garment.py) writes these panels from a Garment collection. Recheck the actual game after each outfit or roster change.

Pick a cut from the character's job, setting and movement. For field gear consider ranger with an asymmetric leather shoulder guard, fitted sleeves and a diagonal harness. Reserve guild for an explicitly requested embroidered waistcoat. Do not recolor the same stock outfit across characters. If none fits, tailor the silhouette in Blender and retain weights. For a city worker use civic with a contrasting shoulder yoke and a role patch. For a traveller use rain with rubbed leather, a ribbed underlayer and zipped pockets. Let the silhouette, materials and local wear tell the story. Use original shapes and insignia. Keep faces unobstructed unless the brief asks for accessories.

In Build pass `"wardrobe":"rain"` to glitchless_human. On the CLI use `--wardrobe rain`. To control dyes and ease instead add `"wardrobe":{"preset":"ranger","outer":"#174b43","under":"#c2b598","trim":"#d8a85d","fit":"regular","wear":0.26}` to the actor recipe and omit the preset argument. Fit accepts close, regular or relaxed. Wear is 0 to 1. See examples/courier.json.

Keep the head, performance, camera, pose and light constant across options. Check the dialogue crop, front, back, stride, pickup and elbow. These skinned garments share the actor rig. Load both meshes in Three.js. Use the bundled importer in Unreal. Inspect extreme fits for clipping and measure rendering cost before crowd use.

## Cloth physics

For a moving outfit set cloth true in Build or add --cloth to a wardrobe export. For a trailing hem choose ranger or guild and add tails true or --tails. Both flags live inside wardrobe in recipe JSON. Use --no-cloth for the original short cut. Start with the job and season. Compare a stop, crosswind, turn, reach and landing. Look for exposed lining, wrist contact and a steady belt.

Open play.html for live Three.js simulation. For a custom controller import createCloth from cloth.mjs, bind once to the whole GLB scene with createCloth(THREE, gltf.scene), and update with seconds and a world wind velocity vector in m/s after blending. Reset after warping. Keep the actor at unit scale. Verify the GLB bake in index.html, Blender and Unreal. Use all cloth tracks from the same take. Regenerate from source motion for new clips. The bake cannot respond to new gusts in Unreal. Check the collision approximations on every body shape.

## Voice and acting

For multiple recordings, roster switches or follow-up lines use [performances and rig checks](performance.md). Bake all clips with action performances or the performances CLI, including reactions. Verify the rendered face, paired or separate iris mapping and an action for each actor. After changes run game_check with testMovement true in Build, then try the actual controls.

Reuse existing audio. Resolve an ElevenLabs MCP result to the saved MP3 on the agent host. Save a downloadable result locally first. Keep the same recipe and any identity folder. The MP3 alone works without a transcript, API key or second generation.

```sh
node bin/glitchless-human make --recipe examples/imani.json --audio "line.mp3" --web --blender --out Imani-01
```

When asked for a new ElevenLabs performance, use the existing MCP with model ID eleven_v4 if supported. Put directions such as [angry], [whispers], [laughs] or [voice breaking] at delivery changes. Keep the tagged script. If available save the original character alignment as timing.json. Pass `--tags timing.json` with the MP3 or `--tags script.txt` for estimated timing. Never guess that a file came from a particular model.

The kit estimates vocal delivery per phrase. Tags take priority. Check analysis.emotionTiming and ignoredTags. Listen for sarcasm and ambiguity. Use `--emotion sad` or another style from describe to override, or off for plain speech. Use `glitchless-human analyze --audio line.mp3` for timing alone. Edit dialogue.json to adjust a beat, then pass --dialogue with --audio. Otherwise new audio replaces old cues.

Use one clean speaker per take, 0.5 to 90 seconds. English works best. MP3 and 16-bit PCM WAV work offline. Other formats need FFmpeg. Use --gaze left or right for a partner. For two actors align their isolated tracks and tags on the same timeline. Pass --soundtrack mix.wav for shared playback.

## Movement and abilities

For adjustable gait, planted turns, braking and low hurdles in Three.js or Unreal, use $character-motion with this rig and its existing clips. Calibrate contacts in the final footwear.

For swords set sword true or --sword. Read [Sword combat and Build preview](sword.md) for editable grip paths and cross-engine checks. Keep ribbon effects separate from the weapon.

Use --locomotion --web for a playable third-person sample. Use --actions --web for locomotion and four game actions. Choose the smallest set the scene needs. Use motion.json for stride speeds, flight windows and event times. Test from rest, at speed and with spoken dialogue.

- For moving attacks use --actions --web or Build actions true and web true. Open play.html#blend. Hold Shift+W to run or A/D to strafe. Tap 1 for Arc or 2 for Pulse. Q changes facing mode. Keep a shared stride phase across Walk, Run, StrafeLeft and StrafeRight. Layer Arc or Pulse on c_spine0 and its children. Preserve the pelvis and feet while moving. Allow 300 ms at low speed before blending toward the planted pose so reversals keep their stride. Leave Jetpack and Dodge full-body. Compare feet with the overlay off during turns and recovery.
- For combos tap 1 repeatedly. Buffer one Arc tap and choose from five authored sword cuts in sword mode or five retimed sports captures otherwise when playback reaches events.chainAt. Score current actor-relative forward and side speeds against preferredVelocity, penalize the last two choices and crossfade over 260 ms. Try reversing direction after a tap. Compare the chosen takes with the same inputs in both engines. Imported clips need separate review before joining the set.
- For an Unreal 5.9 example run node unreal/create-sample.mjs Actor NewLab after generating Actor. Follow NewLab/README.md to build the editor target, import and play. Keep the in-place animations. For a game animation blueprint use the same spine branch over the movement pose.
- For a stylized attack preview Arc with the light trail and Pulse with the sci-fi burst. Trigger each visual once when time crosses its event. Stop trails and queued sounds on interruption.
- If the gesture looks stiff, review it at half speed with effects hidden. Stagger the torso, free arm, gaze and wrist curves. Avoid simultaneous holds and keep some movement through recovery. Read the selected clip’s ribbon from motion.json for the fading glow. Check the first replay with shaders ready.
- For Jetpack use ignite, lift, hover, descend and touchdown. It has a baked vertical path. For longer flight split takeoff, looping hover and landing. Apply vertical motion in one place if a controller drives altitude.
- Dodge is a short, planted evasion. For a hit reaction import a torso gesture and keep legs on their current locomotion clock. For a pickup use Reach or a custom take and align the prop to the hand at contact.
- For interactions, emotes, climbing or custom movement add --motion Wave=wave.fbx or use a local Mixamo, Meshy or motion-capture BVH, FBX or GLB export. Use #Action for an exact take. Get permission before uploads or charges. Keep input motion files for rebuilds.
- Check jitter with the same camera at full and half speed. Match Walk phase .19 to Run phase 0. Choose Jump from standing and Leap in motion. Avoid applying both --travel and controller travel. Three.js draws sample effects separately. Rebuild them from the event markers in other engines.

## Fit and verify

- Choose examples/imani.json for teal leathers and a buzz cut or examples/pilot.json for Ren with a crop and beard. Set height in cm. Shape jaw, cheeks, noseWidth, noseDepth and lips from -1 to 1.
- For a prepared face sheet use --identity DIRECTORY with portrait.png and landmarks.json following looks/imani and the README. Keep the source folder.
- Omit --audio for a silent rig. Use a new output directory. Use --blender for close-ups with Blender 5.3 on PATH or GLITCHLESS_BLENDER. Omit for quick previews. Keep character.glb, recipe.json and notices together.

Open index.html locally and press Play audio. Inspect both profiles, eyelids, lip contact and reactions. Keep dialogue.wav on the Dialogue clock. In Three.js use GLTFLoader and AnimationMixer. For Unreal 5.9 request unreal true with make or pass --unreal. Use the emitted unreal/import_character.py for layered wardrobe. Follow [Speech and Unreal](performance.md) to record gameplay poses and check the import. Verify 127 joints (255 with cloth), clips, morphs and materials after reopening. Capture in the actual engine. Report visible defects and triangle count. Build lower detail variants for crowds.
