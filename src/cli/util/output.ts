/** Exit codes shared by every command: 0 ok, 1 validation failed, 2 config or usage error. */
export const EXIT = { ok: 0, validation: 1, config: 2 } as const;

export type Problem = {
  code: string;
  message: string;
  /** What to do about it. Every error names its fix. */
  fix?: string;
  file?: string;
  [extra: string]: unknown;
};

/** An error the user can act on. Thrown anywhere, printed once by `runCommand`. */
export class CliError extends Error {
  problem: Problem;
  exitCode: number;
  constructor(problem: Problem, exitCode: number = EXIT.config) {
    super(problem.message);
    this.name = "CliError";
    this.problem = problem;
    this.exitCode = exitCode;
  }
}

/** A flag that is needed and cannot be asked for (no TTY, --json or CI). */
export function missingFlag(flag: string, why: string): CliError {
  return new CliError({
    code: "MISSING_FLAG",
    message: `Missing --${flag}: ${why}`,
    fix: `Pass --${flag}, or run the command in a terminal to be asked for it.`,
    flag,
  });
}

export function isInteractive(json: boolean | undefined): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !json && !process.env.CI;
}

export type CommandResult = { ok: boolean; exitCode?: number; [key: string]: unknown };

/**
 * Runs a command body with the shared error and output handling.
 * With --json exactly one JSON document goes to stdout; human text goes through `print`.
 */
export async function runCommand(
  json: boolean | undefined,
  body: () => Promise<CommandResult>,
  print: (result: CommandResult) => void,
): Promise<never> {
  try {
    const result = await body();
    const { exitCode, ...rest } = result;
    if (json) process.stdout.write(`${JSON.stringify(rest, null, 2)}\n`);
    else print(result);
    process.exit(exitCode ?? (result.ok ? EXIT.ok : EXIT.validation));
  } catch (error) {
    if (error instanceof CliError) {
      if (json) {
        process.stdout.write(`${JSON.stringify({ ok: false, errors: [error.problem] }, null, 2)}\n`);
      } else {
        process.stderr.write(`\n✖ ${error.problem.message}\n`);
        if (error.problem.fix) process.stderr.write(`  Fix: ${error.problem.fix}\n`);
      }
      process.exit(error.exitCode);
    }
    throw error;
  }
}
