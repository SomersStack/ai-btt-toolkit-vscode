import * as vscode from 'vscode';

// The shell that VS Code's terminal will run our sendText() commands in.
// Windows defaults to PowerShell; macOS and Linux always use a POSIX shell here.
export type TerminalKind = 'posix' | 'powershell' | 'cmd';

export function terminalKind(): TerminalKind {
  if (process.platform !== 'win32') {
    return 'posix';
  }
  const shell = (vscode.env.shell || '').toLowerCase();
  // An unknown default on Windows is almost always Windows PowerShell.
  if (shell === '' || shell.includes('pwsh') || shell.includes('powershell')) {
    return 'powershell';
  }
  if (shell.includes('cmd')) {
    return 'cmd';
  }
  // Git Bash and other bash-like shells follow POSIX quoting.
  return 'posix';
}

// Quote one argument for the shell the terminal runs. Single quotes are literal
// in POSIX shells and PowerShell, so `$`, backticks and `%` are not expanded.
export function quoteArg(text: string): string {
  switch (terminalKind()) {
    case 'powershell':
      return `'${text.replace(/'/g, "''")}'`;
    case 'cmd':
      return `"${text.replace(/"/g, '""')}"`;
    case 'posix':
      // Close the quote, emit an escaped quote, reopen: it's -> 'it'\''s'
      return `'${text.replace(/'/g, `'\\''`)}'`;
  }
}

// `A || B` is a parse error in Windows PowerShell 5.1, so fall back on $LASTEXITCODE there.
export function claudeResumeCommand(): string {
  return terminalKind() === 'powershell'
    ? 'claude --resume; if ($LASTEXITCODE -ne 0) { claude }'
    : 'claude --resume || claude';
}
