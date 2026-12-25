import { useRouter } from 'expo-router';
import { ActivityIndicator, Text } from 'react-native';
import { t } from './i18n';
import { useSession } from './session';
import { color, type } from './theme';
import { Button, Title } from './ui';

/** Until it is known whether this device is signed in. */
export function Waiting() {
  const router = useRouter();
  const { state, retry, signOut } = useSession();
  if (state.status !== 'offline') return <ActivityIndicator color={color.court} accessibilityLabel={t.opening} />;
  return (
    <>
      <Title>{t.offlineTitle}</Title>
      <Text style={type.body}>{t.stillSignedIn(state.message)}</Text>
      <Button label={t.tryAgain} onPress={retry} />
      <Button quiet label={t.otherAcademy} onPress={() => { signOut(); router.replace('/sign-in'); }} />
    </>
  );
}
