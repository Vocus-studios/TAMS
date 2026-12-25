import { Platform } from 'react-native';
import { rtl } from './i18n';

export const isWeb = Platform.OS === 'web';

/**
 * A painted court in one hue. Every shape is a lighter or darker coat of the same blue, taken from the sign-in photograph,
 * and only the photographs bring other colours. Words carry the meaning. `problem` is for the text of a problem, never a shape.
 */
export const color = {
  page: '#FFFFFF',
  ink: '#0B1B38',
  dim: '#4B5972',
  line: '#7686A2',
  hairline: '#DBE2F0',
  wash: '#ECF2FB',
  tint: '#DCE7FC',
  white: '#FFFFFF',
  court: '#0B48B7',
  deep: '#0A3480',
  night: '#072252',
  problem: '#B3201B',
};

/** Which coat a part of the academy has. Court: when and where. Deep: people. Night: teams, sports and your own account. */
export const paintOf = (path: string) => (/^\/(players|people)/.test(path) ? color.deep : /^\/(teams|sports|account)/.test(path) ? color.night : color.court);
/** Shadows take the colour of what casts them. */
export const shadow = '0 10px 24px -10px rgba(11, 71, 184, 0.55)';

/** Tells the browser to draw the focus ring in white, inside the shape. See public/index.html. */
export const onPaint = isWeb ? { dataSet: { paint: '1' } } : {};

export const space = { xs: 4, s: 8, m: 16, l: 24, xl: 40 };
export const radius = 14;
export const pill = 999;
/** The one column of every page inside. Fields, buttons and lists all start and end on its two edges. */
export const measure = 720;

// Hanken Grotesk has no Arabic letters. The web list covers Arabic names in the English app; phones do that by themselves.
// It has no slashed zero either, so on the web the digits come first, from a font with nothing else in it. Phones take one font and miss that.
const family = (weight: string, latin: string, arabic: string) => (isWeb ? `TamsDigits_${weight}, ${rtl ? '' : `${latin}, `}${arabic}` : rtl ? arabic : latin);
export const fonts = {
  regular: family('500', 'HankenGrotesk_500Medium', 'IBMPlexSansArabic_500Medium'),
  strong: family('600', 'HankenGrotesk_600SemiBold', 'IBMPlexSansArabic_600SemiBold'),
  heavy: family('800', 'HankenGrotesk_800ExtraBold', 'IBMPlexSansArabic_700Bold'),
};
// Always the side the interface reads from, even for a name in the other script. Phones swap "left" in right-to-left.
const textAlign = isWeb && rtl ? 'right' : 'left';
/** The side where reading ends, for a style that names a side. The browser does not swap these, phones do. */
export const end = isWeb && rtl ? 'Left' : 'Right';
// Android's text inputs are the exception: there, left always means left.
export const inputAlign = rtl && Platform.OS !== 'ios' ? 'right' : 'left';
// Arabic letters join, so they are never tracked, and their marks need taller lines.
const title = rtl ? { fontSize: 34, lineHeight: 52, letterSpacing: 0 } : { fontSize: 40, lineHeight: 42, letterSpacing: -1.4 };
const display = rtl ? { fontSize: 42, lineHeight: 64, letterSpacing: 0 } : { fontSize: 52, lineHeight: 54, letterSpacing: -2 };
const heading = rtl ? { lineHeight: 36, letterSpacing: 0 } : { lineHeight: 28, letterSpacing: -0.5 };
export const type = {
  title: { fontFamily: fonts.heavy, ...title, textAlign, color: color.ink },
  display: { fontFamily: fonts.heavy, ...display, textAlign, color: color.ink },
  heading: { fontFamily: fonts.heavy, fontSize: 24, ...heading, textAlign, color: color.ink },
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: rtl ? 27 : 24, textAlign, color: color.ink },
  small: { fontFamily: fonts.regular, fontSize: 15, lineHeight: rtl ? 25 : 21, textAlign, color: color.dim },
  button: { fontFamily: fonts.strong, fontSize: 16, lineHeight: rtl ? 26 : 22, color: color.white },
} as const;
