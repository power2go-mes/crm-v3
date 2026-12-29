import express, { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { authenticateMcpRequest, getMcpJwtSecret, mintMcpSessionToken, mintMcpRefreshToken, refreshMcpSession, AuthenticatedUserContext } from './auth';
import { crmTools } from './tools';
import { canDiscoverTool } from './discovery';
export { canDiscoverTool } from './discovery';
import { checkRateLimit, recordAudit } from './guardrails';

const app = express();
app.use(express.json({ limit: '64kb' }));
app.use((req: Request, res: Response, next) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    if (process.env.MCP_PERF_LOG !== 'false') {
      const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
      console.log(JSON.stringify({ type: 'mcp_request', method: req.method, path: req.path, status: res.statusCode, durationMs: Math.round(durationMs * 100) / 100 }));
    }
  });
  next();
});

const allowedOrigins = new Set([
  'http://127.0.0.1:3000', 'http://localhost:3000',
  'http://127.0.0.1:3005', 'http://localhost:3005',
  ...(process.env.MCP_ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean),
]);
app.use('/mcp', (req: Request, res: Response, next) => {
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: 'Origin is not allowed for this MCP endpoint.' });
    return;
  }
  if (origin) {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id');
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// In-memory active transports indexed by sessionId
const activeTransports = new Map<string, { transport: SSEServerTransport; ctx: AuthenticatedUserContext }>();
const activeStreamableSessions = new Map<
  string,
  { transport: StreamableHTTPServerTransport; server: Server; ctx: AuthenticatedUserContext }
>();

/**
 * Creates and initializes a new ModelContextProtocol Server instance bound to the user context
 */
function createMcpServerInstance(userCtx: AuthenticatedUserContext): Server {
  const server = new Server(
    {
      name: 'finlonexa-crm-mcp-server',
      version: '3.2.0',
    },
    {
      capabilities: {
        tools: {},
      },
    }
  );

  // Tools discovery handler
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
      tools: crmTools.filter((t) => canDiscoverTool(userCtx, t.name)).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    };
  });

  // Tools execution handler
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    let result: unknown;
    try {
      checkRateLimit(userCtx.userId);
      const tool = crmTools.find((candidate) => candidate.name === name);
      if (!tool) {
        throw new Error(`Tool "${name}" not found in FINLONEXA CRM tool catalog.`);
      }
      if (!canDiscoverTool(userCtx, name)) throw new Error('Access Denied: Tool is unavailable for your CRM permissions.');
      result = await tool.handler(args || {}, userCtx);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown tool error';
      const status =
        /^(access denied|permission denied|rate limit exceeded|tool ".+" not found)/i.test(
        errorMessage
        )
        ? 'DENIED'
        : 'FAILED';
      try {
        await recordAudit(userCtx, {
          toolName: name,
          arguments: args || {},
          status,
        });
      } catch {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `[CRM MCP Error] Tool returned an error (${errorMessage}), and its failure audit could not be saved. Any partial effects are unverified; inspect CRM before retrying.`,
            },
          ],
        };
      }

      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `[CRM Tool Error] ${errorMessage}`,
          },
        ],
      };
    }

    let resultText: string | undefined;
    try {
      resultText = JSON.stringify(result, null, 2);
    } catch {
      resultText = undefined;
    }

    try {
      await recordAudit(userCtx, {
        toolName: name,
        arguments: {},
        status: 'SUCCESS',
      });
    } catch {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text:
              resultText === undefined
                ? 'Tool completed, but its result could not be serialized and its audit could not be saved. Verify the action before retrying.'
                : `${resultText}\n\n[Audit warning] Tool completed, but its audit could not be saved. Do not retry; verify the action in CRM.`,
          },
        ],
      };
    }

    if (resultText === undefined) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Tool completed successfully, but its result could not be serialized. Verify the action in CRM before retrying.',
          },
        ],
      };
    }

    return {
      content: [
        {
          type: 'text',
          text: resultText,
        },
      ],
    };
  });

  return server;
}

async function authenticateStreamableRequest(
  req: Request,
  res: Response
): Promise<AuthenticatedUserContext | undefined> {
  try {
    return await authenticateMcpRequest(req.get('Authorization'));
  } catch (error) {
    res.setHeader(
      'WWW-Authenticate',
      'Bearer realm="FINLONEXA CRM MCP", resource_metadata="/.well-known/oauth-protected-resource", scope="openid profile email offline_access"'
    );
    res.status(401).json({
      error: error instanceof Error ? error.message : 'Authentication failed.',
    });
    return undefined;
  }
}

async function getStreamableSession(
  req: Request,
  res: Response
): Promise<{ transport: StreamableHTTPServerTransport; server: Server; ctx: AuthenticatedUserContext } | undefined> {
  const sessionId = req.get('Mcp-Session-Id');
  if (!sessionId) {
    res.status(400).json({ error: 'Mcp-Session-Id header is required.' });
    return undefined;
  }

  const session = activeStreamableSessions.get(sessionId);
  if (!session) {
    res.status(404).json({ error: 'MCP session not found or expired.' });
    return undefined;
  }

  const userCtx = await authenticateStreamableRequest(req, res);
  if (!userCtx) return undefined;
  if (userCtx.userId !== session.ctx.userId) {
    res.status(403).json({ error: 'MCP session belongs to another user.' });
    return undefined;
  }

  Object.assign(session.ctx, userCtx);
  return session;
}

async function handleStreamableRequest(
  req: Request,
  res: Response,
  session: { transport: StreamableHTTPServerTransport; server: Server; ctx: AuthenticatedUserContext }
): Promise<void> {
  try {
    await session.transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('[MCP Streamable] HTTP request handling failed');
    if (!res.headersSent) {
      res.status(500).json({ error: 'MCP request could not be completed.' });
    } else {
      res.end();
    }
  }
}

/**
 * Protected Resource Metadata (RFC 9728 / MCP Authorization Spec)
 */
app.get('/.well-known/oauth-protected-resource', (req: Request, res: Response) => {
  const baseUrl = process.env.MCP_PUBLIC_URL || `http://127.0.0.1:${process.env.MCP_PORT || '3005'}`;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    res.status(503).json({ error: 'MCP authorization metadata is not configured.' });
    return;
  }
  const resourceUri = new URL('/mcp', baseUrl).toString();

  res.json({
    resource: resourceUri,
    authorization_servers: [new URL('/auth/v1', supabaseUrl).toString().replace(/\/$/, '')],
    scopes_supported: ['openid', 'profile', 'email', 'offline_access'],
    bearer_methods_supported: ['header'],
  });
});

/**
 * Health endpoint
 */
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ONLINE',
    service: 'FINLONEXA CRM MCP Server',
      version: '3.2.0',
    activeSessions: activeTransports.size + activeStreamableSessions.size,
  });
});

/**
 * Stateful MCP Streamable HTTP endpoint
 */
app.post('/mcp', async (req: Request, res: Response) => {
  const sessionId = req.get('Mcp-Session-Id');
  if (sessionId) {
    const session = await getStreamableSession(req, res);
    if (session) await handleStreamableRequest(req, res, session);
    return;
  }

  if (req.body?.method !== 'initialize') {
    res.status(400).json({ error: 'A new MCP session must start with initialize.' });
    return;
  }

  const userCtx = await authenticateStreamableRequest(req, res);
  if (!userCtx) return;

  const mcpServer = createMcpServerInstance(userCtx);
  let transport: StreamableHTTPServerTransport;
  let activeSessionId: string | undefined;
  transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: randomUUID,
    enableJsonResponse: true,
    onsessioninitialized: (initializedSessionId) => {
      activeSessionId = initializedSessionId;
      activeStreamableSessions.set(initializedSessionId, {
        transport,
        server: mcpServer,
        ctx: userCtx,
      });
    },
  });
  transport.onclose = () => {
    if (activeSessionId) activeStreamableSessions.delete(activeSessionId);
    void mcpServer.close().catch(() => {
      console.error('[MCP Streamable] Session cleanup failed');
    });
  };

  try {
    await mcpServer.connect(transport);
    await handleStreamableRequest(req, res, { transport, server: mcpServer, ctx: userCtx });
  } catch (error) {
    await transport.close().catch(() => {});
    if (!res.headersSent) {
      res.status(500).json({ error: 'MCP session could not be initialized.' });
    }
  }
});

app.get('/mcp', async (req: Request, res: Response) => {
  const session = await getStreamableSession(req, res);
  if (session) await handleStreamableRequest(req, res, session);
});

app.delete('/mcp', async (req: Request, res: Response) => {
  const session = await getStreamableSession(req, res);
  if (session) await handleStreamableRequest(req, res, session);
});

/**
 * OAuth 2.1 / Broker Token Exchange
 * Allows an AI Agent or MCP Client to exchange validated Supabase credentials for an audience-bound MCP token
 */
app.post('/auth/token', async (req: Request, res: Response) => {
  const { access_token, refresh_token } = req.body ?? {};
  if (typeof access_token !== 'string' || !access_token.trim() || access_token.length > 8192) {
    return res.status(400).json({ error: 'A valid CRM user access_token is required.' });
  }
  const submittedClaims = jwt.decode(access_token);
  if (submittedClaims && typeof submittedClaims !== 'string' && submittedClaims.aud === 'finlonexa-crm-mcp') {
    return res.status(400).json({ error: 'Exchange a CRM user token, not an MCP broker token.' });
  }

  try {
    const userCtx = await authenticateMcpRequest(`Bearer ${access_token}`);
    const mcpToken = mintMcpSessionToken(userCtx.userId, userCtx.email, access_token);
    const mcpRefreshToken = typeof refresh_token === 'string' && refresh_token.trim() ? mintMcpRefreshToken(userCtx.userId, refresh_token.trim()) : undefined;
    const claims = jwt.decode(mcpToken);
    const expiresIn = claims && typeof claims !== 'string' && typeof claims.exp === 'number'
      ? Math.max(0, claims.exp - Math.floor(Date.now() / 1000)) : 0;

    res.json({
      token_type: 'Bearer',
      access_token: mcpToken,
      ...(mcpRefreshToken ? { refresh_token: mcpRefreshToken } : {}),
      expires_in: expiresIn,
      scope: [
        userCtx.permissions.some(p => p.endsWith('.view')) ? 'crm:read' : '',
        userCtx.permissions.some(p => /\.(create|update|delete|assign|manage)$/.test(p)) ? 'crm:write' : '',
      ].filter(Boolean).join(' '),
      user: {
        id: userCtx.userId,
        email: userCtx.email,
        fullName: userCtx.fullName,
        role: userCtx.primaryRole,
      },
    });
  } catch (err: any) {
    res.status(401).json({ error: err.message });
  }
});

app.post('/auth/refresh', async (req: Request, res: Response) => {
  const refreshToken = req.body?.refresh_token;
  if (typeof refreshToken !== 'string' || !refreshToken.trim()) { res.status(400).json({ error: 'A valid MCP refresh_token is required.' }); return; }
  try {
    const refreshed = await refreshMcpSession(refreshToken.trim());
    const claims = jwt.decode(refreshed.accessToken) as jwt.JwtPayload;
    res.json({ token_type: 'Bearer', access_token: refreshed.accessToken, refresh_token: refreshed.refreshToken, expires_in: typeof claims?.exp === 'number' ? Math.max(0, claims.exp - Math.floor(Date.now() / 1000)) : 0 });
  } catch (error) { res.status(401).json({ error: error instanceof Error ? error.message : 'Refresh failed' }); }
});

/**
 * Streamable SSE MCP Endpoint (GET /sse)
 * Authenticates user before establishing SSE connection.
 */
app.get('/sse', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  let userCtx: AuthenticatedUserContext;

  try {
    userCtx = await authenticateMcpRequest(authHeader);
  } catch (err: any) {
    res.status(401).json({ error: err.message });
    return;
  }

  const transport = new SSEServerTransport('/message', res);
  const sessionId = transport.sessionId;

  activeTransports.set(sessionId, { transport, ctx: userCtx });
  console.log('[MCP SSE] Client connected');

  const mcpServer = createMcpServerInstance(userCtx);

  req.on('close', () => {
    activeTransports.delete(sessionId);
    console.log('[MCP SSE] Client disconnected');
  });

  await mcpServer.connect(transport);
});

/**
 * MCP Message Postback Endpoint (POST /message)
 */
app.post('/message', async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  const session = activeTransports.get(sessionId);

  if (!session) {
    res.status(404).json({ error: 'Session not found or expired.' });
    return;
  }

  const userCtx = await authenticateStreamableRequest(req, res);
  if (!userCtx) return;
  if (userCtx.userId !== session.ctx.userId) {
    res.status(403).json({ error: 'MCP session belongs to another user.' });
    return;
  }
  Object.assign(session.ctx, userCtx);

  await session.transport.handlePostMessage(req, res);
});

const PORT = parseInt(process.env.MCP_PORT || '3005', 10);
const HOST = process.env.MCP_HOST || '127.0.0.1';

if (process.env.NODE_ENV !== 'test') {
  getMcpJwtSecret();
  app.listen(PORT, HOST, () => {
    console.log(`=======================================================`);
    console.log(`FINLONEXA CRM MCP Server active on port ${PORT}`);
    console.log(`SSE URL:     http://localhost:${PORT}/sse`);
    console.log(`Message URL: http://localhost:${PORT}/message`);
    console.log(`Health:      http://localhost:${PORT}/health`);
    console.log(`=======================================================`);
  });
}

export { app, createMcpServerInstance };
