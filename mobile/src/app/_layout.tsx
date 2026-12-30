import { SchibstedGrotesk_400Regular } from '@expo-google-fonts/schibsted-grotesk/400Regular';
import { SchibstedGrotesk_500Medium } from '@expo-google-fonts/schibsted-grotesk/500Medium';
import { SchibstedGrotesk_700Bold } from '@expo-google-fonts/schibsted-grotesk/700Bold';
import { useFonts } from 'expo-font';
import { router, Stack } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { onNewsTapped } from '@/lib/alerts';
import { load, onAppStateChange, openNews, tick, useData } from '@/lib/store';
import { font, useColors } from '@/lib/theme';
import { usePairingLink } from '@/lib/usePairingLink';

// Keeps the session moving, and watches the app going to the background.
function Engine({ ready }: { ready: boolean }) {
  const { session, loaded } = useData();
  usePairingLink(ready && loaded);
  const running = !!session;

  useEffect(() => {
    load();
    const sub = AppState.addEventListener('change', onAppStateChange);
    const stop = onNewsTapped((news) => {
      openNews(news);
      if (router.canDismiss()) router.dismissAll(); // settings may be open on top
    });
    return () => {
      sub.remove();
      stop();
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => tick(), 1000);
    return () => clearInterval(id);
  }, [running]);

  return null;
}

export default function RootLayout() {
  const t = useColors();
  const [fonts, fontError] = useFonts({ SchibstedGrotesk_400Regular, SchibstedGrotesk_500Medium, SchibstedGrotesk_700Bold });
  const modal = { presentation: 'modal' as const, headerShown: true };
  return (
    <>
      {fonts || fontError ? (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: t.paper },
            headerStyle: { backgroundColor: t.paper },
            headerShadowVisible: false,
            headerTransparent: false,
            headerTintColor: t.ink,
            headerTitleStyle: { fontFamily: font.bold, fontSize: 17 },
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="pair" />
          <Stack.Screen name="settings" options={{ ...modal, title: 'Settings' }} />
          <Stack.Screen name="locking" options={{ ...modal, title: 'App lock' }} />
          <Stack.Screen name="latent" options={{ ...modal, title: 'Latent' }} />
        </Stack>
      ) : null}
      {/* After the Stack, so there's somewhere to go when a link arrives. */}
      <Engine ready={fonts || !!fontError} />
    </>
  );
}
