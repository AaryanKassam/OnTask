// The OnTask look: square corners, hairline rules, one green, one orange. The
// target is the only round thing. Same values as extension/theme.css.

import { useColorScheme } from 'react-native';
import { Easing } from 'react-native-reanimated';

const light = {
  paper: '#f4f5f2',
  surface: '#fbfcfa',
  ink: '#17201b',
  muted: '#58625c',
  line: '#d6dcd6',
  lineStrong: '#97a19a',
  accent: '#1f5c42',
  accentPressed: '#184a35',
  accentInk: '#1f5c42', // the accent as text
  onAccent: '#f7faf7',
  track: '#d3ded7',
  off: '#b4410c',
};
const dark: typeof light = {
  paper: '#151917',
  surface: '#1c211e',
  ink: '#edf0ec',
  muted: '#a3ada6',
  line: '#303833',
  lineStrong: '#5d6a62',
  accent: '#2a7d58',
  accentPressed: '#23694a',
  accentInk: '#5fcf98',
  onAccent: '#f7faf7',
  track: '#2b3a32',
  off: '#f0803c',
};
export type Colors = typeof light;

export const useColors = (): Colors => (useColorScheme() === 'dark' ? dark : light);

// A locked phone is green edge to edge, in light and dark, so its state can be
// read from across the desk. The same names, on green.
export const locked: Colors = {
  ...light,
  paper: '#1a4d37',
  surface: '#1f5c42',
  ink: '#f7faf7',
  muted: '#b9d0c4',
  line: '#326a50',
  lineStrong: '#6f9c86',
  accent: '#f4f5f2',
  accentPressed: '#dfe6e1',
  accentInk: '#f7faf7',
  onAccent: '#17402e',
  track: '#2c6349',
  off: '#f2a272',
};

export const font = {
  regular: 'SchibstedGrotesk_400Regular',
  medium: 'SchibstedGrotesk_500Medium',
  bold: 'SchibstedGrotesk_700Bold',
};

export const type = {
  small: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 23 },
  strong: { fontFamily: font.bold, fontSize: 16, lineHeight: 23 },
  heading: { fontFamily: font.bold, fontSize: 26, lineHeight: 31, letterSpacing: -0.4 },
  time: { fontFamily: font.bold, fontSize: 76, lineHeight: 80, letterSpacing: -2 },
} as const;

export const space = { xs: 4, s: 8, m: 16, l: 24, xl: 40 } as const;
export const radius = 3;
export const gutter = 20;

export const motion = {
  quick: { duration: 140, easing: Easing.bezier(0.2, 0.7, 0.2, 1) },
  settle: { duration: 420, easing: Easing.bezier(0.2, 0.7, 0.2, 1) },
  stagger: 70,
};
