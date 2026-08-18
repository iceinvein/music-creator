export interface SemanticModelAsset {
  fileName: string;
  url: string;
  sha256: string;
}

const modelRoot = "https://essentia.upf.edu/models";

export const SEMANTIC_ANALYSIS_MANIFEST = {
  engineId: "semantic-analysis",
  runtimeId: "semantic-analysis-v1",
  displayName: "MAEST 519 + Discogs-EffNet",
  python: "3.12",
  pythonPackage: "essentia-tensorflow==2.1b6.dev1389",
  libraryLicense: "AGPL-3.0-or-later or proprietary",
  modelLicense: "CC-BY-NC-SA-4.0 or proprietary",
  assets: [
    {
      fileName: "discogs-maest-30s-pw-519l-2.pb",
      url: `${modelRoot}/feature-extractors/maest/discogs-maest-30s-pw-519l-2.pb`,
      sha256: "92783feb21187443d058b4f16d7a76f47888d43fbdc7a28e8bcc8e024603bd20",
    },
    {
      fileName: "genre_discogs519-discogs-maest-30s-pw-519l-1.pb",
      url: `${modelRoot}/classification-heads/genre_discogs519/genre_discogs519-discogs-maest-30s-pw-519l-1.pb`,
      sha256: "0f5d61d9b62e4a27dac058926e986eb424dca0fdb920c066ab53158229cff498",
    },
    {
      fileName: "genre_discogs519-discogs-maest-30s-pw-519l-1.json",
      url: `${modelRoot}/classification-heads/genre_discogs519/genre_discogs519-discogs-maest-30s-pw-519l-1.json`,
      sha256: "07015a89f1a0e9b7cdceb63933783023d85f3ac4b36ce5c1b5488bd1fbad2304",
    },
    {
      fileName: "discogs-effnet-bs64-1.pb",
      url: `${modelRoot}/feature-extractors/discogs-effnet/discogs-effnet-bs64-1.pb`,
      sha256: "3ed9af50d5367c0b9c795b294b00e7599e4943244f4cbd376869f3bfc87721b1",
    },
    {
      fileName: "mtg_jamendo_instrument-discogs-effnet-1.pb",
      url: `${modelRoot}/classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1.pb`,
      sha256: "2e8c3003c722e098da371b6a1f7ad0ce62fac0dcfc09c7c7997d430941196c2a",
    },
    {
      fileName: "mtg_jamendo_instrument-discogs-effnet-1.json",
      url: `${modelRoot}/classification-heads/mtg_jamendo_instrument/mtg_jamendo_instrument-discogs-effnet-1.json`,
      sha256: "7d02204c6451b5615e2968ec6364bbae3b915c886e608f05f00d3a38dc5177c4",
    },
    {
      fileName: "mtg_jamendo_moodtheme-discogs-effnet-1.pb",
      url: `${modelRoot}/classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1.pb`,
      sha256: "03f2b047020aee4ab39f8880da7bdae2a36d06a1508d656c6d424ad4d6de07a9",
    },
    {
      fileName: "mtg_jamendo_moodtheme-discogs-effnet-1.json",
      url: `${modelRoot}/classification-heads/mtg_jamendo_moodtheme/mtg_jamendo_moodtheme-discogs-effnet-1.json`,
      sha256: "d62cd90263e4d613fa7fcce7a831e339450394794af63685f96e065c1a896ab0",
    },
  ] satisfies SemanticModelAsset[],
} as const;
