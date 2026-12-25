import { useWindowDimensions, View } from 'react-native';
import { api } from '../../src/api';
import { formatTime, switchLanguage, t } from '../../src/i18n';
import { BAR, Loading, Outdated, PageTitle, Row, Section, useAction, useLoad } from '../../src/parts';
import { useProfile, useSession } from '../../src/session';
import { Button, Problem } from '../../src/ui';

/** "Chrome on Android" from a user agent; the raw text when it is not a known browser. */
function describe(agent: string): string {
  const browser = [['Edg/', 'Edge'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari'], ['okhttp', 'TAMS'], ['CFNetwork', 'TAMS']].find(([k]) => agent.includes(k!))?.[1];
  const system = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => agent.includes(k!))?.[1];
  return browser ? (system ? t.browserOn(browser, system) : browser) : agent;
}

export default function Account() {
  const { signOut } = useSession();
  const { width } = useWindowDimensions();
  const { email } = useProfile();
  const { data, problem, reload } = useLoad(api.devices);
  const ending = useAction();
  return (
    <>
      <PageTitle title={t.account} detail={email} back="/home" />
      <Section title={t.language}>
        <Button quiet label={t.otherLanguage} onPress={switchLanguage} />
      </Section>
      <Section title={t.devices}>
        <Problem>{ending.problem}</Problem>
        {data && <Outdated problem={problem} retry={reload} />}
        {!data ? <Loading problem={problem} retry={reload} /> : (
          <View>
            {data.map((d) => (
              <Row key={d.id} title={describe(d.device)} detail={d.current ? t.thisDevice : t.lastUsed(formatTime(d.lastUsedAt))}
                end={!d.current && <Button quiet label={t.signOut} onPress={() => void ending.run(async () => { await api.endDevice(d.id); await reload(); })} />} />
            ))}
          </View>
        )}
      </Section>
      {/* On a wide screen it is always in `Nav`. */}
      {width < BAR && <Button quiet label={t.signOutHere} onPress={signOut} />}
    </>
  );
}
