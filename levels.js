// Handcrafted optical chambers for Glyph Polariscope
// Directions: 0 = Right (+x), 1 = Down (+y), 2 = Left (-x), 3 = Up (-y)
// Mirrors & Splitters: state 0 = '/', state 1 = '\'
// Waveplate: state 0 = +45° (CW), state 1 = -45° (CCW)
// Polarizer: angle in [0, 45, 90, 135]

(function () {
  const LEVELS = [
    // Chamber 1: Clean Two-Node Polariscope Bench (Light Source -> Polarizer -> Transparent Bridge -> Analyzer -> Glyph)
    {
      name: "I. Sandstone Court",
      subtitle: "Align Polarizer (P) and Analyzer (A) across the transparent bridge to 45°.",
      cols: 6,
      rows: 3,
      par: 3,
      maxMoves: 8,
      showSystemLabels: true,
      bridgeSpan: { y: 1, x1: 2, x2: 4 },
      tiles: [
        { type: "pillar", x: 1, y: 0 },
        { type: "pillar", x: 4, y: 0 },
        { type: "emitter", x: 0, y: 1, dir: 0, color: "white", pol: "unpol", role: "source" },
        { type: "polarizer", x: 2, y: 1, angle: 0, solution: 45, role: "polarizer" },
        { type: "polarizer", x: 4, y: 1, angle: 135, solution: 45, role: "analyzer" },
        { type: "receiver", x: 5, y: 1, color: "white", pol: 45, glyph: 0 },
        { type: "pillar", x: 1, y: 2 },
        { type: "pillar", x: 4, y: 2 },
      ],
    },

    // Chamber 2: Multiple Polariscope Nodes & Twin Transparent Bridges
    {
      name: "II. Twin Bridges",
      subtitle: "Align both Polarizer/Analyzer pairs across the twin transparent bridges.",
      cols: 7,
      rows: 5,
      par: 5,
      maxMoves: 10,
      showSystemLabels: true,
      bridgeSpans: [
        { y: 1, x1: 2, x2: 4 },
        { y: 3, x1: 2, x2: 4 },
      ],
      tiles: [
        { type: "emitter", x: 0, y: 1, dir: 0, color: "amber", pol: "unpol", role: "source" },
        { type: "splitter", x: 1, y: 1, state: 1, fixed: true },
        { type: "mirror", x: 1, y: 3, state: 1, fixed: true },

        // Upper bridge: P1 (2,1) -> Bridge 1 -> A1 (4,1) -> Receiver (6,1) @ 45°
        { type: "polarizer", x: 2, y: 1, angle: 0, solution: 45, role: "polarizer" },
        { type: "polarizer", x: 4, y: 1, angle: 90, solution: 45, role: "analyzer" },
        { type: "receiver", x: 6, y: 1, color: "amber", pol: 45, glyph: 1 },

        // Lower bridge: P2 (2,3) -> Bridge 2 -> A2 (4,3) -> Receiver (6,3) @ 90°
        { type: "polarizer", x: 2, y: 3, angle: 45, solution: 90, role: "polarizer" },
        { type: "polarizer", x: 4, y: 3, angle: 0, solution: 90, role: "analyzer" },
        { type: "receiver", x: 6, y: 3, color: "amber", pol: 90, glyph: 2 },

        // Sandstone monolith pillars framing the twin bridges
        { type: "pillar", x: 3, y: 0 },
        { type: "pillar", x: 5, y: 2 },
        { type: "pillar", x: 3, y: 4 },
      ],
    },

    // Chamber 3: Mirrors + Waveplate (lossless phase rotation)
    {
      name: "III. Mica Shift",
      subtitle: "Use the waveplate to twist cyan light around the sandstone pillars.",
      cols: 6,
      rows: 5,
      par: 3,
      maxMoves: 8,
      tiles: [
        { type: "emitter", x: 0, y: 1, dir: 0, color: "cyan", pol: 90 },
        { type: "pillar", x: 3, y: 1 },
        { type: "pillar", x: 1, y: 3 },
        { type: "mirror", x: 2, y: 1, state: 0, solution: 1 }, // -> Down
        { type: "waveplate", x: 2, y: 2, state: 1, solution: 0 }, // 90 + 45 = 135
        { type: "mirror", x: 2, y: 3, state: 0, solution: 1 }, // \ (Down -> Right)
        { type: "receiver", x: 5, y: 3, color: "cyan", pol: 135, glyph: 2 },
      ],
    },

    // Chamber 4: Introduces Beam Splitter & Dichroic Filter
    {
      name: "IV. The Prism Fork",
      subtitle: "Split one white ray into an unpolarized glyph and an amber glyph.",
      cols: 7,
      rows: 5,
      par: 4,
      maxMoves: 9,
      tiles: [
        { type: "emitter", x: 0, y: 2, dir: 0, color: "white", pol: "unpol" },
        { type: "splitter", x: 2, y: 2, state: 0, solution: 1 }, // straight + Down
        { type: "polarizer", x: 4, y: 2, angle: 90, solution: 0 },
        { type: "receiver", x: 6, y: 2, color: "white", pol: 0, glyph: 0 },
        { type: "mirror", x: 2, y: 4, state: 0, solution: 1 }, // \ (Down -> Right)
        { type: "filter", x: 4, y: 4, color: "amber" },
        { type: "polarizer", x: 5, y: 4, angle: 90, fixed: true },
        { type: "receiver", x: 6, y: 4, color: "amber", pol: 90, glyph: 3 },
        { type: "pillar", x: 4, y: 0 },
      ],
    },

    // Chamber 5: Crossing amber & cyan beams
    {
      name: "V. Chromatic Weave",
      subtitle: "Two emitters share the center chamber—route each to its etched twin.",
      cols: 7,
      rows: 5,
      par: 5,
      maxMoves: 10,
      tiles: [
        { type: "emitter", x: 0, y: 1, dir: 0, color: "amber", pol: 45 },
        { type: "emitter", x: 3, y: 4, dir: 3, color: "cyan", pol: 0 },
        { type: "splitter", x: 3, y: 1, state: 1, solution: 0 }, // / : Amber straight Right, Cyan straight Up
        { type: "mirror", x: 5, y: 1, state: 0, solution: 1 }, // \ : Amber Down
        { type: "waveplate", x: 5, y: 2, state: 1, solution: 0 }, // 45 + 45 = 90
        { type: "receiver", x: 5, y: 4, color: "amber", pol: 90, glyph: 1 },
        { type: "mirror", x: 3, y: 0, state: 1, fixed: true }, // \ : Up -> Left
        { type: "polarizer", x: 1, y: 0, angle: 90, solution: 0 },
        { type: "receiver", x: 0, y: 0, color: "cyan", pol: 0, glyph: 2 },
        { type: "pillar", x: 1, y: 3 },
        { type: "pillar", x: 6, y: 3 },
      ],
    },

    // Chamber 6: Labyrinth with multiple waveplates & crossed analyzer
    {
      name: "VI. Quarter-Turn Vault",
      subtitle: "Guide three polarized branches across the sandstone monoliths.",
      cols: 8,
      rows: 5,
      par: 7,
      maxMoves: 13,
      tiles: [
        { type: "emitter", x: 0, y: 2, dir: 0, color: "magenta", pol: 0 },
        { type: "splitter", x: 2, y: 2, state: 1, solution: 0 }, // / : straight Right + Up
        { type: "mirror", x: 2, y: 0, state: 1, solution: 0 }, // / : Up -> Right
        { type: "waveplate", x: 4, y: 0, state: 1, solution: 0 }, // 0 + 45 = 45
        { type: "receiver", x: 7, y: 0, color: "magenta", pol: 45, glyph: 3 },

        { type: "splitter", x: 4, y: 2, state: 0, solution: 1 }, // \ : straight Right + Down
        { type: "polarizer", x: 6, y: 2, angle: 90, solution: 45 }, // 0->45
        { type: "polarizer", x: 7, y: 2, angle: 90, fixed: true }, // 45->90? Receiver at edge -> use row shift
        // Let's cleanly put receiver at (7,4) and (7,2) via mirror
        { type: "mirror", x: 4, y: 4, state: 0, solution: 1 }, // \ : Down -> Right
        { type: "waveplate", x: 5, y: 4, state: 0, solution: 1 }, // 0 - 45 = 135
        { type: "receiver", x: 7, y: 4, color: "magenta", pol: 135, glyph: 0 },
        { type: "pillar", x: 6, y: 1 },
        { type: "pillar", x: 1, y: 4 },
      ],
    },

    // Chamber 7: Dichroic tri-split symmetry
    {
      name: "VII. Dichroic Triad",
      subtitle: "One pure white lamp awakens amber, cyan, and magenta glyphs.",
      cols: 8,
      rows: 6,
      par: 9,
      maxMoves: 16,
      tiles: [
        { type: "emitter", x: 0, y: 2, dir: 0, color: "white", pol: "unpol" },
        { type: "splitter", x: 2, y: 2, state: 1, solution: 0 }, // / : Right + Up
        { type: "mirror", x: 2, y: 0, state: 1, solution: 0 }, // / : Up -> Right
        { type: "filter", x: 4, y: 0, color: "cyan" },
        { type: "polarizer", x: 6, y: 0, angle: 90, solution: 0 },
        { type: "receiver", x: 7, y: 0, color: "cyan", pol: 0, glyph: 2 },

        { type: "splitter", x: 4, y: 2, state: 0, solution: 1 }, // \ : Right + Down
        { type: "filter", x: 5, y: 2, color: "amber" },
        { type: "polarizer", x: 6, y: 2, angle: 0, solution: 45 },
        { type: "receiver", x: 7, y: 2, color: "amber", pol: 45, glyph: 1 },

        { type: "mirror", x: 4, y: 4, state: 0, solution: 1 }, // \ : Down -> Right
        { type: "filter", x: 5, y: 4, color: "magenta" },
        { type: "polarizer", x: 6, y: 4, angle: 45, solution: 135 },
        { type: "receiver", x: 7, y: 4, color: "magenta", pol: 135, glyph: 3 },

        { type: "pillar", x: 1, y: 5 },
        { type: "pillar", x: 6, y: 5 },
      ],
    },

    // Chamber 8: The Grand Polariscope Finale
    {
      name: "VIII. Grand Polariscope",
      subtitle: "Four ancient glyphs resonate together in the master ring.",
      cols: 8,
      rows: 6,
      par: 8,
      maxMoves: 14,
      tiles: [
        { type: "emitter", x: 0, y: 2, dir: 0, color: "white", pol: "unpol" },
        { type: "emitter", x: 0, y: 4, dir: 0, color: "cyan", pol: 0 },

        // Upper white split -> Amber (top right) + Magenta (upper-mid right)
        { type: "splitter", x: 2, y: 2, state: 1, solution: 0 }, // / : Right + Up
        { type: "mirror", x: 2, y: 0, state: 1, solution: 0 }, // / : Up -> Right
        { type: "filter", x: 4, y: 0, color: "amber" },
        { type: "polarizer", x: 5, y: 0, angle: 90, solution: 45 },
        { type: "polarizer", x: 6, y: 0, angle: 90, fixed: true },
        { type: "receiver", x: 7, y: 0, color: "amber", pol: 90, glyph: 1 },

        { type: "filter", x: 4, y: 2, color: "magenta" },
        { type: "polarizer", x: 5, y: 2, angle: 0, solution: 135 },
        { type: "receiver", x: 7, y: 2, color: "magenta", pol: 135, glyph: 3 },

        // Lower cyan split -> Cyan 45° (row 4) + Cyan 135° (row 5)
        { type: "splitter", x: 3, y: 4, state: 0, solution: 1 }, // \ : Right + Down
        { type: "waveplate", x: 5, y: 4, state: 1, solution: 0 }, // 0 + 45 = 45
        { type: "receiver", x: 7, y: 4, color: "cyan", pol: 45, glyph: 2 },

        { type: "mirror", x: 3, y: 5, state: 0, solution: 1 }, // \ : Down -> Right
        { type: "waveplate", x: 5, y: 5, state: 0, solution: 1 }, // 0 - 45 = 135
        { type: "receiver", x: 7, y: 5, color: "cyan", pol: 135, glyph: 0 },

        { type: "pillar", x: 1, y: 0 },
        { type: "pillar", x: 6, y: 3 },
      ],
    },
  ];

  // Fix Level 6 receiver 2 pol to match the two polarizers (0 -> 45 -> 90)
  // Wait: (7,2) didn't have a receiver in the draft above—let's make it crisp!
  LEVELS[5].tiles = [
    { type: "emitter", x: 0, y: 2, dir: 0, color: "magenta", pol: 0 },
    { type: "splitter", x: 2, y: 2, state: 1, solution: 0 }, // / : straight Right + Up
    { type: "mirror", x: 2, y: 0, state: 1, solution: 0 }, // / : Up -> Right
    { type: "waveplate", x: 4, y: 0, state: 1, solution: 0 }, // 0 + 45 = 45
    { type: "receiver", x: 7, y: 0, color: "magenta", pol: 45, glyph: 3 },

    { type: "splitter", x: 4, y: 2, state: 0, solution: 1 }, // \ : straight Right + Down
    { type: "polarizer", x: 5, y: 2, angle: 90, solution: 45 }, // 0 -> 45
    { type: "polarizer", x: 6, y: 2, angle: 90, fixed: true }, // 45 -> 90
    { type: "receiver", x: 7, y: 2, color: "magenta", pol: 90, glyph: 1 },

    { type: "mirror", x: 4, y: 4, state: 0, solution: 1 }, // \ : Down -> Right
    { type: "waveplate", x: 5, y: 4, state: 0, solution: 1 }, // 0 - 45 = 135
    { type: "receiver", x: 7, y: 4, color: "magenta", pol: 135, glyph: 0 },
    { type: "pillar", x: 6, y: 1 },
    { type: "pillar", x: 1, y: 4 },
  ];

  // Ensure Level 5's fixed mirror at (3,0) reflects Cyan going Up (3) -> Left (2)
  // For state 1 (\): 3 (Up) -> 2 (Left)! Yes! Let's also check Amber hitting (3,1) splitter /:
  // Amber enters Right (0) -> straight Right (0) AND reflects Up (3) into (3,0) -> Left (2) into Cyan's receiver!
  // Wait, does (3,1) Amber leak interfere with Cyan receiver? No, receivers only check if ANY valid beam satisfies them!
  // Let's double check with our Node verification script!

  window.POLARISCOPE_LEVELS = LEVELS;
})();
