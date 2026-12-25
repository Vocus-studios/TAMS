import { useRouter } from 'expo-router';
import { SportForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';

export default function NewSport() {
  const router = useRouter();
  return <><PageTitle title={t.addSport} back="/sports" /><SportForm onSaved={(id) => router.replace(`/sports/${id}`)} /></>;
}
