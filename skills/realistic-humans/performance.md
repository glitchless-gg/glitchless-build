# Give every line a performance

## Reuse the recordings

Use the existing MP3 or WAV for every line including short reactions. Keep exact take IDs and sidecars. Generate a character once using action make with audio and automatic emotion so the jaw, eye joints and speech morphs are present. For multiple recordings bake a bank separately. One animated intro only proves that intro works.

Write a JSON manifest under the game folder. Paths are relative to its directory. Put the audio and tags inside it or a subdirectory. Keep 1–128 recordings and at most 600 seconds per bank. Use one speaker per recording. Example input and Build call follow.

```json
{
  "clips": {
    "intro": { "file": "intro.mp3", "tags": "intro.tags.json" },
    "reply": {
      "file": "reply.wav",
      "mood": "smug",
      "words": [{ "text": "[scoffs]", "start": 0.05, "end": 0.4 }]
    }
  }
}
```

```json
{ "action": "performances", "source": "audio/lines.json", "out": "Acting" }
```

Standalone use glitchless-human performances --source audio/lines.json --out Acting. The output folder must be new. A sibling name.tags.json, name.mp3.tags.json or name.tags.txt is discovered automatically. Prefer the original tagged alignment. When absent, supply a mood and timed bracket cues in words when available. Local voice analysis estimates the rest. Check analysis.json for per-line timing, ignored tags and audio hashes. Keep it private. Rebuild after changing recordings. Compare every playable ID and duration against the bank at load time. Resolve missing lines before shipping.

## Three.js

Ship lines.mjs, speech-layer.mjs, the recordings and the character assets with their notices. Import the default export from lines.mjs as lines. Use one layer per actor. In the frame loop restore previous procedural changes, reset additive bones and facial weights to their clean base, sample the body mixer, then call speak with seconds since this audio started. Apply the pose layer and gameplay IK last. Stop sampling on cancellation. Drive the clock from actual playback including pause and seek. Avoid playing the baked Dialogue clip on top of the bank.

```js
import lines from "./lines.mjs";
import { createSpeechLayer } from "./speech-layer.mjs";
import { observeActor } from "./cast-check.mjs";

const speak = createSpeechLayer(model, lines);
const observe = observeActor(model, "l_uparm", "Space");
// Once per frame, after the clean body pose has been sampled
const talking = active && speak(lineId, playbackSeconds);
pose.apply();
applyGameplayIK();
observe(talking, inAction);
```

Use the real pose layer signature and action state from the game. On each roster change create the observer on the newly active model in its base pose. Use a joint that actually moves and the game's start key. cast-check.mjs is for local checks. A game that starts speech and an action with one key can opt in to game_check with testMovement true. Check for jaw, both eyes, lip morph and limb movement. A moving skeleton alone cannot prove lip sync or good looks. For another control scheme exercise the actual controls directly. Verify the opener, another line, a blink, action, interruption and restart for each character, with sound muted in the test browser. Review the rendered frames for clipping or a frozen mouth.

For the kit's centred, shared Eyes atlas use installPortrait on its opaque textured material with part 'paired' and a live lidClosure callback. Use 'skin' on Skin. Derive eyeHeight from the bind pose. For separate Humanoit eyes use 'left' and 'right'. Inspect UVs first and skip this shader on unrelated layouts. Check dim light, catchlights, pupils and a closed blink. Keep the existing gaze and skinning. Never brighten irises independently to compensate for an underlit face.

## Unreal

Use make with unreal true or --unreal. Follow unrealKit.instructions in the output. Import the full GLB with the supplied Unreal 5.9 script. Use one fresh content folder per actor. Keep the original rig, clothes and props in the same bind space.

For one recording play Dialogue and dialogue.wav together. For a layered game performance, import recordTake from unreal/record-take.mjs. Sample the original rig after locomotion, speech, blinks, gaze and final IK on a fixed clock, including the end key. Save take.finish() to a fresh GLB. Use the original audio clock and matching take. Record changing prop pivots separately or use sockets for fixed attachments. Keep live actions independent for player control.

Reopen the imported sequence. Check the jaw and eye joints and compare active face curves to source samples. Unused zero curves can be stripped. Avoid driving the same morph twice. Check every wardrobe slot and both hands at full extension. Wait for shaders, then review close and gameplay cameras, the start frame, a blink, spoken consonants, impact and recovery. A silent offscreen capture can use the same sound mixed back at the corresponding frame. Disclose that step.
