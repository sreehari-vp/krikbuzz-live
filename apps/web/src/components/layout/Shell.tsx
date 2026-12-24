import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  House,
  Radio,
  CalendarDays,
  BarChart3,
  Menu,
  Sparkles,
  X,
} from "lucide-react";
import { ThemeToggle } from "../ui";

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
            <ThemeToggle />
            <Link className="button button-secondary login-link" to="/login">
              Log in
            </Link>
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
            <NavLink
              to="/login"
              className="mobile-link"
              onClick={() => setOpen(false)}
            >
              Log in
            </NavLink>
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
            <span className="status-dot" /> Competition project · Phase 1
            foundation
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
