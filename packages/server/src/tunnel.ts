/**
 * Free Cloudflare quick tunnel: gives the host laptop a public https://*.trycloudflare.com
 * address with no account, so friends in other countries can join. Uses cloudflared from
 * PATH if installed, otherwise downloads the official binary once via the `cloudflared` package.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/** Matches the tunnel address, but not api.trycloudflare.com, which shows up in error messages. */
export const TRYCLOUDFLARE_URL = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;

export function parseTunnelUrl(output: string): string | null {
  return output.match(TRYCLOUDFLARE_URL)?.[0] ?? null;
}

export interface TunnelHandle {
  url: string;
  stop: () => void;
}

async function findCloudflared(log: (msg: string) => void): Promise<string> {
  const onPath = spawnSync('cloudflared', ['--version'], { stdio: 'ignore' });
  if (onPath.status === 0) return 'cloudflared';
  let lib: typeof import('cloudflared');
  try {
    lib = await import('cloudflared');
  } catch {
    throw new Error('cloudflared is not installed. Run `pnpm install` again, or `brew install cloudflared`.');
  }
  if (!existsSync(lib.bin)) {
    log('Downloading cloudflared from Cloudflare (one time only)...');
    await lib.install(lib.bin);
  }
  return lib.bin;
}

export async function startTunnel(
  localUrl: string,
  log: (msg: string) => void,
  timeoutMs = 45_000,
): Promise<TunnelHandle> {
  const bin = await findCloudflared(log);
  const child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', localUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => {
    if (child.exitCode === null) child.kill();
  };

  const url = await new Promise<string>((resolve, reject) => {
    let found: string | null = null;
    let lastLine = '';
    const done = (fn: () => void) => {
      clearTimeout(timer);
      clearTimeout(grace);
      fn();
    };
    const timer = setTimeout(() => done(() => (stop(), reject(new Error('timed out waiting for the tunnel')))), timeoutMs);
    let grace: NodeJS.Timeout | undefined;
    const onData = (buf: Buffer) => {
      for (const line of buf.toString().split('\n')) {
        if (line.trim()) lastLine = line.trim();
        found ??= parseTunnelUrl(line);
        if (found && !grace) {
          // The address works once cloudflared registers a connection; don't wait forever for that line.
          grace = setTimeout(() => done(() => resolve(found!)), 10_000);
        }
        if (found && /Registered tunnel connection/i.test(line)) done(() => resolve(found!));
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (e) => done(() => reject(e)));
    child.once('exit', (code) => done(() => reject(new Error(`cloudflared exited (code ${code}): ${lastLine}`))));
  });

  child.on('exit', (code) => log(`Tunnel stopped (code ${code}). Remote players can't join until you restart.`));
  return { url, stop };
}
