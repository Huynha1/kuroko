// Lets Node's test runner load the app's TypeScript as Vite does: "@/lib/x" means
// src/lib/x, and imports leave out ".ts" / ".tsx". Node strips the types itself.
// (Plain logic only: files with JSX can't run here, so tested code lives in .ts files.)
import { register } from "node:module";

register("./resolve.mjs", import.meta.url);
