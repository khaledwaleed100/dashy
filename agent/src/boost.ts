// "Boost": asks Windows to trim the memory background apps are holding. It runs in its own short-lived
// PowerShell, not the shared helper, so a slow trim can never stall music, clipboard or volume.
export const boostScript = (agentPid: number): string => `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Mem { [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr process); }'
$skip = @($PID, ${agentPid})
$before = [int64](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1024
foreach ($p in Get-Process) { if ($p.Id -gt 4 -and $skip -notcontains $p.Id) { try { [void][Mem]::EmptyWorkingSet($p.Handle) } catch {} } }
Start-Sleep -Milliseconds 500
$after = [int64](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1024
@{ freed = [int64][math]::Max(0, $after - $before) } | ConvertTo-Json -Compress
`;

export function parseBoost(stdout: string): { freed: number } {
  const line = stdout.trim().split(/\r?\n/).pop() ?? '';
  try {
    const j = JSON.parse(line);
    if (typeof j.freed === 'number') return { freed: Math.max(0, j.freed) };
  } catch {}
  throw new Error('Boost finished but gave no result.');
}
