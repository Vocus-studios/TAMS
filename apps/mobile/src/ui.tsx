import { ComponentRef, Ref, useEffect, useId, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, TextInputProps, useWindowDimensions, View } from 'react-native';
import { rtl, t } from './i18n';
import { color, fonts, inputAlign, isWeb, measure, onPaint, pill, radius, shadow, space, type } from './theme';

/** The one large line of a screen. `light` is for on top of paint. */
export function Title({ children, light }: { children: string; light?: boolean }) {
  const { width } = useWindowDimensions();
  return <Text accessibilityRole="header" style={[width >= 1100 ? type.display : type.title, light && styles.light]}>{children}</Text>;
}

/** `solid` asks for attention, `plain` steps back. */
export type Tone = 'tint' | 'solid' | 'plain';

/** A short label. The words say everything; the coat of paint only helps to find it. */
export function Tag({ label, tone }: { label: string; tone: Tone }) {
  return <View style={[styles.tag, tones[tone].box]}><Text numberOfLines={1} style={[styles.tagLabel, tones[tone].text]}>{label}</Text></View>;
}

export function Button({ label, onPress, busy, quiet, light, outline }: { label: string; onPress: () => void; busy?: boolean; /** Only words. */ quiet?: boolean; /** On top of paint. */ light?: boolean; /** A second button on top of paint. */ outline?: boolean }) {
  const words = quiet ? [styles.quietLabel, light && styles.light] : [type.button, light && styles.onWhite];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-busy={busy}
      disabled={busy}
      onPress={onPress}
      {...((light || outline) && onPaint)}
      style={({ pressed }) => [quiet ? styles.quiet : styles.button, light && !quiet && styles.white, outline && styles.outline, pressed && (quiet || light || outline ? styles.quietPressed : styles.buttonPressed)]}
    >
      {busy ? <ActivityIndicator color={!!quiet !== !!light ? color.court : color.white} /> : <Text numberOfLines={1} adjustsFontSizeToFit style={words}>{label}</Text>}
    </Pressable>
  );
}

export type InputRef = ComponentRef<typeof TextInput>;
interface FieldProps extends Omit<TextInputProps, 'ref'> { label: string; hint?: string; ref?: Ref<InputRef>; /** Emails, codes, phone numbers and dates, which read left to right in Arabic too. */ ltr?: boolean }

export function Field({ label, hint, ltr, secureTextEntry, ...input }: FieldProps) {
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const hintId = useId();
  return (
    <View style={styles.field}>
      <Text style={type.small}>{label}</Text>
      <View style={[styles.inputRow, focused && styles.inputFocused]}>
        <TextInput
          {...input}
          accessibilityLabel={label}
          {...(hint && (isWeb ? { 'aria-describedby': hintId } : { accessibilityHint: hint }))}
          {...(ltr && (isWeb ? { dir: 'ltr' } : { writingDirection: 'ltr' }))}
          secureTextEntry={secureTextEntry && !shown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholderTextColor={color.dim}
          selectionColor={color.dim}
          style={[styles.input, input.multiline && styles.multiline]}
        />
        {secureTextEntry && (
          <Pressable accessibilityRole="button" accessibilityLabel={shown ? t.hidePassword : t.showPassword} onPress={() => setShown(!shown)} style={styles.show}>
            <Text style={styles.quietLabel}>{shown ? t.hide : t.show}</Text>
          </Pressable>
        )}
      </View>
      {hint && <Text nativeID={hintId} style={type.small}>{hint}</Text>}
    </View>
  );
}

export function Choice({ label, detail, selected, onPress, role }: { label: string; detail?: string; selected: boolean; onPress: () => void; role: 'checkbox' | 'radio' }) {
  return (
    <Pressable accessibilityRole={role} accessibilityState={{ checked: selected }} aria-checked={selected} onPress={onPress} style={styles.choice}>
      <View style={[styles.mark, role === 'radio' && styles.round, selected && styles.marked]} />
      <View style={styles.choiceText}>
        <Text style={type.body}>{label}</Text>
        {detail ? <Text style={type.small}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
}

export function Problem({ children }: { children?: string }) {
  useEffect(() => {
    // Android reads live regions aloud by itself; iOS has to be told.
    if (children && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(children);
  }, [children]);
  return children ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={styles.problem}>{children}</Text> : null;
}

const styles = StyleSheet.create({
  button: { minHeight: 56, width: '100%', maxWidth: measure, borderRadius: pill, backgroundColor: color.court, boxShadow: shadow, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.l },
  buttonPressed: { backgroundColor: color.deep },
  white: { backgroundColor: color.white, boxShadow: 'none' },
  onWhite: { color: color.court },
  outline: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: color.white, boxShadow: 'none', paddingHorizontal: space.m },
  quiet: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  quietPressed: { opacity: 0.6 },
  quietLabel: { fontFamily: fonts.strong, fontSize: 16, lineHeight: rtl ? 27 : 22, color: color.court },
  light: { color: color.white },
  // Never so wide that it squeezes out the words beside it.
  tag: { maxWidth: '50%', borderRadius: pill, paddingHorizontal: 12, paddingVertical: 4 },
  tagLabel: { ...type.small, fontFamily: fonts.strong },
  field: { gap: space.s, width: '100%', maxWidth: measure },
  inputRow: { flexDirection: 'row', minHeight: 52, borderRadius: radius, borderWidth: 1, borderColor: color.line, backgroundColor: color.page },
  inputFocused: { borderColor: color.court, outlineWidth: 1, outlineStyle: 'solid', outlineColor: color.court },
  // The focus ring is drawn around the whole row (inputFocused), including the Show button.
  // unslop-anything-ignore focus-removed
  input: { flex: 1, minWidth: 0, paddingHorizontal: space.m, fontFamily: fonts.regular, fontSize: 16, textAlign: inputAlign, color: color.ink, outlineWidth: 0 },
  multiline: { minHeight: 96, paddingVertical: space.m, textAlignVertical: 'top' },
  show: { minWidth: 64, alignItems: 'center', justifyContent: 'center' },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.m },
  choiceText: { flexShrink: 1 },
  mark: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, borderColor: color.line, backgroundColor: color.page },
  round: { borderRadius: 12 },
  marked: { borderWidth: 7, borderColor: color.court },
  problem: { ...type.body, color: color.problem },
});

const tones = {
  tint: StyleSheet.create({ box: { backgroundColor: color.tint }, text: { color: color.court } }),
  solid: StyleSheet.create({ box: { backgroundColor: color.court }, text: { color: color.white } }),
  plain: StyleSheet.create({ box: { backgroundColor: color.wash }, text: { color: color.dim } }),
};
