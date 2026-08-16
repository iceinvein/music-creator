import { DomainError } from "@music-creator/domain";

const MAX_CAPTURE_LENGTH = 32_768;
const MAX_LINE_LENGTH = 4_096;

export interface CommandInvocation {
  command: string;
  arguments: readonly string[];
  cwd?: string;
  environment?: Readonly<Record<string, string>>;
}

export interface CommandOutput {
  stream: "stdout" | "stderr";
  line: string;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CommandRunner {
  isAvailable(command: string): Promise<boolean>;
  run(
    invocation: CommandInvocation,
    onOutput?: (output: CommandOutput) => void,
  ): Promise<CommandResult>;
}

async function consumeOutput(
  stream: ReadableStream<Uint8Array>,
  streamName: CommandOutput["stream"],
  onOutput?: (output: CommandOutput) => void,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let capture = "";
  let pending = "";

  const emitLines = (complete: boolean) => {
    const lines = pending.split(/\r?\n/u);
    pending = complete ? "" : (lines.pop() ?? "");
    for (const line of lines) {
      if (line.length > 0) {
        onOutput?.({ stream: streamName, line: line.slice(-MAX_LINE_LENGTH) });
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const text = decoder.decode(value, { stream: true });
    capture = (capture + text).slice(-MAX_CAPTURE_LENGTH);
    pending += text;
    emitLines(false);
    pending = pending.slice(-MAX_LINE_LENGTH);
  }

  const finalText = decoder.decode();
  capture = (capture + finalText).slice(-MAX_CAPTURE_LENGTH);
  pending += finalText;
  emitLines(true);
  if (pending.length > 0) {
    onOutput?.({ stream: streamName, line: pending.slice(-MAX_LINE_LENGTH) });
  }
  return capture;
}

function spawnCommand(invocation: CommandInvocation) {
  return Bun.spawn([invocation.command, ...invocation.arguments], {
    stdout: "pipe",
    stderr: "pipe",
    ...(invocation.cwd ? { cwd: invocation.cwd } : {}),
    ...(invocation.environment
      ? { env: { ...Bun.env, ...invocation.environment } }
      : {}),
  });
}

export class BunCommandRunner implements CommandRunner {
  async isAvailable(command: string): Promise<boolean> {
    return Bun.which(command) !== null;
  }

  async run(
    invocation: CommandInvocation,
    onOutput?: (output: CommandOutput) => void,
  ): Promise<CommandResult> {
    let child: ReturnType<typeof spawnCommand>;
    try {
      child = spawnCommand(invocation);
    } catch (error) {
      throw new DomainError(
        "COMMAND_START_FAILED",
        `Could not start ${invocation.command}.`,
        {
          command: invocation.command,
          reason: error instanceof Error ? error.message : String(error),
        },
      );
    }

    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      consumeOutput(child.stdout, "stdout", onOutput),
      consumeOutput(child.stderr, "stderr", onOutput),
    ]);
    if (exitCode !== 0) {
      throw new DomainError(
        "COMMAND_FAILED",
        `${invocation.command} exited unsuccessfully.`,
        { command: invocation.command, exitCode, stderr },
      );
    }

    return { exitCode, stdout, stderr };
  }
}
