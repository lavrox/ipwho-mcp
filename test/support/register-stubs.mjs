// Node 22 has no `cloudflare:workers`. The OAuth provider only needs WorkerEntrypoint from it (to tell
// handler classes from plain handlers), so stub that module for the Node unit tests. The workerd
// smoke test (npm run test:workerd) runs the real thing.
import { register } from "node:module";
register("./cf-loader.mjs", import.meta.url);
