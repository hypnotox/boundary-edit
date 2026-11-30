import { version } from "../package.json";
import { codexCapabilities } from "./host/codex.js";
import { serve } from "./mcp/server.js";
import { instructions, tools } from "./tools/tools.js";

await serve(
  {
    name: "boundary-edit",
    version,
    instructions,
    experimental: codexCapabilities,
    tools,
  },
  process.stdin,
  process.stdout,
);
