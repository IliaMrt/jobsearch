#!/usr/bin/env node
import { migrate } from "../db/migrate.js";

async function main(): Promise<void> {
  await migrate();
  console.log("[migrate] done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});