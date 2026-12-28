import { spawn } from 'node:child_process';
import { join } from 'node:path';

export type SecretProtection = {
  seal(key: string): Promise<string>;
  unseal(stored: string): Promise<string>;
};

function dpapi(operation: 'Protect' | 'Unprotect', bytes: Buffer): Promise<Buffer> {
  // Only the fixed script appears in process arguments. Its input and output use private pipes.
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$data = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$scope = [Security.Cryptography.DataProtectionScope]::CurrentUser
$result = [Security.Cryptography.ProtectedData]::${operation}($data, $null, $scope)
[Console]::Out.Write([Convert]::ToBase64String($result))
`;
  const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  const executable = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal: AbortSignal.timeout(10_000),
    });
    let output = '';
    const failed = () => reject(new Error('无法访问本机凭据保护。'));
    child.once('error', failed);
    child.stdin.once('error', failed);
    child.stdout.setEncoding('ascii').on('data', (data: string) => {
      output += data;
      if (output.length > 32 * 1024) child.kill();
    });
    child.once('close', code => {
      if (code !== 0 || output.length > 32 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(output)) return failed();
      resolve(Buffer.from(output, 'base64'));
    });
    child.stdin.end(bytes.toString('base64'), 'ascii');
  });
}

export const localProtection: SecretProtection = process.platform === 'win32'
  ? {
    seal: async key => (await dpapi('Protect', Buffer.from(key, 'utf8'))).toString('base64'),
    unseal: async stored => (await dpapi('Unprotect', Buffer.from(stored, 'base64'))).toString('utf8'),
  }
  : { seal: async key => key, unseal: async stored => stored };
