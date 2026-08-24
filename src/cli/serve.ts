import { resolve } from "node:path";
import { startDashboardServer } from "../server/app.ts";

const databasePath = resolve(process.argv[2] ?? ".data/codex-reset.db");
const server = await startDashboardServer({ databasePath });
console.log(JSON.stringify({ url: server.url, token: server.token }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await server.close();
    process.exit(0);
  });
}
