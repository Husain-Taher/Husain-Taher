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

function renderTree() {
  updateStats();
  const visible = getFilteredRepos();
  zoomLayer.selectAll("*").remove();

  const width = 1200;
  const rowStep = 64;
  const height = Math.max(760, 260 + visible.length * rowStep);
  const cx = width / 2;
  const trunkTopY = 90;
  const trunkBottomY = height - 90;

  // Defs for glow
  const defs = zoomLayer.append("defs");
  const grad = defs
    .append("linearGradient")
    .attr("id", "d3-sacred-trunk")
    .attr("x1", "0%")
    .attr("y1", "100%")
    .attr("x2", "0%")
    .attr("y2", "0%");
  grad.append("stop").attr("offset", "0%").attr("stop-color", "#f59e0b");
  grad.append("stop").attr("offset", "50%").attr("stop-color", "#fef08a");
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

  // Subtle background stars
  const starGroup = zoomLayer.append("g");
  for (let i = 0; i < 95; i++) {
    const sx = ((i * 197) % width);
    const sy = ((i * 313) % height);
    starGroup
      .append("circle")
      .attr("cx", sx)
      .attr("cy", sy)
      .attr("r", (i % 3) * 0.6 + 0.6)
      .attr("fill", "#e2e8f0")
      .attr("opacity", 0.25 + (i % 5) * 0.12);
  }

  // Yggdrasil roots & crown
  const rootPaths = [
    `M ${cx} ${trunkBottomY} C ${cx - 40} ${trunkBottomY + 35}, ${cx - 120} ${trunkBottomY + 55}, ${cx - 220} ${trunkBottomY + 75}`,
    `M ${cx} ${trunkBottomY} C ${cx + 40} ${trunkBottomY + 35}, ${cx + 120} ${trunkBottomY + 55}, ${cx + 220} ${trunkBottomY + 75}`,
    `M ${cx} ${trunkTopY} C ${cx - 35} ${trunkTopY - 30}, ${cx - 100} ${trunkTopY - 55}, ${cx - 190} ${trunkTopY - 70}`,
    `M ${cx} ${trunkTopY} C ${cx + 35} ${trunkTopY - 30}, ${cx + 100} ${trunkTopY - 55}, ${cx + 190} ${trunkTopY - 70}`
  ];
  rootPaths.forEach((d) => {
    zoomLayer
      .append("path")
      .attr("d", d)
      .attr("fill", "none")
      .attr("stroke", "url(#d3-sacred-trunk)")
      .attr("stroke-width", 2.2)
      .attr("opacity", 0.65)
      .attr("filter", "url(#d3-glow)");
  });

  // Sacred Timeline Central Trunk
  zoomLayer
    .append("line")
    .attr("x1", cx)
    .attr("y1", trunkBottomY)
    .attr("x2", cx)
    .attr("y2", trunkTopY)
    .attr("stroke", "url(#d3-sacred-trunk)")
    .attr("stroke-width", 11)
    .attr("opacity", 0.25)
    .attr("filter", "url(#d3-glow)");

  zoomLayer
    .append("line")
    .attr("x1", cx)
    .attr("y1", trunkBottomY)
    .attr("x2", cx)
    .attr("y2", trunkTopY)
    .attr("stroke", "url(#d3-sacred-trunk)")
    .attr("stroke-width", 4)
    .attr("stroke-linecap", "round");

  const tooltip = d3.select("#tooltip");
  let lastYear = null;

  visible.forEach((repo, idx) => {
    const yBase = trunkBottomY - 40 - idx * rowStep;
    const side = idx % 2 === 0 ? -1 : 1;
    const year = new Date(repo.createdAtMs).getFullYear();

    if (year !== lastYear) {
      lastYear = year;
      const yg = zoomLayer
        .append("g")
        .attr("transform", `translate(${cx}, ${yBase + 24})`);
      yg.append("rect")
        .attr("x", -22)
        .attr("y", -9)
        .attr("width", 44)
        .attr("height", 18)
        .attr("rx", 9)
        .attr("fill", "#091124")
        .attr("stroke", "#f59e0b")
        .attr("stroke-opacity", 0.6);
      yg.append("text")
        .attr("y", 4)
        .attr("text-anchor", "middle")
        .attr("fill", "#fde68a")
        .attr("font-size", 10)
        .attr("font-weight", 700)
        .text(year);
    }

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 3);
    const length = 175 + Math.min(80, ageYears * 16) + commitFactor * 65;
    const thickness = 2 + Math.min(3.5, Math.log2(repo.commits + 2) * 0.45);

    const p0 = { x: cx, y: yBase };
    const p1 = { x: cx + side * length * 0.34, y: yBase - 6 };
    const p2 = { x: cx + side * length * 0.62, y: yBase - 34 };
    const p3 = { x: cx + side * length, y: yBase - 24 };

    const d = `M ${p0.x} ${p0.y} C ${p1.x} ${p1.y}, ${p2.x} ${p2.y}, ${p3.x} ${p3.y}`;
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
      .attr("d", d)
      .attr("fill", "none")
      .attr("stroke", color)
      .attr("stroke-width", thickness + 6)
      .attr("opacity", isFrozen ? 0.08 : 0.18)
      .attr("filter", "url(#d3-glow)");

    // Main branch
    branchG
      .append("path")
      .attr("d", d)
      .attr("fill", "none")
      .attr("stroke", color)
      .attr("stroke-width", thickness)
      .attr("stroke-linecap", "round")
      .attr("stroke-dasharray", isFrozen ? "6 4" : null)
      .attr("opacity", isFrozen ? 0.45 : isActive ? 0.96 : 0.7);

    // Nexus diamond
    branchG
      .append("polygon")
      .attr(
        "points",
        `${p0.x},${p0.y - 5} ${p0.x + 5},${p0.y} ${p0.x},${p0.y + 5} ${p0.x - 5},${p0.y}`
      )
      .attr("fill", "#fef08a")
      .attr("stroke", "#f59e0b");

    // Terminal orb
    branchG
      .append("circle")
      .attr("cx", p3.x)
      .attr("cy", p3.y)
      .attr("r", isActive ? 7 : 5)
      .attr("fill", color)
      .attr("filter", "url(#d3-glow)");

    branchG
      .append("circle")
      .attr("cx", p3.x)
      .attr("cy", p3.y)
      .attr("r", 2.5)
      .attr("fill", "#ffffff");

    // Label
    const anchor = side === 1 ? "start" : "end";
    const lx = p3.x + side * 14;
    branchG
      .append("text")
      .attr("x", lx)
      .attr("y", p3.y - 2)
      .attr("text-anchor", anchor)
      .attr("fill", isFrozen ? "#94a3b8" : "#f8fafc")
      .attr("font-size", 13)
      .attr("font-weight", 700)
      .text(repo.name);

    branchG
      .append("text")
      .attr("x", lx)
      .attr("y", p3.y + 13)
      .attr("text-anchor", anchor)
      .attr("fill", "#94a3b8")
      .attr("font-size", 10.5)
      .text(`${repo.primaryLang} · ${repo.commits} commits · ★${repo.stargazerCount}`);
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
