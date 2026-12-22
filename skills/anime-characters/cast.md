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
