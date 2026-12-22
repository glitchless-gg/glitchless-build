# Cast a character that reads in the game

Use this for every character made without photos. The settings below were rendered in the emitted viewer. Start from the closest row and adjust to the brief.

## Set the body first

The default body is heavyset. With only a height, every actor comes out broad with a thick waist, and women read as men at gameplay distance. Always write a body block. Height is in cm and the rest run from -100 to 100.

| Build           | body                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Lean woman      | `{"height":171,"frame":-65,"fullness":-60,"shoulders":-35,"chest":-15,"waist":-55,"hips":30,"bust":15,"neckWidth":-35,"legLength":15}` |
| Lean man        | `{"height":182,"frame":-25,"fullness":-65,"shoulders":15,"muscle":10,"waist":-45,"neckWidth":-10,"legLength":12}`                      |
| Heroic man      | `{"height":186,"frame":5,"fullness":-60,"shoulders":45,"chest":20,"muscle":45,"waist":-50,"hips":-15,"neckWidth":10,"legLength":12}`   |
| Heavy or stocky | Start from the default and raise frame, shoulders and neckWidth.                                                                       |

Fullness and frame change the silhouette most. Keep waist above -60 in boxing and athletic cuts. Lower values pinch into a wasp waist there. Give a cast different heights, shoulder widths and leg lengths, not only different colors.

## Pick a face, then a skin tone

| look  | Reads as                                    | Own skin  |
| ----- | ------------------------------------------- | --------- |
| imani | Woman, strong cheekbones, freckles          | `#995333` |
| ren   | Man, straight brows, short beard in the map | `#bc835e` |
| mack  | Man, broad nose, heavier jaw, moustache     | `#885137` |
| sport | Plain painted face. Use for distant extras. | `#b97752` |

imani is the only female face and no face reads as over about 40. Say so when a brief needs an older character, or work from photos. Leave skin out to keep the face's own tone, which looks best up close. Any other tone is remapped with its hue kept. The further it moves, the flatter the face, so check cheeks and lips. The beard on ren and mack is part of the face, so they do not suit women. A look of custom needs --identity with a portrait and landmarks.

Shape with features from -1 to 1. A jaw near -0.5 softens a face and 0.5 squares it. Vary noseWidth, noseDepth, cheeks and lips so that two actors with one look are not twins.

## Hair

- crop is the most convincing cut up close. buzz is clean. shaved leaves a patchy scalp shadow at the temples.
- layers is the only long cut. Set drop for length. 0.5 ends at the jaw, 0.9 is the default and 1.7 reaches the collar. Set sweep to -1 or 1 for the side of the part. Set tips to a slightly lighter color than hair to break up a flat helmet of one tone.
- The hairline painted on the face shows a little under the part of layers. Hair close to that dark brown hides it. Blond, red or grey makes it obvious, so prefer crop for those.
- crop takes any color, but brows, beard and hairline stay dark on every face, so grey or blond reads as dyed.
- Dark and mid browns hold up best. Bright light on the crown of layers can blow out to white. Lower the rim light before changing the dye.
- A ponytail, braid, curls or hair past the shoulders needs the visible editor and [Strand export](strand-hair.md), or a fitted garment piece. Say so instead of passing off layers as that style.

## Outfit

Without wardrobe the actor wears a racing suit. Cuts are ranger, guild, civic, rain, boxing and athletic. Coats follow a slim torso. Use fit close for a lean or athletic lead, regular for a normal coat and relaxed for loose layers. Set outer, under and trim to the game's palette. Add cloth true for moving hems and tails true on ranger or guild for a long coat. The stock cuts end at the hip otherwise, and none is a full-length coat. For another silhouette read [Fitting](wardrobe.md).

```json
{
  "name": "Sable",
  "look": "imani",
  "skin": "#c08a63",
  "hair": "#3a2417",
  "tips": "#5a3a24",
  "cut": "layers",
  "drop": 1.7,
  "stubble": 0,
  "features": { "jaw": -0.45, "cheeks": 0.25, "lips": 0.3 },
  "body": {
    "height": 171,
    "frame": -65,
    "fullness": -60,
    "shoulders": -35,
    "chest": -15,
    "waist": -55,
    "hips": 30,
    "bust": 15,
    "neckWidth": -35,
    "legLength": 15
  },
  "wardrobe": {
    "preset": "rain",
    "outer": "#4a3b2c",
    "under": "#23282b",
    "trim": "#b8894a",
    "fit": "close",
    "wear": 0.6
  }
}
```

## Look before you deliver

A finished command is not a finished character. Open index.html and capture Full body from the front, side and back, then Face from the front, three-quarter and profile. With locomotion or actions also capture a run, a turn and a strike in play.html. Look at the pictures. Change the recipe and rebuild into a new folder if any of these show.

- The body type, age or gender in the brief is not obvious when the full figure is about 200 pixels tall.
- The face, neck and hands are different tones, or the skin looks grey or green.
- The hair looks like a cap from the side or its color fights the brows.
- The outfit is the racing suit and the brief did not ask for one.
- Hands sink into the coat, or trim stretches away from a cuff or hem.
- Two members of a cast could be mistaken for each other in silhouette.

Two or three rebuilds are normal. A build takes seconds. Report what you saw and any part of the brief the kit could not match.

## Budget

These are hero assets. A wardrobe actor measures about 400,000 to 490,000 triangles, 16 materials and 40 to 70 MB, because the face map is a 4096 PNG and seams are real geometry. The racing suit is about 200,000 triangles and 3 materials. Plan for one to three on screen on desktop. For crowds, phones or a web game that must load fast, make a reduced copy in Blender. Stitch, Binding, Band and Brass hold about a quarter of the triangles and are the first to simplify. Shrink the 4096 map to 2048 or 1024 and convert textures to WebP or KTX2. Keep the skeleton, clips and Blink target, then compare both copies in motion. Delete rejected exports, since each web export is 80 to 200 MB.
