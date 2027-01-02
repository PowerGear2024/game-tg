// @ts-check
/**
 * Three.js prefab builder for the browser 3D Scene Studio.
 * Procedural stylized blocks/props + lazy integration with real Kharkiv Landmarks.
 */
import * as THREE from 'three';

/** @typedef {import('../types.js').SceneNode} SceneNode */

/**
 * Lazily loads `../landmarks/index.js` and caches built landmark geometries/materials
 * so multiple copies of the same landmark share GPU buffers cleanly.
 */
export class StudioLandmarkHost {
  /** @param {THREE.Camera} camera */
  constructor(camera) {
    this.camera = camera;
    /** @type {Promise<any> | null} */ this._loadP = null;
    /** @type {any | null} */ this._lm = null;
    /** @type {THREE.Group} */ this._scratch = new THREE.Group();
    /** @type {Map<string, Promise<THREE.Mesh | null>>} */ this._built = new Map();
    /** @type {boolean} */ this._disposed = false;
  }

  /** @returns {Promise<any | null>} */
  async _ensureLandmarks() {
    if (this._lm) return this._lm;
    if (!this._loadP) {
      this._loadP = import('../landmarks/index.js')
        .then(({ Landmarks }) => {
          if (this._disposed) return null;
          this._lm = new Landmarks({ scene: this._scratch, camera: this.camera, quality: 'high' });
          return this._lm;
        })
        .catch((err) => {
          console.warn('[studio] failed to load landmarks module:', err);
          this._loadP = null;
          return null;
        });
    }
    return this._loadP;
  }

  /**
   * @param {string} prefab
   * @returns {Promise<THREE.Mesh | null>}
   */
  _ensureMesh(prefab) {
    let p = this._built.get(prefab);
    if (!p) {
      p = (async () => {
        const lm = await this._ensureLandmarks();
        if (!lm || this._disposed) return null;
        const rec = { id: prefab, kind: 'landmark', name: prefab, x: 0, z: 0, y: 0, rotY: 0, w: 24, d: 24, h: 16 };
        await lm.addChunk(prefab, [rec]);
        const item = lm.items?.get(prefab);
        const mesh = /** @type {THREE.Mesh | null} */ (item?.mesh || null);
        if (mesh) {
          const ends = mesh.geometry?.userData?.ends;
          const from = item?.from || 0;
          if (Array.isArray(ends) && ends.length >= 3) {
            mesh.geometry.setDrawRange(from, ends[2] - from);
          }
        }
        return mesh;
      })();
      this._built.set(prefab, p);
    }
    return p;
  }

  /**
   * Mount a landmark node immediately with a translucent placeholder, swapping to the real mesh once built.
   * @param {SceneNode} node
   * @param {THREE.Group} target
   */
  mount(node, target) {
    const phGeo = new THREE.BoxGeometry(10, 12, 10);
    const phMat = new THREE.MeshStandardMaterial({
      color: node.color || '#60a5fa',
      transparent: true,
      opacity: 0.35,
      wireframe: true,
    });
    const placeholder = new THREE.Mesh(phGeo, phMat);
    placeholder.position.y = 6;
    target.add(placeholder);

    this._ensureMesh(node.prefab).then((src) => {
      if (this._disposed || !target.parent) return;
      if (!src) return;
      const clone = new THREE.Mesh(src.geometry, src.material);
      clone.castShadow = true;
      clone.receiveShadow = true;
      clone.userData.shared = true;
      target.remove(placeholder);
      phGeo.dispose();
      phMat.dispose();
      target.add(clone);
    });
  }

  dispose() {
    this._disposed = true;
    try { this._lm?.dispose?.(); } catch { /* ignore */ }
    this._lm = null;
    this._built.clear();
  }
}

/**
 * Helper to create a shadow-casting mesh.
 * @param {THREE.BufferGeometry} geo
 * @param {THREE.Material} mat
 * @param {number} [y]
 * @returns {THREE.Mesh}
 */
function part(geo, mat, y = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/**
 * Build a Three.js group representing a SceneNode.
 * @param {SceneNode} node
 * @param {StudioLandmarkHost} landmarkHost
 * @returns {THREE.Group}
 */
export function buildPrefabMesh(node, landmarkHost) {
  const g = new THREE.Group();
  g.name = node.id;
  g.userData.nodeId = node.id;
  g.position.set(node.pos[0], node.pos[1], node.pos[2]);
  g.rotation.set(node.rot[0], node.rot[1], node.rot[2]);
  g.scale.set(node.scale[0], node.scale[1], node.scale[2]);
  g.visible = node.visible !== false;

  const col = new THREE.Color(node.color || '#d1d5db');

  switch (node.prefab) {
    case 'house_cottage': {
      const wall = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 });
      const roof = new THREE.MeshStandardMaterial({ color: '#7c3f2c', roughness: 0.78 });
      const win = new THREE.MeshStandardMaterial({ color: '#8ab4f8', emissive: '#223344', roughness: 0.25 });
      g.add(part(new THREE.BoxGeometry(6.5, 4.2, 5.5), wall, 2.1));
      const r = part(new THREE.ConeGeometry(5.1, 2.8, 4), roof, 5.6);
      r.rotation.y = Math.PI / 4;
      g.add(r);
      const door = part(new THREE.BoxGeometry(1.1, 2.1, 0.12), roof, 1.05);
      door.position.z = 2.76;
      g.add(door);
      for (const sx of [-2.0, 2.0]) {
        const w = part(new THREE.BoxGeometry(1.1, 1.1, 0.12), win, 2.3);
        w.position.set(sx, 2.3, 2.76);
        g.add(w);
      }
      break;
    }
    case 'block_flats': {
      const wall = new THREE.MeshStandardMaterial({ color: col, roughness: 0.88 });
      const trim = new THREE.MeshStandardMaterial({ color: '#6b7280', roughness: 0.8 });
      const band = new THREE.MeshStandardMaterial({ color: '#2b3a4a', roughness: 0.3 });
      g.add(part(new THREE.BoxGeometry(14, 18, 10), wall, 9));
      g.add(part(new THREE.BoxGeometry(14.5, 0.6, 10.5), trim, 18.3));
      for (let f = 1; f <= 5; f++) {
        const b = part(new THREE.BoxGeometry(12.8, 1.1, 10.12), band, f * 3);
        b.castShadow = false;
        g.add(b);
      }
      break;
    }
    case 'shop_kiosk': {
      const body = new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.72 });
      const awning = new THREE.MeshStandardMaterial({ color: col, roughness: 0.65 });
      const glass = new THREE.MeshStandardMaterial({ color: '#7dd3fc', emissive: '#1e3a5f', emissiveIntensity: 0.45, roughness: 0.2 });
      g.add(part(new THREE.BoxGeometry(5.2, 3.2, 3.6), body, 1.6));
      const a = part(new THREE.BoxGeometry(5.6, 0.35, 1.4), awning, 2.95);
      a.position.z = 2.0;
      a.rotation.x = 0.22;
      g.add(a);
      const gl = part(new THREE.BoxGeometry(4.2, 1.5, 0.12), glass, 1.65);
      gl.position.z = 1.82;
      g.add(gl);
      break;
    }
    case 'tree_oak': {
      const trunk = new THREE.MeshStandardMaterial({ color: '#6d4c33', roughness: 0.95 });
      const leaf = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 });
      g.add(part(new THREE.CylinderGeometry(0.28, 0.42, 3.2, 8), trunk, 1.6));
      const c1 = part(new THREE.DodecahedronGeometry(2.1, 1), leaf, 4.3);
      c1.scale.set(1.1, 0.95, 1.1);
      g.add(c1);
      const c2 = part(new THREE.DodecahedronGeometry(1.4, 0), leaf, 5.4);
      c2.position.set(0.8, 5.2, 0.4);
      g.add(c2);
      break;
    }
    case 'bush_cluster': {
      const leaf = new THREE.MeshStandardMaterial({ color: col, roughness: 0.9 });
      g.add(part(new THREE.DodecahedronGeometry(0.85, 0), leaf, 0.65));
      const b1 = part(new THREE.DodecahedronGeometry(0.6, 0), leaf, 0.48);
      b1.position.set(0.7, 0.48, 0.3);
      g.add(b1);
      const b2 = part(new THREE.DodecahedronGeometry(0.55, 0), leaf, 0.45);
      b2.position.set(-0.65, 0.45, -0.2);
      g.add(b2);
      break;
    }
    case 'park_plaza': {
      const slab = new THREE.MeshStandardMaterial({ color: col, roughness: 0.92 });
      const rim = new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.8 });
      const base = part(new THREE.BoxGeometry(16, 0.14, 16), slab, 0.07);
      base.castShadow = false;
      g.add(base);
      const border = part(new THREE.BoxGeometry(16.6, 0.1, 16.6), rim, 0.05);
      border.castShadow = false;
      g.add(border);
      break;
    }
    case 'bench': {
      const wood = new THREE.MeshStandardMaterial({ color: col, roughness: 0.82 });
      const iron = new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.5, roughness: 0.5 });
      g.add(part(new THREE.BoxGeometry(2.2, 0.1, 0.55), wood, 0.48));
      const back = part(new THREE.BoxGeometry(2.2, 0.45, 0.08), wood, 0.82);
      back.position.z = -0.24;
      back.rotation.x = -0.15;
      g.add(back);
      for (const sx of [-0.9, 0.9]) {
        const leg = part(new THREE.BoxGeometry(0.1, 0.48, 0.5), iron, 0.24);
        leg.position.x = sx;
        g.add(leg);
      }
      break;
    }
    case 'lamp_street': {
      const pole = new THREE.MeshStandardMaterial({ color: '#2b303a', metalness: 0.6, roughness: 0.45 });
      const bulb = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 1.4 });
      g.add(part(new THREE.CylinderGeometry(0.08, 0.14, 4.8, 8), pole, 2.4));
      const arm = part(new THREE.BoxGeometry(0.9, 0.09, 0.09), pole, 4.72);
      arm.position.x = 0.4;
      g.add(arm);
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), bulb);
      l.position.set(0.82, 4.56, 0);
      g.add(l);
      break;
    }
    case 'road_strip': {
      const asph = new THREE.MeshStandardMaterial({ color: col, roughness: 0.95 });
      const stripe = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.8 });
      const r = part(new THREE.BoxGeometry(7, 0.08, 20), asph, 0.04);
      r.castShadow = false;
      g.add(r);
      for (let z = -7; z <= 7; z += 4.6) {
        const s = part(new THREE.BoxGeometry(0.18, 0.09, 2.0), stripe, 0.05);
        s.position.z = z;
        s.castShadow = false;
        g.add(s);
      }
      break;
    }
    case 'trigger_zone': {
      const box = new THREE.BoxGeometry(1, 1, 1);
      const fill = new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
      });
      const m = new THREE.Mesh(box, fill);
      m.userData.editorHelper = true;
      g.add(m);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(box),
        new THREE.LineBasicMaterial({ color: col })
      );
      edges.userData.editorHelper = true;
      g.add(edges);
      break;
    }
    case 'point_light': {
      const light = new THREE.PointLight(col, 8, 24, 1.5);
      light.position.y = 0.5;
      g.add(light);
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.35, 12, 12),
        new THREE.MeshBasicMaterial({ color: col })
      );
      orb.position.y = 0.5;
      orb.userData.editorHelper = true;
      g.add(orb);
      break;
    }
    case 'spawn_point': {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.75, 1.15, 24),
        new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.06;
      ring.userData.editorHelper = true;
      g.add(ring);
      const arrow = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.9, 8),
        new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35 })
      );
      arrow.rotation.x = Math.PI / 2;
      arrow.position.set(0, 0.35, -0.75);
      arrow.userData.editorHelper = true;
      g.add(arrow);
      break;
    }
    default: {
      if (node.prefab.startsWith('lm_')) {
        landmarkHost.mount(node, g);
      } else {
        g.add(part(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ color: col }), 1));
      }
      break;
    }
  }

  return g;
}

/**
 * Recursively dispose geometries and materials owned by a subtree (skips shared landmark buffers).
 * @param {THREE.Object3D} root
 */
export function disposeObject3D(root) {
  root.traverse((obj) => {
    const anyObj = /** @type {any} */ (obj);
    if (anyObj.userData?.shared) return;
    if (anyObj.geometry && typeof anyObj.geometry.dispose === 'function') {
      anyObj.geometry.dispose();
    }
    if (anyObj.material) {
      const mats = Array.isArray(anyObj.material) ? anyObj.material : [anyObj.material];
      for (const m of mats) {
        if (m && typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}
