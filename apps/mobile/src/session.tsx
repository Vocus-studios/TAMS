import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { language, t } from './i18n';
import { watchIdle } from './idle';
import { api, ApiError, Profile, whenSessionEnds } from './api';
import { registerForPush, stopPush } from './push';

type State =
  | { status: 'restoring' }
  | { status: 'offline'; message: string }
  | { status: 'out'; notice?: string }
  | { status: 'in'; profile: Profile };

interface Session {
  state: State;
  signIn: (academy: string, identifier: string, password: string, remember: boolean) => Promise<void>;
  signOut: () => void;
  retry: () => void;
}

const Context = createContext<Session | null>(null);
export const useSession = () => useContext(Context)!;

/** For screens inside app/(in), which only exist while someone is signed in. */
export function useProfile(): Profile {
  const { state } = useSession();
  const profile = state.status === 'in' ? state.profile : null;
  // Kept for the one render in which a sign-out is still closing the screen.
  const last = useRef(profile);
  if (profile) last.current = profile;
  return last.current!;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'restoring' });

  const restore = async () => {
    setState({ status: 'restoring' });
    try {
      const profile = await api.restore();
      setState(profile ? { status: 'in', profile } : { status: 'out' });
    } catch (error) {
      // Signed out only when the academy says so. A dropped connection keeps the session.
      if (error instanceof ApiError && error.status === 401) return;
      setState({ status: 'offline', message: error instanceof Error ? error.message : t.unreachable });
    }
  };

  useEffect(() => {
    whenSessionEnds((notice) => setState({ status: 'out', notice }));
    void restore();
  }, []);

  const signedIn = state.status === 'in';
  useEffect(() => {
    if (!signedIn) return;
    return watchIdle(() => {
      if (api.remembered()) return;
      setState({ status: 'out', notice: t.idleOut });
      void api.signOut();
    });
  }, [signedIn]);

  const known = state.status === 'in' ? state.profile.language : null;
  useEffect(() => {
    if (!signedIn) return;
    // Neither is worth interrupting anyone for: both are tried again the next time the app opens.
    if (known !== language) void api.setLanguage().catch(() => undefined);
    void registerForPush().catch(() => undefined);
  }, [signedIn, known]);

  const session = useMemo<Session>(() => ({
    state,
    signIn: async (...details) => {
      const profile = await api.signIn(...details);
      setState({ status: 'in', profile });
    },
    signOut: () => {
      stopPush();
      void api.signOut();
      setState({ status: 'out' });
    },
    retry: () => void restore(),
  }), [state]);

  return <Context.Provider value={session}>{children}</Context.Provider>;
}
