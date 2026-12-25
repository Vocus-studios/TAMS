import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../src/api';
import { t } from '../src/i18n';
import { space, type } from '../src/theme';
import { Button, Field, Problem, Title } from '../src/ui';

export default function ForgotPassword() {
  const router = useRouter();
  const params = useLocalSearchParams<{ academy?: string }>();
  const [academy, setAcademy] = useState(params.academy ?? '');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState('');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/sign-in'));

  const submit = async () => {
    const code = academy.trim().toLowerCase();
    if (!code || !email.trim()) return setProblem(t.needAcademyEmail);
    setBusy(true);
    setProblem('');
    try {
      await api.forgotPassword(code, email.trim());
      setSent(true);
    } catch (error) {
      setProblem((error as Error).message);
    }
    setBusy(false);
  };

  if (sent) {
    return (
      <>
        <Title>{t.checkEmail}</Title>
        <Text style={type.body}>{t.linkSent(email.trim())}</Text>
        <Button label={t.returnToSignIn} onPress={back} />
      </>
    );
  }
  return (
    <>
      <Title>{t.resetTitle}</Title>
      <View style={styles.fields}>
        <Field ltr label={t.academyCode} value={academy} onChangeText={setAcademy} autoCapitalize="none" autoCorrect={false} />
        <Field ltr label={t.email} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
          autoComplete="email" textContentType="emailAddress" returnKeyType="send" onSubmitEditing={submit} />
      </View>
      <Problem>{problem}</Problem>
      <View style={styles.actions}>
        <Button label={t.sendLink} onPress={submit} busy={busy} />
        <Button quiet label={t.returnToSignIn} onPress={back} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({ fields: { gap: space.m }, actions: { gap: space.s } });
