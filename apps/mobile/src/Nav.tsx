import { Href, Link, useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from './api';
import { t } from './i18n';
import { RAIL, useLoad } from './parts';
import { useProfile, useSession } from './session';
import { color, fonts, onPaint, pill, space, type } from './theme';
import { Button } from './ui';

type Place = [string, Href & string];

/** Everything an administrator manages, in the order they need it. */
export const places: Place[] = [
  [t.calendar, '/calendar'], [t.players, '/players'], [t.teams, '/teams'], [t.people.coach, '/people?role=coach'], [t.people.parent, '/people?role=parent'],
  [t.sports, '/sports'], [t.venues, '/venues'], [t.people.admin, '/people?role=admin'],
];

/** On wide screens, beside every page: who is signed in, every part of the academy, and the way out. */
export function Nav() {
  const { role, fullName } = useProfile();
  const { signOut } = useSession();
  const router = useRouter();
  const path = usePathname();
  const { role: listed } = useGlobalSearchParams<{ role?: string }>();
  const { data } = useLoad(api.unread, path, true);
  const links: Place[] = [[t.home, '/home'], [t.notifications, '/notifications'], ...(role === 'admin' ? places : [[t.calendar, '/calendar'] as Place])];
  return (
    <View style={styles.rail}>
      <ScrollView contentContainerStyle={styles.inside}>
        <View style={styles.who}>
          <Text style={styles.name}>{fullName}</Text>
          <Text style={styles.role}>{t.role[role]}</Text>
        </View>
        {links.map(([label, href]) => {
          const [to, query] = href.split('?role=');
          const here = path.startsWith(to!) && (!query || query === listed);
          return (
            <Link key={href} href={href} asChild>
              <Pressable {...onPaint} aria-current={here ? 'page' : undefined} style={StyleSheet.flatten([styles.link, here && styles.here])}>
                <Text style={[styles.label, here && styles.hereLabel]}>{label}</Text>
                {href === '/notifications' && data?.unread ? <Text style={[styles.label, here && styles.hereLabel]}>{t.unread(data.unread)}</Text> : null}
              </Pressable>
            </Link>
          );
        })}
      </ScrollView>
      <View style={styles.foot}>
        <View style={styles.account}><Button quiet light label={t.account} onPress={() => router.push('/account')} /></View>
        <Button outline label={t.signOutHere} onPress={signOut} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: RAIL, backgroundColor: color.night },
  inside: { padding: space.m, gap: space.xs },
  who: { paddingHorizontal: space.m, paddingTop: space.m, paddingBottom: space.l },
  name: { ...type.heading, fontSize: 20, color: color.white },
  role: { ...type.small, color: color.tint },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.m, borderRadius: pill },
  here: { backgroundColor: color.white },
  label: { ...type.body, fontFamily: fonts.strong, color: color.white },
  hereLabel: { color: color.night },
  account: { paddingHorizontal: space.m },
  foot: { padding: space.m, gap: space.s, borderTopWidth: 1, borderTopColor: color.deep },
});
