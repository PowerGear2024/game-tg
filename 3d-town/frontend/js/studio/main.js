// @ts-check
/**
 * Browser 3D Scene Studio runtime (`studio.html`).
 * Supports OrbitControls, TransformControls (getHelper), real Kharkiv landmarks, Undo/Redo,
 * Play Mode (WASD walk + trigger zones), localStorage draft save, and scene.json / city.json export.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import {
  PREFAB_CATALOG,
  addNode,
  createEmptyScene,
  createKharkivPresetScene,
  duplicateNode,
  exportCityManifestPatch,
  parseScene,
  removeNode,
  serializeScene,
  toFenixScene,
  updateNode,
} from '../engine/scene-doc.js';
import { StudioLandmarkHost, buildPrefabMesh, disposeObject3D } from './prefabs.js';

/** @typedef {import('../types.js').SceneDocument} SceneDocument */
/** @typedef {import('../types.js').SceneNode} SceneNode */
/** @typedef {import('../types.js').Vec3} Vec3 */

const DRAFT_KEY = '3dtown.studio.scene.v1';
const MAX_UNDO = 40;

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const canvas = /** @type {HTMLCanvasElement} */ ($('studio-canvas'));

// ---------------------------------------------------------------------------
// Scene / Renderer / Controls setup
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#87b8e8');
scene.fog = new THREE.FogExp2('#9ec4e8', 0.002);

const camera = new THREE.PerspectiveCamera(55, 1, 0.2, 600);
camera.position.set(22, 16, 28);

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
orbit.dampingFactor = 0.08;
orbit.target.set(0, 2, -4);
orbit.maxPolarAngle = Math.PI * 0.495;
orbit.update();

const transform = new TransformControls(camera, renderer.domElement);
transform.setSize(0.85);
scene.add(transform.getHelper());

const hemi = new THREE.HemisphereLight('#dbeafe', '#3f4a3c', 0.75);
scene.add(hemi);

const sun = new THREE.DirectionalLight('#fff5e4', 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 180;
const SD = 45;
sun.shadow.camera.left = -SD;
sun.shadow.camera.right = SD;
sun.shadow.camera.top = SD;
sun.shadow.camera.bottom = -SD;
sun.shadow.bias = -0.0005;
scene.add(sun);

const groundGeo = new THREE.PlaneGeometry(200, 200);
const groundMat = new THREE.MeshStandardMaterial({ color: '#486048', roughness: 0.95 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

let grid = new THREE.GridHelper(200, 40, '#64748b', '#334155');
grid.position.y = 0.02;
scene.add(grid);

const nodesRoot = new THREE.Group();
nodesRoot.name = 'studio_nodes';
scene.add(nodesRoot);

const landmarkHost = new StudioLandmarkHost(camera);

// ---------------------------------------------------------------------------
// Studio State
// ---------------------------------------------------------------------------
/** @type {SceneDocument} */
let doc = loadInitialDoc();
/** @type {string | null} */
let selectedId = null;
/** @type {Map<string, THREE.Group>} */
const nodeObjects = new Map();
/** @type {SceneDocument[]} */
const undoStack = [];
/** @type {SceneDocument[]} */
const redoStack = [];
let snapOn = false;
/** @type {'translate' | 'rotate' | 'scale'} */
let toolMode = 'translate';
let playing = false;
/** @type {SceneDocument | null} */
let dragBeforeDoc = null;
/** @type {'scene' | 'fenix' | 'city'} */
let exportTab = 'scene';
let toastTimer = 0;

// Play mode state
/** @type {THREE.Group | null} */
let avatar = null;
let avatarYaw = 0;
const keys = new Set();
const savedCamPos = new THREE.Vector3();
const savedOrbitTarget = new THREE.Vector3();
/** @type {Set<string>} */
const insideTriggers = new Set();

/** @returns {SceneDocument} */
function loadInitialDoc() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return parseScene(raw);
  } catch { /* fall back to preset */ }
  return createKharkivPresetScene();
}

function saveDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, serializeScene(doc));
  } catch { /* ignore quota errors */ }
}

/** @param {SceneDocument} prev */
function pushUndo(prev) {
  undoStack.push(prev);
  if (undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0;
  updateUndoButtons();
}

function updateUndoButtons() {
  /** @type {HTMLButtonElement} */ ($('btn-undo')).disabled = undoStack.length === 0 || playing;
  /** @type {HTMLButtonElement} */ ($('btn-redo')).disabled = redoStack.length === 0 || playing;
}

/** @param {string} text */
function showToast(text, ms = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// Environment & Scene Sync
// ---------------------------------------------------------------------------
function applyEnvironment() {
  const env = doc.environment;
  const h = Math.max(0, Math.min(24, Number(env.skyHour) || 12));
  const daylight = Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
  const dusk = Math.max(0, 1 - Math.abs(daylight - 0.18) / 0.28) * (h > 4 && h < 21 ? 1 : 0);

  const skyNight = new THREE.Color('#0b1224');
  const skyDay = new THREE.Color('#87b8e8');
  const skyDusk = new THREE.Color('#d97757');
  const sky = skyNight.clone().lerp(skyDay, daylight).lerp(skyDusk, dusk * 0.65);

  scene.background = sky;
  if (scene.fog instanceof THREE.FogExp2) {
    scene.fog.color.copy(sky);
    scene.fog.density = Math.max(0, Number(env.fogDensity) || 0);
  }

  const az = ((h - 6) / 12) * Math.PI;
  sun.position.set(Math.cos(az) * 55, Math.max(6, Math.sin(az) * 60), 28);
  sun.intensity = 0.25 + daylight * 2.1;
  sun.color.set('#fff5e4').lerp(new THREE.Color('#ffaa77'), dusk * 0.7);
  hemi.intensity = 0.28 + daylight * 0.6;

  groundMat.color.set(env.groundColor || '#486048');
  grid.visible = Boolean(env.grid) && !playing;

  /** @type {HTMLInputElement} */ ($('env-name')).value = doc.meta.name;
  /** @type {HTMLInputElement} */ ($('env-city')).value = doc.meta.cityId;
  /** @type {HTMLInputElement} */ ($('env-hour')).value = String(h);
  $('env-hour-val').textContent = h.toFixed(2);
  /** @type {HTMLInputElement} */ ($('env-fog')).value = String(env.fogDensity || 0);
  $('env-fog-val').textContent = (env.fogDensity || 0).toFixed(4);
  /** @type {HTMLInputElement} */ ($('env-grid')).checked = Boolean(env.grid);
}

function clearNodeObjects() {
  transform.detach();
  for (const g of nodeObjects.values()) {
    nodesRoot.remove(g);
    disposeObject3D(g);
  }
  nodeObjects.clear();
}

function rebuildSceneObjects() {
  clearNodeObjects();
  for (const node of doc.nodes) {
    const g = buildPrefabMesh(node, landmarkHost);
    nodesRoot.add(g);
    nodeObjects.set(node.id, g);
  }
  if (selectedId && nodeObjects.has(selectedId) && !playing) {
    const obj = nodeObjects.get(selectedId);
    if (obj) transform.attach(obj);
  } else if (selectedId && !nodeObjects.has(selectedId)) {
    selectedId = null;
  }
  applyEnvironment();
  renderHierarchy();
  renderInspector();
  saveDraft();
  updateStats();
}

/** @param {string | null} id */
function selectNode(id) {
  if (playing) return;
  selectedId = id && nodeObjects.has(id) ? id : null;
  const obj = selectedId ? nodeObjects.get(selectedId) : null;
  if (obj) transform.attach(obj);
  else transform.detach();
  renderHierarchy();
  renderInspector();
}

/** @param {'translate' | 'rotate' | 'scale'} mode */
function setToolMode(mode) {
  toolMode = mode;
  transform.setMode(mode);
  $('btn-tool-translate').classList.toggle('active', mode === 'translate');
  $('btn-tool-rotate').classList.toggle('active', mode === 'rotate');
  $('btn-tool-scale').classList.toggle('active', mode === 'scale');
  $('stat-tool').textContent = `Tool: ${mode}`;
}

function toggleSnap() {
  snapOn = !snapOn;
  transform.setTranslationSnap(snapOn ? 0.5 : null);
  transform.setRotationSnap(snapOn ? THREE.MathUtils.degToRad(15) : null);
  transform.setScaleSnap(snapOn ? 0.25 : null);
  const btn = $('btn-snap');
  btn.textContent = snapOn ? 'Snap: On' : 'Snap: Off';
  btn.classList.toggle('active', snapOn);
}

function focusSelected() {
  const obj = selectedId ? nodeObjects.get(selectedId) : null;
  if (!obj) {
    orbit.target.set(0, 2, -4);
    camera.position.set(22, 16, 28);
    orbit.update();
    return;
  }
  const box = new THREE.Box3().setFromObject(obj);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const dist = Math.max(8, Math.max(size.x, size.y, size.z) * 1.9);
  const dir = camera.position.clone().sub(orbit.target).normalize();
  orbit.target.copy(center);
  camera.position.copy(center).addScaledVector(dir, dist);
  orbit.update();
}

/** @param {SceneDocument} nextDoc */
function applyDoc(nextDoc, recordUndo = true) {
  if (recordUndo) pushUndo(doc);
  doc = nextDoc;
  rebuildSceneObjects();
}

/** @param {string} prefabId */
function spawnPrefab(prefabId) {
  if (playing) return;
  const p = orbit.target;
  const res = addNode(doc, {
    prefab: prefabId,
    pos: [Number(p.x.toFixed(2)), prefabId === 'trigger_zone' ? 1.25 : 0, Number(p.z.toFixed(2))],
  });
  pushUndo(doc);
  doc = res.doc;
  const g = buildPrefabMesh(res.node, landmarkHost);
  nodesRoot.add(g);
  nodeObjects.set(res.node.id, g);
  selectedId = res.node.id;
  transform.attach(g);
  renderHierarchy();
  renderInspector();
  saveDraft();
  updateStats();
  showToast(`Додано: ${res.node.name}`);
}

/** @param {string} id */
function deleteNodeById(id) {
  if (playing) return;
  const obj = nodeObjects.get(id);
  if (!obj) return;
  pushUndo(doc);
  doc = removeNode(doc, id);
  if (selectedId === id) {
    transform.detach();
    selectedId = null;
  }
  nodesRoot.remove(obj);
  disposeObject3D(obj);
  nodeObjects.delete(id);
  renderHierarchy();
  renderInspector();
  saveDraft();
  updateStats();
}

function duplicateSelected() {
  if (playing || !selectedId) return;
  const res = duplicateNode(doc, selectedId);
  if (!res) return;
  pushUndo(doc);
  doc = res.doc;
  const g = buildPrefabMesh(res.node, landmarkHost);
  nodesRoot.add(g);
  nodeObjects.set(res.node.id, g);
  selectedId = res.node.id;
  transform.attach(g);
  renderHierarchy();
  renderInspector();
  saveDraft();
  updateStats();
  showToast(`Дубльовано: ${res.node.name}`);
}

function undo() {
  if (playing || undoStack.length === 0) return;
  redoStack.push(doc);
  const prev = undoStack.pop();
  if (!prev) return;
  doc = prev;
  updateUndoButtons();
  rebuildSceneObjects();
}

function redo() {
  if (playing || redoStack.length === 0) return;
  undoStack.push(doc);
  const next = redoStack.pop();
  if (!next) return;
  doc = next;
  updateUndoButtons();
  rebuildSceneObjects();
}

// ---------------------------------------------------------------------------
// TransformControls events
// ---------------------------------------------------------------------------
transform.addEventListener('dragging-changed', (ev) => {
  orbit.enabled = !ev.value;
  if (ev.value) {
    dragBeforeDoc = doc;
  } else if (dragBeforeDoc) {
    pushUndo(dragBeforeDoc);
    dragBeforeDoc = null;
    saveDraft();
  }
});

transform.addEventListener('objectChange', () => {
  if (!selectedId) return;
  const obj = nodeObjects.get(selectedId);
  if (!obj) return;
  /** @type {Vec3} */
  const pos = [round2(obj.position.x), round2(obj.position.y), round2(obj.position.z)];
  /** @type {Vec3} */
  const rot = [round3(obj.rotation.x), round3(obj.rotation.y), round3(obj.rotation.z)];
  /** @type {Vec3} */
  const scale = [round2(Math.max(0.05, obj.scale.x)), round2(Math.max(0.05, obj.scale.y)), round2(Math.max(0.05, obj.scale.z))];
  doc = updateNode(doc, selectedId, { pos, rot, scale });
  syncInspectorVectors(pos, rot, scale);
});

const round2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
const round3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------
// Raycast selection (click vs orbit drag)
// ---------------------------------------------------------------------------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downX = 0;
let downY = 0;

canvas.addEventListener('pointerdown', (ev) => {
  downX = ev.clientX;
  downY = ev.clientY;
});

canvas.addEventListener('pointerup', (ev) => {
  if (playing || ev.button !== 0) return;
  if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 5) return;
  if (transform.dragging) return;
  const rect = canvas.getBoundingClientRect();
  ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
  ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(nodesRoot.children, true);
  let picked = /** @type {string | null} */ (null);
  for (const h of hits) {
    /** @type {THREE.Object3D | null} */
    let cur = h.object;
    while (cur && cur !== nodesRoot) {
      if (cur.userData?.nodeId) {
        picked = String(cur.userData.nodeId);
        break;
      }
      cur = cur.parent;
    }
    if (picked) break;
  }
  selectNode(picked);
});

// ---------------------------------------------------------------------------
// UI Rendering
// ---------------------------------------------------------------------------
function renderPrefabs() {
  const host = $('prefab-list');
  host.innerHTML = '';
  /** @type {Map<string, typeof PREFAB_CATALOG[number][]>} */
  const groups = new Map();
  for (const p of PREFAB_CATALOG) {
    const arr = groups.get(p.category) || [];
    arr.push(p);
    groups.set(p.category, arr);
  }
  for (const [cat, items] of groups) {
    const det = document.createElement('details');
    det.className = 'prefab-group';
    det.open = cat === 'Landmarks' || cat === 'Buildings';
    const sum = document.createElement('summary');
    sum.textContent = `${cat} (${items.length})`;
    det.appendChild(sum);
    const gridEl = document.createElement('div');
    gridEl.className = 'prefab-grid';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'prefab-btn';
      btn.innerHTML = `<span class="prefab-swatch" style="background:${item.defaultColor}"></span>${item.label}`;
      btn.onclick = () => spawnPrefab(item.id);
      gridEl.appendChild(btn);
    }
    det.appendChild(gridEl);
    host.appendChild(det);
  }
}

function renderHierarchy() {
  const host = $('hierarchy');
  host.innerHTML = '';
  $('node-count').textContent = String(doc.nodes.length);
  for (const n of doc.nodes) {
    const row = document.createElement('div');
    row.className = `tree-item${n.id === selectedId ? ' selected' : ''}`;
    row.onclick = () => selectNode(n.id);

    const badge = document.createElement('span');
    badge.className = 'tree-badge';
    badge.textContent = n.kind.slice(0, 3);
    row.appendChild(badge);

    const name = document.createElement('span');
    name.className = 'tree-name';
    name.textContent = n.name;
    row.appendChild(name);

    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'tree-act';
    eye.title = 'Видимість';
    eye.textContent = n.visible === false ? '◌' : '◉';
    eye.onclick = (e) => {
      e.stopPropagation();
      pushUndo(doc);
      doc = updateNode(doc, n.id, { visible: n.visible === false });
      const obj = nodeObjects.get(n.id);
      if (obj) obj.visible = n.visible === false;
      renderHierarchy();
      saveDraft();
    };
    row.appendChild(eye);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'tree-act';
    del.title = 'Видалити';
    del.textContent = '×';
    del.onclick = (e) => {
      e.stopPropagation();
      deleteNodeById(n.id);
    };
    row.appendChild(del);

    host.appendChild(row);
  }
}

/** @param {Vec3} pos @param {Vec3} rot @param {Vec3} scale */
function syncInspectorVectors(pos, rot, scale) {
  const set = (/** @type {string} */ id, /** @type {number} */ val) => {
    const el = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
    if (el && document.activeElement !== el) el.value = String(val);
  };
  set('inp-px', pos[0]); set('inp-py', pos[1]); set('inp-pz', pos[2]);
  set('inp-rx', round2(THREE.MathUtils.radToDeg(rot[0])));
  set('inp-ry', round2(THREE.MathUtils.radToDeg(rot[1])));
  set('inp-rz', round2(THREE.MathUtils.radToDeg(rot[2])));
  set('inp-sx', scale[0]); set('inp-sy', scale[1]); set('inp-sz', scale[2]);
}

function renderInspector() {
  const host = $('inspector');
  const node = selectedId ? doc.nodes.find((n) => n.id === selectedId) : null;
  if (!node) {
    host.innerHTML = '<div class="muted-note">Оберіть об’єкт у сцені або ієрархії, щоб редагувати його координати, поворот, колір і тригер.</div>';
    return;
  }

  host.innerHTML = `
    <div class="field"><label>ID: <code>${node.id}</code> · Prefab: <code>${node.prefab}</code></label></div>
    <div class="field"><label for="inp-name">Назва</label><input id="inp-name" type="text"></div>
    <div class="field">
      <label>Позиція (X / Y / Z)</label>
      <div class="vec3">
        <div class="vec-axis"><span>X</span><input id="inp-px" type="number" step="0.25"></div>
        <div class="vec-axis"><span>Y</span><input id="inp-py" type="number" step="0.25"></div>
        <div class="vec-axis"><span>Z</span><input id="inp-pz" type="number" step="0.25"></div>
      </div>
    </div>
    <div class="field">
      <label>Поворот (°)</label>
      <div class="vec3">
        <div class="vec-axis"><span>X</span><input id="inp-rx" type="number" step="1"></div>
        <div class="vec-axis"><span>Y</span><input id="inp-ry" type="number" step="1"></div>
        <div class="vec-axis"><span>Z</span><input id="inp-rz" type="number" step="1"></div>
      </div>
    </div>
    <div class="field">
      <label>Масштаб</label>
      <div class="vec3">
        <div class="vec-axis"><span>X</span><input id="inp-sx" type="number" step="0.1" min="0.05"></div>
        <div class="vec-axis"><span>Y</span><input id="inp-sy" type="number" step="0.1" min="0.05"></div>
        <div class="vec-axis"><span>Z</span><input id="inp-sz" type="number" step="0.1" min="0.05"></div>
      </div>
    </div>
    <div class="field"><label for="inp-color">Колір</label><input id="inp-color" type="color" style="width:100%;height:28px;padding:1px;border-radius:5px;border:1px solid #30363d;background:#0d1117"></div>
    <label class="check-row"><input id="inp-int-en" type="checkbox"><span>Інтерактивний / тригер</span></label>
    <div class="field"><label for="inp-int-lbl">Текст підказки / тригера</label><input id="inp-int-lbl" type="text"></div>
    <div class="row" style="margin-top:10px">
      <button id="btn-dup" class="btn small" type="button">Дублювати</button>
      <button id="btn-del" class="btn small danger" type="button">Видалити</button>
    </div>
  `;

  /** @type {HTMLInputElement} */ ($('inp-name')).value = node.name;
  /** @type {HTMLInputElement} */ ($('inp-color')).value = node.color || '#d1d5db';
  /** @type {HTMLInputElement} */ ($('inp-int-en')).checked = Boolean(node.interact?.enabled);
  /** @type {HTMLInputElement} */ ($('inp-int-lbl')).value = node.interact?.label || '';
  syncInspectorVectors(node.pos, node.rot, node.scale);

  $('inp-name').onchange = (e) => {
    pushUndo(doc);
    doc = updateNode(doc, node.id, { name: /** @type {HTMLInputElement} */ (e.target).value.trim() || node.name });
    renderHierarchy();
    saveDraft();
  };

  const applyVecs = () => {
    const num = (/** @type {string} */ id, /** @type {number} */ fb) => {
      const v = parseFloat(/** @type {HTMLInputElement} */ ($(id)).value);
      return Number.isFinite(v) ? v : fb;
    };
    /** @type {Vec3} */ const pos = [num('inp-px', node.pos[0]), num('inp-py', node.pos[1]), num('inp-pz', node.pos[2])];
    /** @type {Vec3} */ const rot = [
      THREE.MathUtils.degToRad(num('inp-rx', 0)),
      THREE.MathUtils.degToRad(num('inp-ry', 0)),
      THREE.MathUtils.degToRad(num('inp-rz', 0)),
    ];
    /** @type {Vec3} */ const scale = [
      Math.max(0.05, num('inp-sx', 1)),
      Math.max(0.05, num('inp-sy', 1)),
      Math.max(0.05, num('inp-sz', 1)),
    ];
    pushUndo(doc);
    doc = updateNode(doc, node.id, { pos, rot, scale });
    const obj = nodeObjects.get(node.id);
    if (obj) {
      obj.position.set(pos[0], pos[1], pos[2]);
      obj.rotation.set(rot[0], rot[1], rot[2]);
      obj.scale.set(scale[0], scale[1], scale[2]);
    }
    saveDraft();
  };
  for (const id of ['inp-px', 'inp-py', 'inp-pz', 'inp-rx', 'inp-ry', 'inp-rz', 'inp-sx', 'inp-sy', 'inp-sz']) {
    $(id).onchange = applyVecs;
  }

  $('inp-color').onchange = (e) => {
    const color = /** @type {HTMLInputElement} */ (e.target).value;
    pushUndo(doc);
    doc = updateNode(doc, node.id, { color });
    const old = nodeObjects.get(node.id);
    if (old) {
      nodesRoot.remove(old);
      disposeObject3D(old);
    }
    const g = buildPrefabMesh(doc.nodes.find((n) => n.id === node.id) || node, landmarkHost);
    nodesRoot.add(g);
    nodeObjects.set(node.id, g);
    if (selectedId === node.id && !playing) transform.attach(g);
    saveDraft();
  };

  const applyInteract = () => {
    pushUndo(doc);
    doc = updateNode(doc, node.id, {
      interact: {
        enabled: /** @type {HTMLInputElement} */ ($('inp-int-en')).checked,
        label: /** @type {HTMLInputElement} */ ($('inp-int-lbl')).value,
        action: 'toast',
      },
    });
    saveDraft();
  };
  $('inp-int-en').onchange = applyInteract;
  $('inp-int-lbl').onchange = applyInteract;

  $('btn-dup').onclick = duplicateSelected;
  $('btn-del').onclick = () => deleteNodeById(node.id);
}

// ---------------------------------------------------------------------------
// Play Mode
// ---------------------------------------------------------------------------
function makeAvatar() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.35, 1.0, 6, 12),
    new THREE.MeshStandardMaterial({ color: '#38bdf8', roughness: 0.45 })
  );
  body.position.y = 0.85;
  body.castShadow = true;
  g.add(body);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 12, 12),
    new THREE.MeshStandardMaterial({ color: '#fde68a', roughness: 0.6 })
  );
  head.position.y = 1.65;
  head.castShadow = true;
  g.add(head);
  return g;
}

/** @param {boolean} on */
function setEditorHelpersVisible(on) {
  for (const g of nodeObjects.values()) {
    g.traverse((obj) => {
      if (obj.userData?.editorHelper) obj.visible = on;
    });
  }
}

function togglePlay() {
  playing = !playing;
  const btn = $('btn-play');
  btn.classList.toggle('active', playing);
  btn.textContent = playing ? '■ Stop' : '▶ Play';
  $('play-hud').classList.toggle('hidden', !playing);
  $('stat-mode').textContent = playing ? 'Play Mode' : 'Edit Mode';
  updateUndoButtons();

  if (playing) {
    savedCamPos.copy(camera.position);
    savedOrbitTarget.copy(orbit.target);
    transform.detach();
    orbit.enabled = false;
    grid.visible = false;
    setEditorHelpersVisible(false);
    insideTriggers.clear();
    avatar = makeAvatar();
    avatar.position.set(doc.spawn.x, doc.spawn.y, doc.spawn.z);
    avatarYaw = doc.spawn.rotY || 0;
    avatar.rotation.y = avatarYaw;
    scene.add(avatar);
    showToast('Play Mode: рухайтесь через WASD');
  } else {
    if (avatar) {
      scene.remove(avatar);
      disposeObject3D(avatar);
      avatar = null;
    }
    orbit.enabled = true;
    camera.position.copy(savedCamPos);
    orbit.target.copy(savedOrbitTarget);
    orbit.update();
    grid.visible = Boolean(doc.environment.grid);
    setEditorHelpersVisible(true);
    if (selectedId && nodeObjects.has(selectedId)) {
      const obj = nodeObjects.get(selectedId);
      if (obj) transform.attach(obj);
    }
  }
}

/** @param {number} dt */
function updatePlay(dt) {
  if (!avatar) return;
  const turn = (keys.has('KeyQ') ? 1 : 0) - (keys.has('KeyE') ? 1 : 0);
  avatarYaw += turn * 2.1 * dt;
  const speed = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 12 : 6.5;
  const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const strafe = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  if (fwd || strafe) {
    const sin = Math.sin(avatarYaw);
    const cos = Math.cos(avatarYaw);
    const dx = -sin * fwd + cos * strafe;
    const dz = -cos * fwd - sin * strafe;
    const len = Math.hypot(dx, dz) || 1;
    avatar.position.x += (dx / len) * speed * dt;
    avatar.position.z += (dz / len) * speed * dt;
  }
  avatar.rotation.y = avatarYaw;

  const camDist = 8.5;
  const desired = new THREE.Vector3(
    avatar.position.x + Math.sin(avatarYaw) * camDist,
    avatar.position.y + 4.5,
    avatar.position.z + Math.cos(avatarYaw) * camDist
  );
  camera.position.lerp(desired, Math.min(1, dt * 8));
  camera.lookAt(avatar.position.x, avatar.position.y + 1.4, avatar.position.z);

  for (const n of doc.nodes) {
    if (n.kind !== 'trigger' || n.visible === false) continue;
    const hx = Math.max(0.5, n.scale[0] / 2);
    const hz = Math.max(0.5, n.scale[2] / 2);
    const inside = Math.abs(avatar.position.x - n.pos[0]) <= hx && Math.abs(avatar.position.z - n.pos[2]) <= hz;
    if (inside && !insideTriggers.has(n.id)) {
      insideTriggers.add(n.id);
      showToast(n.interact?.label || n.name, 3200);
    } else if (!inside && insideTriggers.has(n.id)) {
      insideTriggers.delete(n.id);
    }
  }
}

// ---------------------------------------------------------------------------
// Export / Import Modal
// ---------------------------------------------------------------------------
function getExportContent() {
  if (exportTab === 'fenix') return JSON.stringify(toFenixScene(doc), null, 2);
  return exportTab === 'scene'
    ? serializeScene(doc)
    : JSON.stringify(exportCityManifestPatch(doc), null, 2);
}

function openExportModal(tab = /** @type {'scene' | 'fenix' | 'city'} */ ('scene')) {
  exportTab = tab;
  $('tab-scene-json').classList.toggle('active', tab === 'scene');
  $('tab-fenix-json').classList.toggle('active', tab === 'fenix');
  $('tab-city-patch').classList.toggle('active', tab === 'city');
  /** @type {HTMLTextAreaElement} */ ($('export-text')).value = getExportContent();
  $('export-modal').classList.remove('hidden');
}

/** @param {string} filename @param {string} text */
function downloadText(filename, text) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

// ---------------------------------------------------------------------------
// Wire UI events
// ---------------------------------------------------------------------------
$('btn-load-preset').onclick = () => {
  const v = /** @type {HTMLSelectElement} */ ($('preset-select')).value;
  selectedId = null;
  applyDoc(v === 'empty' ? createEmptyScene() : createKharkivPresetScene(), true);
  showToast(v === 'empty' ? 'Завантажено порожню сцену' : 'Завантажено пресет Харкова');
};
$('btn-tool-translate').onclick = () => setToolMode('translate');
$('btn-tool-rotate').onclick = () => setToolMode('rotate');
$('btn-tool-scale').onclick = () => setToolMode('scale');
$('btn-snap').onclick = toggleSnap;
$('btn-undo').onclick = undo;
$('btn-redo').onclick = redo;
$('btn-focus').onclick = focusSelected;
$('btn-play').onclick = togglePlay;
$('btn-export').onclick = () => openExportModal('scene');
$('btn-modal-close').onclick = () => $('export-modal').classList.add('hidden');
$('tab-scene-json').onclick = () => openExportModal('scene');
$('tab-fenix-json').onclick = () => openExportModal('fenix');
$('tab-city-patch').onclick = () => openExportModal('city');
$('btn-copy-export').onclick = async () => {
  try {
    await navigator.clipboard.writeText(getExportContent());
    showToast('Скопійовано в буфер обміну');
  } catch {
    showToast('Не вдалося скопіювати автоматично');
  }
};
$('btn-download-export').onclick = () => {
  const name = exportTab === 'fenix'
    ? `${doc.meta.id || 'scene'}.fenix.scene.json`
    : exportTab === 'scene'
      ? `${doc.meta.id || 'scene'}.scene.json`
      : `${doc.meta.cityId || 'city'}.patch.json`;
  downloadText(name, getExportContent());
};
$('btn-download-scene').onclick = () => downloadText(`${doc.meta.id || 'scene'}.scene.json`, serializeScene(doc));

$('btn-import').onclick = () => /** @type {HTMLInputElement} */ ($('file-import')).click();
$('file-import').onchange = async (ev) => {
  const input = /** @type {HTMLInputElement} */ (ev.target);
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const parsed = parseScene(await file.text());
    selectedId = null;
    applyDoc(parsed, true);
    showToast(`Імпортовано: ${parsed.meta.name}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Помилка імпорту', 4000);
  }
};

$('env-name').onchange = (e) => {
  doc = { ...doc, meta: { ...doc.meta, name: /** @type {HTMLInputElement} */ (e.target).value.trim() || doc.meta.name } };
  saveDraft();
};
$('env-city').onchange = (e) => {
  doc = { ...doc, meta: { ...doc.meta, cityId: /** @type {HTMLInputElement} */ (e.target).value.trim() || 'generic' } };
  saveDraft();
};
$('env-hour').oninput = (e) => {
  doc = { ...doc, environment: { ...doc.environment, skyHour: Number(/** @type {HTMLInputElement} */ (e.target).value) } };
  applyEnvironment();
  saveDraft();
};
$('env-fog').oninput = (e) => {
  doc = { ...doc, environment: { ...doc.environment, fogDensity: Number(/** @type {HTMLInputElement} */ (e.target).value) } };
  applyEnvironment();
  saveDraft();
};
$('env-grid').onchange = (e) => {
  doc = { ...doc, environment: { ...doc.environment, grid: /** @type {HTMLInputElement} */ (e.target).checked } };
  applyEnvironment();
  saveDraft();
};

// Keyboard shortcuts
window.addEventListener('keydown', (ev) => {
  const tag = /** @type {HTMLElement | null} */ (ev.target)?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  if (playing) {
    keys.add(ev.code);
    if (ev.code === 'Space' || ev.code === 'Escape') { ev.preventDefault(); togglePlay(); }
    return;
  }
  if (typing) return;
  if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyZ') {
    ev.preventDefault();
    if (ev.shiftKey) redo(); else undo();
    return;
  }
  if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyY') { ev.preventDefault(); redo(); return; }
  if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyD') { ev.preventDefault(); duplicateSelected(); return; }
  if (ev.code === 'KeyW') setToolMode('translate');
  else if (ev.code === 'KeyE') setToolMode('rotate');
  else if (ev.code === 'KeyR') setToolMode('scale');
  else if (ev.code === 'KeyG') toggleSnap();
  else if (ev.code === 'KeyF') focusSelected();
  else if (ev.code === 'Space') { ev.preventDefault(); togglePlay(); }
  else if ((ev.code === 'Delete' || ev.code === 'Backspace') && selectedId) { ev.preventDefault(); deleteNodeById(selectedId); }
});
window.addEventListener('keyup', (ev) => { keys.delete(ev.code); });

// ---------------------------------------------------------------------------
// Resize & Render Loop
// ---------------------------------------------------------------------------
function resize() {
  const parent = canvas.parentElement;
  if (!parent) return;
  const w = Math.max(1, parent.clientWidth);
  const h = Math.max(1, parent.clientHeight);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);

let lastTime = performance.now();
let frames = 0;
let fpsAcc = 0;

function updateStats() {
  $('stat-nodes').textContent = `Nodes: ${doc.nodes.length}`;
  $('stat-cam').textContent = `Cam: ${camera.position.x.toFixed(1)}, ${camera.position.y.toFixed(1)}, ${camera.position.z.toFixed(1)}`;
}

function tick(now = performance.now()) {
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;

  if (playing) updatePlay(dt);
  else orbit.update();

  renderer.render(scene, camera);

  frames++;
  fpsAcc += dt;
  if (fpsAcc >= 0.5) {
    $('stat-fps').textContent = `FPS: ${Math.round(frames / fpsAcc)}`;
    updateStats();
    frames = 0;
    fpsAcc = 0;
  }
  requestAnimationFrame(tick);
}

renderPrefabs();
rebuildSceneObjects();
resize();
requestAnimationFrame(tick);
