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

// Deterministic PRNG so SVG starfield doesn't cause noisy git diffs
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

// Select top N repos for the SVG (featured first, then by score), then sort chronologically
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

// Cubic Bezier helper for positioning skill nodes along a curve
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

function renderSvg(selectedRepos, allRepos) {
  const width = 1120;
  const topPad = 140;
  const bottomPad = 125;
  const rowStep = 58;
  const height = Math.max(760, topPad + bottomPad + selectedRepos.length * rowStep);
  const cx = width / 2;
  const trunkTopY = topPad - 20;
  const trunkBottomY = height - bottomPad + 20;

  const rand = mulberry32(42024);

  // Starfield
  const stars = [];
  for (let i = 0; i < 110; i++) {
    const x = Math.round(rand() * width);
    const y = Math.round(rand() * height);
    const r = (0.5 + rand() * 1.4).toFixed(2);
    const opacity = (0.25 + rand() * 0.65).toFixed(2);
    const delay = (rand() * 5).toFixed(2);
    const dur = (3 + rand() * 4).toFixed(2);
    const cls = i % 3 === 0 ? ` class="star-twinkle" style="animation-delay:${delay}s;animation-duration:${dur}s"` : "";
    stars.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="#e2e8f0" opacity="${opacity}"${cls}/>`);
  }

  // Yggdrasil roots at the bottom & canopy filaments at the top
  const roots = [
    `M ${cx} ${trunkBottomY} C ${cx - 35} ${trunkBottomY + 35}, ${cx - 110} ${trunkBottomY + 55}, ${cx - 210} ${trunkBottomY + 80}`,
    `M ${cx} ${trunkBottomY} C ${cx + 35} ${trunkBottomY + 35}, ${cx + 110} ${trunkBottomY + 55}, ${cx + 210} ${trunkBottomY + 80}`,
    `M ${cx} ${trunkBottomY - 10} C ${cx - 20} ${trunkBottomY + 45}, ${cx - 60} ${trunkBottomY + 75}, ${cx - 115} ${trunkBottomY + 95}`,
    `M ${cx} ${trunkBottomY - 10} C ${cx + 20} ${trunkBottomY + 45}, ${cx + 60} ${trunkBottomY + 75}, ${cx + 115} ${trunkBottomY + 95}`
  ];

  const crownFilaments = [
    `M ${cx} ${trunkTopY} C ${cx - 30} ${trunkTopY - 35}, ${cx - 95} ${trunkTopY - 55}, ${cx - 190} ${trunkTopY - 72}`,
    `M ${cx} ${trunkTopY} C ${cx + 30} ${trunkTopY - 35}, ${cx + 95} ${trunkTopY - 55}, ${cx + 190} ${trunkTopY - 72}`,
    `M ${cx} ${trunkTopY + 8} C ${cx - 18} ${trunkTopY - 30}, ${cx - 48} ${trunkTopY - 55}, ${cx - 90} ${trunkTopY - 82}`,
    `M ${cx} ${trunkTopY + 8} C ${cx + 18} ${trunkTopY - 30}, ${cx + 48} ${trunkTopY - 55}, ${cx + 90} ${trunkTopY - 82}`,
    `M ${cx} ${trunkTopY} L ${cx} ${trunkTopY - 85}`
  ];

  // Braided Sacred Timeline strands
  const strandWaves = [];
  const segments = 14;
  const segH = (trunkBottomY - trunkTopY) / segments;
  let leftStrand = `M ${cx} ${trunkBottomY}`;
  let rightStrand = `M ${cx} ${trunkBottomY}`;
  for (let i = 0; i < segments; i++) {
    const y1 = trunkBottomY - i * segH;
    const y2 = trunkBottomY - (i + 1) * segH;
    const ym = (y1 + y2) / 2;
    const amp = i % 2 === 0 ? 9 : -9;
    leftStrand += ` Q ${cx + amp} ${ym.toFixed(1)}, ${cx} ${y2.toFixed(1)}`;
    rightStrand += ` Q ${cx - amp} ${ym.toFixed(1)}, ${cx} ${y2.toFixed(1)}`;
  }
  strandWaves.push(leftStrand, rightStrand);

  // Render each repo branch (oldest at bottom -> newest at top)
  const branchElements = [];
  const yearMarkers = [];
  let lastYear = null;

  const totalBranches = selectedRepos.length;
  selectedRepos.forEach((repo, idx) => {
    // Bottom-to-top chronological progression
    const yBase = trunkBottomY - 40 - idx * rowStep;
    const side = idx % 2 === 0 ? -1 : 1; // alternate left and right
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      yearMarkers.push(`
        <g transform="translate(${cx}, ${yBase + 22})">
          <rect x="-22" y="-9" width="44" height="18" rx="9" fill="#091124" stroke="#f59e0b" stroke-opacity="0.55" stroke-width="1"/>
          <text x="0" y="3.5" text-anchor="middle" fill="#fde68a" font-size="10" font-weight="700" letter-spacing="0.8">${year}</text>
        </g>
      `);
    }

    // Length & thickness based on age and commits
    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 3);
    const length = Math.round(165 + Math.min(75, ageYears * 16) + commitFactor * 60);
    const thickness = Number((1.9 + Math.min(3.4, Math.log2(repo.commits + 2) * 0.45)).toFixed(2));

    const p0 = { x: cx, y: yBase };
    const p1 = { x: cx + side * (length * 0.34), y: yBase - 6 };
    const p2 = { x: cx + side * (length * 0.62), y: yBase - 34 };
    const p3 = { x: cx + side * length, y: yBase - 24 };

    const pathD = `M ${p0.x} ${p0.y} C ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}, ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}`;

    // Secondary multiverse tendril for organic Loki-branching feel
    const mid = cubicAt(p0, p1, p2, p3, 0.56);
    const tendrilEnd = {
      x: mid.x + side * 52,
      y: mid.y - 26
    };
    const tendrilD = `M ${mid.x.toFixed(1)} ${mid.y.toFixed(1)} Q ${(mid.x + side * 24).toFixed(1)} ${(mid.y - 22).toFixed(1)}, ${tendrilEnd.x.toFixed(1)} ${tendrilEnd.y.toFixed(1)}`;

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const branchColor = isFrozen ? "#7dd3fc" : repo.color;
    const branchOpacity = isFrozen ? "0.42" : isActive ? "0.95" : "0.68";
    const drawDelay = (idx * 0.09).toFixed(2);

    // Skill nodes along the branch
    const skillDots = repo.skills.slice(0, 4).map((skill, sIdx) => {
      const t = 0.28 + sIdx * 0.17;
      const pt = cubicAt(p0, p1, p2, p3, t);
      const sColor = isFrozen ? "#94a3b8" : skill.color;
      return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.4" fill="${sColor}" stroke="#030612" stroke-width="1.2" opacity="${isFrozen ? 0.5 : 0.95}"/>`;
    });

    // Label placement
    const labelAnchor = side === 1 ? "start" : "end";
    const labelX = p3.x + side * 14;
    const labelY = p3.y - 3;
    const statusLabel = isFrozen
      ? "FROZEN"
      : isActive
      ? "ACTIVE"
      : "QUIET";
    const starsStr = repo.stargazerCount > 0 ? ` · ★${repo.stargazerCount}` : "";
    const metaText = `${repo.primaryLang} · ${repo.commits} commits${starsStr} · ${statusLabel}`;

    const activePulseOverlay = isActive
      ? `<path d="${pathD}" fill="none" stroke="#fef08a" stroke-width="${Math.max(1.2, thickness * 0.45).toFixed(2)}" stroke-linecap="round" class="energy-pulse" opacity="0.85"/>`
      : "";

    const frozenDash = isFrozen ? ` stroke-dasharray="6 4"` : "";

    branchElements.push(`
      <g class="universe-branch">
        <!-- Soft aura -->
        <path d="${pathD}" fill="none" stroke="${branchColor}" stroke-width="${(thickness + 5).toFixed(1)}" stroke-linecap="round" opacity="${isFrozen ? 0.08 : 0.18}" filter="url(#glow)"/>
        <!-- Secondary tendril -->
        <path d="${tendrilD}" fill="none" stroke="${branchColor}" stroke-width="1.2" stroke-linecap="round" opacity="${isFrozen ? 0.22 : 0.45}"${frozenDash}/>
        <circle cx="${tendrilEnd.x.toFixed(1)}" cy="${tendrilEnd.y.toFixed(1)}" r="2" fill="${branchColor}" opacity="${isFrozen ? 0.3 : 0.7}"/>
        <!-- Main universe branch -->
        <path d="${pathD}" fill="none" stroke="${branchColor}" stroke-width="${thickness}" stroke-linecap="round" opacity="${branchOpacity}" class="draw-branch" style="animation-delay:${drawDelay}s"${frozenDash}/>
        ${activePulseOverlay}
        <!-- Nexus point on Sacred Timeline -->
        <polygon points="${p0.x},${p0.y - 5} ${p0.x + 5},${p0.y} ${p0.x},${p0.y + 5} ${p0.x - 5},${p0.y}" fill="#fef08a" stroke="#f59e0b" stroke-width="1" filter="url(#glow)"/>
        <!-- Skill nodes -->
        ${skillDots.join("\n        ")}
        <!-- Terminal Universe Orb -->
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="${isActive ? 6.5 : 5}" fill="${branchColor}" filter="url(#glow)" class="${isActive ? "nexus-pulse" : ""}" opacity="${isFrozen ? 0.55 : 1}"/>
        <circle cx="${p3.x.toFixed(1)}" cy="${p3.y.toFixed(1)}" r="2.4" fill="#ffffff" opacity="${isFrozen ? 0.5 : 0.95}"/>
        <!-- Repo label -->
        <text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="${labelAnchor}" fill="${isFrozen ? "#94a3b8" : "#f8fafc"}" font-size="13.5" font-weight="700" letter-spacing="0.2">${escapeXml(repo.name)}</text>
        <text x="${labelX.toFixed(1)}" y="${(labelY + 15).toFixed(1)}" text-anchor="${labelAnchor}" fill="${isFrozen ? "#64748b" : "#94a3b8"}" font-size="10.5" font-weight="500">${escapeXml(metaText)}</text>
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
    <radialGradient id="bg-void" cx="50%" cy="45%" r="70%">
      <stop offset="0%" stop-color="#0b1736"/>
      <stop offset="55%" stop-color="#060c1f"/>
      <stop offset="100%" stop-color="#02040a"/>
    </radialGradient>
    <radialGradient id="nebula-emerald" cx="50%" cy="30%" r="45%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebula-gold" cx="50%" cy="72%" r="40%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sacred-trunk" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="45%" stop-color="#fef08a"/>
      <stop offset="80%" stop-color="#34d399"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="3.5" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
    <filter id="trunk-glow" x="-80%" y="-10%" width="260%" height="120%">
      <feGaussianBlur stdDeviation="7" result="blur"/>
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
        stroke-dasharray: 520;
        stroke-dashoffset: 520;
        animation: drawBranch 1.4s cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      .energy-pulse {
        stroke-dasharray: 14 28;
        animation: energyFlow 2.6s linear infinite;
      }
      .trunk-flow {
        stroke-dasharray: 22 36;
        animation: energyFlow 3.2s linear infinite;
      }
      .nexus-pulse {
        animation: nexusPulse 2.8s ease-in-out infinite;
      }
      .star-twinkle {
        animation: twinkle 4s ease-in-out infinite;
      }
      @keyframes drawBranch {
        to { stroke-dashoffset: 0; }
      }
      @keyframes energyFlow {
        from { stroke-dashoffset: 116; }
        to { stroke-dashoffset: 0; }
      }
      @keyframes nexusPulse {
        0%, 100% { opacity: 0.75; }
        50% { opacity: 1; }
      }
      @keyframes twinkle {
        0%, 100% { opacity: 0.2; }
        50% { opacity: 0.9; }
      }
    </style>
  </defs>

  <!-- Cosmic Void & Nebulae -->
  <rect width="${width}" height="${height}" fill="url(#bg-void)" rx="16"/>
  <ellipse cx="${cx}" cy="${height * 0.32}" rx="460" ry="260" fill="url(#nebula-emerald)"/>
  <ellipse cx="${cx}" cy="${height * 0.72}" rx="420" ry="240" fill="url(#nebula-gold)"/>

  <!-- Starfield -->
  <g>${stars.join("")}</g>

  <!-- Header -->
  <text x="${cx}" y="38" text-anchor="middle" fill="#fef08a" font-size="20" font-weight="800" letter-spacing="3.5" filter="url(#glow)">${titleText}</text>
  <text x="${cx}" y="58" text-anchor="middle" fill="#94a3b8" font-size="11.5" letter-spacing="0.6">${subtitleText}</text>

  <!-- Yggdrasil Roots & Crown -->
  <g opacity="0.65" filter="url(#glow)">
    ${roots.map((d) => `<path d="${d}" fill="none" stroke="url(#sacred-trunk)" stroke-width="2.2" stroke-linecap="round"/>`).join("\n    ")}
    ${crownFilaments.map((d) => `<path d="${d}" fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round"/>`).join("\n    ")}
  </g>

  <!-- Sacred Timeline Central Trunk -->
  <line x1="${cx}" y1="${trunkBottomY}" x2="${cx}" y2="${trunkTopY}" stroke="url(#sacred-trunk)" stroke-width="10" stroke-linecap="round" opacity="0.28" filter="url(#trunk-glow)"/>
  <line x1="${cx}" y1="${trunkBottomY}" x2="${cx}" y2="${trunkTopY}" stroke="url(#sacred-trunk)" stroke-width="4" stroke-linecap="round"/>
  <path d="${strandWaves[0]}" fill="none" stroke="#fde68a" stroke-width="1.4" opacity="0.65"/>
  <path d="${strandWaves[1]}" fill="none" stroke="#34d399" stroke-width="1.4" opacity="0.65"/>
  <line x1="${cx}" y1="${trunkBottomY}" x2="${cx}" y2="${trunkTopY}" stroke="#ffffff" stroke-width="2" stroke-linecap="round" class="trunk-flow" opacity="0.75"/>

  <!-- Branching Universes -->
  ${branchElements.join("\n  ")}

  <!-- Year Markers -->
  ${yearMarkers.join("\n  ")}

  <!-- Footer Legend -->
  <g transform="translate(${cx}, ${height - 26})">
    <circle cx="-250" cy="-4" r="4" fill="#34d399"/>
    <text x="-240" y="0" fill="#cbd5e1" font-size="10.5">Active (${activeCount})</text>
    <circle cx="-140" cy="-4" r="4" fill="#facc15" opacity="0.7"/>
    <text x="-130" y="0" fill="#cbd5e1" font-size="10.5">Quiet</text>
    <circle cx="-55" cy="-4" r="4" fill="#7dd3fc" opacity="0.5"/>
    <text x="-45" y="0" fill="#cbd5e1" font-size="10.5">Frozen (Archived)</text>
    <polygon points="85,-8 89,-4 85,0 81,-4" fill="#fef08a"/>
    <text x="96" y="0" fill="#cbd5e1" font-size="10.5">Nexus (Created)</text>
    <text x="215" y="0" fill="#64748b" font-size="10.5">Top ${selectedRepos.length} of ${allRepos.length} · Click to explore</text>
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
      : `https://${username}.github.io/${username}/`;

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

  const generatedBlock = `<!-- MULTIVERSE:START -->
<div align="center">
  <a href="${siteUrl}">
    <img src="assets/tree.svg" alt="My Multiverse Tree" width="100%" />
  </a>
  <p>
    <em>Every branch is a repository sprouting from the Sacred Timeline. Click the tree to open the <a href="${siteUrl}">interactive Multiverse Explorer</a>.</em>
  </p>
</div>

### 🌌 Multiverse Tracker

| Universe (Project) | Skills | Commits | Stars | Last Update | Status |
| :--- | :--- | ---: | ---: | :--- | :--- |
${rows.join("\n")}
<!-- MULTIVERSE:END -->`;

  const readmePath = path.resolve("README.md");
  if (fs.existsSync(readmePath)) {
    const existing = fs.readFileSync(readmePath, "utf8");
    const markerRegex = /<!-- MULTIVERSE:START -->[\s\S]*?<!-- MULTIVERSE:END -->/;
    if (markerRegex.test(existing)) {
      return existing.replace(markerRegex, generatedBlock);
    }
    return `${existing.trimEnd()}\n\n${generatedBlock}\n`;
  }

  return `# ${username} — Multiverse of Code\n\n${generatedBlock}\n`;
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
