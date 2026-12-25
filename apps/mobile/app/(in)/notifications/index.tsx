import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { api } from '../../../src/api';
import { formatTime, lines, t, written } from '../../../src/i18n';
import { Loading, Outdated, PageTitle, usePages } from '../../../src/parts';
import { useProfile } from '../../../src/session';
import { color, fonts, space, type } from '../../../src/theme';
import { Button } from '../../../src/ui';

export default function Inbox() {
  const router = useRouter();
  const { role } = useProfile();
  const staff = role === 'admin' || role === 'coach';
  const { data, items, problem, reload, end } = usePages(api.inbox);
  const told = useRef(new Set<string>());
  useEffect(() => {
    // Only those on the screen are read. They stay marked as new here, so it is clear which ones they were.
    const shown = (items ?? []).filter((n) => !n.read && !told.current.has(n.id)).map((n) => n.id);
    if (shown.length === 0) return;
    shown.forEach((id) => told.current.add(id));
    void api.markRead(shown).catch(() => shown.forEach((id) => told.current.delete(id)));
  }, [data, items?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PageTitle title={t.notifications} back="/home" />
      {staff && (
        <View>
          <Button label={t.sendMessage} onPress={() => router.push('/notifications/new')} />
          <View style={styles.pair}>
            <Button quiet label={t.sentHistory} onPress={() => router.push('/notifications/sent')} />
            {role === 'admin' && <Button quiet label={t.reminders} onPress={() => router.push('/notifications/settings')} />}
          </View>
        </View>
      )}
      {items && <Outdated problem={problem} retry={reload} />}
      {!items ? <Loading problem={problem} retry={reload} /> : items.length === 0 ? <Text style={type.body}>{t.noNotifications}</Text> : (
        <View>
          {items.map((n) => (
            <View key={n.id} style={styles.notice}>
              <Text style={[type.body, !n.read && styles.unread]}>{n.title}</Text>
              <Text style={type.body}>{n.kind === 'message' ? written(n.text) : lines(n.text)}</Text>
              <Text style={type.small}>{lines(n.from && t.messageFrom(n.from), formatTime(n.at), !n.read && t.unreadMark)}</Text>
              {n.eventId && <Button quiet label={t.openSession} onPress={() => router.push(`/calendar/${n.eventId}`)} />}
            </View>
          ))}
        </View>
      )}
      {end}
    </>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.l, paddingTop: space.s },
  notice: { borderTopWidth: 1, borderTopColor: color.hairline, paddingVertical: space.m, gap: space.xs },
  unread: { fontFamily: fonts.strong },
});
