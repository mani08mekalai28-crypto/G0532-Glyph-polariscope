// Glyph Polariscope — 2D HTML5 Canvas Optics Puzzle Game
(function () {
  "use strict";

  const DIRS = [
    { dx: 1, dy: 0 },  // 0: Right
    { dx: 0, dy: 1 },  // 1: Down
    { dx: -1, dy: 0 }, // 2: Left
    { dx: 0, dy: -1 }, // 3: Up
  ];

  // Mirror/Splitter reflection map: state 0 = '/', state 1 = '\'
  const REFLECT = {
    0: [3, 2, 1, 0], // '/' : R<->U, D<->L
    1: [1, 0, 3, 2], // '\' : R<->D, L<->U
  };

  const COLORS = {
    white:   { core: "#fffaf0", glow: "#f2e5c6", hex: "#f5edda", label: "White" },
    amber:   { core: "#ffe494", glow: "#ffb703", hex: "#ffb703", label: "Amber" },
    cyan:    { core: "#b7fff7", glow: "#2ee6d6", hex: "#2ee6d6", label: "Cyan" },
    magenta: { core: "#ffb8d4", glow: "#ff4d8d", hex: "#ff4d8d", label: "Magenta" },
  };

  const POL_LABELS = {
    unpol: "Unpolarized",
    any: "Any Polarity",
    0: "0° (—)",
    45: "45° (/)",
    90: "90° (|)",
    135: "135° (\\)",
  };

  const STORAGE_KEY = "glyph-polariscope-progress-v1";

  // Explicit Game State Machine
  const GAME_STATE = Object.freeze({
    MAIN_MENU: "main_menu",
    LEVEL_1: "level_1",
    LEVEL_2: "level_2",
    LEVEL_COMPLETED: "level_completed",
    GAME_OVER: "game_over",
  });

  function levelStateForIndex(idx) {
    if (idx === 0) return GAME_STATE.LEVEL_1;
    if (idx === 1) return GAME_STATE.LEVEL_2;
    return `level_${idx + 1}`;
  }

  function angleDiff180(a, b) {
    const d = Math.abs(((a - b) % 180 + 180) % 180);
    return Math.min(d, 180 - d);
  }

  function normAngle180(a) {
    return ((a % 180) + 180) % 180;
  }

  function lerpAngleRad(cur, target, t) {
    let diff = target - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return cur + diff * t;
  }

  function isRotatable(tile) {
    if (!tile || tile.fixed) return false;
    return (
      tile.type === "mirror" ||
      tile.type === "splitter" ||
      tile.type === "polarizer" ||
      tile.type === "waveplate"
    );
  }

  function targetVisualAngle(tile) {
    if (tile.type === "mirror" || tile.type === "splitter") {
      // state 0 ('/') = -45deg, state 1 ('\') = +45deg
      return tile.state === 0 ? -Math.PI / 4 : Math.PI / 4;
    }
    if (tile.type === "polarizer") {
      return (tile.angle * Math.PI) / 180;
    }
    if (tile.type === "waveplate") {
      return tile.state === 0 ? 0 : Math.PI;
    }
    return 0;
  }

  class PolariscopeGame {
    constructor() {
      this.canvas = document.getElementById("polariscope-canvas");
      this.ctx = this.canvas.getContext("2d");
      this.audio = new window.PolariscopeAudio();
      this.levels = window.POLARISCOPE_LEVELS || [];

      this.currentLevelIdx = 0;
      this.level = null;
      this.tiles = [];
      this.tileMap = new Map();
      this.moves = 0;
      this.maxMoves = 6;
      this.history = [];
      this.won = false;
      this.gameOver = false;
      this.started = false;
      this.gameState = GAME_STATE.MAIN_MENU;

      // Progress: { [idx]: stars (1..3) }
      this.progress = this.loadProgress();

      // Raytrace output
      this.segments = [];
      this.blockedEvents = [];
      this.receiverStatus = new Map(); // "x,y" -> { lit, reasons, beamColor, beamPol, beamIntensity }
      this.prevLitSet = new Set();

      // Visual & FX state
      this.dpr = 1;
      this.viewW = 1000;
      this.viewH = 700;
      this.board = { ox: 0, oy: 0, cell: 80, cols: 5, rows: 3, ringR: 260, cx: 500, cy: 350 };
      this.hoverKey = null;
      this.selectedKey = null;
      this.draggingKey = null;
      this.dragMoved = false;
      this.dragStartPx = null;
      this.hintKey = null;
      this.hintTimer = 0;
      this.time = 0;
      this.stressGlow = 0;
      this.lastFrame = 0;
      this.particles = [];
      this.shockwaves = [];
      this.dust = [];
      this.hazards = [];
      this.windGusts = [];
      this.collisionCooldown = new Map();
      this.collisionFlash = new Map();
      this.collisionCount = 0;
      this.maxHazards = 12;
      this.tidePhase = "flood"; // "flood" (+1 -> Right) | "ebb" (-1 -> Left)
      this.tideInterval = 8;    // seconds per ebb/flood interval
      this.tideTimer = 0;
      this.tideDir = 1;
      this.levelTimer = 0;
      this.winDelayTimer = null;

      this.initDust();
      this.bindDOM();
      this.loadLevel(0, false, false);
      this.setState(GAME_STATE.MAIN_MENU);
      this.resize();
      this.updateAudioIcon();

      this.lastFrame = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    }

    initDust() {
      this.dust = [];
      for (let i = 0; i < 48; i++) {
        this.dust.push({
          x: Math.random(),
          y: Math.random(),
          r: 0.8 + Math.random() * 1.9,
          vx: 0.012 + Math.random() * 0.022,
          vy: (Math.random() - 0.5) * 0.008,
          a: 0.16 + Math.random() * 0.34,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }

    // Deterministic pseudo-random helper so desert ruins stay rock-steady
    seededRand(seed) {
      let s = (seed + 1) * 9301 + 49297;
      return () => {
        s = (s * 9301 + 49297) % 233280;
        return s / 233280;
      };
    }

    buildDesertRuins(seed) {
      const rand = this.seededRand(seed * 17 + 5);
      const monoliths = [];
      for (let i = 0; i < 12; i++) {
        monoliths.push({
          x: 0.04 + (i / 11) * 0.92 + (rand() - 0.5) * 0.05,
          yBase: 0.34 + rand() * 0.18,
          w: 0.018 + rand() * 0.028,
          h: 0.09 + rand() * 0.16,
          tilt: (rand() - 0.5) * 0.14,
          broken: rand() > 0.35,
          slope: (rand() - 0.5) * 0.35,
          layer: i % 2,
        });
      }

      const courtRuins = [];
      for (let i = 0; i < 10; i++) {
        const angle = (i / 10) * Math.PI * 2 + (rand() - 0.5) * 0.25;
        courtRuins.push({
          angle,
          distMult: 1.07 + rand() * 0.16,
          w: 14 + rand() * 24,
          h: 10 + rand() * 18,
          rot: (rand() - 0.5) * 0.9,
          isPillar: rand() > 0.55,
        });
      }

      const sunkenSlabs = [];
      for (let i = 0; i < 9; i++) {
        const a = rand() * Math.PI * 2;
        const dist = 0.15 + rand() * 0.65;
        sunkenSlabs.push({
          rx: Math.cos(a) * dist,
          ry: Math.sin(a) * dist,
          w: 0.1 + rand() * 0.14,
          h: 0.06 + rand() * 0.1,
          rot: (rand() - 0.5) * 0.6,
        });
      }

      this.ruinLayout = { monoliths, courtRuins, sunkenSlabs };
    }

    loadProgress() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return {};
    }

    saveProgress() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.progress));
      } catch (_) {}
    }

    bindDOM() {
      this.elAppShell = document.getElementById("app-shell");
      this.elLevel = document.getElementById("hud-level");
      this.elMoves = document.getElementById("hud-moves");
      this.elMovesBadge = document.getElementById("moves-badge");
      this.elGlyphs = document.getElementById("hud-glyphs");
      this.elTideBadge = document.getElementById("tide-badge");
      this.elTide = document.getElementById("hud-tide");
      this.elTimer = document.getElementById("hud-timer");
      this.elAlignBadge = document.getElementById("align-badge");
      this.elAlign = document.getElementById("hud-align");
      this.elWindBadge = document.getElementById("wind-badge");
      this.elWind = document.getElementById("hud-wind");
      this.elChamberName = document.getElementById("chamber-name");
      this.elChamberSub = document.getElementById("chamber-sub");
      this.elInspectorText = document.getElementById("inspector-text");
      this.elInspectorDot = document.getElementById("inspector-dot");
      this.elUndoBtn = document.getElementById("btn-undo");
      this.elPrevLevelBtn = document.getElementById("btn-prev-level");
      this.elNextLevelBtn = document.getElementById("btn-next-level");
      this.elCaption = document.getElementById("chamber-caption");
      this.elBottomDock = document.getElementById("bottom-dock");
      this.elReadout = document.getElementById("polariscope-readout");
      this.elRoP = document.getElementById("ro-p");
      this.elRoA = document.getElementById("ro-a");
      this.elRoDelta = document.getElementById("ro-delta");
      this.elRoTrans = document.getElementById("ro-trans");
      this.elTutorialBanner = document.getElementById("tutorial-banner");
      this.elTutorialText = document.getElementById("tutorial-text");

      // Clickable P / A node selector pills in the live two-node readout bar
      if (this.elRoP) {
        this.elRoP.addEventListener("click", () => {
          if (!this.started || this.won || this.gameOver) return;
          const pNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "polarizer");
          if (pNode) this.selectNode(pNode, true);
        });
      }
      if (this.elRoA) {
        this.elRoA.addEventListener("click", () => {
          if (!this.started || this.won || this.gameOver) return;
          const aNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "analyzer");
          if (aNode) this.selectNode(aNode, true);
        });
      }

      this.elTitleOverlay = document.getElementById("title-overlay");
      this.elInstructionsOverlay = document.getElementById("instructions-overlay");
      this.elExitOverlay = document.getElementById("exit-overlay");
      this.elLevelsOverlay = document.getElementById("levels-overlay");
      this.elLevelsGrid = document.getElementById("levels-grid");
      this.elWinOverlay = document.getElementById("win-overlay");
      this.elGameOverOverlay = document.getElementById("gameover-overlay");
      this.elCompleteOverlay = document.getElementById("complete-overlay");

      window.addEventListener("resize", () => this.resize());

      this.canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
      this.canvas.addEventListener("pointerleave", () => {
        this.hoverKey = null;
        this.updateInspector(null);
      });
      this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
      this.canvas.addEventListener("pointerup", (e) => this.onPointerUp(e));
      this.canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      const startPlay = () => {
        this.audio.ensureContext();
        this.audio.startMusic();
        this.audio.playClick(1.1);
        this.loadLevel(0, false, true); // transitions to GAME_STATE.LEVEL_1
      };

      const returnToMainMenu = () => {
        this.audio.playClick(0.9);
        this.setState(GAME_STATE.MAIN_MENU);
      };

      document.getElementById("btn-play").addEventListener("click", startPlay);

      document.getElementById("btn-instructions").addEventListener("click", () => {
        this.audio.ensureContext();
        this.audio.playClick(0.95);
        this.elInstructionsOverlay.classList.remove("hidden");
      });
      document.getElementById("btn-close-instructions").addEventListener("click", () => {
        this.elInstructionsOverlay.classList.add("hidden");
      });
      document.getElementById("btn-inst-back").addEventListener("click", () => {
        this.elInstructionsOverlay.classList.add("hidden");
      });
      document.getElementById("btn-inst-play").addEventListener("click", startPlay);

      document.getElementById("btn-exit").addEventListener("click", () => {
        this.audio.ensureContext();
        this.audio.playClick(0.75);
        // Attempt closing the tab; browsers block closing user-opened tabs, so show farewell screen as fallback
        try {
          window.close();
        } catch (_) {}
        setTimeout(() => {
          if (!window.closed) {
            this.elTitleOverlay.classList.add("hidden");
            this.elExitOverlay.classList.remove("hidden");
          }
        }, 80);
      });
      document.getElementById("btn-exit-return").addEventListener("click", () => {
        this.elExitOverlay.classList.add("hidden");
        this.elTitleOverlay.classList.remove("hidden");
        this.audio.playClick(1.0);
      });

      document.getElementById("btn-levels").addEventListener("click", () => this.openLevelsModal());
      document.getElementById("btn-home").addEventListener("click", returnToMainMenu);
      document.getElementById("btn-win-menu").addEventListener("click", returnToMainMenu);
      document.getElementById("btn-go-menu").addEventListener("click", returnToMainMenu);
      document.getElementById("btn-go-retry").addEventListener("click", () => {
        this.resetLevel();
      });
      this.elPrevLevelBtn.addEventListener("click", () => {
        if (this.currentLevelIdx > 0) {
          this.elWinOverlay.classList.add("hidden");
          this.loadLevel(this.currentLevelIdx - 1, true);
        }
      });
      this.elNextLevelBtn.addEventListener("click", () => {
        if (this.currentLevelIdx + 1 < this.levels.length) {
          this.elWinOverlay.classList.add("hidden");
          this.loadLevel(this.currentLevelIdx + 1, true);
        }
      });
      document.getElementById("btn-close-levels").addEventListener("click", () => this.elLevelsOverlay.classList.add("hidden"));
      document.getElementById("btn-hint").addEventListener("click", () => this.triggerHint());
      document.getElementById("btn-undo").addEventListener("click", () => this.undo());
      document.getElementById("btn-reset").addEventListener("click", () => this.resetLevel());
      document.getElementById("btn-audio").addEventListener("click", () => {
        this.audio.toggleMute();
        this.updateAudioIcon();
      });

      document.getElementById("btn-replay").addEventListener("click", () => {
        this.elWinOverlay.classList.add("hidden");
        this.resetLevel();
      });
      document.getElementById("btn-next").addEventListener("click", () => {
        this.elWinOverlay.classList.add("hidden");
        if (this.currentLevelIdx + 1 < this.levels.length) {
          this.loadLevel(this.currentLevelIdx + 1, true);
        } else {
          this.showGrandComplete();
        }
      });

      document.getElementById("btn-complete-levels").addEventListener("click", () => {
        this.elCompleteOverlay.classList.add("hidden");
        this.openLevelsModal();
      });
      document.getElementById("btn-restart-all").addEventListener("click", () => {
        this.elCompleteOverlay.classList.add("hidden");
        this.loadLevel(0, true);
      });

      window.addEventListener("keydown", (e) => {
        if (!this.started) {
          if (e.key === "Escape") {
            this.elInstructionsOverlay.classList.add("hidden");
            if (!this.elExitOverlay.classList.contains("hidden")) {
              this.elExitOverlay.classList.add("hidden");
              this.elTitleOverlay.classList.remove("hidden");
            }
            return;
          }
          if ((e.key === "Enter" || e.key === " ") &&
              !this.elTitleOverlay.classList.contains("hidden")) {
            e.preventDefault();
            startPlay();
          }
          return;
        }
        const key = e.key.toLowerCase();
        if (key === "r") {
          this.resetLevel();
        } else if (key === "z") {
          this.undo();
        } else if (key === "h") {
          this.triggerHint();
        } else if (key === "m") {
          this.audio.toggleMute();
          this.updateAudioIcon();
        } else if (e.key === "Tab") {
          e.preventDefault();
          this.cycleSelection(e.shiftKey ? -1 : 1);
        } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
          e.preventDefault();
          this.rotateSelected(false); // CW (+45°)
        } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
          e.preventDefault();
          this.rotateSelected(true); // CCW (-45°)
        } else if (key === "w") {
          this.moveSelectedBy(0, -1);
        } else if (key === "s") {
          this.moveSelectedBy(0, 1);
        } else if (key === "a") {
          this.moveSelectedBy(-1, 0);
        } else if (key === "d") {
          this.moveSelectedBy(1, 0);
        } else if (e.key === "]") {
          if (this.currentLevelIdx + 1 < this.levels.length) {
            this.loadLevel(this.currentLevelIdx + 1, true);
          }
        } else if (e.key === "[") {
          if (this.currentLevelIdx > 0) {
            this.loadLevel(this.currentLevelIdx - 1, true);
          }
        } else if (e.key === "Escape") {
          this.elLevelsOverlay.classList.add("hidden");
        }
      });
    }

    updateAudioIcon() {
      const on = document.getElementById("audio-icon-on");
      const off = document.getElementById("audio-icon-off");
      on.classList.toggle("hidden", this.audio.muted);
      off.classList.toggle("hidden", !this.audio.muted);
    }

    // Centralized state machine transition handler
    setState(nextState) {
      if (this.winDelayTimer) {
        clearTimeout(this.winDelayTimer);
        this.winDelayTimer = null;
      }
      this.gameState = nextState;
      if (this.elAppShell) this.elAppShell.setAttribute("data-game-state", nextState);

      // Hide transient modals before showing the state's primary overlay
      this.elTitleOverlay.classList.add("hidden");
      this.elInstructionsOverlay.classList.add("hidden");
      this.elExitOverlay.classList.add("hidden");
      this.elLevelsOverlay.classList.add("hidden");
      this.elWinOverlay.classList.add("hidden");
      this.elGameOverOverlay.classList.add("hidden");
      this.elCompleteOverlay.classList.add("hidden");

      if (nextState === GAME_STATE.MAIN_MENU) {
        this.started = false;
        this.won = false;
        this.gameOver = false;
        this.elTitleOverlay.classList.remove("hidden");
      } else if (nextState === GAME_STATE.LEVEL_COMPLETED) {
        this.started = true;
        this.won = true;
        this.gameOver = false;
        this.elWinOverlay.classList.remove("hidden");
      } else if (nextState === GAME_STATE.GAME_OVER) {
        this.started = true;
        this.won = false;
        this.gameOver = true;
        this.elGameOverOverlay.classList.remove("hidden");
      } else {
        // Active gameplay state: LEVEL_1, LEVEL_2, or level_3..level_8
        this.started = true;
        this.won = false;
        this.gameOver = false;
      }

      this.updateHUD();
    }

    loadLevel(idx, playSound = true, enterState = true) {
      if (this.winDelayTimer) {
        clearTimeout(this.winDelayTimer);
        this.winDelayTimer = null;
      }
      this.currentLevelIdx = idx;
      this.level = this.levels[idx];
      this.maxMoves = this.level.maxMoves || Math.max(5, (this.level.par || 3) + 5);
      this.tiles = this.level.tiles.map((t) => {
        const clone = Object.assign({}, t);
        clone.visAngle = targetVisualAngle(clone);
        clone.pulse = 0;
        return clone;
      });
      this.tileMap.clear();
      this.tiles.forEach((t) => this.tileMap.set(`${t.x},${t.y}`, t));

      this.moves = 0;
      this.history = [];
      this.won = false;
      this.gameOver = false;
      this.hintKey = null;
      this.hintTimer = 0;
      this.prevLitSet.clear();
      this.prevCrossedCount = 0;
      this.stressGlow = 0;
      this.particles = [];
      this.shockwaves = [];
      this.collisionCooldown = new Map();
      this.collisionFlash = new Map();
      this.collisionCount = 0;

      this.computeLayout();
      this.buildDesertRuins(idx);
      // Scale Ebb & Flood reversal speed with level difficulty (calmer on Level 1, faster on higher chambers)
      this.tideInterval = idx === 0 ? 10 : Math.max(4, 8 - Math.floor(idx * 0.6));
      this.tideTimer = 0;
      this.levelTimer = 0;
      this.initHazards(idx);
      this.initWindGusts(idx);
      this.selectDefaultFilter();
      this.traceOptics(false);
      if (enterState) {
        this.setState(levelStateForIndex(idx));
      } else {
        this.updateHUD();
      }
      this.updateInspector(null);

      if (playSound) this.audio.playClick(0.85);
    }

    resetLevel() {
      this.elWinOverlay.classList.add("hidden");
      this.elGameOverOverlay.classList.add("hidden");
      this.loadLevel(this.currentLevelIdx, true, true);
    }

    undo() {
      if (this.won || this.gameOver || this.history.length === 0) return;
      const prev = this.history.pop();
      const tile = this.tileMap.get(prev.key);
      if (tile) {
        if (tile.type === "polarizer") tile.angle = prev.val;
        else tile.state = prev.val;
        this.moves = Math.max(0, this.moves - 1);
        this.audio.playClick(0.82);
        this.traceOptics(true);
        this.updateHUD();
        this.updateInspector(tile);
      }
    }

    triggerHint() {
      if (this.won || this.gameOver) return;
      // Find first rotatable tile not at its solution state
      const candidate = this.tiles.find((t) => {
        if (!isRotatable(t) || t.solution === undefined) return false;
        if (t.type === "polarizer") return t.angle !== t.solution;
        return t.state !== t.solution;
      });
      if (candidate) {
        this.hintKey = `${candidate.x},${candidate.y}`;
        this.hintTimer = 4.5;
        this.audio.playHint();
        const pos = this.cellCenter(candidate.x, candidate.y);
        this.shockwaves.push({ x: pos.x, y: pos.y, r: 8, maxR: this.board.cell * 0.95, color: "#ffd166", life: 1 });
        this.updateInspector(candidate);
      }
    }

    isLevelUnlocked(idx) {
      if (idx === 0) return true;
      return (this.progress[idx - 1] || 0) > 0;
    }

    openLevelsModal() {
      this.elLevelsGrid.innerHTML = "";
      this.levels.forEach((lv, i) => {
        const stars = this.progress[i] || 0;
        const unlocked = this.isLevelUnlocked(i);
        const btn = document.createElement("button");
        btn.className = "level-tile" + (i === this.currentLevelIdx ? " active" : "") + (unlocked ? "" : " locked");
        btn.disabled = !unlocked;
        const roman = lv.name.split(".")[0];
        const shortName = lv.name.split(".").slice(1).join(".").trim();
        let starsHtml = "";
        for (let s = 1; s <= 3; s++) {
          starsHtml += `<span class="${s <= stars ? "lit" : ""}">★</span>`;
        }
        btn.innerHTML = `
          <span class="level-tile-num">${roman}</span>
          <span class="level-tile-name">${unlocked ? shortName : "Locked"}</span>
          <span class="level-tile-stars">${unlocked ? starsHtml : "🔒"}</span>
        `;
        btn.addEventListener("click", () => {
          if (!unlocked) return;
          this.elLevelsOverlay.classList.add("hidden");
          this.elWinOverlay.classList.add("hidden");
          this.started = true;
          this.elTitleOverlay.classList.add("hidden");
          this.loadLevel(i, true);
        });
        this.elLevelsGrid.appendChild(btn);
      });
      this.elLevelsOverlay.classList.remove("hidden");
    }

    showGrandComplete() {
      let total = 0;
      for (let i = 0; i < this.levels.length; i++) {
        total += this.progress[i] || 0;
      }
      document.getElementById("total-stars").textContent = `${total} / ${this.levels.length * 3}`;
      this.elCompleteOverlay.classList.remove("hidden");
      this.audio.playVictory();
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.viewW = Math.max(320, rect.width);
      this.viewH = Math.max(320, rect.height);
      this.canvas.width = Math.round(this.viewW * this.dpr);
      this.canvas.height = Math.round(this.viewH * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.computeLayout();
    }

    computeLayout() {
      if (!this.level) return;
      const cols = this.level.cols;
      const rows = this.level.rows;

      // Measure live HUD caption & bottom dock so the entire court, bridges, and controls stay visible with zero clipping
      const captionH = this.elCaption ? this.elCaption.offsetHeight : 44;
      const dockH = this.elBottomDock ? this.elBottomDock.offsetHeight : 48;
      const padTop = Math.max(48, captionH + 22);
      const padBottom = Math.max(54, dockH + 22);
      const padSide = Math.max(20, this.viewW * 0.035);

      const availW = Math.max(180, this.viewW - padSide * 2);
      const availH = Math.max(180, this.viewH - padTop - padBottom);

      // Reserve exact room for the outer carved sandstone terrace (+28px) & corner pillars
      const terracePad = Math.max(20, Math.min(30, Math.min(availW, availH) * 0.065));
      const maxOuterR = Math.max(70, Math.min(availW, availH) * 0.5 - 4);
      const maxInnerR = Math.max(50, maxOuterR - terracePad);

      // Fit full rectangular bridge grid + pedestals comfortably inside maxInnerR
      const diag = Math.hypot(cols, rows);
      const cellByCircle = (maxInnerR * 2) / (diag + 0.85);
      const cellByBox = Math.min((availW - terracePad * 2) / (cols + 0.8), (availH - terracePad * 2) / (rows + 0.8));
      const cell = Math.max(24, Math.min(92, Math.min(cellByCircle, cellByBox)));

      const gridW = cols * cell;
      const gridH = rows * cell;
      const cx = this.viewW * 0.5;
      const cy = padTop + availH * 0.5;
      const neededR = Math.hypot(gridW, gridH) * 0.5 + cell * 0.42;
      const ringR = Math.min(maxInnerR, Math.max(neededR, maxInnerR * 0.88));

      this.board = {
        ox: cx - gridW * 0.5,
        oy: cy - gridH * 0.5,
        cell,
        cols,
        rows,
        cx,
        cy,
        ringR,
      };
    }

    cellCenter(x, y) {
      return {
        x: this.board.ox + (x + 0.5) * this.board.cell,
        y: this.board.oy + (y + 0.5) * this.board.cell,
      };
    }

    pickCell(clientX, clientY) {
      const rect = this.canvas.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const gx = Math.floor((px - this.board.ox) / this.board.cell);
      const gy = Math.floor((py - this.board.oy) / this.board.cell);
      if (gx < 0 || gy < 0 || gx >= this.board.cols || gy >= this.board.rows) return null;
      return { x: gx, y: gy, key: `${gx},${gy}` };
    }

    onPointerMove(e) {
      if (!this.started || this.won || this.gameOver || !this.elLevelsOverlay.classList.contains("hidden")) return;
      const hit = this.pickCell(e.clientX, e.clientY);
      this.hoverKey = hit ? hit.key : null;

      // Track mouse drag-and-drop repositioning
      if (this.draggingKey && this.dragStartPx) {
        const dist = Math.hypot(e.clientX - this.dragStartPx.x, e.clientY - this.dragStartPx.y);
        if (dist > 10) this.dragMoved = true;
        this.canvas.style.cursor = this.dragMoved ? "grabbing" : "pointer";
        return;
      }

      const tile = hit ? this.tileMap.get(hit.key) : null;
      this.canvas.style.cursor = tile && !this.won && !this.gameOver ? "pointer" : "default";
      this.updateInspector(tile || (this.selectedKey ? this.tileMap.get(this.selectedKey) : null));
    }

    onPointerUp(e) {
      if (!this.draggingKey) return;
      const dragKey = this.draggingKey;
      const moved = this.dragMoved;
      this.draggingKey = null;
      this.dragMoved = false;
      this.dragStartPx = null;
      this.canvas.style.cursor = "pointer";

      const tile = this.tileMap.get(dragKey);
      if (!tile) return;

      if (moved) {
        const hit = this.pickCell(e.clientX, e.clientY);
        if (hit && hit.key !== dragKey && !this.tileMap.has(hit.key)) {
          this.moveTileTo(tile, hit.x, hit.y);
        }
        return;
      }

      // Quick click (no drag) keeps existing select / rotate behavior
      const reverse = e.button === 2 || e.shiftKey;
      if (isRotatable(tile)) {
        if (reverse || this.selectedKey === dragKey) {
          this.rotateTile(tile, reverse);
        } else {
          this.selectNode(tile, true);
        }
      }
    }

    moveTileTo(tile, nx, ny) {
      if (!tile || !isRotatable(tile) || this.won || this.gameOver) return false;
      if (nx < 0 || ny < 0 || nx >= this.level.cols || ny >= this.level.rows) return false;
      const newKey = `${nx},${ny}`;
      if (this.tileMap.has(newKey)) return false;

      const oldKey = `${tile.x},${tile.y}`;
      this.tileMap.delete(oldKey);
      tile.x = nx;
      tile.y = ny;
      this.tileMap.set(newKey, tile);
      this.selectedKey = newKey;

      const pos = this.cellCenter(nx, ny);
      this.spawnSparks(pos.x, pos.y, "#5ef2e4", 10);
      this.audio.playClick(1.06);
      this.traceOptics(true);
      this.updateHUD();
      this.updateInspector(tile);
      return true;
    }

    moveSelectedBy(dx, dy) {
      if (!this.started || this.won || this.gameOver) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      const tile = this.selectedKey ? this.tileMap.get(this.selectedKey) : null;
      if (!tile || !isRotatable(tile)) return;
      this.moveTileTo(tile, tile.x + dx, tile.y + dy);
    }

    getRotatableTiles() {
      const polarizers = this.tiles.filter((t) => isRotatable(t) && t.type === "polarizer");
      const others = this.tiles.filter((t) => isRotatable(t) && t.type !== "polarizer");
      return polarizers.concat(others);
    }

    selectDefaultFilter() {
      const list = this.getRotatableTiles();
      this.selectedKey = list.length > 0 ? `${list[0].x},${list[0].y}` : null;
    }

    cycleSelection(dir = 1) {
      if (!this.started || this.won || this.gameOver) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      const list = this.getRotatableTiles();
      if (list.length === 0) return;
      const curIdx = list.findIndex((t) => `${t.x},${t.y}` === this.selectedKey);
      const nextIdx = curIdx === -1 ? 0 : (curIdx + dir + list.length) % list.length;
      const nextTile = list[nextIdx];
      this.selectedKey = `${nextTile.x},${nextTile.y}`;
      this.audio.playClick(1.22);
      const pos = this.cellCenter(nextTile.x, nextTile.y);
      this.shockwaves.push({
        x: pos.x,
        y: pos.y,
        r: this.board.cell * 0.25,
        maxR: this.board.cell * 0.65,
        color: "#5ef2e4",
        life: 0.75,
      });
      this.updateInspector(nextTile);
    }

    rotateTile(tile, reverse = false) {
      if (!tile || !isRotatable(tile) || this.won || this.gameOver) return;
      this.audio.ensureContext();
      const key = `${tile.x},${tile.y}`;
      this.selectedKey = key;

      const prevVal = tile.type === "polarizer" ? tile.angle : tile.state;
      this.history.push({ key, val: prevVal });

      if (tile.type === "polarizer") {
        tile.angle = normAngle180(tile.angle + (reverse ? -45 : 45));
      } else {
        tile.state = tile.state === 0 ? 1 : 0;
      }

      this.moves += 1;
      if (this.hintKey === key) {
        this.hintKey = null;
        this.hintTimer = 0;
      }

      const pos = this.cellCenter(tile.x, tile.y);
      this.spawnSparks(pos.x, pos.y, tile.type === "waveplate" ? "#2ee6d6" : "#f2cf83", 10);
      this.audio.playClick(tile.type === "polarizer" ? 1 + (tile.angle / 180) * 0.25 : tile.state === 0 ? 0.95 : 1.12);

      this.traceOptics(true);
      this.updateHUD();
      this.updateInspector(tile);
    }

    rotateSelected(reverse = false) {
      if (!this.started || this.won || this.gameOver) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      let tile = this.selectedKey ? this.tileMap.get(this.selectedKey) : null;
      if (!isRotatable(tile)) {
        this.selectDefaultFilter();
        tile = this.selectedKey ? this.tileMap.get(this.selectedKey) : null;
      }
      if (tile) this.rotateTile(tile, reverse);
    }

    selectNode(tile, withFeedback = true) {
      if (!tile) return;
      const key = `${tile.x},${tile.y}`;
      this.selectedKey = key;
      const pos = this.cellCenter(tile.x, tile.y);

      if (withFeedback) {
        this.audio.ensureContext();
        const isRot = isRotatable(tile);
        const col =
          tile.role === "analyzer"
            ? "#5ef2e4"
            : tile.type === "emitter"
            ? (COLORS[tile.color] || COLORS.white).glow
            : isRot
            ? "#f7d894"
            : "#e6b87d";

        if (tile.type === "emitter") {
          // Calibration light pulse burst when player clicks the Light Source node
          this.audio.playClick(1.28);
          this.spawnSparks(pos.x, pos.y, col, 14);
          this.shockwaves.push({
            x: pos.x,
            y: pos.y,
            r: this.board.cell * 0.18,
            maxR: this.board.cell * 0.92,
            color: col,
            life: 0.9,
          });
        } else {
          this.audio.playClick(isRot ? 1.18 : 0.92);
          this.shockwaves.push({
            x: pos.x,
            y: pos.y,
            r: this.board.cell * 0.22,
            maxR: this.board.cell * 0.64,
            color: col,
            life: 0.72,
          });
        }
      }

      this.updateTwoNodeReadout();
      this.updateInspector(tile);
    }

    onPointerDown(e) {
      if (!this.started || this.won || this.gameOver) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      const hit = this.pickCell(e.clientX, e.clientY);
      if (!hit) return;
      const tile = this.tileMap.get(hit.key);
      if (!tile) return;

      const reverse = e.button === 2 || e.shiftKey;

      // Rotatable optical nodes: begin drag tracking; release decides click-to-select/rotate vs drag-to-reposition
      if (isRotatable(tile)) {
        if (reverse) {
          this.rotateTile(tile, true);
          return;
        }
        this.draggingKey = hit.key;
        this.dragMoved = false;
        this.dragStartPx = { x: e.clientX, y: e.clientY };
        return;
      }

      // Non-rotatable nodes (Light Source, Fixed Analyzer, Receiver, Filter, Pillar):
      // Select & inspect interactively with audio/visual feedback (0 moves spent)
      this.selectNode(tile, true);
    }

    onWheel(e) {
      if (!this.started || this.won || this.gameOver) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      e.preventDefault();
      const hit = this.pickCell(e.clientX, e.clientY);
      let tile = hit ? this.tileMap.get(hit.key) : null;
      if (!isRotatable(tile)) {
        tile = this.selectedKey ? this.tileMap.get(this.selectedKey) : null;
      }
      if (!isRotatable(tile)) return;
      const reverse = e.deltaY < 0;
      this.rotateTile(tile, reverse);
    }

    traceOptics(withEffects = false) {
      this.segments = [];
      this.blockedEvents = [];
      this.receiverStatus.clear();

      // Initialize receiver entries
      this.tiles.forEach((t) => {
        if (t.type === "receiver") {
          this.receiverStatus.set(`${t.x},${t.y}`, {
            lit: false,
            reasons: [],
            hits: [],
          });
        }
      });

      const queue = [];
      const visited = new Set();

      this.tiles.forEach((t) => {
        if (t.type === "emitter") {
          queue.push({
            x: t.x,
            y: t.y,
            dir: t.dir,
            color: t.color,
            pol: t.pol,
            intensity: 1.0,
            fromCenter: true,
          });
        }
      });

      const maxSteps = 220;
      let steps = 0;

      while (queue.length > 0 && steps < maxSteps) {
        steps++;
        const ray = queue.shift();
        const sig = `${ray.x},${ray.y},${ray.dir},${ray.color},${ray.pol},${Math.round(ray.intensity * 100)}`;
        if (visited.has(sig)) continue;
        visited.add(sig);

        const d = DIRS[ray.dir];
        const nx = ray.x + d.dx;
        const ny = ray.y + d.dy;

        // Edge exit
        if (nx < 0 || ny < 0 || nx >= this.level.cols || ny >= this.level.rows) {
          this.segments.push({
            x1: ray.x,
            y1: ray.y,
            x2: ray.x + d.dx * 0.5,
            y2: ray.y + d.dy * 0.5,
            dir: ray.dir,
            color: ray.color,
            pol: ray.pol,
            intensity: ray.intensity,
            edge: true,
          });
          continue;
        }

        // Segment from (ray.x, ray.y) -> (nx, ny)
        this.segments.push({
          x1: ray.x,
          y1: ray.y,
          x2: nx,
          y2: ny,
          dir: ray.dir,
          color: ray.color,
          pol: ray.pol,
          intensity: ray.intensity,
          edge: false,
        });

        const tile = this.tileMap.get(`${nx},${ny}`);
        if (!tile) {
          // Empty space: continue straight
          queue.push({
            x: nx,
            y: ny,
            dir: ray.dir,
            color: ray.color,
            pol: ray.pol,
            intensity: ray.intensity,
          });
          continue;
        }

        if (tile.type === "pillar" || tile.type === "emitter") {
          this.blockedEvents.push({ x: nx, y: ny, color: ray.color, kind: "solid" });
          continue;
        }

        if (tile.type === "mirror") {
          const outDir = REFLECT[tile.state][ray.dir];
          queue.push({
            x: nx,
            y: ny,
            dir: outDir,
            color: ray.color,
            pol: ray.pol,
            intensity: ray.intensity,
          });
          continue;
        }

        if (tile.type === "splitter") {
          const reflDir = REFLECT[tile.state][ray.dir];
          queue.push({
            x: nx,
            y: ny,
            dir: ray.dir,
            color: ray.color,
            pol: ray.pol,
            intensity: ray.intensity,
          });
          queue.push({
            x: nx,
            y: ny,
            dir: reflDir,
            color: ray.color,
            pol: ray.pol,
            intensity: ray.intensity,
          });
          continue;
        }

        if (tile.type === "waveplate") {
          let nextPol = ray.pol;
          if (ray.pol !== "unpol") {
            nextPol = normAngle180(ray.pol + (tile.state === 0 ? 45 : -45));
          }
          queue.push({
            x: nx,
            y: ny,
            dir: ray.dir,
            color: ray.color,
            pol: nextPol,
            intensity: ray.intensity,
          });
          continue;
        }

        if (tile.type === "filter") {
          if (ray.color === "white" || ray.color === tile.color) {
            queue.push({
              x: nx,
              y: ny,
              dir: ray.dir,
              color: tile.color,
              pol: ray.pol,
              intensity: ray.intensity,
            });
          } else {
            this.blockedEvents.push({ x: nx, y: ny, color: ray.color, kind: "filter" });
          }
          continue;
        }

        if (tile.type === "polarizer") {
          if (ray.pol === "unpol") {
            queue.push({
              x: nx,
              y: ny,
              dir: ray.dir,
              color: ray.color,
              pol: tile.angle,
              intensity: ray.intensity * 0.85,
            });
          } else {
            const diff = angleDiff180(ray.pol, tile.angle);
            if (diff === 0) {
              queue.push({
                x: nx,
                y: ny,
                dir: ray.dir,
                color: ray.color,
                pol: tile.angle,
                intensity: ray.intensity,
              });
            } else if (diff === 45) {
              queue.push({
                x: nx,
                y: ny,
                dir: ray.dir,
                color: ray.color,
                pol: tile.angle,
                intensity: ray.intensity * 0.72,
              });
            } else {
              // Crossed polarizer! Extinguished
              this.blockedEvents.push({ x: nx, y: ny, color: ray.color, kind: "crossed" });
            }
          }
          continue;
        }

        if (tile.type === "receiver") {
          const st = this.receiverStatus.get(`${nx},${ny}`);
          const colorOk = tile.color === "any" || ray.color === tile.color;
          const polOk = tile.pol === "any" || ray.pol === tile.pol;
          const intOk = ray.intensity >= 0.35;

          st.hits.push({ color: ray.color, pol: ray.pol, intensity: ray.intensity });
          if (colorOk && polOk && intOk) {
            st.lit = true;
          } else {
            if (!colorOk) st.reasons.push(`Need ${COLORS[tile.color].label} (got ${COLORS[ray.color].label})`);
            if (!polOk) st.reasons.push(`Need ${tile.pol}° (got ${ray.pol === "unpol" ? "Unpol" : ray.pol + "°"})`);
            if (!intOk) st.reasons.push("Beam too dim");
          }
          continue;
        }
      }

      // Trigger lock chimes & bursts for newly lit glyphs
      const newLitSet = new Set();
      let newlyLitCount = 0;
      let totalReceivers = 0;

      this.tiles.forEach((t) => {
        if (t.type !== "receiver") return;
        totalReceivers++;
        const k = `${t.x},${t.y}`;
        const st = this.receiverStatus.get(k);
        if (st && st.lit) {
          newLitSet.add(k);
          if (withEffects && !this.prevLitSet.has(k)) {
            newlyLitCount++;
            t.pulse = 1;
            const pos = this.cellCenter(t.x, t.y);
            const col = COLORS[t.color === "any" ? "white" : t.color].glow;
            this.spawnSparks(pos.x, pos.y, col, 22);
            this.shockwaves.push({ x: pos.x, y: pos.y, r: 10, maxR: this.board.cell * 1.15, color: col, life: 1 });
            this.audio.playGlyphLock(newLitSet.size - 1);
          }
        }
      });

      if (withEffects && newlyLitCount === 0 && this.blockedEvents.some((b) => b.kind === "crossed")) {
        const crossedCount = this.blockedEvents.filter((b) => b.kind === "crossed").length;
        if (crossedCount > (this.prevCrossedCount || 0)) {
          this.audio.playBlock();
        }
      }
      this.prevCrossedCount = this.blockedEvents.filter((b) => b.kind === "crossed").length;

      this.prevLitSet = newLitSet;

      // Check LEVEL_COMPLETED victory first (solving on the final move counts as a win!)
      if (withEffects && !this.won && !this.gameOver && totalReceivers > 0 && newLitSet.size === totalReceivers) {
        this.won = true;
        const par = this.level.par || this.moves;
        const stars = this.moves <= par ? 3 : this.moves <= par + 2 ? 2 : 1;
        this.progress[this.currentLevelIdx] = Math.max(this.progress[this.currentLevelIdx] || 0, stars);
        this.saveProgress();

        // Grand ring shockwave
        this.shockwaves.push({
          x: this.board.cx,
          y: this.board.cy,
          r: this.board.ringR * 0.25,
          maxR: this.board.ringR * 1.12,
          color: "#f2cf83",
          life: 1.15,
        });
        this.audio.playStressActivate();
        this.audio.playVictory();

        this.winDelayTimer = setTimeout(() => {
          this.showWinCard(stars);
        }, 720);
        return;
      }

      // Check GAME_OVER when moves reach maxMoves without lighting every glyph
      if (withEffects && !this.won && !this.gameOver && this.moves >= this.maxMoves) {
        this.gameOver = true;
        this.audio.playGameOver();
        this.winDelayTimer = setTimeout(() => {
          this.showGameOverCard(newLitSet.size, totalReceivers);
        }, 380);
      }
    }

    showWinCard(stars) {
      const nextNum = this.currentLevelIdx + 2;
      document.getElementById("win-eyebrow").textContent =
        this.currentLevelIdx === 0
          ? "LEVEL 1 COMPLETED · LEVEL 2 UNLOCKED"
          : this.currentLevelIdx + 1 < this.levels.length
          ? `LEVEL ${this.currentLevelIdx + 1} COMPLETED · LEVEL ${nextNum} UNLOCKED`
          : "LEVEL COMPLETED";
      document.getElementById("win-title").textContent = this.level.name;
      document.getElementById("win-moves").textContent = String(this.moves);
      document.getElementById("win-limit").textContent = String(this.maxMoves);
      document.getElementById("win-par").textContent = String(this.level.par);
      const starEls = document.querySelectorAll("#win-stars .star");
      starEls.forEach((el, i) => el.classList.toggle("lit", i < stars));
      const nextBtn = document.getElementById("btn-next");
      nextBtn.textContent =
        this.currentLevelIdx === 0
          ? "Level 2"
          : this.currentLevelIdx + 1 < this.levels.length
          ? "Next Level"
          : "View Mastery";
      this.setState(GAME_STATE.LEVEL_COMPLETED);
    }

    showGameOverCard(litCount, totalCount, reason = "moves") {
      document.getElementById("go-glyphs").textContent = `${litCount} / ${totalCount}`;
      document.getElementById("go-moves").textContent = `${this.moves} / ${this.maxMoves}`;
      document.getElementById("gameover-sub").textContent =
        reason === "hazard"
          ? `Desert hazards overwhelmed the optics (${this.collisionCount} impacts) before all stress lines illuminated.`
          : `Out of moves in ${this.level.name}. Realign the optics within ${this.maxMoves} moves.`;
      this.setState(GAME_STATE.GAME_OVER);
    }

    updateHUD() {
      const remaining = Math.max(0, this.maxMoves - this.moves);
      this.elLevel.textContent = `${this.currentLevelIdx + 1} / ${this.levels.length}`;
      this.elMoves.textContent = `${this.moves} / ${this.maxMoves}`;
      if (this.elMovesBadge) {
        this.elMovesBadge.classList.toggle("moves-low", remaining === 2 && !this.won && !this.gameOver);
        this.elMovesBadge.classList.toggle("moves-critical", remaining <= 1 && !this.won && !this.gameOver);
      }
      const total = this.tiles.filter((t) => t.type === "receiver").length;
      const lit = Array.from(this.receiverStatus.values()).filter((s) => s.lit).length;
      this.elGlyphs.textContent = `${lit} / ${total}`;
      this.elChamberName.textContent = this.level.name;
      this.elChamberSub.textContent = this.level.subtitle;
      if (this.elUndoBtn) this.elUndoBtn.disabled = this.history.length === 0 || this.won || this.gameOver;
      if (this.elPrevLevelBtn) this.elPrevLevelBtn.disabled = this.currentLevelIdx <= 0;
      if (this.elNextLevelBtn) this.elNextLevelBtn.disabled = this.currentLevelIdx >= this.levels.length - 1;

      // Filter alignment summary pill
      if (this.elAlign && this.elAlignBadge) {
        const alignable = this.tiles.filter((t) => isRotatable(t) && t.solution !== undefined);
        const matched = alignable.filter((t) => (t.type === "polarizer" ? t.angle === t.solution : t.state === t.solution)).length;
        const ok = alignable.length > 0 && matched === alignable.length;
        this.elAlign.textContent = ok ? "ALIGNED" : `${matched} / ${alignable.length}`;
        this.elAlignBadge.classList.toggle("align-ok", ok);
      }

      // Wind warning pill
      if (this.elWind && this.elWindBadge) {
        const gusts = this.windGusts ? this.windGusts.length : 0;
        const label = gusts === 0 ? "CALM" : gusts >= 3 ? "SEVERE" : "ACTIVE";
        this.elWind.textContent = label;
        this.elWindBadge.classList.toggle("calm", gusts === 0);
        this.elWindBadge.classList.toggle("active", gusts > 0 && gusts < 3);
        this.elWindBadge.classList.toggle("severe", gusts >= 3);
      }

      this.updateTwoNodeReadout();
      this.updateTutorialBanner();
    }

    // Dynamic simple on-screen guide on Level 1 teaching cross-filter rotation & stress lines
    updateTutorialBanner() {
      if (!this.elTutorialBanner || !this.elTutorialText) return;
      const show = this.started && !this.won && !this.gameOver && this.currentLevelIdx === 0;
      if (!show && !(this.currentLevelIdx === 0 && this.won)) {
        this.elTutorialBanner.classList.add("hidden");
        return;
      }
      this.elTutorialBanner.classList.remove("hidden");

      const pNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "polarizer");
      const aNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "analyzer");
      const aligned = this.isFiltersAligned();

      this.elTutorialBanner.classList.toggle("tut-done", aligned);
      if (aligned) {
        this.elTutorialText.textContent = "Stress lines illuminated! Both filters aligned at 45° across the bridge.";
      } else if (pNode && pNode.angle !== pNode.solution) {
        this.elTutorialText.textContent = "Step 1: Click P (or press Tab) and use ← / → or Scroll Wheel to set Polarizer P to 45°.";
      } else if (aNode && aNode.angle !== aNode.solution) {
        this.elTutorialText.textContent = "Step 2: Click A (or press Tab) and rotate Analyzer A to 45° to reveal glowing stress lines!";
      } else {
        this.elTutorialText.textContent = "Click a filter, then use ← / → or Scroll Wheel to align and highlight stress lines.";
      }
    }

    // Live Malus's Law telemetry for Two-Node Polariscope (Polarizer P -> Transparent Bridge -> Analyzer A)
    updateTwoNodeReadout() {
      if (!this.elReadout) return;
      const pNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "polarizer");
      const aNode = this.tiles.find((t) => t.type === "polarizer" && t.role === "analyzer");
      if (!pNode || !aNode) {
        this.elReadout.classList.add("hidden");
        return;
      }
      this.elReadout.classList.remove("hidden");
      const delta = angleDiff180(pNode.angle, aNode.angle);
      const transPct = Math.round(Math.pow(Math.cos((delta * Math.PI) / 180), 2) * 100);

      this.elRoP.textContent = `P: ${pNode.angle}°`;
      this.elRoA.textContent = `A: ${aNode.angle}°`;
      this.elRoDelta.textContent = `Δθ ${delta}°`;
      this.elRoTrans.textContent = transPct === 0 ? "0% BLOCKED" : `${transPct}%`;
      this.elRoTrans.classList.toggle("trans-full", transPct === 100);
      this.elRoTrans.classList.toggle("trans-half", transPct > 0 && transPct < 100);
      this.elRoTrans.classList.toggle("trans-blocked", transPct === 0);

      const pKey = `${pNode.x},${pNode.y}`;
      const aKey = `${aNode.x},${aNode.y}`;
      this.elRoP.classList.toggle("selected", this.selectedKey === pKey);
      this.elRoA.classList.toggle("selected", this.selectedKey === aKey);
    }

    updateInspector(tile) {
      if (!tile) {
        this.elInspectorText.textContent = "Click a node to select · Click again / Wheel / Arrows rotate · Tab cycles";
        this.elInspectorDot.style.background = "#d4a656";
        this.elInspectorDot.style.boxShadow = "0 0 8px #d4a656";
        return;
      }

      const isSelected = `${tile.x},${tile.y}` === this.selectedKey;
      const lockTag = tile.fixed ? " (Fixed)" : "";
      const selAction = tile.fixed
        ? ""
        : isSelected
        ? " · Click / Wheel / Arrows rotate"
        : " · Click to select";
      let text = "";
      let dotColor = "#d4a656";

      if (tile.type === "emitter") {
        dotColor = COLORS[tile.color].hex;
        const srcLabel = tile.role === "source" ? "Light Source" : "Emitter";
        text = `${srcLabel} · ${COLORS[tile.color].label} · ${POL_LABELS[tile.pol]} · Click to pulse`;
      } else if (tile.type === "mirror") {
        dotColor = "#cfe6f5";
        text = `Mirror${lockTag} · ${tile.state === 0 ? "Slash (/)" : "Backslash (\\)"}${selAction}`;
      } else if (tile.type === "splitter") {
        dotColor = "#ff8fb8";
        text = `Beam Splitter${lockTag} · ${tile.state === 0 ? "Slash (/)" : "Backslash (\\)"}${selAction}`;
      } else if (tile.type === "polarizer") {
        const isAnalyzer = tile.role === "analyzer";
        const isPolNode = tile.role === "polarizer";
        dotColor = isAnalyzer ? "#5ef2e4" : "#f2cf83";
        const nodeLabel = isAnalyzer
          ? "Node 2 · Analyzer (A)"
          : isPolNode
          ? "Node 1 · Polarizer (P)"
          : "Polarizer Slit";
        text = `${nodeLabel}${lockTag} · ${tile.angle}°${selAction}`;
      } else if (tile.type === "waveplate") {
        dotColor = "#2ee6d6";
        text = `Mica Waveplate${lockTag} · ${tile.state === 0 ? "+45° CW (↻)" : "-45° CCW (↺)"}${selAction}`;
      } else if (tile.type === "filter") {
        dotColor = COLORS[tile.color].hex;
        text = `Dichroic Filter · Tints white beams ${COLORS[tile.color].label}`;
      } else if (tile.type === "pillar") {
        dotColor = "#d89f68";
        text = "Sandstone Pillar · Blocks light rays";
      } else if (tile.type === "receiver") {
        const st = this.receiverStatus.get(`${tile.x},${tile.y}`);
        dotColor = COLORS[tile.color === "any" ? "white" : tile.color].hex;
        if (st && st.lit) {
          text = `Glyph Illuminated · ${COLORS[tile.color].label} · ${POL_LABELS[tile.pol]}`;
        } else if (st && st.reasons.length > 0) {
          text = `Glyph Mismatch · ${st.reasons[0]}`;
          dotColor = "#ff6b6b";
        } else {
          text = `Glyph Receiver · Requires ${COLORS[tile.color].label} · ${POL_LABELS[tile.pol]}`;
        }
      }

      this.elInspectorText.textContent = text;
      this.elInspectorDot.style.background = dotColor;
      this.elInspectorDot.style.boxShadow = `0 0 8px ${dotColor}`;
    }

    spawnSparks(x, y, color, count) {
      // Cap active particles for consistently smooth 60fps browser performance
      if (this.particles.length > 220) {
        this.particles.splice(0, this.particles.length - 180);
      }
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 28 + Math.random() * 95;
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          r: 1.4 + Math.random() * 2.2,
          color,
          life: 1,
          decay: 1.4 + Math.random() * 1.1,
        });
      }
    }

    loop(now) {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
      this.lastFrame = now;
      this.time += dt;

      this.update(dt);
      this.render();
      requestAnimationFrame((t) => this.loop(t));
    }

    update(dt) {
      // Smoothly animate optical piece rotations
      const ease = 1 - Math.exp(-16 * dt);
      for (let i = 0; i < this.tiles.length; i++) {
        const t = this.tiles[i];
        const tgt = targetVisualAngle(t);
        t.visAngle = lerpAngleRad(t.visAngle, tgt, ease);
        if (t.pulse > 0) t.pulse = Math.max(0, t.pulse - dt * 1.8);
      }

      if (this.hintTimer > 0) {
        this.hintTimer -= dt;
        if (this.hintTimer <= 0) this.hintKey = null;
      }

      // Smoothly reveal glowing stress lines on transparent bridges only when filters reach correct alignment
      const targetStress = this.isFiltersAligned() ? 1 : 0;
      const stressEase = 1 - Math.exp(-(targetStress > this.stressGlow ? 5.2 : 8.5) * dt);
      this.stressGlow += (targetStress - this.stressGlow) * stressEase;
      if (Math.abs(targetStress - this.stressGlow) < 0.005) this.stressGlow = targetStress;

      // Elapsed level timer (runs while actively playing)
      if (this.started && !this.won && !this.gameOver) {
        this.levelTimer += dt;
        if (this.elTimer) {
          const secs = Math.floor(this.levelTimer);
          const m = Math.floor(secs / 60);
          const s = String(secs % 60).padStart(2, "0");
          this.elTimer.textContent = `${m}:${s}`;
        }
      }

      // Ebb & Flood interval timer: reverse tide/wind current direction every tideInterval seconds
      this.tideTimer += dt;
      if (this.tideTimer >= this.tideInterval) {
        this.tideTimer -= this.tideInterval;
        this.tidePhase = this.tidePhase === "flood" ? "ebb" : "flood";
        this.audio.playClick(this.tidePhase === "flood" ? 1.15 : 0.85);
      }
      const targetTideDir = this.tidePhase === "flood" ? 1 : -1;
      this.tideDir += (targetTideDir - this.tideDir) * (1 - Math.exp(-3.2 * dt));
      if (this.elTide && this.elTideBadge) {
        const secsLeft = Math.max(1, Math.ceil(this.tideInterval - this.tideTimer));
        const arrow = this.tidePhase === "flood" ? "→" : "←";
        this.elTide.textContent = `${this.tidePhase.toUpperCase()} ${arrow} ${secsLeft}s`;
        this.elTideBadge.classList.toggle("flood", this.tidePhase === "flood");
        this.elTideBadge.classList.toggle("ebb", this.tidePhase === "ebb");
      }

      // Update environmental hazard sprites & run sprite collision detection against interactive objects
      this.updateHazards(dt);
      this.updateWindGusts(dt);

      // Dust motes blowing softly across desert court driven by the live Ebb/Flood current
      for (let i = 0; i < this.dust.length; i++) {
        const d = this.dust[i];
        d.x += d.vx * this.tideDir * dt;
        d.y += d.vy * dt + Math.sin(this.time * 0.9 + d.phase) * 0.003 * dt;
        if (d.x > 1.03) { d.x = -0.03; d.y = Math.random(); }
        if (d.x < -0.03) { d.x = 1.03; d.y = Math.random(); }
        if (d.y < -0.03) d.y = 1.03;
        if (d.y > 1.03) d.y = -0.03;
      }

      // Particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy *= 0.94;
        p.life -= p.decay * dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      // Shockwaves
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const s = this.shockwaves[i];
        s.r += (s.maxR - s.r) * (1 - Math.exp(-6.5 * dt));
        s.life -= dt * 1.1;
        if (s.life <= 0) this.shockwaves.splice(i, 1);
      }
    }

    isFiltersAligned() {
      const receivers = this.tiles.filter((t) => t.type === "receiver");
      if (receivers.length > 0) {
        let allLit = true;
        for (let i = 0; i < receivers.length; i++) {
          const st = this.receiverStatus.get(`${receivers[i].x},${receivers[i].y}`);
          if (!st || !st.lit) { allLit = false; break; }
        }
        return allLit;
      }
      // Fallback if a level has no receivers: require EVERY P/A filter node to match its solution
      const paNodes = this.tiles.filter(
        (t) => t.type === "polarizer" && (t.role === "polarizer" || t.role === "analyzer")
      );
      if (paNodes.length > 0) {
        return paNodes.every((n) => n.solution === undefined || n.angle === n.solution);
      }
      return false;
    }

    // Spawn roaming desert environmental hazard sprites (Dust Devil / Solar Ember orbs) inside the court
    // Keep Level 1 beginner-friendly with NO active desert wind hazards.
    initHazards(levelIdx) {
      this.hazards = [];
      const count = levelIdx === 0 ? 0 : levelIdx < 4 ? 2 : 3;
      const rand = this.seededRand(levelIdx * 31 + 11);
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2 + rand() * 0.8;
        const speed = 38 + rand() * 24;
        this.hazards.push({
          id: i,
          x: this.board.cx + Math.cos(angle) * this.board.ringR * 0.52,
          y: this.board.cy + Math.sin(angle) * this.board.ringR * 0.52,
          vx: Math.cos(angle + Math.PI * 0.5) * speed,
          vy: Math.sin(angle + Math.PI * 0.5) * speed,
          r: Math.max(9, this.board.cell * 0.16),
          spin: rand() * Math.PI * 2,
          kind: i % 2 === 0 ? "ember" : "whirlwind",
          flash: 0,
        });
      }
    }

    // Circle-vs-circle sprite collision detection helper
    checkSpriteCollision(a, b) {
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const dist = Math.hypot(dx, dy);
      const minDist = a.r + b.r;
      return {
        collided: dist < minDist,
        dx,
        dy,
        dist: dist || 0.0001,
        overlap: Math.max(0, minDist - dist),
      };
    }

    // Move hazard sprites and detect collisions with interactive optical objects & sandstone pillars
    updateHazards(dt) {
      const { cx, cy, ringR, cell } = this.board;

      // Decay active collision flashes & cooldowns
      this.collisionCooldown.forEach((val, key) => {
        if (val - dt <= 0) this.collisionCooldown.delete(key);
        else this.collisionCooldown.set(key, val - dt);
      });
      this.collisionFlash.forEach((val, key) => {
        if (val - dt * 2.4 <= 0) this.collisionFlash.delete(key);
        else this.collisionFlash.set(key, val - dt * 2.4);
      });

      const spriteRadius = cell * 0.34;
      const maxOrbit = Math.max(cell, ringR - cell * 0.22);

      for (let i = 0; i < this.hazards.length; i++) {
        const h = this.hazards[i];
        h.r = Math.max(9, cell * 0.16);
        h.spin += dt * (h.kind === "whirlwind" ? 6.5 : 3.2);
        if (h.flash > 0) h.flash = Math.max(0, h.flash - dt * 2.8);

        // Combine hazard velocity with stronger reversing Ebb/Flood current on higher levels
        const tidePush = 18 + Math.min(22, this.currentLevelIdx * 4);
        h.x += (h.vx + this.tideDir * tidePush) * dt;
        h.y += h.vy * dt;

        // Keep hazard sprite bouncing gently inside the circular sandstone court boundary
        const bx = h.x - cx;
        const by = h.y - cy;
        const bDist = Math.hypot(bx, by);
        if (bDist + h.r > maxOrbit && bDist > 0.001) {
          const nx = bx / bDist;
          const ny = by / bDist;
          h.x = cx + nx * (maxOrbit - h.r);
          h.y = cy + ny * (maxOrbit - h.r);
          const dot = h.vx * nx + h.vy * ny;
          if (dot > 0) {
            h.vx -= 2 * dot * nx;
            h.vy -= 2 * dot * ny;
          }
        }

        // Check sprite collision against every interactive optical object & environmental pillar
        for (let j = 0; j < this.tiles.length; j++) {
          const tile = this.tiles[j];
          const p = this.cellCenter(tile.x, tile.y);
          const targetBox = { x: p.x, y: p.y, r: tile.type === "pillar" ? cell * 0.36 : spriteRadius };
          const hit = this.checkSpriteCollision(h, targetBox);

          if (hit.collided) {
            // Separate overlapping sprites & reflect hazard velocity along collision normal
            const nx = hit.dx / hit.dist;
            const ny = hit.dy / hit.dist;
            h.x += nx * (hit.overlap + 0.5);
            h.y += ny * (hit.overlap + 0.5);
            const vn = h.vx * nx + h.vy * ny;
            if (vn < 0) {
              h.vx -= 2 * vn * nx;
              h.vy -= 2 * vn * ny;
            }

            const tKey = `${tile.x},${tile.y}`;
            const coolKey = `${h.id}:${tKey}`;
            if (!this.collisionCooldown.has(coolKey)) {
              this.collisionCooldown.set(coolKey, 0.55);
              this.collisionFlash.set(tKey, 1);
              h.flash = 1;
              this.collisionCount++;

              const contactX = p.x + nx * targetBox.r;
              const contactY = p.y + ny * targetBox.r;
              const sparkCol = h.kind === "ember" ? "#ff8a5b" : "#f7d894";
              this.spawnSparks(contactX, contactY, sparkCol, 8);
              this.shockwaves.push({
                x: contactX,
                y: contactY,
                r: 4,
                maxR: cell * 0.52,
                color: sparkCol,
                life: 0.72,
              });

              // Hazard failure condition on Level 2+ (kept inactive on beginner-friendly Level 1)
              if (this.currentLevelIdx > 0 && this.started && !this.won && !this.gameOver && this.collisionCount >= this.maxHazards) {
                this.gameOver = true;
                this.audio.playGameOver();
                const litCount = Array.from(this.receiverStatus.values()).filter((s) => s.lit).length;
                const totalCount = this.tiles.filter((t) => t.type === "receiver").length;
                this.winDelayTimer = setTimeout(() => {
                  this.showGameOverCard(litCount, totalCount, "hazard");
                }, 320);
              }
            }
          }
        }
      }
    }

    drawHazards(ctx) {
      if (!this.hazards || this.hazards.length === 0) return;
      ctx.save();
      for (let i = 0; i < this.hazards.length; i++) {
        const h = this.hazards[i];
        ctx.save();
        ctx.translate(h.x, h.y);

        // Outer heat/dust aura
        const aura = ctx.createRadialGradient(0, 0, 1, 0, 0, h.r * 2.1);
        if (h.kind === "ember") {
          aura.addColorStop(0, "rgba(255, 196, 110, 0.9)");
          aura.addColorStop(0.45, "rgba(255, 92, 64, 0.45)");
          aura.addColorStop(1, "rgba(255, 92, 64, 0)");
        } else {
          aura.addColorStop(0, "rgba(252, 228, 176, 0.8)");
          aura.addColorStop(0.5, "rgba(196, 134, 72, 0.4)");
          aura.addColorStop(1, "rgba(196, 134, 72, 0)");
        }
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, h.r * 2.1, 0, Math.PI * 2);
        ctx.fill();

        // Swirling sprite silhouette
        ctx.rotate(h.spin);
        ctx.strokeStyle = h.flash > 0.1 ? "#ffffff" : h.kind === "ember" ? "#ff9c6e" : "#f7d894";
        ctx.lineWidth = h.flash > 0.1 ? 2.4 : 1.7;
        for (let arm = 0; arm < 3; arm++) {
          const a0 = (arm * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(0, 0, h.r * 0.78, a0, a0 + Math.PI * 0.52);
          ctx.stroke();
        }

        // Core
        ctx.fillStyle = h.kind === "ember" ? "#ffe3b0" : "#fff4dc";
        ctx.beginPath();
        ctx.arc(0, 0, h.r * 0.34, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
      ctx.restore();
    }

    // Active eroding desert wind bands sweeping across the arena (disabled on Level 1 to keep it beginner-friendly)
    initWindGusts(levelIdx) {
      this.windGusts = [];
      if (levelIdx === 0) return;
      const count = levelIdx < 3 ? 2 : levelIdx < 6 ? 3 : 4;
      const rand = this.seededRand(levelIdx * 43 + 7);
      for (let i = 0; i < count; i++) {
        this.windGusts.push({
          x: this.board.cx + (rand() - 0.5) * this.board.ringR * 1.4,
          yFrac: 0.22 + (i + 0.5) / count * 0.56,
          len: this.board.cell * (1.8 + rand() * 1.2),
          h: Math.max(12, this.board.cell * 0.22),
          speed: 95 + levelIdx * 14 + rand() * 55,
          alpha: 0.2 + rand() * 0.16,
          phase: rand() * Math.PI * 2,
        });
      }
    }

    updateWindGusts(dt) {
      if (!this.windGusts || this.windGusts.length === 0) return;
      const { cx, cy, ringR, cell } = this.board;
      const leftBound = cx - ringR * 1.15;
      const rightBound = cx + ringR * 1.15;

      for (let i = 0; i < this.windGusts.length; i++) {
        const g = this.windGusts[i];
        g.x += g.speed * this.tideDir * dt;
        const gy = cy - ringR + g.yFrac * ringR * 2;
        if (this.tideDir >= 0 && g.x - g.len > rightBound) g.x = leftBound - g.len * 0.4;
        if (this.tideDir < 0 && g.x + g.len < leftBound) g.x = rightBound + g.len * 0.4;

        // Emit subtle eroding sand sparks when a wind gust brushes over an optical tile
        for (let j = 0; j < this.tiles.length; j++) {
          const tile = this.tiles[j];
          const p = this.cellCenter(tile.x, tile.y);
          if (Math.abs(p.x - g.x) < g.len * 0.35 && Math.abs(p.y - gy) < cell * 0.36) {
            if (Math.random() < dt * 3.5) {
              this.spawnSparks(p.x, p.y, "#e8b474", 1);
            }
          }
        }
      }
    }

    drawWindGusts(ctx) {
      if (!this.windGusts || this.windGusts.length === 0) return;
      const { cx, cy, ringR } = this.board;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 2, 0, Math.PI * 2);
      ctx.clip();

      for (let i = 0; i < this.windGusts.length; i++) {
        const g = this.windGusts[i];
        const gy = cy - ringR + g.yFrac * ringR * 2;
        const dir = this.tideDir >= 0 ? 1 : -1;
        const x1 = g.x - dir * g.len * 0.5;
        const x2 = g.x + dir * g.len * 0.5;

        const grad = ctx.createLinearGradient(x1, gy, x2, gy);
        grad.addColorStop(0, "rgba(242, 198, 134, 0)");
        grad.addColorStop(0.45, `rgba(242, 198, 134, ${g.alpha})`);
        grad.addColorStop(0.85, `rgba(255, 226, 172, ${g.alpha * 1.15})`);
        grad.addColorStop(1, "rgba(255, 226, 172, 0)");

        ctx.strokeStyle = grad;
        ctx.lineCap = "round";
        ctx.lineWidth = g.h * 0.24;
        const wave = Math.sin(this.time * 4.5 + g.phase) * 6;
        ctx.beginPath();
        ctx.moveTo(x1, gy + wave);
        ctx.quadraticCurveTo(g.x, gy - wave, x2, gy + wave * 0.5);
        ctx.stroke();

        ctx.lineWidth = g.h * 0.1;
        ctx.beginPath();
        ctx.moveTo(x1 + dir * 14, gy - 7 - wave * 0.5);
        ctx.quadraticCurveTo(g.x, gy - 4 + wave * 0.6, x2 - dir * 10, gy - 8);
        ctx.stroke();
      }
      ctx.restore();
    }

    render() {
      const ctx = this.ctx;
      const { viewW, viewH } = this;
      ctx.clearRect(0, 0, viewW, viewH);

      this.drawBackdrop(ctx, viewW, viewH);
      this.drawPolariscopeRing(ctx);
      this.drawGridSockets(ctx);
      this.drawBridgeStressLines(ctx);
      this.drawTwoNodeBridgeChamber(ctx);
      this.drawBeams(ctx);
      this.drawBlockedEffects(ctx);
      this.drawTiles(ctx);
      this.drawHazards(ctx);
      this.drawWindGusts(ctx);
      this.drawTwoNodeLabels(ctx);
      this.drawShockwaves(ctx);
      this.drawParticles(ctx);
      this.drawGlassSheen(ctx);
    }

    drawBackdrop(ctx, w, h) {
      const { cx, cy, ringR } = this.board;
      const ruins = this.ruinLayout || { monoliths: [], courtRuins: [], sunkenSlabs: [] };

      ctx.save();

      // Warm golden-hour desert sky to terracotta floor gradient
      const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
      skyGrad.addColorStop(0, "#f1c27d");
      skyGrad.addColorStop(0.28, "#d99250");
      skyGrad.addColorStop(0.56, "#a65c32");
      skyGrad.addColorStop(0.82, "#6c3922");
      skyGrad.addColorStop(1, "#412215");
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, w, h);

      // Low desert sun & soft golden atmospheric haze
      const sunX = w * 0.78;
      const sunY = h * 0.22;
      const sunGlow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, Math.max(w, h) * 0.52);
      sunGlow.addColorStop(0, "rgba(255, 245, 210, 0.92)");
      sunGlow.addColorStop(0.08, "rgba(255, 224, 152, 0.65)");
      sunGlow.addColorStop(0.26, "rgba(245, 173, 94, 0.28)");
      sunGlow.addColorStop(1, "rgba(245, 173, 94, 0)");
      ctx.fillStyle = sunGlow;
      ctx.fillRect(0, 0, w, h);

      // Subtle sun disc
      ctx.fillStyle = "rgba(255, 248, 222, 0.85)";
      ctx.beginPath();
      ctx.arc(sunX, sunY, Math.min(w, h) * 0.052, 0, Math.PI * 2);
      ctx.fill();

      // Distant soft sun shafts sweeping diagonally over the ruins
      ctx.save();
      ctx.globalAlpha = 0.075;
      ctx.fillStyle = "#fff1c7";
      for (let i = 0; i < 4; i++) {
        const bx = sunX - i * w * 0.14;
        ctx.beginPath();
        ctx.moveTo(bx - 30, 0);
        ctx.lineTo(bx + 70, 0);
        ctx.lineTo(bx - h * 0.55, h);
        ctx.lineTo(bx - h * 0.68, h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Helper to draw a weathered desert sandstone monolith
      const drawDistantMonolith = (m, colorLight, colorShadow, alpha) => {
        const mx = m.x * w;
        const my = m.yBase * h;
        const mw = m.w * w;
        const mh = m.h * h;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(mx, my);
        ctx.rotate(m.tilt);

        const topSlope = m.broken ? m.slope * mw : 0;
        // Shadow body face
        ctx.fillStyle = colorShadow;
        ctx.beginPath();
        ctx.moveTo(-mw * 0.5, 0);
        ctx.lineTo(-mw * 0.38, -mh + topSlope);
        ctx.lineTo(mw * 0.38, -mh - topSlope);
        ctx.lineTo(mw * 0.5, 0);
        ctx.closePath();
        ctx.fill();

        // Sunlit right edge (sun is upper-right)
        ctx.fillStyle = colorLight;
        ctx.beginPath();
        ctx.moveTo(mw * 0.06, 0);
        ctx.lineTo(mw * 0.08, -mh);
        ctx.lineTo(mw * 0.38, -mh - topSlope);
        ctx.lineTo(mw * 0.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      // Far dune ridge
      ctx.fillStyle = "#c07740";
      ctx.beginPath();
      ctx.moveTo(0, h * 0.44);
      ctx.bezierCurveTo(w * 0.2, h * 0.34, w * 0.38, h * 0.46, w * 0.58, h * 0.37);
      ctx.bezierCurveTo(w * 0.78, h * 0.29, w * 0.9, h * 0.4, w, h * 0.35);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Far monolith silhouettes peeking over ridge
      ruins.monoliths.filter((m) => m.layer === 0).forEach((m) => {
        drawDistantMonolith(m, "#dfa064", "#9a562f", 0.52);
      });

      // Mid dune wave with sunlit crest
      const midDune = ctx.createLinearGradient(0, h * 0.42, 0, h * 0.72);
      midDune.addColorStop(0, "#cc8347");
      midDune.addColorStop(0.5, "#8f4b28");
      midDune.addColorStop(1, "#5c2e1b");
      ctx.fillStyle = midDune;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.52);
      ctx.bezierCurveTo(w * 0.18, h * 0.46, w * 0.34, h * 0.58, w * 0.54, h * 0.49);
      ctx.bezierCurveTo(w * 0.74, h * 0.4, w * 0.88, h * 0.54, w, h * 0.47);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Nearer monoliths & ruined desert obelisks
      ruins.monoliths.filter((m) => m.layer === 1).forEach((m) => {
        drawDistantMonolith(m, "#d69458", "#6d381e", 0.68);
      });

      // Ruined sandstone archway silhouette on far left
      ctx.save();
      ctx.translate(w * 0.1, h * 0.56);
      ctx.fillStyle = "rgba(104, 52, 28, 0.58)";
      ctx.fillRect(-34, -82, 18, 86);
      ctx.fillRect(16, -68, 18, 72);
      ctx.fillRect(-40, -88, 66, 14);
      ctx.fillStyle = "rgba(224, 160, 96, 0.38)";
      ctx.fillRect(-20, -82, 4, 82);
      ctx.fillRect(30, -68, 4, 68);
      ctx.restore();

      // Ruined broken colonnade fragments on right
      ctx.save();
      ctx.translate(w * 0.89, h * 0.58);
      ctx.fillStyle = "rgba(96, 48, 26, 0.62)";
      ctx.fillRect(-46, -54, 15, 58);
      ctx.fillRect(-16, -86, 17, 90);
      ctx.fillRect(18, -38, 16, 42);
      ctx.fillStyle = "rgba(242, 188, 122, 0.42)";
      ctx.fillRect(-33, -54, 3, 54);
      ctx.fillRect(-2, -86, 3, 86);
      ctx.restore();

      // Foreground warm sand shadow basin
      const foreDune = ctx.createLinearGradient(0, h * 0.62, 0, h);
      foreDune.addColorStop(0, "rgba(122, 63, 33, 0.72)");
      foreDune.addColorStop(0.55, "rgba(74, 36, 21, 0.9)");
      foreDune.addColorStop(1, "rgba(42, 20, 12, 0.98)");
      ctx.fillStyle = foreDune;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.69);
      ctx.bezierCurveTo(w * 0.28, h * 0.6, w * 0.56, h * 0.76, w, h * 0.64);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Subtle golden rim highlight along foreground dune crest
      ctx.strokeStyle = "rgba(247, 204, 134, 0.28)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.69);
      ctx.bezierCurveTo(w * 0.28, h * 0.6, w * 0.56, h * 0.76, w, h * 0.64);
      ctx.stroke();

      // Faint solar meridian arcs inscribed into the desert haze around the court
      ctx.strokeStyle = "rgba(247, 216, 148, 0.12)";
      ctx.lineWidth = 1;
      [1.24, 1.48].forEach((mult) => {
        ctx.beginPath();
        ctx.arc(cx, cy, ringR * mult, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Drifting golden sand wisps
      for (let i = 0; i < this.dust.length; i++) {
        const d = this.dust[i];
        const flicker = 0.65 + 0.35 * Math.sin(this.time * 2 + d.phase);
        ctx.fillStyle = `rgba(255, 224, 166, ${d.a * flicker})`;
        ctx.beginPath();
        ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    drawPolariscopeRing(ctx) {
      const { cx, cy, ringR } = this.board;
      const ruins = this.ruinLayout || { courtRuins: [], sunkenSlabs: [] };

      ctx.save();

      // Soft warm shadow beneath the outer sandstone monolith court
      const outerShadow = ctx.createRadialGradient(cx + 10, cy + 16, ringR * 0.85, cx + 10, cy + 16, ringR * 1.24);
      outerShadow.addColorStop(0, "rgba(28, 12, 6, 0.75)");
      outerShadow.addColorStop(1, "rgba(28, 12, 6, 0)");
      ctx.fillStyle = outerShadow;
      ctx.beginPath();
      ctx.arc(cx + 10, cy + 16, ringR * 1.24, 0, Math.PI * 2);
      ctx.fill();

      // Scattered desert ruin blocks & broken stone drums around the court perimeter
      ruins.courtRuins.forEach((b) => {
        const bx = cx + Math.cos(b.angle) * ringR * b.distMult;
        const by = cy + Math.sin(b.angle) * ringR * b.distMult;
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(b.rot);
        // Cast shadow
        ctx.fillStyle = "rgba(30, 12, 5, 0.5)";
        ctx.fillRect(-b.w * 0.5 - 4, -b.h * 0.5 + 6, b.w, b.h);
        if (b.isPillar) {
          ctx.fillStyle = "#9d6237";
          ctx.strokeStyle = "#e3b075";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(0, 0, b.w * 0.42, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = "#a86c3e";
          ctx.strokeStyle = "#e8bc85";
          ctx.lineWidth = 1;
          ctx.fillRect(-b.w * 0.5, -b.h * 0.5, b.w, b.h);
          ctx.strokeRect(-b.w * 0.5, -b.h * 0.5, b.w, b.h);
        }
        ctx.restore();
      });

      // Outer stepped carved sandstone terrace ring
      const stoneOuter = ctx.createLinearGradient(cx + ringR, cy - ringR, cx - ringR, cy + ringR);
      stoneOuter.addColorStop(0, "#eac08a");
      stoneOuter.addColorStop(0.35, "#c58752");
      stoneOuter.addColorStop(0.7, "#8e5530");
      stoneOuter.addColorStop(1, "#5c331c");

      ctx.strokeStyle = stoneOuter;
      ctx.lineWidth = 28;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 12, 0, Math.PI * 2);
      ctx.stroke();

      // Masonry joint cracks etched around sandstone terrace
      ctx.strokeStyle = "rgba(52, 24, 12, 0.45)";
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + 0.08;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (ringR - 2), cy + Math.sin(a) * (ringR - 2));
        ctx.lineTo(cx + Math.cos(a) * (ringR + 26), cy + Math.sin(a) * (ringR + 26));
        ctx.stroke();
      }

      // Deep sunken desert canyon / shadow court beneath the transparent bridges
      const abyssGrad = ctx.createRadialGradient(cx + ringR * 0.14, cy - ringR * 0.16, ringR * 0.06, cx, cy, ringR);
      abyssGrad.addColorStop(0, "#3a2216");
      abyssGrad.addColorStop(0.55, "#25140d");
      abyssGrad.addColorStop(1, "#140a07");
      ctx.fillStyle = abyssGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();

      // Submerged ancient ruin slabs visible deep beneath the transparent bridges
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 4, 0, Math.PI * 2);
      ctx.clip();

      ruins.sunkenSlabs.forEach((s) => {
        ctx.save();
        ctx.translate(cx + s.rx * ringR, cy + s.ry * ringR);
        ctx.rotate(s.rot);
        ctx.fillStyle = "rgba(116, 68, 38, 0.24)";
        ctx.strokeStyle = "rgba(218, 160, 102, 0.12)";
        ctx.lineWidth = 1;
        ctx.fillRect(-s.w * ringR * 0.5, -s.h * ringR * 0.5, s.w * ringR, s.h * ringR);
        ctx.strokeRect(-s.w * ringR * 0.5, -s.h * ringR * 0.5, s.w * ringR, s.h * ringR);
        ctx.restore();
      });

      // Soft warm chasm haze + subtle birefringent oasis shimmer rings
      const litRatio = this.tiles.length
        ? Array.from(this.receiverStatus.values()).filter((s) => s.lit).length /
          Math.max(1, this.tiles.filter((t) => t.type === "receiver").length)
        : 0;
      const fringeAlpha = 0.035 + litRatio * 0.055;
      const hues = ["rgba(46, 230, 214,", "rgba(255, 190, 66,", "rgba(255, 92, 147,"];
      for (let i = 0; i < 3; i++) {
        const rr = ringR * (0.4 + i * 0.22 + Math.sin(this.time * 0.4 + i) * 0.014);
        ctx.strokeStyle = `${hues[i]}${fringeAlpha})`;
        ctx.lineWidth = 16;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // Inner cast shadow lip inside the sunken court edge
      const lipShadow = ctx.createRadialGradient(cx, cy, ringR * 0.84, cx, cy, ringR);
      lipShadow.addColorStop(0, "rgba(0,0,0,0)");
      lipShadow.addColorStop(1, "rgba(10, 4, 2, 0.65)");
      ctx.fillStyle = lipShadow;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();

      // Inlaid burnished bronze polariscope meridian ring
      const brassGrad = ctx.createLinearGradient(cx + ringR, cy - ringR, cx - ringR, cy + ringR);
      brassGrad.addColorStop(0, "#fae0a4");
      brassGrad.addColorStop(0.32, "#d19847");
      brassGrad.addColorStop(0.6, "#784c1d");
      brassGrad.addColorStop(1, "#e2b264");

      ctx.strokeStyle = brassGrad;
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 1, 0, Math.PI * 2);
      ctx.stroke();

      // Fine gold hairline
      ctx.strokeStyle = "rgba(255, 224, 158, 0.55)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 4, 0, Math.PI * 2);
      ctx.stroke();

      // Vernier degree tick marks
      for (let deg = 0; deg < 360; deg += 5) {
        const rad = (deg * Math.PI) / 180;
        const isMajor = deg % 45 === 0;
        const isMed = deg % 15 === 0;
        const rInner = ringR - (isMajor ? 15 : isMed ? 10 : 6);
        const rOuter = ringR - 3;
        ctx.strokeStyle = isMajor ? "rgba(252, 221, 154, 0.72)" : "rgba(224, 174, 102, 0.3)";
        ctx.lineWidth = isMajor ? 1.6 : 1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * rInner, cy + Math.sin(rad) * rInner);
        ctx.lineTo(cx + Math.cos(rad) * rOuter, cy + Math.sin(rad) * rOuter);
        ctx.stroke();
      }

      // Cardinal degree numerals
      ctx.fillStyle = "rgba(252, 224, 162, 0.78)";
      ctx.font = "600 10px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      [0, 90, 180, 270].forEach((deg) => {
        const rad = (deg * Math.PI) / 180;
        ctx.fillText(`${deg}°`, cx + Math.cos(rad) * (ringR - 27), cy + Math.sin(rad) * (ringR - 27));
      });

      // 8 sculpted perimeter sandstone court corner pillars with bronze caps
      for (let i = 0; i < 8; i++) {
        const rad = (i * Math.PI) / 4 + Math.PI / 8;
        const px = cx + Math.cos(rad) * (ringR + 14);
        const py = cy + Math.sin(rad) * (ringR + 14);
        // Long shadow onto terrace
        ctx.fillStyle = "rgba(26, 10, 4, 0.45)";
        ctx.beginPath();
        ctx.arc(px - 4, py + 6, 9, 0, Math.PI * 2);
        ctx.fill();
        // Sandstone post cap
        const pg = ctx.createRadialGradient(px + 2, py - 2, 1, px, py, 9);
        pg.addColorStop(0, "#fae0ae");
        pg.addColorStop(0.65, "#b97c46");
        pg.addColorStop(1, "#5c331a");
        ctx.fillStyle = pg;
        ctx.strokeStyle = "#f2c97d";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, 8.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    // Transparent crystalline sky-bridges spanning the sunken monolith court
    drawGridSockets(ctx) {
      const { cols, rows, cell, ox, oy } = this.board;
      const deckW = cell * 0.42;
      const halfDeck = deckW * 0.5;
      const shX = -cell * 0.12;
      const shY = cell * 0.18;

      ctx.save();

      // 1) Cast shadows of transparent bridges drifting on the canyon floor below
      ctx.fillStyle = "rgba(10, 4, 2, 0.34)";
      for (let y = 0; y < rows; y++) {
        const cy = oy + (y + 0.5) * cell;
        ctx.fillRect(ox + shX, cy - halfDeck + shY, cols * cell, deckW);
      }
      for (let x = 0; x < cols; x++) {
        const cx = ox + (x + 0.5) * cell;
        ctx.fillRect(cx - halfDeck + shX, oy + shY, deckW, rows * cell);
      }

      // 2) Horizontal transparent glass bridge spans
      for (let y = 0; y < rows; y++) {
        const cy = oy + (y + 0.5) * cell;
        const g = ctx.createLinearGradient(0, cy - halfDeck, 0, cy + halfDeck);
        g.addColorStop(0, "rgba(255, 236, 198, 0.16)");
        g.addColorStop(0.5, "rgba(170, 232, 228, 0.08)");
        g.addColorStop(1, "rgba(255, 212, 146, 0.12)");
        ctx.fillStyle = g;
        ctx.fillRect(ox + cell * 0.08, cy - halfDeck, cols * cell - cell * 0.16, deckW);

        // Bronze bridge side rails
        ctx.strokeStyle = "rgba(235, 190, 115, 0.34)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ox + cell * 0.08, cy - halfDeck);
        ctx.lineTo(ox + cols * cell - cell * 0.08, cy - halfDeck);
        ctx.moveTo(ox + cell * 0.08, cy + halfDeck);
        ctx.lineTo(ox + cols * cell - cell * 0.08, cy + halfDeck);
        ctx.stroke();

        // Frosted diagonal glass sheen stripes
        ctx.strokeStyle = "rgba(255, 248, 228, 0.1)";
        ctx.lineWidth = 4;
        for (let x = 0; x < cols; x++) {
          const sx = ox + (x + 0.5) * cell;
          ctx.beginPath();
          ctx.moveTo(sx - cell * 0.18, cy + halfDeck - 2);
          ctx.lineTo(sx - cell * 0.04, cy - halfDeck + 2);
          ctx.stroke();
        }
      }

      // 3) Vertical transparent glass bridge spans
      for (let x = 0; x < cols; x++) {
        const cx = ox + (x + 0.5) * cell;
        const g = ctx.createLinearGradient(cx - halfDeck, 0, cx + halfDeck, 0);
        g.addColorStop(0, "rgba(255, 236, 198, 0.15)");
        g.addColorStop(0.5, "rgba(170, 232, 228, 0.07)");
        g.addColorStop(1, "rgba(255, 212, 146, 0.11)");
        ctx.fillStyle = g;
        ctx.fillRect(cx - halfDeck, oy + cell * 0.08, deckW, rows * cell - cell * 0.16);

        // Bronze side rails
        ctx.strokeStyle = "rgba(235, 190, 115, 0.34)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx - halfDeck, oy + cell * 0.08);
        ctx.lineTo(cx - halfDeck, oy + rows * cell - cell * 0.08);
        ctx.moveTo(cx + halfDeck, oy + cell * 0.08);
        ctx.lineTo(cx + halfDeck, oy + rows * cell - cell * 0.08);
        ctx.stroke();
      }

      // 4) Carved sandstone pedestals under occupied tiles & glass junction rings at empty cells
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const p = this.cellCenter(x, y);
          const hasTile = this.tileMap.has(`${x},${y}`);
          if (hasTile) {
            const ps = cell * 0.68;
            // Subtle pedestal drop shadow into chasm
            ctx.fillStyle = "rgba(12, 5, 2, 0.45)";
            ctx.beginPath();
            ctx.roundRect(p.x - ps * 0.5 - 3, p.y - ps * 0.5 + 5, ps, ps, 8);
            ctx.fill();

            // Sunlit carved sandstone plinth
            const pg = ctx.createLinearGradient(p.x + ps * 0.5, p.y - ps * 0.5, p.x - ps * 0.5, p.y + ps * 0.5);
            pg.addColorStop(0, "rgba(218, 165, 108, 0.58)");
            pg.addColorStop(0.55, "rgba(128, 76, 44, 0.52)");
            pg.addColorStop(1, "rgba(68, 36, 20, 0.65)");
            ctx.fillStyle = pg;
            ctx.strokeStyle = "rgba(245, 204, 138, 0.48)";
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.roundRect(p.x - ps * 0.5, p.y - ps * 0.5, ps, ps, 8);
            ctx.fill();
            ctx.stroke();
          } else {
            // Transparent bridge intersection ring revealing depth beneath
            ctx.fillStyle = "rgba(255, 240, 208, 0.07)";
            ctx.strokeStyle = "rgba(235, 190, 115, 0.28)";
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, cell * 0.11, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      ctx.restore();
    }

    drawBeams(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const { cell } = this.board;

      for (let i = 0; i < this.segments.length; i++) {
        const seg = this.segments[i];
        const p1 = this.cellCenter(seg.x1, seg.y1);
        const p2 = this.cellCenter(seg.x2, seg.y2);
        const pal = COLORS[seg.color] || COLORS.white;
        const alpha = Math.min(1, 0.35 + seg.intensity * 0.65);

        // Outer soft bloom
        ctx.strokeStyle = pal.glow;
        ctx.globalAlpha = 0.22 * alpha;
        ctx.lineWidth = cell * 0.24 * (0.55 + seg.intensity * 0.45);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        // Mid saturated ray
        ctx.globalAlpha = 0.65 * alpha;
        ctx.lineWidth = cell * 0.085 * (0.55 + seg.intensity * 0.45);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        // Crisp hot filament core
        ctx.strokeStyle = pal.core;
        ctx.globalAlpha = 0.92 * alpha;
        ctx.lineWidth = Math.max(1.8, cell * 0.032 * seg.intensity);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        // Animated polarization wave ticks / braided unpol wave
        this.drawPolarizationWave(ctx, p1, p2, seg, pal, alpha);
      }

      ctx.restore();
    }

    drawPolarizationWave(ctx, p1, p2, seg, pal, alpha) {
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy);
      if (len < 6) return;

      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy;
      const ny = ux;
      const amp = this.board.cell * 0.078 * (0.65 + seg.intensity * 0.35);

      if (seg.pol === "unpol") {
        // Gentle braided double wave indicating unpolarized light
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = pal.core;
        ctx.globalAlpha = 0.36 * alpha;
        [0, Math.PI].forEach((phase) => {
          ctx.beginPath();
          const steps = 14;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const wave = Math.sin(t * Math.PI * 2.5 - this.time * 5.2 + phase) * amp;
            const px = p1.x + dx * t + nx * wave;
            const py = p1.y + dy * t + ny * wave;
            if (s === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        });
        return;
      }

      // Draw crisp angled polarization slit bars gliding along the beam!
      const rad = (seg.pol * Math.PI) / 180;
      const pxAxis = Math.cos(rad);
      const pyAxis = Math.sin(rad);
      const barHalf = this.board.cell * 0.088;
      const travel = (this.time * 0.65) % 1;
      const positions = [travel, (travel + 0.5) % 1];

      ctx.strokeStyle = pal.core;
      ctx.lineWidth = 1.8;
      ctx.globalAlpha = 0.72 * alpha;

      positions.forEach((t) => {
        const bx = p1.x + dx * t;
        const by = p1.y + dy * t;
        ctx.beginPath();
        ctx.moveTo(bx - pxAxis * barHalf, by - pyAxis * barHalf);
        ctx.lineTo(bx + pxAxis * barHalf, by + pyAxis * barHalf);
        ctx.stroke();
      });

      // Tiny traveling photon spark
      const pt = (this.time * 0.95) % 1;
      ctx.fillStyle = pal.core;
      ctx.globalAlpha = 0.85 * alpha;
      ctx.beginPath();
      ctx.arc(p1.x + ux * len * pt, p1.y + uy * len * pt, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    drawBlockedEffects(ctx) {
      ctx.save();
      for (let i = 0; i < this.blockedEvents.length; i++) {
        const b = this.blockedEvents[i];
        const p = this.cellCenter(b.x, b.y);
        const pulse = 0.6 + 0.4 * Math.sin(this.time * 6 + i);
        if (b.kind === "crossed" || b.kind === "filter") {
          ctx.strokeStyle = b.kind === "crossed" ? `rgba(255, 107, 107, ${0.45 * pulse})` : `rgba(255, 175, 90, ${0.45 * pulse})`;
          ctx.lineWidth = 2;
          const r = this.board.cell * 0.28;
          ctx.beginPath();
          ctx.moveTo(p.x - r * 0.45, p.y - r * 0.45);
          ctx.lineTo(p.x + r * 0.45, p.y + r * 0.45);
          ctx.moveTo(p.x + r * 0.45, p.y - r * 0.45);
          ctx.lineTo(p.x - r * 0.45, p.y + r * 0.45);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    drawTiles(ctx) {
      const r = this.board.cell * 0.36;

      for (let i = 0; i < this.tiles.length; i++) {
        const tile = this.tiles[i];
        const key = `${tile.x},${tile.y}`;
        const p = this.cellCenter(tile.x, tile.y);
        const isHover = key === this.hoverKey && !this.won && !this.gameOver;
        const isHint = key === this.hintKey;

        // Hint beacon ring
        if (isHint) {
          const pulse = 0.5 + 0.5 * Math.sin(this.time * 7);
          ctx.save();
          ctx.strokeStyle = `rgba(255, 209, 102, ${0.5 + 0.45 * pulse})`;
          ctx.lineWidth = 3;
          ctx.setLineDash([6, 5]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * (1.18 + pulse * 0.14), this.time * 1.4, this.time * 1.4 + Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Selected node reticle (works on ANY polariscope node; shows rotation chevrons on rotatable ones)
        const isSelected = key === this.selectedKey && !this.won && !this.gameOver;
        if (isSelected) {
          const sp = 0.6 + 0.4 * Math.sin(this.time * 4.5);
          const rot = isRotatable(tile);
          ctx.save();
          ctx.strokeStyle = rot
            ? `rgba(94, 242, 228, ${0.5 + 0.34 * sp})`
            : `rgba(247, 216, 148, ${0.46 + 0.32 * sp})`;
          ctx.lineWidth = 2.2;
          ctx.setLineDash(rot ? [8, 6] : [4, 5]);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 1.18, -this.time * (rot ? 0.4 : 0.2), -this.time * (rot ? 0.4 : 0.2) + Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // Tiny left/right directional rotation chevron ticks indicating arrow-key control on rotatable nodes
          if (rot) {
            ctx.fillStyle = `rgba(247, 216, 148, ${0.65 + 0.3 * sp})`;
            [-1, 1].forEach((side) => {
              const tx = p.x + side * r * 1.32;
              const ty = p.y;
              ctx.beginPath();
              ctx.moveTo(tx + side * 4, ty);
              ctx.lineTo(tx - side * 2, ty - 4);
              ctx.lineTo(tx - side * 2, ty + 4);
              ctx.closePath();
              ctx.fill();
            });
          }
          ctx.restore();
        }

        // Hover reticle
        if (isHover && !isSelected) {
          ctx.save();
          ctx.strokeStyle = "rgba(242, 207, 131, 0.72)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 1.15, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        if (tile.type === "pillar") this.drawPillar(ctx, p.x, p.y, r);
        else if (tile.type === "emitter") this.drawEmitter(ctx, p.x, p.y, r, tile);
        else if (tile.type === "mirror") this.drawMirror(ctx, p.x, p.y, r, tile);
        else if (tile.type === "splitter") this.drawSplitter(ctx, p.x, p.y, r, tile);
        else if (tile.type === "polarizer") this.drawPolarizer(ctx, p.x, p.y, r, tile);
        else if (tile.type === "waveplate") this.drawWaveplate(ctx, p.x, p.y, r, tile);
        else if (tile.type === "filter") this.drawFilter(ctx, p.x, p.y, r, tile);
        else if (tile.type === "receiver") this.drawReceiver(ctx, p.x, p.y, r, tile);
      }
    }

    drawPillar(ctx, x, y, r) {
      ctx.save();
      ctx.translate(x, y);

      // Long warm desert cast shadow toward bottom-left (sun upper-right)
      ctx.fillStyle = "rgba(24, 9, 4, 0.56)";
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, -r * 0.55);
      ctx.lineTo(-r * 1.45, r * 0.65);
      ctx.lineTo(-r * 0.25, r * 1.42);
      ctx.lineTo(r * 0.85, r * 0.72);
      ctx.closePath();
      ctx.fill();

      // Stepped carved sandstone monolith plinth (2.5D side base)
      const baseGrad = ctx.createLinearGradient(r, -r, -r, r);
      baseGrad.addColorStop(0, "#d99d66");
      baseGrad.addColorStop(0.5, "#9c5e34");
      baseGrad.addColorStop(1, "#5c321b");
      ctx.fillStyle = baseGrad;
      ctx.strokeStyle = "#f0c88c";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-r * 0.88, -r * 0.88, r * 1.76, r * 1.76, 6);
      ctx.fill();
      ctx.stroke();

      // Raised sunlit sandstone cap stone (shifted slightly toward upper-right sun)
      const capGrad = ctx.createLinearGradient(r * 0.7, -r * 0.7, -r * 0.7, r * 0.7);
      capGrad.addColorStop(0, "#f2c88e");
      capGrad.addColorStop(0.55, "#c5824a");
      capGrad.addColorStop(1, "#844b27");
      ctx.fillStyle = capGrad;
      ctx.strokeStyle = "#fae0b0";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-r * 0.66, -r * 0.74, r * 1.38, r * 1.38, 4);
      ctx.fill();
      ctx.stroke();

      // Subtle sedimentary sandstone strata lines
      ctx.strokeStyle = "rgba(104, 52, 24, 0.34)";
      ctx.lineWidth = 1;
      [-0.36, -0.08, 0.24].forEach((off) => {
        ctx.beginPath();
        ctx.moveTo(-r * 0.56, r * off);
        ctx.lineTo(r * 0.62, r * (off - 0.04));
        ctx.stroke();
      });

      // Carved ancient stepped glyph emblem on top cap
      ctx.strokeStyle = "rgba(84, 42, 18, 0.55)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0.04 * r, -r * 0.42);
      ctx.lineTo(r * 0.38, -0.05 * r);
      ctx.lineTo(0.04 * r, r * 0.32);
      ctx.lineTo(-r * 0.3, -0.05 * r);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = "rgba(255, 232, 186, 0.42)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(0.04 * r, -0.05 * r, r * 0.14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    }

    drawEmitter(ctx, x, y, r, tile) {
      const pal = COLORS[tile.color] || COLORS.white;
      const angle = tile.dir * (Math.PI / 2);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);

      // Ambient emitter glow
      const glow = ctx.createRadialGradient(r * 0.35, 0, 2, r * 0.2, 0, r * 1.35);
      glow.addColorStop(0, pal.glow + "88");
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.35, 0, Math.PI * 2);
      ctx.fill();

      // Brass lamp nozzle housing
      const body = ctx.createLinearGradient(-r * 0.7, -r * 0.7, r * 0.7, r * 0.7);
      body.addColorStop(0, "#e2b562");
      body.addColorStop(0.5, "#9c732e");
      body.addColorStop(1, "#4d3815");
      ctx.fillStyle = body;
      ctx.strokeStyle = "#f4d99b";
      ctx.lineWidth = 1.4;

      ctx.beginPath();
      ctx.roundRect(-r * 0.75, -r * 0.56, r * 1.15, r * 1.12, r * 0.26);
      ctx.fill();
      ctx.stroke();

      // Aperture snout
      ctx.fillStyle = "#191c24";
      ctx.fillRect(r * 0.25, -r * 0.34, r * 0.45, r * 0.68);
      ctx.fillStyle = pal.core;
      ctx.beginPath();
      ctx.ellipse(r * 0.62, 0, r * 0.14, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Un-rotate inner badge to show exact polarization angle
      ctx.rotate(-angle);
      ctx.fillStyle = "#0e131b";
      ctx.beginPath();
      ctx.arc(-Math.cos(angle) * r * 0.14, -Math.sin(angle) * r * 0.14, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      const bx = -Math.cos(angle) * r * 0.14;
      const by = -Math.sin(angle) * r * 0.14;
      if (tile.pol === "unpol") {
        ctx.fillStyle = pal.core;
        ctx.beginPath();
        ctx.arc(bx, by, r * 0.12, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const pr = (tile.pol * Math.PI) / 180;
        ctx.strokeStyle = pal.core;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(bx - Math.cos(pr) * r * 0.22, by - Math.sin(pr) * r * 0.22);
        ctx.lineTo(bx + Math.cos(pr) * r * 0.22, by + Math.sin(pr) * r * 0.22);
        ctx.stroke();
      }

      ctx.restore();
    }

    drawMirror(ctx, x, y, r, tile) {
      ctx.save();
      ctx.translate(x, y);

      // Subtle sandstone & bronze mount socket
      ctx.fillStyle = "rgba(60, 32, 19, 0.82)";
      ctx.strokeStyle = tile.fixed ? "rgba(186, 162, 134, 0.55)" : "rgba(242, 198, 122, 0.62)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.rotate(tile.visAngle);

      // Backing brass bar
      ctx.fillStyle = tile.fixed ? "#6f7784" : "#b58636";
      ctx.beginPath();
      ctx.roundRect(-r * 0.86, -r * 0.15, r * 1.72, r * 0.3, 5);
      ctx.fill();

      // Specular silvered glass face
      const glass = ctx.createLinearGradient(-r * 0.82, 0, r * 0.82, 0);
      glass.addColorStop(0, "#8eb7d9");
      glass.addColorStop(0.5, "#f0fbff");
      glass.addColorStop(1, "#7ca5c7");
      ctx.fillStyle = glass;
      ctx.beginPath();
      ctx.roundRect(-r * 0.8, -r * 0.065, r * 1.6, r * 0.13, 3);
      ctx.fill();

      ctx.restore();

      if (tile.fixed) this.drawFixedClamps(ctx, x, y, r);
    }

    drawSplitter(ctx, x, y, r, tile) {
      ctx.save();
      ctx.translate(x, y);

      // Translucent quartz cube
      ctx.fillStyle = "rgba(46, 230, 214, 0.09)";
      ctx.strokeStyle = tile.fixed ? "rgba(155, 165, 180, 0.55)" : "rgba(255, 140, 185, 0.65)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-r * 0.72, -r * 0.72, r * 1.44, r * 1.44, r * 0.18);
      ctx.fill();
      ctx.stroke();

      // Corner sheen
      ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, -r * 0.65);
      ctx.lineTo(r * 0.25, -r * 0.65);
      ctx.lineTo(-r * 0.65, r * 0.25);
      ctx.closePath();
      ctx.fill();

      // Internal semi-silvered beam-splitter plane
      ctx.rotate(tile.visAngle);
      ctx.strokeStyle = "#ffd1e3";
      ctx.lineWidth = 3.2;
      ctx.setLineDash([r * 0.26, r * 0.14]);
      ctx.beginPath();
      ctx.moveTo(-r * 0.76, 0);
      ctx.lineTo(r * 0.76, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();
      if (tile.fixed) this.drawFixedClamps(ctx, x, y, r);
    }

    // Glowing photoelastic stress lines along every active transparent bridge segment (visible only when aligned!)
    drawBridgeStressLines(ctx) {
      const g = this.stressGlow;
      if (g <= 0.01) return;

      const cell = this.board.cell;
      const halfDeck = cell * 0.19;
      const colors = ["#ffbe26", "#2ee6d6", "#ff5c93"];

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      for (let i = 0; i < this.segments.length; i++) {
        const seg = this.segments[i];
        if (seg.edge) continue;
        const p1 = this.cellCenter(seg.x1, seg.y1);
        const p2 = this.cellCenter(seg.x2, seg.y2);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const len = Math.hypot(dx, dy);
        if (len < 4) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const mx = (p1.x + p2.x) * 0.5;
        const my = (p1.y + p2.y) * 0.5;

        // Upper & lower curved tension/compression stress contours inside the transparent bridge deck
        [-1, 1].forEach((side, sIdx) => {
          const bow = halfDeck * (0.48 + 0.14 * Math.sin(this.time * 3.8 + i * 0.7 + sIdx));
          const col = colors[(i + sIdx) % colors.length];

          // Soft outer stress glow
          ctx.strokeStyle = col;
          ctx.globalAlpha = g * 0.34;
          ctx.lineWidth = 4.6;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p1.x + nx * side * halfDeck * 0.25, p1.y + ny * side * halfDeck * 0.25);
          ctx.quadraticCurveTo(mx + nx * side * bow, my + ny * side * bow, p2.x + nx * side * halfDeck * 0.25, p2.y + ny * side * halfDeck * 0.25);
          ctx.stroke();

          // Crisp glowing inner stress filament
          ctx.strokeStyle = "#fff6dc";
          ctx.globalAlpha = g * 0.58;
          ctx.lineWidth = 1.25;
          ctx.stroke();
        });

        // Subtle longitudinal rail shimmer
        const railCol = COLORS[seg.color] ? COLORS[seg.color].glow : "#f7d894";
        ctx.strokeStyle = railCol;
        ctx.globalAlpha = g * 0.36;
        ctx.lineWidth = 1.6;
        [-halfDeck, halfDeck].forEach((off) => {
          ctx.beginPath();
          ctx.moveTo(p1.x + nx * off, p1.y + ny * off);
          ctx.lineTo(p2.x + nx * off, p2.y + ny * off);
          ctx.stroke();
        });
      }

      ctx.restore();
    }

    // Highlighted photoelastic birefringent transparent bridge(s) between Polarizer (P) and Analyzer (A)
    drawTwoNodeBridgeChamber(ctx) {
      const spans = (this.level && this.level.bridgeSpans)
        ? this.level.bridgeSpans
        : (this.level && this.level.bridgeSpan ? [this.level.bridgeSpan] : []);
      if (spans.length === 0) return;

      for (let sIdx = 0; sIdx < spans.length; sIdx++) {
        const span = spans[sIdx];
        const left = this.cellCenter(span.x1, span.y);
        const right = this.cellCenter(span.x2, span.y);
        const cell = this.board.cell;
        const bridgeH = cell * 0.56;
        const g = this.stressGlow;
        const midX = (left.x + right.x) * 0.5;
        const midY = left.y;

        ctx.save();
        // Transparent crystal bridge frame
        const xStart = left.x + cell * 0.16;
        const xEnd = right.x - cell * 0.16;
        const w = Math.max(10, xEnd - xStart);

        const deckGrad = ctx.createLinearGradient(xStart, midY - bridgeH * 0.5, xEnd, midY + bridgeH * 0.5);
        deckGrad.addColorStop(0, `rgba(247, 216, 148, ${0.09 + g * 0.24})`);
        deckGrad.addColorStop(0.5, `rgba(94, 242, 228, ${0.08 + g * 0.28})`);
        deckGrad.addColorStop(1, `rgba(255, 190, 66, ${0.09 + g * 0.24})`);

        ctx.fillStyle = deckGrad;
        ctx.strokeStyle = g > 0.2
          ? `rgba(255, 226, 138, ${0.42 + g * 0.52})`
          : "rgba(218, 232, 230, 0.32)";
        ctx.lineWidth = g > 0.2 ? 2.4 : 1.6;
        ctx.beginPath();
        ctx.roundRect(xStart, midY - bridgeH * 0.5, w, bridgeH, 8);
        ctx.fill();
        ctx.stroke();

        // Glowing photoelastic stress lines appear ONLY when filters reach the correct alignment!
        if (g > 0.01) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(xStart + 2, midY - bridgeH * 0.5 + 2, w - 4, bridgeH - 4, 6);
          ctx.clip();
          ctx.globalCompositeOperation = "lighter";

          const pulse = 0.85 + 0.15 * Math.sin(this.time * 4.2 + sIdx);

          const archPalette = [
            { glow: "#ffbe26", core: "#fff7dc", yAmp: 0.44 },
            { glow: "#2ee6d6", core: "#e0fffb", yAmp: 0.31 },
            { glow: "#ff5c93", core: "#ffd9e7", yAmp: 0.19 },
          ];

          archPalette.forEach((band, idx) => {
            [-1, 1].forEach((side) => {
              const sway = Math.sin(this.time * 2.8 + idx * 1.1 + sIdx) * bridgeH * 0.035;
              const cy = midY + side * (bridgeH * band.yAmp + sway);

              ctx.strokeStyle = band.glow;
              ctx.globalAlpha = g * 0.58 * pulse;
              ctx.lineWidth = 6.5 - idx * 1.2;
              ctx.beginPath();
              ctx.moveTo(xStart - 2, midY + side * bridgeH * 0.46);
              ctx.bezierCurveTo(
                xStart + w * 0.26, cy,
                xEnd - w * 0.26, cy,
                xEnd + 2, midY + side * bridgeH * 0.46
              );
              ctx.stroke();

              ctx.strokeStyle = band.core;
              ctx.globalAlpha = g * 0.9 * pulse;
              ctx.lineWidth = 1.6;
              ctx.stroke();
            });
          });

          for (let i = 0; i < 3; i++) {
            const phase = (this.time * 0.42 + i / 3 + sIdx * 0.15) % 1;
            const rx = w * (0.1 + phase * 0.38);
            const ry = bridgeH * (0.12 + phase * 0.32);
            const alpha = g * 0.55 * Math.sin(phase * Math.PI);
            ctx.strokeStyle = i === 0 ? "#ffbe26" : i === 1 ? "#2ee6d6" : "#ff5c93";
            ctx.globalAlpha = alpha;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.ellipse(midX, midY, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();
          }

          [-bridgeH * 0.42, bridgeH * 0.42].forEach((off) => {
            ctx.strokeStyle = "#ffe596";
            ctx.globalAlpha = g * 0.65 * pulse;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(xStart + 4, midY + off);
            ctx.lineTo(xEnd - 4, midY + off);
            ctx.stroke();
          });

          for (let i = 1; i <= 3; i++) {
            const nx = xStart + (w * i) / 4;
            const nr = 3.2 + 1.2 * Math.sin(this.time * 5 + i * 1.4 + sIdx);
            ctx.fillStyle = "#fff8e0";
            ctx.globalAlpha = g * 0.85;
            ctx.beginPath();
            ctx.moveTo(nx, midY - nr);
            ctx.lineTo(nx + nr, midY);
            ctx.lineTo(nx, midY + nr);
            ctx.lineTo(nx - nr, midY);
            ctx.closePath();
            ctx.fill();
          }

          ctx.restore();
        }
        ctx.restore();
      }
    }

    // Crisp engraved callouts under the two-node polariscope chain
    drawTwoNodeLabels(ctx) {
      if (!this.level || !this.level.showSystemLabels) return;
      const cell = this.board.cell;
      const yOffset = cell * 0.57;

      const drawTag = (gx, gy, text, color) => {
        const p = this.cellCenter(gx, gy);
        ctx.save();
        ctx.font = `700 ${Math.max(8, Math.min(10, cell * 0.125))}px 'Segoe UI', system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const tw = ctx.measureText(text).width + 10;
        ctx.fillStyle = "rgba(38, 19, 11, 0.82)";
        ctx.strokeStyle = color + "88";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(p.x - tw * 0.5, p.y + yOffset - 8, tw, 15, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillText(text, p.x, p.y + yOffset);
        ctx.restore();
      };

      this.tiles.forEach((t) => {
        if (t.role === "source") drawTag(t.x, t.y, "SOURCE", "#fff1c7");
        else if (t.role === "polarizer") drawTag(t.x, t.y, "POLARIZER", "#f7d894");
        else if (t.role === "analyzer") drawTag(t.x, t.y, "ANALYZER", "#5ef2e4");
      });

      const span = this.level.bridgeSpan;
      if (span) {
        drawTag((span.x1 + span.x2) * 0.5, span.y, "TRANSPARENT BRIDGE", "#b7fff7");
      }
    }

    drawPolarizer(ctx, x, y, r, tile) {
      ctx.save();
      ctx.translate(x, y);

      const isAnalyzer = tile.role === "analyzer";
      const isPolNode = tile.role === "polarizer";

      // Subtle distinct outer aura for Analyzer (cyan-bronze) vs Polarizer (gold)
      if (isAnalyzer || isPolNode) {
        ctx.strokeStyle = isAnalyzer ? "rgba(94, 242, 228, 0.42)" : "rgba(247, 216, 148, 0.4)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.03, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Warm bronze & quartz dial ring
      ctx.fillStyle = "rgba(44, 24, 15, 0.88)";
      const ringGrad = ctx.createLinearGradient(-r, -r, r, r);
      if (isAnalyzer) {
        ringGrad.addColorStop(0, "#7ffaf0");
        ringGrad.addColorStop(0.5, tile.fixed ? "#4b8582" : "#25a39a");
        ringGrad.addColorStop(1, "#184f4c");
      } else {
        ringGrad.addColorStop(0, tile.fixed ? "#9aa3b2" : "#f2cf83");
        ringGrad.addColorStop(0.5, tile.fixed ? "#5d6573" : "#b88735");
        ringGrad.addColorStop(1, tile.fixed ? "#3c434d" : "#6c4f1d");
      }

      ctx.beginPath();
      ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ringGrad;
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // Rotated wire-grid analyzer slats
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
      ctx.clip();
      ctx.rotate(tile.visAngle);

      ctx.strokeStyle = isAnalyzer
        ? "rgba(130, 245, 236, 0.56)"
        : tile.fixed
        ? "rgba(195, 205, 222, 0.55)"
        : "rgba(242, 207, 131, 0.62)";
      ctx.lineWidth = 1.6;
      for (let off = -0.6; off <= 0.62; off += 0.24) {
        if (Math.abs(off) < 0.05) continue;
        ctx.beginPath();
        ctx.moveTo(-r * 0.85, off * r);
        ctx.lineTo(r * 0.85, off * r);
        ctx.stroke();
      }

      // Bright center transmission axis slit
      ctx.strokeStyle = isAnalyzer ? "#e3fffa" : tile.fixed ? "#e6eef8" : "#fff1c7";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.76, 0);
      ctx.lineTo(r * 0.76, 0);
      ctx.stroke();
      ctx.restore();

      // Engraved P / A node badge on upper rim for two-node polariscope clarity
      if (isPolNode || isAnalyzer) {
        ctx.fillStyle = isAnalyzer ? "#123836" : "#3a240e";
        ctx.strokeStyle = isAnalyzer ? "#5ef2e4" : "#f7d894";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(0, -r * 0.88, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = isAnalyzer ? "#b7fff7" : "#fff0c4";
        ctx.font = "800 9px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(isAnalyzer ? "A" : "P", 0, -r * 0.88 + 0.5);
      }

      // Small degree pill beneath rim
      ctx.fillStyle = "rgba(8, 12, 18, 0.9)";
      ctx.beginPath();
      ctx.roundRect(-14, r * 0.62, 28, 14, 7);
      ctx.fill();
      ctx.fillStyle = isAnalyzer ? "#7ffaf0" : tile.fixed ? "#cfd8e3" : "#f2cf83";
      ctx.font = "700 9px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${tile.angle}°`, 0, r * 0.62 + 7.5);

      ctx.restore();
      if (tile.fixed) this.drawFixedClamps(ctx, x, y, r);
    }

    drawWaveplate(ctx, x, y, r, tile) {
      ctx.save();
      ctx.translate(x, y);

      // Iridescent mica octagon
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + Math.PI / 8;
        const px = Math.cos(a) * r * 0.88;
        const py = Math.sin(a) * r * 0.88;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      const grad = ctx.createLinearGradient(-r, -r, r, r);
      grad.addColorStop(0, "rgba(46, 230, 214, 0.28)");
      grad.addColorStop(0.5, "rgba(120, 140, 255, 0.22)");
      grad.addColorStop(1, "rgba(46, 230, 214, 0.16)");
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = tile.fixed ? "#9aa3b2" : "#2ee6d6";
      ctx.lineWidth = 2.2;
      ctx.stroke();

      // Curved rotation arrow (+45 CW or -45 CCW)
      const isCW = tile.state === 0;
      ctx.strokeStyle = "#d9fffa";
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      if (isCW) {
        ctx.arc(0, 0, r * 0.44, -Math.PI * 0.72, Math.PI * 0.38, false);
      } else {
        ctx.arc(0, 0, r * 0.44, Math.PI * 0.38, -Math.PI * 0.72, true);
      }
      ctx.stroke();

      // Arrowhead
      const tipA = isCW ? Math.PI * 0.38 : -Math.PI * 0.72;
      const ax = Math.cos(tipA) * r * 0.44;
      const ay = Math.sin(tipA) * r * 0.44;
      ctx.fillStyle = "#d9fffa";
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(tipA + (isCW ? Math.PI / 2 : -Math.PI / 2));
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(5, 4);
      ctx.lineTo(-5, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Crisp "+45" / "-45" badge
      ctx.fillStyle = "#b7fff7";
      ctx.font = "700 10px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(isCW ? "+45°" : "-45°", 0, 1);

      ctx.restore();
      if (tile.fixed) this.drawFixedClamps(ctx, x, y, r);
    }

    drawFilter(ctx, x, y, r, tile) {
      const pal = COLORS[tile.color];
      ctx.save();
      ctx.translate(x, y);

      // Colored dichroic glass disc
      const grad = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.08, 0, 0, r * 0.85);
      grad.addColorStop(0, pal.core + "55");
      grad.addColorStop(0.65, pal.glow + "44");
      grad.addColorStop(1, pal.glow + "18");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = pal.glow;
      ctx.lineWidth = 3;
      ctx.stroke();

      // Inner colorblind-friendly geometric emblem
      ctx.strokeStyle = pal.core;
      ctx.lineWidth = 1.8;
      if (tile.color === "amber") {
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.stroke();
      } else if (tile.color === "cyan") {
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.34);
        ctx.lineTo(r * 0.34, 0);
        ctx.lineTo(0, r * 0.34);
        ctx.lineTo(-r * 0.34, 0);
        ctx.closePath();
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.32);
        ctx.lineTo(r * 0.3, r * 0.24);
        ctx.lineTo(-r * 0.3, r * 0.24);
        ctx.closePath();
        ctx.stroke();
      }

      ctx.restore();
    }

    drawReceiver(ctx, x, y, r, tile) {
      const key = `${tile.x},${tile.y}`;
      const st = this.receiverStatus.get(key) || { lit: false, reasons: [] };
      const pal = COLORS[tile.color === "any" ? "white" : tile.color];
      const lit = st.lit;
      const mismatch = !lit && st.reasons.length > 0;

      ctx.save();
      ctx.translate(x, y);
      if (tile.pulse > 0) {
        const sc = 1 + tile.pulse * 0.18;
        ctx.scale(sc, sc);
      }

      // Radiant lit halo
      if (lit) {
        const pulse = 0.85 + 0.15 * Math.sin(this.time * 4.2 + tile.glyph);
        const halo = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.65 * pulse);
        halo.addColorStop(0, pal.glow + "bb");
        halo.addColorStop(0.5, pal.glow + "33");
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.65 * pulse, 0, Math.PI * 2);
        ctx.fill();

        // Rotating harmonic rune ring
        ctx.save();
        ctx.rotate(this.time * 0.65);
        ctx.strokeStyle = pal.core + "88";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Carved sandstone & quartz disc body
      ctx.fillStyle = lit ? pal.glow + "42" : "rgba(48, 26, 16, 0.9)";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2);
      ctx.fill();

      // Colored brass bezel
      ctx.strokeStyle = lit ? pal.core : mismatch ? "#ff6b6b" : pal.glow + "99";
      ctx.lineWidth = lit ? 3.8 : 2.6;
      ctx.stroke();

      // Etched ancient glyph pattern
      ctx.save();
      ctx.strokeStyle = lit ? pal.core : pal.glow + "aa";
      ctx.lineWidth = lit ? 2.4 : 1.7;
      ctx.globalAlpha = lit ? 1 : 0.72;
      this.drawGlyphSymbol(ctx, tile.glyph || 0, r * 0.56);
      ctx.restore();

      // Required polarization slit bar etched across center
      if (tile.pol !== "any") {
        const pr = (tile.pol * Math.PI) / 180;
        ctx.save();
        ctx.strokeStyle = lit ? "#ffffff" : pal.core;
        ctx.lineWidth = lit ? 3.2 : 2.2;
        ctx.setLineDash(lit ? [] : [4, 4]);
        ctx.beginPath();
        ctx.moveTo(-Math.cos(pr) * r * 0.74, -Math.sin(pr) * r * 0.74);
        ctx.lineTo(Math.cos(pr) * r * 0.74, Math.sin(pr) * r * 0.74);
        ctx.stroke();
        ctx.restore();

        // Compact target degree badge
        ctx.fillStyle = lit ? pal.glow : "rgba(8, 12, 18, 0.92)";
        ctx.beginPath();
        ctx.roundRect(-14, r * 0.64, 28, 14, 7);
        ctx.fill();
        ctx.fillStyle = lit ? "#0d1117" : pal.core;
        ctx.font = "700 9px 'Segoe UI', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${tile.pol}°`, 0, r * 0.64 + 7.5);
      }

      // Mismatch subtle pulsing exclamation dot
      if (mismatch) {
        const mp = 0.55 + 0.45 * Math.sin(this.time * 7);
        ctx.fillStyle = `rgba(255, 107, 107, ${mp})`;
        ctx.beginPath();
        ctx.arc(r * 0.68, -r * 0.68, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    drawGlyphSymbol(ctx, id, s) {
      ctx.beginPath();
      switch (id % 4) {
        case 0: // Concentric solar eye
          ctx.arc(0, 0, s * 0.58, 0, Math.PI * 2);
          ctx.moveTo(0, -s * 0.95);
          ctx.lineTo(s * 0.95, 0);
          ctx.lineTo(0, s * 0.95);
          ctx.lineTo(-s * 0.95, 0);
          ctx.closePath();
          break;
        case 1: // Double-ring astrolabe
          ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
          ctx.moveTo(s * 0.42, 0);
          ctx.arc(0, 0, s * 0.42, 0, Math.PI * 2);
          break;
        case 2: // Harmonic hexagram star
          for (let i = 0; i < 3; i++) {
            const a = (i * Math.PI * 2) / 3 - Math.PI / 2;
            const px = Math.cos(a) * s * 0.92;
            const py = Math.sin(a) * s * 0.92;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          for (let i = 0; i < 3; i++) {
            const a = (i * Math.PI * 2) / 3 + Math.PI / 2;
            const px = Math.cos(a) * s * 0.92;
            const py = Math.sin(a) * s * 0.92;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          break;
        case 3: // Trident crown rune
          ctx.moveTo(-s * 0.72, -s * 0.35);
          ctx.lineTo(-s * 0.45, s * 0.65);
          ctx.lineTo(0, -s * 0.75);
          ctx.lineTo(s * 0.45, s * 0.65);
          ctx.lineTo(s * 0.72, -s * 0.35);
          ctx.moveTo(-s * 0.82, s * 0.65);
          ctx.lineTo(s * 0.82, s * 0.65);
          break;
      }
      ctx.stroke();
    }

    drawFixedClamps(ctx, x, y, r) {
      ctx.save();
      ctx.fillStyle = "#8a94a6";
      ctx.strokeStyle = "#1a202c";
      ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const cx = x + Math.cos(a) * r * 0.92;
        const cy = y + Math.sin(a) * r * 0.92;
        ctx.beginPath();
        ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    drawShockwaves(ctx) {
      ctx.save();
      for (let i = 0; i < this.shockwaves.length; i++) {
        const s = this.shockwaves[i];
        ctx.strokeStyle = s.color;
        ctx.globalAlpha = Math.max(0, s.life * 0.65);
        ctx.lineWidth = 3 * s.life;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    drawParticles(ctx) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawGlassSheen(ctx) {
      const { cx, cy, ringR } = this.board;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 2, 0, Math.PI * 2);
      ctx.clip();

      // Warm sunlight glass sheen sweeping from upper-right desert sun
      const sheen = ctx.createLinearGradient(cx + ringR, cy - ringR, cx - ringR * 0.25, cy + ringR * 0.25);
      sheen.addColorStop(0, "rgba(255, 240, 200, 0.08)");
      sheen.addColorStop(0.34, "rgba(255, 224, 166, 0.02)");
      sheen.addColorStop(0.42, "rgba(255, 224, 166, 0)");
      ctx.fillStyle = sheen;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    window.polariscopeGame = new PolariscopeGame();
  });
})();
