import { useRouter } from 'expo-router';
import { api } from '../../../src/api';
import { ageLine } from '../../../src/dates';
import { t } from '../../../src/i18n';
import { Finder, PageTitle, Select, useFilter, useLoad } from '../../../src/parts';
import { Button, Choice } from '../../../src/ui';

export default function Teams() {
  const router = useRouter();
  const [search, setSearch] = useFilter('search');
  const [sportId, setSport] = useFilter('sport');
  const [archived, setArchived] = useFilter('archived');
  const { data: sports } = useLoad(() => api.sports());
  return (
    <>
      <PageTitle title={t.teams} back="/home" />
      <Button label={t.addTeam} onPress={() => router.push('/teams/new')} />
      <Select label={t.sport} value={sportId} onChange={setSport} options={[{ value: '', label: t.allSports }, ...(sports ?? []).map((s) => ({ value: s.id, label: s.name }))]} />
      <Choice role="checkbox" label={t.showArchived} selected={archived === 'true'} onPress={() => setArchived(archived ? '' : 'true')} />
      <Finder label={t.searchTeams} initial={search} onSearch={setSearch} filterKey={sportId + archived}
        load={(term) => api.teams({ search: term, sportId, archived })}
        row={(team) => ({ title: team.name, detail: ageLine(team), side: team.sport, href: `/teams/${team.id}` })} />
    </>
  );
}
