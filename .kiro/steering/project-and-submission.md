---
inclusion: manual
---
# Project and submission
Strobe Guard is a Kiroween 2026 entry in the Skeleton Crew category: one
template powering two app folders, `apps/nightfall` and `apps/banshee-chat`.
Judges check that the shared core is real, so keep both apps thin and the
core in `packages/strobe-guard`.
## Repo rules
1. **`/.kiro` stays at the repo root and is never gitignored.** The steering
   files, specs, hooks and settings are part of the submission; if they are
   ignored, judges cannot review how the project was built.
   Good:
   ```gitignore
   # NOTE: .kiro/ is intentionally NOT ignored. It must stay trackable.
   ```
   Bad:
   ```gitignore
   .kiro/
   ```
2. **No API keys anywhere.** The project is browser-only and the repo is
   public. A committed key is a leaked key, and a required key stops the
   apps from running for free.
   Good:
   ```ts
   const bus = new BroadcastChannel('banshee-chat'); // no credentials needed
   ```
   Bad:
   ```ts
   const API_KEY = 'sk-live-...'; // leaked, and now a login is required
   ```
3. **MIT licence.** Keep the `LICENSE` file at the repo root and mention it in
   the README. A starter template has to be safe to copy.
   Good: `LICENSE` present, README says "MIT licensed."
   Bad: deleting `LICENSE` or adding a non-commercial clause.
## Working the spec
4. **Check spec tasks off as they are done.** The task list is a progress
   report for judges and the queue Kiro works from. Mark `- [x]` the moment a
   task lands, not in a batch at the end.
   Good:
   ```markdown
   - [x] 2.1 Implement the shared flash budget
   - [ ] 2.2 Wire the budget into the compositor
   ```
   Bad:
   ```markdown
   - [ ] 2.1 Implement the shared flash budget   <!-- done last week -->
   ```
## README and live apps
5. **The README covers five things**: what Strobe Guard is, who it is for,
   how to run each app, how to install the Power, and live links. It is the
   first thing a judge reads; they must be able to run both apps without
   asking a question.
   Good:
   ```markdown
   ## What is Strobe Guard? / Who it's for / Run Nightfall
   ## Run Banshee Chat / Install the Power / Live demos
   ```
   Bad:
   ```markdown
   # strobe-guard
   Coming soon.
   ```
6. **Live apps run free without login until 29 Jan 2027.** The judging window
   closes on that date; an auth wall or an expired host blocks judges.
   Good: static deploy, public URL, no sign-in, hosting paid through
   29 Jan 2027.
   Bad: a login gate on the demo, or a free tier that sleeps before judging
   ends.