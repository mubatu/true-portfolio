import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { User, Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { disableGoogleAutoSelect } from '@/lib/googleIdentity';
import { supabase } from '@/lib/supabase';
import { AuthContext } from '@/hooks/authContext';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const queryClient = useQueryClient();
  const lastUserId = useRef<string | null>(null);

  useEffect(() => {
    const apply = (session: Session | null) => {
      // Cached queries hold the previous user's private data: clear them on
      // sign-out and when another account signs in without signing out
      // first (that fires only SIGNED_IN, and query keys are not per user).
      const userId = session?.user.id ?? null;
      if (lastUserId.current !== null && userId !== lastUserId.current) queryClient.clear();
      lastUserId.current = userId;
      setSession(session);
      setUser(session?.user ?? null);
      setIsLoading(false);
    };

    supabase.auth
      .getSession()
      .then(({ data: { session } }) => apply(session))
      // INITIAL_SESSION below still ends the loading state.
      .catch(() => undefined);

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => apply(session));

    return () => subscription.unsubscribe();
  }, [queryClient]);

  const signInWithGoogle = async (credential: string, nonce: string) => {
    const { error } = await supabase.auth.signInWithIdToken({
      provider: 'google',
      token: credential,
      nonce,
    });
    // Supabase's AuthError keeps its ``code`` for a translated message.
    return { error };
  };

  const signOut = async () => {
    // Google must not pick this account by itself on the next sign-in.
    disableGoogleAutoSelect();
    // The default (global) sign-out calls the server first and, on a
    // network error or timeout, returns the error but keeps the local
    // session: the user would stay signed in. Fall back to a local one.
    const { error } = await supabase.auth.signOut().catch((e: unknown) => ({ error: e }));
    if (error) await supabase.auth.signOut({ scope: 'local' });
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isAuthenticated: !!session,
        isLoading,
        signInWithGoogle,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
