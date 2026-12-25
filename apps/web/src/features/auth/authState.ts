import { createContext } from "react";
import type { LoginRequest, PublicUser, SignupRequest } from "@krikbuzz/shared";

export interface AuthState {
  user: PublicUser | null;
  checking: boolean;
  login: (data: LoginRequest) => Promise<void>;
  signup: (data: SignupRequest) => Promise<void>;
  logout: () => void;
  request: <T>(path: string, options?: RequestInit) => Promise<T>;
}

export const AuthContext = createContext<AuthState | null>(null);
