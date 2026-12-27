import { createMcpHandler } from 'mcp-handler';
import { getUserFromBearer } from '@/lib/auth';
import { TOOL_DEFS } from '@/lib/tool-defs';

export const runtime = 'nodejs';
export const maxDuration = 60;

const READ_ONLY = new Set(['search_restaurants', 'get_menu', 'view_cart', 'track_order', 'list_orders']);

function unauthorized() {
  return new Response(JSON.stringify({ error: 'Unauthorized. Send Authorization: Bearer <MCP token>.' }), {
    status: 401,
    headers: { 'content-type': 'application/json', 'WWW-Authenticate': 'Bearer realm="twiggy-genie"' },
  });
}

/**
 * Streamable HTTP MCP endpoint at /mcp. Every request is authenticated with a hashed
 * per-user bearer token, and a fresh tool server bound to that user is created per request.
 */
async function handle(req: Request): Promise<Response> {
  const user = await getUserFromBearer(req.headers.get('authorization'));
  if (!user) return unauthorized();

  const handler = createMcpHandler(
    (server) => {
      for (const def of TOOL_DEFS) {
        server.registerTool(
          def.name,
          {
            title: def.title,
            description: def.description,
            inputSchema: def.inputSchema,
            outputSchema: def.outputSchema,
            annotations: { readOnlyHint: READ_ONLY.has(def.name), openWorldHint: false },
          },
          async (args: unknown) => {
            // No safety rule lives here: every handler goes through the service layer.
            const result = await def.handler(args ?? {}, { userId: user.id });
            const clean = JSON.parse(JSON.stringify(result));
            return {
              content: [{ type: 'text' as const, text: JSON.stringify(clean) }],
              structuredContent: clean,
            };
          },
        );
      }
    },
    { serverInfo: { name: 'twiggy-genie', version: '1.0.0' } },
  );

  return handler(req);
}

export { handle as GET, handle as POST, handle as DELETE };
