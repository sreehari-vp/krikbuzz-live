import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { Role } from "@prisma/client";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { db } from "../src/lib/db.js";
import { hashPassword } from "../src/lib/password.js";
import { parseConfig } from "../src/config/env.js";

const secret =
  process.env.JWT_SECRET ?? "test-only-secret-with-more-than-32-characters";
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL,
  JWT_SECRET: secret,
});
const app = () => createApp(config);
const email = () => `fan-${randomUUID()}@example.com`;
const details = () => ({
  email: email(),
  password: "a long cricket passphrase",
  name: "  Cricket Fan  ",
});

describe("PostgreSQL authentication", () => {
  it("signs up a normalized fan, stores only a hash, restores the user and logs in", async () => {
    const body = details();
    body.email = body.email.toUpperCase();
    const signup = await request(app()).post("/api/auth/signup").send(body);
    expect(signup.status).toBe(201);
    expect(Object.keys(signup.body).sort()).toEqual(["token", "user"]);
    expect(signup.body.user).toEqual({
      id: expect.any(String),
      email: body.email.toLowerCase(),
      name: "Cricket Fan",
      role: "fan",
    });
    expect(JSON.stringify(signup.body)).not.toContain("passwordHash");
    const stored = await db.user.findUniqueOrThrow({
      where: { email: body.email.toLowerCase() },
    });
    expect(stored.passwordHash).not.toBe(body.password);
    expect(stored.passwordHash).toMatch(/^scrypt\$/);
    const me = await request(app())
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${signup.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: signup.body.user });
    const login = await request(app())
      .post("/api/auth/login")
      .send({ email: body.email, password: body.password });
    expect(login.status).toBe(200);
    expect(Object.keys(login.body).sort()).toEqual(["token", "user"]);
    expect(login.body.user).toEqual(signup.body.user);
  });

  it("rejects duplicate and privilege-assigning signup requests", async () => {
    const body = details();
    expect(
      (await request(app()).post("/api/auth/signup").send(body)).status,
    ).toBe(201);
    expect(
      (await request(app()).post("/api/auth/signup").send(body)).status,
    ).toBe(409);
    expect(
      (
        await request(app())
          .post("/api/auth/signup")
          .send({ ...details(), role: "admin" })
      ).status,
    ).toBe(400);
  });

  it("lets the database resolve simultaneous signup attempts for one email", async () => {
    const body = details();
    const testApp = app();
    const responses = await Promise.all([
      request(testApp).post("/api/auth/signup").send(body),
      request(testApp).post("/api/auth/signup").send(body),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([
      201, 409,
    ]);
    expect(await db.user.count({ where: { email: body.email } })).toBe(1);
  });

  it("validates email, body and password length", async () => {
    expect(
      (
        await request(app())
          .post("/api/auth/signup")
          .send({ ...details(), email: "bad" })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app())
          .post("/api/auth/signup")
          .send({ ...details(), password: "short" })
      ).status,
    ).toBe(400);
    expect(
      (await request(app()).post("/api/auth/signup").send({})).status,
    ).toBe(400);
  });

  it("returns the same invalid credentials response for wrong and unknown users", async () => {
    const body = details();
    await request(app()).post("/api/auth/signup").send(body);
    const wrong = await request(app())
      .post("/api/auth/login")
      .send({ email: body.email, password: "incorrect" });
    const missing = await request(app())
      .post("/api/auth/login")
      .send({ email: email(), password: "incorrect" });
    expect(wrong.status).toBe(401);
    expect(missing.status).toBe(401);
    expect(wrong.body).toEqual(missing.body);
  });

  it("rejects missing, malformed, tampered and expired tokens", async () => {
    const body = details();
    const signup = await request(app()).post("/api/auth/signup").send(body);
    const token = signup.body.token as string;
    const expired = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("krikbuzz-live")
      .setAudience("krikbuzz-live-web")
      .setSubject(signup.body.user.id)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3500)
      .sign(new TextEncoder().encode(secret));
    const [header, payload, signature] = token.split(".");
    const tampered = `${header}.${payload}.${signature![0] === "a" ? "b" : "a"}${signature!.slice(1)}`;
    for (const authorization of [
      undefined,
      "Basic abc",
      "Bearer invalid",
      `Bearer ${tampered}`,
      `Bearer ${expired}`,
    ]) {
      const response = await request(app())
        .get("/api/auth/me")
        .set(authorization ? { Authorization: authorization } : {});
      expect(response.status).toBe(401);
    }
  });

  it("enforces current database roles on an admin-only authorization check", async () => {
    const fan = await request(app()).post("/api/auth/signup").send(details());
    expect(
      (
        await request(app())
          .get("/api/auth/admin-check")
          .set("Authorization", `Bearer ${fan.body.token}`)
      ).status,
    ).toBe(403);
    const admin = await db.user.create({
      data: {
        email: email(),
        name: "Test Admin",
        role: Role.ADMIN,
        passwordHash: await hashPassword("a test admin passphrase"),
      },
    });
    const adminLogin = await request(app())
      .post("/api/auth/login")
      .send({ email: admin.email, password: "a test admin passphrase" });
    expect(
      (
        await request(app())
          .get("/api/auth/admin-check")
          .set("Authorization", `Bearer ${adminLogin.body.token}`)
      ).status,
    ).toBe(204);
    await db.user.update({ where: { id: admin.id }, data: { role: Role.FAN } });
    expect(
      (
        await request(app())
          .get("/api/auth/admin-check")
          .set("Authorization", `Bearer ${adminLogin.body.token}`)
      ).status,
    ).toBe(403);
  });

  it("limits repeated login attempts", async () => {
    const testApp = app();
    for (let attempt = 0; attempt < 10; attempt++) {
      expect(
        (
          await request(testApp)
            .post("/api/auth/login")
            .send({ email: email(), password: "incorrect" })
        ).status,
      ).toBe(401);
    }
    expect(
      (
        await request(testApp)
          .post("/api/auth/login")
          .send({ email: email(), password: "incorrect" })
      ).status,
    ).toBe(429);
  });
});
