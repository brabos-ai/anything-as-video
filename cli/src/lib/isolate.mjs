import { run, which } from './util.mjs';

// Sobe a interface de loopback dentro de um namespace de rede novo (sem depender do "ip").
const LO_UP = [
  'import fcntl,socket,struct',
  's=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)',
  "r=fcntl.ioctl(s,0x8913,struct.pack('16sH14s',b'lo',0,b''))",
  "f=struct.unpack('16sH14s',r)[1]|1",
  "fcntl.ioctl(s,0x8914,struct.pack('16sH14s',b'lo',f,b''))",
].join('\n');

/**
 * Como rodar um comando sem rede: um namespace de rede só com loopback (Linux).
 * Devolve null quando o sistema não permite.
 */
export function offlineWrapper() {
  if (process.platform !== 'linux') return null;
  const unshare = which('unshare');
  const py = which('python3');
  if (!unshare || !py) return null;
  const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const flags = asRoot ? ['-n'] : ['-r', '-n'];
  const probe = run(unshare, [...flags, '--', py, '-I', '-c', LO_UP]);
  if (probe.status !== 0) return null;
  return (cmd, args) => ({
    cmd: unshare,
    args: [...flags, '--', 'sh', '-c', 'python3 -I -c "$EAV_LO_UP" && exec "$@"', 'eav-offline', cmd, ...args],
    env: { EAV_LO_UP: LO_UP },
  });
}
