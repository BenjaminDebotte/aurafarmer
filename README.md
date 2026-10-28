# ⚡ f-albert

> Autonomous solver and assistant for **TryRiot** (`app.tryriot.com`) training missions powered by your local **Pi** engine.

---

## 🎯 What it does

1. **Auto-Dialogue:** Automatically clicks through Albert's conversational chat bubbles (*"So…? 🤔"*, *"Continue"*, *"Got it"*, *"Next"*) with randomized human-like jitter delays (1.2s - 2.2s).
2. **AI Quiz Solver:** When a multiple-choice question appears, extracts the question and options, sends them to a local daemon that queries **Pi**, highlights the optimal security choice, and clicks/submits it.
3. **Assist Mode (Optional):** If Autopilot is toggled off, `f-albert` operates as a visual assistant — highlighting the recommended answer in green with rationale, letting you review and click manually.
4. **Zero Context Pollution:** Uses ephemeral `pi --no-session --no-tools --no-extensions -p` calls. It never touches your interactive Pi coding sessions, saves zero session files, and requires no third-party API keys in browser storage.
5. **In-Memory Caching:** Questions previously solved are cached in memory so repeat scenarios resolve in 0ms.

---

## 🏗️ Architecture

```
┌──────────────────────────────────────┐          WebSocket / HTTP         ┌─────────────────────────────────────┐
│       Browser (app.tryriot.com)      │ ─── ws://127.0.0.1:8765 ────────> │        f-albert Daemon (Node)       │
│                                      │                                   │                                     │
│  Tampermonkey: f-albert.user.js      │ <── { choice_index, reason } ──── │  server.js + solver.js              │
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

## 🚀 Quick Start

### 1. Start the local daemon
In a dedicated terminal tab:

```bash
cd /home/bdebotte/Documents/projects/dejamobile/debotte/f-albert
npm start
```

You should see:
```text
==================================================
           ⚡ f-albert TryRiot Daemon ⚡           
==================================================
  Engine:     Pi CLI (--no-session --no-tools)
  HTTP API:   http://127.0.0.1:8765/solve
  WebSocket:  ws://127.0.0.1:8765
  Status:     Listening for TryRiot browser events...
==================================================
```

### 2. Install the Userscript
1. Open your browser with **Tampermonkey** or **Violentmonkey**.
2. Click **Create a new script**.
3. Copy and paste the contents of [`userscript/f-albert.user.js`](userscript/f-albert.user.js).
4. Save the script (**Ctrl + S**).

### 3. Open TryRiot
1. Navigate to [`https://app.tryriot.com/mission`](https://app.tryriot.com/mission).
2. Look at the bottom-right corner: you will see the **f-albert** HUD with a **🟢 Pi Online** indicator.
3. Start or resume any course or evaluation mission.
4. Watch Albert's dialogue and quiz questions solve themselves automatically!

---

## 🎛️ HUD Controls

The floating widget in the bottom-right corner provides real-time toggles:
- **Auto-Dialogue:** Toggles auto-clicking single continuation buttons (*"So…?"*, *"Continue"*).
- **Autopilot:**
  - **Checked:** Automatically selects and confirms the answer.
  - **Unchecked (Assist Mode):** Highlights the correct answer in green with a soft glow and logs the explanation, but does not click.
- **`−` / `+` button:** Minimizes the HUD into a compact badge.

---

## 🧪 Testing the Solver CLI

You can verify that the Pi solver works directly from your terminal anytime:

```bash
npm run test:solve
```

---

## 📂 Project Structure

```
f-albert/
├── package.json               # Node.js project manifest & ws dependency
├── server.js                  # WebSocket & REST bridge on 127.0.0.1:8765
├── solver.js                  # Pi subprocess caller with JSON parsing & caching
├── userscript/
│   └── f-albert.user.js       # Tampermonkey userscript with DOM automation & HUD
└── README.md                  # Documentation and usage guide
```
