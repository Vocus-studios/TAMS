import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { api } from '../../../src/api';
import { VenueForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { Confirm, Fact, Loading, Outdated, PageTitle, useLoad } from '../../../src/parts';
import { RestoreButton } from '../../../src/PlayerDetails';
import { Button } from '../../../src/ui';

export default function VenueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: venue, problem, reload } = useLoad(() => api.venue(id), id);
  const [editing, setEditing] = useState(false);
  if (!venue) return <><PageTitle title={t.venue} back="/venues" /><Loading problem={problem} retry={reload} /></>;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.edit} detail={venue.name} back={close} />
        <VenueForm initial={venue} onSaved={close} onCancel={close} />
      </>
    );
  }
  const setArchived = async (archived: boolean) => { await api.setArchived('venues', id, archived); await reload(); };
  return (
    <>
      <PageTitle title={venue.name} detail={venue.archived ? t.archived : undefined} back="/venues" />
      <Outdated problem={problem} retry={reload} />
      {!venue.archived && <Button label={t.edit} onPress={() => setEditing(true)} />}
      <Fact label={t.address} value={venue.address} />
      {venue.archived ? <RestoreButton onRestore={() => setArchived(false)} />
        : <Confirm label={t.archive} help={t.archiveVenue} yes={t.archive} onYes={() => setArchived(true)} />}
    </>
  );
}
