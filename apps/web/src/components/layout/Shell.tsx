import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  House,
  Radio,
  CalendarDays,
  BarChart3,
  Download,
  Menu,
  Sparkles,
  X,
} from "lucide-react";
import { ThemeToggle } from "../ui";
import { useAuth } from "../../features/auth/useAuth";
import { usePwaInstall } from "../../hooks/usePwaInstall";

const nav = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/match/demo", label: "Live Scores", icon: Radio },
  { to: "/matches", label: "Matches", icon: CalendarDays },
  { to: "/predictions", label: "Predictions", icon: Sparkles },
  { to: "/leaderboard", label: "Leaderboard", icon: BarChart3 },
];

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link className="brand" to="/" aria-label="Krikbuzz Live home">
      <span className="brand-mark" aria-hidden="true">
        <span />
      </span>
      <span className="brand-words">
        <strong>
          Krikbuzz<span> Live</span>
        </strong>
        {!compact && <small>Every Ball. Every Fan. Live.</small>}
      </span>
    </Link>
  );
}

export function Shell() {
  const [open, setOpen] = useState(false);
  const { user, checking, logout } = useAuth();
  const pwa = usePwaInstall();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="container topbar-inner">
          <Brand />
          <nav className="desktop-nav" aria-label="Main navigation">
            {nav.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={Boolean(end)}
                className={({ isActive }) =>
                  isActive ? "nav-link active" : "nav-link"
                }
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="header-actions">
            {pwa.canInstall && (
              <button
                type="button"
                className="install-btn"
                onClick={() => void pwa.promptInstall()}
                aria-label="Install Krikbuzz Live app"
              >
                <Download size={14} aria-hidden="true" />
                <span>Install</span>
              </button>
            )}
            <ThemeToggle />
            {checking ? (
              <span className="account-loading" role="status">
                Checking session
              </span>
            ) : user ? (
              <details className="account-menu">
                <summary>
                  <span className="account-avatar">
                    {user.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>{user.name}</span>
                </summary>
                <div className="account-menu-body">
                  <strong>{user.name}</strong>
                  <small>{user.email}</small>
                  {user.role === "admin" && (
                    <small className="admin-label">Admin</small>
                  )}
                  <button onClick={logout}>Log out</button>
                </div>
              </details>
            ) : (
              <Link className="button button-secondary login-link" to="/login">
                Log in
              </Link>
            )}
            <button
              className="icon-button mobile-menu"
              onClick={() => setOpen(!open)}
              aria-label={open ? "Close navigation" : "Open navigation"}
              aria-expanded={open}
            >
              {open ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>
        {open && (
          <nav className="mobile-drawer" aria-label="Mobile navigation">
            {nav.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={Boolean(end)}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  isActive ? "mobile-link active" : "mobile-link"
                }
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
            {!checking &&
              (user ? (
                <>
                  <div className="mobile-account">
                    {user.name} · {user.role}
                  </div>
                  <button
                    className="mobile-link"
                    onClick={() => {
                      logout();
                      setOpen(false);
                    }}
                  >
                    Log out
                  </button>
                </>
              ) : (
                <>
                  <NavLink
                    to="/login"
                    className="mobile-link"
                    onClick={() => setOpen(false)}
                  >
                    Log in
                  </NavLink>
                  <NavLink
                    to="/signup"
                    className="mobile-link"
                    onClick={() => setOpen(false)}
                  >
                    Sign up
                  </NavLink>
                </>
              ))}
          </nav>
        )}
      </header>
      <main id="main">
        <Outlet />
      </main>
      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <Brand compact />
            <p>Cricket, followed one moment at a time.</p>
          </div>
          <div className="footer-note">
            <span className="status-dot" /> Competition project · In development
          </div>
        </div>
      </footer>
      <nav className="bottom-nav" aria-label="Quick navigation">
        {nav.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={Boolean(end)}
            className={({ isActive }) =>
              isActive ? "bottom-link active" : "bottom-link"
            }
          >
            <Icon size={18} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
