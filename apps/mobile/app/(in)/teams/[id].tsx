import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { api, TeamPage } from '../../../src/api';
import { ageLine, ageOf } from '../../../src/dates';
import { TeamForm } from '../../../src/forms';
import { lines, ltr, t } from '../../../src/i18n';
import { Confirm, Finder, Loading, Outdated, PageTitle, Row, Section, useAction, useLoad } from '../../../src/parts';
import { RestoreButton } from '../../../src/PlayerDetails';
import { useProfile } from '../../../src/session';
import { type } from '../../../src/theme';
import { Button, Problem } from '../../../src/ui';

export default function TeamScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { role } = useProfile();
  const router = useRouter();
  const { data: team, problem, reload } = useLoad(() => api.team(id), id);
  const [editing, setEditing] = useState(false);
  const admin = role === 'admin';
  const back = admin ? '/teams' : '/home';
  if (!team) return <><PageTitle title={t.teams} back={back} /><Loading problem={problem} retry={reload} /></>;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.edit} detail={team.name} back={close} />
        <TeamForm initial={team} onSaved={close} onCancel={close} />
      </>
    );
  }
  const setArchived = async (archived: boolean) => { await api.setArchived('teams', id, archived); await reload(); };
  const canChange = admin && !team.archived;
  return (
    <>
      <PageTitle title={team.name} detail={lines(team.sport, team.archived ? t.archived : ageLine(team))} back={back} />
      <Outdated problem={problem} retry={reload} />
      {canChange && <Button label={t.edit} onPress={() => setEditing(true)} />}
      {(admin || role === 'coach') && !team.archived && <Button quiet label={t.sendMessage} onPress={() => router.push(`/notifications/new?teamId=${id}`)} />}
      <Coaches team={team} canChange={canChange} onChanged={reload} />
      {role !== 'parent' && <Roster team={team} canChange={canChange} staff={admin || role === 'coach'} onChanged={reload} />}
      {admin && (team.archived ? <RestoreButton onRestore={() => setArchived(false)} />
        : <Confirm label={t.archive} help={t.archiveTeam} yes={t.archive} onYes={() => setArchived(true)} />)}
    </>
  );
}

function Coaches({ team, canChange, onChanged }: { team: TeamPage; canChange: boolean; onChanged: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const { problem, run } = useAction();
  const change = (work: () => Promise<unknown>) => run(async () => { await work(); await onChanged(); setAdding(false); });
  return (
    <Section title={t.coaches}>
      {team.coaches.length === 0 && <Text style={type.body}>{t.noCoaches}</Text>}
      <View>
        {team.coaches.map((c) => (
          <Row key={c.id} title={c.fullName} detail={lines(c.phone && ltr(c.phone), c.email && ltr(c.email))} href={canChange ? `/people/${c.id}` : undefined}
            actions={canChange && <Confirm label={t.remove} help={t.removeCoachHelp} yes={t.remove} onYes={async () => { await api.removeCoach(team.id, c.id); await onChanged(); }} />} />
        ))}
      </View>
      <Problem>{problem}</Problem>
      {canChange && !adding && <Button quiet label={t.addCoach} onPress={() => setAdding(true)} />}
      {adding && (
        <>
          <Finder label={t.searchCoaches} load={(search) => api.people({ role: 'coach', search })} skip={(p) => team.coaches.some((c) => c.id === p.id)}
            row={(p) => ({ title: p.fullName, detail: p.qualifications ?? ltr(p.email), onPress: () => void change(() => api.addCoach(team.id, p.id)) })} />
          <Button quiet label={t.cancel} onPress={() => setAdding(false)} />
        </>
      )}
    </Section>
  );
}

function Roster({ team, canChange, staff, onChanged }: { team: TeamPage; canChange: boolean; staff: boolean; onChanged: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const { problem, run } = useAction();
  const change = (work: () => Promise<unknown>) => run(async () => { await work(); await onChanged(); });
  return (
    <Section title={t.roster}>
      {team.players.length === 0 && <Text style={type.body}>{t.noRoster}</Text>}
      <View>
        {team.players.map((p) => (
          <Row key={p.id} title={p.fullName} detail={p.dateOfBirth && t.age(ageOf(p.dateOfBirth))} side={p.status && t.status[p.status]} tone={p.status === 'injured' ? 'solid' : 'plain'} href={staff ? `/players/${p.id}` : undefined}
            actions={canChange && (
              <>
                <Button quiet label={p.status === 'injured' ? t.markActive : t.markInjured} onPress={() => void change(() => api.setInTeam(team.id, p.id, p.status === 'injured' ? 'active' : 'injured'))} />
                <Confirm label={t.remove} help={t.removeHelp} yes={t.remove} onYes={async () => { await api.removeFromTeam(team.id, p.id); await onChanged(); }} />
              </>
            )} />
        ))}
      </View>
      <Problem>{problem}</Problem>
      {canChange && !adding && <Button quiet label={t.addToRoster} onPress={() => setAdding(true)} />}
      {adding && (
        <>
          <Finder label={t.searchPlayers} 
            load={(search) => api.players({ search })} skip={(p) => team.players.some((r) => r.id === p.id)}
            row={(p) => ({ title: p.fullName, detail: p.teams ?? t.noTeams, side: t.age(ageOf(p.dateOfBirth)), onPress: () => void change(() => api.setInTeam(team.id, p.id, 'active')) })} />
          <Button quiet label={t.done} onPress={() => setAdding(false)} />
        </>
      )}
    </Section>
  );
}
