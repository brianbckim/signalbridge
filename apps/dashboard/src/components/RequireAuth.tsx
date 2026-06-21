import { Navigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  if (auth.loading) return <div className="page"><div className="empty">Loading</div></div>;
  if (!auth.me) return <Navigate to="/login" replace />;
  return <>{children}</>;
}
