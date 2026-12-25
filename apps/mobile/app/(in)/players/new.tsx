import { useRouter } from 'expo-router';
import { PlayerForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';

export default function NewPlayer() {
  const router = useRouter();
  return <><PageTitle title={t.addPlayer} back="/players" /><PlayerForm onSaved={(id) => router.replace(`/players/${id}`)} /></>;
}
