import { useRouter } from 'expo-router';
import { api } from '../../../src/api';
import { ageOf } from '../../../src/dates';
import { lines, t } from '../../../src/i18n';
import { Finder, PageTitle, Select, useFilter, useLoad } from '../../../src/parts';
import { Button, Choice } from '../../../src/ui';

const bands: [number, number][] = [[0, 7], [8, 10], [11, 13], [14, 17], [18, 120]];
const bandName = ([from, to]: [number, number]) => (from === 0 ? t.agesTo(to) : to === 120 ? t.agesFrom(from) : t.ages(from, to));

export default function Players() {
  const router = useRouter();
  const [search, setSearch] = useFilter('search');
  const [teamId, setTeam] = useFilter('team');
  const [band, setBand] = useFilter('ages');
  const [archived, setArchived] = useFilter('archived');
  const { data: teams } = useLoad(() => api.teams());
  const [minAge, maxAge] = bands[Number(band)] && band !== '' ? bands[Number(band)]! : [undefined, undefined];
  return (
    <>
      <PageTitle title={t.players} back="/home" />
      <Button label={t.addPlayer} onPress={() => router.push('/players/new')} />
      <Select label={t.teams} value={teamId} onChange={setTeam} options={[{ value: '', label: t.allTeams }, ...(teams ?? []).map((team) => ({ value: team.id, label: team.name, detail: team.sport }))]} />
      <Select label={t.ageGroup} value={band} onChange={setBand} options={[{ value: '', label: t.allAges }, ...bands.map((b, i) => ({ value: String(i), label: bandName(b) }))]} />
      <Choice role="checkbox" label={t.showArchived} selected={archived === 'true'} onPress={() => setArchived(archived ? '' : 'true')} />
      <Finder label={t.searchPlayers} initial={search} onSearch={setSearch} filterKey={teamId + band + archived}
        load={(term) => api.players({ search: term, teamId, minAge, maxAge, archived })}
        row={(p) => ({ title: p.fullName, detail: lines(p.teams ?? t.noTeams, p.coaches && t.coachedBy(p.coaches)), side: t.age(ageOf(p.dateOfBirth)), href: `/players/${p.id}` })} />
    </>
  );
}
