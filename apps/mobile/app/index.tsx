import { Redirect } from 'expo-router';
import { useSession } from '../src/session';
import { Site } from '../src/site/Site';
import { Waiting } from '../src/Waiting';

export default function Start() {
  const { status } = useSession().state;
  if (status === 'in') return <Redirect href="/home" />;
  if (status === 'out') return <Site />;
  return <Waiting />;
}
