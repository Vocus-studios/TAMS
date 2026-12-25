import { HankenGrotesk_500Medium } from '@expo-google-fonts/hanken-grotesk/500Medium';
import { HankenGrotesk_600SemiBold } from '@expo-google-fonts/hanken-grotesk/600SemiBold';
import { HankenGrotesk_800ExtraBold } from '@expo-google-fonts/hanken-grotesk/800ExtraBold';
import { IBMPlexSansArabic_500Medium } from '@expo-google-fonts/ibm-plex-sans-arabic/500Medium';
import { IBMPlexSansArabic_600SemiBold } from '@expo-google-fonts/ibm-plex-sans-arabic/600SemiBold';
import { IBMPlexSansArabic_700Bold } from '@expo-google-fonts/ibm-plex-sans-arabic/700Bold';
import { useFonts } from 'expo-font';
import { Slot, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ComponentRef, useEffect, useRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { touched } from '../src/idle';
import { Nav } from '../src/Nav';
import { BAR, PAGE } from '../src/parts';
import { PhotoWindow } from '../src/Photo';
import { SessionProvider, useSession } from '../src/session';
import { color, isWeb, space } from '../src/theme';

const digits: Record<string, number> = isWeb ? { TamsDigits_500: require('../assets/fonts/TamsDigits_500.ttf'), TamsDigits_600: require('../assets/fonts/TamsDigits_600.ttf'), TamsDigits_800: require('../assets/fonts/TamsDigits_800.ttf') } : {};
/** From the smallest height a phone browser can have, so the page does not jump when its address bar hides. */
const opening = (height: number, width: number) => (isWeb ? ('min(28svh, 56vw)' as unknown as number) : Math.round(Math.min(height * 0.28, width * 0.56)));

export default function RootLayout() {
  const [ready, failed] = useFonts({ HankenGrotesk_500Medium, HankenGrotesk_600SemiBold, HankenGrotesk_800ExtraBold, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold, ...digits });
  if (!ready && !failed) return <View style={styles.page} />;
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <Frame />
      </SessionProvider>
    </SafeAreaProvider>
  );
}

/**
 * Signing in starts with the photograph: above the words, or beside them on a wide screen. Inside, pages start with their own band of
 * paint (`PageTitle`, and the opening of the home page), and on a wide screen `Nav` stands beside them.
 */
function Frame() {
  const { state } = useSession();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const wide = width >= 860;
  const path = usePathname();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { scroller.current?.scrollTo({ y: 0, animated: false }); }, [path]);
  const inside = state.status === 'in';
  const arriving = ['/', '/home', '/sign-in', '/forgot-password', '/set-password'].includes(path);
  const home = inside && path === '/home';
  const railed = inside && width >= BAR;
  const beside = wide && !inside;
  useEffect(() => {
    if (!isWeb || state.status !== 'in') return;
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, touched, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, touched));
  }, [state.status]);
  const scene = state.status === 'in' ? state.profile.role : 'gate';
  // The public website is a page of its own.
  if (isWeb && path === '/' && state.status === 'out') return <Slot />;
  const column = beside ? styles.beside : home ? styles.home : styles.inner;
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.page, (beside || railed) && styles.row]}
      onStartShouldSetResponderCapture={() => { if (state.status === 'in') touched(); return false; }}>
      <StatusBar style={inside && !railed ? 'light' : 'dark'} />
      {railed && <Nav />}
      <ScrollView ref={scroller} style={beside ? styles.panel : styles.fill} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: insets.bottom + space.xl }}>
        {arriving && !beside && !inside && (
          <View style={[styles.opening, { paddingTop: insets.top + space.m }]}>
            <PhotoWindow scene={scene} style={{ height: wide ? 280 : opening(height, width) }} />
          </View>
        )}
        <View style={[styles.content, column, { paddingTop: inside ? 0 : beside ? insets.top + space.xl * 2 : arriving ? space.l : insets.top + space.l }]}>
          <Slot />
        </View>
      </ScrollView>
      {beside && <PhotoWindow half scene={scene} style={styles.side} />}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.page },
  row: { flexDirection: 'row' },
  fill: { flex: 1 },
  panel: { width: '44%', maxWidth: 600, flexGrow: 0, flexShrink: 0 },
  side: { flex: 1, marginVertical: space.l },
  opening: { width: '100%', maxWidth: PAGE, alignSelf: 'center', paddingHorizontal: space.l },
  content: { paddingHorizontal: space.l, gap: space.l, width: '100%', alignSelf: 'center' },
  beside: { maxWidth: 500 },
  inner: { maxWidth: PAGE },
  home: { maxWidth: 1248 },
});
