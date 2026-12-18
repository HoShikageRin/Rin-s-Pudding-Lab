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
  const nextPos = new THREE.Vector3();
  const nextLook = new THREE.Vector3();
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
    // The first three positions stay on the doorway centreline. The camera can
    // cross the wall only through the actual opening, after the leaf has opened.
    state.keys = [
      { t: 0, pos: local(-0.5, 3.1, 11), look: local(0, 2.7, 0) },
      { t: 2.1, pos: local(0, 2.9, 4.8), look: local(0, 2.7, -0.6) },
      { t: INSIDE_AT, pos: local(0, 2.8, -2.8), look: [2, 0.7, 1.8] },
      { t: 6.0, pos: [3.5, 3.8, 7.5], look: [0, 0.3, 0] },
      { t: 8.2, pos: state.saved.pos.toArray(), look: state.saved.target.toArray() },
    ];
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
      state.time += Math.max(0, (now - state.lastFrame) / 1000);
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
      const k = ease((t - a.t) / (b.t - a.t));
      camera.position.fromArray(a.pos).lerp(nextPos.fromArray(b.pos), k);
      look.fromArray(a.look).lerp(nextLook.fromArray(b.look), k);
      camera.lookAt(look);
      if (t >= keys.at(-1).t) { finish(true); return false; }
      return true;
    },
    stop() { finish(false); },
  };
}
