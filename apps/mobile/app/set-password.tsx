import * as Linking from 'expo-linking';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { api } from '../src/api';
import { t } from '../src/i18n';
import { isWeb, type } from '../src/theme';
import { Button, Field, Problem, Title } from '../src/ui';

/** Opened from an emailed link: /set-password?academy=<code>#<token> */
export default function SetPassword() {
  const router = useRouter();
  const { academy = '' } = useLocalSearchParams<{ academy?: string }>();
  const url = Linking.useURL();
  const [token] = useState(() => (isWeb ? window.location.hash.slice(1) : ''));
  const secret = token || url?.split('#')[1] || '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const submit = async () => {
    if (password.length < 10) return setProblem(t.passwordShort);
    setBusy(true);
    setProblem('');
    try {
      await api.setPassword(academy, secret, password);
      router.replace({ pathname: '/sign-in', params: { academy, saved: '1' } });
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };

  if (!academy || !secret) {
    return (
      <>
        <Title>{t.linkIncomplete}</Title>
        <Text style={type.body}>{t.linkIncompleteHelp}</Text>
        <Button label={t.askNewLink} onPress={() => router.replace('/forgot-password')} />
      </>
    );
  }
  return (
    <>
      <Title>{t.choosePassword}</Title>
      <Field label={t.newPassword} ltr hint={t.newPasswordHint} value={password} onChangeText={setPassword}
        secureTextEntry autoComplete="new-password" textContentType="newPassword" returnKeyType="done" onSubmitEditing={submit} />
      <Problem>{problem}</Problem>
      <Button label={t.savePassword} onPress={submit} busy={busy} />
    </>
  );
}
