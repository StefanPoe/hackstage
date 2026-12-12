# Hackstage — 4-Laptop Antigravity Fleet Rules

This repository is built by a 4-laptop Antigravity team coordinated by a **Boss MacBook** and **3 Worker laptops** over Tailscale SSH.

## Fleet Topology
- **Boss (`stefans-macbook-air`, macOS):** Plans architecture, delegates tasks, reviews and merges all branches into `main`.
- **`mac2` (`antonias-macbook-air`, user `antonia`, Apple M5 macOS):** Worker 1 — works on `mac2/*` branches.
- **`mac3` (`macbook-air-rosca`, user `roscadaria`, Apple M5 macOS):** Worker 2 — works on `mac3/*` branches.
- **`win-i9` (`laptop-71b7jutk`, user `Asus`, Windows 11 i9):** Worker 3 — works on `win-i9/*` branches (great for heavy builds & Windows testing).

## Git & Collaboration Rules (All Agents)
1. **Never commit or push directly to `main` from a worker.** Each worker works on a dedicated feature branch named `<worker>/<short-task>` (e.g., `mac2/landing-ui`, `mac3/api-routes`, `win-i9/tests`).
2. Before starting any task, pull the latest `main` and branch off it (`git fetch origin && git checkout -B <worker>/<task> origin/main`).
3. Keep commits small, focused, and passing checks/tests before pushing (`git push -u origin <worker>/<task>`).
4. **Only the Boss MacBook merges branches into `main`** after reviewing diffs and verifying integration.
5. Keep code and scripts cross-platform (macOS + Windows) — respect `.gitattributes` LF line endings.

## How the Boss Commands Workers (Boss MacBook Only)
The Boss dispatches tasks using `/Users/stefanpoe/.gemini/antigravity/scratch/hackathon-fleet/boss.py` (requires `BypassSandbox: true` since it connects over Tailscale SSH):

- **Ping all workers:**
  ```bash
  python3 /Users/stefanpoe/.gemini/antigravity/scratch/hackathon-fleet/boss.py ping
  ```
- **List models on all workers:**
  ```bash
  python3 /Users/stefanpoe/.gemini/antigravity/scratch/hackathon-fleet/boss.py models
  ```
- **Dispatch a task to a worker (or `-w all` for parallel):**
  ```bash
  python3 /Users/stefanpoe/.gemini/antigravity/scratch/hackathon-fleet/boss.py run \
    -w mac2 \
    -m claude-sonnet-5-5-high \
    --mode auto \
    --cwd '~/hackstage' \
    -p "Your task instructions here"
  ```
  *(Note: omit `--sandbox` when the worker needs to `git fetch` / `git push` to GitHub, and always quote `'~/hackstage'` so local zsh doesn't expand `~` to the Boss MacBook's username. `--cwd` defaults to `~/hackstage` if omitted.)*

### Verified Model IDs on All 3 Workers
- **Gemini 4 Neon:** `gemini-4-neon-low`, `gemini-4-neon-medium`, `gemini-4-neon-high`, `gemini-4-neon-xhigh`
- **Gemini 4 Carbon:** `gemini-4-carbon-low`, `gemini-4-carbon-medium`, `gemini-4-carbon-high`
- **Gemini 4 Hydrogen:** `gemini-4-hydrogen-low`, `gemini-4-hydrogen-medium`, `gemini-4-hydrogen-high`, `gemini-4-hydrogen-xhigh`
- **Claude Opus 5.5:** `claude-opus-5-5-low`, `claude-opus-5-5-medium`, `claude-opus-5-5-high`
- **Claude Sonnet 5.5:** `claude-sonnet-5-5-low`, `claude-sonnet-5-5-medium`, `claude-sonnet-5-5-high`
- **Orchestrator:** `gemini-pro-orchestrator-neon`, `gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon`
