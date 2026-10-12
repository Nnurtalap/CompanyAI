import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { csrf, refresh, request, setToken } from './api';
import type { User } from '../types';
const AuthContext = createContext<{
  user: User | null;
  loading: boolean;
  accept: (data: { access_token: string; user: User }) => void;
  logout: () => Promise<void>;
  update: (user: User) => void;
}>(null!);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const cache = useQueryClient();
  useEffect(() => {
    refresh()
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);
  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        update: setUser,
        accept: (data) => {
          setToken(data.access_token);
          cache.clear();
          setUser(data.user);
        },
        logout: async () => {
          await request('/auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': csrf() } });
          setToken(null);
          setUser(null);
          cache.clear();
        },
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export const useAuth = () => useContext(AuthContext);
