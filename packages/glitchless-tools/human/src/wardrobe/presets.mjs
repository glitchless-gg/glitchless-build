// A pattern selects the cut and material construction. Dye, ease and wear
// can change without touching identity, speech or the animation list.
export const isSportswear = (outfit) => outfit?.preset === 'boxing' || outfit?.preset === 'athletic'
const presets = {
  ranger: { outer: '#245046', under: '#283336', trim: '#c0924b', fit: 'close', wear: 0.34 },
  guild: { outer: '#581e32', under: '#e2cfac', trim: '#d6a555', fit: 'regular', wear: 0.26 },
  civic: { outer: '#193046', under: '#b4c6c9', trim: '#5de0d2', fit: 'close', wear: 0.045 },
  boxing: {
    neckDrop: 16.8,
    strapWidth: 5.9,
    shortsLength: 39,
    stripe: 'chevron',
    outer: '#941e29',
    under: '#251a21',
    trim: '#f2d89e',
    fit: 'regular',
    wear: 0.24,
  },
  athletic: {
    neckDrop: 10.5,
    strapWidth: 9.9,
    shortsLength: 31,
    stripe: 'twin',
    outer: '#154652',
    under: '#0b202d',
    trim: '#85d5d0',
    fit: 'close',
    wear: 0.14,
  },
  rain: { outer: '#683621', under: '#302f2f', trim: '#c5ae88', fit: 'regular', wear: 0.72 },
}
export const wardrobePresets = Object.keys(presets)
export function wardrobe(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    typeof value.preset !== 'string' ||
    !Object.hasOwn(presets, value.preset)
  )
    throw Error('Choose a wardrobe preset from ' + wardrobePresets.join(', ') + '.')
  const settings = { preset: value.preset, ...presets[value.preset], cloth: false, tails: false }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(settings, key)) throw Error('Unknown wardrobe field: ' + key)
    settings[key] = value[key]
  }
  for (const key of ['outer', 'under', 'trim']) {
    if (typeof settings[key] !== 'string' || !/^#[\da-f]{6}$/i.test(settings[key]))
      throw Error('Use #RRGGBB for wardrobe.' + key)
  }
  if (!['close', 'regular', 'relaxed'].includes(settings.fit))
    throw Error('Choose close, regular or relaxed for wardrobe.fit.')
  if (!Number.isFinite(settings.wear) || settings.wear < 0 || settings.wear > 1)
    throw Error('Use wardrobe.wear between 0 and 1.')
  for (const flag of ['cloth', 'tails'])
    if (typeof settings[flag] !== 'boolean') throw Error('Use true or false for wardrobe.' + flag)
  if (isSportswear(settings)) {
    for (const [key, lo, hi] of [
      ['neckDrop', 9, 19],
      ['strapWidth', 4, 11],
      ['shortsLength', 22, 48],
    ]) {
      if (!Number.isFinite(settings[key]) || settings[key] < lo || settings[key] > hi)
        throw Error('Use wardrobe.' + key + ' between ' + lo + ' and ' + hi + ' cm.')
    }
    if (!['plain', 'chevron', 'twin'].includes(settings.stripe))
      throw Error('Choose plain, chevron or twin for wardrobe.stripe.')
  }
  if (isSportswear(settings) && settings.cloth)
    throw Error('Boxing and athletic wardrobe use fitted skinning. Omit cloth and tails.')
  if (settings.tails && (!['ranger', 'guild'].includes(value.preset) || !settings.cloth))
    throw Error('Use wardrobe.tails with ranger or guild and cloth enabled.')
  return settings
}
export function palette({ preset, outer, under, trim }) {
  const ranger = preset === 'ranger',
    guild = preset === 'guild',
    civic = preset === 'civic',
    rain = preset === 'rain'
  const shell = [outer, rain ? 0.64 : civic ? 0.83 : 0.92, 0, rain ? 'hide' : 'twill']
  const shirt = [under, 0.94, 0, rain ? 'rib' : 'twill']
  return {
    Linen: civic ? shell : shirt,
    Sleeves: guild ? shirt : shell,
    Outer: shell,
    Binding: ranger
      ? ['#182a29', 0.68, 0, 'hide']
      : rain
        ? [outer, 0.49, 0, 'hide']
        : [civic ? '#112435' : '#351522', 0.76, 0, 'twill'],
    Facing: rain ? [outer, 0.64, 0, 'hide'] : civic ? shirt : ['#31232b', 0.63, 0, 'hide'],
    Stitch: [trim, 0.66, guild ? 0.26 : 0],
    Brass: [trim, 0.34, civic ? 0.15 : 0.73],
    Band: [
      ranger ? '#613b28' : guild ? '#38211d' : civic ? '#101c26' : '#291e1a',
      0.65,
      0,
      civic ? 'twill' : 'hide',
    ],
    Sole: ['#181512', 0.82],
    Boots: [civic ? '#1b2835' : guild ? '#482e24' : '#302520', 0.64, 0, 'hide'],
    Trousers: [guild ? '#35262a' : civic ? '#172532' : '#272b30', 0.92, 0, 'twill'],
    Curls: ['#231914', 0.78],
    Locks: ['#362118', 0.75],
    Honey: ['#583723', 0.85],
  }
}
