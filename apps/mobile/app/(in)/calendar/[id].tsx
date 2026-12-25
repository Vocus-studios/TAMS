import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../../src/api';
import { EventForm } from '../../../src/forms';
import { formatClock, formatFullDay, formatWeekday, lines, t } from '../../../src/i18n';
import { Confirm, Fact, Loading, Outdated, PageTitle, Row, useLoad } from '../../../src/parts';
import { useProfile } from '../../../src/session';
import { Button } from '../../../src/ui';

export default function EventScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useProfile();
  const [editing, setEditing] = useState(false);
  const { data: event, problem, reload } = useLoad(() => api.event(id), id, !editing);
  if (!event) return <><PageTitle title={t.session} back="/calendar" /><Loading problem={problem} retry={reload} /></>;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.editSession} detail={lines(event.team, formatWeekday(event.day))} back={close} />
        <EventForm initial={event} onSaved={close} onCancel={close} />
      </>
    );
  }
  const staff = role === 'admin' || role === 'coach';
  const canChange = staff && !event.cancelled && !event.locked;
  const cancel = (following: boolean) => async () => { await api.cancelEvent(event, following); await reload(); };
  const end = formatClock(event.to);
  return (
    <>
      <PageTitle title={t.types[event.type]} detail={event.cancelled ? t.cancelled : undefined} back="/calendar" />
      <Outdated problem={problem} retry={reload} />
      {canChange && <Button label={t.edit} onPress={() => setEditing(true)} />}
      <Fact label={t.date} value={formatFullDay(event.day)} />
      <Fact label={t.time} value={t.timeRange(formatClock(event.from), event.to <= event.from ? t.endsNextDay(end) : end)} />
      <Fact label={t.venue} value={lines(event.venue, event.address)} />
      <Fact label={t.coach} value={event.coach ?? t.needsCoach} />
      {staff && event.later > 0 && <Fact label={t.repeats} value={t.laterInSeries(event.later)} />}
      {!staff && event.started && !event.cancelled && <OwnAttendance id={id} />}
      <View>
        {staff && event.started && !event.cancelled && <Row title={event.locked ? t.attendance : t.takeAttendance} detail={event.locked ? t.lockedList : undefined} href={`/attendance/${id}`} />}
        <Row title={event.team} detail={event.sport ?? t.team} href={`/teams/${event.teamId}`} />
      </View>
      {canChange && !event.started && (
        <View>
          <Confirm label={t.cancelSession} help={t.cancelSessionHelp} yes={t.cancelYes} no={t.keep} onYes={cancel(false)} />
          {event.later > 0 && <Confirm label={t.cancelLater(event.later)} help={t.cancelLaterHelp(event.later + 1)} yes={t.cancelLaterYes} no={t.keep} onYes={cancel(true)} />}
        </View>
      )}
    </>
  );
}

/** What a family sees: its own players, once the coach has confirmed the list. */
function OwnAttendance({ id }: { id: string }) {
  const { data, problem, reload } = useLoad(() => api.attendance(id), id, true);
  if (!data) return <Loading problem={problem} retry={reload} />;
  const marked = data.players.filter((p) => p.status);
  return marked.length ? <Fact label={t.attendance} value={lines(...marked.map((p) => t.markOf(p.fullName, t.marks[p.status!])))} /> : null;
}
