import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { api, View as Shown } from '../../../src/api';
import { addDays, addMonths } from '../../../src/dates';
import { EventRows, Month } from '../../../src/Events';
import { typeOptions } from '../../../src/forms';
import { formatFullDay, formatMonth, formatShortDay, formatShortDayYear, t } from '../../../src/i18n';
import { Loading, Outdated, PageTitle, Select, Tabs, useLoad } from '../../../src/parts';
import { useProfile } from '../../../src/session';
import { space, type } from '../../../src/theme';
import { Button } from '../../../src/ui';

const VIEWS: Shown[] = ['day', 'week', 'month'];

export default function CalendarScreen() {
  const router = useRouter();
  const { role } = useProfile();
  const staff = role === 'admin' || role === 'coach';
  const { view: wanted, day = '', teamId = '', coachId = '', type: kind = '' } = useLocalSearchParams<Record<string, string>>();
  const view = VIEWS.find((v) => v === wanted) ?? 'week';
  const filters = { teamId, coachId, type: kind };
  const asked = JSON.stringify([view, day, filters]);
  const { data, problem, reload } = useLoad(() => api.calendar(view, { day, ...filters }).then((found) => ({ ...found, view, asked })), asked, true);
  const go = (params: Record<string, string>) => router.setParams(params);
  if (!data) return <><PageTitle title={t.calendar} back="/home" /><Loading problem={problem} retry={reload} /></>;

  // Counted from the day that was asked for, not the last one that arrived, so quick presses all count.
  const from = day || data.today;
  const step = (by: 1 | -1) => go({ day: view === 'month' ? addMonths(from, by) : addDays(from, view === 'week' ? by * 7 : by) });
  const arrived = data.asked === asked;
  const title = data.view === 'day' ? formatFullDay(data.day) : data.view === 'month' ? formatMonth(data.day) : t.dayRange((data.from.slice(0, 4) === data.to.slice(0, 4) ? formatShortDay : formatShortDayYear)(data.from), formatShortDayYear(data.to));
  return (
    <>
      <PageTitle title={t.calendar} back="/home" />
      {arrived && <Outdated problem={problem} retry={reload} />}
      {staff && <Button label={t.addSession} onPress={() => router.push({ pathname: '/calendar/new', params: { day: data.view === 'day' || data.day > data.today ? data.day : data.today } })} />}
      <View>
        <Tabs label={t.showBy} value={view} options={VIEWS.map((value) => ({ value, label: t.views[value] }))} onChange={(value) => go({ view: value })} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: space.s }}>
          <Button quiet label={t.previous} onPress={() => step(-1)} />
          <Button quiet label={t.today} onPress={() => (day ? go({ day: '' }) : void reload())} />
          <Button quiet label={t.next} onPress={() => step(1)} />
        </View>
        {arrived && <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[type.heading, { paddingTop: space.s }]}>{title}</Text>}
      </View>
      {staff && <Filters filters={filters} onChange={go} />}
      {!arrived ? <Loading problem={problem} retry={reload} /> : data.view === 'month' ? <Month calendar={data} filters={filters} /> : <EventRows events={data.events} titled={data.view === 'week'} />}
      {arrived && data.events.length === 0 && <Text style={type.body}>{t.nothingPlanned}</Text>}
    </>
  );
}

function Filters({ filters, onChange }: { filters: { teamId: string; coachId: string; type: string }; onChange: (params: Record<string, string>) => void }) {
  const used = Object.values(filters).some(Boolean);
  const [open, setOpen] = useState(false);
  const { data: options, problem, reload } = useLoad(async () => (open || used ? api.eventOptions() : null), String(open || used));
  const teams = options?.teams ?? [];
  const coaches = [...new Map(teams.flatMap((team) => team.coaches).map((c) => [c.id, c.fullName]))].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const gone = options && ((filters.teamId && !teams.some((x) => x.id === filters.teamId)) || (filters.coachId && !coaches.some((c) => c.value === filters.coachId)));
  const names = [teams.find((x) => x.id === filters.teamId)?.name, coaches.find((c) => c.value === filters.coachId)?.label, typeOptions.find((x) => x.value === filters.type)?.label, gone && t.filterGone].filter(Boolean);
  return (
    <View style={{ gap: space.m }}>
      {/* What is filtered stays visible, so a short list is never mistaken for a quiet week. */}
      {!open && used && !options && <Loading problem={problem} retry={reload} />}
      {!open && names.length > 0 && <Text style={type.body}>{names.join('\n')}</Text>}
      <View style={{ flexDirection: 'row', columnGap: space.l }}>
        <Button quiet label={open ? t.hideFilter : used ? t.filterOn : t.filter} onPress={() => setOpen(!open)} />
        {used && <Button quiet label={t.clearFilter} onPress={() => onChange({ teamId: '', coachId: '', type: '' })} />}
      </View>
      {open && (!options ? <Loading problem={problem} retry={reload} /> : (
        <>
          <Select label={t.team} value={filters.teamId} onChange={(teamId) => onChange({ teamId })} options={[{ value: '', label: t.allTeams }, ...teams.map((x) => ({ value: x.id, label: x.name, detail: x.sport }))]} />
          <Select label={t.coach} value={filters.coachId} onChange={(coachId) => onChange({ coachId })} options={[{ value: '', label: t.allCoaches }, ...coaches]} />
          <Select label={t.sessionType} value={filters.type} onChange={(value) => onChange({ type: value })} options={[{ value: '', label: t.allTypes }, ...typeOptions]} />
        </>
      ))}
    </View>
  );
}
