/** Product finishes. The page chrome stays the same; a school picks the accent. */
export const ACCENTS = Object.freeze({
  blue: {
    label: 'Blue',
    light: { accent: '#0071e3', hover: '#0077ed', on: '#ffffff', link: '#0066cc' },
    dark: { accent: '#2997ff', hover: '#57acff', on: '#ffffff', link: '#2997ff' },
  },
  graphite: {
    label: 'Graphite',
    light: { accent: '#1d1d1f', hover: '#333336', on: '#f5f5f7', link: '#1d1d1f' },
    dark: { accent: '#f5f5f7', hover: '#ffffff', on: '#1d1d1f', link: '#f5f5f7' },
  },
  silver: {
    label: 'Silver',
    light: { accent: '#6e6e73', hover: '#545458', on: '#ffffff', link: '#424245' },
    dark: { accent: '#a1a1a6', hover: '#d2d2d7', on: '#1d1d1f', link: '#a1a1a6' },
  },
  gold: {
    label: 'Gold',
    light: { accent: '#8c6a2f', hover: '#73561f', on: '#ffffff', link: '#8c6a2f' },
    dark: { accent: '#f5c16c', hover: '#ffd58a', on: '#1d1d1f', link: '#f5c16c' },
  },
  green: {
    label: 'Green',
    light: { accent: '#1b7f3a', hover: '#166832', on: '#ffffff', link: '#1b7f3a' },
    dark: { accent: '#30d158', hover: '#5ee07a', on: '#1d1d1f', link: '#30d158' },
  },
  teal: {
    label: 'Teal',
    light: { accent: '#0a6e74', hover: '#085a5f', on: '#ffffff', link: '#0a6e74' },
    dark: { accent: '#40c8e0', hover: '#6ad6e8', on: '#1d1d1f', link: '#40c8e0' },
  },
  pink: {
    label: 'Pink',
    light: { accent: '#c2255c', hover: '#a61e4e', on: '#ffffff', link: '#c2255c' },
    dark: { accent: '#ff375f', hover: '#ff6b88', on: '#1d1d1f', link: '#ff375f' },
  },
  purple: {
    label: 'Purple',
    light: { accent: '#6e4bd2', hover: '#5c3db8', on: '#ffffff', link: '#6e4bd2' },
    dark: { accent: '#bf5af2', hover: '#d08cff', on: '#1d1d1f', link: '#bf5af2' },
  },
  orange: {
    label: 'Orange',
    light: { accent: '#c74600', hover: '#a83b00', on: '#ffffff', link: '#c74600' },
    dark: { accent: '#ff9f0a', hover: '#ffb340', on: '#1d1d1f', link: '#ff9f0a' },
  },
  red: {
    label: 'Red',
    light: { accent: '#d70015', hover: '#b80012', on: '#ffffff', link: '#d70015' },
    dark: { accent: '#ff453a', hover: '#ff6961', on: '#1d1d1f', link: '#ff453a' },
  },
});

export const ACCENT_IDS = Object.freeze(Object.keys(ACCENTS));
