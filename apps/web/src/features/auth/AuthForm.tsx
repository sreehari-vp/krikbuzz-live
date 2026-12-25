import { useState, type FormEvent } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { ApiError } from "../../lib/api";
import { useAuth } from "./useAuth";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const { login, signup } = useAuth();
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const isSignup = mode === "signup";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (isSignup && password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (isSignup && password.length < 12) {
      setError("Use at least 12 characters for your password.");
      return;
    }
    setBusy(true);
    try {
      if (isSignup) await signup({ name, email, password });
      else await login({ email, password });
      navigate("/", { replace: true });
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : "Sign in is unavailable. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="account-wrap">
      <div className="account-card">
        <span className="account-icon">
          <ShieldCheck size={23} />
        </span>
        <p className="eyebrow">Krikbuzz Live account</p>
        <h1>{isSignup ? "Join the match" : "Welcome back"}</h1>
        <p className="account-intro">
          {isSignup
            ? "Create a fan account to be ready for upcoming match features."
            : "Sign in to your fan account."}
        </p>
        <form onSubmit={submit}>
          {isSignup && (
            <label>
              Display name
              <input
                autoComplete="name"
                required
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <label>
            Email address
            <input
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label>
            Password
            <span className="password-field">
              <input
                type={visible ? "text" : "password"}
                autoComplete={isSignup ? "new-password" : "current-password"}
                required
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setVisible(!visible)}
                aria-label={visible ? "Hide password" : "Show password"}
              >
                {visible ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>
          {isSignup && (
            <>
              <small className="field-hint">
                Use a passphrase of at least 12 characters.
              </small>
              <label>
                Confirm password
                <input
                  type={visible ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
            </>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="button button-primary account-submit"
            disabled={busy}
            type="submit"
          >
            {busy ? "Please wait…" : isSignup ? "Create account" : "Log in"}
          </button>
        </form>
        <p className="account-switch">
          {isSignup ? "Already have an account?" : "New to Krikbuzz Live?"}{" "}
          <Link to={isSignup ? "/login" : "/signup"}>
            {isSignup ? "Log in" : "Sign up"}
          </Link>
        </p>
      </div>
    </div>
  );
}
