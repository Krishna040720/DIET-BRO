import { spawn } from "node:child_process";

const isWin = process.platform === "win32";
const npmCmd = isWin ? "npx.cmd" : "npx";

const api = spawn(npmCmd, ["tsx", "watch", "server/index.ts"], {
  stdio: "inherit",
  shell: isWin,
});

const client = spawn(npmCmd, ["vite"], {
  stdio: "inherit",
  shell: isWin,
});

function shutdown() {
  api.kill();
  client.kill();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
