import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs a program, streams its output to a log file and fails on a non-zero exit code. File paths belong in `env`, not
 * in `args`: on Windows Maven starts through cmd.exe, which would read a folder named "R&D" as two commands.
 */
export function run(
  command: string,
  args: string[],
  options: { cwd: string; logFile: string; env?: Record<string, string> },
): Promise<void> {
  fs.mkdirSync(path.dirname(options.logFile), { recursive: true });
  const out = fs.openSync(options.logFile, 'w');
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ['ignore', out, out],
    });
    // Node also emits "close" after a failed start; the promise keeps the first answer
    child.once('error', (error) => {
      reject(new Error(`Could not start ${command}: ${error.message}`, { cause: error }));
    });
    child.once('close', (code) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `${command} ${args[0] ?? ''} ended with exit code ${code}; see ${path.basename(options.logFile)}`,
          ),
        );
    });
  }).finally(() => fs.closeSync(out));
}

/** The Maven wrapper of a project; Windows can only start a .cmd file through cmd.exe. */
export const maven = (args: string[]): [string, string[]] =>
  process.platform === 'win32' ? ['cmd.exe', ['/d', '/s', '/c', '.\\mvnw.cmd', ...args]] : ['./mvnw', args];
