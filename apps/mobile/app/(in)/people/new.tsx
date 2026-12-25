import { useLocalSearchParams, useRouter } from 'expo-router';
import { api } from '../../../src/api';
import { PersonForm } from '../../../src/forms';
import { t } from '../../../src/i18n';
import { PageTitle } from '../../../src/parts';
import { staffRole } from './index';

export default function NewPerson() {
  const router = useRouter();
  const role = staffRole(useLocalSearchParams<{ role?: string }>().role);
  return (
    <>
      <PageTitle title={t.addPerson[role]} back={`/people?role=${role}`} />
      <PersonForm role={role} onSave={async (values) => {
        const { id, invited } = await api.addPerson(role, values);
        router.replace(`/people/${id}?invited=${invited ? 'yes' : 'no'}`);
      }} />
    </>
  );
}
