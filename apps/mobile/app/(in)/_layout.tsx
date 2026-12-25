import { Redirect, Slot, useGlobalSearchParams, usePathname } from 'expo-router';
import { useRef } from 'react';
import { useOpenedNotification } from '../../src/push';
import { useSession } from '../../src/session';
import { Waiting } from '../../src/Waiting';

/** The API refuses these to everyone else. The app does not show controls that could only fail. */
const adminOnly = /^\/(people|sports|venues)(\/|$)|^\/notifications\/settings\/?$|^\/(players|teams)(\/new)?\/?$/;
const staffOnly = /^\/calendar\/new\/?$|^\/attendance(\/|$)|^\/notifications\/(new|sent)(\/|$)/;

/** Every screen in this folder needs a signed-in person. They appear once that is certain and vanish the moment it ends. */
export default function SignedInOnly() {
  const { state } = useSession();
  const path = usePathname();
  const { academy } = useGlobalSearchParams<{ academy?: string }>();
  const wasIn = useRef(false);
  if (state.status === 'in') wasIn.current = true;
  useOpenedNotification(state.status === 'in');
  // A link from an email leads on to its page after signing in. After signing out, the next person starts at home.
  if (state.status === 'out') return <Redirect href={wasIn.current ? '/sign-in' : { pathname: '/sign-in', params: { academy, next: path } }} />;
  if (state.status !== 'in') return <Waiting />;
  if (state.profile.role !== 'admin' && adminOnly.test(path)) return <Redirect href="/home" />;
  if ((state.profile.role === 'parent' || state.profile.role === 'player') && staffOnly.test(path)) return <Redirect href="/calendar" />;
  return <Slot />;
}
