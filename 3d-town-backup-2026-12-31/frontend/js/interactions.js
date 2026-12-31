/**
 * Proximity interaction detector (2.2m house doors, benches, stove, fireplace,
 * furniture, flowers) and click raycast helper.
 */
import * as THREE from 'three';

export class InteractionDetector {
  constructor(layout) {
    this.layout = layout;
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
  }

  findNearest(roomId, x, z, isSitting = false, y = 0) {
    if (isSitting) {
      return null;
    }

    const candidates = [];

    if (roomId === 'town_main') {
      // House doors (2.2m trigger radius)
      for (const h of this.layout.houses) {
        const [tx, , tz] = h.doorTrigger;
        const [dx, , dz] = h.doorWorld;
        const dist = Math.min(Math.hypot(x - tx, z - tz), Math.hypot(x - dx, z - dz));
        if (dist <= (h.doorInteractRadius || 2.2) + 0.55) {
          candidates.push({
            dist,
            kind: 'enter_house',
            id: h.id,
            icon: '🚪',
            label: `Войти в дом`,
            subtitle: h.name,
          });
        }
      }

      // Benches
      for (const b of this.layout.benches || []) {
        const dist = Math.hypot(x - b.position[0], z - b.position[2]);
        if (dist <= 2.25) {
          candidates.push({
            dist,
            kind: 'sit',
            id: b.id,
            icon: '🪑',
            label: 'Сесть на лавочку',
          });
        }
      }

      // Fountain cozy wish interaction
      const f = this.layout.fountain;
      const df = Math.hypot(x - f.position[0], z - f.position[2]);
      if (df <= f.colliderRadius + 1.45) {
        candidates.push({
          dist: df,
          kind: 'decor',
          id: f.id,
          icon: '✨',
          label: 'Бросить монетку',
        });
      }

      // Flower beds
      for (const bed of this.layout.flowerBeds || []) {
        const d = Math.hypot(x - bed.position[0], z - bed.position[2]);
        if (d <= bed.radius + 1.25) {
          candidates.push({
            dist: d,
            kind: 'decor',
            id: bed.id,
            icon: '🌸',
            label: 'Полюбоваться цветами',
          });
        }
      }
      // Resource gathering nodes (wood, stone, fish)
      for (const n of this.layout.resourceNodes || []) {
        const d = Math.hypot(x - n.position[0], z - n.position[2]);
        if (d <= (n.radius || 2.4)) {
          const icon = n.kind === 'fish' ? '🎣' : n.kind === 'wood' ? '🪓' : '⛏️';
          candidates.push({
            dist: d,
            kind: 'gather',
            id: n.id,
            icon,
            label: n.label,
          });
        }
      }
    } else {
      const interior = this.layout.interiors[roomId];
      if (!interior) return null;
      const curFloor = interior.floor2 && y >= interior.floor2.y * 0.55 ? 2 : 1;

      // Exit door (only on floor 1)
      if (curFloor === 1) {
        const ex = interior.exitDoor;
        const dExit = Math.hypot(x - ex.trigger[0], z - ex.trigger[2]);
        if (dExit <= (ex.interactRadius || 2.2)) {
          candidates.push({
            dist: dExit,
            kind: 'exit_house',
            id: roomId,
            icon: '🚪',
            label: 'Выйти',
          });
        }
      }

      // Interior interactive stations filtered by current floor
      for (const inter of interior.interactions || []) {
        const interFloor = inter.floor || 1;
        if (interFloor !== curFloor) continue;
        const dist = Math.hypot(x - inter.position[0], z - inter.position[2]);
        if (dist <= (inter.radius || 2.1)) {
          let icon = '✨';
          let kind = inter.type;
          if (inter.type === 'stove') icon = '🍳';
          else if (inter.type === 'fireplace') icon = '🔥';
          else if (inter.type === 'seat') icon = '🛋️';
          else if (inter.type === 'bed') icon = '🛏️';
          else if (inter.type === 'wardrobe') icon = '👕';
          else if (inter.type === 'table') icon = '🍽️';
          candidates.push({
            dist,
            kind,
            id: inter.id,
            icon,
            label: inter.label,
          });
        }
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.dist - b.dist);
    return candidates[0];
  }

  pickPlayer(clientX, clientY, camera, meshes) {
    if (!meshes || meshes.length === 0) return null;
    this.pointer.x = (clientX / window.innerWidth) * 2 - 1;
    this.pointer.y = -(clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, camera);
    const hits = this.raycaster.intersectObjects(meshes, true);
    for (const hit of hits) {
      if (hit.object.userData && hit.object.userData.playerId !== undefined) {
        return hit.object.userData.playerId;
      }
    }
    return null;
  }
}
