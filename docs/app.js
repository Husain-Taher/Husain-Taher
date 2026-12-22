import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

const DAY_MS = 86_400_000;
const NOW = Date.now();
const GOLDEN_ANGLE = 2.399963229728653;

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

// Three.js scene objects
let scene, camera, renderer, composer, controls;
let multiverseGroup, starfieldPoints;
let galaxyEntries = [];
let flowParticles = [];
let spriteTexture;
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function createGlowSprite() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2
  );
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.22, "rgba(255,255,255,0.78)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.18)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function initThree() {
  const container = document.getElementById("webgl-container");
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight - 130;

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x020308, 0.011);

  camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 400);
  camera.position.set(0, 2, 46);

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;
  controls.minDistance = 12;
  controls.maxDistance = 95;
  controls.autoRotate = false;

  // Post-processing HDR Bloom (with safe fallback if WebGL2/float FBO is unsupported)
  try {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.95, // strength
      0.55, // radius
      0.18  // threshold
    );
    composer.addPass(bloomPass);
  } catch (err) {
    console.warn("EffectComposer/UnrealBloomPass unavailable, using standard renderer:", err);
    composer = null;
  }

  spriteTexture = createGlowSprite();

  // Deep cosmic starfield
  const starCount = 4200;
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const starPalette = [
    new THREE.Color("#f8fafc"),
    new THREE.Color("#fef9c3"),
    new THREE.Color("#a7f3d0"),
    new THREE.Color("#bae6fd"),
    new THREE.Color("#ddd6fe")
  ];

  for (let i = 0; i < starCount; i++) {
    const i3 = i * 3;
    const r = 35 + Math.random() * 140;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPos[i3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    starPos[i3 + 2] = r * Math.cos(phi);

    const c = starPalette[i % starPalette.length];
    starCol[i3] = c.r;
    starCol[i3 + 1] = c.g;
    starCol[i3 + 2] = c.b;
  }

  starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute("color", new THREE.BufferAttribute(starCol, 3));
  const starMat = new THREE.PointsMaterial({
    size: 0.48,
    map: spriteTexture,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexColors: true
  });
  starfieldPoints = new THREE.Points(starGeo, starMat);
  scene.add(starfieldPoints);

  multiverseGroup = new THREE.Group();
  scene.add(multiverseGroup);

  window.addEventListener("resize", onResize);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("click", onCanvasClick);

  animate();
}

function onResize() {
  const container = document.getElementById("webgl-container");
  if (!container) return;
  const w = container.clientWidth;
  const h = container.clientHeight;
  if (w === 0 || h === 0) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  if (composer) composer.setSize(w, h);
}

function onPointerMove(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

  raycaster.setFromCamera(pointer, camera);
  const hitTargets = galaxyEntries.map((g) => g.hitMesh);
  const hits = raycaster.intersectObjects(hitTargets, false);

  const tooltip = document.getElementById("tooltip");
  if (hits.length > 0) {
    const repo = hits[0].object.userData.repo;
    renderer.domElement.style.cursor = "pointer";
    tooltip.classList.remove("hidden");
    tooltip.innerHTML = `<strong>${repo.name}</strong><br/><span style="color:#94a3b8">${
      repo.primaryLang
    } · ${repo.commits} commits · ${repo.stargazerCount} stars</span><br/><small>${
      repo.description || "Click to inspect this universe"
    }</small>`;
    tooltip.style.left = `${e.clientX - rect.left + 16}px`;
    tooltip.style.top = `${e.clientY - rect.top - 12}px`;
  } else {
    renderer.domElement.style.cursor = "grab";
    tooltip.classList.add("hidden");
  }
}

function onCanvasClick() {
  raycaster.setFromCamera(pointer, camera);
  const hitTargets = galaxyEntries.map((g) => g.hitMesh);
  const hits = raycaster.intersectObjects(hitTargets, false);
  if (hits.length > 0) {
    openInspector(hits[0].object.userData.repo);
  }
}

function trunkPointAt(t) {
  const y = -16 + t * 32;
  const x = Math.sin(t * Math.PI * 1.6) * 0.85;
  const z = Math.cos(t * Math.PI * 1.2) * 0.5;
  return new THREE.Vector3(x, y, z);
}

function buildMultiverse3D() {
  // Clear previous
  while (multiverseGroup.children.length > 0) {
    const obj = multiverseGroup.children[0];
    multiverseGroup.remove(obj);
  }
  galaxyEntries = [];
  flowParticles = [];
  document.getElementById("labels-layer").innerHTML = "";

  const visible = getFilteredRepos();
  updateStats();

  // 1. Braided 3D Sacred Timeline Trunk (10 glowing plasma strands)
  const trunkStrands = [
    { amp: 0.55, phase: 0.0, color: "#10b981", op: 0.55 },
    { amp: 0.55, phase: 1.1, color: "#38bdf8", op: 0.45 },
    { amp: 0.38, phase: 2.2, color: "#f59e0b", op: 0.78 },
    { amp: 0.38, phase: 3.3, color: "#34d399", op: 0.75 },
    { amp: 0.22, phase: 4.4, color: "#fde047", op: 0.92 },
    { amp: 0.14, phase: 5.2, color: "#ffffff", op: 0.95 }
  ];

  trunkStrands.forEach((ts) => {
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const base = trunkPointAt(t);
      const taper = 1 - t * 0.65;
      const ang = t * Math.PI * 5 + ts.phase;
      pts.push(
        new THREE.Vector3(
          base.x + Math.cos(ang) * ts.amp * taper,
          base.y,
          base.z + Math.sin(ang) * ts.amp * taper
        )
      );
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(90));
    const mat = new THREE.LineBasicMaterial({
      color: ts.color,
      transparent: true,
      opacity: ts.op,
      blending: THREE.AdditiveBlending
    });
    multiverseGroup.add(new THREE.Line(geo, mat));

    // Flowing plasma particle along trunk
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
    const pMat = new THREE.PointsMaterial({
      size: 0.55,
      map: spriteTexture,
      color: ts.color,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const pt = new THREE.Points(pGeo, pMat);
    multiverseGroup.add(pt);
    flowParticles.push({ mesh: pt, curve, t: Math.random(), speed: 0.08 + Math.random() * 0.06 });
  });

  // 2. 3D Spreading Cosmic Roots & Canopy Filaments
  const rootOrigin = trunkPointAt(0);
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const len = 5.5 + (i % 3) * 2.2;
    const curve = new THREE.CatmullRomCurve3([
      rootOrigin,
      new THREE.Vector3(Math.cos(ang) * len * 0.35, -17.8, Math.sin(ang) * len * 0.35),
      new THREE.Vector3(Math.cos(ang) * len, -20.5, Math.sin(ang) * len)
    ]);
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
    const mat = new THREE.LineBasicMaterial({
      color: i % 2 === 0 ? "#f59e0b" : "#34d399",
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending
    });
    multiverseGroup.add(new THREE.Line(geo, mat));
  }

  const crownOrigin = trunkPointAt(1);
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2;
    const len = 5 + (i % 3) * 2;
    const curve = new THREE.CatmullRomCurve3([
      crownOrigin,
      new THREE.Vector3(Math.cos(ang) * len * 0.4, 18.2, Math.sin(ang) * len * 0.4),
      new THREE.Vector3(Math.cos(ang) * len, 21.0, Math.sin(ang) * len)
    ]);
    const geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
    const mat = new THREE.LineBasicMaterial({
      color: i % 3 === 0 ? "#38bdf8" : i % 2 === 0 ? "#34d399" : "#fef08a",
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending
    });
    multiverseGroup.add(new THREE.Line(geo, mat));
  }

  // 3. Repository Branches + Expanding Skill-Colored Spiral Galaxies
  const labelsLayer = document.getElementById("labels-layer");

  visible.forEach((repo, idx) => {
    const tTrunk = visible.length === 1 ? 0.5 : 0.06 + (idx / (visible.length - 1)) * 0.88;
    const origin = trunkPointAt(tTrunk);
    const side = idx % 2 === 0 ? -1 : 1;

    const ageYears = Math.max(0.2, (NOW - repo.createdAtMs) / (365 * DAY_MS));
    const commitFactor = Math.min(1, Math.log10(repo.commits + 1) / 2.8);
    const reachX = 11.5 + Math.min(4.2, ageYears * 1.1) + commitFactor * 5.5;
    const depthZ = Math.sin(idx * 1.35) * 4.2;
    const rise = 2.1 + (idx % 3) * 0.85;

    const p1 = new THREE.Vector3(
      origin.x + side * reachX * 0.28,
      origin.y + rise * 0.55,
      origin.z + depthZ * 0.28
    );
    const p2 = new THREE.Vector3(
      origin.x + side * reachX * 0.65,
      origin.y + rise * 1.12,
      origin.z + depthZ * 0.65
    );
    const tip = new THREE.Vector3(
      origin.x + side * reachX,
      origin.y + rise * 0.82,
      origin.z + depthZ
    );

    const isFrozen = repo.status === "frozen";
    const isActive = repo.status === "active";
    const primaryCol = new THREE.Color(isFrozen ? "#7dd3fc" : repo.color);
    const secondaryCol = new THREE.Color(
      isFrozen ? "#94a3b8" : repo.skills[1]?.color || "#fde047"
    );

    // 3 braided plasma filaments per repository branch
    for (let s = 0; s < 3; s++) {
      const off = (s - 1) * 0.22;
      const bCurve = new THREE.CatmullRomCurve3([
        origin,
        new THREE.Vector3(p1.x, p1.y + off, p1.z),
        new THREE.Vector3(p2.x, p2.y - off, p2.z),
        tip
      ]);
      const geo = new THREE.BufferGeometry().setFromPoints(bCurve.getPoints(36));
      const mat = new THREE.LineBasicMaterial({
        color: s === 0 ? "#ffffff" : s === 1 ? primaryCol : secondaryCol,
        transparent: true,
        opacity: isFrozen ? 0.28 : s === 0 ? 0.85 : 0.62,
        blending: THREE.AdditiveBlending
      });
      multiverseGroup.add(new THREE.Line(geo, mat));

      if (isActive && s === 1) {
        const sparkGeo = new THREE.BufferGeometry();
        sparkGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
        const sparkMat = new THREE.PointsMaterial({
          size: 0.45,
          map: spriteTexture,
          color: "#fef08a",
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const spark = new THREE.Points(sparkGeo, sparkMat);
        multiverseGroup.add(spark);
        flowParticles.push({ mesh: spark, curve: bCurve, t: Math.random(), speed: 0.16 + Math.random() * 0.1 });
      }
    }

    // 3D Procedural Spiral Galaxy at `tip` colored by the repo's skills
    const galaxyGroup = new THREE.Group();
    galaxyGroup.position.copy(tip);
    galaxyGroup.rotation.x = (Math.random() - 0.5) * 0.8;
    galaxyGroup.rotation.z = (Math.random() - 0.5) * 0.8;

    const gCount = isFrozen ? 180 : 380;
    const gRadius = 1.6 + Math.min(1.6, Math.log2(repo.commits + 2) * 0.22);
    const gGeo = new THREE.BufferGeometry();
    const gPos = new Float32Array(gCount * 3);
    const gCol = new Float32Array(gCount * 3);
    const arms = Math.max(2, Math.min(4, repo.skills.length || 2));

    for (let i = 0; i < gCount; i++) {
      const i3 = i * 3;
      const r = Math.pow(Math.random(), 0.8) * gRadius;
      const spin = r * 2.1;
      const armAng = ((i % arms) / arms) * Math.PI * 2;
      const scatter = (1 - r / gRadius * 0.4) * 0.28;

      gPos[i3] = Math.cos(armAng + spin) * r + (Math.random() - 0.5) * scatter;
      gPos[i3 + 1] = (Math.random() - 0.5) * 0.22;
      gPos[i3 + 2] = Math.sin(armAng + spin) * r + (Math.random() - 0.5) * scatter;

      const skillCol = repo.skills[i % Math.max(1, repo.skills.length)]?.color;
      const targetCol = isFrozen
        ? primaryCol
        : skillCol
        ? new THREE.Color(skillCol)
        : secondaryCol;

      const mixed = new THREE.Color("#ffffff").lerp(targetCol, Math.min(1, r / (gRadius * 0.65)));
      gCol[i3] = mixed.r;
      gCol[i3 + 1] = mixed.g;
      gCol[i3 + 2] = mixed.b;
    }

    gGeo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
    gGeo.setAttribute("color", new THREE.BufferAttribute(gCol, 3));
    const gMat = new THREE.PointsMaterial({
      size: 0.24,
      map: spriteTexture,
      transparent: true,
      opacity: isFrozen ? 0.45 : 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true
    });
    const gPoints = new THREE.Points(gGeo, gMat);
    galaxyGroup.add(gPoints);

    // Invisible hit sphere for raycasting
    const hitGeo = new THREE.SphereGeometry(gRadius * 0.95, 12, 12);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.userData.repo = repo;
    galaxyGroup.add(hitMesh);

    multiverseGroup.add(galaxyGroup);

    // Projected HTML label (truncated cleanly; full name on hover & inspector)
    const shortName = repo.name.length > 24 ? `${repo.name.slice(0, 23)}…` : repo.name;
    const labelEl = document.createElement("div");
    labelEl.className = "galaxy-label";
    labelEl.innerHTML = `<span class="g-name">${shortName}</span><span class="g-meta">${repo.primaryLang} · ${repo.commits} commits</span>`;
    labelEl.onclick = () => openInspector(repo);
    labelsLayer.appendChild(labelEl);

    galaxyEntries.push({
      repo,
      galaxyGroup,
      hitMesh,
      labelEl,
      spinSpeed: isFrozen ? 0.05 : isActive ? 0.35 : 0.15
    });
  });
}

function updateLabels() {
  const container = document.getElementById("webgl-container");
  if (!container) return;
  const w = container.clientWidth;
  const h = container.clientHeight;
  const tempV = new THREE.Vector3();

  const projected = [];
  galaxyEntries.forEach(({ galaxyGroup, labelEl }) => {
    galaxyGroup.getWorldPosition(tempV);
    tempV.y += 1.45;
    tempV.project(camera);

    if (tempV.z > 1) {
      labelEl.style.opacity = "0";
      return;
    }

    const rawX = (tempV.x * 0.5 + 0.5) * w;
    const rawY = (-tempV.y * 0.5 + 0.5) * h;
    // Push label slightly outward from center trunk
    const x = rawX + (rawX >= w / 2 ? 18 : -18);
    projected.push({
      labelEl,
      x,
      y: rawY,
      w: labelEl.offsetWidth || 160,
      h: labelEl.offsetHeight || 34
    });
  });

  // 2D collision-avoidance pass so labels never overlap
  projected.sort((a, b) => a.y - b.y);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < projected.length; i++) {
      for (let j = i + 1; j < projected.length; j++) {
        const a = projected[i];
        const b = projected[j];
        const overlapX = Math.abs(a.x - b.x) < (a.w + b.w) * 0.48;
        const overlapY = Math.abs(a.y - b.y) < (a.h + b.h) * 0.55;
        if (overlapX && overlapY) {
          const push = ((a.h + b.h) * 0.55 - Math.abs(a.y - b.y)) * 0.55 + 2;
          a.y -= push;
          b.y += push;
        }
      }
    }
  }

  projected.forEach(({ labelEl, x, y }) => {
    labelEl.style.left = `${x}px`;
    labelEl.style.top = `${y}px`;
    labelEl.style.opacity = "0.94";
  });
}

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = clock.getDelta();

  if (starfieldPoints) {
    starfieldPoints.rotation.y += dt * 0.008;
  }

  galaxyEntries.forEach((g) => {
    g.galaxyGroup.rotation.y += dt * g.spinSpeed;
  });

  flowParticles.forEach((fp) => {
    fp.t = (fp.t + dt * fp.speed) % 1;
    const pos = fp.curve.getPointAt(fp.t);
    const attr = fp.mesh.geometry.attributes.position;
    attr.setXYZ(0, pos.x, pos.y, pos.z);
    attr.needsUpdate = true;
  });

  controls.update();
  updateLabels();
  if (composer) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

// Data & UI Logic
async function init() {
  initThree();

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
    document.getElementById("linkedin-link").href = state.config.linkedinUrl;
  }
  if (state.config.username) {
    document.getElementById("github-link").href = `https://github.com/${state.config.username}`;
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
        "#a78bfa";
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
          skills.push({ name: t, color: "#fde047" });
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
  buildMultiverse3D();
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
    .slice(0, 12)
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
      buildMultiverse3D();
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

function openInspector(repo) {
  const panel = document.getElementById("inspector");
  const content = document.getElementById("inspector-content");
  const statusMap = {
    active: "Active",
    quiet: "Quiet",
    frozen: "Frozen (Archived)"
  };

  content.innerHTML = `
    <h2>${repo.name}</h2>
    <span class="badge">${statusMap[repo.status]}</span>
    <p class="desc">${repo.description || "No description provided."}</p>
    <div class="meta-grid">
      <div class="meta-card"><span>Primary Language</span><strong>${repo.primaryLang}</strong></div>
      <div class="meta-card"><span>Commits</span><strong>${repo.commits}</strong></div>
      <div class="meta-card"><span>Stars</span><strong>${repo.stargazerCount}</strong></div>
      <div class="meta-card"><span>Created</span><strong>${new Date(repo.createdAtMs).toISOString().slice(0, 10)}</strong></div>
      <div class="meta-card"><span>Last Push</span><strong>${new Date(repo.pushedAtMs).toISOString().slice(0, 10)}</strong></div>
      <div class="meta-card"><span>Forks</span><strong>${repo.forkCount ?? 0}</strong></div>
    </div>
    <strong style="font-size:12px;color:#94a3b8;">Galaxy Skills &amp; Topics</strong>
    <div class="badge-list">
      ${repo.skills.map((s) => `<span class="badge" style="border-color:${s.color}66">${s.name}</span>`).join("")}
    </div>
    <a class="open-link" href="${repo.url}" target="_blank" rel="noopener noreferrer">Open Universe on GitHub</a>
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

  const statusMap = { active: "Active", quiet: "Quiet", frozen: "Frozen" };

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
    buildMultiverse3D();
    renderTable();
  };

  const playBtn = document.getElementById("play-btn");
  playBtn.onclick = () => {
    if (state.playing) {
      clearInterval(state.playTimer);
      state.playing = false;
      playBtn.textContent = "Replay";
      return;
    }
    state.playing = true;
    playBtn.textContent = "Pause";
    if (Number(slider.value) >= 100) slider.value = "0";

    state.playTimer = setInterval(() => {
      let val = Number(slider.value) + 2;
      if (val >= 100) {
        val = 100;
        clearInterval(state.playTimer);
        state.playing = false;
        playBtn.textContent = "Replay";
      }
      slider.value = String(val);
      slider.oninput();
    }, 120);
  };

  document.getElementById("search-input").oninput = (e) => {
    state.search = e.target.value;
    buildMultiverse3D();
    renderTable();
  };

  document.querySelectorAll("#status-filters .chip").forEach((btn) => {
    btn.onclick = () => {
      document
        .querySelectorAll("#status-filters .chip")
        .forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.selectedStatus = btn.dataset.status;
      buildMultiverse3D();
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

  document.getElementById("reset-zoom-btn").onclick = () => {
    camera.position.set(0, 2, 46);
    controls.target.set(0, 0, 0);
    controls.update();
  };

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
