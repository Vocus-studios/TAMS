import { Text, View } from 'react-native';
import { api, ReminderSettings } from '../../../src/api';
import { t } from '../../../src/i18n';
import { Loading, Outdated, PageTitle, useAction, useLoad } from '../../../src/parts';
import { type } from '../../../src/theme';
import { Choice, Problem } from '../../../src/ui';

export default function Reminders() {
  const { data, problem, reload } = useLoad(api.reminders);
  const saving = useAction();
  const change = (part: Partial<ReminderSettings>) => void saving.run(async () => { await api.saveReminders({ ...data!, ...part }); await reload(); });
  return (
    <>
      <PageTitle title={t.reminders} back="/notifications" />
      <Text style={type.body}>{t.remindersHelp}</Text>
      {!data ? <Loading problem={problem} retry={reload} /> : (
        <View>
          <Outdated problem={problem} retry={reload} />
          <Choice role="checkbox" label={t.remindDay} selected={data.remindDay} onPress={() => change({ remindDay: !data.remindDay })} />
          <Choice role="checkbox" label={t.remindHour} selected={data.remindHour} onPress={() => change({ remindHour: !data.remindHour })} />
        </View>
      )}
      <Problem>{saving.problem}</Problem>
    </>
  );
}
