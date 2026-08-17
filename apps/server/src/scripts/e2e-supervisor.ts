export {};

let child: ReturnType<typeof Bun.spawn> | undefined;
let stopping = false;

function stop() {
  stopping = true;
  child?.kill();
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

while (!stopping) {
  child = Bun.spawn([process.execPath, "src/index.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      MUSIC_CREATOR_E2E_CONTROLS: "1",
    },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await child.exited;
  child = undefined;
  if (stopping) break;
  if (exitCode !== 75) process.exit(exitCode);
}
