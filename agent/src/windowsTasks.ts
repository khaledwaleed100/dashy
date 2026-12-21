// Windows side of the Tasks screen: the process list comes from systeminformation (no helper work for reading),
// ending is Node's own process.kill (force-style on Windows), and bringing to front is one helper op.
import type { KillResult, ProcInfo, TaskSource } from './tasks.ts';

type SiProc = { pid: number; parentPid: number; name: string; cpu: number; memRss: number };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function windowsTaskSource(o: { processes: () => Promise<SiProc[]>; kill?: (pid: number) => void; focus: (pids: number[]) => Promise<boolean> }): TaskSource {
  const kill = o.kill ?? ((pid: number) => { process.kill(pid); });
  return {
    async list(): Promise<ProcInfo[]> {
      return (await o.processes()).map((x) => ({ pid: num(x.pid), ppid: num(x.parentPid), name: String(x.name ?? ''), cpu: num(x.cpu), memBytes: num(x.memRss) * 1024 }));
    },
    async focus(pids) {
      // only whole, positive pids ever reach the helper
      const clean = pids.filter((p) => typeof p === 'number' && Number.isInteger(p) && p > 0);
      return clean.length ? Boolean(await o.focus(clean)) : false;
    },
    async kill(pid): Promise<KillResult> {
      if (!Number.isInteger(pid) || pid <= 0) return 'gone'; // never signal pid 0 or a made-up number
      try { kill(pid); return 'ended'; } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'ESRCH' ? 'gone' : 'refused'; // EPERM, EACCES or anything else Windows says no with
      }
    },
  };
}
