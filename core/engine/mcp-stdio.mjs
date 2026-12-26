#!/usr/bin/env node
// The stdio end of the tool endpoint (see mcp.mjs). A vendor's command-line agent starts this file as an MCP
// server; all it does is join the agent's stdio to WitMesh's socket, after showing the token of the run.
// It carries no logic and imports nothing of WitMesh, so it starts in a few milliseconds.
import net from 'node:net';

const sock = process.env.WITMESH_MCP_SOCK, token = process.env.WITMESH_MCP_TOKEN;
if (!sock || !token) { process.stderr.write('witmesh tool endpoint: not started by WitMesh\n'); process.exit(2); }
const c = net.connect(sock);
c.on('connect', () => { c.write(JSON.stringify({ token }) + '\n'); process.stdin.pipe(c); c.pipe(process.stdout); });
c.on('error', (e) => { process.stderr.write('witmesh tool endpoint: ' + e.code + '\n'); process.exit(1); });
c.on('close', () => process.exit(0));
process.stdin.on('end', () => c.end());
