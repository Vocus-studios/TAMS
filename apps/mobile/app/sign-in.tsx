import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { isAcademyCode } from '../src/api';
import { switchLanguage, t } from '../src/i18n';
import { useSession } from '../src/session';
import { space, type } from '../src/theme';
import { Button, Choice, Field, InputRef, Problem, Title } from '../src/ui';

/** The pages emails lead to. Anything else in the address is ignored, because anyone can write a link. */
const linked = /^\/(notifications|calendar\/[0-9a-f-]{36})$/;

export default function SignIn() {
  const { state, signIn } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ academy?: string; saved?: string; next?: string }>();
  const [academy, setAcademy] = useState(params.academy ?? '');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const identifierInput = useRef<InputRef>(null);
  const passwordInput = useRef<InputRef>(null);

  if (state.status === 'in') return <Redirect href={params.next && linked.test(params.next) ? (params.next as '/notifications') : '/home'} />;

  const code = academy.trim().toLowerCase();
  const submit = async () => {
    if (!isAcademyCode(code)) return setProblem(t.needAcademy);
    if (!identifier.trim() || !password) return setProblem(t.needDetails);
    setBusy(true);
    setProblem('');
    try {
      await signIn(code, identifier.trim(), password, remember);
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <Title>{t.signInTitle}</Title>
      {params.saved && <Text style={type.body}>{t.passwordSaved}</Text>}
      {state.status === 'out' && state.notice && !problem && <Text style={type.body}>{state.notice}</Text>}
      <View style={styles.fields}>
        <Field ltr label={t.academyCode} value={academy} onChangeText={setAcademy} autoCapitalize="none" autoCorrect={false}
          returnKeyType="next" onSubmitEditing={() => identifierInput.current?.focus()} submitBehavior="submit" />
        <Field ref={identifierInput} ltr label={t.identifier} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoCorrect={false}
          autoComplete="username" textContentType="username" keyboardType="email-address"
          returnKeyType="next" onSubmitEditing={() => passwordInput.current?.focus()} submitBehavior="submit" />
        <Field ref={passwordInput} ltr label={t.password} value={password} onChangeText={setPassword} secureTextEntry
          autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={submit} />
        <Choice role="checkbox" label={t.remember} selected={remember} onPress={() => setRemember(!remember)} />
      </View>
      <Problem>{problem}</Problem>
      <View style={styles.actions}>
        <Button label={t.signIn} onPress={submit} busy={busy} />
        <View style={styles.pair}>
          <Button quiet label={t.forgot} onPress={() => router.push({ pathname: '/forgot-password', params: { academy: code } })} />
          <Button quiet label={t.otherLanguage} onPress={switchLanguage} />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({ fields: { gap: space.m }, actions: { gap: space.s }, pair: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.l } });
