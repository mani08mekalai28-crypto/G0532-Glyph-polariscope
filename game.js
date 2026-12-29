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
      this.history = [];
      this.won = false;
      this.started = false;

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
      this.hintKey = null;
      this.hintTimer = 0;
      this.time = 0;
      this.lastFrame = 0;
      this.particles = [];
      this.shockwaves = [];
      this.dust = [];
      this.winDelayTimer = null;

      this.initDust();
      this.bindDOM();
      this.loadLevel(0, false);
      this.resize();
      this.updateAudioIcon();

      this.lastFrame = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    }

    initDust() {
      this.dust = [];
      for (let i = 0; i < 42; i++) {
        this.dust.push({
          x: Math.random(),
          y: Math.random(),
          r: 0.7 + Math.random() * 1.6,
          vx: (Math.random() - 0.5) * 0.012,
          vy: -0.004 - Math.random() * 0.009,
          a: 0.14 + Math.random() * 0.32,
          phase: Math.random() * Math.PI * 2,
        });
      }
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
      this.elLevel = document.getElementById("hud-level");
      this.elMoves = document.getElementById("hud-moves");
      this.elGlyphs = document.getElementById("hud-glyphs");
      this.elChamberName = document.getElementById("chamber-name");
      this.elChamberSub = document.getElementById("chamber-sub");
      this.elInspectorText = document.getElementById("inspector-text");
      this.elInspectorDot = document.getElementById("inspector-dot");
      this.elUndoBtn = document.getElementById("btn-undo");

      this.elTitleOverlay = document.getElementById("title-overlay");
      this.elLevelsOverlay = document.getElementById("levels-overlay");
      this.elLevelsGrid = document.getElementById("levels-grid");
      this.elWinOverlay = document.getElementById("win-overlay");
      this.elCompleteOverlay = document.getElementById("complete-overlay");

      window.addEventListener("resize", () => this.resize());

      this.canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
      this.canvas.addEventListener("pointerleave", () => {
        this.hoverKey = null;
        this.updateInspector(null);
      });
      this.canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
      this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

      document.getElementById("btn-play").addEventListener("click", () => {
        this.started = true;
        this.elTitleOverlay.classList.add("hidden");
        this.audio.ensureContext();
        this.audio.playClick(1.1);
      });

      document.getElementById("btn-levels").addEventListener("click", () => this.openLevelsModal());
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
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this.started = true;
            this.elTitleOverlay.classList.add("hidden");
            this.audio.ensureContext();
            this.audio.playClick(1.1);
          }
          return;
        }
        const key = e.key.toLowerCase();
        if (key === "r") {
          this.elWinOverlay.classList.add("hidden");
          this.resetLevel();
        } else if (key === "z") {
          this.undo();
        } else if (key === "h") {
          this.triggerHint();
        } else if (key === "m") {
          this.audio.toggleMute();
          this.updateAudioIcon();
        } else if (e.key === "ArrowRight") {
          if (this.currentLevelIdx + 1 < this.levels.length) {
            this.elWinOverlay.classList.add("hidden");
            this.loadLevel(this.currentLevelIdx + 1, true);
          }
        } else if (e.key === "ArrowLeft") {
          if (this.currentLevelIdx > 0) {
            this.elWinOverlay.classList.add("hidden");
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

    loadLevel(idx, playSound = true) {
      if (this.winDelayTimer) {
        clearTimeout(this.winDelayTimer);
        this.winDelayTimer = null;
      }
      this.currentLevelIdx = idx;
      this.level = this.levels[idx];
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
      this.hintKey = null;
      this.hintTimer = 0;
      this.prevLitSet.clear();
      this.prevCrossedCount = 0;
      this.particles = [];
      this.shockwaves = [];

      this.computeLayout();
      this.traceOptics(false);
      this.updateHUD();
      this.updateInspector(null);

      if (playSound) this.audio.playClick(0.85);
    }

    resetLevel() {
      this.loadLevel(this.currentLevelIdx, true);
    }

    undo() {
      if (this.won || this.history.length === 0) return;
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
      if (this.won) return;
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

    openLevelsModal() {
      this.elLevelsGrid.innerHTML = "";
      this.levels.forEach((lv, i) => {
        const stars = this.progress[i] || 0;
        const btn = document.createElement("button");
        btn.className = "level-tile" + (i === this.currentLevelIdx ? " active" : "");
        const roman = lv.name.split(".")[0];
        const shortName = lv.name.split(".").slice(1).join(".").trim();
        let starsHtml = "";
        for (let s = 1; s <= 3; s++) {
          starsHtml += `<span class="${s <= stars ? "lit" : ""}">★</span>`;
        }
        btn.innerHTML = `
          <span class="level-tile-num">${roman}</span>
          <span class="level-tile-name">${shortName}</span>
          <span class="level-tile-stars">${starsHtml}</span>
        `;
        btn.addEventListener("click", () => {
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
      const padTop = 76;
      const padBottom = 64;
      const availW = this.viewW - 60;
      const availH = this.viewH - padTop - padBottom;

      // Fit rectangular grid inside circular polariscope brass bezel
      const diag = Math.hypot(cols, rows);
      const maxRingR = Math.min(availW, availH) * 0.49;
      const cellByCircle = (maxRingR * 2 * 0.78) / diag;
      const cellByBox = Math.min(availW / (cols + 1.1), availH / (rows + 0.9));
      const cell = Math.max(40, Math.min(92, Math.min(cellByCircle, cellByBox)));

      const gridW = cols * cell;
      const gridH = rows * cell;
      const cx = this.viewW * 0.5;
      const cy = padTop + availH * 0.5;
      const ringR = Math.max(Math.hypot(gridW, gridH) * 0.5 + cell * 0.48, Math.min(availW, availH) * 0.42);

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
      if (!this.started || !this.elLevelsOverlay.classList.contains("hidden")) return;
      const hit = this.pickCell(e.clientX, e.clientY);
      this.hoverKey = hit ? hit.key : null;
      const tile = hit ? this.tileMap.get(hit.key) : null;
      this.canvas.style.cursor = isRotatable(tile) && !this.won ? "pointer" : "default";
      this.updateInspector(tile);
    }

    onPointerDown(e) {
      if (!this.started || this.won) return;
      if (!this.elLevelsOverlay.classList.contains("hidden")) return;
      this.audio.ensureContext();
      const hit = this.pickCell(e.clientX, e.clientY);
      if (!hit) return;
      const tile = this.tileMap.get(hit.key);
      if (!isRotatable(tile)) return;

      const reverse = e.button === 2 || e.shiftKey;
      const prevVal = tile.type === "polarizer" ? tile.angle : tile.state;
      this.history.push({ key: hit.key, val: prevVal });

      if (tile.type === "polarizer") {
        tile.angle = normAngle180(tile.angle + (reverse ? -45 : 45));
      } else {
        tile.state = tile.state === 0 ? 1 : 0;
      }

      this.moves += 1;
      if (this.hintKey === hit.key) {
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

      // Check victory
      if (withEffects && !this.won && totalReceivers > 0 && newLitSet.size === totalReceivers) {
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
        this.audio.playVictory();

        this.winDelayTimer = setTimeout(() => {
          this.showWinCard(stars);
        }, 720);
      }
    }

    showWinCard(stars) {
      document.getElementById("win-title").textContent = this.level.name;
      document.getElementById("win-moves").textContent = String(this.moves);
      document.getElementById("win-par").textContent = String(this.level.par);
      const starEls = document.querySelectorAll("#win-stars .star");
      starEls.forEach((el, i) => el.classList.toggle("lit", i < stars));
      const nextBtn = document.getElementById("btn-next");
      nextBtn.textContent = this.currentLevelIdx + 1 < this.levels.length ? "Next Chamber" : "View Mastery";
      this.elWinOverlay.classList.remove("hidden");
    }

    updateHUD() {
      this.elLevel.textContent = `${this.currentLevelIdx + 1} / ${this.levels.length}`;
      this.elMoves.textContent = `${this.moves} / ${this.level.par}`;
      const total = this.tiles.filter((t) => t.type === "receiver").length;
      const lit = Array.from(this.receiverStatus.values()).filter((s) => s.lit).length;
      this.elGlyphs.textContent = `${lit} / ${total}`;
      this.elChamberName.textContent = this.level.name;
      this.elChamberSub.textContent = this.level.subtitle;
      this.elUndoBtn.disabled = this.history.length === 0 || this.won;
    }

    updateInspector(tile) {
      if (!tile) {
        this.elInspectorText.textContent = "Click rotatable optical mounts to turn · Right-click reverses";
        this.elInspectorDot.style.background = "#d4a656";
        this.elInspectorDot.style.boxShadow = "0 0 8px #d4a656";
        return;
      }

      const lockTag = tile.fixed ? " (Fixed)" : "";
      let text = "";
      let dotColor = "#d4a656";

      if (tile.type === "emitter") {
        dotColor = COLORS[tile.color].hex;
        text = `Emitter · ${COLORS[tile.color].label} · ${POL_LABELS[tile.pol]}`;
      } else if (tile.type === "mirror") {
        dotColor = "#cfe6f5";
        text = `Mirror${lockTag} · ${tile.state === 0 ? "Slash (/)" : "Backslash (\\)"}${tile.fixed ? "" : " · Click to flip"}`;
      } else if (tile.type === "splitter") {
        dotColor = "#ff8fb8";
        text = `Beam Splitter${lockTag} · ${tile.state === 0 ? "Slash (/)" : "Backslash (\\)"}${tile.fixed ? "" : " · Transmits & reflects"}`;
      } else if (tile.type === "polarizer") {
        dotColor = "#f2cf83";
        text = `Polarizer Slit${lockTag} · ${tile.angle}°${tile.fixed ? "" : " · Click +45° / Right-click -45°"}`;
      } else if (tile.type === "waveplate") {
        dotColor = "#2ee6d6";
        text = `Mica Waveplate${lockTag} · ${tile.state === 0 ? "+45° CW (↻)" : "-45° CCW (↺)"}${tile.fixed ? "" : " · Click to toggle"}`;
      } else if (tile.type === "filter") {
        dotColor = COLORS[tile.color].hex;
        text = `Dichroic Filter · Tints white beams ${COLORS[tile.color].label}`;
      } else if (tile.type === "pillar") {
        dotColor = "#6e7685";
        text = "Obsidian Pillar · Blocks light rays";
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

      // Dust motes
      for (let i = 0; i < this.dust.length; i++) {
        const d = this.dust[i];
        d.x += d.vx * dt;
        d.y += d.vy * dt;
        if (d.y < -0.02) { d.y = 1.02; d.x = Math.random(); }
        if (d.x < -0.02) d.x = 1.02;
        if (d.x > 1.02) d.x = -0.02;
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

    render() {
      const ctx = this.ctx;
      const { viewW, viewH } = this;
      ctx.clearRect(0, 0, viewW, viewH);

      this.drawBackdrop(ctx, viewW, viewH);
      this.drawPolariscopeRing(ctx);
      this.drawGridSockets(ctx);
      this.drawBeams(ctx);
      this.drawBlockedEffects(ctx);
      this.drawTiles(ctx);
      this.drawShockwaves(ctx);
      this.drawParticles(ctx);
      this.drawGlassSheen(ctx);
    }

    drawBackdrop(ctx, w, h) {
      const { cx, cy, ringR } = this.board;

      // Subtle astrolabe celestial lines outside ring
      ctx.save();
      ctx.strokeStyle = "rgba(212, 166, 86, 0.055)";
      ctx.lineWidth = 1;
      [1.22, 1.48, 1.8].forEach((mult) => {
        ctx.beginPath();
        ctx.arc(cx, cy, ringR * mult, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Faint crosshairs
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(w, cy);
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, h);
      ctx.stroke();

      // Floating optical dust
      for (let i = 0; i < this.dust.length; i++) {
        const d = this.dust[i];
        const flicker = 0.65 + 0.35 * Math.sin(this.time * 1.8 + d.phase);
        ctx.fillStyle = `rgba(242, 224, 178, ${d.a * flicker})`;
        ctx.beginPath();
        ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    drawPolariscopeRing(ctx) {
      const { cx, cy, ringR } = this.board;

      ctx.save();

      // Drop shadow beneath circular housing
      const shadow = ctx.createRadialGradient(cx, cy + 8, ringR * 0.72, cx, cy + 8, ringR * 1.18);
      shadow.addColorStop(0, "rgba(0, 0, 0, 0.75)");
      shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shadow;
      ctx.beginPath();
      ctx.arc(cx, cy + 8, ringR * 1.18, 0, Math.PI * 2);
      ctx.fill();

      // Dark obsidian inner chamber lens floor
      const floorGrad = ctx.createRadialGradient(cx, cy - ringR * 0.15, ringR * 0.08, cx, cy, ringR);
      floorGrad.addColorStop(0, "#141d2b");
      floorGrad.addColorStop(0.68, "#0c121b");
      floorGrad.addColorStop(1, "#06090e");
      ctx.fillStyle = floorGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();

      // Subtle birefringent photoelastic rainbow contour rings inside glass
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 6, 0, Math.PI * 2);
      ctx.clip();

      const litRatio = this.tiles.length
        ? Array.from(this.receiverStatus.values()).filter((s) => s.lit).length /
          Math.max(1, this.tiles.filter((t) => t.type === "receiver").length)
        : 0;
      const fringeAlpha = 0.03 + litRatio * 0.05;
      const hues = ["rgba(46, 230, 214,", "rgba(255, 183, 3,", "rgba(255, 77, 141,"];
      for (let i = 0; i < 3; i++) {
        const rr = ringR * (0.42 + i * 0.22 + Math.sin(this.time * 0.4 + i) * 0.015);
        ctx.strokeStyle = `${hues[i]}${fringeAlpha})`;
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.arc(cx, cy, rr, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // Outer burnished brass bezel ring
      const brassGrad = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR, cy + ringR);
      brassGrad.addColorStop(0, "#f2cf83");
      brassGrad.addColorStop(0.28, "#c29242");
      brassGrad.addColorStop(0.55, "#6b4f21");
      brassGrad.addColorStop(0.8, "#d4a656");
      brassGrad.addColorStop(1, "#8d682b");

      ctx.strokeStyle = brassGrad;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR + 5, 0, Math.PI * 2);
      ctx.stroke();

      // Fine inner gold hairline
      ctx.strokeStyle = "rgba(242, 207, 131, 0.45)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR - 2, 0, Math.PI * 2);
      ctx.stroke();

      // Vernier degree tick marks
      for (let deg = 0; deg < 360; deg += 5) {
        const rad = (deg * Math.PI) / 180;
        const isMajor = deg % 45 === 0;
        const isMed = deg % 15 === 0;
        const rInner = ringR - (isMajor ? 14 : isMed ? 9 : 5);
        const rOuter = ringR - 2;
        ctx.strokeStyle = isMajor ? "rgba(242, 207, 131, 0.65)" : "rgba(212, 166, 86, 0.28)";
        ctx.lineWidth = isMajor ? 1.6 : 1;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * rInner, cy + Math.sin(rad) * rInner);
        ctx.lineTo(cx + Math.cos(rad) * rOuter, cy + Math.sin(rad) * rOuter);
        ctx.stroke();
      }

      // Cardinal degree numerals on brass bezel
      ctx.fillStyle = "rgba(242, 207, 131, 0.68)";
      ctx.font = "600 10px 'Segoe UI', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      [0, 90, 180, 270].forEach((deg) => {
        const rad = (deg * Math.PI) / 180;
        ctx.fillText(`${deg}°`, cx + Math.cos(rad) * (ringR - 26), cy + Math.sin(rad) * (ringR - 26));
      });

      // 8 brass rivets on outer rim
      for (let i = 0; i < 8; i++) {
        const rad = (i * Math.PI) / 4 + Math.PI / 8;
        const rx = cx + Math.cos(rad) * (ringR + 5);
        const ry = cy + Math.sin(rad) * (ringR + 5);
        const rg = ctx.createRadialGradient(rx - 1.5, ry - 1.5, 0.5, rx, ry, 4.2);
        rg.addColorStop(0, "#fff0c4");
        rg.addColorStop(0.6, "#c29242");
        rg.addColorStop(1, "#4e3916");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(rx, ry, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    drawGridSockets(ctx) {
      const { cols, rows, cell, ox, oy } = this.board;
      ctx.save();

      // Subtle guide lines
      ctx.strokeStyle = "rgba(212, 166, 86, 0.08)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= cols; x++) {
        const px = ox + x * cell;
        ctx.beginPath();
        ctx.moveTo(px, oy);
        ctx.lineTo(px, oy + rows * cell);
        ctx.stroke();
      }
      for (let y = 0; y <= rows; y++) {
        const py = oy + y * cell;
        ctx.beginPath();
        ctx.moveTo(ox, py);
        ctx.lineTo(ox + cols * cell, py);
        ctx.stroke();
      }

      // Recessed optical mount sockets
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const p = this.cellCenter(x, y);
          ctx.fillStyle = "rgba(8, 12, 18, 0.45)";
          ctx.strokeStyle = "rgba(212, 166, 86, 0.14)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(p.x, p.y, cell * 0.08, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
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
        const isHover = key === this.hoverKey && isRotatable(tile) && !this.won;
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

        // Hover reticle
        if (isHover) {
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
      const sides = 6;
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i * Math.PI * 2) / sides - Math.PI / 6;
        const px = Math.cos(a) * r * 0.92;
        const py = Math.sin(a) * r * 0.92;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      const grad = ctx.createLinearGradient(-r, -r, r, r);
      grad.addColorStop(0, "#2f3542");
      grad.addColorStop(0.55, "#151922");
      grad.addColorStop(1, "#0b0d12");
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = "rgba(180, 190, 210, 0.25)";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Inner carved diamond
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.42);
      ctx.lineTo(r * 0.34, 0);
      ctx.lineTo(0, r * 0.42);
      ctx.lineTo(-r * 0.34, 0);
      ctx.closePath();
      ctx.strokeStyle = "rgba(212, 166, 86, 0.2)";
      ctx.lineWidth = 1.2;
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

      // Subtle circular mount socket
      ctx.fillStyle = "rgba(18, 24, 34, 0.8)";
      ctx.strokeStyle = tile.fixed ? "rgba(140, 148, 162, 0.45)" : "rgba(212, 166, 86, 0.5)";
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

    drawPolarizer(ctx, x, y, r, tile) {
      ctx.save();
      ctx.translate(x, y);

      // Brass dial ring
      ctx.fillStyle = "rgba(12, 16, 23, 0.88)";
      const ringGrad = ctx.createLinearGradient(-r, -r, r, r);
      ringGrad.addColorStop(0, tile.fixed ? "#9aa3b2" : "#f2cf83");
      ringGrad.addColorStop(0.5, tile.fixed ? "#5d6573" : "#b88735");
      ringGrad.addColorStop(1, tile.fixed ? "#3c434d" : "#6c4f1d");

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

      ctx.strokeStyle = tile.fixed ? "rgba(195, 205, 222, 0.55)" : "rgba(242, 207, 131, 0.62)";
      ctx.lineWidth = 1.6;
      for (let off = -0.6; off <= 0.62; off += 0.24) {
        if (Math.abs(off) < 0.05) continue;
        ctx.beginPath();
        ctx.moveTo(-r * 0.85, off * r);
        ctx.lineTo(r * 0.85, off * r);
        ctx.stroke();
      }

      // Bright center transmission axis slit
      ctx.strokeStyle = tile.fixed ? "#e6eef8" : "#fff1c7";
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.76, 0);
      ctx.lineTo(r * 0.76, 0);
      ctx.stroke();
      ctx.restore();

      // Small degree pill beneath rim
      ctx.fillStyle = "rgba(8, 12, 18, 0.9)";
      ctx.beginPath();
      ctx.roundRect(-14, r * 0.62, 28, 14, 7);
      ctx.fill();
      ctx.fillStyle = tile.fixed ? "#cfd8e3" : "#f2cf83";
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

      // Quartz disc body
      ctx.fillStyle = lit ? pal.glow + "38" : "rgba(12, 16, 24, 0.9)";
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

      const sheen = ctx.createLinearGradient(cx - ringR, cy - ringR, cx + ringR * 0.25, cy + ringR * 0.25);
      sheen.addColorStop(0, "rgba(255, 255, 255, 0.055)");
      sheen.addColorStop(0.32, "rgba(255, 255, 255, 0.015)");
      sheen.addColorStop(0.38, "rgba(255, 255, 255, 0)");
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
