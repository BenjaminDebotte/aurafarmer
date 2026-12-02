# ⚡ AuraFarmer

> Autonomous solver and assistant for **TryRiot** (`app.tryriot.com`) training missions powered by your local **Pi** engine.

---

## 🎯 What it does

1. **Auto-Dialogue:** Automatically clicks through Albert's conversational chat bubbles (*"So…? 🤔"*, *"Continue"*, *"Got it"*, *"Next"*) with randomized human-like jitter delays (1.2s - 2.2s).
2. **AI Quiz Solver:** When a multiple-choice question appears, extracts the question and options, sends them to a local daemon that queries **Pi**, highlights the optimal security choice, and clicks/submits it.
3. **Assist Mode (Optional):** If Autopilot is toggled off, `AuraFarmer` operates as a visual assistant — highlighting the recommended answer in green with rationale, letting you review and click manually.
4. **Zero Context Pollution:** Uses ephemeral `pi --no-session --no-tools --no-extensions -p` calls. It never touches your interactive Pi coding sessions, saves zero session files, and requires no third-party API keys in browser storage.
5. **In-Memory Caching:** Questions previously solved are cached in memory so repeat scenarios resolve in 0ms.

---

## 🏗️ Architecture

```
┌──────────────────────────────────────┐          WebSocket / HTTP         ┌─────────────────────────────────────┐
│       Browser (app.tryriot.com)      │ ─── ws://127.0.0.1:8765 ────────> │       AuraFarmer Daemon (Node)      │
│                                      │                                   │                                     │
│  Tampermonkey: aurafarmer.user.js    │ <── { choice_index, reason } ──── │  server.js + solver.js              │
│  - Floating HUD Control              │                                   └──────────────────┬──────────────────┘
│  - DOM Dialogue & Quiz Scraper       │                                                      │
│  - Human jitter clicker              │                                                      │ One-shot ephemeral query
└──────────────────────────────────────┘                                                      ▼
                                                                           ┌─────────────────────────────────────┐
                                                                           │               pi CLI                │
                                                                           │  pi --no-session --no-tools -p ...  │
                                                                           │  (Zero context / token pollution)   │
                                                                           └─────────────────────────────────────┘
```

---

## 📋 Requirements

| Requirement | Why | Check |
|---|---|---|
| **Node.js ≥ 18** | Runs the local daemon | `node -v` |
| **Pi CLI** on your `PATH`, already authenticated | The daemon shells out to `pi -p` to answer quizzes | `pi --version` |
| **Tampermonkey** or **Violentmonkey** (Chrome, Edge, Firefox, Brave…) | Runs the userscript on `app.tryriot.com` | Extension icon visible |
| A TryRiot account with a mission available | The thing being automated | — |

> Chrome/Edge users: if the extension does not run scripts, enable **Developer mode** on `chrome://extensions` (required by recent Chromium builds for userscript managers).

---

## 🚀 Installation

### 1. Get the code and install dependencies

```bash
cd /home/bdebotte/Documents/projects/dejamobile/debotte/aurafarmer
npm install
```

### 2. Verify Pi works (optional but recommended)

```bash
npm run test:solve
```

You should get a JSON answer such as `{ "choice_index": 0, ... }` ("An email scam"). If this fails, fix your `pi` install/login first — the userscript cannot solve quizzes without it.

### 3. Install the userscript

1. Click the Tampermonkey icon → **Create a new script**.
2. Delete the template, then paste the full contents of [`userscript/aurafarmer.user.js`](userscript/aurafarmer.user.js).
3. Save with **Ctrl + S** and make sure the script is **enabled** (green toggle in the Tampermonkey dashboard).

**Updating:** after any change to `aurafarmer.user.js` (or `git pull`), paste the new contents over the old script, save, and **reload the TryRiot tab**. The version is shown in the script header (`@version`).

---

## ▶️ Usage

### 1. Start the daemon

In a dedicated terminal tab (keep it open while you work):

```bash
cd /home/bdebotte/Documents/projects/dejamobile/debotte/aurafarmer
npm start
```

Expected output:

```text
==================================================
         ⚡ AuraFarmer TryRiot Daemon ⚡         
==================================================
  Engine:     Pi CLI (--no-session --no-tools)
  HTTP API:   http://127.0.0.1:8765/solve
  WebSocket:  ws://127.0.0.1:8765
  Status:     Listening for TryRiot browser events...
==================================================
```

The daemon binds to `127.0.0.1` only — it is never exposed to your network.

### 2. Open TryRiot

1. Go to [`https://app.tryriot.com/mission`](https://app.tryriot.com/mission) and log in.
2. A **AuraFarmer HUD** appears in the bottom-right corner. The indicator should read **🟢 Pi Online**.
   - 🔴 *Pi Offline* → the daemon is not running (see [Troubleshooting](#-troubleshooting)).
3. Start or resume any course or evaluation mission.

### 3. Let it run, or assist

- **Hands-off:** leave **Auto-Dialogue** and **Autopilot** both checked. AuraFarmer advances Albert's dialogue and answers quizzes by itself, with a random 1–4 s human-like delay between actions.
- **Assist mode:** uncheck **Autopilot**. Quiz options are scanned and the recommended answer is highlighted in green (with the rationale in the HUD log), but *you* click it.
- **Manual mode:** uncheck both toggles to pause everything without closing the tab.

Toggle states are saved (via `GM_setValue`) and survive page reloads.

---

## 🎛️ HUD Controls

| Control | Effect |
|---|---|
| **Auto-Dialogue** | Auto-clicks a lone button on screen: continuation words (*"So…?"*, *"Continue"*, *"Got it"*, *"Next"*…) immediately, and any other single reply bubble (e.g. *"Granny’s Duck Pie Recipe?"*) once it has been stable for ~2 scans. |
| **Autopilot** | **On:** selects the answer chosen by Pi and confirms it (*Submit / Valider / OK…*). **Off (Assist):** only highlights the choice. |
| **Model** | Dropdown filled from `pi --list-models` via the daemon. *Pi default* uses whatever your Pi settings define. Choice is saved. |
| **Thinking** | `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` (or *Pi default*). Ignored for models without thinking support (marked `(no thinking)`). Saved. |
| **`−` / `+`** | Collapses/expands the HUD. |
| **Log panel** | Last 8 events: dialogue advances, questions sent, Pi's choice and reason, errors. |

Colour legend on quiz options: cyan glow = being analysed, **green** = Pi's pick, dimmed = rejected.

---

## 🛠️ Configuration

| Setting | Where | Default |
|---|---|---|
| Daemon port | `PORT=9000 npm start` (env var) | `8765` |
| Default model | `AURAFARMER_MODEL=provider/id npm start` (e.g. `claude/claude-haiku-5-5`) | Pi's own default |
| Default thinking level | `AURAFARMER_THINKING=low npm start` | Pi's own default |
| Pi timeout per question | scales with thinking level in `solver.js` (`TIMEOUT_BY_LEVEL`) | 20 s (off) → 180 s (max) |
| Jitter delay | `minDelayMs` / `maxDelayMs` in the userscript `CONFIG` | `1000` / `4000` ms |

The HUD **Model** / **Thinking** dropdowns override these defaults per request. Tip: for quiz questions a fast model with `low` thinking is usually plenty and answers in ~1–2 s; higher levels are slower.

> If you change the port, also update `wsUrl` and `httpUrl` in the userscript `CONFIG`.

---

## 🩺 Troubleshooting

| Symptom | Fix |
|---|---|
| HUD missing | Script disabled, wrong `@match`, or page not reloaded. Check Tampermonkey shows the script running on the tab. |
| 🔴 **Pi Offline** / *"Daemon offline! Run npm start"* | Start the daemon (`npm start`) and check the port: `ss -ltn \| grep 8765`. The HUD reconnects automatically every 3 s. |
| Daemon check | Open `http://127.0.0.1:8765/health` in the browser — it should respond. |
| Quiz is never answered / *"Failed to solve"* in HUD | Run `npm run test:solve`. Make sure `pi` is on `PATH` for the shell that started the daemon and is logged in. Corporate gateway models need the VPN. |
| A button is not clicked | Open DevTools (**F12**), set the console level to include **Verbose**, and look for `[AuraFarmer] buttons seen:` lines. They show exactly which buttons the script sees. Also confirm **Auto-Dialogue** is on. |
| *"Screen transitioned during solve. Discarded stale answer."* | Normal: the page moved on while Pi was thinking. The next scan retries. |
| Clicks do nothing though the log says "Clicked" | The app may need pointer events instead of `.click()`; report the console output. |

---

## 🔒 Privacy & Notes

- Everything stays on your machine: browser ⇄ `127.0.0.1` daemon ⇄ one-shot `pi` process. No API keys are stored in the browser.
- Each question spawns an ephemeral `pi --no-session --no-tools --no-extensions` call, so your interactive Pi sessions are untouched.
- Solved questions are cached in memory until the daemon restarts.
- Use only where automation of training content is permitted by your organisation and TryRiot's terms.

---

## 📂 Project Structure

```
aurafarmer/
├── package.json               # Node.js project manifest & ws dependency
├── server.js                  # WebSocket & REST bridge on 127.0.0.1:8765
├── solver.js                  # Pi subprocess caller with JSON parsing & caching
├── userscript/
│   └── aurafarmer.user.js     # Tampermonkey userscript with DOM automation & HUD
└── README.md                  # Documentation and usage guide
```
