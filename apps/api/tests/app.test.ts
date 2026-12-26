import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config/env.js";

const app = createApp({
  NODE_ENV: "test",
  PORT: 4000,
  CORS_ORIGIN: ["http://localhost:5173"],
  API_BODY_LIMIT: "100kb",
});

describe("API foundation", () => {
  it("returns the exact health contract", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(Object.keys(response.body)).toEqual(["status"]);
  });

  it("returns a JSON 404 for unknown API routes", async () => {
    const response = await request(app).get("/api/not-implemented");
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });

  it("does not include internal stack details in parser errors", async () => {
    const response = await request(app)
      .post("/api/example")
      .set("Content-Type", "application/json")
      .send("{broken");
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).not.toContain("SyntaxError");
    expect(JSON.stringify(response.body)).not.toContain("stack");
  });

  it("validates ports and defaults optional configuration", () => {
    expect(parseConfig({ NODE_ENV: "test", PORT: "4100" })).toMatchObject({
      PORT: 4100,
      CORS_ORIGIN: ["http://localhost:5173", "http://127.0.0.1:5173"],
    });
    expect(() => parseConfig({ PORT: "70000" })).toThrow();
  });
});
