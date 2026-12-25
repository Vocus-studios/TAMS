import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { api, PersonPage } from '../../../src/api';
import { ageOf } from '../../../src/dates';
import { PersonForm } from '../../../src/forms';
import { lines, ltr, t } from '../../../src/i18n';
import { Confirm, Fact, Finder, Loading, Outdated, PageTitle, Row, Section, useAction, useLoad } from '../../../src/parts';
import { Invite, RestoreButton } from '../../../src/PlayerDetails';
import { useProfile } from '../../../src/session';
import { type } from '../../../src/theme';
import { Button, Problem } from '../../../src/ui';

export default function PersonScreen() {
  const { id, invited } = useLocalSearchParams<{ id: string; invited?: string }>();
  const me = useProfile();
  const { data: person, problem, reload } = useLoad(() => api.person(id), id);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  if (!person) return <><PageTitle title={t.account} back="/home" /><Loading problem={problem} retry={reload} /></>;
  const back = `/people?role=${person.role}` as const;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.edit} detail={person.fullName} back={close} />
        <PersonForm role={person.role} initial={person} own={id === me.id} onCancel={close}
          onSave={async (values) => {
            const { invited: sent } = await api.savePerson(id, values);
            setNotice(sent === null ? '' : sent ? t.inviteSent : t.inviteFailed);
            close();
          }} />
      </>
    );
  }
  const setArchived = async (archived: boolean) => { await api.setArchived('users', id, archived); await reload(); };
  return (
    <>
      <PageTitle title={person.fullName} detail={person.archived ? t.archived : t.role[person.role]} back={back} />
      {invited && !notice && !person.activated && <Text accessibilityLiveRegion="polite" style={type.body}>{invited === 'yes' ? t.invited(person.email) : t.notInvited(person.email)}</Text>}
      {notice ? <Text accessibilityLiveRegion="polite" style={type.body}>{notice}</Text> : null}
      <Outdated problem={problem} retry={reload} />
      {!person.archived && <Button label={t.edit} onPress={() => setEditing(true)} />}
      <Fact label={t.email} value={ltr(person.email)} />
      <Fact label={t.phone} value={person.phone && ltr(person.phone)} />
      {person.role === 'coach' && <Fact label={t.qualifications} value={person.qualifications} />}
      {!person.activated && !person.archived && <Invite id={id} />}
      {person.role === 'coach' && (
        <Section title={t.teams}>
          {person.teams.length === 0 ? <Text style={type.body}>{t.noTeams}</Text> : <View>{person.teams.map((team) => <Row key={team.id} title={team.name} detail={lines(team.sport, t.playerCount(team.players))} href={`/teams/${team.id}`}
            actions={<Confirm label={t.remove} help={t.removeCoachHelp} yes={t.remove} onYes={async () => { await api.removeCoach(team.id, id); await reload(); }} />} />)}</View>}
        </Section>
      )}
      {person.role === 'parent' && <Children parent={person} onChanged={reload} />}
      {person.archived ? <RestoreButton onRestore={() => setArchived(false)} />
        : id !== me.id && <Confirm label={t.archive} help={person.role === 'coach' ? t.archiveCoach : t.archivePerson} yes={t.archive} onYes={() => setArchived(true)} />}
    </>
  );
}

function Children({ parent, onChanged }: { parent: PersonPage; onChanged: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const { problem, run } = useAction();
  const change = (work: () => Promise<unknown>) => run(async () => { await work(); await onChanged(); setAdding(false); });
  return (
    <Section title={t.players}>
      {parent.children.length === 0 && <Text style={type.body}>{t.noChildrenLinked}</Text>}
      <View>
        {parent.children.map((c) => (
          <Row key={c.id} title={c.fullName} href={`/players/${c.id}`} actions={<Confirm label={t.unlink} help={t.removeHelp} yes={t.unlink} onYes={async () => { await api.unlinkParent(c.id, parent.id); await onChanged(); }} />} />
        ))}
      </View>
      <Problem>{problem}</Problem>
      {!parent.archived && !adding && <Button quiet label={t.linkPlayer} onPress={() => setAdding(true)} />}
      {adding && (
        <>
          <Finder label={t.searchPlayers} load={(search) => api.players({ search })} skip={(p) => parent.children.some((c) => c.id === p.id)}
            row={(p) => ({ title: p.fullName, detail: p.teams ?? t.noTeams, side: t.age(ageOf(p.dateOfBirth)), onPress: () => void change(() => api.linkParent(p.id, parent.id)) })} />
          <Button quiet label={t.cancel} onPress={() => setAdding(false)} />
        </>
      )}
    </Section>
  );
}
