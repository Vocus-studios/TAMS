import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { api } from '../../../src/api';
import { ageLine } from '../../../src/dates';
import { SportForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { Confirm, Fact, Loading, Outdated, PageTitle, useLoad } from '../../../src/parts';
import { RestoreButton } from '../../../src/PlayerDetails';
import { Button } from '../../../src/ui';

export default function SportScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { data: sport, problem, reload } = useLoad(() => api.sport(id), id);
  const [editing, setEditing] = useState(false);
  if (!sport) return <><PageTitle title={t.sport} back="/sports" /><Loading problem={problem} retry={reload} /></>;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.edit} detail={sport.name} back={close} />
        <SportForm initial={sport} onSaved={close} onCancel={close} />
      </>
    );
  }
  const setArchived = async (archived: boolean) => { await api.setArchived('sports', id, archived); await reload(); };
  return (
    <>
      <PageTitle title={sport.name} detail={sport.archived ? t.archived : ageLine(sport)} back="/sports" />
      <Outdated problem={problem} retry={reload} />
      {!sport.archived && <Button label={t.edit} onPress={() => setEditing(true)} />}
      <Fact label={t.description} value={sport.description} />
      {sport.archived ? <RestoreButton onRestore={() => setArchived(false)} />
        : <Confirm label={t.archive} help={t.archiveSport} yes={t.archive} onYes={() => setArchived(true)} />}
      <Confirm label={t.deleteForever} help={t.deleteSport} yes={t.deleteSportYes} onYes={async () => { await api.deleteSport(id); router.replace('/sports'); }} />
    </>
  );
}
