import { useEffect, useState, type ReactNode } from "react";
import type {
  AuthResponse,
  CurrentUserResponse,
  LoginRequest,
  PublicUser,
  SignupRequest,
} from "@krikbuzz/shared";
import { requestJson } from "../../lib/api";
import { AuthContext } from "./authState";

const storageKey = "krikbuzz-session";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    sessionStorage.getItem(storageKey),
  );
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checking, setChecking] = useState(Boolean(token));

  useEffect(() => {
    if (!token || !checking) return;
    let active = true;
    void requestJson<CurrentUserResponse>("/api/auth/me", {
      bearerToken: token,
    })
      .then((response) => {
        if (active) setUser(response.user);
      })
      .catch(() => {
        if (active) {
          sessionStorage.removeItem(storageKey);
          setToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [token, checking]);

  function accept(response: AuthResponse) {
    sessionStorage.setItem(storageKey, response.token);
    setToken(response.token);
    setUser(response.user);
    setChecking(false);
  }
  async function login(data: LoginRequest) {
    accept(
      await requestJson<AuthResponse>("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
    );
  }
  async function signup(data: SignupRequest) {
    accept(
      await requestJson<AuthResponse>("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
    );
  }
  function logout() {
    sessionStorage.removeItem(storageKey);
    setToken(null);
    setUser(null);
    setChecking(false);
  }
  async function request<T>(path: string, options: RequestInit = {}) {
    try {
      return await requestJson<T>(path, {
        ...options,
        ...(token ? { bearerToken: token } : {}),
      });
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 401)
        logout();
      throw error;
    }
  }
  return (
    <AuthContext.Provider
      value={{ user, checking, login, signup, logout, request }}
    >
      {children}
    </AuthContext.Provider>
  );
}
