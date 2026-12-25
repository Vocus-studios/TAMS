import { useState } from 'react';
import { Text, View } from 'react-native';
import { api, Enrolment, Experience, PlayerPage } from './api';
import { ageLine } from './dates';
import { lines, ltr, t, westernDigits } from './i18n';
import { Confirm, Form, Loading, Row, Section, Select, useLoad } from './parts';
import { type } from './theme';
import { Button, Field } from './ui';

/** The player, their parent and administrators fill in the form. Coaches read it. */
export function Enrolments({ player, canEdit, onChanged }: { player: PlayerPage; canEdit: boolean; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<string | null>(null);
  const close = async () => { await onChanged(); setEditing(null); };
  // Looks again, because the form may have been refused for being out of date.
  const cancel = () => { setEditing(null); void onChanged(); };
  const current = player.enrolments.find((e) => e.sportId === editing);
  if (current) {
    return <Section title={t.enrolmentIn(current.sport)}><EnrolmentForm player={player} sportId={current.sportId} initial={current} onDone={close} onCancel={cancel} /></Section>;
  }
  if (editing === 'new') return <Section title={t.enrol}><NewEnrolment player={player} onDone={close} onCancel={() => setEditing(null)} /></Section>;
  return (
    <Section title={t.enrolments}>
      {player.enrolments.length === 0 && <Text style={type.body}>{t.noEnrolments}</Text>}
      <View>
        {player.enrolments.map((e) => (
          <Row key={e.sportId} title={e.sport} side={t.experiences[e.experience]}
            detail={lines(`${t.emergencyName}: ${e.emergencyName}`, ltr(e.emergencyPhone), e.notes)}
            actions={canEdit && (
              <>
                <Button quiet label={t.updateEnrolment} onPress={() => setEditing(e.sportId)} />
                <Confirm label={t.withdraw} help={t.withdrawHelp} yes={t.withdraw} onYes={async () => { await api.withdraw(player.id, e.sportId); await onChanged(); }} />
              </>
            )} />
        ))}
      </View>
      {canEdit && <Button quiet label={t.enrol} onPress={() => setEditing('new')} />}
    </Section>
  );
}

function NewEnrolment({ player, onDone, onCancel }: { player: PlayerPage; onDone: () => Promise<void>; onCancel: () => void }) {
  const { data, problem, reload } = useLoad(() => api.sports());
  const [sportId, setSportId] = useState('');
  if (!data) return <Loading problem={problem} retry={reload} />;
  const open = data.filter((s) => !player.enrolments.some((e) => e.sportId === s.id));
  if (open.length === 0) return <><Text style={type.body}>{t.noOpenSports}</Text><Button quiet label={t.back} onPress={onCancel} /></>;
  return (
    <>
      <Select label={t.sport} value={sportId} empty={t.chooseSport} onChange={setSportId}
        options={open.map((s) => ({ value: s.id, label: s.name, detail: lines(ageLine(s), s.description) }))} />
      {sportId ? <EnrolmentForm player={player} sportId={sportId} onDone={onDone} onCancel={onCancel} /> : <Button quiet label={t.cancel} onPress={onCancel} />}
    </>
  );
}

function EnrolmentForm({ player, sportId, initial, onDone, onCancel }: { player: PlayerPage; sportId: string; initial?: Enrolment; onDone: () => Promise<void>; onCancel: () => void }) {
  const [experience, setExperience] = useState<Experience>(initial?.experience ?? 'none');
  const [emergencyName, setEmergencyName] = useState(initial?.emergencyName ?? '');
  const [emergencyPhone, setEmergencyPhone] = useState(initial?.emergencyPhone ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  return (
    <Form submit={initial ? t.save : t.confirmEnrol} onCancel={onCancel}
      check={() => (emergencyName.trim().length < 2 || !emergencyPhone.trim() ? t.needEmergency : '')}
      onSubmit={async () => {
        await api.enrol(player.id, sportId, { version: initial?.version, experience, emergencyName: emergencyName.trim(), emergencyPhone: westernDigits(emergencyPhone).trim(), notes });
        await onDone();
      }}>
      <Select label={t.experience} value={experience} onChange={(v) => setExperience(v as Experience)}
        options={(Object.keys(t.experiences) as Experience[]).map((value) => ({ value, label: t.experiences[value] }))} />
      <Field label={t.emergencyName} value={emergencyName} onChangeText={setEmergencyName} />
      <Field ltr label={t.emergencyPhone} hint={t.emergencyHint} value={emergencyPhone} onChangeText={setEmergencyPhone} keyboardType="phone-pad" />
      <Field multiline label={t.notesOptional} value={notes} onChangeText={setNotes} />
    </Form>
  );
}
