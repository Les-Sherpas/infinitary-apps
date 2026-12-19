# The refusal of an MCP server that signs in names the offer that passes

Outside report #1929: asked to add a hosted MCP server that asks for an OAuth sign-in, the first mate's `integration-add-mcp` was refused with words pointing the person to Settings, and the first mate relayed that failure before it offered the MCP form filled in.
The call that offers the form, `integration-add` with kind `mcp`, was named only in `integration-add-mcp`'s catalog line, which the first mate reads only through `app_state`; "A refusal carries what passes" (`docs/principles.md`) asks the refusal itself to hold it.

- **The refusal.**
  `integration-add-mcp` for a server that asks for a sign-in now answers that the captain makes the sign-in in their browser and names the passing call with the values it holds: `app_change` `integration-add` with the value `{"kind":"mcp","name":…,"runs":…}`, whose card opens the MCP server form filled in.
  Its home is that refusal (`src/core/integrations/providers/mcp/mcpIntegration.ts`); the tool is named in the reader's words (`seatTool`).
- **The offer's addresses.**
  `integration-add` with kind `mcp` now takes every address the form signs in to: an https address, or a plain http one whose name is this computer's.
  Its refusal of any other address names both and still sends a program to `integration-add-mcp`.

No prompt, tool description, parameter or catalog line changes, so the fixed context costs nothing more.
