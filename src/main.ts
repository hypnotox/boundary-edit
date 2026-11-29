import { version } from "../package.json";
import { codexCapabilities } from "./codex.js";
import { serve } from "./mcp.js";
import { instructions, tools } from "./tools.js";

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
