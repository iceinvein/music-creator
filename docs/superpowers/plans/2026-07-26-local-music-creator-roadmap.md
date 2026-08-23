# Local Music Creator Implementation Roadmap

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Audit (2026-08-23):** Codebase audit confirmed all four milestones implemented; checkboxes below reflect that audit. Known deviations from plan detail: ACE-Step conditioning sends multipart audio uploads instead of path fields, engine cancellation reports unsupported, the Studio rail is resizable with a 272px default, and client-side validation is hand-written rather than Zod. The real MPS smoke test ran successfully on 2026-08-17 (see `data/logs/mps-smoke-*.json`).

**Goal:** Deliver the approved local-first music creator as four independently reviewable, working milestones.

**Architecture:** A React Studio rail client talks only to a Bun and Hono product API. Bun owns SQLite, media, durable jobs, and streaming, while the official ACE-Step 1.5 REST worker performs local music inference through Apple MPS.

**Tech Stack:** Bun, TypeScript, React, Vite, Tailwind CSS v4, shadcn with Base UI, Hono, Zod, Drizzle, SQLite, Python 3.12, `uv`, ACE-Step 1.5, FFmpeg, Playwright

## Global Constraints

- Follow the milestone plans in order.
- Each task uses test-driven development and ends in a focused commit.
- Run the milestone acceptance commands before beginning the next milestone.
- Keep user samples, prompts, generated audio, metadata, and diagnostics local.
- Do not add multi-user accounts, cloud inference, stems, DAW export, LoRA training, or progressive audio playback in v1.
- Do not add AI attribution to commits, pull requests, issues, or documentation.
- Do not add a light theme.

---

## Execution Order

- [x] **Milestone 1: Foundation**

  Execute [2026-07-26-01-foundation.md](./2026-07-26-01-foundation.md). The result is a typed Bun workspace, migrated SQLite database, tested health API, and responsive dark Studio rail.

- [x] **Milestone 2: Generation runtime**

  Execute [2026-07-26-02-generation-runtime.md](./2026-07-26-02-generation-runtime.md). The result is local reference handling, pinned ACE-Step installation, semantic engine mapping, durable jobs, replayable SSE, and seekable WAV and MP3 media.

- [x] **Milestone 3: Chat and catalogue**

  Execute [2026-07-26-03-chat-catalogue-ui.md](./2026-07-26-03-chat-catalogue-ui.md). The result is the full sample-conditioned chat workflow, global player, searchable catalogue, Models, Settings, and fake-engine browser journeys.

- [x] **Milestone 4: Hardening and local release**

  Execute [2026-07-26-04-hardening-and-release.md](./2026-07-26-04-hardening-and-release.md). The result is hardened recovery, storage safety, accessibility, local documentation, complete automated verification, and two real MPS smoke renders.

## Specification Coverage

| Approved requirement | Implemented by |
| --- | --- |
| React, Tailwind, shadcn Base UI, dark Studio rail | Foundation Tasks 1 and 5 |
| Bun backend, Hono RPC, and route-local validation | Foundation Tasks 1 and 2 |
| SQLite conversations, messages, jobs, events, references, tracks, tags, and models | Foundation Task 3 |
| Conversation and catalogue resource routes | Foundation Task 4 |
| Create, Instrumental, Song, lyrics, duration, BPM, key, and seed | Foundation Task 2; Chat Tasks 3 and 4 |
| Inspired By global reference conditioning | Runtime Tasks 2 and 3; Chat Task 3 |
| Remix or cover source conditioning and influence | Runtime Task 3; Chat Task 3 |
| ACE-Step 1.5, PyTorch MPS, local installer, model benchmark | Runtime Task 4; Chat Task 7; Hardening Task 4 |
| Direct 10-second to 10-minute generation | Foundation Task 2; Runtime Tasks 3 and 5 |
| Durable jobs, cancellation, retry, and restart recovery | Runtime Task 5; Hardening Task 1 |
| ChatGPT-like streamed planning and job progress | Runtime Task 5; Chat Tasks 2 and 4 |
| WAV master, MP3 playback, waveform, and range seeking | Runtime Tasks 1 and 6; Chat Task 5 |
| Catalogue search, sorting, filters, favourites, detail, provenance, and trash | Foundation Task 3; Chat Task 6; Hardening Task 2 |
| Persistent player across chat and catalogue | Chat Task 5 |
| Models, Settings, storage visibility, and local health | Runtime Task 4; Chat Task 7; Hardening Task 2 |
| Actionable failures and private diagnostics | Hardening Task 1 |
| Responsive behavior, keyboard navigation, reduced motion, and WCAG AA | Foundation Task 4; Chat Task 7; Hardening Task 3 |
| Local-only privacy and permission confirmation | Chat Task 3; Hardening Tasks 2 and 4 |
| Unit, integration, browser, and real-hardware smoke tests | Every milestone; Hardening Task 4 |
| V1 non-goals remain absent | Global constraints in every milestone |

## Final Verification

After all milestones:

```bash
bun run verify
MUSIC_CREATOR_REAL_MODEL_TEST=1 bun run smoke:real
git status --short --branch
```

Expected:

- Automated type, unit, integration, component, build, and browser checks pass.
- Two real 10-second ACE-Step renders complete on Apple MPS, one Create and one Inspired By.
- The working tree is clean.
- The app can create, stream, catalogue, play, seek, download, trash, restore, retry, and recover tracks without a cloud service.
