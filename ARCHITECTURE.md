# Architecture Decision: AuraFarmer TryRiot Autopilot

## Problem Statement
How might we automatically and safely complete TryRiot cybersecurity training modules with zero user credential leakage, zero context/token pollution in interactive Pi sessions, and realistic human-like pacing to avoid anomalous telemetry flags?

---

## Recommended Direction: Decoupled In-Browser Autopilot with Local Pi Bridge

We converge on a **two-tier decoupled architecture**:

1. **Frontend (In-Browser Execution):** A Tampermonkey / Violentmonkey userscript running directly in the user's authenticated session on `https://app.tryriot.com`. It owns DOM observation, chat dialogue advancement, question/option extraction, human-jitter click simulation, and floating HUD controls.
2. **Backend (Local Ephemeral Pi Solver):** A lightweight Node.js daemon listening on `127.0.0.1:8765` (WebSocket + HTTP fallback). It receives question payloads, prompts the local `pi` CLI in a completely isolated one-shot process (`--no-session --no-tools --no-extensions -p`), caches identical questions, and returns the chosen index and security rationale.

### Why this beats alternative directions:
- **Vs. Headless Pure API:** Headless API runners fail to produce real Datadog RUM and PostHog user telemetry (mouse moves, DOM focus, render cycles), risking red flags on administrative audit dashboards. In-browser execution guarantees authentic browser-level telemetry.
- **Vs. All-in-Browser Monolith:** Avoids embedding third-party LLM API keys or local CORS proxy workarounds inside browser storage.
- **Vs. Integrated Pi Extension:** Avoids injecting dozens of ephemeral quiz questions and answers into your active interactive coding session context.

---

## Key Assumptions & Failure Modes

1. **Must Be True (Core Betting):**
   - The user has an authenticated browser session on `app.tryriot.com` and the local `pi` CLI binary is reachable in the host's `PATH`.
   - TryRiot presents questions and choices using standard readable DOM elements (`button`, `[role="button"]`, paragraphs/headings).
2. **Failure Modes to Guard Against:**
   - **Network Latency / Model Stalls:** If `pi` takes >10 seconds, the frontend must not freeze the page or fire duplicate requests.
   - **DOM Mutation Racing:** Must not click an option twice or click dialogue buttons while a question evaluation is in flight. Guarded by state locks (`STATE.processing`) and hash tracking (`lastQuestionHash`).
3. **Accepted Trade-offs:**
   - Requires keeping a terminal tab running `npm start` while completing courses.
   - Dependent on TryRiot's interactive web interface staying web-standard (if they switch to Canvas/WebGL rendering, DOM scraping breaks).

---

## MVP Scope

1. **Auto-Dialogue:** Automatically clicks single continuation buttons (*"So…?"*, *"Continue"*, *"Got it"*, *"Next"*) after a randomized delay.
2. **Quiz Question Solver:** Extracts multi-choice questions and options, asks Pi for the safest option, and highlights the choice in green.
3. **Autopilot Auto-Click:** When toggled ON, automatically clicks the selected answer and any subsequent confirmation button.
4. **Realistic Timing Jitter:** Enforces randomized delays between **1.0 and 4.0 seconds** before clicking to mimic organic reading and decision speeds.
5. **In-Memory Cache:** Avoids repeated LLM queries for previously seen questions.
6. **On-Screen Control HUD:** Floating corner widget with status indicator (🟢 Online / 🔴 Offline), Autopilot toggle, and real-time activity log.

---

## Not Doing (Scope Fence)

- ❌ **No Headless Reverse-Engineered SSO Login:** We do not automate corporate Okta/Google/Azure SSO or MFA handling. The user logs in normally.
- ❌ **No Complex Canvas / OCR:** Text is scraped via standard DOM text nodes, not OCR or vision models.
- ❌ **No Cloud Relay / Remote Hosted Server:** All communication is strictly local (`127.0.0.1`), preserving privacy and corporate compliance.
- ❌ **No Persistent Disk Database:** Question cache is kept in-memory for the duration of the session; no SQLite or external database needed.
