import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { api } from '../../../src/api';
import { lines, t, written } from '../../../src/i18n';
import { Fact, Form, Loading, PageTitle, useLoad } from '../../../src/parts';
import { type } from '../../../src/theme';
import { Choice, Field } from '../../../src/ui';

/** Only has to differ from every other message, not be hard to guess. */
const newId = () => 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

/** Written first, then shown with the number of people it reaches, because it cannot be taken back. */
export default function NewMessage() {
  const router = useRouter();
  const { teamId } = useLocalSearchParams<{ teamId?: string }>();
  const { data: teams, problem, reload } = useLoad(() => api.teams());
  const [chosen, setChosen] = useState<string[]>(teamId ? [teamId] : []);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [people, setPeople] = useState(0);
  const id = useRef('');
  if (!teams) return <><PageTitle title={t.sendMessage} back="/notifications" /><Loading problem={problem} retry={reload} /></>;
  const to = teams.filter((team) => chosen.includes(team.id));

  if (people > 0) {
    const send = async () => {
      // The same id when it is pressed again after a lost answer, so nobody gets it twice.
      await api.sendMessage({ id: id.current, teamIds: to.map((team) => team.id), title: title.trim(), text: text.trim() });
      router.replace(`/notifications/sent/${id.current}`);
    };
    return (
      <>
        <PageTitle title={title.trim()} back={() => setPeople(0)} />
        <Text style={type.body}>{written(text.trim())}</Text>
        <Fact label={t.messageTo} value={lines(...to.map((team) => t.teamOf(team.name, team.sport)))} />
        <Text style={type.body}>{t.reaches(people)}</Text>
        <Form submit={t.sendNow} cancel={t.changeMessage} check={() => ''} onSubmit={send} onCancel={() => setPeople(0)}>{null}</Form>
      </>
    );
  }
  const next = async () => {
    const found = await api.audience(to.map((team) => team.id));
    if (found.people === 0) throw new Error(t.nobodyToTell);
    id.current = newId();
    setPeople(found.people);
  };
  return (
    <>
      <PageTitle title={t.sendMessage} back="/notifications" />
      {teams.length === 0 ? <Text style={type.body}>{t.noTeamsYet}</Text> : (
        <Form submit={t.toContinue} check={() => (to.length === 0 ? t.needMessageTeam : title.trim().length < 2 || !text.trim() ? t.needMessage : '')} onSubmit={next}>
          <View>
            <Text style={type.small}>{t.messageTo}</Text>
            {teams.map((team) => (
              <Choice key={team.id} role="checkbox" label={team.name} detail={team.sport} selected={chosen.includes(team.id)}
                onPress={() => setChosen(chosen.includes(team.id) ? chosen.filter((c) => c !== team.id) : [...chosen, team.id])} />
            ))}
          </View>
          <Field label={t.messageTitle} value={title} onChangeText={setTitle} maxLength={80} />
          <Field multiline label={t.messageText} value={text} onChangeText={setText} maxLength={1000} />
        </Form>
      )}
    </>
  );
}
