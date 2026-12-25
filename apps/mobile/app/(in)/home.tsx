import { Href, Link, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../../src/api';
import { EventRows } from '../../src/Events';
import { ageOf, ageLine } from '../../src/dates';
import { formatTime, lines, t } from '../../src/i18n';
import { places } from '../../src/Nav';
import { BAR, Loading, Row, Section, useLoad } from '../../src/parts';
import { PhotoWindow } from '../../src/Photo';
import { PlayerDetails } from '../../src/PlayerDetails';
import { useProfile, useSession } from '../../src/session';
import { color, fonts, radius, space, type } from '../../src/theme';
import { Button, Title } from '../../src/ui';

/** What needs attention first: the coming week and the latest messages. `Nav` leads everywhere else on a wide screen, `Places` on a phone. */
export default function Home() {
  const { role } = useProfile();
  const railed = useWindowDimensions().width >= BAR;
  return (
    <>
      <Opening railed={railed} />
      {!railed && <News />}
      {!railed && role === 'admin' && <Places />}
      <View style={railed ? styles.columns : styles.stack}>
        <View style={[styles.stack, railed && styles.main]}>
          {role === 'parent' && <MyChildren />}
          <Next />
          {role === 'coach' && <MyTeams />}
          {role === 'player' && <Me />}
        </View>
        {railed && <View style={[styles.stack, styles.aside]}>{role === 'admin' ? <Add /> : <Latest />}</View>}
      </View>
    </>
  );
}

function Opening({ railed }: { railed: boolean }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { signOut } = useSession();
  const { fullName, role, academy } = useProfile();
  const staff = role === 'admin' || role === 'coach';
  return (
    <View style={[styles.opening, railed ? styles.wide : { marginHorizontal: -space.l, paddingTop: insets.top }]}>
      {!railed && <PhotoWindow flat scene={role} style={styles.strip} />}
      <View style={[styles.words, railed && styles.wideWords]}>
        <View>
          <Title light>{fullName}</Title>
          <Text style={styles.role}>{t.roleAt(t.role[role], academy.name)}</Text>
        </View>
        {staff && (
          <View style={styles.actions}>
            <View style={styles.action}><Button light label={t.addSession} onPress={() => router.push('/calendar/new')} /></View>
            <View style={styles.action}><Button outline label={t.sendMessage} onPress={() => router.push('/notifications/new')} /></View>
          </View>
        )}
        {!railed && (
          <View style={styles.actions}>
            <Button quiet light label={t.account} onPress={() => router.push('/account')} />
            <Button quiet light label={t.signOutHere} onPress={signOut} />
          </View>
        )}
      </View>
      {railed && <PhotoWindow half scene={role} style={styles.photo} />}
    </View>
  );
}

/** One line, with how many are new. If that cannot be loaded the line still leads there. */
function News() {
  const { data } = useLoad(api.unread, '', true);
  return <View><Row title={t.notifications} side={data?.unread ? t.unread(data.unread) : undefined} tone="solid" href="/notifications" /></View>;
}

function Places() {
  const pairs = Array.from({ length: places.length / 2 }, (_, i) => places.slice(i * 2, i * 2 + 2));
  return (
    <View style={styles.places}>
      {pairs.map((pair) => (
        <View key={pair[0]![1]} style={styles.pair}>
          {pair.map(([title, href]) => (
            <Link key={href} href={href} asChild><Pressable style={styles.place}><Text style={styles.placeName}>{title}</Text></Pressable></Link>
          ))}
        </View>
      ))}
    </View>
  );
}

/** Where to be, and when. An administrator's week can be long, so theirs stops early and says how much is left. */
function Next() {
  const router = useRouter();
  const { role } = useProfile();
  const { data, problem, reload } = useLoad(() => api.calendar('next'), '', true);
  const shown = data && (role === 'admin' ? data.events.slice(0, 5) : data.events);
  const left = data && shown ? data.events.length - shown.length : 0;
  return (
    <Section title={t.nextWeek}>
      {!shown ? <Loading problem={problem} retry={reload} /> : shown.length === 0 ? <Text style={type.body}>{t.nothingNext}</Text> : <EventRows events={shown} />}
      <Button quiet label={left > 0 ? t.moreSessions(left) : t.openCalendar} onPress={() => router.push('/calendar')} />
    </Section>
  );
}

/** What an administrator does most when an academy grows. */
function Add() {
  const actions: [string, Href][] = [[t.addPlayer, '/players/new'], [t.addPerson.parent, '/people/new?role=parent'], [t.addPerson.coach, '/people/new?role=coach'], [t.addTeam, '/teams/new'], [t.addVenue, '/venues/new']];
  return <Section title={t.addNew}><View>{actions.map(([title, href]) => <Row key={title} title={title} href={href} />)}</View></Section>;
}

function Latest() {
  const { data, problem, reload } = useLoad(() => api.inbox(), '', true);
  return (
    <Section title={t.latest}>
      {!data ? <Loading problem={problem} retry={reload} /> : data.items.length === 0 ? <Text style={type.body}>{t.noNotifications}</Text>
        : <View>{data.items.slice(0, 4).map((n) => <Row key={n.id} title={n.title} detail={formatTime(n.at)} side={n.read ? undefined : t.unreadMark} tone="solid" href="/notifications" />)}</View>}
    </Section>
  );
}

function MyTeams() {
  const { data, problem, reload } = useLoad(() => api.teams());
  return (
    <Section title={t.yourTeams}>
      {!data ? <Loading problem={problem} retry={reload} /> : data.length === 0 ? <Text style={type.body}>{t.noCoachTeams}</Text>
        : <View>{data.map((team) => <Row key={team.id} title={team.name} detail={lines(team.sport, ageLine(team))} href={`/teams/${team.id}`} />)}</View>}
    </Section>
  );
}

function MyChildren() {
  const { data, problem, reload } = useLoad(() => api.players());
  return (
    <Section title={t.yourChildren}>
      {!data ? <Loading problem={problem} retry={reload} /> : data.length === 0 ? <Text style={type.body}>{t.noChildren}</Text>
        : <View>{data.map((child) => <Row key={child.id} title={child.fullName} detail={lines(child.teams ?? t.noTeams, child.coaches && t.coachedBy(child.coaches), t.attended(child.attendance))} side={t.age(ageOf(child.dateOfBirth))} href={`/players/${child.id}`} />)}</View>}
    </Section>
  );
}

function Me() {
  const { data, problem, reload } = useLoad(() => api.players());
  if (!data) return <Loading problem={problem} retry={reload} />;
  return data[0] ? <PlayerDetails id={data[0].id} /> : <Text style={type.body}>{t.noProfile}</Text>;
}

const styles = StyleSheet.create({
  stack: { gap: space.xl },
  columns: { flexDirection: 'row', gap: space.xl * 1.5, paddingTop: space.s },
  main: { flex: 3, minWidth: 0 },
  aside: { flex: 2, minWidth: 0 },
  opening: { backgroundColor: color.court },
  wide: { flexDirection: 'row', height: 300, marginTop: space.l, borderRadius: 28, overflow: 'hidden' },
  words: { padding: space.l, gap: space.l },
  wideWords: { flex: 1, minWidth: 0, padding: space.xl, justifyContent: 'space-between' },
  role: { ...type.body, color: color.white, paddingTop: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: space.m, rowGap: space.s },
  action: { flexGrow: 1, maxWidth: 220 },
  strip: { height: 168 },
  photo: { width: '46%' },
  places: { gap: space.s },
  pair: { flexDirection: 'row', gap: space.s },
  place: { flex: 1, minWidth: 0, minHeight: 64, justifyContent: 'center', paddingHorizontal: space.m, borderRadius: radius, backgroundColor: color.tint },
  placeName: { ...type.body, fontFamily: fonts.strong, color: color.deep },
});
