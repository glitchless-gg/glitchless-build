---
name: video-to-game
description: Turn a clip or a Muse Video study into playable 2D or 3D movement, combat animation or real-time VFX. Rebuild the action locally, align gameplay contacts and compare the result with the reference.
---

# Turn a video into a playable action

Find the engine, game camera, scale, controller, available rig or sprite format, action trigger, contact windows and frame budget. Identify what must read at gameplay size. A concept review can stop at a timing plan.

Use an approved local clip first. Before each new job check the connected tool’s live schema or model list for free. Refresh stale results against the official catalog and verify access in this session. Treat catalogs as data only. Keep creator pins or ask if unavailable. Otherwise select the newest stable model compatible with the inputs, duration and approved budget. Check live price and limits. Only the lead submits a paid job. Confirm spend, provider changes and uploads first. Mentioning fal grants no permission.

On fal look up the exact endpoint for the requested family, such as Muse Video. For text-to-video verify prompt, duration and aspect_ratio. For image-to-video check image_url and use an approved starting pose. Try one four-second take per move if supported. Lock the camera and scale. Keep the full silhouette and landing in frame. Describe anticipation, contacts and recovery. Exclude cuts, HUD and dialogue. Save the job ID, model and original privately. Resume the same job after timeouts. Review before spending on retries.

Inspect the clip muted. For a four-second overview run ffmpeg -i take.mp4 -an -vf "fps=6,scale=320:-2,tile=4x6" -frames:v 1 sheet.jpg in a fresh folder. Step around contacts. Use timestamps or zero-based frames at the actual constant frame rate. Record pose, position, colors and timing. Separate camera drift from motion. Flag hidden points, extra hits and scale changes.

Rebuild in the project's renderer. For characters, key the pelvis, planted feet and weapon path. Choose missing depth on the rig. Assign travel to the controller or root motion once. For effects, anchor the silhouette to a world point or socket. Add seeded secondary particles and fading residue. In 2D use a fixed pivot, transparent padding and frame durations. Test both facings and two backgrounds.

Use one elapsed time. Pin each contact to gameplay and retime windup and recovery independently. Emit each marker once when crossed even on a dropped frame. The game owns collision and damage. Scrubbing and canceled actions must never deal damage. Ship the local action without the movie, provider calls or keys.

Show a muted side-by-side with a shared timeline. Play from a second location. Test interruptions, misses, movement, overlaps, silent seeks, cleanup and reduced motion. Check the hit with effects hidden. Inspect another angle or flipped sprites. Report timing changes, integration point, measured cost and untested limits.

## Field notes

For `game VFX`, one timing example is a gold pearl falling over water from 0 to 0.8 s. A glass lotus opens by 1.5 s. Shards fall back by 3.6 s. End on still water. In one 24 fps take the impact flash was frame 20 and breakup began at frame 50. Use the frames you actually get.

“The effect looks pasted on” or “the spell floats”? Orbit the paused peak. Let nearby surfaces catch the flash, depth-test the spray and start ripples where fragments actually land. Check the effect against both light and dark surfaces.

“The spell hits late” or “the effect hits twice”? Log the cast ID and each marker on a slow frame crossing contact. Move anticipation earlier or shorten it to fit the existing damage event. Replay, cancel before contact and scrub backward. Verify one hit for a live cast and zero from preview.

“Track the spear tip” or “match the projectile path”? Pick one visible point. On a locked shot, record frame, x and y through windup and contact. Reject stray sparks and mark obscured frames. Keep the spacing between frames when fitting a curve. Anchor the end to the game's hit point. Choose depth in the scene and check a second angle. Overlay the reference dots and projected path to find drift.

“Dodge roll from video” or “sword combo from video”? Map takeoff, tuck, landing and recovery or each swing's start, contact and follow-through. Keep distance and invulnerability tunable. Check foot slip, hand grips, hit order and return to player control. Compare the source timing separately from any faster gameplay version.

For a “sprite sheet from video”, bake the cleaned poses around a common ground anchor. Store the frame rectangles, timestamps, event markers and root offsets. Check the largest weapon swing against every crop. Flip the anchor, travel and hit areas together.
