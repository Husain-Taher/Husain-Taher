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

function truncate(str = "", max = 28) {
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

function buildTaperedBough(p0, p1, p2, p3, startWidth, endWidth, steps = 16) {
  const leftPts = [];
  const rightPts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = cubicAt(p0, p1, p2, p3, t);
    const ptNext = cubicAt(p0, p1, p2, p3, Math.min(1, t + 0.01));
    const ptPrev = cubicAt(p0, p1, p2, p3, Math.max(0, t - 0.01));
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

// Recursive botanical twig generator for realistic tree-like canopy
function generateRecursiveTwigs(origin, angleRad, length, width, depth, rand, color, isFrozen) {
  const elements = [];
  if (depth <= 0 || length < 12) return elements;

  const end = {
    x: origin.x + Math.cos(angleRad) * length,
    y: origin.y + Math.sin(angleRad) * length
  };
  const midAngle = angleRad + (rand() - 0.5) * 0.25;
  const cp1 = {
    x: origin.x + Math.cos(midAngle) * (length * 0.38),
    y: origin.y + Math.sin(midAngle) * (length * 0.38)
  };
  const cp2 = {
    x: origin.x + Math.cos(angleRad) * (length * 0.72),
    y: origin.y + Math.sin(angleRad) * (length * 0.72)
  };

  const poly = buildTaperedBough(origin, cp1, cp2, end, width, width * 0.35, 8);
  elements.push(
    `<path d="${poly}" fill="${color}" opacity="${isFrozen ? 0.32 : (0.55 + depth * 0.14).toFixed(2)}"/>`
  );

  if (depth === 1) {
    // Glowing cosmic leaf cluster at terminal twigs
    elements.push(
      `<circle cx="${end.x.toFixed(1)}" cy="${end.y.toFixed(1)}" r="4.5" fill="${color}" opacity="${isFrozen ? 0.12 : 0.28}" filter="url(#glow)"/>`,
      `<circle cx="${end.x.toFixed(1)}" cy="${end.y.toFixed(1)}" r="1.7" fill="#ffffff" opacity="${isFrozen ? 0.45 : 0.85}"/>`
    );
  }

  const spread = 0.42 + rand() * 0.22;
  elements.push(
    ...generateRecursiveTwigs(end, angleRad - spread, length * 0.66, width * 0.58, depth - 1, rand, color, isFrozen),
    ...generateRecursiveTwigs(end, angleRad + spread * 0.85, length * 0.62, width * 0.54, depth - 1, rand, color, isFrozen)
  );
  return elements;
}

function renderSvg(selectedRepos, allRepos) {
  const width = 1280;
  const topPad = 185;
  const bottomPad = 180;
  const rowStep = 66;
  const height = Math.max(920, topPad + bottomPad + selectedRepos.length * rowStep);
  const cx = width / 2;
  const trunkTopY = topPad - 10;
  const trunkBottomY = height - bottomPad + 10;
  const trunkH = trunkBottomY - trunkTopY;

  // Natural organic S-curve for the Sacred Timeline trunk
  const trunkXAt = (y) => {
    const t = (trunkBottomY - y) / trunkH;
    return cx + Math.sin(t * Math.PI * 1.6) * 14;
  };

  const rand = mulberry32(918273);

  // Realistic deep-universe starfield + 4-point star flares
  const stars = [];
  const starColors = ["#f8fafc", "#fef08a", "#a7f3d0", "#bae6fd", "#fde68a"];
  for (let i = 0; i < 220; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const r = (0.35 + Math.pow(rand(), 2) * 1.6).toFixed(2);
    const opacity = (0.18 + rand() * 0.72).toFixed(2);
    const fill = starColors[i % starColors.length];
    const delay = (rand() * 6).toFixed(2);
    const dur = (3 + rand() * 4.5).toFixed(2);
    const cls = i % 4 === 0 ? ` class="star-twinkle" style="animation-delay:${delay}s;animation-duration:${dur}s"` : "";
    stars.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"${cls}/>`);

    // Add subtle diffraction spikes on a few brightest stars
    if (i % 29 === 0) {
      const s = 5.5;
      stars.push(
        `<path d="M ${x - s} ${y} L ${x + s} ${y} M ${x} ${y - s} L ${x} ${y + s}" stroke="${fill}" stroke-width="0.7" opacity="0.55"/>`
      );
    }
  }

  // Recursive botanical roots at the trunk base
  const rootElements = [];
  const rootBase = { x: trunkXAt(trunkBottomY), y: trunkBottomY - 6 };
  const rootAngles = [
    Math.PI * 0.88,
    Math.PI * 0.76,
    Math.PI * 0.62,
    Math.PI * 0.38,
    Math.PI * 0.24,
    Math.PI * 0.12
  ];
  rootAngles.forEach((ang, idx) => {
    const len = 95 + (idx % 2 === 0 ? 45 : 20);
    const w = idx === 0 || idx === 5 ? 6.5 : 4.8;
    rootElements.push(
      ...generateRecursiveTwigs(rootBase, ang, len, w, 3, rand, "#f59e0b", false)
    );
  });

  // Lush recursive Yggdrasil crown canopy at the top
  const crownElements = [];
  const crownBase = { x: trunkXAt(trunkTopY), y: trunkTopY + 8 };
  const crownSpecs = [
    { ang: -Math.PI * 0.84, len: 105, w: 4.5, col: "#34d399" },
    { ang: -Math.PI * 0.68, len: 115, w: 4.2, col: "#fef08a" },
    { ang: -Math.PI * 0.50, len: 110, w: 4.6, col: "#fef08a" },
    { ang: -Math.PI * 0.32, len: 115, w: 4.2, col: "#38bdf8" },
    { ang: -Math.PI * 0.16, len: 105, w: 4.5, col: "#34d399" }
  ];
  crownSpecs.forEach((cs) => {
    crownElements.push(
      ...generateRecursiveTwigs(crownBase, cs.ang, cs.len, cs.w, 3, rand, cs.col, false)
    );
  });

  // Tapered organic Sacred Timeline trunk polygon + braided energy veins
  const leftTrunk = [];
  const rightTrunk = [];
  const trunkSteps = 32;
  for (let i = 0; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    const y = trunkBottomY - t * trunkH;
    const x = trunkXAt(y);
    const halfW = (28 * (1 - t * 0.72)) / 2;
    leftTrunk.push(`${(x - halfW).toFixed(1)},${y.toFixed(1)}`);
    rightTrunk.unshift(`${(x + halfW).toFixed(1)},${y.toFixed(1)}`);
  }
  const trunkPoly = `M ${leftTrunk.join(" L ")} L ${rightTrunk.join(" L ")} Z`;

  const braidedStrands = [];
  const strandDefs = [
    { amp: 14, phase: 0, color: "#fef08a", width: 2.0, opacity: 0.85 },
    { amp: -14, phase: 0.5, color: "#34d399", width: 1.9, opacity: 0.8 },
    { amp: 9, phase: 1.4, color: "#f59e0b", width: 1.5, opacity: 0.72 },
    { amp: -9, phase: 2.2, color: "#38bdf8", width: 1.4, opacity: 0.68 },
    { amp: 5, phase: 3.1, color: "#ffffff", width: 1.1, opacity: 0.62 }
  ];
  const segs = 20;
  for (const sd of strandDefs) {
    let d = `M ${trunkXAt(trunkBottomY).toFixed(1)} ${trunkBottomY}`;
    for (let i = 0; i < segs; i++) {
      const t1 = i / segs;
      const t2 = (i + 1) / segs;
      const tm = (t1 + t2) / 2;
      const taper = 1 - tm * 0.62;
      const y2 = trunkBottomY - t2 * trunkH;
      const ym = trunkBottomY - tm * trunkH;
      const x2 = trunkXAt(y2);
      const xm = trunkXAt(ym) + Math.sin(i * 1.2 + sd.phase) * sd.amp * taper;
      d += ` Q ${xm.toFixed(1)} ${ym.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
    braidedStrands.push(
      `<path d="${d}" fill="none" stroke="${sd.color}" stroke-width="${sd.width}" opacity="${sd.opacity}" class="trunk-flow"/>`
    );
  }

  // Repository Boughs
  const branchElements = [];
  const yearMarkers = [];
  let lastYear = null;

  selectedRepos.forEach((repo, idx) => {
    const yBase = trunkBottomY - 48 - idx * rowStep;
    const xBase = trunkXAt(yBase);
    const side = idx % 2 === 0 ? -1 : 1;
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      yearMarkers.push(`
        <g transform="translate(${xBase.toFixed(1)}, ${yBase + 28})">
          <rect x="-24" y="-9.5" width="48" height="19" rx="9.5" fill="#050b1c" stroke="#f59e0b" stroke-opacity="0.75" stroke-width="1.1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#fef08a" font-size="10.5" font-weight="800" letter-spacing="1">${year}</text>
        </g>
      `);
    }

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 2.8);
    const reachX = Math.round(185 + Math.min(68, ageYears * 18) + commitFactor * 58);
    const riseY = Math.round(52 + rand() * 22);
    const startW = Number((6.2 + Math.min(5.2, Math.log2(repo.commits + 2) * 0.7)).toFixed(2));

    const p0 = { x: xBase + side * 4, y: yBase };
    const p1 = { x: xBase + side * (reachX * 0.2), y: yBase - riseY * 0.58 };
    const p2 = { x: xBase + side * (reachX * 0.58), y: yBase - riseY * 1.06 };
    const p3 = { x: xBase + side * reachX, y: yBase - riseY * 0.78 };

    const centerlineD = `M ${p0.x.toFixed(1)} ${p0.y} C ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}, ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`;
    const taperedBoughD = buildTaperedBough(p0, p1, p2, p3, startW, 1.5, 16);

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const branchColor = isFrozen ? "#7dd3fc" : repo.color;
    const drawDelay = (idx * 0.08).toFixed(2);

    // Recursive botanical sub-branches sprouting along the bough
    const subBranchElements = [];
    const forkPoints = [
      { t: 0.42, angOffset: -0.58, len: 52, w: startW * 0.42 },
      { t: 0.68, angOffset: 0.48, len: 46, w: startW * 0.34 }
    ];
    forkPoints.forEach((fp) => {
      const origin = cubicAt(p0, p1, p2, p3, fp.t);
      const baseAngle = side === 1 ? -0.35 : Math.PI + 0.35;
      const angle = baseAngle + side * fp.angOffset;
      subBranchElements.push(
        ...generateRecursiveTwigs(origin, angle, fp.len, fp.w, 2, rand, branchColor, isFrozen)
      );
    });

    // Skill / topic cosmic nodes along main bough
    const skillNodes = repo.skills.slice(0, 4).map((skill, sIdx) => {
      const pt = cubicAt(p0, p1, p2, p3, 0.28 + sIdx * 0.18);
      const sColor = isFrozen ? "#94a3b8" : skill.color;
      return `
        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="5.5" fill="${sColor}" opacity="${isFrozen ? 0.12 : 0.28}" filter="url(#glow)"/>
        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="2.8" fill="${sColor}" stroke="#02040a" stroke-width="1"/>
      `;
    });

    // Clean editorial label card
    const cardW = 252;
    const cardH = 42;
    const gap = 18;
    const cardX = side === 1 ? p3.x + gap : p3.x - gap - cardW;
    const cardY = p3.y - cardH / 2;
    const leaderEndX = side === 1 ? cardX : cardX + cardW;

    const statusText = isFrozen ? "FROZEN" : isActive ? "ACTIVE" : "QUIET";
    const statusColor = isFrozen ? "#7dd3fc" : isActive ? "#34d399" : "#facc15";
    const starsStr = repo.stargazerCount > 0 ? ` · ${repo.stargazerCount} stars` : "";
    const subText = `${repo.primaryLang} · ${repo.commits} commits${starsStr}`;

    branchElements.push(`
      <g class="universe-branch">
        <path d="${centerlineD}" fill="none" stroke="${branchColor}" stroke-width="${(startW + 7).toFixed(1)}" stroke-linecap="round" opacity="${isFrozen ? 0.08 : 0.22}" filter="url(#glow)"/>
        ${subBranchElements.join("\n        ")}
        <path d="${taperedBoughD}" fill="${branchColor}" opacity="${isFrozen ? 0.4 : isActive ? 0.94 : 0.74}"/>
        <path d="${centerlineD}" fill="none" stroke="${isActive ? "#fef08a" : branchColor}" stroke-width="${isActive ? 1.8 : 1.1}" stroke-linecap="round" class="${isActive ? "energy-pulse" : "draw-branch"}" style="animation-delay:${drawDelay}s" opacity="${isFrozen ? 0.35 : 0.9}"/>
        <circle cx="${p0.x.toFixed(1)}" cy="${p0.y}" r="5.5" fill="#fef08a" opacity="0.35" filter="url(#glow)"/>
        <polygon points="${p0.x.toFixed(1)},${p0.y - 4.5} ${(p0.x + 4.5).toFixed(1)},${p0.y} ${p0.x.toFixed(1)},${p0.y + 4.5} ${(p0.x - 4.5).toFixed(1)},${p0.y}" fill="#fef08a" stroke="#f59e0b" stroke-width="1"/>
        ${skillNodes.join("\n        ")}
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="${isActive ? 7.5 : 5.5}" fill="${branchColor}" opacity="${isFrozen ? 0.45 : 0.95}" filter="url(#glow)" class="${isActive ? "nexus-pulse" : ""}"/>
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="2.6" fill="#ffffff" opacity="${isFrozen ? 0.5 : 0.98}"/>
        <line x1="${p3.x.toFixed(1)}" y1="${p3.y.toFixed(1)}" x2="${leaderEndX.toFixed(1)}" y2="${p3.y.toFixed(1)}" stroke="${branchColor}" stroke-opacity="0.48" stroke-width="1.1" stroke-dasharray="2 2"/>
        <g transform="translate(${cardX.toFixed(1)}, ${cardY.toFixed(1)})">
          <rect width="${cardW}" height="${cardH}" rx="8" fill="#050b1c" fill-opacity="0.9" stroke="${branchColor}" stroke-opacity="${isFrozen ? 0.25 : 0.5}" stroke-width="1"/>
          <circle cx="13" cy="14.5" r="3.6" fill="${branchColor}"/>
          <text x="23" y="18" fill="${isFrozen ? "#94a3b8" : "#f8fafc"}" font-size="12" font-weight="700">${escapeXml(truncate(repo.name, 26))}</text>
          <text x="13" y="33" fill="#94a3b8" font-size="10">${escapeXml(subText)}</text>
          <text x="${cardW - 10}" y="33" text-anchor="end" fill="${statusColor}" font-size="9.5" font-weight="800" letter-spacing="0.6">${statusText}</text>
        </g>
      </g>
    `);
  });

  const activeCount = allRepos.filter((r) => r.status === "active").length;
  const totalCommits = allRepos.reduce((sum, r) => sum + r.commits, 0);
  const totalStars = allRepos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const displayName = config.displayName || config.username || "Developer";
  const titleText = escapeXml(config.title || "MULTIVERSE OF CODE");
  const subtitleText = escapeXml(
    `${displayName} · ${allRepos.length} Universes · ${totalCommits.toLocaleString()} Commits · ${totalStars} Stars`
  );

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" role="img" aria-label="${titleText}">
  <defs>
    <radialGradient id="bg-void" cx="50%" cy="46%" r="74%">
      <stop offset="0%" stop-color="#0d1b3d"/>
      <stop offset="48%" stop-color="#050b1c"/>
      <stop offset="100%" stop-color="#010308"/>
    </radialGradient>
    <radialGradient id="nebula-emerald" cx="50%" cy="24%" r="48%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-gold" cx="50%" cy="78%" r="44%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-indigo" cx="30%" cy="52%" r="40%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sacred-trunk" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#b45309"/>
      <stop offset="32%" stop-color="#f59e0b"/>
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
      <feGaussianBlur stdDeviation="10" result="blur"/>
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

  <!-- Deep Cosmic Void & Nebulae -->
  <rect width="${width}" height="${height}" fill="url(#bg-void)" rx="16"/>
  <ellipse cx="${cx}" cy="${height * 0.26}" rx="540" ry="290" fill="url(#nebula-emerald)"/>
  <ellipse cx="${cx}" cy="${height * 0.76}" rx="480" ry="260" fill="url(#nebula-gold)"/>
  <ellipse cx="${cx * 0.7}" cy="${height * 0.52}" rx="420" ry="260" fill="url(#nebula-indigo)"/>

  <!-- Starfield -->
  <g>${stars.join("")}</g>

  <!-- Header -->
  <text x="${cx}" y="38" text-anchor="middle" fill="#fef08a" font-size="21" font-weight="800" letter-spacing="4" filter="url(#glow)">${titleText}</text>
  <text x="${cx}" y="58" text-anchor="middle" fill="#94a3b8" font-size="11.5" letter-spacing="0.6">${subtitleText}</text>

  <!-- Recursive Botanical Roots & Crown Canopy -->
  <g filter="url(#glow)">${rootElements.join("\n    ")}</g>
  <g filter="url(#glow)">${crownElements.join("\n    ")}</g>

  <!-- Sacred Timeline Tapered Trunk & Braided Veins -->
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

**Software Engineer & Systems Builder** · [GitHub](https://github.com/${username}) · [LinkedIn](${linkedinUrl}) · [Interactive Multiverse Explorer](${siteUrl})

> *Every repository is a branching reality sprouting from the Sacred Timeline.*

<!-- MULTIVERSE:START -->
<div align="center">
  <a href="${siteUrl}">
    <img src="assets/tree.svg" alt="${displayName} — Multiverse of Code" width="100%" />
  </a>
  <p>
    <strong><a href="${siteUrl}">Launch the Interactive Multiverse Explorer</a></strong> — zoom, pan, replay timeline growth, and filter by skill.
  </p>
</div>

---

## Overview

Traditional GitHub profiles present projects as isolated, static cards that hide how an engineer's craft evolves over time. **Multiverse of Code** transforms an entire repository history into a living, cosmic **Yggdrasil / Sacred Timeline** that regenerates itself daily.

Each repository emerges as a distinct branch at its creation date, scaling in reach and thickness with age and commit volume, and illuminating its technical stack as glowing nodes across the canopy.

## Visual Grammar

| Tree Element | Engineering Meaning |
| :--- | :--- |
| **Central Braided Trunk** | Chronological **Sacred Timeline** from earliest roots to present day |
| **Branching Boughs** | Individual **repositories**, emerging at their creation date |
| **Length & Thickness** | Repository **age** and **commit volume** |
| **Branch Color** | Primary **programming language** |
| **Canopy Leaf Clusters** | **Skills, frameworks, and topics** associated with each project |
| **Energy State** | **Active** (pulsing) · **Quiet** (steady) · **Frozen** (archived) |

## Architecture

- **Profile README Layer (\`assets/tree.svg\`)** — A 100% self-contained, plugin-free SVG with embedded cosmic starfield, recursive botanical branching, and CSS energy animations designed to run natively inside GitHub's README renderer.
- **Interactive Explorer (\`docs/\`)** — A **D3.js** GitHub Pages application featuring smooth pan/zoom, a **Temporal Loom** time slider to replay growth chronologically, skill and status filters, and a detailed universe inspector.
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
  `Rendered assets/tree.svg (${selected.length}/${repos.length} branches), updated README.md, and synced docs/data/.`
);
