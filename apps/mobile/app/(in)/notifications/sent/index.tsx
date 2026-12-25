import { Text, View } from 'react-native';
import { api } from '../../../../src/api';
import { formatTime, lines, t } from '../../../../src/i18n';
import { Loading, Outdated, PageTitle, Row, usePages } from '../../../../src/parts';
import { type } from '../../../../src/theme';

export default function Sent() {
  const { items, problem, reload, end } = usePages(api.sent);
  return (
    <>
      <PageTitle title={t.sentHistory} back="/notifications" />
      {items && <Outdated problem={problem} retry={reload} />}
      {!items ? <Loading problem={problem} retry={reload} /> : items.length === 0 ? <Text style={type.body}>{t.nothingSent}</Text> : (
        <View>
          {items.map((n) => <Row key={n.id} href={`/notifications/sent/${n.id}`} title={n.title} detail={lines(formatTime(n.at), t.sentOf(n.reached, n.people), n.failed > 0 && t.counts.failed(n.failed))} />)}
        </View>
      )}
      {end}
    </>
  );
}
