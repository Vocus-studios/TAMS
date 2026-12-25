import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { api } from './api';

/** Made once for the app in an Expo account. Without it Apple and Google deliver nothing, so nobody is asked for permission and emails are sent instead. */
const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;

if (projectId) {
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
}

/** Registering waits until leaving is done, so the next person's sign-in is not undone by it. */
let leaving: Promise<unknown> = Promise.resolve();

/** The phone itself stops listening, because without a connection the academy does not hear of the sign-out. */
export function stopPush(): void {
  if (projectId) leaving = Notifications.unregisterForNotificationsAsync().catch(() => undefined);
}

/** Only on a phone that stays signed in: on a shared one, the next person must not read this one's notifications. */
export async function registerForPush(): Promise<void> {
  if (!projectId || !api.remembered()) return;
  const now = await Notifications.getPermissionsAsync();
  const { granted } = now.granted || !now.canAskAgain ? now : await Notifications.requestPermissionsAsync();
  if (!granted) return;
  await leaving;
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  await api.setPush(data);
}

/** Pressing a notification opens the session it is about. */
export function useOpenedNotification(ready: boolean): void {
  const router = useRouter();
  const response = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (!ready || !response) return;
    const { eventId } = response.notification.request.content.data as { eventId?: string | null };
    router.push(eventId ? `/calendar/${eventId}` : '/notifications');
    Notifications.clearLastNotificationResponse();
  }, [ready, response, router]);
}
