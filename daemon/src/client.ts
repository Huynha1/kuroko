// Tiny CLI for talking to the daemon by hand: `npm run ping`, or
// `node src/client.ts status`. The Tauri app will speak the same protocol.

import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { SOCKET_PATH } from "./protocol.ts";

const method = process.argv[2] ?? "ping";
const socket = createConnection(SOCKET_PATH);

socket.on("error", (err) => {
  console.error(`can't reach daemon at ${SOCKET_PATH}: ${err.message}\nstart it with: npm start`);
  process.exit(1);
});

socket.on("connect", () => socket.write(JSON.stringify({ id: 1, method }) + "\n"));

createInterface({ input: socket }).on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.event) return; // ignore pushed events such as "hello"
  console.log(JSON.stringify(msg, null, 2));
  socket.end();
});
