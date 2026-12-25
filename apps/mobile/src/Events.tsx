import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Calendar, EventRow } from './api';
import { addDays } from './dates';
import { formatClock, formatColumn, formatWeekday, lines, t } from './i18n';
import { Row } from './parts';
import { useProfile } from './session';
import { color, fonts, radius, space, type } from './theme';


/** Events under the day they start on. Days without any are left out. */
export function EventRows({ events, titled = true }: { events: EventRow[]; titled?: boolean }) {
  const { role } = useProfile();
  const staff = role === 'admin' || role === 'coach';
  const days = [...new Set(events.map((e) => e.day))];
  return (
    <>
      {days.map((day) => (
        <View key={day}>
          {titled && <Text accessibilityRole="header" style={styles.dayTitle}>{formatWeekday(day)}</Text>}
          <View>
            {events.filter((e) => e.day === day).map((e) => (
              <Row key={e.id} href={`/calendar/${e.id}`} title={t.timeRange(formatClock(e.from), formatClock(e.to))} side={e.cancelled ? t.cancelled : t.types[e.type]} tone={e.cancelled ? 'plain' : 'tint'}
                detail={lines(e.team, e.sport, e.venue, staff && !e.coach && !e.cancelled && t.needsCoach)} />
            ))}
          </View>
        </View>
      ))}
    </>
  );
}

/** A month in whole weeks. Each day says how many sessions it has, cancelled ones struck through, and opens that day. */
export function Month({ calendar, filters }: { calendar: Calendar; filters: Record<string, string> }) {
  const router = useRouter();
  const { from, to, day: shown, today, events } = calendar;
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  return (
    <View>
      <View style={styles.week}>{weeks[0]!.map((day) => <Text key={day} style={[type.small, styles.cell, styles.centred]}>{formatColumn(day)}</Text>)}</View>
      {weeks.map((week) => (
        <View key={week[0]} style={styles.week}>
          {week.map((day) => {
            const all = events.filter((e) => e.day === day);
            const cancelled = all.filter((e) => e.cancelled).length;
            const count = all.length - cancelled;
            return (
              <Pressable key={day} accessibilityRole="button" accessibilityLabel={t.sessionCount(formatWeekday(day), count, cancelled, day === today)} style={[styles.cell, styles.day, count > 0 && styles.planned, day === today && styles.today]}
                onPress={() => router.push({ pathname: '/calendar', params: { ...filters, view: 'day', day } })}>
                <Text style={[type.body, styles.centred, count > 0 && styles.busy, day.slice(0, 7) !== shown.slice(0, 7) && styles.outside]}>{Number(day.slice(8))}</Text>
                <Text style={[type.small, styles.centred]}>
                  {count || ''}{count && cancelled ? ' ' : ''}{cancelled > 0 && <Text style={styles.cancelled}>{cancelled}</Text>}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dayTitle: { ...type.heading, fontSize: 20, paddingBottom: space.s },
  week: { flexDirection: 'row' },
  cell: { flex: 1, minWidth: 0 },
  centred: { textAlign: 'center' },
  day: { minHeight: 64, justifyContent: 'center', borderRadius: radius, borderWidth: 2, borderColor: color.page },
  planned: { backgroundColor: color.tint },
  today: { borderColor: color.court },
  busy: { fontFamily: fonts.strong, color: color.court },
  cancelled: { textDecorationLine: 'line-through' },
  outside: { color: color.dim },
});
