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

// Deterministic PRNG so SVG starfield & organic variations are reproducible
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
  return fallbackColor || "#34d399";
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
      skillSet.push({ name: t, color: "#facc15" });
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

function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y
  };
}

// Build a tapered organic bough polygon + centerline path
function buildTaperedBough(p0, p1, p2, p3, startWidth, endWidth, steps = 16) {
  const leftPts = [];
  const rightPts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = cubicAt(p0, p1, p2, p3, t);
    const dt = 0.01;
    const ptNext = cubicAt(p0, p1, p2, p3, Math.min(1, t + dt));
    const ptPrev = cubicAt(p0, p1, p2, p3, Math.max(0, t - dt));
    const dx = ptNext.x - ptPrev.x;
    const dy = ptNext.y - ptPrev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const halfW = (startWidth * (1 - t) + endWidth * t) / 2;
    leftPts.push(`${(pt.x + nx * halfW).toFixed(1)},${(pt.y + ny * halfW).toFixed(1)}`);
    rightPts.unshift(`${(pt.x - nx * halfW).toFixed(1)},${(pt.y - ny * halfW).toFixed(1)}`);
  }
  return `M ${leftPts.join(" L ")} L ${rightPts.join(" L ")} Z`;
}

function renderSvg(selectedRepos, allRepos) {
  const width = 1240;
  const topPad = 175;
  const bottomPad = 165;
  const rowStep = 64;
  const height = Math.max(880, topPad + bottomPad + selectedRepos.length * rowStep);
  const cx = width / 2;
  const trunkTopY = topPad - 15;
  const trunkBottomY = height - bottomPad + 10;

  const rand = mulberry32(77319);

  // Cosmic starfield (varied sizes & subtle gold/emerald/white tints)
  const stars = [];
  const starColors = ["#f8fafc", "#fef08a", "#a7f3d0", "#bae6fd"];
  for (let i = 0; i < 160; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const r = (0.45 + rand() * 1.5).toFixed(2);
    const opacity = (0.2 + rand() * 0.7).toFixed(2);
    const fill = starColors[i % starColors.length];
    const delay = (rand() * 6).toFixed(2);
    const dur = (3 + rand() * 4.5).toFixed(2);
    const cls = i % 3 === 0 ? ` class="star-twinkle" style="animation-delay:${delay}s;animation-duration:${dur}s"` : "";
    stars.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"${cls}/>`);
  }

  // Organic Yggdrasil roots flaring from the trunk base
  const rootPaths = [];
  const rootConfigs = [
    { dx: -290, dy: 88, c1x: -35, c1y: 48, c2x: -145, c2y: 62, w: 6.5 },
    { dx: 290, dy: 88, c1x: 35, c1y: 48, c2x: 145, c2y: 62, w: 6.5 },
    { dx: -200, dy: 108, c1x: -22, c1y: 55, c2x: -95, c2y: 82, w: 4.5 },
    { dx: 200, dy: 108, c1x: 22, c1y: 55, c2x: 95, c2y: 82, w: 4.5 },
    { dx: -115, dy: 118, c1x: -14, c1y: 60, c2x: -55, c2y: 95, w: 3.2 },
    { dx: 115, dy: 118, c1x: 14, c1y: 60, c2x: 55, c2y: 95, w: 3.2 },
    { dx: -35, dy: 124, c1x: -8, c1y: 60, c2x: -20, c2y: 100, w: 2.2 },
    { dx: 35, dy: 124, c1x: 8, c1y: 60, c2x: 20, c2y: 100, w: 2.2 }
  ];
  for (const rc of rootConfigs) {
    const p0 = { x: cx, y: trunkBottomY - 8 };
    const p1 = { x: cx + rc.c1x, y: trunkBottomY + rc.c1y };
    const p2 = { x: cx + rc.c2x, y: trunkBottomY + rc.c2y };
    const p3 = { x: cx + rc.dx, y: trunkBottomY + rc.dy };
    const poly = buildTaperedBough(p0, p1, p2, p3, rc.w, 0.6, 12);
    rootPaths.push(`<path d="${poly}" fill="url(#sacred-trunk)" opacity="0.68" filter="url(#glow)"/>`);
  }

  // Lush Yggdrasil crown canopy filaments at the top
  const crownPaths = [];
  const crownConfigs = [
    { dx: -270, dy: -82, c1x: -25, c1y: -45, c2x: -130, c2y: -72, w: 4.2, col: "#34d399" },
    { dx: 270, dy: -82, c1x: 25, c1y: -45, c2x: 130, c2y: -72, w: 4.2, col: "#34d399" },
    { dx: -175, dy: -102, c1x: -18, c1y: -50, c2x: -85, c2y: -88, w: 3.4, col: "#fef08a" },
    { dx: 175, dy: -102, c1x: 18, c1y: -50, c2x: 85, c2y: -88, w: 3.4, col: "#fef08a" },
    { dx: -88, dy: -115, c1x: -10, c1y: -55, c2x: -42, c2y: -95, w: 2.6, col: "#38bdf8" },
    { dx: 88, dy: -115, c1x: 10, c1y: -55, c2x: 42, c2y: -95, w: 2.6, col: "#38bdf8" },
    { dx: 0, dy: -122, c1x: -8, c1y: -55, c2x: 8, c2y: -95, w: 3.0, col: "#fef08a" }
  ];
  for (const cc of crownConfigs) {
    const p0 = { x: cx, y: trunkTopY + 12 };
    const p1 = { x: cx + cc.c1x, y: trunkTopY + cc.c1y };
    const p2 = { x: cx + cc.c2x, y: trunkTopY + cc.c2y };
    const p3 = { x: cx + cc.dx, y: trunkTopY + cc.dy };
    const poly = buildTaperedBough(p0, p1, p2, p3, cc.w, 0.5, 12);
    crownPaths.push(`<path d="${poly}" fill="${cc.col}" opacity="0.72" filter="url(#glow)"/>`);
    crownPaths.push(`<circle cx="${p3.x}" cy="${p3.y}" r="2.6" fill="${cc.col}" filter="url(#glow)"/>`);
  }

  // Tapered Sacred Timeline Core + 6 Braided Energy Strands
  const trunkPoly = buildTaperedBough(
    { x: cx, y: trunkBottomY },
    { x: cx - 5, y: trunkBottomY - (trunkBottomY - trunkTopY) * 0.35 },
    { x: cx + 5, y: trunkBottomY - (trunkBottomY - trunkTopY) * 0.7 },
    { x: cx, y: trunkTopY },
    20,
    6,
    24
  );

  const braidedStrands = [];
  const strandDefs = [
    { amp: 13, phase: 0, color: "#fef08a", width: 1.8, opacity: 0.8 },
    { amp: -13, phase: 0.4, color: "#34d399", width: 1.8, opacity: 0.75 },
    { amp: 8, phase: 1.2, color: "#f59e0b", width: 1.4, opacity: 0.7 },
    { amp: -8, phase: 2.1, color: "#38bdf8", width: 1.3, opacity: 0.65 },
    { amp: 5, phase: 3.0, color: "#ffffff", width: 1.1, opacity: 0.6 }
  ];
  const trunkH = trunkBottomY - trunkTopY;
  const segs = 18;
  for (const sd of strandDefs) {
    let d = `M ${cx} ${trunkBottomY}`;
    for (let i = 0; i < segs; i++) {
      const t1 = i / segs;
      const t2 = (i + 1) / segs;
      const tm = (t1 + t2) / 2;
      const taper = 1 - tm * 0.55;
      const y2 = trunkBottomY - t2 * trunkH;
      const ym = trunkBottomY - tm * trunkH;
      const offset = Math.sin(i * 1.15 + sd.phase) * sd.amp * taper;
      d += ` Q ${(cx + offset).toFixed(1)} ${ym.toFixed(1)}, ${cx} ${y2.toFixed(1)}`;
    }
    braidedStrands.push(
      `<path d="${d}" fill="none" stroke="${sd.color}" stroke-width="${sd.width}" opacity="${sd.opacity}" class="trunk-flow"/>`
    );
  }

  // Organic Branches (Repos)
  const branchElements = [];
  const yearMarkers = [];
  let lastYear = null;

  selectedRepos.forEach((repo, idx) => {
    const yBase = trunkBottomY - 46 - idx * rowStep;
    const side = idx % 2 === 0 ? -1 : 1;
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      yearMarkers.push(`
        <g transform="translate(${cx}, ${yBase + 26})">
          <rect x="-24" y="-9.5" width="48" height="19" rx="9.5" fill="#060d1f" stroke="#f59e0b" stroke-opacity="0.7" stroke-width="1.1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#fef08a" font-size="10.5" font-weight="800" letter-spacing="1">${year}</text>
        </g>
      `);
    }

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 2.8);
    const reachX = Math.round(190 + Math.min(70, ageYears * 18) + commitFactor * 60);
    const riseY = Math.round(48 + (rand() * 24));
    const startW = Number((5.2 + Math.min(4.8, Math.log2(repo.commits + 2) * 0.65)).toFixed(2));

    // Tangent upward-sweeping bough (realistic tree geometry)
    const p0 = { x: cx + side * 3, y: yBase };
    const p1 = { x: cx + side * (reachX * 0.18), y: yBase - riseY * 0.55 };
    const p2 = { x: cx + side * (reachX * 0.58), y: yBase - riseY * 1.05 };
    const p3 = { x: cx + side * reachX, y: yBase - riseY * 0.78 };

    const centerlineD = `M ${p0.x} ${p0.y} C ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}, ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`;
    const taperedBoughD = buildTaperedBough(p0, p1, p2, p3, startW, 1.4, 16);

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const branchColor = isFrozen ? "#7dd3fc" : repo.color;
    const drawDelay = (idx * 0.08).toFixed(2);

    // Organic sub-twigs sprouting off the main bough
    const twigSpecs = [
      { t: 0.42, dx: side * 46, dy: -34, w: 2.2 },
      { t: 0.68, dx: side * 52, dy: 24, w: 1.8 },
      { t: 0.80, dx: side * 34, dy: -26, w: 1.5 }
    ];
    const twigs = twigSpecs.map((tw) => {
      const origin = cubicAt(p0, p1, p2, p3, tw.t);
      const end = { x: origin.x + tw.dx, y: origin.y + tw.dy };
      const cp1 = { x: origin.x + tw.dx * 0.45, y: origin.y + tw.dy * 0.15 };
      const cp2 = { x: origin.x + tw.dx * 0.75, y: origin.y + tw.dy * 0.85 };
      const poly = buildTaperedBough(origin, cp1, cp2, end, tw.w, 0.4, 8);
      return { poly, end };
    });

    // Luminous skill/leaf clusters along bough & twigs
    const leafNodes = [];
    repo.skills.slice(0, 4).forEach((skill, sIdx) => {
      const pt =
        sIdx < twigs.length
          ? twigs[sIdx].end
          : cubicAt(p0, p1, p2, p3, 0.55 + sIdx * 0.1);
      const sColor = isFrozen ? "#94a3b8" : skill.color;
      leafNodes.push(`
        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="6" fill="${sColor}" opacity="${isFrozen ? 0.12 : 0.28}" filter="url(#glow)"/>
        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.1" fill="${sColor}" stroke="#030612" stroke-width="1" opacity="${isFrozen ? 0.55 : 0.95}"/>
      `);
    });

    // Editorial dark-glass label card at the bough tip
    const cardW = 248;
    const cardH = 40;
    const gap = 16;
    const cardX = side === 1 ? p3.x + gap : p3.x - gap - cardW;
    const cardY = p3.y - cardH / 2;
    const leaderEndX = side === 1 ? cardX : cardX + cardW;

    const statusText = isFrozen ? "FROZEN" : isActive ? "ACTIVE" : "QUIET";
    const statusColor = isFrozen ? "#7dd3fc" : isActive ? "#34d399" : "#facc15";
    const starsStr = repo.stargazerCount > 0 ? ` · ★${repo.stargazerCount}` : "";
    const subText = `${repo.primaryLang} · ${repo.commits} commits${starsStr}`;

    branchElements.push(`
      <g class="universe-branch">
        <!-- Ambient bough aura -->
        <path d="${centerlineD}" fill="none" stroke="${branchColor}" stroke-width="${(startW + 6).toFixed(1)}" stroke-linecap="round" opacity="${isFrozen ? 0.08 : 0.2}" filter="url(#glow)"/>
        <!-- Sub-twigs -->
        ${twigs.map((tw) => `<path d="${tw.poly}" fill="${branchColor}" opacity="${isFrozen ? 0.28 : 0.65}"/>`).join("\n        ")}
        <!-- Tapered organic bough -->
        <path d="${taperedBoughD}" fill="${branchColor}" opacity="${isFrozen ? 0.38 : isActive ? 0.92 : 0.72}"/>
        <!-- Animated energy filament -->
        <path d="${centerlineD}" fill="none" stroke="${isActive ? "#fef08a" : branchColor}" stroke-width="${isActive ? 1.8 : 1.2}" stroke-linecap="round" class="${isActive ? "energy-pulse" : "draw-branch"}" style="animation-delay:${drawDelay}s" opacity="${isFrozen ? 0.35 : 0.9}"/>
        <!-- Nexus knot where bough meets Sacred Timeline -->
        <circle cx="${p0.x}" cy="${p0.y}" r="5.5" fill="#fef08a" opacity="0.35" filter="url(#glow)"/>
        <polygon points="${p0.x},${p0.y - 4.5} ${p0.x + 4.5},${p0.y} ${p0.x},${p0.y + 4.5} ${p0.x - 4.5},${p0.y}" fill="#fef08a" stroke="#f59e0b" stroke-width="1"/>
        <!-- Skill / leaf clusters -->
        ${leafNodes.join("\n        ")}
        <!-- Terminal Universe Star -->
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="${isActive ? 7.5 : 5.5}" fill="${branchColor}" opacity="${isFrozen ? 0.45 : 0.95}" filter="url(#glow)" class="${isActive ? "nexus-pulse" : ""}"/>
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="2.6" fill="#ffffff" opacity="${isFrozen ? 0.5 : 0.98}"/>
        <!-- Leader line & Label Card -->
        <line x1="${p3.x.toFixed(1)}" y1="${p3.y.toFixed(1)}" x2="${leaderEndX.toFixed(1)}" y2="${p3.y.toFixed(1)}" stroke="${branchColor}" stroke-opacity="0.45" stroke-width="1.1" stroke-dasharray="2 2"/>
        <g transform="translate(${cardX.toFixed(1)}, ${cardY.toFixed(1)})">
          <rect width="${cardW}" height="${cardH}" rx="8" fill="#070e23" fill-opacity="0.88" stroke="${branchColor}" stroke-opacity="${isFrozen ? 0.25 : 0.48}" stroke-width="1"/>
          <circle cx="13" cy="14" r="3.6" fill="${branchColor}"/>
          <text x="23" y="17.5" fill="${isFrozen ? "#94a3b8" : "#f8fafc"}" font-size="12" font-weight="700">${escapeXml(truncate(repo.name, 26))}</text>
          <text x="13" y="32" fill="#94a3b8" font-size="10">${escapeXml(subText)}</text>
          <text x="${cardW - 10}" y="32" text-anchor="end" fill="${statusColor}" font-size="9.5" font-weight="800" letter-spacing="0.6">${statusText}</text>
        </g>
      </g>
    `);
  });

  const activeCount = allRepos.filter((r) => r.status === "active").length;
  const totalCommits = allRepos.reduce((sum, r) => sum + r.commits, 0);
  const totalStars = allRepos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const titleText = escapeXml(config.title || "MULTIVERSE OF CODE");
  const subtitleText = escapeXml(
    `${config.subtitle || "Sacred Timeline & Branching Realities"} · ${allRepos.length} Universes · ${totalCommits.toLocaleString()} Commits · ★${totalStars}`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="${titleText}">
  <defs>
    <radialGradient id="bg-void" cx="50%" cy="46%" r="72%">
      <stop offset="0%" stop-color="#0d1b3e"/>
      <stop offset="52%" stop-color="#060c1f"/>
      <stop offset="100%" stop-color="#02040a"/>
    </radialGradient>
    <radialGradient id="nebula-emerald" cx="50%" cy="26%" r="48%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-gold" cx="50%" cy="76%" r="44%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sacred-trunk" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#d97706"/>
      <stop offset="35%" stop-color="#f59e0b"/>
      <stop offset="68%" stop-color="#fef08a"/>
      <stop offset="100%" stop-color="#34d399"/>
    </linearGradient>
    <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="3.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="trunk-glow" x="-100%" y="-10%" width="300%" height="120%">
      <feGaussianBlur stdDeviation="9" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <style>
      text {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      }
      .draw-branch {
        stroke-dasharray: 560;
        stroke-dashoffset: 560;
        animation: drawBranch 1.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      .energy-pulse {
        stroke-dasharray: 16 28;
        animation: energyFlow 2.6s linear infinite;
      }
      .trunk-flow {
        stroke-dasharray: 24 38;
        animation: energyFlow 3.4s linear infinite;
      }
      .nexus-pulse {
        animation: nexusPulse 2.8s ease-in-out infinite;
      }
      .star-twinkle {
        animation: twinkle 4.2s ease-in-out infinite;
      }
      @keyframes drawBranch {
        to { stroke-dashoffset: 0; }
      }
      @keyframes energyFlow {
        from { stroke-dashoffset: 124; }
        to { stroke-dashoffset: 0; }
      }
      @keyframes nexusPulse {
        0%, 100% { opacity: 0.72; }
        50% { opacity: 1; }
      }
      @keyframes twinkle {
        0%, 100% { opacity: 0.2; }
        50% { opacity: 0.92; }
      }
    </style>
  </defs>

  <!-- Cosmic Void & Nebulae -->
  <rect width="${width}" height="${height}" fill="url(#bg-void)" rx="16"/>
  <ellipse cx="${cx}" cy="${height * 0.28}" rx="500" ry="270" fill="url(#nebula-emerald)"/>
  <ellipse cx="${cx}" cy="${height * 0.74}" rx="460" ry="250" fill="url(#nebula-gold)"/>

  <!-- Starfield -->
  <g>${stars.join("")}</g>

  <!-- Header -->
  <text x="${cx}" y="38" text-anchor="middle" fill="#fef08a" font-size="21" font-weight="800" letter-spacing="4" filter="url(#glow)">${titleText}</text>
  <text x="${cx}" y="58" text-anchor="middle" fill="#94a3b8" font-size="11.5" letter-spacing="0.6">${subtitleText}</text>

  <!-- Yggdrasil Roots & Crown Canopy -->
  <g>${rootPaths.join("\n    ")}</g>
  <g>${crownPaths.join("\n    ")}</g>

  <!-- Sacred Timeline Tapered Trunk & Braided Strands -->
  <path d="${trunkPoly}" fill="url(#sacred-trunk)" opacity="0.28" filter="url(#trunk-glow)"/>
  <path d="${trunkPoly}" fill="url(#sacred-trunk)" opacity="0.92"/>
  ${braidedStrands.join("\n  ")}

  <!-- Branching Universes -->
  ${branchElements.join("\n  ")}

  <!-- Year Markers -->
  ${yearMarkers.join("\n  ")}

  <!-- Footer Legend -->
  <g transform="translate(${cx}, ${height - 24})">
    <circle cx="-265" cy="-4" r="4" fill="#34d399"/>
    <text x="-255" y="0" fill="#cbd5e1" font-size="10.5">Active (${activeCount})</text>
    <circle cx="-155" cy="-4" r="4" fill="#facc15" opacity="0.8"/>
    <text x="-145" y="0" fill="#cbd5e1" font-size="10.5">Quiet</text>
    <circle cx="-68" cy="-4" r="4" fill="#7dd3fc" opacity="0.6"/>
    <text x="-58" y="0" fill="#cbd5e1" font-size="10.5">Frozen (Archived)</text>
    <polygon points="78,-8 82,-4 78,0 74,-4" fill="#fef08a"/>
    <text x="90" y="0" fill="#cbd5e1" font-size="10.5">Nexus (Created)</text>
    <text x="205" y="0" fill="#64748b" font-size="10.5">Showing ${selectedRepos.length} of ${allRepos.length} · Click to explore</text>
  </g>
</svg>
`;
}

function formatDate(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}

function renderReadme(allRepos) {
  const username = config.username || "YOUR_GITHUB_USERNAME";
  const siteUrl =
    config.siteUrl && config.siteUrl.trim()
      ? config.siteUrl.trim()
      : `https://${username}.github.io/`;

  const sortedForTable = [...allRepos].sort(
    (a, b) => b.pushedAtMs - a.pushedAtMs
  );

  const statusBadge = {
    active: "🟢 Active",
    quiet: "🟡 Quiet",
    frozen: "❄️ Frozen"
  };

  const rows = sortedForTable.map((r) => {
    const skills = r.skills
      .slice(0, 4)
      .map((s) => `\`${s.name}\``)
      .join(" ");
    return `| [${r.name}](${r.url}) | ${skills || "—"} | ${r.commits} | ${r.stargazerCount} | ${formatDate(r.pushedAt)} | ${statusBadge[r.status]} |`;
  });

  return `# ${username} — Multiverse of Code

> *Every repository is a branching reality sprouting from the Sacred Timeline.*

<!-- MULTIVERSE:START -->
<div align="center">
  <a href="${siteUrl}">
    <img src="assets/tree.svg" alt="Multiverse of Code — Interactive Sacred Timeline" width="100%" />
  </a>
  <p>
    <strong>Click the tree above to launch the <a href="${siteUrl}">Interactive Multiverse Explorer</a></strong> (zoom, pan, time-travel replay &amp; skill filters).
  </p>
</div>

---

## ✨ What Is This?

Most GitHub profiles are just a static list of pinned cards. **Multiverse of Code** turns your entire repository history into a living **Yggdrasil / Sacred Timeline** — inspired by the branching multiverse aesthetic — that updates itself automatically every day.

Instead of just showing *what* you built, it tells the story of **how your engineering journey grew over time**.

### 🧭 How to Read the Tree

| Visual Element | Meaning |
| :--- | :--- |
| **Golden-Emerald Trunk** | Your chronological **Sacred Timeline** from your earliest roots to today |
| **Branching Boughs** | Individual **repositories ("universes")**, sprouting at their creation date |
| **Bough Length & Thickness** | Project **age** and **commit activity** |
| **Branch Color** | Primary **programming language** |
| **Glowing Leaf Nodes** | **Skills & topics** attached to each project |
| **Pulsing / Steady / Frozen** | **🟢 Active** (recently pushed) · **🟡 Quiet** · **❄️ Frozen** (archived) |

### ⚙️ Two-Layer Architecture

1. **Profile README Layer (\`assets/tree.svg\`)** — A 100% self-contained, CSS-animated SVG (zero external fonts or JS) rendered daily by GitHub Actions so it works natively inside GitHub's README sandbox.
2. **Interactive Explorer (\`docs/\`)** — A full **D3.js** GitHub Pages web app featuring smooth zoom/pan, a **Temporal Loom** time slider that replays your growth from day one, skill/status filters, and a detailed universe inspector.

---

## 🌌 Multiverse Tracker

| Universe (Project) | Skills | Commits | Stars | Last Update | Status |
| :--- | :--- | ---: | ---: | :--- | :--- |
${rows.join("\n")}
<!-- MULTIVERSE:END -->
`;
}

const selected = selectSvgRepos(repos, config.maxSvgBranches ?? 14);
const svg = renderSvg(selected, repos);

fs.mkdirSync("assets", { recursive: true });
fs.writeFileSync("assets/tree.svg", svg, "utf8");

const readme = renderReadme(repos);
fs.writeFileSync("README.md", readme, "utf8");

// Sync data for GitHub Pages interactive site
fs.mkdirSync("docs/data", { recursive: true });
fs.copyFileSync("data/repos.json", "docs/data/repos.json");
fs.copyFileSync("config.json", "docs/data/config.json");

console.log(
  `Rendered assets/tree.svg (${selected.length}/${repos.length} branches), updated README.md, and synced docs/data/.`
);
