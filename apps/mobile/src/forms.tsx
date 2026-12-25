import { useState } from 'react';
import { Text } from 'react-native';
import { api, ApiError, EventPage, EventType, PersonForm as PersonValues, PersonPage, PlayerPage, Role, Sport, Team, Venue } from './api';
import { parseAge, parseDay, parseTime, typedDay } from './dates';
import { formatClock, formatDay, formatFullDay, formatWeekday, lines, t, westernDigits } from './i18n';
import { Form, Loading, Select, useLoad } from './parts';
import { useProfile } from './session';
import { type } from './theme';
import { Choice, Field } from './ui';

const isEmail = (text: string) => /^\S+@\S+\.\S+$/.test(text.trim());
const phone = (text: string) => westernDigits(text).trim();

export function PersonForm({ role, initial, own, onSave, onCancel }: { role: Role; initial?: PersonPage; own?: boolean; onSave: (values: PersonValues) => Promise<unknown>; onCancel?: () => void }) {
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [number, setNumber] = useState(initial?.phone ?? '');
  const [qualifications, setQualifications] = useState(initial?.qualifications ?? '');
  return (
    <Form submit={initial ? t.save : t.addAndSend} onCancel={onCancel}
      check={() => (fullName.trim().length < 2 ? t.needName : !isEmail(email) ? t.needEmail : '')}
      onSubmit={() => onSave({ version: initial?.version, fullName: fullName.trim(), email: email.trim(), phone: phone(number), qualifications })}>
      <Field label={t.fullName} value={fullName} onChangeText={setFullName} autoComplete="off" />
      <Field ltr label={t.email} hint={initial ? (own ? undefined : t.emailChange) : t.emailHint} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="off" />
      <Field ltr label={t.phoneOptional} value={number} onChangeText={setNumber} keyboardType="phone-pad" autoComplete="off" />
      {role === 'coach' && <Field label={t.qualificationsOptional} value={qualifications} onChangeText={setQualifications} />}
    </Form>
  );
}

export function PlayerForm({ initial, onSaved, onCancel }: { initial?: PlayerPage; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [fullName, setFullName] = useState(initial?.fullName ?? '');
  const [birth, setBirth] = useState(initial ? typedDay(initial.dateOfBirth) : '');
  const [number, setNumber] = useState(initial?.phone ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [medicalNotes, setMedicalNotes] = useState(initial?.medicalNotes ?? '');
  const [asked, setAsked] = useState(false);
  const [differentPerson, setDifferentPerson] = useState(false);
  const day = parseDay(birth);
  const save = async () => {
    try {
      const form = { version: initial?.version, fullName: fullName.trim(), dateOfBirth: day!, phone: phone(number), email: email.trim(), medicalNotes };
      onSaved((await api.savePlayer(initial ? form : { ...form, differentPerson }, initial?.id)).id);
    } catch (error) {
      // Only one thing can be in the way of a new player: somebody with the same name and birthday.
      if (!initial && error instanceof ApiError && error.status === 409) setAsked(true);
      throw error;
    }
  };
  return (
    <Form submit={initial ? t.save : t.addPlayer} onCancel={onCancel}
      check={() => (fullName.trim().length < 2 ? t.needName : !day ? t.needBirth : email.trim() && !isEmail(email) ? t.needEmail : '')}
      onSubmit={save}>
      <Field label={t.fullName} value={fullName} onChangeText={setFullName} autoComplete="off" />
      <Field ltr label={t.birthDate} hint={day ? formatDay(day) : t.birthHint} value={birth} onChangeText={setBirth} keyboardType="numbers-and-punctuation" autoComplete="off" />
      <Field ltr label={t.phoneOptional} value={number} onChangeText={setNumber} keyboardType="phone-pad" autoComplete="off" />
      <Field ltr label={t.contactEmailOptional} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="off" />
      <Field multiline label={t.medicalOptional} hint={t.medicalHint} value={medicalNotes} onChangeText={setMedicalNotes} />
      {asked && <Choice role="checkbox" label={t.differentPerson} selected={differentPerson} onPress={() => setDifferentPerson(!differentPerson)} />}
    </Form>
  );
}

function useAges(initial?: { minAge: number | null; maxAge: number | null }) {
  const [min, setMin] = useState(initial?.minAge?.toString() ?? '');
  const [max, setMax] = useState(initial?.maxAge?.toString() ?? '');
  const [minAge, maxAge] = [parseAge(min), parseAge(max)];
  const wrong = minAge === undefined || maxAge === undefined || (minAge !== null && maxAge !== null && minAge > maxAge);
  return {
    problem: wrong ? t.needAges : '',
    values: { minAge: minAge ?? null, maxAge: maxAge ?? null },
    fields: (
      <>
        <Field ltr label={t.minAge} value={min} onChangeText={setMin} keyboardType="number-pad" />
        <Field ltr label={t.maxAge} value={max} onChangeText={setMax} keyboardType="number-pad" />
      </>
    ),
  };
}

export function SportForm({ initial, onSaved, onCancel }: { initial?: Sport; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const ages = useAges(initial);
  return (
    <Form submit={initial ? t.save : t.addSport} onCancel={onCancel}
      check={() => (name.trim().length < 2 ? t.needAnyName : ages.problem)}
      onSubmit={async () => onSaved((await api.saveSport({ version: initial?.version, name: name.trim(), description, ...ages.values }, initial?.id)).id)}>
      <Field label={t.sportName} value={name} onChangeText={setName} />
      <Field multiline label={t.descriptionOptional} value={description} onChangeText={setDescription} />
      {ages.fields}
    </Form>
  );
}

export function TeamForm({ initial, onSaved, onCancel }: { initial?: Team; onSaved: (id: string) => void; onCancel?: () => void }) {
  const { data: sports, problem, reload } = useLoad(() => api.sports());
  const [name, setName] = useState(initial?.name ?? '');
  const [sportId, setSportId] = useState(initial?.sportId ?? '');
  const ages = useAges(initial);
  if (!sports) return <Loading problem={problem} retry={reload} />;
  const options = sports.map((s) => ({ value: s.id, label: s.name }));
  // A team keeps its sport after the sport is archived, so that one stays in the list.
  if (initial && !options.some((o) => o.value === initial.sportId)) options.push({ value: initial.sportId, label: initial.sport });
  if (options.length === 0) return <Text style={type.body}>{t.noSportsYet}</Text>;
  return (
    <Form submit={initial ? t.save : t.addTeam} onCancel={onCancel}
      check={() => (name.trim().length < 2 ? t.needAnyName : !sportId ? t.needSport : ages.problem)}
      onSubmit={async () => onSaved((await api.saveTeam({ version: initial?.version, name: name.trim(), sportId, ...ages.values }, initial?.id)).id)}>
      <Field label={t.teamName} value={name} onChangeText={setName} />
      <Select label={t.sport} value={sportId} options={options} onChange={setSportId} empty={t.needSport} />
      {ages.fields}
    </Form>
  );
}

export function VenueForm({ initial, onSaved, onCancel }: { initial?: Venue; onSaved: (id: string) => void; onCancel?: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [address, setAddress] = useState(initial?.address ?? '');
  return (
    <Form submit={initial ? t.save : t.addVenue} onCancel={onCancel} check={() => (name.trim().length < 2 ? t.needAnyName : '')}
      onSubmit={async () => onSaved((await api.saveVenue({ version: initial?.version, name: name.trim(), address }, initial?.id)).id)}>
      <Field label={t.venueName} hint={t.venueHint} value={name} onChangeText={setName} />
      <Field label={t.addressOptional} value={address} onChangeText={setAddress} autoComplete="off" />
    </Form>
  );
}

const TYPES: EventType[] = ['training', 'fitness', 'tactics', 'trial'];
export const typeOptions = TYPES.map((value) => ({ value, label: t.types[value] }));

export function EventForm({ initial, day: firstDay, onSaved, onCancel }: { initial?: EventPage; day?: string; onSaved: (id: string) => void; onCancel?: () => void }) {
  const me = useProfile();
  const { data: options, problem, reload } = useLoad(() => api.eventOptions());
  const [kind, setKind] = useState<string>(initial?.type ?? 'training');
  const [pickedTeam, setTeam] = useState(initial?.teamId ?? '');
  const [pickedCoach, setCoach] = useState(initial?.coachId ?? '');
  const [pickedVenue, setVenue] = useState(initial?.venueId ?? '');
  const [date, setDate] = useState(initial || firstDay ? typedDay(initial?.day ?? firstDay!) : '');
  const [from, setFrom] = useState(initial?.from ?? '');
  const [to, setTo] = useState(initial?.to ?? '');
  const [until, setUntil] = useState('');
  const [following, setFollowing] = useState(false);
  if (!options) return <Loading problem={problem} retry={reload} />;
  const venues = options.venues.map((v) => ({ value: v.id, label: v.name }));
  // An archived venue keeps the sessions it has, so it stays in their list.
  if (initial && !venues.some((v) => v.value === initial.venueId)) venues.push({ value: initial.venueId, label: initial.venue });
  if (options.teams.length === 0) return <Text style={type.body}>{t.noTeamsYet}</Text>;
  if (venues.length === 0) return <Text style={type.body}>{t.noVenuesYet}</Text>;

  // When there is only one possible answer it is already filled in.
  const only = <T,>(list: T[]) => (list.length === 1 ? list[0] : undefined);
  const team = options.teams.find((x) => x.id === pickedTeam) ?? (pickedTeam ? undefined : only(options.teams));
  const coaches = team?.coaches ?? [];
  const coach = coaches.find((c) => c.id === pickedCoach) ?? coaches.find((c) => !initial && c.id === me.id) ?? only(coaches);
  const venue = venues.find((v) => v.value === pickedVenue) ?? only(venues);
  const [day, start, end, last] = [parseDay(date), parseTime(from), parseTime(to), parseDay(until)];
  const check = () => (!team ? t.needTeam : coaches.length === 0 ? t.noTeamCoach : !coach ? t.needCoach : !venue ? t.needVenue : !day ? t.needDate : !start || !end ? t.needTimes
    : until.trim() && (!last || last < day) ? t.needRepeat : '');
  const save = async () => {
    const form = { type: kind as EventType, teamId: team!.id, coachId: coach!.id, venueId: venue!.value, day: day!, from: start!, to: end! };
    try {
      onSaved((await api.saveEvent(initial ? { ...form, version: initial.version, following, laterStamp: initial.laterStamp } : { ...form, repeatUntil: last }, initial?.id)).id);
    } catch (error) {
      if (!(error instanceof ApiError) || error.clashes.length === 0) throw error;
      const named = error.clashes.map((c) => t.clash(t.when(formatWeekday(c.day), t.timeRange(formatClock(c.from), formatClock(c.to))), c.team && c.sport ? t.teamOf(c.team, c.sport) : c.team, c.busy));
      throw new Error(lines(error.message, ...named, error.more && t.moreClashes));
    }
  };
  return (
    <Form submit={initial ? t.save : t.addSession} onCancel={onCancel} check={check} onSubmit={save}>
      <Select label={t.sessionType} value={kind} options={typeOptions} onChange={setKind} />
      <Select label={t.team} value={team?.id ?? ''} options={options.teams.map((x) => ({ value: x.id, label: x.name, detail: x.sport }))} onChange={setTeam} empty={t.needTeam} />
      {team && (coaches.length === 0 ? <Text style={type.body}>{t.noTeamCoach}</Text>
        : <Select label={t.coach} value={coach?.id ?? ''} options={coaches.map((c) => ({ value: c.id, label: c.fullName }))} onChange={setCoach} empty={t.needCoach} />)}
      <Select label={t.venue} value={venue?.value ?? ''} options={venues} onChange={setVenue} empty={t.needVenue} />
      <Field ltr label={t.date} hint={day ? formatFullDay(day) : t.dateHint} value={date} onChangeText={setDate} keyboardType="numbers-and-punctuation" autoComplete="off" />
      <Field ltr label={t.from} hint={start ? formatClock(start) : t.timeHint} value={from} onChangeText={setFrom} keyboardType="numbers-and-punctuation" autoComplete="off" />
      <Field ltr label={t.to} hint={!end ? t.timeHint : start && end <= start ? t.endsNextDay(formatClock(end)) : formatClock(end)} value={to} onChangeText={setTo} keyboardType="numbers-and-punctuation" autoComplete="off" />
      {!initial && <Field ltr label={t.repeatUntil} hint={last ? formatFullDay(last) : t.repeatHint} value={until} onChangeText={setUntil} keyboardType="numbers-and-punctuation" autoComplete="off" />}
      {initial && initial.later > 0 && <Choice role="checkbox" label={t.alsoLater(initial.later)} detail={t.alsoLaterHelp} selected={following} onPress={() => setFollowing(!following)} />}
    </Form>
  );
}
