import { lstat, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  ModelInstallationRepository,
  type ModelInstallProgressRecord,
} from "@music-creator/database";
import { DomainError } from "@music-creator/domain";
import { ManagedPaths } from "../media/managed-paths";
import type { CommandOutput, CommandRunner } from "./command-runner";
import { ACE_STEP_MANIFEST } from "./manifest";

const requiredCommands = ["git", "uv", "ffmpeg", "ffprobe"] as const;
type PrerequisiteName = (typeof requiredCommands)[number];

export interface InstallationProgress extends ModelInstallProgressRecord {
  stage:
    | "checking_prerequisites"
    | "cloning"
    | "verifying_source"
    | "installing_dependencies"
    | "ready"
    | "failed";
}

export interface ModelInstallationResult {
  engineId: string;
  modelId: string;
  status: "ready";
  localPath: string;
  bytesOnDisk: number;
}

export interface ModelInstallerOptions {
  paths: ManagedPaths;
  runner: CommandRunner;
  repository?: ModelInstallationRepository;
  commands?: Partial<Record<PrerequisiteName, string>>;
}

async function directoryHasEntries(path: string): Promise<boolean> {
  try {
    return (await readdir(path)).length > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function directorySize(path: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }

  let size = 0;
  for (const entry of entries) {
    const entryPath = join(path, entry.name);
    if (entry.isDirectory()) {
      size += await directorySize(entryPath);
    } else {
      size += (await lstat(entryPath)).size;
    }
  }
  return size;
}

export class ModelInstaller {
  private readonly paths: ManagedPaths;
  private readonly runner: CommandRunner;
  private readonly repository: ModelInstallationRepository | undefined;
  private readonly commands: Record<PrerequisiteName, string>;
  private installing = false;
  private progressSequence = 0;

  constructor(options: ModelInstallerOptions) {
    this.paths = options.paths;
    this.runner = options.runner;
    this.repository = options.repository;
    this.commands = {
      git: options.commands?.git ?? "git",
      uv: options.commands?.uv ?? "uv",
      ffmpeg: options.commands?.ffmpeg ?? "ffmpeg",
      ffprobe: options.commands?.ffprobe ?? "ffprobe",
    };
  }

  get installDirectory(): string {
    return this.paths.runtimeDirectory(`ace-step-${ACE_STEP_MANIFEST.ref}`);
  }

  async prerequisites(): Promise<
    Array<{ name: PrerequisiteName; status: "ready" | "missing" }>
  > {
    return Promise.all(
      requiredCommands.map(async (name) => ({
        name,
        status: (await this.runner.isAvailable(this.commands[name]))
          ? "ready"
          : "missing",
      })),
    );
  }

  async installAceStep(
    onProgress?: (progress: InstallationProgress) => void,
  ): Promise<ModelInstallationResult> {
    if (this.installing) {
      throw new DomainError(
        "MODEL_INSTALL_ALREADY_RUNNING",
        "ACE-Step installation is already running.",
      );
    }
    this.installing = true;
    this.progressSequence = 0;
    let installationStarted = false;

    const emit = (
      stage: InstallationProgress["stage"],
      message: string,
    ) => {
      const progress: InstallationProgress = {
        sequence: (this.progressSequence += 1),
        stage,
        message,
        createdAt: Date.now(),
      };
      onProgress?.(progress);
      this.repository?.recordProgress(
        ACE_STEP_MANIFEST.engineId,
        ACE_STEP_MANIFEST.modelId,
        progress,
      );
    };
    const commandOutput = (stage: InstallationProgress["stage"]) =>
      (output: CommandOutput) => emit(stage, output.line);

    try {
      emit("checking_prerequisites", "Checking local runtime prerequisites.");
      const prerequisites = await this.prerequisites();
      const missing = prerequisites
        .filter(({ status }) => status === "missing")
        .map(({ name }) => name);
      if (missing.length > 0) {
        throw new DomainError(
          "PREREQUISITE_MISSING",
          `Install the missing prerequisites: ${missing.join(", ")}.`,
          { missing },
        );
      }

      this.repository?.begin({
        engineId: ACE_STEP_MANIFEST.engineId,
        modelId: ACE_STEP_MANIFEST.modelId,
        manifest: ACE_STEP_MANIFEST,
        localPath: this.installDirectory,
      });
      installationStarted = true;

      if (!(await directoryHasEntries(this.installDirectory))) {
        await mkdir(dirname(this.installDirectory), { recursive: true });
        emit("cloning", `Cloning ACE-Step ${ACE_STEP_MANIFEST.ref}.`);
        await this.runner.run(
          {
            command: this.commands.git,
            arguments: [
              "clone",
              "--branch",
              ACE_STEP_MANIFEST.ref,
              "--depth",
              "1",
              ACE_STEP_MANIFEST.repository,
              this.installDirectory,
            ],
          },
          commandOutput("cloning"),
        );
      } else {
        emit(
          "verifying_source",
          "Using the existing non-empty ACE-Step runtime directory.",
        );
      }

      emit("verifying_source", "Verifying the pinned ACE-Step commit.");
      const revision = await this.runner.run(
        {
          command: this.commands.git,
          arguments: [
            "-C",
            this.installDirectory,
            "rev-parse",
            "HEAD",
          ],
        },
        commandOutput("verifying_source"),
      );
      if (revision.stdout.trim() !== ACE_STEP_MANIFEST.commit) {
        throw new DomainError(
          "MODEL_SOURCE_MISMATCH",
          "The ACE-Step checkout does not match the pinned source revision.",
          {
            expected: ACE_STEP_MANIFEST.commit,
            actual: revision.stdout.trim(),
          },
        );
      }

      emit(
        "installing_dependencies",
        `Installing ACE-Step with Python ${ACE_STEP_MANIFEST.python}.`,
      );
      await this.runner.run(
        {
          command: this.commands.uv,
          arguments: [
            "sync",
            "--project",
            this.installDirectory,
            "--python",
            ACE_STEP_MANIFEST.python,
          ],
        },
        commandOutput("installing_dependencies"),
      );

      const bytesOnDisk = await directorySize(this.installDirectory);
      emit("ready", "ACE-Step runtime installation is ready.");
      this.repository?.markReady(
        ACE_STEP_MANIFEST.engineId,
        ACE_STEP_MANIFEST.modelId,
        bytesOnDisk,
      );
      return {
        engineId: ACE_STEP_MANIFEST.engineId,
        modelId: ACE_STEP_MANIFEST.modelId,
        status: "ready",
        localPath: this.installDirectory,
        bytesOnDisk,
      };
    } catch (error) {
      if (installationStarted) {
        emit(
          "failed",
          error instanceof Error ? error.message : "Installation failed.",
        );
        this.repository?.markFailed(
          ACE_STEP_MANIFEST.engineId,
          ACE_STEP_MANIFEST.modelId,
        );
      }
      throw error;
    } finally {
      this.installing = false;
    }
  }
}
