import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  Bell,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  RadioTower,
  ShieldOff,
  Webhook
} from "lucide-react";
import { useAuth } from "../auth/AuthProvider";

const nav = [
  { to: "/", label: "Overview", icon: Activity },
  { to: "/messages", label: "Messages", icon: Mail },
  { to: "/templates", label: "Templates", icon: FileText },
  { to: "/api-keys", label: "API Keys", icon: KeyRound },
  { to: "/webhooks", label: "Webhooks", icon: Webhook },
  { to: "/suppressions", label: "Suppressions", icon: ShieldOff },
  { to: "/operations", label: "Operations", icon: RadioTower }
];

export function Layout() {
  const auth = useAuth();
  const navigate = useNavigate();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Bell size={22} />
          <span>SignalBridge</span>
        </div>
        <nav>
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} end={item.to === "/"}>
                <Icon size={18} />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      </aside>
      <main>
        <header className="topbar">
          <div>
            <strong>{auth.me?.workspace.name}</strong>
            <span>{auth.me?.user.email}</span>
          </div>
          <button
            className="iconButton"
            title="Log out"
            onClick={() => {
              void auth.logout().then(() => navigate("/login"));
            }}
          >
            <LogOut size={18} />
          </button>
        </header>
        <Outlet />
      </main>
    </div>
  );
}
