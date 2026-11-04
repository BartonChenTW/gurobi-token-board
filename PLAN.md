# Gurobi Token Board: implementation plan

## Goal

A GitHub-only platform (Issues + Actions + Pages, no server) that helps a lab share 3 Gurobi tokens (token server enforces the hard cap). It does not touch Gurobi or user scripts. It only coordinates intent.

It must:

- Show how many tokens are in use right now (self-reported).
- Show who might use tokens, for which project and task.
- Let people post a "might run" intent for a window (now / tonight / tomorrow / this week) instead of booking exact slots. No queue.
- Compute a suggested token share per post with a fixed rule (section 4).

Out of scope: a Gurobi wrapper, polling the token server, Slack/email, a custom backend.

## 0. Ask me first (before writing code)

- Repo name and owner/org, and whether it is private. (Note: GitHub Pages from a private repo needs a paid plan, GitHub Enterprise Cloud. If Pages would be public, show only first names plus project codes, controlled by a `PUBLIC_MODE` setting in `config.yml`.)
- Lab members' GitHub handles (to add as collaborators).
- Timezone for window expiry (propose Europe/Zurich and confirm).
- Whether the board should be read-only for outsiders.

## 1. Repo layout

```
.github/ISSUE_TEMPLATE/might-run.yml
.github/ISSUE_TEMPLATE/config.yml        # blank_issues_enabled: false
.github/workflows/update-board.yml
config.yml                               # capacity, timezone, durations, PUBLIC_MODE
scripts/build_board.py                   # fetch issues, parse, allocate, write site/data.json
scripts/allocate.py                      # pure function, no I/O (unit-tested)
scripts/setup_labels.sh                  # creates labels via gh CLI
site/index.html                          # static page, vanilla JS, reads data.json
tests/test_allocate.py
README.md                                # lab norms + how to use
```

## 2. Issue form (`might-run.yml`)

Title prefix `[might run] `, auto-label `might-run`. Fields:

- `project` (input, required), `task` (input, required)
- `window` (dropdown: now, tonight, tomorrow, this week)
- `tokens_min`, `tokens_max` (dropdowns 1 to 3)
- `duration` (dropdown: under 2h, overnight, multi-day)
- `deadline` (checkbox), `flexible` (checkbox, "I can shift my timing")

Labels (created by `setup_labels.sh`): `might-run`, `planned`, `running`, `done`, `using-1`, `using-2`, `using-3`, `invalid`.

- New posts get `planned` automatically (via the workflow).
- People change status by swapping labels. Closing the issue means finished or cancelled.
- Optional `using-N` label states how many tokens a running job really holds. Default is `tokens_min`.

## 3. Parsing and validation

- Parse the issue-form body (`### Field` headings) in `build_board.py`.
- Treat all issue text as untrusted: never pass it to a shell, and escape it when rendering HTML (`textContent`, not `innerHTML`).
- If invalid (e.g. min > max, missing field), add the `invalid` label, leave one comment explaining, and exclude it from allocation.
- Auto-expiry (scheduled run): close open `planned` posts when their window ends:
  - `now`: after 4h
  - `tonight`: at 08:00 next morning
  - `tomorrow`: at the end of tomorrow
  - `this week`: after 7 days
  - Leave `running` posts alone.

## 4. Suggestion rule (`allocate.py`)

Capacity = 3 (from `config.yml`). Allocation runs independently per window over open posts labeled `planned`.

Priority order (highest first):

1. `deadline` checked
2. Lower estimated token-hours used in the last 30 days (see below)
3. Earlier `created_at`

Allocation:

1. If the sum of `tokens_max` is at most capacity, everyone gets their max.
2. Otherwise:
   1. If the sum of `tokens_min` exceeds capacity, mark posts as "suggest shifting" until the mins fit. Pick flexible posts first (lowest priority first), then non-flexible posts (lowest priority first). Those get 0 and a note: "Doesn't fit this window, consider a different window".
   2. Everyone remaining gets their `tokens_min`.
   3. Distribute spare tokens one at a time, round-robin in priority order, never above `tokens_max`.

Estimated token-hours (fairness input): for issues closed with label `done` in the last 30 days, `tokens x hours`, where `tokens` = the `using-N` label if present, else `tokens_min`; `hours` = 1 (under 2h), 10 (overnight), 48 (multi-day). Per person (issue author). Put these constants in `config.yml`.

Known simplification: windows overlap in reality (e.g. "now" and "tonight"). The page must say the Now meter is the source of truth for what is actually running.

Unit tests must cover:

- demand under capacity
- over capacity with spare tokens
- mins exceeding capacity (flexible vs non-flexible bumped)
- deadline priority
- fairness tiebreak
- tie on creation time

## 5. Sticky bot comment

On each valid post, create or update a single comment: "Suggested for [window]: N tokens (rank R of M)". Update it on every rebuild. Use a hidden marker (`<!-- token-board -->`) to find it. Don't post a new comment each time.

## 6. Workflow (`update-board.yml`)

- Triggers: `issues` (opened, edited, labeled, unlabeled, closed, reopened), `schedule` (every 30 min), `workflow_dispatch`.
- `concurrency` group so runs don't race.
- Permissions: `issues: write`, `contents: read`, `pages: write`, `id-token: write`.
- Steps: checkout, setup Python, run unit tests, run `build_board.py` with `GITHUB_TOKEN`, upload `site/` as the Pages artifact, deploy with `actions/deploy-pages`. Pin action versions.
- Manual step for me afterwards: Settings > Pages > Source: GitHub Actions.

## 7. Page (`site/index.html`)

Single static page, mobile-friendly, reads `data.json`, no build step.

- **Now meter:** "X / 3 in use (self-reported)" plus the list of running posts (person, project, task, tokens, runtime since label change if available). If the sum exceeds 3, show a warning: "Over capacity, check the token server".
- **Per-window sections** (now, tonight, tomorrow, this week): ranked table with person, project, task, min-max, suggested tokens, flags (deadline, flexible, shift suggested).
- **Buttons:** "Post a might-run" (links to the issue form URL) and a short "How to mark running / done" help.
- **Last 30 days:** estimated token-hours by person and by project (clearly labeled as estimates).
- **Footer** with `data.json` generation time.
- `PUBLIC_MODE=true`: show first name and project code only; omit task text.

## 8. README (lab norms)

- Post before you run. Mark `running` when you start and close the issue when done.
- Hold a token only while solving: reuse one Gurobi environment per process, and dispose it when done.
- Suggestions are advisory. The token server is the hard limit.
- If the Now meter looks wrong, fix your labels, or check the token server and correct it.

## 9. Acceptance criteria

- Creating an issue from the form produces a bot comment and a visible row on the page within about 2 minutes.
- Changing labels updates the Now meter.
- Unit tests pass in CI, with a test step added to the workflow.
- Invalid posts are handled without crashing the build.
- No issue text ever reaches a shell or unescaped HTML.

## 10. Later (not now)

Poll the token server for real usage, reminders, a Slack digest, and a private-hosted version (e.g. on Kubernetes) reusing `allocate.py`.
