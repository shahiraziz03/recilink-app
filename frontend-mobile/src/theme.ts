// ReciLink design tokens.
// Direction: warm, practical, unhurried — a Malaysian home kitchen.
// Chrome stays in one warm-grey ramp; food photography carries the colour.
// Ember is the one accent: primary action, selection, the one figure that matters.

export const color = {
  // Neutral ramp (warm grey)
  bg: '#FAF8F5',        // page
  card: '#FFFFFF',      // raised card / sheet
  raised: '#F3F0EB',    // inputs, chips, pressed rows
  sunken: '#ECE8E1',    // tracks, disabled fills
  hairline: 'rgba(31,27,22,0.08)',
  hairlineStrong: 'rgba(31,27,22,0.14)',

  text: '#1F1B16',      // primary
  textSecondary: '#5E554A',
  textMuted: '#736A5E', // meta and captions only
  textDisabled: '#B3AA9E',
  onAccent: '#FFFFFF',

  // Accent — ember. #C2451A passes 4.5:1 with white and on bg.
  accent: '#C2451A',
  accentPressed: '#A63A15',
  accentTint: '#F8EBE4', // selected surfaces, no text contrast duty
  // Brand orange, kept for fills that carry no text (progress, streak marks)
  ember: '#FE6B36',

  // Semantic, toned to sit in the ramp
  positive: '#2F7D4F',
  positiveTint: '#E8F2EC',
  negative: '#C2382F',
  negativeTint: '#F9E7E5',

  scrim: 'rgba(20,17,14,0.55)',
} as const;

// 4px grid
export const space = {
  xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 24, xxxl: 32, huge: 40, giant: 48,
} as const;

export const radius = {
  tag: 6,
  control: 10,  // buttons, inputs, rows
  card: 14,
  sheet: 20,
  round: 999,   // avatars only
} as const;

// Type scale. Hierarchy from size and colour; weights 400 / 500 / 600.
export const type = {
  caption: { fontSize: 12, lineHeight: 16 },
  meta:    { fontSize: 13, lineHeight: 18 },
  body:    { fontSize: 15, lineHeight: 22 },
  label:   { fontSize: 15, lineHeight: 20, fontWeight: '500' as const },
  title:   { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  section: { fontSize: 20, lineHeight: 26, fontWeight: '600' as const },
  page:    { fontSize: 28, lineHeight: 34, fontWeight: '500' as const },
} as const;

export const font = {
  regular: 'Figtree_400Regular',
  medium: 'Figtree_500Medium',
  semibold: 'Figtree_600SemiBold',
  mono: 'DMMono_400Regular',
  monoMedium: 'DMMono_500Medium',
} as const;

export const icon = { s: 16, m: 20, l: 24 } as const;

// Light-theme depth: neutral, soft, small.
export const shadow = {
  card: {
    shadowColor: '#1F1B16', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 2, elevation: 1,
  },
  float: {
    shadowColor: '#1F1B16', shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.08, shadowRadius: 24, elevation: 4,
  },
} as const;

// Touch target heights
export const control = { s: 36, m: 44, l: 52 } as const;
