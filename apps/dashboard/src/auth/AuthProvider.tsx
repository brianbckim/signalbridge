import { createContext, useContext, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";

type Me = {
  user: { id: string; email: string; name: string };
  workspace: { id: string; name: string; slug: string; role: string };
};

type AuthContextValue = {
  me?: Me;
  loading: boolean;
  login: (input: { email: string; password: string }) => Promise<Me>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch<Me>("/auth/me"),
    retry: false
  });
  const loginMutation = useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      apiFetch<Me>("/auth/login", { method: "POST", body: JSON.stringify(input) }),
    onSuccess: (me) => queryClient.setQueryData(["me"], me)
  });
  const logoutMutation = useMutation({
    mutationFn: async () => {
      await apiFetch("/auth/logout", { method: "POST", body: "{}" });
    },
    onSuccess: () => queryClient.clear()
  });

  const value = useMemo<AuthContextValue>(
    () => ({
      me: meQuery.data,
      loading: meQuery.isLoading,
      login: (input) => loginMutation.mutateAsync(input),
      logout: () => logoutMutation.mutateAsync()
    }),
    [loginMutation, logoutMutation, meQuery.data, meQuery.isLoading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("AuthProvider is required");
  return context;
}
