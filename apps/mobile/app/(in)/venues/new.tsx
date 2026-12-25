import { useRouter } from 'expo-router';
import { VenueForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';

export default function NewVenue() {
  const router = useRouter();
  return <><PageTitle title={t.addVenue} back="/venues" /><VenueForm onSaved={(id) => router.replace(`/venues/${id}`)} /></>;
}
