---
name: crew-theme
description: Make or remix a switchable Glitchless Build crew theme for a creator’s stream, including pixel mascots, desk chatter and Cook or Swarm celebrations. Use for crew cosmetics, separate from game art and chat backgrounds.
---

# Crew themes

Make a preview in the conversation. Keep the creator’s language, catchphrases and mascot cues. If they gave only a vibe, invent a cohesive original crew. Treat a quoted launch phrase as copy. This task needs no helpers, game edits, external services, settings changes, files or paid generation. When asked only for help choosing an existing theme, point to Game design → Settings → Crew themes.

Return one complete JSON object in a fenced code block labeled `glitchless-crew-theme`. Build shows a local preview. The creator decides whether to save it and whether to share it with OBS. Never claim to have activated it. When revising, keep the parts they liked and return the whole object again.

Example shape (replace the theme and draw the requested character):

```glitchless-crew-theme
{
  "name": "Honey Shift",
  "tag": "BUZZ",
  "accent": "#ffda65",
  "effect": "bounce",
  "calls": {"cook":"Time for honey!","swarm":"Hive assemble!","play":"Flight test!","chat":"Hive mind!"},
  "lines": {
    "lead":["Getting buzzy","Sweet work!"],
    "builder":["Stacking cells","Comb complete!"],
    "artist":["Mixing nectar","Golden glow!"]
  },
  "mascot": {
    "colors":["#281d36","#ffd34c","#fffbdb","#85e9ff"],
    "rows":[".11..11.",".411114.","14222241","12122121","12233221",".111111.",".122221.","..1111.."]
  }
}
```

Use only these fields. Give a short name (32 characters max), bright contrasting #RRGGBB accent and one effect (rush, warp, bounce or quiet). Optional tag names the lead at the desk (8 characters max). Calls require cook and swarm, with optional chat, play, start and done. Lines require lead and may include builder, artist, gameplay, writer and references. Give each exactly two short phrases in order, working then finished. Missing roles use lead. Aim for distinct lines across roles. Calls and phrases each allow up to 24 characters. Use short public words, spaces and simple punctuation. Never use private messages, links, paths, account details or code.

For original bots draw a recognizable square pixel silhouette. Each row has one character per cell. Use the same number of rows and columns from 8 through 16. Dots are transparent. Digits 1 through 8 index the 2–8 hex colors starting at 1. Optional working and done arrays beside rows use the same size, palette and feet position. Change a paw, face or accessory to make motion readable. Check row lengths, indices and pose alignment. Omit mascot to keep the original bots. No image URLs, scripts, CSS or markup.
