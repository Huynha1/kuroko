// Tiny CLI for talking to the daemon by hand. The Tauri app speaks the same protocol.
//
//   node src/client.ts ping
//   node src/client.ts state
//   node src/client.ts repos.add '{"repoPath":"~/projects/car-tracker"}'

import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { SOCKET_PATH } from "./protocol.ts";

const method = process.argv[2] ?? "ping";
const params = process.argv[3] ? JSON.parse(process.argv[3]) : undefined;
const socket = createConnection(SOCKET_PATH);

socket.on("error", (err) => {
  console.error(`can't reach daemon at ${SOCKET_PATH}: ${err.message}\nstart it with: npm start`);
  process.exit(1);
});

socket.on("connect", () => socket.write(JSON.stringify({ id: 1, method, params }) + "\n"));

createInterface({ input: socket }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.event) return; // ignore pushed events such as "hello" and "state"
  console.log(JSON.stringify(msg, null, 2));
  process.exitCode = msg.ok ? 0 : 1;
  socket.end();
});
