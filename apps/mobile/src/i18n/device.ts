import { reloadAppAsync } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { I18nManager } from 'react-native';

const LANGUAGE = 'tams.language';
const TRIED = 'tams.direction';

export const device = {
  stored: () => SecureStore.getItem(LANGUAGE),
  /** iOS and Android only change direction when the app starts, so a mismatch needs one reload. */
  apply(language: string, rtl: boolean) {
    if (I18nManager.isRTL === rtl) return SecureStore.setItem(TRIED, '');
    if (SecureStore.getItem(TRIED) === language) return; // it did not help last time (Expo Go does this): never loop
    SecureStore.setItem(TRIED, language);
    I18nManager.allowRTL(rtl);
    I18nManager.forceRTL(rtl);
    void reloadAppAsync('Text direction changed');
  },
  choose(language: string) {
    SecureStore.setItem(LANGUAGE, language);
    void reloadAppAsync('Language changed');
  },
};
