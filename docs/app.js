const DAY_MS = 86_400_000;
const NOW = Date.now();

const state = {
  repos: [],
  config: {},
  selectedSkill: "all",
  selectedStatus: "all",
  search: "",
  cutoffMs: NOW,
  minMs: NOW - 365 * DAY_MS,
  maxMs: NOW,
  playing: false,
  playTimer: null,
  sortKey: "pushedAtMs",
  sortDir: -1
};

async function init() {
  const [reposRes, cfgRes] = await Promise.all([
    fetch("data/repos.json"),
    fetch("data/config.json").catch(() => null)
  ]);

  const rawRepos = await reposRes.json();
  state.config = cfgRes && cfgRes.ok ? await cfgRes.json() : {};

  if (state.config.title) {
    document.getElementById("site-title").textContent = state.config.title;
  }
  if (state.config.subtitle) {
    document.getElementById("site-subtitle").textContent = state.config.subtitle;
  }
  if (state.config.linkedinUrl) {
    const li = document.getElementById("linkedin-link");
    if (li) li.href = state.config.linkedinUrl;
  }

  const activeDays = state.config.activeDaysThreshold ?? 90;

  state.repos = rawRepos
    .map((r) => {
      const commits = r.defaultBranchRef?.target?.history?.totalCount ?? 0;
      const languages = (r.languages?.nodes ?? []).map((l) => ({
        name: l.name,
        color: state.config.languageColors?.[l.name] || l.color || "#34d399"
      }));
      const topics = (r.repositoryTopics?.nodes ?? [])
        .map((t) => t.topic?.name)
        .filter(Boolean);
      const primaryLang = r.primaryLanguage?.name ?? languages[0]?.name ?? "Code";
      const color =
        state.config.languageColors?.[primaryLang] ||
        r.primaryLanguage?.color ||
        languages[0]?.color ||
        "#34d399";
      const createdAtMs = new Date(r.createdAt).getTime();
      const pushedAtMs = new Date(r.pushedAt).getTime();
      const daysSincePush = (NOW - pushedAtMs) / DAY_MS;

      let status = "quiet";
      if (r.isArchived) status = "frozen";
      else if (daysSincePush <= activeDays) status = "active";

      const skills = [];
      const seen = new Set();
      for (const l of languages) {
        if (!seen.has(l.name.toLowerCase())) {
          seen.add(l.name.toLowerCase());
          skills.push(l);
        }
      }
      for (const t of topics) {
        if (!seen.has(t.toLowerCase())) {
          seen.add(t.toLowerCase());
          skills.push({ name: t, color: "#facc15" });
        }
      }

      return {
        ...r,
        commits,
        languages,
        topics,
        skills,
        primaryLang,
        color,
        status,
        createdAtMs,
        pushedAtMs
      };
    })
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  if (state.repos.length > 0) {
    state.minMs = state.repos[0].createdAtMs;
    state.maxMs = NOW;
    state.cutoffMs = state.maxMs;
  }

  buildSkillChips();
  wireControls();
  updateStats();
  renderTree();
  renderTable();
}

function buildSkillChips() {
  const counts = new Map();
  for (const r of state.repos) {
    for (const s of r.skills) {
      counts.set(s.name, (counts.get(s.name) || 0) + 1);
    }
  }
  const topSkills = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([name]) => name);

  const container = document.getElementById("skill-chips");
  container.innerHTML = "";

  const makeChip = (label, value) => {
    const btn = document.createElement("button");
    btn.className = `chip ${state.selectedSkill === value ? "active" : ""}`;
    btn.textContent = label;
    btn.onclick = () => {
      state.selectedSkill = value;
      buildSkillChips();
      renderTree();
      renderTable();
    };
    return btn;
  };

  container.appendChild(makeChip("All Skills", "all"));
  for (const skill of topSkills) {
    container.appendChild(makeChip(`${skill} (${counts.get(skill)})`, skill));
  }
}

function getFilteredRepos() {
  const q = state.search.trim().toLowerCase();
  return state.repos.filter((r) => {
    if (r.createdAtMs > state.cutoffMs) return false;
    if (state.selectedStatus !== "all" && r.status !== state.selectedStatus) {
      return false;
    }
    if (
      state.selectedSkill !== "all" &&
      !r.skills.some((s) => s.name === state.selectedSkill)
    ) {
      return false;
    }
    if (q) {
      const hay = `${r.name} ${r.description || ""} ${r.skills
        .map((s) => s.name)
        .join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateStats() {
  const visible = getFilteredRepos();
  document.getElementById("stat-repos").textContent = visible.length;
  document.getElementById("stat-commits").textContent = visible
    .reduce((s, r) => s + r.commits, 0)
    .toLocaleString();
  document.getElementById("stat-stars").textContent = visible
    .reduce((s, r) => s + r.stargazerCount, 0)
    .toLocaleString();
  document.getElementById("stat-active").textContent = visible.filter(
    (r) => r.status === "active"
  ).length;
}

// D3 Tree setup
const svg = d3.select("#multiverse-svg");
const zoomLayer = svg.append("g").attr("class", "zoom-layer");
const zoomBehavior = d3
  .zoom()
  .scaleExtent([0.35, 3.2])
  .on("zoom", (event) => {
    zoomLayer.attr("transform", event.transform);
  });
svg.call(zoomBehavior);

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

function buildTaperedBough(p0, p1, p2, p3, startWidth, endWidth, steps = 14) {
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

function appendRecursiveTwigs(parent, origin, angleRad, length, width, depth, color, isFrozen, seed = 1) {
  if (depth <= 0 || length < 12) return;
  const jitter = ((Math.sin(seed * 12.9898) * 43758.5453) % 1);
  const end = {
    x: origin.x + Math.cos(angleRad) * length,
    y: origin.y + Math.sin(angleRad) * length
  };
  const midAngle = angleRad + (jitter - 0.5) * 0.22;
  const cp1 = {
    x: origin.x + Math.cos(midAngle) * (length * 0.38),
    y: origin.y + Math.sin(midAngle) * (length * 0.38)
  };
  const cp2 = {
    x: origin.x + Math.cos(angleRad) * (length * 0.72),
    y: origin.y + Math.sin(angleRad) * (length * 0.72)
  };

  parent
    .append("path")
    .attr("d", buildTaperedBough(origin, cp1, cp2, end, width, width * 0.35, 8))
    .attr("fill", color)
    .attr("opacity", isFrozen ? 0.32 : 0.55 + depth * 0.14);

  if (depth === 1) {
    parent
      .append("circle")
      .attr("cx", end.x)
      .attr("cy", end.y)
      .attr("r", 4.5)
      .attr("fill", color)
      .attr("opacity", isFrozen ? 0.12 : 0.28)
      .attr("filter", "url(#d3-glow)");
    parent
      .append("circle")
      .attr("cx", end.x)
      .attr("cy", end.y)
      .attr("r", 1.7)
      .attr("fill", "#ffffff")
      .attr("opacity", isFrozen ? 0.45 : 0.85);
  }

  const spread = 0.44;
  appendRecursiveTwigs(parent, end, angleRad - spread, length * 0.66, width * 0.58, depth - 1, color, isFrozen, seed + 1.3);
  appendRecursiveTwigs(parent, end, angleRad + spread * 0.85, length * 0.62, width * 0.54, depth - 1, color, isFrozen, seed + 2.7);
}

function renderTree() {
  updateStats();
  const visible = getFilteredRepos();
  zoomLayer.selectAll("*").remove();

  const width = 1280;
  const rowStep = 66;
  const height = Math.max(840, 300 + visible.length * rowStep);
  const cx = width / 2;
  const trunkTopY = 125;
  const trunkBottomY = height - 125;
  const trunkH = trunkBottomY - trunkTopY;
  const trunkXAt = (y) => cx + Math.sin(((trunkBottomY - y) / trunkH) * Math.PI * 1.6) * 14;

  // Defs for glow
  const defs = zoomLayer.append("defs");
  const grad = defs
    .append("linearGradient")
    .attr("id", "d3-sacred-trunk")
    .attr("x1", "0%")
    .attr("y1", "100%")
    .attr("x2", "0%")
    .attr("y2", "0%");
  grad.append("stop").attr("offset", "0%").attr("stop-color", "#d97706");
  grad.append("stop").attr("offset", "40%").attr("stop-color", "#f59e0b");
  grad.append("stop").attr("offset", "72%").attr("stop-color", "#fef08a");
  grad.append("stop").attr("offset", "100%").attr("stop-color", "#34d399");

  const filter = defs
    .append("filter")
    .attr("id", "d3-glow")
    .attr("x", "-40%")
    .attr("y", "-40%")
    .attr("width", "180%")
    .attr("height", "180%");
  filter
    .append("feGaussianBlur")
    .attr("stdDeviation", "4")
    .attr("result", "blur");
  const merge = filter.append("feMerge");
  merge.append("feMergeNode").attr("in", "blur");
  merge.append("feMergeNode").attr("in", "SourceGraphic");

  // Cosmic starfield
  const starGroup = zoomLayer.append("g");
  for (let i = 0; i < 120; i++) {
    const sx = (i * 211) % width;
    const sy = (i * 337) % height;
    starGroup
      .append("circle")
      .attr("cx", sx)
      .attr("cy", sy)
      .attr("r", (i % 3) * 0.55 + 0.55)
      .attr("fill", i % 4 === 0 ? "#fef08a" : "#e2e8f0")
      .attr("opacity", 0.22 + (i % 5) * 0.12);
  }

  // Recursive botanical roots & crown canopy
  const rootGroup = zoomLayer.append("g").attr("filter", "url(#d3-glow)");
  const rootBase = { x: trunkXAt(trunkBottomY), y: trunkBottomY - 6 };
  [Math.PI * 0.88, Math.PI * 0.74, Math.PI * 0.60, Math.PI * 0.40, Math.PI * 0.26, Math.PI * 0.12].forEach((ang, idx) => {
    appendRecursiveTwigs(rootGroup, rootBase, ang, 95 + (idx % 2 === 0 ? 40 : 18), 6, 3, "#f59e0b", false, idx + 1);
  });

  const crownGroup = zoomLayer.append("g").attr("filter", "url(#d3-glow)");
  const crownBase = { x: trunkXAt(trunkTopY), y: trunkTopY + 8 };
  [
    { ang: -Math.PI * 0.84, len: 100, col: "#34d399" },
    { ang: -Math.PI * 0.67, len: 112, col: "#fef08a" },
    { ang: -Math.PI * 0.50, len: 108, col: "#fef08a" },
    { ang: -Math.PI * 0.33, len: 112, col: "#38bdf8" },
    { ang: -Math.PI * 0.16, len: 100, col: "#34d399" }
  ].forEach((cs, idx) => {
    appendRecursiveTwigs(crownGroup, crownBase, cs.ang, cs.len, 4.4, 3, cs.col, false, idx + 10);
  });

  // Tapered organic Sacred Timeline Trunk
  const leftTrunk = [];
  const rightTrunk = [];
  for (let i = 0; i <= 28; i++) {
    const t = i / 28;
    const y = trunkBottomY - t * trunkH;
    const x = trunkXAt(y);
    const halfW = (26 * (1 - t * 0.72)) / 2;
    leftTrunk.push(`${(x - halfW).toFixed(1)},${y.toFixed(1)}`);
    rightTrunk.unshift(`${(x + halfW).toFixed(1)},${y.toFixed(1)}`);
  }
  const trunkPoly = `M ${leftTrunk.join(" L ")} L ${rightTrunk.join(" L ")} Z`;
  zoomLayer
    .append("path")
    .attr("d", trunkPoly)
    .attr("fill", "url(#d3-sacred-trunk)")
    .attr("opacity", 0.25)
    .attr("filter", "url(#d3-glow)");
  zoomLayer
    .append("path")
    .attr("d", trunkPoly)
    .attr("fill", "url(#d3-sacred-trunk)")
    .attr("opacity", 0.92);

  const tooltip = d3.select("#tooltip");
  let lastYear = null;

  visible.forEach((repo, idx) => {
    const yBase = trunkBottomY - 48 - idx * rowStep;
    const xBase = trunkXAt(yBase);
    const side = idx % 2 === 0 ? -1 : 1;
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      const yg = zoomLayer
        .append("g")
        .attr("transform", `translate(${xBase}, ${yBase + 26})`);
      yg.append("rect")
        .attr("x", -24)
        .attr("y", -9.5)
        .attr("width", 48)
        .attr("height", 19)
        .attr("rx", 9.5)
        .attr("fill", "#050b1c")
        .attr("stroke", "#f59e0b")
        .attr("stroke-opacity", 0.75);
      yg.append("text")
        .attr("y", 4)
        .attr("text-anchor", "middle")
        .attr("fill", "#fef08a")
        .attr("font-size", 10.5)
        .attr("font-weight", 800)
        .text(year);
    }

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 2.8);
    const reachX = 185 + Math.min(68, ageYears * 18) + commitFactor * 58;
    const riseY = 52 + ((idx * 17) % 20);
    const startW = 6 + Math.min(5, Math.log2(repo.commits + 2) * 0.65);

    const p0 = { x: xBase + side * 4, y: yBase };
    const p1 = { x: xBase + side * reachX * 0.2, y: yBase - riseY * 0.58 };
    const p2 = { x: xBase + side * reachX * 0.58, y: yBase - riseY * 1.06 };
    const p3 = { x: xBase + side * reachX, y: yBase - riseY * 0.78 };

    const centerlineD = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`;
    const taperedBough = buildTaperedBough(p0, p1, p2, p3, startW, 1.4, 14);

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const color = isFrozen ? "#7dd3fc" : repo.color;

    const branchG = zoomLayer
      .append("g")
      .style("cursor", "pointer")
      .on("mouseenter", (event) => {
        tooltip
          .classed("hidden", false)
          .html(
            `<strong>${repo.name}</strong><br/><span style="color:#94a3b8">${
              repo.primaryLang
            } · ${repo.commits} commits · ★${repo.stargazerCount}</span><br/><small>${
              repo.description || "Click to inspect universe"
            }</small>`
          )
          .style("left", `${event.offsetX + 14}px`)
          .style("top", `${event.offsetY - 12}px`);
      })
      .on("mousemove", (event) => {
        tooltip
          .style("left", `${event.offsetX + 14}px`)
          .style("top", `${event.offsetY - 12}px`);
      })
      .on("mouseleave", () => tooltip.classed("hidden", true))
      .on("click", () => openInspector(repo));

    // Glow aura
    branchG
      .append("path")
      .attr("d", centerlineD)
      .attr("fill", "none")
      .attr("stroke", color)
      .attr("stroke-width", startW + 6)
      .attr("opacity", isFrozen ? 0.08 : 0.2)
      .attr("filter", "url(#d3-glow)");

    // Recursive botanical sub-branches with glowing leaf clusters
    [
      { t: 0.42, angOffset: -0.58, len: 52, w: startW * 0.42 },
      { t: 0.68, angOffset: 0.48, len: 46, w: startW * 0.34 }
    ].forEach((fp, fIdx) => {
      const origin = cubicAt(p0, p1, p2, p3, fp.t);
      const baseAngle = side === 1 ? -0.35 : Math.PI + 0.35;
      const angle = baseAngle + side * fp.angOffset;
      appendRecursiveTwigs(branchG, origin, angle, fp.len, fp.w, 2, color, isFrozen, idx * 3 + fIdx + 1);
    });

    // Tapered organic bough
    branchG
      .append("path")
      .attr("d", taperedBough)
      .attr("fill", color)
      .attr("opacity", isFrozen ? 0.38 : isActive ? 0.92 : 0.72);

    // Nexus diamond
    branchG
      .append("polygon")
      .attr(
        "points",
        `${p0.x},${p0.y - 4.5} ${p0.x + 4.5},${p0.y} ${p0.x},${p0.y + 4.5} ${p0.x - 4.5},${p0.y}`
      )
      .attr("fill", "#fef08a")
      .attr("stroke", "#f59e0b");

    // Terminal orb
    branchG
      .append("circle")
      .attr("cx", p3.x)
      .attr("cy", p3.y)
      .attr("r", isActive ? 7.5 : 5.5)
      .attr("fill", color)
      .attr("filter", "url(#d3-glow)");

    branchG
      .append("circle")
      .attr("cx", p3.x)
      .attr("cy", p3.y)
      .attr("r", 2.6)
      .attr("fill", "#ffffff");

    // Dark-glass label card
    const cardW = 248;
    const cardH = 40;
    const gap = 16;
    const cardX = side === 1 ? p3.x + gap : p3.x - gap - cardW;
    const cardY = p3.y - cardH / 2;
    const leaderEndX = side === 1 ? cardX : cardX + cardW;
    const labelName = repo.name.length > 26 ? `${repo.name.slice(0, 25)}…` : repo.name;
    const statusText = isFrozen ? "FROZEN" : isActive ? "ACTIVE" : "QUIET";
    const statusColor = isFrozen ? "#7dd3fc" : isActive ? "#34d399" : "#facc15";

    branchG
      .append("line")
      .attr("x1", p3.x)
      .attr("y1", p3.y)
      .attr("x2", leaderEndX)
      .attr("y2", p3.y)
      .attr("stroke", color)
      .attr("stroke-opacity", 0.45)
      .attr("stroke-dasharray", "2 2");

    const card = branchG
      .append("g")
      .attr("transform", `translate(${cardX}, ${cardY})`);
    card
      .append("rect")
      .attr("width", cardW)
      .attr("height", cardH)
      .attr("rx", 8)
      .attr("fill", "#070e23")
      .attr("fill-opacity", 0.88)
      .attr("stroke", color)
      .attr("stroke-opacity", isFrozen ? 0.25 : 0.48);
    card.append("circle").attr("cx", 13).attr("cy", 14).attr("r", 3.6).attr("fill", color);
    card
      .append("text")
      .attr("x", 23)
      .attr("y", 17.5)
      .attr("fill", isFrozen ? "#94a3b8" : "#f8fafc")
      .attr("font-size", 12)
      .attr("font-weight", 700)
      .text(labelName);
    card
      .append("text")
      .attr("x", 13)
      .attr("y", 32)
      .attr("fill", "#94a3b8")
      .attr("font-size", 10)
      .text(`${repo.primaryLang} · ${repo.commits} commits${repo.stargazerCount > 0 ? ` · ★${repo.stargazerCount}` : ""}`);
    card
      .append("text")
      .attr("x", cardW - 10)
      .attr("y", 32)
      .attr("text-anchor", "end")
      .attr("fill", statusColor)
      .attr("font-size", 9.5)
      .attr("font-weight", 800)
      .text(statusText);
  });

  // Fit initial view cleanly
  const svgNode = svg.node();
  const rect = svgNode.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const scale = Math.min(rect.width / width, rect.height / height, 1) * 0.92;
    const tx = (rect.width - width * scale) / 2;
    const ty = Math.max(10, (rect.height - height * scale) / 2);
    svg.call(zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  }
}

function openInspector(repo) {
  const panel = document.getElementById("inspector");
  const content = document.getElementById("inspector-content");
  const statusMap = {
    active: "🟢 Active",
    quiet: "🟡 Quiet",
    frozen: "❄️ Frozen (Archived)"
  };

  content.innerHTML = `
    <h2>${repo.name}</h2>
    <span class="badge">${statusMap[repo.status]}</span>
    <p class="desc">${repo.description || "No description provided."}</p>
    <div class="meta-grid">
      <div class="meta-card"><span>Primary Language</span><strong>${repo.primaryLang}</strong></div>
      <div class="meta-card"><span>Commits</span><strong>${repo.commits}</strong></div>
      <div class="meta-card"><span>Stars</span><strong>★ ${repo.stargazerCount}</strong></div>
      <div class="meta-card"><span>Created</span><strong>${new Date(repo.createdAtMs).toISOString().slice(0, 10)}</strong></div>
      <div class="meta-card"><span>Last Push</span><strong>${new Date(repo.pushedAtMs).toISOString().slice(0, 10)}</strong></div>
      <div class="meta-card"><span>Forks</span><strong>${repo.forkCount ?? 0}</strong></div>
    </div>
    <strong style="font-size:12px;color:#94a3b8;">Skills &amp; Topics</strong>
    <div class="badge-list">
      ${repo.skills.map((s) => `<span class="badge" style="border-color:${s.color}55">${s.name}</span>`).join("")}
    </div>
    <a class="open-link" href="${repo.url}" target="_blank" rel="noopener noreferrer">Open Universe on GitHub ↗</a>
  `;
  panel.classList.remove("hidden");
}

function renderTable() {
  const tbody = document.getElementById("tracker-tbody");
  const rows = [...getFilteredRepos()].sort((a, b) => {
    const va = a[state.sortKey];
    const vb = b[state.sortKey];
    if (typeof va === "string") return va.localeCompare(vb) * state.sortDir;
    return (va - vb) * state.sortDir;
  });

  const statusMap = {
    active: "🟢 Active",
    quiet: "🟡 Quiet",
    frozen: "❄️ Frozen"
  };

  tbody.innerHTML = rows
    .map(
      (r) => `
    <tr data-repo="${r.name}">
      <td><a href="${r.url}" target="_blank" rel="noopener noreferrer">${r.name}</a></td>
      <td>${r.skills.slice(0, 4).map((s) => `<span class="badge">${s.name}</span>`).join(" ")}</td>
      <td>${r.commits}</td>
      <td>${r.stargazerCount}</td>
      <td>${new Date(r.createdAtMs).toISOString().slice(0, 10)}</td>
      <td>${new Date(r.pushedAtMs).toISOString().slice(0, 10)}</td>
      <td>${statusMap[r.status]}</td>
    </tr>
  `
    )
    .join("");

  tbody.querySelectorAll("tr").forEach((tr) => {
    tr.onclick = (e) => {
      if (e.target.tagName === "A") return;
      const repo = state.repos.find((r) => r.name === tr.dataset.repo);
      if (repo) openInspector(repo);
    };
  });
}

function wireControls() {
  const slider = document.getElementById("time-slider");
  const timeDisplay = document.getElementById("time-display");
  const updateTimeDisplay = () => {
    timeDisplay.textContent = new Date(state.cutoffMs).toISOString().slice(0, 10);
  };
  updateTimeDisplay();

  slider.oninput = () => {
    const pct = Number(slider.value) / 100;
    state.cutoffMs = state.minMs + (state.maxMs - state.minMs) * pct;
    updateTimeDisplay();
    renderTree();
    renderTable();
  };

  const playBtn = document.getElementById("play-btn");
  playBtn.onclick = () => {
    if (state.playing) {
      clearInterval(state.playTimer);
      state.playing = false;
      playBtn.textContent = "▶ Replay";
      return;
    }
    state.playing = true;
    playBtn.textContent = "⏸ Pause";
    if (Number(slider.value) >= 100) slider.value = "0";

    state.playTimer = setInterval(() => {
      let val = Number(slider.value) + 2;
      if (val >= 100) {
        val = 100;
        clearInterval(state.playTimer);
        state.playing = false;
        playBtn.textContent = "▶ Replay";
      }
      slider.value = String(val);
      slider.oninput();
    }, 120);
  };

  document.getElementById("search-input").oninput = (e) => {
    state.search = e.target.value;
    renderTree();
    renderTable();
  };

  document.querySelectorAll("#status-filters .chip").forEach((btn) => {
    btn.onclick = () => {
      document
        .querySelectorAll("#status-filters .chip")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.selectedStatus = btn.dataset.status;
      renderTree();
      renderTable();
    };
  });

  document.querySelectorAll(".btn-tab").forEach((btn) => {
    btn.onclick = () => {
      document
        .querySelectorAll(".btn-tab")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const view = btn.dataset.view;
      document
        .getElementById("tree-view")
        .classList.toggle("active", view === "tree");
      document
        .getElementById("table-view")
        .classList.toggle("active", view === "table");
    };
  });

  document.getElementById("reset-zoom-btn").onclick = () => renderTree();
  document.getElementById("close-inspector").onclick = () => {
    document.getElementById("inspector").classList.add("hidden");
  };

  document.querySelectorAll("th[data-sort]").forEach((th) => {
    th.onclick = () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) state.sortDir *= -1;
      else {
        state.sortKey = key;
        state.sortDir = -1;
      }
      renderTable();
    };
  });
}

init();
