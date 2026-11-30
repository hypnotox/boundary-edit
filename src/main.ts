import { version } from "../package.json";
import { codexCapabilities } from "./host/codex.js";
import { serve } from "./mcp/server.js";
import { boundaryEdit } from "./tools/boundary-edit.js";
import { boundaryRead } from "./tools/boundary-read.js";
import { instructions } from "./tools/guidance.js";

await serve(
  {
    name: "boundary-edit",
    version,
    instructions,
    experimental: codexCapabilities,
    tools: [boundaryEdit, boundaryRead],
  },
  process.stdin,
  process.stdout,
);
