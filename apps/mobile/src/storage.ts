import * as SecureStore from 'expo-secure-store';

/** iOS Keychain / Android Keystore. `keep` is unused here: the server ends short sessions. */
export const storage = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string, _keep: boolean) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};
