import { useRouter } from 'expo-router';
import { TeamForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';

export default function NewTeam() {
  const router = useRouter();
  return <><PageTitle title={t.addTeam} back="/teams" /><TeamForm onSaved={(id) => router.replace(`/teams/${id}`)} /></>;
}
