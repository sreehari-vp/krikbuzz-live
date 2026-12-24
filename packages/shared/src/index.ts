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
