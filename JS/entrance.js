// Keep arrival motion separate from normal grabs and drops. The lift is a
// position offset only: from there the XPBD solver's own gravity, contacts and
// restitution produce the fall, the squash and the bounce. Both physics modes
// therefore use the same real soft-body drop; nothing is animated by hand.
const arrivals = new WeakMap();
const ANTICIPATION = 0.38;

export function startJellyEntrance(body, { gravity = -35, reducedMotion = false, centerX = 0, centerZ = 0 } = {}) {
  cancelJellyEntrance(body);
  if (!body?.solver || reducedMotion || !(gravity < 0)) return false;
  const scale = Math.abs(body.group.scale.y) || 1;
  const height = body.physProfile?.height * scale || 3;
  const lift = Math.min(2.5, Math.max(1.6, height * 0.72));
  body.group.position.x = centerX;
  body.group.position.z = centerZ;
  body.group.position.y += lift;
  body.group.updateMatrixWorld(true);
  body.prevPos.copy(body.group.position);
  body.settleDelay = 0;
  body.solver.v.fill(0);
  body.velocity.set(0, 0, 0);
  body.dragVel.set(0, 0, 0);
  body.lastLandAt = 0;
  body._landPrevAir = false;
  body._landPrevVy = 0;
  body.updateFloor();
  body.wake();
  arrivals.set(body, { age: 0, landAge: null });
  return true;
}

// The center constraint lasts only for arrival. Keep every local deformation,
// and remove only bulk sideways velocity so a landing cannot wander off-center.
export function centerJellyEntrance(body, centerX = 0, centerZ = 0) {
  const entry = arrivals.get(body);
  if (!entry) return;
  if (body.isDragging) { cancelJellyEntrance(body); return; }
  const s = body.solver;
  let vx = 0, vz = 0, mass = 0;
  for (let i = 0; i < s.nodeCount; i++) {
    const m = s.mass[i];
    mass += m; vx += s.v[i * 3] * m; vz += s.v[i * 3 + 2] * m;
  }
  vx /= mass || 1; vz /= mass || 1;
  for (let i = 0; i < s.nodeCount; i++) {
    s.v[i * 3] -= vx; s.v[i * 3 + 2] -= vz;
  }
  body.group.position.x = centerX;
  body.group.position.z = centerZ;
  body.prevPos.x = centerX; body.prevPos.z = centerZ;
  body.velocity.x = body.velocity.z = 0;
  body.dragVel.x = body.dragVel.z = 0;
  body.group.updateMatrixWorld(true);
}

/** Returns true while the short anticipation pause owns the physics frame. */
export function updateJellyEntrance(body, dt, centerX = 0, centerZ = 0) {
  const entry = arrivals.get(body);
  if (!entry) return false;
  if (body.isDragging) { cancelJellyEntrance(body); return false; }
  entry.age += dt;
  centerJellyEntrance(body, centerX, centerZ);
  if (body.lastLandAt > 0 && entry.landAge == null) entry.landAge = entry.age;
  if ((entry.landAge != null && entry.age - entry.landAge > 2.7) || entry.age > 5) arrivals.delete(body);
  return entry.age < ANTICIPATION;
}

export function cancelJellyEntrance(body) {
  if (body) arrivals.delete(body);
}
