import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { api, AttendanceList, Mark } from '../../../src/api';
import { formatWeekday, lines, t } from '../../../src/i18n';
import { Confirm, Loading, Outdated, PageTitle, Row, Tabs, useLoad } from '../../../src/parts';
import { useProfile } from '../../../src/session';
import { color, fonts, space, type } from '../../../src/theme';
import { Button, Problem } from '../../../src/ui';

const MARKS: Mark[] = ['present', 'late', 'excused', 'absent'];

export default function Attendance() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, problem, reload } = useLoad(() => Promise.all([api.event(id), api.attendance(id)]), id, true);
  const back = `/calendar/${id}` as const;
  if (!data) return <><PageTitle title={t.attendance} back={back} /><Loading problem={problem} retry={reload} /></>;
  const [event, list] = data;
  return (
    <>
      <PageTitle title={t.attendance} detail={lines(event.team, event.sport, formatWeekday(event.day))} back={back} />
      <Outdated problem={problem} retry={reload} />
      {list.cancelled ? <Text style={type.body}>{t.cancelled}</Text> : list.locked ? <Final id={id} list={list} reload={reload} />
        : !list.started ? <Text style={type.body}>{t.attendanceEarly}</Text>
          : list.players.length === 0 ? <Text style={type.body}>{t.noPlayersToMark}</Text>
            : <Open id={id} list={list} reload={reload} />}
    </>
  );
}

function Final({ id, list, reload }: { id: string; list: AttendanceList; reload: () => Promise<void> }) {
  const { role } = useProfile();
  return (
    <>
      <Text style={type.body}>{lines(t.lockedList, list.lockedBy && t.lockedBy(list.lockedBy))}</Text>
      <View>{list.players.map((p) => <Row key={p.id} title={p.fullName} side={t.marks[p.status!]} />)}</View>
      {role === 'admin' && <Confirm label={t.reopenList} help={t.reopenHelp} yes={t.reopenYes} onYes={async () => { await api.reopenAttendance(id); await reload(); }} />}
    </>
  );
}

/** Every press is saved by itself, one after the other. One that could not be saved is taken back and said, so what shows is what the academy has. */
function Open({ id, list, reload }: { id: string; list: AttendanceList; reload: () => Promise<void> }) {
  const [pressed, setPressed] = useState<Record<string, Mark>>({});
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(0);
  const [saved, setSaved] = useState(false);
  const running = useRef(0);
  const queue = useRef(Promise.resolve());
  // What the academy just answered replaces what was pressed, unless something is still on its way.
  useEffect(() => { if (running.current === 0) setPressed({}); }, [list]);

  const mark = (chosen: { id: string; status: Mark | null }[], status: Mark) => {
    const players = chosen.map((p) => p.id);
    setPressed((now) => ({ ...now, ...Object.fromEntries(players.map((p) => [p, status])) }));
    setSaving(++running.current);
    setProblem('');
    queue.current = queue.current.then(async () => {
      let failed = '';
      try { await api.mark(id, chosen.map((p) => ({ playerId: p.id, status, seen: p.status }))); } catch (error) { failed = (error as Error).message; }
      setSaving(--running.current);
      if (!failed) return setSaved(true);
      setPressed((now) => Object.fromEntries(Object.entries(now).filter(([p, m]) => !(players.includes(p) && m === status))));
      setProblem(failed);
      setSaved(false);
      await reload();
    });
  };
  const players = list.players.map((p) => ({ ...p, status: pressed[p.id] ?? p.status }));
  const unmarked = players.filter((p) => !p.status);
  const lock = async () => {
    await queue.current;
    // Also after a refusal, which mostly means that somebody else changed the list.
    try { await api.lockAttendance(id, players.map((p) => ({ playerId: p.id, status: p.status }))); } finally { await reload(); }
  };
  return (
    <>
      {unmarked.length > 0 && <Button label={t.markRest(unmarked.length)} onPress={() => mark(unmarked, 'present')} />}
      <View>
        {players.map((p) => (
          <View key={p.id} style={styles.player}>
            <View style={styles.name}>
              <Text style={styles.strong}>{p.fullName}</Text>
              <Text style={type.small}>{lines(p.injured && t.status.injured, !p.status && t.noMark)}</Text>
            </View>
            <Tabs label={p.fullName} value={p.status ?? ''} options={MARKS.map((m) => ({ value: m, label: t.marks[m] }))} onChange={(m) => mark([p], m as Mark)} />
          </View>
        ))}
      </View>
      <Problem>{problem}</Problem>
      <Text accessibilityLiveRegion="polite" style={type.small}>{saving > 0 ? t.saving : saved && !problem ? t.allSaved : ''}</Text>
      {!list.over ? <Text style={type.body}>{t.lockLater}</Text>
        : unmarked.length < players.length && (
          <Confirm label={t.lockList} yes={t.lockYes} onYes={lock}
            help={lines(t.lockHelp, unmarked.length > 0 && t.lockWithout(unmarked.map((p) => p.fullName).join(', ')))} />
        )}
    </>
  );
}

const styles = StyleSheet.create({
  player: { borderTopWidth: 1, borderTopColor: color.hairline, paddingVertical: space.m, gap: space.s },
  name: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.m },
  strong: { ...type.body, fontFamily: fonts.strong, flexShrink: 1 },
});
