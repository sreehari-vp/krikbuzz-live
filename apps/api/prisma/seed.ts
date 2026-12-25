import { PrismaClient, Role } from "@prisma/client";
import { hashPassword } from "../src/lib/password.js";

if (process.env.NODE_ENV === "production")
  throw new Error("Development seed is disabled in production.");
const credentials = [
  {
    role: Role.ADMIN,
    email: process.env.SEED_ADMIN_EMAIL,
    password: process.env.SEED_ADMIN_PASSWORD,
    name: "Development Admin",
  },
  {
    role: Role.FAN,
    email: process.env.SEED_FAN_EMAIL,
    password: process.env.SEED_FAN_PASSWORD,
    name: "Development Fan",
  },
];
if (
  credentials.some(
    ({ email, password }) => !email || !password || password.length < 12,
  )
) {
  throw new Error(
    "Set explicit SEED_*_EMAIL and SEED_*_PASSWORD values of at least 12 characters.",
  );
}
const db = new PrismaClient();
try {
  for (const { role, email, password, name } of credentials) {
    await db.user.upsert({
      where: { email: email!.trim().toLowerCase() },
      create: {
        email: email!.trim().toLowerCase(),
        name,
        role,
        passwordHash: await hashPassword(password!),
      },
      update: { name, role },
    });
  }
  process.stdout.write("Development accounts seeded.\n");
} finally {
  await db.$disconnect();
}
