import { useLocalSearchParams, useRouter } from 'expo-router';
import { EventForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';

export default function NewEvent() {
  const router = useRouter();
  const { day } = useLocalSearchParams<{ day?: string }>();
  return <><PageTitle title={t.addSession} back="/calendar" /><EventForm day={day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined} onSaved={(id) => router.replace(`/calendar/${id}`)} /></>;
}
