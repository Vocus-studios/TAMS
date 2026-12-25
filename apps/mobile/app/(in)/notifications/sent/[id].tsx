import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { api } from '../../../../src/api';
import { formatTime, lines, t, written } from '../../../../src/i18n';
import { Fact, Loading, Outdated, PageTitle, Row, Section, useLoad } from '../../../../src/parts';
import { type } from '../../../../src/theme';

export default function SentNotice() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, problem, reload } = useLoad(() => api.sentOne(id), id, true);
  if (!data) return <><PageTitle title={t.sentHistory} back="/notifications/sent" /><Loading problem={problem} retry={reload} /></>;
  return (
    <>
      <PageTitle title={data.title} back="/notifications/sent" />
      <Outdated problem={problem} retry={reload} />
      <Text style={type.body}>{data.kind === 'message' ? written(data.text) : lines(data.text)}</Text>
      <Fact label={t.sentBy} value={data.by ?? t.automatic} />
      <Fact label={t.sentAt} value={formatTime(data.at)} />
      {data.teams.length > 0 && <Fact label={t.teamsLabel} value={lines(...data.teams)} />}
      <Fact label={t.result} value={lines(t.sentOf(data.reached, data.people), data.waiting > 0 && t.counts.waiting(data.waiting), data.failed > 0 && t.counts.failed(data.failed), t.counts.read(data.read))} />
      {data.recipients.length > 0 && (
        <Section title={t.recipients}>
          <View>
            {data.recipients.map((r) => (
              <Row key={r.id} title={r.fullName} detail={lines(t.role[r.role], ...r.deliveries.map((d) => t.deliveryOf(t.delivery[d.channel], t.deliveryStatus[d.status])))} side={r.read ? t.opened : undefined} />
            ))}
          </View>
        </Section>
      )}
    </>
  );
}
