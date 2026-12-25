import { Text, View } from 'react-native';
import { useState } from 'react';
import { api, PlayerPage } from './api';
import { ageOf } from './dates';
import { Enrolments } from './Enrolments';
import { PlayerForm } from './forms';
import { formatDay, lines, ltr, t } from './i18n';
import { Confirm, Fact, Finder, Form, Loading, Outdated, PageTitle, Row, Section, useAction, useLoad } from './parts';
import { useProfile } from './session';
import { type } from './theme';
import { Button, Field, Problem } from './ui';

/** One player as administrators, their coaches, their parents and they themselves see it. The API decides what is in it. */
export function PlayerDetails({ id, titled }: { id: string; titled?: boolean }) {
  const { role } = useProfile();
  const { data: player, problem, reload } = useLoad(() => api.player(id), id);
  const [editing, setEditing] = useState(false);
  if (!player) return <>{titled && <PageTitle title={t.role.player} back="/home" />}<Loading problem={problem} retry={reload} /></>;
  if (editing) {
    const close = () => { setEditing(false); void reload(); };
    return (
      <>
        <PageTitle title={t.edit} detail={player.fullName} back={close} />
        <PlayerForm initial={player} onSaved={close} onCancel={close} />
      </>
    );
  }
  const admin = role === 'admin';
  const staff = admin || role === 'coach';
  return (
    <>
      {titled && <PageTitle title={player.fullName} detail={player.archived ? t.archived : t.age(ageOf(player.dateOfBirth))} back={admin ? '/players' : '/home'} />}
      <Outdated problem={problem} retry={reload} />
      {admin && !player.archived && <Button label={t.edit} onPress={() => setEditing(true)} />}
      <Fact label={t.attendance} value={t.attended(player.attendance)} />
      <Fact label={t.birthDate} value={formatDay(player.dateOfBirth)} />
      <Fact label={t.contactPhone} value={player.phone && ltr(player.phone)} />
      <Fact label={t.contactEmail} value={player.email && ltr(player.email)} />
      <Fact label={t.medical} value={player.medicalNotes || t.noMedical} />
      <Section title={t.teams}>
        {player.teams.length === 0 ? <Text style={type.body}>{t.noTeams}</Text>
          : <View>{player.teams.map((team) => <Row key={team.id} title={team.name} detail={lines(team.sport, team.coaches && t.coachedBy(team.coaches))} side={t.status[team.status]} href={role === 'coach' ? undefined : `/teams/${team.id}`}
            actions={admin && <Confirm label={t.remove} help={t.removeHelp} yes={t.remove} onYes={async () => { await api.removeFromTeam(team.id, player.id); await reload(); }} />} />)}</View>}
      </Section>
      <Enrolments player={player} canEdit={role !== 'coach' && !player.archived} onChanged={reload} />
      {staff && <Guardians player={player} admin={admin} onChanged={reload} />}
      {admin && <SignInAccount player={player} onChanged={reload} />}
      {admin && (player.archived
        ? <RestoreButton onRestore={async () => { await api.setArchived('players', id, false); await reload(); }} />
        : <Confirm label={t.archive} help={t.archivePlayer} yes={t.archive} onYes={async () => { await api.setArchived('players', id, true); await reload(); }} />)}
    </>
  );
}

export function RestoreButton({ onRestore }: { onRestore: () => Promise<unknown> }) {
  const { busy, problem, run } = useAction();
  return <><Problem>{problem}</Problem><Button label={t.restore} busy={busy} onPress={() => void run(onRestore)} /></>;
}

function Guardians({ player, admin, onChanged }: { player: PlayerPage; admin: boolean; onChanged: () => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const { problem, run } = useAction();
  const change = (work: () => Promise<unknown>) => run(async () => { await work(); await onChanged(); setAdding(false); });
  return (
    <Section title={t.guardians}>
      {player.guardians.length === 0 && <Text style={type.body}>{t.noGuardians}</Text>}
      <View>
        {player.guardians.map((g) => (
          <Row key={g.id} title={g.fullName} detail={lines(g.phone && ltr(g.phone), ltr(g.email))} href={admin ? `/people/${g.id}` : undefined}
            actions={admin && <Confirm label={t.unlink} help={t.removeHelp} yes={t.unlink} onYes={async () => { await api.unlinkParent(player.id, g.id); await onChanged(); }} />} />
        ))}
      </View>
      <Problem>{problem}</Problem>
      {admin && !player.archived && !adding && <Button quiet label={t.linkParent} onPress={() => setAdding(true)} />}
      {adding && (
        <>
          <Finder label={t.searchPeople} load={(search) => api.people({ role: 'parent', search })} skip={(p) => player.guardians.some((g) => g.id === p.id)}
            row={(p) => ({ title: p.fullName, detail: ltr(p.email), onPress: () => void change(() => api.linkParent(player.id, p.id)) })} />
          <Button quiet label={t.cancel} onPress={() => setAdding(false)} />
        </>
      )}
    </Section>
  );
}

function SignInAccount({ player, onChanged }: { player: PlayerPage; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  const open = () => { setEmail(player.account?.email ?? player.email ?? ''); setNotice(''); setEditing(true); };
  return (
    <Section title={t.signInAccount}>
      {editing ? (
        <Form submit={player.account ? t.save : t.addAndSend} check={() => (/^\S+@\S+\.\S+$/.test(email.trim()) ? '' : t.needEmail)} onCancel={() => setEditing(false)}
          onSubmit={async () => {
            const { invited } = await api.setPlayerAccount(player.id, email.trim());
            setNotice(invited === null ? '' : invited ? t.inviteSent : t.inviteFailed);
            await onChanged();
            setEditing(false);
          }}>
          <Field ltr label={t.email} hint={player.account ? t.emailChange : t.emailHint} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="off" />
        </Form>
      ) : (
        <>
          <Text style={type.body}>{player.account ? ltr(player.account.email) : t.noAccount}</Text>
          {notice ? <Text accessibilityLiveRegion="polite" style={type.body}>{notice}</Text> : null}
          {player.account && !player.account.activated && !player.archived && <Invite id={player.account.id} />}
          {!player.archived && <Button quiet label={player.account ? t.edit : t.giveAccount} onPress={open} />}
        </>
      )}
    </Section>
  );
}

/** For someone who has not chosen a password yet. */
export function Invite({ id }: { id: string }) {
  const { busy, problem, run } = useAction();
  const [sent, setSent] = useState('');
  return (
    <View>
      <Text style={type.small}>{t.notActivated}</Text>
      <Problem>{problem}</Problem>
      {sent ? <Text accessibilityLiveRegion="polite" style={type.body}>{sent}</Text> : null}
      <Button quiet label={t.sendInvite} busy={busy} onPress={() => void run(async () => setSent((await api.invite(id)).invited ? t.inviteSent : t.inviteFailed))} />
    </View>
  );
}
