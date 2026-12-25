import * as THREE from 'three';

/** Pins only an existing contact patch, expressed in the plate's local frame. */
export class PlateGlue {
  constructor(plate) {
    this.plate = plate; this.enabled = false; this.body = null;
    this.solver = null; this.anchors = []; this.point = new THREE.Vector3();
    this.lastMatrix = new THREE.Matrix4();
  }
  clear() {
    if (this.solver) for (const a of this.anchors) this.solver.setPinned(a.id, false);
    this.anchors = []; this.body = null; this.solver = null;
  }
  setEnabled(value) { this.clear(); this.enabled = !!value; }
  prepare(body) {
    if (!this.enabled || !this.plate.visible || !body?.group?.visible) { this.clear(); return; }
    if (body !== this.body || body.solver !== this.solver) this.clear();
    const solver = body.solver;
    if (!solver) return;
    this.plate.updateWorldMatrix(true, false);
    body.group.updateWorldMatrix(true, false);
    if (this.anchors.length) {
      if (!this.lastMatrix.equals(this.plate.matrixWorld)) body.wake();
      this.lastMatrix.copy(this.plate.matrixWorld);
      return;
    }
    const top = this.plate.geometry.parameters.height / 2;
    const radius = this.plate.geometry.parameters.radiusTop;
    const candidates = [];
    const count = body.phys.bodyNodeCount || solver.nodeCount;
    for (let i = 0; i < count; i++) {
      // Do not take ownership of nodes already fixed by another constraint.
      if (!(solver.invMass[i] > 0)) continue;
      this.point.fromArray(solver.x, i * 3).applyMatrix4(body.group.matrixWorld);
      this.plate.worldToLocal(this.point);
      const gap = this.point.y - top;
      if (gap < -.04 || gap > .15 || Math.hypot(this.point.x, this.point.z) > radius - .04) continue;
      candidates.push({ id: i, position: this.point.clone() });
    }
    if (candidates.length < 3) return;
    this.body = body; this.solver = solver; this.anchors = candidates;
    for (const a of this.anchors) solver.setPinned(a.id, true);
    this.lastMatrix.copy(this.plate.matrixWorld); body.wake();
  }
  project(body) {
    if (!this.enabled || body !== this.body || body.solver !== this.solver || !this.plate.visible) return;
    this.plate.updateWorldMatrix(true, false); body.group.updateWorldMatrix(true, false);
    for (const a of this.anchors) {
      this.point.copy(a.position).applyMatrix4(this.plate.matrixWorld);
      body.group.worldToLocal(this.point);
      const k = a.id * 3;
      this.point.toArray(this.solver.x, k);
      this.point.toArray(this.solver.prev, k);
      this.solver.v[k] = this.solver.v[k + 1] = this.solver.v[k + 2] = 0;
    }
  }
}
