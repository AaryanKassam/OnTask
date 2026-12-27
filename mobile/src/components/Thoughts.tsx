// Somewhere to put a stray thought so it stops asking for attention. The list
// waits for the break.

import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as store from '@/lib/store';
import { motion, space } from '@/lib/theme';
import { CheckBox } from './icons';
import { Field, Txt, useTone } from './ui';

export function Thoughts({ title, readOnly }: { title?: string; readOnly?: boolean }) {
  const t = useTone();
  const { thoughts } = store.useData();
  const [text, setText] = useState('');
  const save = () => {
    if (text.trim()) store.parkThought(text.trim());
    setText('');
  };
  return (
    <View>
      {title ? (
        <Txt as="small" muted>
          {title}
        </Txt>
      ) : null}
      {thoughts.map((th) => (
        <Animated.View key={th.at} entering={FadeInDown.duration(motion.settle.duration)}>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: th.done }} onPress={() => store.toggleThought(th.at)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 44 }}>
            <CheckBox color={t.accentInk} mark={t.paper} checked={th.done} />
            <Txt muted={th.done} style={{ flex: 1, textDecorationLine: th.done ? 'line-through' : 'none' }}>
              {th.text}
            </Txt>
          </Pressable>
        </Animated.View>
      ))}
      {readOnly ? null : <Field label="Park a thought" placeholder="Park a thought" value={text} onChangeText={setText} onSubmitEditing={save} onBlur={save} submitBehavior="submit" returnKeyType="done" maxLength={300} style={{ marginTop: thoughts.length ? space.s : 0 }} />}
    </View>
  );
}
