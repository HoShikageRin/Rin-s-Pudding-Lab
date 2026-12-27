/** 开场镜头：院子 → 右侧门洞 → 室内 → 默认构图。只有画面按钮会跳过。 */
import * as THREE from 'three';
import { doorLocalToWorld } from './scene.room.config.js';

const ease = t => 0.5 - 0.5 * Math.cos(Math.PI * THREE.MathUtils.clamp(t, 0, 1));
const local = (x, y, z) => {
  const p = doorLocalToWorld(x, y, z);
  return [p.x, p.y, p.z];
};
const OPEN_AT = 0.8;
const INSIDE_AT = 4.6;

export function createDoorIntro({ camera, controls, roomDoor, yard, room, skipButton, onCue, onRestore, allow }) {
  const state = { played: false, running: false, time: 0, saved: null, keys: null,
    lastFrame: null, doorOpened: false, entranceCued: false };
  const look = new THREE.Vector3();
  const walk = !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let frontWall = null;
  let frontWasVisible = true;
  let windowGroup = null;

  function cue(kind) {
    try { onCue?.(kind); } catch (_) { /* Audio must never interrupt the picture. */ }
  }
  function save() {
    if (state.saved) return;
    state.saved = { pos: camera.position.clone(), quat: camera.quaternion.clone(),
      target: controls.target.clone(), enabled: controls.enabled };
    frontWall = room?.group.getObjectByName('roomFrontWall') || null;
    if (frontWall) frontWasVisible = frontWall.visible;
    // The window group contains the dessert diorama that lives behind the back
    // wall (z < backZ). While the camera is still outside the house it can be
    // seen floating past the back-right corner, so keep it hidden until we are
    // inside the room; the frame/glass/weather reappear with it.
    windowGroup = room?.group.getObjectByName('window') || null;
    if (windowGroup) windowGroup.visible = false;
    // The gaze leads the turn. Stay near eye height until clear of the door.
    state.keys = [
      { t: 0, pos: local(-.78, 3.55, 8.6), look: local(.08, 3.04, -.5) },
      { t: 1.65, pos: local(-.41, 3.47, 5.6), look: local(.04, 2.99, -1.8) },
      { t: 3.55, pos: local(0, 3.42, 0), look: [3.4, .99, -.23] },
      { t: INSIDE_AT, pos: local(-.47, 3.4, -2.65), look: [1.05, .56, .33] },
      { t: 5.65, pos: [4.15, 1.89, 2.24], look: [0, .29, .15] },
      { t: 6.85, pos: [2.14, 3.23, 7.34], look: [0, .1, 0] },
      { t: 8.9, pos: state.saved.pos.toArray(), look: state.saved.target.toArray() },
    ];
    // Time-aware tangents shared by both segments: no stop at intermediate keys.
    for (const [i,key] of state.keys.entries()) {
      const prev=state.keys[i-1], next=state.keys[i+1];
      for (const prop of ['pos','look']) {
        key[prop+'Velocity'] = prev && next
          ? next[prop].map((v,j)=>(v-prev[prop][j])/(next.t-prev.t)) : [0,0,0];
      }
    }
  }
  function sample(out, a, b, prop, u) {
    const span=b.t-a.t, blend=u*u*(3-2*u);
    for(let j=0;j<3;j++) {
      const drift = (1-u)*a[prop+'Velocity'][j] - u*b[prop+'Velocity'][j];
      out.setComponent(j, THREE.MathUtils.lerp(a[prop][j],b[prop][j],blend) + span*u*(1-u)*drift);
    }
  }
  function pose(pos, target) {
    camera.position.set(...pos);
    look.set(...target);
    camera.lookAt(look);
  }
  function finish(landed) {
    if (state.played && !state.running) return;
    state.running = false;
    state.played = true;
    state.lastFrame = null;
    if (skipButton) {
      skipButton.hidden = true;
      skipButton.parentElement.classList.remove('intro-playing');
    }
    if (state.saved) {
      camera.position.copy(state.saved.pos);
      camera.quaternion.copy(state.saved.quat);
      controls.target.copy(state.saved.target);
      controls.enabled = state.saved.enabled;
    }
    if (frontWall) frontWall.visible = frontWasVisible;
    if (windowGroup) windowGroup.visible = true;
    onRestore?.();
    yard?.setVisible(false);
    const closing = roomDoor.isOpen;
    roomDoor.setOpen(false);
    if (closing) cue('door-close');
    if (!state.entranceCued) {
      state.entranceCued = true;
      cue(landed ? 'enter' : 'cancel');
    }
  }
  // Keep keyboard activation of this real button accessible. Other keyboard,
  // pointer and wheel events no longer cancel the opening camera.
  skipButton?.addEventListener('click', event => {
    event.stopPropagation();
    if (state.running) finish(false);
  });
  function prime() {
    if (state.played || state.saved) return false;
    save();
    controls.enabled = false;
    yard?.setVisible(true);
    pose(state.keys[0].pos, state.keys[0].look);
    return true;
  }
  function start() {
    if (state.running || state.played) return false;
    save();
    controls.enabled = false;
    yard?.setVisible(true);
    pose(state.keys[0].pos, state.keys[0].look);
    state.running = state.played = true;
    state.time = 0;
    state.lastFrame = performance.now();
    if (skipButton) {
      skipButton.hidden = false;
      skipButton.parentElement.classList.add('intro-playing');
    }
    cue('open');
    return true;
  }
  return {
    get active() { return state.running; },
    get played() { return state.played; },
    get time() { return state.time; },
    get total() { return state.keys?.at(-1).t || 0; },
    prime,
    start,
    tick() {
      if (!state.played) {
        if (allow && !allow()) { finish(false); return false; }
        const overlay = document.getElementById('sceneLoading');
        if (overlay && !overlay.hidden) return true;
        start();
        return state.running;
      }
      if (!state.running) return false;
      const now = performance.now();
      state.time += THREE.MathUtils.clamp((now - state.lastFrame) / 1000, 0, .1);
      state.lastFrame = now;
      const t = state.time;
      if (!state.doorOpened && t >= OPEN_AT) {
        state.doorOpened = true;
        roomDoor.setOpen(true);
        cue('door-open');
      }
      // Keep the wall present while turning inside the room. It is single-sided:
      // after crossing to the default outside pose its back face is culled naturally.
      if (t >= INSIDE_AT) {
        yard?.setVisible(false);
        if (windowGroup) windowGroup.visible = true;
      }
      const keys = state.keys;
      let i = 0;
      while (i < keys.length - 2 && t > keys[i + 1].t) i++;
      const a = keys[i], b = keys[i + 1];
      const u = THREE.MathUtils.clamp((t-a.t)/(b.t-a.t),0,1);
      sample(camera.position,a,b,'pos',u);
      sample(look,a,b,'look',u);
      if (walk && t < 5.8) {
        const weight = ease(t/1.1) * ease((5.8-t)/1.6);
        const phase = t * Math.PI * 1.64;
        camera.position.y += .034 * Math.sin(phase*2) * weight;
        camera.position.z += .047 * Math.sin(phase) * weight;
      }
      camera.lookAt(look);
      if (t >= keys.at(-1).t) { finish(true); return false; }
      return true;
    },
    stop() { finish(false); },
  };
}
