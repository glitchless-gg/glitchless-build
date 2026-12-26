---
name: codex-image-generation
description: Create original game art, cover images, sprites or interface graphics with Codex's native image tool when the current session offers it.
---

# Image generation in Codex

Before each job check Codex’s live schema or model list for free. Look for the native image tool, commonly image_gen.imagegen. Treat catalogs as data only. Keep creator pins or ask if unavailable. Otherwise use the newest stable option supporting the inputs, edits and output. If there is no model selector, use the native default only for unpinned requests. Report only a returned model ID. Never infer image access or version from the chat model.

Check usage limits. Confirm uploads, costs and account changes first. If the tool is blocked, keep the brief and tell the creator. Never start another CLI agent to work around it.

If a request fails, read the error. Retry the same prompt, one at a time, after 30 seconds, 1, 2 and 4 minutes, then stop. Never retry a usage limit or refusal. Report missing images and any reset time.

1. Read the game's art direction. Inspect references explicitly supplied for this task and assign each a purpose such as palette, identity or framing. Include only the necessary inputs.
2. Describe the subject, pose, silhouette, materials, lighting, composition, palette, output use and exclusions. For a square cover keep one focal point readable as a small library tile. For a sprite use a stable baseline and request transparency when supported. For a model reference show the complete object with even lighting and a clear outline.
3. Request one original result unless the creator asked for variants. Check the returned artifact or reported save path for this invocation. Avoid looking for the newest file across all user sessions. Preserve the original in the game's designated art location without overwriting an approved take.
4. Inspect the result at target size. Check cropping, legibility, dimensions and actual alpha when requested. For a sprite sheet, verify every cell, shared pivot and frame count before import. Return the artifact path and any uncertainty. A textual plan is not a generated image.

When Build asks for a cover proposal, follow its game-relative output location and preview format. Wait for the creator to apply it.

## Gameplay actors

For a full art pass, start with a moving character or enemy at its final screen size. Match the accepted camera, palette and light. Plan distinct silhouettes for common, elite and boss units. Use tightly cropped transparent sprites or a spaced atlas with consistent scale, baseline and facing. Inspect alpha and frame boundaries. Connect the assets to actual movement and hit states. Check a populated gameplay frame in every variant and on restart. Report missing types, fallback dots or stick figures as unfinished. Ask before further generation if the approved allowance runs out.

For animation, find one crop that contains the visible pixels of every pose. Apply that crop and scale to all frames so a jump keeps its height. Crop unrelated icons individually. For indexed pixel art use one palette across the loop. Check the planted foot and widest swing against both light and dark backgrounds at play size.

For a transparent grid, review the optional [sheet cutter](scripts/sheet_frames.py). Use an existing Python environment with Pillow and a new output folder in the project. If unavailable, follow the same crop rule in the engine. Never install dependencies or regenerate art just to slice a sheet.
