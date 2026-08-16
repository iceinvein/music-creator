import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { DomainError } from "@music-creator/domain";

function assertSafeSegment(segment: string) {
  if (
    segment.length === 0 ||
    segment === "." ||
    segment === ".." ||
    segment.includes("/") ||
    segment.includes("\\")
  ) {
    throw new DomainError(
      "PATH_OUTSIDE_DATA_ROOT",
      "Media paths must remain inside the configured data directory.",
    );
  }
}

export class ManagedPaths {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  assertManaged(candidate: string): string {
    const resolvedCandidate = resolve(candidate);
    const pathFromRoot = relative(this.root, resolvedCandidate);

    if (
      pathFromRoot === ".." ||
      pathFromRoot.startsWith(`..${sep}`) ||
      isAbsolute(pathFromRoot)
    ) {
      throw new DomainError(
        "PATH_OUTSIDE_DATA_ROOT",
        "Media paths must remain inside the configured data directory.",
        { candidate: resolvedCandidate },
      );
    }

    return resolvedCandidate;
  }

  stagingFile(fileName: string): string {
    assertSafeSegment(fileName);
    return this.insideRoot("staging", fileName);
  }

  stagingDirectory(jobId: string): string {
    assertSafeSegment(jobId);
    return this.insideRoot("staging", jobId);
  }

  stagingJobFile(jobId: string, fileName: string): string {
    assertSafeSegment(fileName);
    return this.assertManaged(join(this.stagingDirectory(jobId), fileName));
  }

  referenceOriginal(sha256: string, extension: string): string {
    assertSafeSegment(sha256);
    assertSafeSegment(extension);
    return this.insideRoot("references", "originals", `${sha256}.${extension}`);
  }

  referenceNormalised(sha256: string): string {
    assertSafeSegment(sha256);
    return this.insideRoot("references", "normalised", `${sha256}.wav`);
  }

  runtimeDirectory(runtimeId: string): string {
    assertSafeSegment(runtimeId);
    return this.insideRoot("runtime", runtimeId);
  }

  engineOutputDirectory(engineId: string): string {
    assertSafeSegment(engineId);
    return this.insideRoot("engine-output", engineId);
  }

  logFile(fileName: string): string {
    assertSafeSegment(fileName);
    return this.insideRoot("logs", fileName);
  }

  trackDirectory(trackId: string): string {
    assertSafeSegment(trackId);
    return this.insideRoot("tracks", trackId);
  }

  trackMaster(trackId: string): string {
    return this.assertManaged(join(this.trackDirectory(trackId), "master.wav"));
  }

  trackPlayback(trackId: string): string {
    return this.assertManaged(
      join(this.trackDirectory(trackId), "playback.mp3"),
    );
  }

  stagingRoot(): string {
    return this.insideRoot("staging");
  }

  referencesRoot(): string {
    return this.insideRoot("references");
  }

  runtimeRoot(): string {
    return this.insideRoot("runtime");
  }

  engineOutputRoot(): string {
    return this.insideRoot("engine-output");
  }

  logsDirectory(): string {
    return this.insideRoot("logs");
  }

  tracksRoot(): string {
    return this.insideRoot("tracks");
  }

  private insideRoot(...segments: string[]): string {
    return this.assertManaged(join(this.root, ...segments));
  }
}
