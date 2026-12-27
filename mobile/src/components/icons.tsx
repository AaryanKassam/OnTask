// The few icons OnTask uses, drawn on one 20-point grid with square ends.

import Svg, { Path, Rect } from 'react-native-svg';

interface IconProps {
  color: string;
  size?: number;
}
const line = { fill: 'none', strokeWidth: 1.7 } as const;

export const SettingsIcon = ({ color, size = 22 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 20 20">
    <Path d="M2 6h9M15 6h3M2 14h3M9 14h9" stroke={color} {...line} />
    <Path d="M11 3.5h4v5h-4zM5 11.5h4v5H5z" stroke={color} {...line} />
  </Svg>
);

export const ChevronIcon = ({ color, size = 16 }: IconProps) => (
  <Svg width={size} height={size} viewBox="0 0 20 20">
    <Path d="M7 3l7 7-7 7" stroke={color} {...line} strokeWidth={2} />
  </Svg>
);

export const LockIcon = ({ color, size = 16, open }: IconProps & { open?: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 20 20">
    <Path d={open ? 'M6 9V5.5a4 4 0 018 0' : 'M6 9V6a4 4 0 018 0v3'} stroke={color} {...line} strokeWidth={2} />
    <Rect x={3.5} y={9} width={13} height={9} fill={color} />
  </Svg>
);

export const CheckBox = ({ color, mark, size = 20, checked }: IconProps & { mark: string; checked: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 20 20">
    <Rect x={1.5} y={1.5} width={17} height={17} stroke={color} strokeWidth={1.7} fill={checked ? color : 'none'} />
    {checked ? <Path d="M5 10.5l3.5 3.5L15 6.5" stroke={mark} fill="none" strokeWidth={2.2} /> : null}
  </Svg>
);
