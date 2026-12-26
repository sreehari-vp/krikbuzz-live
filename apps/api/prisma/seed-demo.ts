import { ensureDemoMatch } from "../src/cricket/demo.js";
import { db } from "../src/lib/db.js";

try {
  await ensureDemoMatch();
  process.stdout.write("Demo match seed is ready.\n");
} finally {
  await db.$disconnect();
}
