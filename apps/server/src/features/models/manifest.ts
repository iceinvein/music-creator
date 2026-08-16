export const ACE_STEP_MANIFEST = {
  engineId: "ace-step",
  repository: "https://github.com/ace-step/ACE-Step-1.5.git",
  ref: "v0.1.8",
  commit: "dce621408bee8c31b4fcf4811682eb9359e1bc94",
  python: "3.12",
  host: "127.0.0.1",
  port: 8_001,
  device: "mps",
  lmBackend: "pt",
  modelId: "acestep-v15-xl-sft",
  lmModelId: "acestep-5Hz-lm-4B",
  fallbackModelIds: [
    "acestep-v15-xl-turbo",
    "acestep-v15-sft",
    "acestep-v15-turbo",
  ],
  fallbackLmModelIds: [
    "acestep-5Hz-lm-1.7B",
    "acestep-5Hz-lm-0.6B",
  ],
} as const;

export type AceStepManifest = typeof ACE_STEP_MANIFEST;
