import { useRouter } from 'expo-router';
import { api } from '../../../src/api';
import { t } from '../../../src/i18n';
import { Finder, PageTitle, useFilter } from '../../../src/parts';
import { Button, Choice } from '../../../src/ui';

export default function Venues() {
  const router = useRouter();
  const [search, setSearch] = useFilter('search');
  const [archived, setArchived] = useFilter('archived');
  return (
    <>
      <PageTitle title={t.venues} back="/home" />
      <Button label={t.addVenue} onPress={() => router.push('/venues/new')} />
      <Choice role="checkbox" label={t.showArchived} selected={archived === 'true'} onPress={() => setArchived(archived ? '' : 'true')} />
      <Finder label={t.searchVenues} initial={search} onSearch={setSearch} filterKey={archived}
        load={(term) => api.venues({ search: term, archived })}
        row={(s) => ({ title: s.name, detail: s.address, href: `/venues/${s.id}` })} />
    </>
  );
}
