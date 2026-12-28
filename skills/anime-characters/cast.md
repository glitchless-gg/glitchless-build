# Cast an anime character that reads in the game

Use this before writing a recipe. It covers the choices that most often need a second build.

## Start from the silhouette

Pick the build first. Sculpt is the Anime build. PS2 is faceted and dark. Chibi suits small sprites and mobile. Choose a template close to the brief, then change hair length, outfit shape and shoulder width before colors. Limit the outfit to two or three dominant colors with one bright accent. Repeat the accent on the shoes or trim so it reads from behind, since players mostly see the back.

For an older or heavier character use the Muscular sculpt preset, raise jaw and shoulders, lower eyeSize to about -38 and browHeight to about -36, and add facialHair. Faces still read young, so carry age with grey hair, a beard and a scar. The medium and full beards look ribbed up close.

## Hair

Hair takes only the color names listed by options. A hex value is refused. The names are bright. Cool Gray looks blue and Warm Gray looks pink, so use Neutral Gray or White for grey hair. For any other color build once, run inspect on character.vrm and find the material whose name contains `_Hair_00_HAIR`. Use its index as a tints key, such as `"tints":{"22":"#22a7a4"}` on the mika template. The index differs between templates, and a wrong one recolors clothes, so read it for each character. Set browColor to match.

For short or tied male cuts use AllHair-caesar, AllHair-quiff, AllHair-ivy, AllHair-neat, AllHair-curtains, AllHair-tempest (windswept spikes) or AllHair-ronin (high ponytail). AllHair-afro-short and AllHair-high-short are sculpted coils.

## Hats

Set hat to ranger, beret, officer, witch, sun, cap or beanie, and none to remove it. Hair tucks under it and returns when it goes. Recolor with hatColors, such as `{"hat":"cap","hatColors":{"primary":"#22557a"}}`, using primary, secondary and tertiary. A new hat resets those colors. Animal ears poke through hats, so use one or the other.

## Clothes

Pieces returns 12 results at a time. Follow next with offset, or narrow with slot, body and query. Labels describe style, not length, so look at a render before relying on one.

- Tops-Polo, Tops-Oxford, Tops-Henley and Tops-Combat are plain modern shirts. Each has primary, secondary and tertiary dye keys, such as `Tops-Polo.0.primary`.
- Tops-147 Neon crop jacket and Tops-155 Feather mantle leave a see-through gap in both arms. Do not use them. The other tops and dresses were checked and keep whole arms.
- Tall boots under wide trousers and a cape under long loose hair are the pairs most likely to cut through each other. Check them from the side and while running.

## Idle

The default idle holds the arms out to clear wide sleeves, which looks stiff in fitted clothes. For those pass this motion. Use about 0.06 for a broad coat and keep the default for robes.

`{"version":1,"slots":{"idle":{"clip":"studio-228","armSpread":0.03}}}`

## Tested example

```json
{
  "template": "mika",
  "name": "Rin",
  "tone": 9,
  "hair": "Aqua",
  "browColor": "#157a78",
  "eyeColor": "#e08a14",
  "shading": { "preset": "Hoyo" },
  "locks": { "AllHair": "AllHair-247" },
  "values": { "eyeSize": 12, "tilt": 16, "hairVolume": 10 },
  "wear": {
    "InnerBottom": "InnerBottom-001",
    "InnerTop": "InnerTop-002",
    "Tops": "Tops-150",
    "Bottoms": "Bottoms-142",
    "Shoes": "Shoes-137",
    "AccessoryArm": "AccessoryArm-101"
  },
  "tints": {
    "22": "#22a7a4",
    "Tops-150.0": "#ff7a1a",
    "Tops-150.1": "#2a2e3a",
    "Tops-150.2": "#ff7a1a",
    "Bottoms-142.0": "#2b2f3a",
    "Bottoms-142.4": "#2b2f3a",
    "Shoes-137.0.secondary": "#ff7a1a"
  }
}
```

## Look before you deliver

Capture index.html from the front, side and back plus the face. In play.html capture idle, a run, a jump and a strike. Rebuild into a new folder if any of these show.

- Skin or a gap shows where a sleeve, glove or boot should be.
- Hair, collar or cape cut through each other while running.
- The role in the brief is not obvious from behind at gameplay distance.
- Two members of a cast share a silhouette.

Each export is about 120 MB. Delete rejected ones. Report what you saw and any part of the brief the library could not match.

## Hybrid details for Three.js and Unreal 5.9

Start with the role, silhouette and materials. Pick the actual garment and hair from the catalog. Use a palette sampled from the outfit. Prefer `"hybrid":true` for a featured native Anime character. This adds iris highlights in the chosen eye color, face shading fitted to the eyes and head, hair highlights and cloth shading. It adds no geometry by default. Omit hybrid or use false for the original look, imports, Chibi, PS2 or a cheaper crowd variant.

Use the optional object instead of true when the design calls for physical details. Put hybrid beside recipe or source on make, or beside out on live save. It is an export option. The editor only shows the base. The headless path needs neither a browser nor any extra service.

```json
{
  "action": "make",
  "recipe": { "template": "lumi", "name": "Aster" },
  "hybrid": {
    "ornament": "star",
    "accent": "#45bfaf",
    "trim": "#ffe594",
    "fabric": "#105444",
    "panels": "auto",
    "coverage": "garment",
    "cloth": "flow",
    "selfCollision": true
  },
  "out": "Aster"
}
```

- Choose ornament `none` by default, `star` or `blossom`. The pins follow the head and the pendant swings during movement. Check the side view against bangs, hats and ears. Remove the ornament on a crowded silhouette.
- Choose panels `off` by default. Use `auto` for optional embroidered side panels on a compatible skirt with continuous coverage. Inspect `hybrid.skipped` in the result. Use `required` to fail the export when fitting is impossible. Never add a skirt to trousers. Panels inherit garment bone weights.
- Choose cloth by material. Fitted panels default to `flow` for light cloth. Use `structured` for heavier fabric, smaller excursions or crowded layers. Use `off` to keep only skin weights for a stiff costume, a crowd or a comparison. Cloth alone never adds geometry or selects a garment. Use `"hybrid":{"cloth":"flow","coverage":"garment"}` when the base outfit needs movement without added embroidery.
- Fresh cloth exports separate folds and layered hems by default. Use `"selfCollision":false` inside hybrid to keep garment motion and blade contact at lower cost. Compare both on the target device before using this on a crowd. See [Checking cloth separation](handoff.md#checking-cloth-separation).
- For a featured fighter choose garment coverage. Asking for panels or a fabric mode enables that coverage by default. Plain hybrid true stays shading only. Read hybrid.layers for the selected sections and free vertex counts. An empty list means no underlying sections fitted. Use coverage panels to simulate just the added embroidery. Inspect sleeves in guard and overhead strikes, then use a low follow-through that actually reaches the hem. See [Live garment physics](handoff.md#live-garment-physics) for weapon fitting and comparison controls.
- Run, jump, land, turn sharply and slash in the final outfit. Check the waist stays attached and the hem clears the knees. Long underlayers, hands and blades can intersect. Try a firmer mode or refit the silhouette before accepting it. Check for intersections even if contact counts are positive.
- Use six-digit hex strings for trim, accent and fabric. A modern fighter might use shading alone. A ceremonial outfit might warrant panels, a hairpiece or both. If the requested detail is different, build it for that character with the appropriate joint or garment weights. Avoid substituting a stock motif.
- The CLI accepts `--hybrid true` or `--hybrid '{"ornament":"blossom","panels":"required"}'`. Save the chosen options with the game recipe. Reapply them on fresh exports. The fitted measurements in character.json are generated, not input options.

Review index.html at face and full length, then play.html and the game through preview.mjs. The VRM stays unchanged. Use the generated players to see the finish. In Unreal the matching geometry and material slots are baked into UE/SourceArt and imported by the normal launcher. Compare the same lighting, camera and poses. Check a blink, turn, jump and raised-arm attack in both engines. Look for missing pupils, floating trim, clipping and sleeve contact. Retune preserves the look. For a new look make a fresh folder to avoid stale imported assets. Profile one actor at a time on target hardware before choosing crowd settings.
