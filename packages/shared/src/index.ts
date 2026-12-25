export const APP_NAME = "Krikbuzz Live";
export const DEMO_MATCH_ID = "demo";

export interface HealthResponse {
  status: "ok";
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export type UserRole = "fan" | "admin";
export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}
export interface SignupRequest {
  email: string;
  password: string;
  name: string;
}
export interface LoginRequest {
  email: string;
  password: string;
}
export interface AuthResponse {
  token: string;
  user: PublicUser;
}
export interface CurrentUserResponse {
  user: PublicUser;
}
