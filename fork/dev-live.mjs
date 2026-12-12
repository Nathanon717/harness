// `vp run dev:live`: the dev web UI on the installed app's server (3773). It starts no dev
// backend, so nothing prints a pairing URL; this mints one from the live server with `pair`
// and points it at the Vite origin, whose cookie is separate from the app's own.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const child = NodeChildProcess.spawn(
  process.execPath,
  ["scripts/dev-runner.ts", "dev:web", "--port", "3773", ...process.argv.slice(2)],
  { stdio: ["inherit", "pipe", "pipe"] },
);
child.on("exit", (code) => process.exit(code ?? 1));

let announced = false;
const watch = (source, sink) =>
  source.on("data", (chunk) => {
    sink.write(chunk);
    const webPort = /webPort=(\d+)/.exec(chunk.toString())?.[1];
    if (webPort && !announced && !process.argv.includes("--dry-run")) {
      announced = true;
      void announcePairingUrl(Number(webPort));
    }
  });
watch(child.stdout, process.stdout);
watch(child.stderr, process.stderr);

async function announcePairingUrl(webPort) {
  const origin = `http://127.0.0.1:${webPort}`;
  // A token's 5-minute TTL starts when it is minted, so wait for Vite to answer first.
  for (let attempt = 0; attempt < 120; attempt++) {
    if (
      await fetch(origin).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // The installed app's CLI, not this checkout's: `pair` refuses to touch a database whose
  // running server is older than the checkout's migrations.
  const baseDir = NodePath.join(NodeOS.homedir(), ".t3");
  const installedCli = NodePath.join(baseDir, "bin", "t3.cmd");
  const pairArgs = ["pair", "--base-dir", baseDir, "--label", "dev:live"];
  const pair = NodeFS.existsSync(installedCli)
    ? NodeChildProcess.spawn(`"${installedCli}"`, pairArgs, {
        shell: true,
        stdio: ["ignore", "pipe", "inherit"],
      })
    : NodeChildProcess.spawn(process.execPath, ["apps/server/src/bin.ts", ...pairArgs], {
        stdio: ["ignore", "pipe", "inherit"],
      });
  let output = "";
  pair.stdout.on("data", (chunk) => (output += chunk));
  pair.on("exit", (code) => {
    const minted = /Pairing URL: (\S+)/.exec(output)?.[1];
    if (code !== 0 || !minted) {
      console.error(`[dev-live] could not mint a pairing URL (pair exited ${code}).\n${output}`);
      return;
    }
    const url = new URL(minted);
    console.log(`  pairingUrl: ${origin}${url.pathname}${url.hash}`);
  });
}
