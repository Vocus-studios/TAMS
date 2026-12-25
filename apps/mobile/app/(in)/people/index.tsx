import { useLocalSearchParams, useRouter } from 'expo-router';
import { api, Role } from '../../../src/api';
import { lines, ltr, t } from '../../../src/i18n';
import { Finder, PageTitle, Select, useFilter, useLoad } from '../../../src/parts';
import { Button, Choice } from '../../../src/ui';

export const staffRole = (value?: string): Exclude<Role, 'player'> => (value === 'coach' || value === 'admin' ? value : 'parent');

export default function People() {
  const router = useRouter();
  const role = staffRole(useLocalSearchParams<{ role?: string }>().role);
  const [search, setSearch] = useFilter('search');
  const [teamId, setTeam] = useFilter('team');
  const [sportId, setSport] = useFilter('sport');
  const [archived, setArchived] = useFilter('archived');
  const { data: teams } = useLoad(() => api.teams());
  const { data: sports } = useLoad(() => api.sports());
  return (
    <>
      <PageTitle title={t.people[role]} back="/home" />
      <Button label={t.addPerson[role]} onPress={() => router.push(`/people/new?role=${role}`)} />
      {role === 'coach' && <Select label={t.sports} value={sportId} onChange={setSport} options={[{ value: '', label: t.allSports }, ...(sports ?? []).map((sport) => ({ value: sport.id, label: sport.name }))]} />}
      {role === 'coach' && <Select label={t.teams} value={teamId} onChange={setTeam} options={[{ value: '', label: t.allTeams }, ...(teams ?? []).map((team) => ({ value: team.id, label: team.name, detail: team.sport }))]} />}
      <Choice role="checkbox" label={t.showArchived} selected={archived === 'true'} onPress={() => setArchived(archived ? '' : 'true')} />
      <Finder key={role} label={role === 'coach' ? t.searchCoaches : t.searchPeople} initial={search} onSearch={setSearch} filterKey={teamId + sportId + archived}
        load={(term) => api.people({ role, search: term, teamId, sportId, archived })}
        row={(p) => ({ title: p.fullName, detail: role === 'coach' ? lines(p.teams ?? t.noTeams, ltr(p.email), p.qualifications) : ltr(p.email), side: p.sports ?? undefined, tone: 'tint', href: `/people/${p.id}` })} />
    </>
  );
}
