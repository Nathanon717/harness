# Fork instructions

Plan folder: fork/plans

This repo is Nathanon717/harness, a fork of pingdotgg/t3code. `origin` is the fork and `upstream` is t3code. Never commit to `upstream/main`.

- Take upstream by merging: fetch, then merge `upstream/main` into `main`. Never rebase `main` or any other pushed branch. Fork branches start from `main`, and they also take `main` by merge.
- Fork-only files live in `fork/`. The only edit to an upstream file that exists just for the fork is the marked block at the top of the root `AGENTS.md`. Keep that block small, and don't add other pointers to `fork/` in upstream files.
- The fork's base revision is `53ed3f092eda97592efb047460405ff4d209a1dd`. [baseline.md](baseline.md) lists the tests that fail or weren't run there. Check a test failure against it before treating it as a regression.
- [setup.md](setup.md), with [setup-pc.md](setup-pc.md) and [setup-laptop.md](setup-laptop.md), records how to set up an environment where the tests pass. Update them after every environment fix, and update baseline.md when a known failure is fixed or a new one is found.
- Keep logs and other run output out of the repo.
