// Opens the pairing screen when the code in Chrome is scanned. The router
// should do this alone, but on iPhone it can miss a link that opens the app
// (expo/expo#52832 in Expo Go, #55350 in installed apps) and start at home.
// React Native's own Linking still has it, so this reads it from there.

import { router } from 'expo-router';
import { useEffect } from 'react';
import { Linking } from 'react-native';
import { pairingLinkFromUrl, takeLink } from './store';

export function usePairingLink(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const open = (url: string | null | undefined, fresh: boolean) => {
      const link = url ? pairingLinkFromUrl(url) : null;
      if (link && takeLink(link, fresh)) router.navigate('/pair');
    };
    Linking.getInitialURL()
      .then((url) => open(url, false))
      .catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => open(url, true));
    return () => sub.remove();
  }, [ready]);
}
