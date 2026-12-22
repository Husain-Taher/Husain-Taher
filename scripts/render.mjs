import fs from "node:fs";
import path from "node:path";

const config = JSON.parse(fs.readFileSync("config.json", "utf8"));
const reposPath = path.resolve("data/repos.json");

if (!fs.existsSync(reposPath)) {
  console.error("Missing data/repos.json. Run scripts/fetch.mjs first.");
  process.exit(1);
}

const rawRepos = JSON.parse(fs.readFileSync(reposPath, "utf8"));

const NOW = Date.now();
const DAY_MS = 86_400_000;
const ACTIVE_DAYS = config.activeDaysThreshold ?? 90;
const QUIET_DAYS = config.quietDaysThreshold ?? 365;

function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function truncate(str = "", max = 30) {
  return str.length > max ? `${str.slice(0, max - 1)}…` : str;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getLangColor(langName, fallbackColor) {
  if (langName && config.languageColors?.[langName]) {
    return config.languageColors[langName];
  }
  return fallbackColor || "#a78bfa";
}

function normalizeRepo(repo) {
  const commits = repo.defaultBranchRef?.target?.history?.totalCount ?? 0;
  const languages = (repo.languages?.nodes ?? []).map((l) => ({
    name: l.name,
    color: getLangColor(l.name, l.color)
  }));
  const topics = (repo.repositoryTopics?.nodes ?? [])
    .map((t) => t.topic?.name)
    .filter(Boolean);

  const primaryLang =
    repo.primaryLanguage?.name ?? languages[0]?.name ?? "Code";
  const color = getLangColor(
    primaryLang,
    repo.primaryLanguage?.color ?? languages[0]?.color
  );

  const pushedAtMs = new Date(repo.pushedAt).getTime();
  const createdAtMs = new Date(repo.createdAt).getTime();
  const daysSincePush = Math.max(0, (NOW - pushedAtMs) / DAY_MS);

  let status = "quiet";
  if (repo.isArchived) {
    status = "frozen";
  } else if (daysSincePush <= ACTIVE_DAYS) {
    status = "active";
  } else if (daysSincePush <= QUIET_DAYS) {
    status = "quiet";
  }

  const skillSet = [];
  const seen = new Set();
  for (const l of languages) {
    const key = l.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      skillSet.push({ name: l.name, color: l.color });
    }
  }
  for (const t of topics) {
    const key = t.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      skillSet.push({ name: t, color: "#fde047" });
    }
  }

  return {
    ...repo,
    commits,
    languages,
    topics,
    skills: skillSet,
    primaryLang,
    color,
    status,
    createdAtMs,
    pushedAtMs,
    daysSincePush
  };
}

const repos = rawRepos.map(normalizeRepo);

function selectSvgRepos(allRepos, maxCount) {
  const featured = new Set(config.featuredRepos ?? []);
  const scored = [...allRepos].sort((a, b) => {
    const aFeat = featured.has(a.name) ? 1 : 0;
    const bFeat = featured.has(b.name) ? 1 : 0;
    if (aFeat !== bFeat) return bFeat - aFeat;
    const aScore =
      a.stargazerCount * 5 +
      Math.log2(a.commits + 1) * 4 +
      (a.status === "active" ? 6 : a.status === "quiet" ? 2 : 0);
    const bScore =
      b.stargazerCount * 5 +
      Math.log2(b.commits + 1) * 4 +
      (b.status === "active" ? 6 : b.status === "quiet" ? 2 : 0);
    return bScore - aScore;
  });

  return scored
    .slice(0, maxCount)
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

// Render a miniature procedural spiral galaxy at (gx, gy) colored by the repo's skills
function renderMiniGalaxy(gx, gy, repo, rand) {
  const isFrozen = repo.status === "frozen";
  const isActive = repo.status === "active";
  const primary = isFrozen ? "#7dd3fc" : repo.color;
  const secondary = isFrozen
    ? "#94a3b8"
    : repo.skills[1]?.color || "#fde047";

  const radius = 22 + Math.min(18, Math.log2(repo.commits + 2) * 2.4);
  const tilt = (rand() - 0.5) * 0.6;
  const arms = 2;
  const parts = [];

  // Expanding cosmic nebula halo
  parts.push(
    `<ellipse cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" rx="${(radius * 1.45).toFixed(1)}" ry="${(radius * 0.85).toFixed(1)}" transform="rotate(${(tilt * 45).toFixed(1)} ${gx.toFixed(1)} ${gy.toFixed(1)})" fill="${primary}" opacity="${isFrozen ? 0.1 : 0.2}" filter="url(#galaxy-blur)"/>`
  );
  parts.push(
    `<ellipse cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" rx="${(radius * 0.95).toFixed(1)}" ry="${(radius * 0.55).toFixed(1)}" transform="rotate(${(tilt * 45 + 25).toFixed(1)} ${gx.toFixed(1)} ${gy.toFixed(1)})" fill="${secondary}" opacity="${isFrozen ? 0.08 : 0.18}" filter="url(#galaxy-blur)"/>`
  );

  // Spiral star dust & skill nodes
  const starCount = 34;
  for (let i = 0; i < starCount; i++) {
    const t = i / starCount;
    const armAngle = ((i % arms) / arms) * Math.PI * 2;
    const spin = t * 3.4 + tilt;
    const r = (0.15 + t * 0.85) * radius;
    const jitterR = (rand() - 0.5) * 5;
    const px = gx + Math.cos(armAngle + spin) * (r + jitterR);
    const py = gy + Math.sin(armAngle + spin) * (r + jitterR) * 0.58;
    const dotR = (0.5 + (1 - t) * 1.3).toFixed(2);
    const col = i % 3 === 0 ? secondary : i % 5 === 0 ? "#ffffff" : primary;
    const op = ((1 - t * 0.55) * (isFrozen ? 0.45 : 0.9)).toFixed(2);
    parts.push(
      `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${dotR}" fill="${col}" opacity="${op}"/>`
    );
  }

  // Luminous stellar core
  parts.push(
    `<circle cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="${isActive ? 6.5 : 5}" fill="${primary}" opacity="${isFrozen ? 0.4 : 0.85}" filter="url(#bloom)" class="${isActive ? "core-pulse" : ""}"/>`,
    `<circle cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="2.3" fill="#ffffff" opacity="${isFrozen ? 0.6 : 0.98}"/>`
  );

  return parts.join("\n      ");
}

function renderSvg(selectedRepos, allRepos) {
  const width = 1320;
  const topPad = 195;
  const bottomPad = 185;
  const rowStep = 72;
  const height = Math.max(980, topPad + bottomPad + selectedRepos.length * rowStep);
  const cx = width / 2;
  const trunkTopY = topPad - 15;
  const trunkBottomY = height - bottomPad + 15;
  const trunkH = trunkBottomY - trunkTopY;

  const trunkXAt = (y) => {
    const t = (trunkBottomY - y) / trunkH;
    return cx + Math.sin(t * Math.PI * 1.5) * 16;
  };

  const rand = mulberry32(404991);

  // 1. Deep-space starfield with varying magnitudes & diffraction flares
  const stars = [];
  const starPalette = ["#f8fafc", "#fef9c3", "#a7f3d0", "#bae6fd", "#e9d5ff"];
  for (let i = 0; i < 320; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const r = (0.3 + Math.pow(rand(), 2.4) * 1.7).toFixed(2);
    const opacity = (0.15 + rand() * 0.78).toFixed(2);
    const fill = starPalette[i % starPalette.length];
    const delay = (rand() * 7).toFixed(2);
    const dur = (3 + rand() * 5).toFixed(2);
    const cls = i % 5 === 0 ? ` class="star-twinkle" style="animation-delay:${delay}s;animation-duration:${dur}s"` : "";
    stars.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"${cls}/>`);

    if (i % 37 === 0) {
      const s = 6.5;
      stars.push(
        `<path d="M ${x - s} ${y} L ${x + s} ${y} M ${x} ${y - s} L ${x} ${y + s}" stroke="${fill}" stroke-width="0.65" opacity="0.65"/>`
      );
    }
  }

  // 2. Braided Sacred Timeline plasma filaments (10 fine luminous strands)
  const trunkStrands = [];
  const strandConfigs = [
    { amp: 18, phase: 0.0, color: "#10b981", width: 2.2, op: 0.45 },
    { amp: -18, phase: 0.7, color: "#38bdf8", width: 2.0, op: 0.40 },
    { amp: 13, phase: 1.4, color: "#f59e0b", width: 2.4, op: 0.65 },
    { amp: -13, phase: 2.1, color: "#34d399", width: 1.8, op: 0.65 },
    { amp: 8, phase: 2.9, color: "#fde047", width: 2.0, op: 0.85 },
    { amp: -8, phase: 3.6, color: "#fef08a", width: 1.6, op: 0.85 },
    { amp: 4, phase: 4.3, color: "#ffffff", width: 1.3, op: 0.90 },
    { amp: -4, phase: 5.0, color: "#fffbeb", width: 1.1, op: 0.85 }
  ];
  const segs = 24;
  for (const sc of strandConfigs) {
    let d = `M ${trunkXAt(trunkBottomY).toFixed(1)} ${trunkBottomY}`;
    for (let i = 0; i < segs; i++) {
      const t1 = i / segs;
      const t2 = (i + 1) / segs;
      const tm = (t1 + t2) / 2;
      const taper = 1 - tm * 0.68;
      const y2 = trunkBottomY - t2 * trunkH;
      const ym = trunkBottomY - tm * trunkH;
      const x2 = trunkXAt(y2);
      const xm = trunkXAt(ym) + Math.sin(i * 1.15 + sc.phase) * sc.amp * taper;
      d += ` Q ${xm.toFixed(1)} ${ym.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
    trunkStrands.push(
      `<path d="${d}" fill="none" stroke="${sc.color}" stroke-width="${sc.width}" opacity="${sc.op}" stroke-linecap="round"/>`
    );
  }
  // Animated energy pulse flowing up the Sacred Timeline
  let corePulseD = `M ${trunkXAt(trunkBottomY).toFixed(1)} ${trunkBottomY}`;
  for (let i = 1; i <= segs; i++) {
    const y = trunkBottomY - (i / segs) * trunkH;
    corePulseD += ` L ${trunkXAt(y).toFixed(1)} ${y.toFixed(1)}`;
  }
  trunkStrands.push(
    `<path d="${corePulseD}" fill="none" stroke="#ffffff" stroke-width="2.2" opacity="0.75" class="trunk-flow"/>`
  );

  // 3. Cosmic Roots & Crown Filaments (multi-strand plasma tendrils)
  const rootFilaments = [];
  const rootBase = { x: trunkXAt(trunkBottomY), y: trunkBottomY - 4 };
  for (let i = 0; i < 14; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const spread = 0.25 + (Math.floor(i / 2) / 7) * 0.85;
    const lenX = side * (90 + spread * 240);
    const lenY = 45 + (1 - spread) * 85;
    const endX = rootBase.x + lenX;
    const endY = rootBase.y + lenY;
    const c1x = rootBase.x + lenX * 0.22;
    const c1y = rootBase.y + lenY * 0.65;
    const c2x = rootBase.x + lenX * 0.65;
    const c2y = rootBase.y + lenY * 0.85;
    const col = i % 3 === 0 ? "#34d399" : i % 2 === 0 ? "#f59e0b" : "#fde047";
    rootFilaments.push(
      `<path d="M ${rootBase.x.toFixed(1)} ${rootBase.y} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${(1.8 - spread * 0.9).toFixed(2)}" opacity="0.55" stroke-linecap="round"/>`
    );
  }

  const crownFilaments = [];
  const crownBase = { x: trunkXAt(trunkTopY), y: trunkTopY + 4 };
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const spread = (Math.floor(i / 2) / 8);
    const lenX = side * (30 + spread * 270);
    const lenY = -(60 + (1 - spread) * 75);
    const endX = crownBase.x + lenX;
    const endY = crownBase.y + lenY;
    const c1x = crownBase.x + lenX * 0.18;
    const c1y = crownBase.y + lenY * 0.62;
    const c2x = crownBase.x + lenX * 0.64;
    const c2y = crownBase.y + lenY * 0.88;
    const col = i % 3 === 0 ? "#38bdf8" : i % 2 === 0 ? "#34d399" : "#fef08a";
    crownFilaments.push(
      `<path d="M ${crownBase.x.toFixed(1)} ${crownBase.y} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}" fill="none" stroke="${col}" stroke-width="${(1.7 - spread * 0.7).toFixed(2)}" opacity="0.62" stroke-linecap="round"/>`,
      `<circle cx="${endX.toFixed(1)}" cy="${endY.toFixed(1)}" r="1.8" fill="${col}" opacity="0.8"/>`
    );
  }

  // 4. Repository Branches & Expanding Skill Galaxies
  const branchElements = [];
  const yearMarkers = [];
  let lastYear = null;

  selectedRepos.forEach((repo, idx) => {
    const yBase = trunkBottomY - 52 - idx * rowStep;
    const xBase = trunkXAt(yBase);
    const side = idx % 2 === 0 ? -1 : 1;
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      yearMarkers.push(`
        <g transform="translate(${xBase.toFixed(1)}, ${yBase + 28})">
          <text x="0" y="3.5" text-anchor="middle" fill="#fef08a" font-size="10" font-weight="800" letter-spacing="1.6" class="halo-text">${year}</text>
        </g>
      `);
    }

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 2.8);
    const reachX = Math.round(195 + Math.min(68, ageYears * 18) + commitFactor * 60);
    const riseY = Math.round(54 + rand() * 20);

    const p0 = { x: xBase, y: yBase };
    const p1 = { x: xBase + side * (reachX * 0.22), y: yBase - riseY * 0.56 };
    const p2 = { x: xBase + side * (reachX * 0.58), y: yBase - riseY * 1.05 };
    const p3 = { x: xBase + side * reachX, y: yBase - riseY * 0.78 };

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const primary = isFrozen ? "#7dd3fc" : repo.color;
    const secondary = isFrozen ? "#94a3b8" : repo.skills[1]?.color || "#fde047";
    const drawDelay = (idx * 0.08).toFixed(2);

    // Multi-strand plasma filament bundle (4 intertwined strands per branch)
    const strands = [];
    const strandCount = 4;
    for (let s = 0; s < strandCount; s++) {
      const offset = (s - 1.5) * 3.2;
      const d = `M ${p0.x.toFixed(1)} ${(p0.y + offset * 0.5).toFixed(1)} C ${(p1.x).toFixed(1)} ${(p1.y + offset * 1.4).toFixed(1)}, ${(p2.x).toFixed(1)} ${(p2.y - offset * 1.1).toFixed(1)}, ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`;
      const col = s === 0 ? "#ffffff" : s === 1 ? primary : s === 2 ? secondary : primary;
      const w = s === 0 ? (isActive ? 1.5 : 1.0) : (1.1 + Math.min(1.6, Math.log2(repo.commits + 2) * 0.2));
      const op = isFrozen ? 0.32 : s === 0 ? 0.88 : 0.62;
      const dash = isFrozen ? ` stroke-dasharray="5 4"` : "";
      strands.push(
        `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w.toFixed(2)}" opacity="${op}" stroke-linecap="round"${dash}/>`
      );
    }

    const mainD = `M ${p0.x.toFixed(1)} ${p0.y} C ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}, ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`;
    const activeFlow = isActive
      ? `<path d="${mainD}" fill="none" stroke="#ffffff" stroke-width="1.4" opacity="0.85" class="energy-pulse" style="animation-delay:${drawDelay}s"/>`
      : "";

    // Mini spiral galaxy expanding at p3
    const galaxy = renderMiniGalaxy(p3.x, p3.y, repo, rand);

    // Borderless editorial label (no clunky boxes)
    const labelAnchor = side === 1 ? "start" : "end";
    const labelX = p3.x + side * 34;
    const labelY = p3.y - 4;
    const statusText = isFrozen ? "Frozen" : isActive ? "Active" : "Quiet";
    const statusColor = isFrozen ? "#7dd3fc" : isActive ? "#34d399" : "#fde047";
    const starsStr = repo.stargazerCount > 0 ? ` · ${repo.stargazerCount}★` : "";
    const metaText = `${repo.primaryLang} · ${repo.commits} commits${starsStr} · `;

    branchElements.push(`
      <g class="universe-branch">
        <!-- Wide ambient filament glow -->
        <path d="${mainD}" fill="none" stroke="${primary}" stroke-width="9" opacity="${isFrozen ? 0.06 : 0.16}" filter="url(#bloom)"/>
        ${strands.join("\n        ")}
        ${activeFlow}
        <!-- Nexus ignition point on Sacred Timeline -->
        <circle cx="${p0.x.toFixed(1)}" cy="${p0.y}" r="4.5" fill="#fef08a" opacity="0.5" filter="url(#bloom)"/>
        <circle cx="${p0.x.toFixed(1)}" cy="${p0.y}" r="1.8" fill="#ffffff"/>
        <!-- Expanding Skill Galaxy -->
        ${galaxy}
        <!-- Borderless Editorial Typography -->
        <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${labelAnchor}" fill="${isFrozen ? "#94a3b8" : "#f8fafc"}" font-size="13" font-weight="700" letter-spacing="0.3" class="halo-text">${escapeXml(truncate(repo.name, 28))}</text>
        <text x="${labelX.toFixed(1)}" y="${(labelY + 15).toFixed(1)}" text-anchor="${labelAnchor}" fill="#94a3b8" font-size="10.5" font-weight="500" class="halo-text">${escapeXml(metaText)}<tspan fill="${statusColor}" font-weight="700">${statusText}</tspan></text>
      </g>
    `);
  });

  const activeCount = allRepos.filter((r) => r.status === "active").length;
  const totalCommits = allRepos.reduce((sum, r) => sum + r.commits, 0);
  const totalStars = allRepos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const displayName = config.displayName || config.username || "Taher Husain";
  const titleText = escapeXml(config.title || "MULTIVERSE OF CODE");
  const subtitleText = escapeXml(
    `${displayName} · ${allRepos.length} Universes · ${totalCommits.toLocaleString()} Commits · ${totalStars} Stars`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="${titleText}">
  <defs>
    <radialGradient id="bg-void" cx="50%" cy="46%" r="75%">
      <stop offset="0%" stop-color="#0b1530"/>
      <stop offset="45%" stop-color="#040814"/>
      <stop offset="100%" stop-color="#010206"/>
    </radialGradient>
    <radialGradient id="nebula-emerald" cx="50%" cy="25%" r="50%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-gold" cx="50%" cy="76%" r="46%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-violet" cx="28%" cy="48%" r="42%">
      <stop offset="0%" stop-color="#6366f1" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>
    </radialGradient>
    <!-- Procedural Cosmic Nebula Clouds via feTurbulence -->
    <filter id="cosmic-nebula" x="-10%" y="-10%" width="120%" height="120%">
      <feTurbulence type="fractalNoise" baseFrequency="0.008 0.015" numOctaves="4" seed="11" result="noise"/>
      <feColorMatrix type="matrix" values="
        0.9  0    0.3  0  -0.15
        0    0.8  0.5  0  -0.10
        0.2  0.4  1.4  0   0.05
        0    0    0    0.38 0" in="noise" result="coloredNoise"/>
      <feGaussianBlur in="coloredNoise" stdDeviation="18" result="softCloud"/>
      <feBlend mode="screen" in="SourceGraphic" in2="softCloud"/>
    </filter>
    <filter id="bloom" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="4.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="galaxy-blur" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="7"/>
    </filter>
    <style>
      text {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      }
      .halo-text {
        paint-order: stroke;
        stroke: #020308;
        stroke-width: 4.5px;
        stroke-linejoin: round;
      }
      .energy-pulse {
        stroke-dasharray: 14 34;
        animation: energyFlow 2.6s linear infinite;
      }
      .trunk-flow {
        stroke-dasharray: 26 42;
        animation: energyFlow 3.4s linear infinite;
      }
      .core-pulse {
        animation: corePulse 3s ease-in-out infinite;
      }
      .star-twinkle {
        animation: twinkle 4.5s ease-in-out infinite;
      }
      @keyframes energyFlow {
        from { stroke-dashoffset: 136; }
        to { stroke-dashoffset: 0; }
      }
      @keyframes corePulse {
        0%, 100% { opacity: 0.65; }
        50% { opacity: 1; }
      }
      @keyframes twinkle {
        0%, 100% { opacity: 0.18; }
        50% { opacity: 0.92; }
      }
    </style>
  </defs>

  <!-- Deep Space Void & Procedural Nebula -->
  <rect width="${width}" height="${height}" fill="url(#bg-void)" rx="16"/>
  <g filter="url(#cosmic-nebula)" opacity="0.85">
    <ellipse cx="${cx}" cy="${height * 0.25}" rx="560" ry="300" fill="url(#nebula-emerald)"/>
    <ellipse cx="${cx}" cy="${height * 0.75}" rx="500" ry="270" fill="url(#nebula-gold)"/>
    <ellipse cx="${cx * 0.68}" cy="${height * 0.50}" rx="460" ry="280" fill="url(#nebula-violet)"/>
  </g>

  <!-- Starfield -->
  <g>${stars.join("")}</g>

  <!-- Editorial Header -->
  <text x="${cx}" y="42" text-anchor="middle" fill="#fef9c3" font-size="22" font-weight="800" letter-spacing="5" filter="url(#bloom)">${titleText}</text>
  <text x="${cx}" y="64" text-anchor="middle" fill="#94a3b8" font-size="11.5" letter-spacing="1">${subtitleText}</text>

  <!-- Yggdrasil Roots, Crown & Sacred Timeline Plasma Filaments -->
  <g filter="url(#bloom)">${rootFilaments.join("\n    ")}</g>
  <g filter="url(#bloom)">${crownFilaments.join("\n    ")}</g>
  <g filter="url(#bloom)">${trunkStrands.join("\n    ")}</g>

  <!-- Branching Universes & Skill Galaxies -->
  ${branchElements.join("\n  ")}

  <!-- Year Markers -->
  ${yearMarkers.join("\n  ")}

  <!-- Minimal Legend -->
  <g transform="translate(${cx}, ${height - 26})">
    <circle cx="-250" cy="-4" r="3.5" fill="#34d399"/>
    <text x="-240" y="0" fill="#cbd5e1" font-size="10.5">Active (${activeCount})</text>
    <circle cx="-145" cy="-4" r="3.5" fill="#fde047" opacity="0.85"/>
    <text x="-135" y="0" fill="#cbd5e1" font-size="10.5">Quiet</text>
    <circle cx="-65" cy="-4" r="3.5" fill="#7dd3fc" opacity="0.6"/>
    <text x="-55" y="0" fill="#cbd5e1" font-size="10.5">Frozen</text>
    <text x="15" y="0" fill="#64748b" font-size="10.5">Showing ${selectedRepos.length} of ${allRepos.length} universes · Click to launch 3D explorer</text>
  </g>
</svg>
`;
}

function formatDate(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}

function renderReadme(allRepos) {
  const username = config.username || "Husain-Taher";
  const displayName = config.displayName || username;
  const linkedinUrl =
    config.linkedinUrl || "https://www.linkedin.com/in/taher-husain-b4077028a/";
  const siteUrl =
    config.siteUrl && config.siteUrl.trim()
      ? config.siteUrl.trim()
      : `https://${username.toLowerCase()}.github.io/${username}/`;

  const sortedForTable = [...allRepos].sort(
    (a, b) => b.pushedAtMs - a.pushedAtMs
  );

  const statusLabel = {
    active: "**Active**",
    quiet: "Quiet",
    frozen: "Frozen"
  };

  const rows = sortedForTable.map((r) => {
    const skills = r.skills
      .slice(0, 4)
      .map((s) => `\`${s.name}\``)
      .join(" ");
    return `| [${r.name}](${r.url}) | ${skills || "—"} | ${r.commits} | ${r.stargazerCount} | ${formatDate(r.pushedAt)} | ${statusLabel[r.status]} |`;
  });

  return `# ${displayName} — Multiverse of Code

**Software Engineer & Systems Builder** · [GitHub](https://github.com/${username}) · [LinkedIn](${linkedinUrl}) · [Interactive 3D Multiverse](${siteUrl})

> *Every repository is a branching reality sprouting from the Sacred Timeline.*

<!-- MULTIVERSE:START -->
<div align="center">
  <a href="${siteUrl}">
    <img src="assets/tree.svg" alt="${displayName} — Multiverse of Code" width="100%" />
  </a>
  <p>
    <strong><a href="${siteUrl}">Launch the Interactive 3D Multiverse Explorer</a></strong> — orbit in 3D WebGL, replay timeline growth, and inspect each skill galaxy.
  </p>
</div>

---

## Overview

Traditional GitHub profiles present projects as isolated, static cards that hide how an engineer's craft evolves over time. **Multiverse of Code** transforms an entire repository history into a living, cosmic **Yggdrasil / Sacred Timeline** that regenerates itself daily.

Each repository emerges as a luminous filament branch at its creation date, scaling in reach and intensity with age and commit volume, and expanding into a **skill-colored spiral galaxy** across the universe.

## Visual Grammar

| Tree Element | Engineering Meaning |
| :--- | :--- |
| **Braided Plasma Trunk** | Chronological **Sacred Timeline** from earliest roots to present day |
| **Branching Filaments** | Individual **repositories**, emerging at their creation date |
| **Reach & Density** | Repository **age** and **commit volume** |
| **Expanding Spiral Galaxies** | **Skills, languages, and topics** radiating around each project |
| **Energy State** | **Active** (pulsing) · **Quiet** (steady) · **Frozen** (archived) |

## Architecture

- **Profile README Layer (\`assets/tree.svg\`)** — A 100% self-contained, plugin-free SVG with procedural \`feTurbulence\` cosmic nebulae, braided plasma filaments, and CSS energy animations designed to run natively inside GitHub's README sandbox.
- **Interactive 3D Explorer (\`docs/\`)** — A **Three.js WebGL** application with HDR bloom post-processing, 3D spiral skill galaxies, a **Temporal Loom** time-travel replay slider, skill/status filters, and a universe inspector.
- **Automated Pipeline (\`.github/workflows/update.yml\`)** — Scheduled daily workflow that queries the GitHub GraphQL API, re-renders the SVG and tracker table, and syncs live data to GitHub Pages.

---

## Multiverse Tracker

| Universe (Project) | Skills | Commits | Stars | Last Update | Status |
| :--- | :--- | ---: | ---: | :--- | :--- |
${rows.join("\n")}

---

<div align="center">
  <sub>Maintained automatically by GitHub Actions · Connect with <a href="${linkedinUrl}">${displayName} on LinkedIn</a></sub>
</div>
<!-- MULTIVERSE:END -->
`;
}

const selected = selectSvgRepos(repos, config.maxSvgBranches ?? 14);
const svg = renderSvg(selected, repos);

fs.mkdirSync("assets", { recursive: true });
fs.writeFileSync("assets/tree.svg", svg, "utf8");

const readme = renderReadme(repos);
fs.writeFileSync("README.md", readme, "utf8");

fs.mkdirSync("docs/data", { recursive: true });
fs.copyFileSync("data/repos.json", "docs/data/repos.json");
fs.copyFileSync("config.json", "docs/data/config.json");

console.log(
  `Rendered CGI assets/tree.svg (${selected.length}/${repos.length} branches), updated README.md, and synced docs/data/.`
);
