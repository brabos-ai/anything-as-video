import { run, which } from './util.mjs';

// Brings up the loopback interface inside a new network namespace (without needing "ip").
const LO_UP = [
  'import fcntl,socket,struct',
  's=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)',
  "r=fcntl.ioctl(s,0x8913,struct.pack('16sH14s',b'lo',0,b''))",
  "f=struct.unpack('16sH14s',r)[1]|1",
  "fcntl.ioctl(s,0x8914,struct.pack('16sH14s',b'lo',f,b''))",
].join('\n');

/**
 * How to run a command without network: a network namespace with loopback only (Linux).
 * Returns null when the system does not allow it.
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
