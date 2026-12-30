// One screen, three states: in a session, asked to join the computer's, or
// planning one.

import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Focus } from '@/components/Focus';
import { Invite } from '@/components/Invite';
import { Start } from '@/components/Start';
import { offered, useData } from '@/lib/store';
import { useColors } from '@/lib/theme';

export default function Home() {
  const data = useData();
  const { loaded, session } = data;
  const t = useColors();
  return (
    <View style={{ flex: 1, backgroundColor: t.paper }}>
      <StatusBar style="auto" />
      {!loaded ? null : session ? (
        <Animated.View key="focus" style={{ flex: 1 }} entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}>
          <Focus session={session} />
        </Animated.View>
      ) : data.invite || offered(data) ? (
        <Animated.View key="invite" style={{ flex: 1 }} entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}>
          <Invite />
        </Animated.View>
      ) : (
        <Animated.View key="start" style={{ flex: 1 }} entering={FadeIn.duration(220)} exiting={FadeOut.duration(160)}>
          <Start />
        </Animated.View>
      )}
    </View>
  );
}
