// The OnTask target, and the session it stands for: one ring per focus block,
// filled from the outside in. When a break opens the lock, the rings ease
// apart; when it closes, they draw shut one after another.

import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { motion, type Colors } from '@/lib/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface RingProps {
  r: number;
  width: number;
  size: number;
  part: number; // 0 to 1 filled
  color: string;
  track: string;
  order: number;
  spread: number;
}

function Ring({ r, width, size, part, color, track, order, spread }: RingProps) {
  const still = useReducedMotion();
  const filled = useSharedValue(still ? part : 0);
  const thin = useSharedValue(spread);
  useEffect(() => {
    filled.value = still ? part : withDelay(order * motion.stagger, withTiming(part, motion.settle));
  }, [part, still, order, filled]);
  useEffect(() => {
    thin.value = still ? spread : withDelay(order * motion.stagger, withTiming(spread, motion.settle));
  }, [spread, still, order, thin]);

  const around = 2 * Math.PI * r;
  const fill = useAnimatedProps(() => ({
    strokeDashoffset: around * (1 - filled.value),
    strokeWidth: width * (1 - 0.45 * thin.value),
  }));
  const base = useAnimatedProps(() => ({ strokeWidth: width * (1 - 0.45 * thin.value) }));
  const c = size / 2;
  return (
    <>
      <AnimatedCircle cx={c} cy={c} r={r} stroke={track} fill="none" strokeWidth={width} animatedProps={base} />
      <AnimatedCircle
        cx={c}
        cy={c}
        r={r}
        stroke={color}
        fill="none"
        strokeWidth={width}
        strokeDasharray={[around, around]}
        strokeDashoffset={around}
        opacity={part > 0 ? 1 : 0}
        transform={`rotate(-90 ${c} ${c})`}
        animatedProps={fill}
      />
    </>
  );
}

export function Target({
  size,
  rings,
  done,
  progress = 0,
  open = false,
  colors,
  label,
}: {
  size: number;
  rings: number;
  done: number; // whole rings filled
  progress?: number; // of the ring after those
  open?: boolean; // on a break
  colors: Colors;
  label?: string;
}) {
  const step = (size / 2) * (0.88 / rings);
  const width = step * 0.62;
  return (
    <View style={{ width: size, height: size }} accessible={!!label} accessibilityRole={label ? 'image' : undefined} accessibilityLabel={label}>
      <Svg width={size} height={size}>
        {Array.from({ length: rings }, (_, i) => (
          <Ring
            key={i}
            order={i}
            r={size / 2 - width / 2 - i * step}
            width={width}
            size={size}
            part={i < done ? 1 : i === done ? progress : 0}
            color={open && i === done ? colors.off : colors.accent}
            track={colors.track}
            spread={open ? 1 : 0}
          />
        ))}
      </Svg>
    </View>
  );
}

export function Logo({ size = 24, colors }: { size?: number; colors: Colors }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Circle cx={50} cy={50} r={41} strokeWidth={14} stroke={colors.accent} fill="none" />
      <Circle cx={50} cy={50} r={17} strokeWidth={12} stroke={colors.accent} fill="none" />
    </Svg>
  );
}
