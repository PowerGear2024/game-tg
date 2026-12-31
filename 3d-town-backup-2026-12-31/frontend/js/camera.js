/**
 * Smooth 3-mode camera system:
 * 1. overview  — isometric showcase of the full floating island
 * 2. follow    — damped outdoor chase camera with touch/mouse orbit & zoom
 * 3. interior  — wall-safe indoor camera keeping the entire room cleanly framed
 */
import * as THREE from 'three';

const MODES = ['follow', 'overview'];

export class CameraController {
  constructor(canvas) {
    this.canvas = canvas;
    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.2, 260);
    this.mode = 'follow';
    this.prevOutdoorMode = 'follow';

    this.yaw = 0.65;
    this.targetYaw = 0.65;
    this.zoom = 1.0;
    this.targetZoom = 1.0;
    this.doorZoomBoost = 0;

    this.currentPos = new THREE.Vector3(0, 20, 26);
    this.currentLook = new THREE.Vector3(0, 0, 4);
    this.desiredPos = new THREE.Vector3();
    this.desiredLook = new THREE.Vector3();

    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._bindControls();
  }

  _bindControls() {
    const startDrag = (x, y) => {
      this._dragging = true;
      this._lastX = x;
      this._lastY = y;
    };
    const moveDrag = (x) => {
      if (!this._dragging) return;
      const dx = x - this._lastX;
      this._lastX = x;
      this.targetYaw -= dx * 0.0068;
      if (this.mode === 'interior') {
        // Keep interior angle comfortably south-facing so cutaway wall stays in front
        this.targetYaw = Math.max(-0.52, Math.min(0.52, this.targetYaw));
      }
    };
    const endDrag = () => {
      this._dragging = false;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0 || e.pointerType === 'touch') startDrag(e.clientX, e.clientY);
    });
    window.addEventListener('pointermove', (e) => moveDrag(e.clientX));
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.targetZoom = Math.max(0.68, Math.min(1.55, this.targetZoom + e.deltaY * 0.0008));
      },
      { passive: false }
    );
  }

  getYaw() {
    return this.yaw;
  }

  toggleOutdoorMode() {
    if (this.mode === 'interior') return this.mode;
    const idx = MODES.indexOf(this.mode);
    this.mode = MODES[(idx + 1) % MODES.length];
    this.prevOutdoorMode = this.mode;
    return this.mode;
  }

  enterInterior() {
    if (this.mode !== 'interior') {
      this.prevOutdoorMode = this.mode;
    }
    this.mode = 'interior';
    this.targetYaw = 0;
    this.yaw = 0;
    this.targetZoom = 1.0;
    this.doorZoomBoost = 0;
  }

  exitInterior() {
    this.mode = this.prevOutdoorMode || 'follow';
    this.targetYaw = 0.45;
    this.doorZoomBoost = 0;
  }

  setDoorZoom(amount) {
    this.doorZoomBoost = amount;
  }

  snapToTarget(targetPos) {
    this._computeDesired(targetPos);
    this.currentPos.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  _computeDesired(targetPos, roomSize = null) {
    if (this.mode === 'overview') {
      const dist = 84 * this.targetZoom;
      this.desiredPos.set(Math.sin(this.yaw) * dist, 58 * this.targetZoom, Math.cos(this.yaw) * dist);
      this.desiredLook.set(0, -1.5, 2);
      return;
    }

    if (this.mode === 'interior') {
      const rw = roomSize ? roomSize[0] : 11;
      const rd = roomSize ? roomSize[2] : 9;
      const dist = Math.min(11.4, Math.max(8.5, rd * 1.06)) * this.targetZoom;
      const clampedX = Math.max(-rw * 0.3, Math.min(rw * 0.3, targetPos.x * 0.58));
      const clampedZ = Math.max(-rd * 0.25, Math.min(rd * 0.22, targetPos.z * 0.5));
      const elevY = (targetPos.y || 0) * 0.88;
      this.desiredPos.set(
        clampedX + Math.sin(this.yaw) * dist * 0.54,
        7.8 * this.targetZoom + elevY,
        clampedZ + Math.cos(this.yaw) * dist
      );
      this.desiredLook.set(targetPos.x * 0.65, 1.05 + elevY, targetPos.z * 0.55 - 0.3);
      return;
    }

    // Outdoor Follow Camera (isometric angled mobile sweet spot)
    const boost = 1 - this.doorZoomBoost * 0.48;
    const dist = 16.5 * this.targetZoom * boost;
    const height = 13.5 * this.targetZoom * boost;
    this.desiredPos.set(
      targetPos.x + Math.sin(this.yaw) * dist,
      targetPos.y + height,
      targetPos.z + Math.cos(this.yaw) * dist
    );
    this.desiredLook.set(targetPos.x, targetPos.y + 1.15, targetPos.z);
  }

  update(dt, targetPos, roomSize = null) {
    this.yaw += (this.targetYaw - this.yaw) * Math.min(1, dt * 8);
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, dt * 8);
    this._computeDesired(targetPos, roomSize);

    const smooth = 1 - Math.exp(-dt * (this.doorZoomBoost > 0 ? 7.5 : 5.5));
    this.currentPos.lerp(this.desiredPos, smooth);
    this.currentLook.lerp(this.desiredLook, smooth);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }

  resize(width, height) {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }
}
