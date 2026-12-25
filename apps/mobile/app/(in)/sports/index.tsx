import { useRouter } from 'expo-router';
import { api } from '../../../src/api';
import { ageLine } from '../../../src/dates';
import { t } from '../../../src/i18n';
import { Finder, PageTitle, useFilter } from '../../../src/parts';
import { Button, Choice } from '../../../src/ui';

export default function Sports() {
  const router = useRouter();
  const [search, setSearch] = useFilter('search');
  const [archived, setArchived] = useFilter('archived');
  return (
    <>
      <PageTitle title={t.sports} back="/home" />
      <Button label={t.addSport} onPress={() => router.push('/sports/new')} />
      <Choice role="checkbox" label={t.showArchived} selected={archived === 'true'} onPress={() => setArchived(archived ? '' : 'true')} />
      <Finder label={t.searchSports} initial={search} onSearch={setSearch} filterKey={archived}
        load={(term) => api.sports({ search: term, archived })}
        row={(s) => ({ title: s.name, detail: ageLine(s), href: `/sports/${s.id}` })} />
    </>
  );
}
