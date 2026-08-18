# Music analysis evaluation

This seed evaluation checks Music Creator's ACE-Step audio analysis against 12
licensed tracks from the Song Describer Dataset. It uses the same middle
60-second excerpt as the application.

Human captions and MTG-Jamendo genre, instrument, and mood tags provide the
semantic reference. Essentia provides an independent tempo and key estimate.
Essentia is a comparator, not ground truth, so disagreement should be reviewed
by listening before changing the product.

The recordings, excerpts, model responses, and baseline output are written to
`data/evaluation/music-analysis/`, which is ignored by git. Do not commit or
redistribute the recordings. The manifest retains each track's artist, source,
and Creative Commons license.

## Run

From the repository root:

```sh
bun run eval:analysis:fetch
bun run eval:analysis:baseline
bun run eval:analysis:ace
bun run eval:analysis:score
```

The ACE command loads the local model once, processes tracks sequentially, and
stops the process it started when the run completes or is interrupted. Results
are checkpointed after each track, so rerunning resumes completed work.

For a low-memory smoke run:

```sh
bun run eval:analysis:ace -- --limit 1
```

The score command writes `latest-report.md` in this directory. Its semantic
coverage metric measures whether known labels appear in ACE-Step's caption or
genre fields. It is intended for regression comparison, not as a complete
measure of description quality.

## Sources and licensing

- [Song Describer Dataset](https://github.com/mulab-mir/song-describer-dataset)
- [Zenodo record 10072001](https://zenodo.org/records/10072001)
- [MTG-Jamendo Dataset](https://mtg.github.io/mtg-jamendo-dataset/)
- [Essentia](https://essentia.upf.edu/)

The dataset annotations are CC BY-SA 4.0. Audio licenses vary per track and are
recorded in `seed-manifest.json`.
