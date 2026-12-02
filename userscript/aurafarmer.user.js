// ==UserScript==
// @name         AuraFarmer: TryRiot Autopilot & Assistant
// @namespace    https://github.com/bdebotte/aurafarmer
// @version      1.2.0
// @description  Automated solver and autopilot for TryRiot training missions powered by local Pi engine
// @match        https://app.tryriot.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_notification
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  const CONFIG = {
    wsUrl: "ws://127.0.0.1:8765",
    httpUrl: "http://127.0.0.1:8765/solve",
    autoDialogue: GM_getValue("autoDialogue", true),
    autoAnswer: GM_getValue("autoAnswer", true),
    model: GM_getValue("model", ""), // "" = pi's own default
    thinking: GM_getValue("thinking", ""), // "" = pi's own default
    minDelayMs: GM_getValue("minDelayMs", 1000),
    maxDelayMs: GM_getValue("maxDelayMs", 4000),
  };

  const STATE = {
    connected: false,
    ws: null,
    processing: false,
    lastQuestionHash: null,
    log: [],
  };

  const CONTINUATION_RE =
    /\b(so[….]?|continue|next|suivant|got it|compris|let's go|c'est parti|ready|prêt|understood|okay|ok|start|commencer|then\?)\b/i;
  const isVisible = (el) => !!el.offsetParent;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const unlock = (delay = 1000) =>
    setTimeout(() => {
      STATE.processing = false;
    }, delay);

  function getJitterDelay() {
    return (
      Math.floor(Math.random() * (CONFIG.maxDelayMs - CONFIG.minDelayMs + 1)) +
      CONFIG.minDelayMs
    );
  }

  // --- Safe HUD Logger (Zero XSS) ---
  function addLog(msg, color = "#ffffff") {
    const time = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    STATE.log.unshift({ time, msg, color });
    if (STATE.log.length > 8) STATE.log.pop();
    renderHudLog();
  }

  function renderHudLog() {
    const container = document.getElementById("aurafarmer-log");
    if (!container) return;
    container.replaceChildren();

    for (const item of STATE.log) {
      const row = document.createElement("div");
      const timeSpan = document.createElement("span");
      timeSpan.style.color = "#777";
      timeSpan.textContent = `[${item.time}] `;

      const msgSpan = document.createElement("span");
      msgSpan.style.color = item.color;
      msgSpan.textContent = item.msg;

      row.appendChild(timeSpan);
      row.appendChild(msgSpan);
      container.appendChild(row);
    }
  }

  // --- WebSocket Bridge & One-Time Startup Probe ---
  function connectWebSocket() {
    if (
      STATE.ws &&
      (STATE.ws.readyState === WebSocket.OPEN ||
        STATE.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    try {
      STATE.ws = new WebSocket(CONFIG.wsUrl);

      STATE.ws.onopen = () => {
        STATE.connected = true;
        updateHudStatus(true);
        addLog("Connected to AuraFarmer daemon", "#00e676");
        STATE.ws.send(JSON.stringify({ type: "models" }));
      };

      STATE.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "answer") {
            handleAnswerResponse(data);
          } else if (data.type === "models") {
            populateModelSelectors(data);
          }
        } catch (e) {
          console.error("[AuraFarmer] WS parse error:", e);
        }
      };

      STATE.ws.onclose = () => {
        STATE.connected = false;
        updateHudStatus(false);
        setTimeout(connectWebSocket, 3000);
      };

      STATE.ws.onerror = () => {
        STATE.connected = false;
        updateHudStatus(false);
      };
    } catch {
      STATE.connected = false;
      updateHudStatus(false);
      setTimeout(connectWebSocket, 3000);
    }
  }

  function checkDaemonOnStartup() {
    setTimeout(() => {
      if (!STATE.connected) {
        addLog('Daemon offline! Run "npm start"', "#ff5252");
        if (typeof GM_notification === "function") {
          GM_notification({
            title: "⚡ AuraFarmer Daemon Offline",
            text: 'Run "npm start" in the AuraFarmer project directory to enable the Pi AI solver.',
            timeout: 7000,
          });
        }
      }
    }, 2500);
  }

  // Fallback REST solver
  async function solveViaRest(question, choices) {
    const res = await fetch(CONFIG.httpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, choices, model: CONFIG.model, thinking: CONFIG.thinking }),
    });
    return await res.json();
  }

  // --- DOM Extraction ---
  function findInteractiveElements() {
    return Array.from(
      document.querySelectorAll('button, [role="button"]'),
    ).filter(
      (el) =>
        !el.closest("#aurafarmer-hud") &&
        isVisible(el) &&
        el.innerText?.trim() &&
        !/Disable sound|Send|aurafarmer/i.test(el.innerText),
    );
  }

  function getLatestAlbertMessage() {
    const msgs = Array.from(
      document.querySelectorAll(
        'p, [class*="bubble"], [class*="message"], [class*="text"], [class*="dialogue"]',
      ),
    )
      .filter(
        (el) =>
          isVisible(el) &&
          el.innerText?.trim().length > 10 &&
          !/aurafarmer|Disable sound/i.test(el.innerText),
      )
      .map((el) => el.innerText.trim());
    return (
      msgs.slice(-3).join("\n") ||
      "What is the most secure cybersecurity choice?"
    );
  }

  function getScreenHash(questionText, choices) {
    return `${questionText}:::${choices.join("||")}`;
  }

  // --- Main Autopilot Loop ---
  async function checkAndAct() {
    if (STATE.processing) return;

    const buttons = findInteractiveElements();
    const sig = buttons.map((b) => b.innerText.trim()).join("|");
    if (sig !== STATE.lastSig) {
      STATE.lastSig = sig;
      console.debug(
        "[AuraFarmer] buttons seen:",
        buttons.map((b) => b.innerText.trim()),
      );
    }
    if (buttons.length === 0) {
      STATE.singleText = null;
      return;
    }
    if (buttons.length !== 1) STATE.singleText = null;

    // CASE 1: Single Continuation Button (Dialogue Mode)
    if (buttons.length === 1) {
      const btn = buttons[0];
      const text = btn.innerText.trim();

      // A lone reply bubble (e.g. "Granny's Duck Pie Recipe?") is also dialogue:
      // accept any single button once it has been stable for 2 consecutive ticks
      // (avoids clicking a quiz option that is still rendering its siblings).
      STATE.singleCount =
        STATE.singleText === text ? (STATE.singleCount || 0) + 1 : 1;
      STATE.singleText = text;
      const stable = STATE.singleCount >= 2;

      if ((CONTINUATION_RE.test(text) || stable) && CONFIG.autoDialogue) {
        STATE.processing = true;
        const delay = getJitterDelay();
        addLog(`Advancing dialogue ("${text}")...`, "#ffd54f");

        await sleep(delay);
        const liveButtons = findInteractiveElements();
        if (liveButtons[0] && liveButtons[0].isConnected) {
          liveButtons[0].click();
        }
        unlock(800);
        return;
      }
    }

    // CASE 2: Multi-choice Quiz Question
    if (buttons.length >= 2) {
      const choices = buttons.map((b) => b.innerText.trim());
      const questionText = getLatestAlbertMessage();
      const questionHash = getScreenHash(questionText, choices);

      if (questionHash === STATE.lastQuestionHash) return;

      const isQuiz =
        choices.every((c) => c.length > 2) &&
        !choices.some((c) => /sound/i.test(c));
      if (!isQuiz) return;

      STATE.processing = true;
      STATE.lastQuestionHash = questionHash;
      addLog(
        `Sending quiz question (${choices.length} options) to Pi...`,
        "#80d8ff",
      );

      buttons.forEach((b) => b.classList.add("fa-scan"));

      if (STATE.connected && STATE.ws?.readyState === WebSocket.OPEN) {
        STATE.ws.send(
          JSON.stringify({
            type: "solve",
            id: questionHash,
            question: questionText,
            choices: choices,
            model: CONFIG.model,
            thinking: CONFIG.thinking,
          }),
        );
      } else {
        solveViaRest(questionText, choices)
          .then((data) => handleAnswerResponse({ ...data, id: questionHash }))
          .catch((err) => {
            addLog(`Error solving: ${err.message}`, "#ff5252");
            STATE.lastQuestionHash = null; // Clear lock to allow retry
            unlock(0);
          });
      }
    }
  }

  async function handleAnswerResponse(data) {
    // 1. Validate response status
    if (data.status !== "success" || typeof data.choice_index !== "number") {
      addLog(`Failed to solve: ${data.error || "Unknown error"}`, "#ff5252");
      STATE.lastQuestionHash = null; // Allow retry on failure
      unlock(0);
      return;
    }

    // 2. Cross-screen transition check: ensure screen hasn't changed while solving
    const currentButtons = findInteractiveElements();
    const currentText = getLatestAlbertMessage();
    const currentHash = getScreenHash(
      currentText,
      currentButtons.map((b) => b.innerText.trim()),
    );

    if (data.id && data.id !== currentHash) {
      addLog(
        "Screen transitioned during solve. Discarded stale answer.",
        "#ffb74d",
      );
      unlock(0);
      return;
    }

    // 3. Highlight choice
    addLog(
      `Pi chose [${data.choice_index}]: "${data.choice_text?.slice(0, 25)}..."`,
      "#69f0ae",
    );
    currentButtons.forEach((b, i) => {
      b.classList.remove("fa-scan");
      b.classList.toggle("fa-pick", i === data.choice_index);
      b.classList.toggle("fa-dim", i !== data.choice_index);
    });

    // 4. Click & Confirm
    if (CONFIG.autoAnswer) {
      await sleep(getJitterDelay());

      // Re-query buttons to avoid detached DOM node references
      const liveButtons = findInteractiveElements();
      const targetBtn = liveButtons[data.choice_index];

      if (targetBtn && targetBtn.isConnected) {
        targetBtn.click();
        addLog(`Clicked answer! (${data.reason || "Optimal"})`, "#b9f6ca");

        await sleep(600);
        const confirmBtn = Array.from(document.querySelectorAll("button")).find(
          (b) =>
            isVisible(b) &&
            /\b(submit|confirmer|validate|valider|ok|done)\b/i.test(
              b.innerText.trim(),
            ),
        );
        if (confirmBtn && confirmBtn.isConnected) {
          confirmBtn.click();
        }
      } else {
        addLog("Target button detached before click", "#ff5252");
      }
    } else {
      addLog(`Assist Mode: highlighted choice ${data.choice_index}`, "#ffd740");
    }

    unlock(1000);
  }

  // --- Floating Control HUD UI ---
  function injectHud() {
    if (document.getElementById("aurafarmer-hud")) return;

    const hud = document.createElement("div");
    hud.id = "aurafarmer-hud";
    hud.innerHTML = `
      <div id="aurafarmer-header">
        <span id="aurafarmer-dot">●</span>
        <strong style="letter-spacing: 0.5px;">AuraFarmer</strong>
        <span id="aurafarmer-status">Connecting...</span>
        <button id="aurafarmer-min-btn">−</button>
      </div>
      <div id="aurafarmer-body">
        <label class="aurafarmer-toggle">
          <input type="checkbox" id="aurafarmer-auto-dialogue" ${CONFIG.autoDialogue ? "checked" : ""}>
          <span>Auto-Dialogue (Clicks "So…")</span>
        </label>
        <label class="aurafarmer-toggle">
          <input type="checkbox" id="aurafarmer-auto-answer" ${CONFIG.autoAnswer ? "checked" : ""}>
          <span>Autopilot (Auto-Click Quiz)</span>
        </label>
        <label class="aurafarmer-select">
          <span>Model</span>
          <select id="aurafarmer-model"><option value="">Pi default</option></select>
        </label>
        <label class="aurafarmer-select">
          <span>Thinking</span>
          <select id="aurafarmer-thinking"><option value="">Pi default</option></select>
        </label>
        <div style="font-size: 11px; margin-top: 4px; color: #888; display: flex; justify-content: space-between;">
          <span>Delay: 1.0s - 4.0s jitter</span>
          <span style="color: #64b5f6;">Pi Engine</span>
        </div>
        <div id="aurafarmer-log"></div>
      </div>
    `;

    const style = document.createElement("style");
    style.textContent = `
      #aurafarmer-hud {
        position: fixed;
        bottom: 18px;
        right: 18px;
        width: 290px;
        background: rgba(18, 18, 24, 0.94);
        backdrop-filter: blur(10px);
        color: #f0f0f0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
        z-index: 9999999;
        overflow: hidden;
        user-select: none;
      }
      #aurafarmer-header {
        display: flex;
        align-items: center;
        padding: 8px 12px;
        background: rgba(255, 255, 255, 0.05);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        gap: 6px;
      }
      #aurafarmer-dot { font-size: 14px; color: #ff5252; }
      #aurafarmer-status { font-size: 11px; color: #aaa; flex: 1; }
      #aurafarmer-min-btn { background: transparent; border: none; color: #aaa; cursor: pointer; font-size: 16px; padding: 0 4px; }
      #aurafarmer-min-btn:hover { color: #fff; }
      #aurafarmer-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
      .aurafarmer-toggle { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12px; }
      .aurafarmer-toggle input { cursor: pointer; }
      .aurafarmer-select { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
      .aurafarmer-select select {
        flex: 1; max-width: 190px; background: #1e1e28; color: #f0f0f0;
        border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 5px; padding: 2px 4px; font-size: 11px;
      }
      #aurafarmer-log {
        margin-top: 4px;
        padding: 6px;
        background: rgba(0, 0, 0, 0.4);
        border-radius: 6px;
        height: 75px;
        overflow-y: auto;
        font-family: monospace;
        font-size: 10px;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      /* Scoped highlight styles */
      .fa-scan { box-shadow: 0 0 6px rgba(0, 188, 212, 0.5) !important; transition: all 0.3s !important; }
      .fa-pick { border: 2px solid #00e676 !important; box-shadow: 0 0 16px rgba(0, 230, 118, 0.7) !important; background: rgba(0, 230, 118, 0.15) !important; }
      .fa-dim { opacity: 0.55 !important; }
    `;

    document.head.appendChild(style);
    document.body.appendChild(hud);

    function bindToggle(id, key, label) {
      document.getElementById(id).addEventListener("change", (e) => {
        CONFIG[key] = e.target.checked;
        GM_setValue(key, CONFIG[key]);
        addLog(`${label}: ${CONFIG[key] ? "ON" : "OFF"}`);
      });
    }

    bindToggle("aurafarmer-auto-dialogue", "autoDialogue", "Auto-Dialogue");
    bindToggle("aurafarmer-auto-answer", "autoAnswer", "Autopilot");

    function bindSelect(id, key, label) {
      document.getElementById(id).addEventListener("change", (e) => {
        CONFIG[key] = e.target.value;
        GM_setValue(key, CONFIG[key]);
        STATE.lastQuestionHash = null; // let the current question be re-solved with the new settings
        addLog(`${label}: ${CONFIG[key] || "Pi default"}`);
      });
    }

    bindSelect("aurafarmer-model", "model", "Model");
    bindSelect("aurafarmer-thinking", "thinking", "Thinking");

    let minimized = false;
    document
      .getElementById("aurafarmer-min-btn")
      .addEventListener("click", () => {
        minimized = !minimized;
        document.getElementById("aurafarmer-body").style.display = minimized
          ? "none"
          : "flex";
        document.getElementById("aurafarmer-min-btn").textContent = minimized
          ? "+"
          : "−";
      });
  }

  function populateModelSelectors({ models = [], thinking_levels: levels = [] }) {
    const fill = (id, items, current, defaultLabel) => {
      const sel = document.getElementById(id);
      if (!sel) return current;
      sel.replaceChildren(new Option(defaultLabel, ""));
      for (const [value, label] of items) sel.add(new Option(label, value));
      const valid = items.some(([value]) => value === current);
      sel.value = valid ? current : "";
      return sel.value;
    };
    CONFIG.model = fill("aurafarmer-model", models.map((m) => [m.id, m.thinking ? m.id : `${m.id} (no thinking)`]), CONFIG.model, "Pi default");
    CONFIG.thinking = fill("aurafarmer-thinking", levels.map((l) => [l, l]), CONFIG.thinking, "Pi default");
    GM_setValue("model", CONFIG.model);
    GM_setValue("thinking", CONFIG.thinking);
  }

  function updateHudStatus(connected) {
    const dot = document.getElementById("aurafarmer-dot");
    const status = document.getElementById("aurafarmer-status");
    if (!dot || !status) return;

    dot.style.color = connected ? "#00e676" : "#ff5252";
    status.textContent = connected ? "Pi Online" : "Pi Offline";
    status.style.color = connected ? "#00e676" : "#ff5252";
  }

  function init() {
    injectHud();
    connectWebSocket();
    checkDaemonOnStartup();
    setInterval(checkAndAct, 800);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
