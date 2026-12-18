import { spawn } from 'child_process';
import * as os from 'os';
import * as path from 'path';

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const isWindows = process.platform === 'win32';

function getEnvWithPath(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // VS Code's extension host often has a limited PATH that doesn't include
  // directories from the user's shell profile. Add the common install locations.
  const extraPaths = isWindows
    ? [
        // npm's default global bin directory on Windows.
        ...(process.env.APPDATA ? [path.join(process.env.APPDATA, 'npm')] : []),
      ]
    : [
        path.join(os.homedir(), '.local', 'bin'),
        path.join(os.homedir(), 'bin'),
        '/usr/local/bin',
        '/opt/homebrew/bin',
        '/opt/homebrew/sbin',
      ];
  // Windows keeps the variable as `Path`, and env vars are case-insensitive
  // there. Reading `env.PATH` misses it and writing it adds a second, broken key.
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const currentPath = env[pathKey] || '';
  const normalise = (s: string) => (isWindows ? s.toLowerCase() : s);
  const haystack = normalise(currentPath);
  const missing = extraPaths.filter((p) => !haystack.includes(normalise(p)));
  if (missing.length > 0) {
    env[pathKey] = [...missing, currentPath].join(path.delimiter);
  }
  return env;
}

// On Windows, npm installs CLI tools as `.cmd` shims (clier.cmd, gwt.cmd). Node
// cannot spawn a `.cmd` without a shell (EINVAL), and spawning the bare name
// fails with ENOENT, so only these commands go through cmd.exe. Real executables
// such as git.exe take a plain spawn and never see the shell.
const SHIM_COMMANDS = new Set(['clier', 'gwt', 'npm']);

// cmd.exe re-parses the arguments, so each one is double-quoted. Characters that
// cannot be quoted safely (quote, percent, newline, and a trailing backslash that
// would escape the closing quote) are refused rather than passed through.
function quoteForCmd(arg: string): string {
  if (/["%\r\n]/.test(arg) || arg.endsWith('\\')) {
    throw new Error(`Refusing to pass argument that cannot be quoted safely on Windows: ${arg}`);
  }
  return `"${arg}"`;
}

export function execCommand(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number = 15000
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const useShell = isWindows && SHIM_COMMANDS.has(command);
    // Windows shim: build the whole command line ourselves, so Node does not
    // concatenate unescaped arguments (DEP0190) on our behalf.
    const proc = useShell
      ? spawn([command, ...args.map(quoteForCmd)].join(' '), {
          cwd,
          stdio: 'pipe',
          env: getEnvWithPath(),
          shell: true,
        })
      : spawn(command, args, {
          cwd,
          stdio: 'pipe',
          env: getEnvWithPath(),
        });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
    });

    proc.stderr.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    const timer = setTimeout(() => {
      // On Windows the shell is the parent of the real process. SIGTERM ends only
      // cmd.exe and orphans node.exe, so kill the whole tree instead.
      if (useShell && proc.pid !== undefined) {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        proc.kill('SIGTERM');
      }
      reject(new Error(`Command timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}`));
    }, timeoutMs);

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 1 });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}
