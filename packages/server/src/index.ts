/**
 * Host launcher: `pnpm start` on the laptop that shows the big screen.
 * Starts the game server, opens a free public tunnel so remote friends can join,
 * prints the links and opens the host page in the browser.
 *
 * Flags: --no-tunnel (LAN / same machine only), --no-open (don't open a browser),
 *        --port <n> (default 3030). Env: PORT, DB_PATH.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import QRCode from 'qrcode';
import { createGameServer, lanAddress } from './app.ts';
import { startTunnel, type TunnelHandle } from './tunnel.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const port = Number(option('port') ?? process.env.PORT ?? 3030);
const useTunnel = !flag('no-tunnel') && process.env.TUNNEL !== 'off';
const openBrowser = !flag('no-open');
const dbPath = resolve(process.env.DB_PATH ?? 'data/party.db');

const log = (msg: string) => console.log(`[party] ${msg}`);

function openInBrowser(url: string) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    /* no browser available; the URL is printed anyway */
  }
}

const server = await createGameServer({ port, dbPath });
log(`Game server running on ${server.localUrl}`);
log(`Host screen:  ${server.localUrl}/host`);
const lan = lanAddress();
if (lan) log(`Same Wi-Fi:   http://${lan}:${server.port}`);

let tunnel: TunnelHandle | null = null;
if (useTunnel) {
  log('Opening a free Cloudflare tunnel for remote players...');
  try {
    tunnel = await startTunnel(server.localUrl, log);
    server.setPublicUrl(tunnel.url);
    log(`Remote join:  ${tunnel.url}`);
    console.log(await QRCode.toString(tunnel.url, { type: 'terminal', small: true }));
  } catch (e) {
    log(`Tunnel failed (${(e as Error).message}). Only players on this Wi-Fi can join.`);
    if (lan) server.setPublicUrl(`http://${lan}:${server.port}`);
  }
} else if (lan) {
  server.setPublicUrl(`http://${lan}:${server.port}`);
}

if (openBrowser) openInBrowser(`${server.localUrl}/host`);

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Shutting down...');
  tunnel?.stop();
  await server.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
