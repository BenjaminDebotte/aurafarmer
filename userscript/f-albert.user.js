// ==UserScript==
// @name         f-albert: TryRiot Autopilot & Assistant
// @namespace    https://github.com/bdebotte/f-albert
// @version      1.0.0
// @description  Automated solver and autopilot for TryRiot training missions powered by local Pi engine
// @match        https://app.tryriot.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // --- Configuration & State ---
  const CONFIG = {
    wsUrl: 'ws://127.0.0.1:8765',
    httpUrl: 'http://127.0.0.1:8765/solve',
    autoDialogue: GM_getValue('autoDialogue', true),
    autoAnswer: GM_getValue('autoAnswer', true),
    minDelayMs: GM_getValue('minDelayMs', 1200),
    maxDelayMs: GM_getValue('maxDelayMs', 2200),
  };

  const STATE = {
    connected: false,
    ws: null,
    processing: false,
    lastQuestionHash: null,
    lastActionTime: 0,
    log: [],
  };

  // Phrases indicating simple dialogue advancement (not a quiz evaluation)
  const CONTINUATION_PHRASES = [
    'so…', 'so...', 'continue', 'continuer', 'next', 'suivant',
    'got it', 'compris', "let's go", "c'est parti", "i'm ready", "je suis prêt",
    'understood', 'understands', 'okay', 'ok', 'start', 'commencer',
    'so what', 'what next', 'then?'
  ];

  function getJitterDelay() {
    return Math.floor(Math.random() * (CONFIG.maxDelayMs - CONFIG.minDelayMs + 1)) + CONFIG.minDelayMs;
  }

  function addLog(msg, color = '#ffffff') {
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    STATE.log.unshift({ time, msg, color });
    if (STATE.log.length > 8) STATE.log.pop();
    renderHudLog();
  }

  // --- WebSocket Bridge Client ---
  function connectWebSocket() {
    if (STATE.ws && (STATE.ws.readyState === WebSocket.OPEN || STATE.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      STATE.ws = new WebSocket(CONFIG.wsUrl);

      STATE.ws.onopen = () => {
        STATE.connected = true;
        updateHudStatus(true);
        addLog('Connected to f-albert (Pi)', '#00e676');
      };

      STATE.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'answer') {
            handleAnswerResponse(data);
          }
        } catch (e) {
          console.error('[f-albert] WS parse error:', e);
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
    } catch (e) {
      STATE.connected = false;
      updateHudStatus(false);
      setTimeout(connectWebSocket, 3000);
    }
  }

  // Fallback REST solver if WS is ever down
  async function solveViaRest(question, choices) {
    const res = await fetch(CONFIG.httpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, choices }),
    });
    return await res.json();
  }

  // --- DOM Scanner & Actions ---
  function findInteractiveElements() {
    // Collect clickable elements on screen
    const allButtons = Array.from(document.querySelectorAll('button, [role="button"]'))
      .filter(el => {
        if (!el.offsetParent) return false; // must be visible
        const text = el.innerText?.trim();
        if (!text) return false;
        if (text.includes('Disable sound') || text === 'Send' || text.includes('f-albert')) return false;
        return true;
      });

    return allButtons;
  }

  function getLatestAlbertMessage() {
    // Look for chat message bubbles or speech prompts
    const candidateNodes = Array.from(document.querySelectorAll('p, [class*="bubble"], [class*="message"], [class*="text"], [class*="dialogue"]'))
      .filter(el => el.offsetParent !== null)
      .map(el => el.innerText?.trim())
      .filter(t => t && t.length > 10 && !t.includes('f-albert') && !t.includes('Disable sound'));

    return candidateNodes.slice(-3).join('\n') || 'What is the most secure cybersecurity choice?';
  }

  function checkAndAct() {
    if (STATE.processing) return;

    const now = Date.now();
    if (now - STATE.lastActionTime < 1000) return; // cooldown guard

    const buttons = findInteractiveElements();
    if (buttons.length === 0) return;

    // CASE 1: Single Continuation Button (Dialogue Mode)
    if (buttons.length === 1) {
      const btn = buttons[0];
      const text = btn.innerText.trim().toLowerCase();
      const isContinuation = CONTINUATION_PHRASES.some(phrase => text.includes(phrase));

      if (isContinuation && CONFIG.autoDialogue) {
        STATE.processing = true;
        const delay = getJitterDelay();
        addLog(`Advancing dialogue ("${btn.innerText.trim()}")...`, '#ffd54f');

        setTimeout(() => {
          btn.click();
          STATE.lastActionTime = Date.now();
          STATE.processing = false;
        }, delay);
        return;
      }
    }

    // CASE 2: Multi-choice Quiz / Evaluation Question
    if (buttons.length >= 2) {
      const choices = buttons.map(b => b.innerText.trim());
      const questionText = getLatestAlbertMessage();
      const questionHash = `${questionText}:::${choices.join('||')}`;

      if (questionHash === STATE.lastQuestionHash) {
        return; // Already solved/handling this exact screen
      }

      // Check if this looks like a choice set (options with meaningful text)
      const isQuiz = choices.every(c => c.length > 2) && !choices.some(c => c.toLowerCase().includes('sound'));
      if (!isQuiz) return;

      STATE.processing = true;
      STATE.lastQuestionHash = questionHash;
      addLog(`Sending quiz question (${choices.length} options) to Pi...`, '#80d8ff');

      // Highlight options as scanning
      buttons.forEach(b => {
        b.style.transition = 'all 0.3s';
        b.style.boxShadow = '0 0 5px rgba(0, 188, 212, 0.4)';
      });

      if (STATE.connected && STATE.ws?.readyState === WebSocket.OPEN) {
        STATE.ws.send(JSON.stringify({
          type: 'solve',
          id: questionHash,
          question: questionText,
          choices: choices
        }));
      } else {
        // Fallback to REST
        solveViaRest(questionText, choices)
          .then(data => handleAnswerResponse({ ...data, id: questionHash }))
          .catch(err => {
            addLog(`Error solving: ${err.message}`, '#ff5252');
            STATE.processing = false;
          });
      }
    }
  }

  function handleAnswerResponse(data) {
    if (data.status !== 'success' || typeof data.choice_index !== 'number') {
      addLog(`Failed to solve: ${data.error || 'Unknown error'}`, '#ff5252');
      STATE.processing = false;
      return;
    }

    const buttons = findInteractiveElements();
    const targetBtn = buttons[data.choice_index];

    if (!targetBtn) {
      addLog(`Target choice [${data.choice_index}] not found on screen`, '#ff5252');
      STATE.processing = false;
      return;
    }

    addLog(`Pi chose [${data.choice_index}]: "${data.choice_text?.slice(0, 25)}..."`, '#69f0ae');

    // Visual feedback on the chosen button
    buttons.forEach((b, i) => {
      if (i === data.choice_index) {
        b.style.border = '2px solid #00e676';
        b.style.boxShadow = '0 0 15px rgba(0, 230, 118, 0.6)';
        b.style.backgroundColor = 'rgba(0, 230, 118, 0.15)';
      } else {
        b.style.opacity = '0.6';
        b.style.boxShadow = 'none';
      }
    });

    if (CONFIG.autoAnswer) {
      const delay = getJitterDelay();
      setTimeout(() => {
        targetBtn.click();
        addLog(`Clicked answer! (${data.reason || 'Optimal'})`, '#b9f6ca');

        // Look for a secondary "Submit" or "Confirm" button if TryRiot requires confirmation
        setTimeout(() => {
          const confirmBtn = Array.from(document.querySelectorAll('button'))
            .find(b => b.offsetParent !== null && /submit|confirmer|validate|valider|ok|done/i.test(b.innerText.trim()));
          if (confirmBtn) {
            confirmBtn.click();
          }
          STATE.lastActionTime = Date.now();
          STATE.processing = false;
        }, 600);
      }, delay);
    } else {
      addLog(`Assist Mode: highlighted choice ${data.choice_index}`, '#ffd740');
      STATE.processing = false;
    }
  }

  // --- Floating Control HUD UI ---
  function injectHud() {
    if (document.getElementById('f-albert-hud')) return;

    const hud = document.createElement('div');
    hud.id = 'f-albert-hud';
    hud.innerHTML = `
      <div id="f-albert-header">
        <span id="f-albert-dot">●</span>
        <strong style="letter-spacing: 0.5px;">f-albert</strong>
        <span id="f-albert-status">Connecting...</span>
        <button id="f-albert-min-btn">−</button>
      </div>
      <div id="f-albert-body">
        <label class="f-albert-toggle">
          <input type="checkbox" id="f-albert-auto-dialogue" ${CONFIG.autoDialogue ? 'checked' : ''}>
          <span>Auto-Dialogue (Clicks "So…")</span>
        </label>
        <label class="f-albert-toggle">
          <input type="checkbox" id="f-albert-auto-answer" ${CONFIG.autoAnswer ? 'checked' : ''}>
          <span>Autopilot (Auto-Click Quiz)</span>
        </label>
        <div style="font-size: 11px; margin-top: 6px; color: #aaa; display: flex; justify-content: space-between;">
          <span>Delay: ${CONFIG.minDelayMs / 1000}s - ${CONFIG.maxDelayMs / 1000}s</span>
          <span style="color: #64b5f6;">Pi Engine</span>
        </div>
        <div id="f-albert-log"></div>
      </div>
    `;

    const style = document.createElement('style');
    style.textContent = `
      #f-albert-hud {
        position: fixed;
        bottom: 18px;
        right: 18px;
        width: 290px;
        background: rgba(18, 18, 24, 0.92);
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
      #f-albert-header {
        display: flex;
        align-items: center;
        padding: 8px 12px;
        background: rgba(255, 255, 255, 0.05);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        gap: 6px;
      }
      #f-albert-dot {
        font-size: 14px;
        color: #ff5252;
      }
      #f-albert-status {
        font-size: 11px;
        color: #aaa;
        flex: 1;
      }
      #f-albert-min-btn {
        background: transparent;
        border: none;
        color: #aaa;
        cursor: pointer;
        font-size: 16px;
        padding: 0 4px;
      }
      #f-albert-min-btn:hover { color: #fff; }
      #f-albert-body {
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .f-albert-toggle {
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        font-size: 12px;
      }
      .f-albert-toggle input { cursor: pointer; }
      #f-albert-log {
        margin-top: 4px;
        padding: 6px;
        background: rgba(0, 0, 0, 0.35);
        border-radius: 6px;
        height: 75px;
        overflow-y: auto;
        font-family: monospace;
        font-size: 10px;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(hud);

    // Event Listeners
    document.getElementById('f-albert-auto-dialogue').addEventListener('change', (e) => {
      CONFIG.autoDialogue = e.target.checked;
      GM_setValue('autoDialogue', CONFIG.autoDialogue);
      addLog(`Auto-Dialogue: ${CONFIG.autoDialogue ? 'ON' : 'OFF'}`);
    });

    document.getElementById('f-albert-auto-answer').addEventListener('change', (e) => {
      CONFIG.autoAnswer = e.target.checked;
      GM_setValue('autoAnswer', CONFIG.autoAnswer);
      addLog(`Autopilot: ${CONFIG.autoAnswer ? 'ON (Auto-Click)' : 'OFF (Assist Only)'}`);
    });

    let minimized = false;
    document.getElementById('f-albert-min-btn').addEventListener('click', () => {
      minimized = !minimized;
      document.getElementById('f-albert-body').style.display = minimized ? 'none' : 'flex';
      document.getElementById('f-albert-min-btn').textContent = minimized ? '+' : '−';
    });
  }

  function updateHudStatus(connected) {
    const dot = document.getElementById('f-albert-dot');
    const status = document.getElementById('f-albert-status');
    if (!dot || !status) return;

    if (connected) {
      dot.style.color = '#00e676';
      status.textContent = 'Pi Online';
      status.style.color = '#00e676';
    } else {
      dot.style.color = '#ff5252';
      status.textContent = 'Pi Offline';
      status.style.color = '#ff5252';
    }
  }

  function renderHudLog() {
    const container = document.getElementById('f-albert-log');
    if (!container) return;
    container.innerHTML = STATE.log
      .map(item => `<div><span style="color:#777;">[${item.time}]</span> <span style="color:${item.color}">${item.msg}</span></div>`)
      .join('');
  }

  // --- Bootstrapper ---
  function init() {
    console.log('[f-albert] Injecting TryRiot Autopilot & Assistant...');
    injectHud();
    connectWebSocket();

    // Observe DOM mutations & poll gently every 800ms
    setInterval(checkAndAct, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
