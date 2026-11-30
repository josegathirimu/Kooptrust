// Who is signed in on this phone.
//   loading   -> reading the secure store
//   signedOut -> Welcome / Log in / Accept invitation
//   locked    -> a session exists on this phone, but the PIN must be entered again after the app was closed
//   ready     -> inside the app
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setToken, setUnauthorizedHandler, type Tenant } from './lib/api';
import { clearSession, loadSession, saveSession } from './lib/secure';

export type Session = { user: { id: string; fullName: string; phone: string }; memberId: string; tenant: Tenant };
type State = { phase: 'loading' | 'signedOut' | 'locked' | 'ready'; session: Session | null; phone: string | null };

type Ctx = State & {
  /** After log in / accept invitation: remember the token and enter the app. */
  start: (phone: string, token: string) => Promise<void>;
  /** After the app was closed: confirm the PIN to open the stored session. */
  unlock: (pin: string) => Promise<void>;
  signOut: () => Promise<void>;
  /** Re-check the PIN before a sensitive action. Throws ApiError when wrong. */
  confirmPin: (pin: string) => Promise<void>;
};

const SessionContext = createContext<Ctx | null>(null);
export const useSession = () => {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
};

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ phase: 'loading', session: null, phone: null });

  const drop = useCallback(async () => {
    setToken(null);
    await clearSession().catch(() => {});
    setState((s) => ({ phase: 'signedOut', session: null, phone: s.phone }));
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { drop(); });
    (async () => {
      const stored = await loadSession();
      if (!stored) return setState({ phase: 'signedOut', session: null, phone: null });
      setToken(stored.token);
      setState({ phase: 'locked', session: null, phone: stored.phone });
    })();
    return () => setUnauthorizedHandler(null);
  }, [drop]);

  const enter = useCallback(async (phone: string) => {
    const session = await api<Session>('/auth/session');
    setState({ phase: 'ready', session, phone });
  }, []);

  const value = useMemo<Ctx>(() => ({
    ...state,
    start: async (phone, token) => { setToken(token); await saveSession(phone, token); await enter(phone); },
    unlock: async (pin) => { await api('/auth/member/verify-pin', { method: 'POST', body: { pin } }); await enter(state.phone || ''); },
    confirmPin: async (pin) => { await api('/auth/member/verify-pin', { method: 'POST', body: { pin } }); },
    signOut: async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); await drop(); },
  }), [state, enter, drop]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
