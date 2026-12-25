import { useLocalSearchParams } from 'expo-router';
import { PlayerDetails } from '../../../src/PlayerDetails';

export default function PlayerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PlayerDetails id={id} titled />;
}
