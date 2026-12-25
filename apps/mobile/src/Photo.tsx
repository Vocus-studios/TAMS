import { Image, ImageContentPosition } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View, ViewStyle } from 'react-native';
import type { Role } from './api';
import { t } from './i18n';
import { color, end, pill } from './theme';

export type Scene = 'gate' | Role;

/** What each person sees from where they stand. Sources and licence: THIRD_PARTY.md. */
const scenes: Record<Scene, { source: number; focus: ImageContentPosition }> = {
  gate: { source: require('../assets/photos/gate.webp'), focus: { top: '40%', left: '42%' } },
  admin: { source: require('../assets/photos/admin.webp'), focus: { top: '78%', left: '50%' } },
  coach: { source: require('../assets/photos/coach.webp'), focus: { top: '62%', left: '50%' } },
  parent: { source: require('../assets/photos/parent.webp'), focus: { top: '60%', left: '50%' } },
  player: { source: require('../assets/photos/player.webp'), focus: { top: '30%', left: '50%' } },
};

/** The window opens once, when the app does. Coming back to a page finds it open. */
let seen = false;

/** A photograph seen through a window the shape of a stadium, or half of one against the edge of the screen. */
export function PhotoWindow({ scene, half, flat, style }: { scene: Scene; half?: boolean; /** Edge to edge on a phone. */ flat?: boolean; style?: ViewStyle }) {
  const { source, focus } = scenes[scene];
  const [width, setWidth] = useState(0);
  const open = useRef(new Animated.Value(seen ? 1 : 0)).current;
  useEffect(() => {
    if (seen) return;
    seen = true;
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => true).then((still) => {
      if (still) open.setValue(1);
      else Animated.timing(open, { toValue: 1, duration: 900, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: false }).start();
    });
  }, [open]);
  return (
    <View style={style} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View style={[styles.window, half ? styles.half : flat ? styles.flat : styles.whole, { width: open.interpolate({ inputRange: [0, 1], outputRange: ['12%', '100%'] }) }]}>
        {/* As wide as the open window from the start, so opening it shows more of the picture and does not stretch it. */}
        <Image source={source} contentFit="cover" contentPosition={focus} alt={t.photo[scene]} style={[styles.photo, { width: width || '100%' }]} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, overflow: 'hidden', alignItems: 'center', backgroundColor: color.court },
  whole: { borderRadius: pill, alignSelf: 'center' },
  flat: { alignSelf: 'center' },
  // Round where reading starts, flat against the edge of the screen.
  half: { ...(end === 'Left' ? { borderTopRightRadius: pill, borderBottomRightRadius: pill } : { borderTopLeftRadius: pill, borderBottomLeftRadius: pill }), alignSelf: 'flex-end' },
  photo: { height: '100%' },
});
