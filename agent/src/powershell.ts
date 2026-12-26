// How every Windows PowerShell of Rabtix's is started. sta: for windows, the clipboard and other things that need one thread.
const base = (sta: boolean) => ['-NoLogo', '-NoProfile', '-NonInteractive', ...(sta ? ['-STA'] : []), '-ExecutionPolicy', 'Bypass'];
export const POWERSHELL = 'powershell.exe';
export const psCommand = (script: string, sta = false): string[] => [...base(sta), '-Command', script];
export const psFile = (file: string, sta = false): string[] => [...base(sta), '-File', file];
