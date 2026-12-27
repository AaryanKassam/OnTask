// The parts every screen is made of. Colors come from the nearest <Tone>, so
// the same button works on paper and on the green of a locked phone.

import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buzz } from '@/lib/alerts';
import { font, gutter, motion, radius, space, type, useColors, type Colors } from '@/lib/theme';
import { ChevronIcon } from './icons';

const ToneContext = createContext<Colors | null>(null);
export function useTone(): Colors {
  const system = useColors();
  return useContext(ToneContext) ?? system;
}
export const Tone = ({ colors, children }: { colors: Colors; children: ReactNode }) => <ToneContext.Provider value={colors}>{children}</ToneContext.Provider>;

// A scrolling page. `footer` stays at the bottom, clear of the home indicator.
export function Page({ children, footer, modal }: { children: ReactNode; footer?: ReactNode; modal?: boolean }) {
  const t = useTone();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: gutter, paddingTop: modal ? space.l : insets.top + space.m, paddingBottom: footer ? space.l : insets.bottom + space.l }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {children}
      </ScrollView>
      {footer ? <View style={{ paddingHorizontal: gutter, paddingTop: space.m, paddingBottom: insets.bottom + space.m, borderTopWidth: StyleSheet.hairlineWidth, borderColor: t.line }}>{footer}</View> : null}
    </View>
  );
}

type Style = keyof typeof type;
export function Txt({ children, as = 'body', muted, color, style, ...rest }: { children: ReactNode; as?: Style; muted?: boolean; color?: string; style?: StyleProp<TextStyle>; numberOfLines?: number; adjustsFontSizeToFit?: boolean }) {
  const t = useTone();
  return (
    <Text accessibilityRole={as === 'heading' ? 'header' : undefined} maxFontSizeMultiplier={as === 'time' ? 1.1 : 1.6} style={[type[as], { color: color ?? (muted ? t.muted : t.ink) }, style]} {...rest}>
      {children}
    </Text>
  );
}

type Kind = 'primary' | 'secondary';
const HEIGHT = 52;

function look(t: Colors, kind: Kind, pressed: boolean): ViewStyle {
  return {
    minHeight: HEIGHT,
    paddingHorizontal: space.m,
    borderRadius: radius,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: kind === 'primary' ? (pressed ? t.accentPressed : t.accent) : 'transparent',
    borderWidth: kind === 'secondary' ? 1 : 0,
    borderColor: pressed ? t.ink : t.lineStrong,
    transform: [{ translateY: pressed ? 1 : 0 }],
  };
}

export function Button({ title, onPress, kind = 'primary', disabled, flex }: { title: string; onPress: () => void; kind?: Kind; disabled?: boolean; flex?: boolean }) {
  const t = useTone();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [look(t, kind, pressed), { flex: flex ? 1 : undefined, opacity: disabled ? 0.4 : 1 }]}>
      <Text style={[type.strong, { color: kind === 'primary' ? t.onAccent : t.ink }]} maxFontSizeMultiplier={1.4}>
        {title}
      </Text>
    </Pressable>
  );
}

// For things that shouldn't happen by reflex, like ending a session to open an
// app. It fills while held and lets go if released.
const HOLD_MS = 1200;
export function HoldButton({ title, onDone, flex }: { title: string; onDone: () => void; flex?: boolean }) {
  const t = useTone();
  const held = useSharedValue(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const release = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    cancelAnimation(held);
    held.value = withTiming(0, motion.quick);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const fill = useAnimatedStyle(() => ({ width: `${held.value * 100}%` }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint="Press and hold"
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={onDone} // holding is awkward with VoiceOver
      onPressIn={() => {
        buzz('tap');
        held.value = withTiming(1, { duration: HOLD_MS, easing: Easing.bezier(0.3, 0, 0.7, 1) });
        timer.current = setTimeout(() => {
          release();
          onDone();
        }, HOLD_MS);
      }}
      onPressOut={release}
      style={[look(t, 'secondary', false), { flex: flex ? 1 : undefined, overflow: 'hidden' }]}
    >
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: t.line }, fill]} />
      <Text style={[type.strong, { color: t.ink }]} maxFontSizeMultiplier={1.4}>
        {title}
      </Text>
    </Pressable>
  );
}

export function TextButton({ title, onPress }: { title: string; onPress: () => void }) {
  const t = useTone();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} hitSlop={12} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      <Text style={[type.body, { color: t.muted, textDecorationLine: 'underline' }]}>{title}</Text>
    </Pressable>
  );
}

export const Buttons = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', gap: space.s }}>{children}</View>;

// --- rows -------------------------------------------------------------------

export function Rows({ children, title }: { children: ReactNode; title?: string }) {
  const t = useTone();
  return (
    <View>
      {title ? (
        <Txt as="small" muted style={{ marginBottom: space.s }}>
          {title}
        </Txt>
      ) : null}
      <View style={{ borderTopWidth: 1, borderColor: t.line }}>{children}</View>
    </View>
  );
}

const row = (t: Colors): ViewStyle => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.m, minHeight: 56, paddingVertical: space.s, borderBottomWidth: 1, borderColor: t.line });

export function LinkRow({ label, value, onPress }: { label: string; value?: string; onPress: () => void }) {
  const t = useTone();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [row(t), { opacity: pressed ? 0.6 : 1 }]}>
      <Txt>{label}</Txt>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, flexShrink: 1 }}>
        {value ? (
          <Txt muted numberOfLines={1} style={{ flexShrink: 1 }}>
            {value}
          </Txt>
        ) : null}
        <ChevronIcon color={t.muted} />
      </View>
    </Pressable>
  );
}

// A square switch: a block that slides across.
export function SwitchRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  const t = useTone();
  const still = useReducedMotion();
  const at = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    at.value = still ? Number(value) : withTiming(Number(value), motion.quick);
  }, [value, still, at]);
  const block = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * 20 }] }));
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label} accessibilityHint={hint} onPress={() => onChange(!value)} style={row(t)}>
      <View style={{ flex: 1 }}>
        <Txt>{label}</Txt>
        {hint ? (
          <Txt as="small" muted>
            {hint}
          </Txt>
        ) : null}
      </View>
      <View style={{ width: 48, height: 28, borderRadius: radius, borderWidth: 1, borderColor: value ? t.accent : t.lineStrong, backgroundColor: value ? t.accent : t.surface, padding: 3 }}>
        <Animated.View style={[{ width: 20, height: 20, borderRadius: 1, backgroundColor: value ? t.onAccent : t.lineStrong }, block]} />
      </View>
    </Pressable>
  );
}

function StepButton({ sign, label, disabled, onPress }: { sign: string; label: string; disabled: boolean; onPress: () => void }) {
  const t = useTone();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius, borderWidth: 1, borderColor: pressed ? t.ink : t.lineStrong, opacity: disabled ? 0.35 : 1 })}
    >
      <Text style={{ fontFamily: font.medium, fontSize: 22, lineHeight: 26, color: t.ink }}>{sign}</Text>
    </Pressable>
  );
}

export function Stepper({ label, value, onChange, min, max, step = 1 }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number }) {
  const t = useTone();
  const set = (n: number) => {
    buzz('tap');
    onChange(Math.min(max, Math.max(min, n)));
  };
  return (
    <View style={row(t)}>
      <Txt style={{ flex: 1 }}>{label}</Txt>
      <StepButton sign="−" label={`Fewer: ${label}`} disabled={value <= min} onPress={() => set(value - step)} />
      <Txt as="strong" style={{ minWidth: 32, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
        {value}
      </Txt>
      <StepButton sign="+" label={`More: ${label}`} disabled={value >= max} onPress={() => set(value + step)} />
    </View>
  );
}

// --- choices and fields -----------------------------------------------------

export function Choices<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const t = useTone();
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', borderWidth: 1, borderColor: t.lineStrong, borderRadius: radius, overflow: 'hidden' }}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => {
              if (!on) buzz('tap');
              onChange(o.value);
            }}
            style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.accent : 'transparent', borderLeftWidth: i ? 1 : 0, borderColor: t.lineStrong }}
          >
            <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 14, color: on ? t.onAccent : t.ink }} maxFontSizeMultiplier={1.2} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({ label, big, style, ...props }: TextInputProps & { label: string; big?: boolean }) {
  const t = useTone();
  return (
    <TextInput
      accessibilityLabel={label}
      placeholderTextColor={t.muted}
      selectionColor={t.accentInk}
      maxFontSizeMultiplier={1.4}
      {...props}
      style={[
        { fontFamily: big ? font.medium : font.regular, fontSize: big ? 20 : 16, color: t.ink, minHeight: big ? 56 : 48, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: t.lineStrong, borderRadius: radius, backgroundColor: t.surface },
        style,
      ]}
    />
  );
}

export function Steps({ steps }: { steps: string[] }) {
  return (
    <View style={{ gap: space.s }}>
      {steps.map((s, i) => (
        <View key={s} style={{ flexDirection: 'row', gap: space.m }}>
          <Txt as="strong" style={{ minWidth: 14 }}>
            {i + 1}
          </Txt>
          <Txt style={{ flex: 1 }}>{s}</Txt>
        </View>
      ))}
    </View>
  );
}
