import * as THREE from 'three';
/**
 * XpbdBody —— 基于纯 XPBD 顶点求解的果冻软体
 *
 * 与旧实现的区别：
 *   · 不再是「一个整体平移 + 一条衰减曲线乘出来的假位移」
 *   · 每个渲染顶点都绑定到 4 个物理节点，形变来自真正的顶点级 XPBD 求解
 *   · 抓取 = 一组节点被拉向目标点（真正的局部拉伸 / 凹陷）
 *   · 落地 = 节点与地面接触 → 体积约束回弹 → 压扁 + 余震
 */

import { buildJellyGrid } from './jelly.gridmesh.js';
import { buildJellyDelaunay } from './jelly.delaunay.js';
import { bindSurface } from './softbody.mesh.js';
import { createSolver } from './softbody.core.js';

const _tmpV = new THREE.Vector3();
// 重心倾斜用的一次性临时量（避免每帧 new）
const _tiltV = new THREE.Vector3();
const _tiltR = new THREE.Vector3();
const _tmpOff = new THREE.Vector3();
const _tiltAxis = new THREE.Vector3();
const _tiltQ = new THREE.Quaternion();
const _tiltQ2 = new THREE.Quaternion();
const _tiltE = new THREE.Euler();
const _qInv = new THREE.Quaternion();

/** 由 main.js 注入的环境（scene / plate / Config），避免循环依赖 */
export const BodyEnv = {
  scene: null,
  plate: null,
  Config: null,
  ready: false,
  // 房间地板高度（世界坐标）
  roomFloorY: null,
  // 房间四面墙的可活动边界（世界坐标）：{ minX, maxX, minZ, maxZ }
  roomBounds: null,
  // 天花板吊灯（球形障碍）：{ center: Vector3, home: Vector3, radius, push: {x,y,z,n} }
  // 果冻撞到它会被挤开，同时把反作用累计进 push，由 main.js / body 把灯顶得晃一下。
  lampObstacle: null,
  // 落地 / 重摔时回调（音效等外部副作用由 main.js 注入，避免循环依赖）
  onImpact: null,
};

export function setBodyEnv(env) {
  Object.assign(BodyEnv, env);
  BodyEnv.ready = true;
}

export class XpbdBody {
  constructor(meshEntries, autoScale = 1.0, startPos = new THREE.Vector3(0, 0, 0), physicsCurve = null) {
    this.group = new THREE.Group();
    this.baseScale = autoScale;
    this.physicsData = [];

    this.velocity = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.targetPos = new THREE.Vector3(0, -1000, 0);
    this.isDragging = false;
    // 脖子填充强度（0 = 不撑，1 = 撑满包络）。只在真的把果冻拎离盘子时 > 0。
    this._neckFill = 0;
    this.jiggleTime = 0;
    // 松手时是否继承解算器的真实速度（见 release()）
    this._releasedFromDrag = false;
    // 松手后的一小段「让它自己倒」的时间窗（秒）
    this._tiltSettleGrace = 0;

    this.swingPos = new THREE.Vector2(0, 0);
    this.swingVel = new THREE.Vector2(0, 0);

    // ---- 重心质点（第 49 轮）----
    // 用户要的「在中心加一个高密度质量质点」：整块的惯性 / 重力 / 力矩都由它主导，
    // 外层网格只负责果冻自己的拉伸挤压。它**不渲染、不可见**。
    //
    // 实现方式：它不进 XPBD 网格（改节点质量会把整套 alpha 标定全部打乱，
    // 那是几百个预设手感的基准），而是作为「刚体层」的重心——抓取点当支点、
    // 重心当摆锤，重力在两者偏离时产生倾覆力矩，整块因此自然往下垂。
    this._comLocal = new THREE.Vector3(0, 0, 0);   // 重心（身体局部坐标）
    this.tiltQuat = new THREE.Quaternion();        // 整块相对竖直的倾角
    this.tiltOmega = new THREE.Vector3();          // 角速度（世界轴）
    this._grabPivotLocal = null;                   // 抓取点（身体局部坐标）

    this.squash = 0;
    this.squashVel = 0;
    this.wobblePos = new THREE.Vector3();
    this.wobbleVel = new THREE.Vector3();

    this.grabLocal = null;
    this.impactPending = 0;
    this.contactWake = 0;
    // 刚性接触反作用累加器（墙 / 盘面把节点挡回来的位移，见 _applyRigidReaction）
    this._rigidPush = { x: 0, y: 0, z: 0, n: 0 };
    // 抓取模式：'single' = 单顶点（拉扯集中），'area' = 一片区域（范围可调）
    this.grabMode = 'area';
    this.grabRadius = 0.95;   // 相对 bodyRadius 的倍数
    // 拉扯形变程度：0 = 几乎不变形（像夹子夹走），1 = 完全跟手（大幅拉伸）
    this.stretchScale = 0.75;
    this.dragVel = new THREE.Vector3();
    this.grabWorldTarget = new THREE.Vector3();
    this.grabOffsetWorld = new THREE.Vector3();
    this.anchorPos = new THREE.Vector3();
    // 抓取瞬间「抓点」的世界位置：拖拽时用它的位移换算抬升量（倾角的 gate 靠它）
    this._grabStartGroup = new THREE.Vector3();
    // 抓取瞬间「原点 − 抓点」：main.js 冻结的是原点目标，换回抓点要用它
    this._grabOriginOffset = new THREE.Vector3();

    let combinedBox = new THREE.Box3();
    meshEntries.forEach(entry => {
      entry.geo.computeBoundingBox();
      combinedBox.union(entry.geo.boundingBox);
    });
    this.center = new THREE.Vector3();
    combinedBox.getCenter(this.center);
    this.bottomY = combinedBox.min.y - this.center.y;   // 局部最低点（负数）
    this.localBottom = this.bottomY;
    this.topY = combinedBox.max.y - this.center.y;
    this.heightRange = Math.max(0.1, this.topY - this.bottomY);
    {
      const size = combinedBox.getSize(new THREE.Vector3());
      this.bodyRadius = Math.max(size.x, size.z) / 2;
    }

    // ---------- 物理网格 ----------
    // 轮廓优先用「真实车削曲线」：main.js 建本体时会把它挂在 meshEntries[0].profile 上。
    // 没有就用一条保守的近似（保证老代码路径还能跑）。
    // 两者的区别很关键：物理网格必须和渲染出来的果冻是同一个形状，
    // 否则顶点绑定天生是偏的，拉扯时外表会被拉成「不该有的形」。
    this.localBottom = this.bottomY;
    this.physProfile = this._profileFromEntries(meshEntries);
    this._buildPhysics(BodyEnv.Config.gridDetail || 1);

    // 形状记忆的静止位置
    this.restPos = Float64Array.from(this.solver.x);

    // 静止时的质心（用于 recenter）
    this.restCom = this._com();

    // ---- 重心（第 49 轮）----
    // 用户要的是「几何中心一个高密度质点」。真实果冻也确实是重心偏低：
    // 上面那截软、下面那截实，所以重心落在几何中心下方一点。
    // 这里按静止网格算一次质量加权的质心，再把高度压到 72%：
    // 倾覆力矩因此更有「往下坠」的实感，不会像一根均匀棍子那样翻得轻飘飘。
    //
    // 【为什么用 72% 而不是 80%】倾覆到位时重心正好在支点正下方，
    // 下沉深度 = 支点到重心的距离。直接取几何中心（约 55% 高）就太浅，
    // 抬起来几乎看不出高度变化；压到 72% 时，抬手 3 个单位本体大约跟着
    // 上升 1.2 个单位 —— 既有「提起来」的手感，又不至于把脖子抽干。
    // 高阶目标：吊得越低、绕支点转得越多，heightRatio 越接近 1。
    this._comLocal.set(0, 0, 0);
    {
      const x0 = this.solver.x;
      const n0 = this.solver.nodeCount;
      const im = this.solver.invMass;
      let wsum = 0, cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < n0; i++) {
        const m = im[i] > 1e-9 ? 1 / im[i] : 0;
        if (!(m > 0) || !Number.isFinite(m)) continue;
        cx += x0[i * 3] * m;
        cy += x0[i * 3 + 1] * m;
        cz += x0[i * 3 + 2] * m;
        wsum += m;
      }
      if (wsum > 1e-9) {
        // 内部高密度的虚拟重心质点，刚性挂在本体旋转锚点上；网格质量仍由 XPBD 管理。
        this._comLocal.set(cx / wsum, (cy / wsum) * 0.72, cz / wsum);
      }
    }

    // ---------- 物理网格线框（调试用，可开关）----------
    this.wire = null;
    this.wireVisible = false;
    this._buildWire();

    // ---------- 渲染网格 + 顶点绑定 ----------
    meshEntries.forEach(entry => {
      const geo = entry.geo.clone();
      geo.translate(-this.center.x, -this.center.y, -this.center.z);
      const mesh = new THREE.Mesh(geo, entry.mat);
      mesh.castShadow = !entry.isFace;
      mesh.receiveShadow = !entry.isFace;
      if (entry.isFace) mesh.renderOrder = 10;
      this.group.add(mesh);

      const count = geo.attributes.position.count;
      const basePos = geo.attributes.position.array.slice();
      this.physicsData.push({
        isFace: Boolean(entry.isFace),
        isDeco: Boolean(entry.isDeco),
        mesh,
        basePos,
        baseNorm: geo.attributes.normal.array.slice(),
        restInterp: new Float32Array(count * 3),
        bindIds: new Int32Array(count * 4),
        bindWeights: new Float32Array(count * 4),
        count,
        displacements: new Float32Array(count),
        velocities: new Float32Array(count),
      });
      this._bindEntry(this.physicsData[this.physicsData.length - 1]);
    });

    this.group.position.copy(startPos);
    this.applyScaleAndHeight();
    if (BodyEnv.scene) BodyEnv.scene.add(this.group);
    this.prevPos.copy(this.group.position);

    // 【第 58 轮】记下静止网格的体积，作为「揪起来不许变胖」的基线。
    // 必须在这里量（顶点还停在建模位置、脖子填充强度为 0）：
    // 若留到渲染循环里「第一次不拖拽时」再量，玩家一进页面就抓的话，
    // 第一帧已经是揪起状态，基线会被记成一个被撑胖的数，之后永远压不下去。
    this._restMeshVol = 0;
    {
      const restBody = this.physicsData.find(d => !d.isFace && !d.isDeco);
      if (restBody) this._restMeshVol = this._meshVolume(restBody);
    }

    this.time = 0;
    // 休眠判定用：连续安静帧数 + 入静时记下的形状（残余张力拿它做基准，
    // 不能拿建模初始形状 restPos 比，否则落盘造成的永久下沉会让判定永远为真）
    this.quietFrames = 0;
    this.settledPos = null;
    // 参数改完（装饰 / 表情 / 颜色 / 尺寸）先让画面稳住 1~2 秒再开始解算，
    // 避免「每调一下参数就立刻抖一下」。
    // 新建本体（换模型 / 改大小 / 改高度 / 换配色）同样先静置 1.2 秒。
    this.settleDelay = 0;
    this.settle(1.2);
  }

  /**
   * 用本体真实的车削曲线生成「高度 → 半径」表。
   *
   * 为什么要这么做：以前物理网格用的是一条和 LatheGeometry 毫无关系的椭球
   * 近似（底部半径大 5%、顶部还有 0.71 的半径，而真实果冻顶部是收成一点的）。
   * 物理形状和渲染形状不是同一个东西 → 顶点绑定天生偏 →「揪起来时外表异常形变」。
   *
   * @param {Array} meshEntries
   */
  _profileFromEntries(meshEntries) {
    // 注意：meshEntries 里每一条是 { geo, mat, isFace, profile }，
    // 轮廓表挂在 entry.profile 上 —— 之前误把整条 entry 当成轮廓对象读，
    // 结果 prof.samples 是 undefined，一进来就 TypeError。
    const entry = meshEntries.find(e => e && e.profile && Array.isArray(e.profile.samples) && e.profile.samples.length > 3);
    const prof = entry ? entry.profile : null;
    const H = (BodyEnv.Config.heightScale || 1) * 3.8;
    const bottom = this.bottomY;

    if (!prof) {
      // 兜底：收口到一点的抛物线顶（不制造「顶上还有半径」这种假轮廓）
      return {
        bottom,
        height: H,
        radiusAt: (y) => {
          const t = Math.max(0, Math.min(1, (y - bottom) / H));
          return 3.3 * Math.sqrt(Math.max(0.0001, 1 - t * t));
        },
      };
    }

    // 车削曲线在本体的原始坐标里（y 从 0 到 h）。本体几何随后被平移了
    // "-center"，所以曲线点也要跟着平移同一个量，两边才能直接对上：
    //   yLocal = 曲线 y - center.y
    //
    // 【踩过的坑】以前这里是拿「物理高度 H」去反推曲线 y，
    // 但 H（3.8·heightScale）和「包围盒局部跨度」不是一回事：
    // 包围盒把耳朵也算进去了，跨度是 4.09，于是同样的 y 被映射到不同的曲线上，
    // 顶部半径算出 0 → 网格最上一圈塌成一条线 → 退化四面体 → 整块炸开。
    // 现在直接用平移后的采样表，不再做任何反推。
    const samples = prof.samples
      .map(s => ({ y: s.y - this.center.y, r: s.r }))
      .sort((a, b) => a.y - b.y);

    const yMin = samples[0].y;
    const yMax = samples[samples.length - 1].y;
    const height = Math.max(0.2, yMax - yMin);

    return {
      bottom: yMin,
      height,
      /* 物理网格用的「最低点 / 总高」直接取真实轮廓的两端 —— 和渲染完全一致 */
      maxRadius: prof.maxRadius,
      radiusAt: (y) => {
        if (y <= yMin) return samples[0].r;
        if (y >= yMax) return samples[samples.length - 1].r;
        let lo = 0, hi = samples.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (samples[mid].y <= y) lo = mid; else hi = mid;
        }
        const a = samples[lo], b = samples[hi];
        const t = (y - a.y) / Math.max(1e-9, b.y - a.y);
        return Math.max(0, a.r + (b.r - a.r) * t);
      },
    };
  }

  /**
   * 建立 / 重建物理网格（网格精细度滑块直接走这里）
   * @param {number} detail 0.5 ~ 2.0
   */
  _buildPhysics(detail = 1) {
    const prof = this.physProfile;
    const d = Math.max(0.5, Math.min(2.0, detail || 1));
    const rows = Math.max(6, Math.round(12 * d) + 4);
    const cols = Math.max(10, Math.round(14 * d) + 4);

    // 两种拓扑可选（物理面板的「全身 Delaunay 网格」开关）：
    //   grid     —— 极坐标环 + Delaunay 顶盖/底盘（原方案，稳定、开销小）
    //   delaunay —— 全身参数化网格：每个单元用同一条主对角线的 Kuhn 六四面体剖分，
    //               相邻单元在公共面上完全对齐（保形），最外层节点直接取真实轮廓半径。
    //               见 jelly.delaunay.js 顶部注释。
    const useDelaunay = BodyEnv.Config && BodyEnv.Config.meshTopology === 'delaunay';
    let phys;
    if (useDelaunay) {
      phys = buildJellyDelaunay({
        height: prof.height,
        bottom: prof.bottom,
        rows, cols,
        radial: 4,                 // 径向 4 层：软硬层次感需要有「剖面」可分
        radiusAt: prof.radiusAt,
      });
    } else {
      phys = buildJellyGrid({
        height: prof.height,
        bottom: prof.bottom,
        rows, cols,
        radial: 3,
        radiusAt: prof.radiusAt,
      });
    }
    // 物理节点坐标与渲染网格使用同一坐标系（都相对 center）
    const nodes = phys.positions ? Float64Array.from(phys.positions) : Float64Array.from(phys.nodes);
    for (let i = 0; i < phys.nodeCount; i++) {
      nodes[i * 3] -= this.center.x;
      nodes[i * 3 + 2] -= this.center.z;
    }
    phys._pos = Array.from(nodes);
    this.phys = phys;
    // 网格自带 nodeDepth（0 = 表面 / 1 = 最深处）时，软硬层次感才能生效；
    // 极坐标网格没有这个字段，这里按「径向层号」补一份，让两种拓扑一致可用。
    const nodeDepth = phys.nodeDepth ? Float64Array.from(phys.nodeDepth) : this._depthFromProfile(nodes, phys);
    phys.nodeDepth = nodeDepth;
    this.solver = createSolver({
      nodes,
      nodeCount: phys.nodeCount,
      tets: phys.tets, tetCount: phys.tetCount, restVol: phys.restVol,
      edges: phys.edges, edgeCount: phys.edgeCount, restLen: phys.restLen,
      invMass: phys.invMass, totalMass: phys.totalMass,
      nodeDepth,
      anchoredFree: phys.anchoredFree || null,
      surfIds: new Int32Array(0), surfWeights: new Float32Array(0), surfaceCount: 0,
    });
    this.solver.setLayering(
      (BodyEnv.Config.softLayerAmount == null ? 0.55 : BodyEnv.Config.softLayerAmount),
      (BodyEnv.Config.softLayerFraction == null ? 0.70 : BodyEnv.Config.softLayerFraction),
    );
    // 节点集合换了：摇盘惯性力的高度权重表作废，下一帧按新形状重建
    this._shakeWeights = null;
    this.pendingNodes = nodes;
  }

  /**
   * 给没有 nodeDepth 的网格（极坐标版）补一份「离表面多深」：
   * 用「当前半径 / 该高度的轮廓半径」直接算，0 = 表面、1 = 轴心。
   */
  _depthFromProfile(nodes, phys) {
    const prof = this.physProfile;
    const arr = new Float64Array(phys.nodeCount);
    for (let i = 0; i < phys.nodeCount; i++) {
      const x = nodes[i * 3], y = nodes[i * 3 + 1], z = nodes[i * 3 + 2];
      const R = Math.max(1e-4, prof.radiusAt(y));
      arr[i] = Math.min(1, Math.max(0, 1 - Math.hypot(x, z) / R));
    }
    return arr;
  }

  /** 把渲染网格重新绑定到当前物理表面节点 */
  _bindEntry(data) {
    const phys = this.phys;
    const nodes = phys._pos;
    const bind = bindSurface(data.basePos, phys);
    const rest = data.restInterp;
    data.bindIds = bind.ids;
    data.bindWeights = bind.weights;

    // ---- 焊接「同一位置却绑到不同物理节点」的顶点 ----
    // 车削几何（LatheGeometry）绕一圈后首尾各有一列重复顶点，它们的 UV 不同
    // （u=0 / u=1），所以 mergeVertices 不会把它们焊在一起。物理求解时这两列
    // 各自绑到了不同的物理节点，一形变就沿这条子午线错开、裂出一条 1 像素的缝
    // （透出背景）。
    //
    // 【第 28 轮 · 光下的那条硬缝】
    // 只把「绑定」统一还不够：这两列顶点的**法线**是各自按自己那半边几何算的，
    // 法线一差（实测最大 90°），在光照下就显出一条明显的硬边界 —— 也就是用户
    // 截图里那两道纵向接缝。所以这里顺手把同位置顶点的法线也统一成「平均法线」，
    // 并且把焊好的结果记进 data.weldGroups，写回网格时按组再取一次平均，
    // 保证形变过程中两列始终完全一致。
    {
      const R = 1e-4;
      // key → { first: 该位置第一个顶点下标, group: 所属组下标 }
      const seenMap = new Map();
      const ids = data.bindIds, ws = data.bindWeights;
      const groups = [];
      for (let v = 0; v < data.count; v++) {
        const key = Math.round(data.basePos[v * 3] / R) + ',' +
                    Math.round(data.basePos[v * 3 + 1] / R) + ',' +
                    Math.round(data.basePos[v * 3 + 2] / R);
        const rec = seenMap.get(key);
        if (rec === undefined) {
          seenMap.set(key, { first: v, group: groups.length });
          groups.push([v]);
          continue;
        }
        // 复制第一个顶点的绑定到当前位置的顶点
        const f = rec.first;
        for (let k = 0; k < 4; k++) {
          ids[v * 4 + k] = ids[f * 4 + k];
          ws[v * 4 + k] = ws[f * 4 + k];
        }
        groups[rec.group].push(v);
      }
      // 只保留「真的有多份」的组，写回网格时用它同步法线
      data.weldGroups = groups.filter(g => g.length > 1);
    }

    // ---- 静止参照 restInterp ----
    // 【第 28 轮 · 接缝的真正病根】
    // 这里必须用**焊接之后**的绑定（ids / ws），不能用 bind.ids / bind.weights。
    // 以前写的是 bind.ids：于是同一位置的两列顶点虽然绑到了同一批物理节点，
    // 但它们的「静止参照」是各按自己原先那套绑定算出来的 —— 两个参照点差了
    // 0.2~0.6 个世界单位。写回网格时 arr = base + (px - rest)，
    // 两个顶点的 rest 不同 → 位移不同 → 一形变就沿子午线错开，
    // 光下看就是一条从底贯到顶的硬缝。
    for (let v = 0; v < data.count; v++) {
      let px = 0, py = 0, pz = 0;
      for (let k = 0; k < 4; k++) {
        const id = data.bindIds[v * 4 + k], w = data.bindWeights[v * 4 + k];
        px += nodes[id * 3] * w; py += nodes[id * 3 + 1] * w; pz += nodes[id * 3 + 2] * w;
      }
      rest[v * 3] = px; rest[v * 3 + 1] = py; rest[v * 3 + 2] = pz;
    }
  }

  /** 物理网格线框（拓扑可视化） */
  _buildWire() {
    if (this.wire) {
      this.group.remove(this.wire);
      if (this.wire.geometry) this.wire.geometry.dispose();
      this.wire = null;
    }
    const phys = this.phys;
    if (!phys || !phys.skinEdges || phys.skinEdgeCount <= 0) return;
    const nPairs = phys.skinEdgeCount;
    const wirePos = new Float32Array(nPairs * 2 * 3);
    const idx = phys.skinEdges;
    for (let e = 0; e < nPairs; e++) {
      const a = idx[e * 2], b = idx[e * 2 + 1];
      const o = e * 6;
      wirePos[o] = phys.positions[a * 3]; wirePos[o + 1] = phys.positions[a * 3 + 1]; wirePos[o + 2] = phys.positions[a * 3 + 2];
      wirePos[o + 3] = phys.positions[b * 3]; wirePos[o + 4] = phys.positions[b * 3 + 1]; wirePos[o + 5] = phys.positions[b * 3 + 2];
    }
    const wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.BufferAttribute(wirePos, 3));
    const wireMat = new THREE.LineBasicNodeMaterial({
      color: 0xff9a3c, transparent: true, opacity: 0.95,
      // 线段不吃 polygonOffset，靠「沿径向外推一点点」把线浮在表面之上
      depthTest: true, depthWrite: false,
    });
    this.wire = new THREE.LineSegments(wireGeo, wireMat);
    this.wire.frustumCulled = false;
    this.wire.renderOrder = 900;
    this.wire.visible = Boolean(this.wireVisible);
    this.wireNodePairs = idx;
    this.group.add(this.wire);
  }

  /**
   * 只重建物理网格（网格精细度滑块用）：保留果冻位置，重建完先静置再解算
   */
  rebuildPhysics(detail) {
    const prevX = this.solver ? this.solver.x : null;
    const prevPos = prevX ? Float64Array.from(prevX) : null;
    this._buildPhysics(detail);
    // 形状记忆使用新网格的静止形状
    this.restPos = Float64Array.from(this.solver.x);
    // 渲染网格重新绑定
    this.physicsData.forEach(d => this._bindEntry(d));
    this._buildWire();
    this.setWireframe(this.wireVisible);
    this.settle(1.2);
    this._writeMeshes();
    // 【第 58 轮】重建网格后静止体积会变，基线跟着重记一次
    this._restMeshVol = 0;
    {
      const restBody = this.physicsData.find(d => !d.isFace && !d.isDeco);
      if (restBody) this._restMeshVol = this._meshVolume(restBody);
    }
    return prevPos;
  }

  /**
   * 平均动能（只用速度，质量差异已在 invMass 里，这里看整体活跃度）。
   * 用于休眠判定：局部底噪会被平均掉，整块果冻真的在动时数值才明显。
   */
  _meanKinetic() {
    const v = this.solver.v;
    const n = this.solver.nodeCount;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      sum += v[i3] * v[i3] + v[i3 + 1] * v[i3 + 1] + v[i3 + 2] * v[i3 + 2];
    }
    return sum / Math.max(1, n);
  }

  /**
   * 把房间边界（世界坐标）换算成物理节点的局部坐标。
   * 物理节点用的是「相对身体 group」的坐标，所以要减掉整块的位移、除掉缩放。
   * 返回 null 表示没有房间边界（不限制）。
   */
  _localWalls() {
    const b = BodyEnv.roomBounds;
    if (!b) return null;
    const sx = this.group.scale.x || 1;
    const sz = this.group.scale.z || 1;
    const gx = this.group.position.x, gz = this.group.position.z;
    return {
      minX: (b.minX - gx) / sx,
      maxX: (b.maxX - gx) / sx,
      minZ: (b.minZ - gz) / sz,
      maxZ: (b.maxZ - gz) / sz,
    };
  }

  /**
   * 收集场景里的「球形障碍」：目前是天花板吊灯。
   *
   * 吊灯是一个刚体障碍球：果冻被挤到灯的位置时会被推开，
   * 同时我们记录「果冻对灯的反作用」，由 main.js 把灯整体挪开一点点
   * （灯被顶得晃一下，而不是纹丝不动）。这就是牛顿第三定律。
   */
  _buildObstacles() {
    const list = [];
    const lamp = BodyEnv.lampObstacle;      // { center: Vector3, radius: number, push: Vector3, count }
    if (!lamp || !lamp.center) return list;
    const sx = this.group.scale.x || 1;
    const sy = this.group.scale.y || 1;
    const sz = this.group.scale.z || 1;
    const gx = this.group.position.x, gy = this.group.position.y, gz = this.group.position.z;
    // 换算到「物理节点局部坐标」（节点坐标 = 世界坐标 - group 位移，再除缩放）
    list.push({
      x: (lamp.center.x - gx) / sx,
      y: (lamp.center.y - gy) / sy,
      z: (lamp.center.z - gz) / sz,
      r: (lamp.radius || 0.62) / Math.max(sx, 1e-3),
      push: lamp.push,          // 共享同一个对象，求解器会往里累加
      ref: lamp,
    });
    return list;
  }

  /** 计算质心速度（只用于抛掷/音效等，不影响形变） */
  _comVsPrev(dt) {    const c = this._com();
    if (this._prevCom) {
      this.velocity.set((c[0] - this._prevCom[0]) / dt, (c[1] - this._prevCom[1]) / dt, (c[2] - this._prevCom[2]) / dt);
    } else {
      this.velocity.set(0, 0, 0);
    }
    this._prevCom = c;
  }

  /**
   * 残余张力：节点偏离「已经稳定下来的形状」还有多远（用于判断是否该休眠）。
   *
   * 注意：不能和 `restPos`（建模时的初始形状）比 —— 果冻落到盘子上本来就
   * 永久下沉了约 0.19 单位、还被自身重量压扁，拿 restPos 比的话这个值
   * 永远回不到阈值以下，休眠判定会被彻底锁死，物理永不停止（就是「静止自晃」）。
   *
   * 【第 31 轮修正】以前这里退回到 `restPos` 当参照，而 `settledPos` 又只在
   * **睡着的那一刻**才写入 —— 结果第一次入睡失败之后参照就永远是 restPos，
   * 判据恒为 true、quietFrames 每帧被清零，果冻再也睡不着（实测 7 秒内 qf 恒 0）。
   *
   * 现在的做法：维护一个「最近安静形状」的慢跟随参照 `_quietRef`。
   * 只在整块明显安静时（rms 速度很小）才把参照往当前形状拉一点点，
   * 于是重力造成的下沉、被压扁这些**静态**偏移会被慢慢吸收进参照，
   * 而真正的形变（鼓起、被拉长）仍然被量出来。
   */
  _residualTension(rmsHint) {
    const x = this.solver.x;
    const n = this.solver.nodeCount;
    if (!this._quietRef || this._quietRef.length !== n * 3) {
      this._quietRef = Float64Array.from(this.settledPos || x);
    }
    // 安静时把参照往当前形状缓慢跟随（时间常数约 0.5 秒）
    // 阈值取 0.25：真戳一下 rms 是 0.3~2.2，静止极限环只有 0.03~0.09。
    if (rmsHint != null && rmsHint < 0.25) {
      const k = 0.12;
      for (let i = 0; i < n * 3; i++) this._quietRef[i] += (x[i] - this._quietRef[i]) * k;
    }
    let m = 0;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(x[i * 3] - this._quietRef[i * 3]) + Math.abs(x[i * 3 + 1] - this._quietRef[i * 3 + 1]) + Math.abs(x[i * 3 + 2] - this._quietRef[i * 3 + 2]);
      if (d > m) m = d;
    }
    return m > 0.02;
  }

  _com() {
    const x = this.solver.x;
    const n = this.solver.nodeCount;
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < n; i++) {
      sx += x[i * 3]; sy += x[i * 3 + 1]; sz += x[i * 3 + 2];
    }
    return [sx / n, sy / n, sz / n];
  }

  applyScaleAndHeight() {
    const baseS = BodyEnv.Config.puddingScale * this.baseScale;
    this.group.scale.setScalar(baseS);
    const plate = BodyEnv.plate;
    const plateTop = plate && plate.visible !== false
      ? plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2
      : null;
    this.plateTopWorldY = plateTop;
    this.plateRadiusWorld = plateTop == null ? 0 : 4.5 * plate.scale.x;
    // 留一点缝：果冻底面与盘子平面共面时，透射材质会渗出抖动噪点（看起来像一圈虚点）
    this.plateLift = 0.10;
    this._refreshFloorY();
    if (!this.isDragging && this.group.position.y < this.floorY) {
      this.group.position.y = this.floorY;
      this.prevPos.copy(this.group.position);
    }
    this.updateFloor();
  }

  /**
   * 重新计算「整块果冻应该停在哪」。
   *
   * 以前这里只按盘面算：盘子存在时 floorY 永远等于「盘面 + 抬升」，
   * 所以果冻一旦从盘沿滚出去，它还是悬在盘子的高度上下不来，落不到房间地面。
   * 现在按「水平位置是否还在盘子范围内」动态选择支撑面：
   *   · 还在盘子上 → 停在盘面
   *   · 已经离开盘子（滚出去 / 盘子被隐藏）→ 停在房间地面
   */
  _refreshFloorY() {
    const s = this.group.scale.y || 1;
    const plateTop = this.plateTopWorldY;
    const plateR = this.plateRadiusWorld || 0;
    let groundTop;
    if (plateTop == null) {
      // 盘子不存在 → 直接落在房间地面
      groundTop = BodyEnv.roomFloorY == null ? 0 : BodyEnv.roomFloorY;
    } else {
      // 盘子存在：看果冻的水平位置是否还在盘子圆盘上方
      const rr = Math.hypot(this.group.position.x, this.group.position.z);
      const stillOnPlate = rr <= plateR;
      groundTop = stillOnPlate
        ? plateTop
        : (BodyEnv.roomFloorY == null ? plateTop : BodyEnv.roomFloorY);
    }
    this._activeGroundTop = groundTop;
    // 落点 = 支撑面 + 一点点抬升 - 身体最低点（保证底部刚好贴在支撑面上）
    this.floorY = groundTop + this.plateLift - this.bottomY * s;
  }

  /** 把世界地面换算成物理网格的局部 Y */
  updateFloor() {
    const s = this.group.scale.y || 1;
    // 静止贴地时，地面在局部坐标里的高度就是「局部最低点」；
    // 被拎起来时 floorY - position.y < 0 → 地面随之下移，物体自由下落
    this._floorLocal = this.localBottom + (this.floorY - this.group.position.y) / s;
  }

  /** 当前地面在物理局部坐标里的高度 */
  get floorLocal() {
    return this.localBottom + (this.floorY - this.group.position.y) / (this.group.scale.y || 1);
  }

  /** 真实地面（房间地板）在物理局部坐标里的高度 —— 拖拽时唯一有效的那层 */
  get roomFloorLocalY() {
    if (BodyEnv.roomFloorY == null) return null;
    return (BodyEnv.roomFloorY - this.group.position.y) / (this.group.scale.y || 1);
  }

  // ---------------- 交互 ----------------

  /**
   * 戳击（单点按压）
   * @param {THREE.Vector3} worldPoint 世界坐标命中点
   * @param {object} [opts] { radius, strength, dirSign } 半径 / 力度 / 冲击方向
   */
  hit(worldPoint, opts = {}) {
    this.wake();
    const localHit = this.group.worldToLocal(worldPoint.clone());
    this.hitPoint = this.hitPoint || new THREE.Vector3();
    this.hitPoint.copy(localHit);
    // 局部冲击：给附近节点一点向内的速度（力度按 pokeForce 放大）
    const r = Math.max(1.6, opts.radius != null ? opts.radius : (BodyEnv.Config.effectRadius / 100) * 10.0);
    const strength = (opts.strength != null ? opts.strength : 6.5 * BodyEnv.Config.pokeForce);
    const nx = localHit.x, ny = localHit.y, nz = localHit.z;
    // 朝体心方向的冲击
    const cx = 0, cy = ny, cz = 0;
    const dx = cx - nx, dy = cy - ny, dz = cz - nz;
    const dl = Math.hypot(dx, dy, dz) || 1;
    const sgn = opts.dirSign == null ? 1 : opts.dirSign;
    this.solver.addLocalImpulse(nx, ny, nz, dx / dl * strength * sgn, dy / dl * strength * sgn, dz / dl * strength * sgn, r);
    // 戳击后补一次体积修正，避免「戳一下瘪一点」慢慢累积成泄气
    this.solver.preserveVolume(1.0, 0.2);
  }

  /**
   * 勺子拍打：以命中点为中心的一整块区域被压扁
   *   · 作用面是「平面圆盘」而不是单个点：沿法线方向给整片节点注入速度
   *   · 边缘用 smoothstep 衰减，不会出现硬边
   *
   * @param {THREE.Vector3} worldPoint 世界坐标命中点
   * @param {THREE.Vector3} worldNormal 世界法线
   */
  smack(worldPoint, worldNormal, opts = {}) {
    this.wake();
    const localHit = this.group.worldToLocal(worldPoint.clone());
    const nrm = worldNormal.clone().normalize();
    // 法线换到「身体局部坐标」方向（只转方向，不平移）
    const q = this.group.quaternion;
    nrm.applyQuaternion(q.clone().invert());
    const r = Math.max(1.4, opts.radius != null ? opts.radius : (BodyEnv.Config.effectRadius / 100) * 11.0);
    const strength = (opts.strength != null ? opts.strength : 9.0 * BodyEnv.Config.pokeForce);
    this.hitPoint = this.hitPoint || new THREE.Vector3();
    this.hitPoint.copy(localHit);
    const pressed = localHit.clone().addScaledVector(nrm, -strength * 0.06);
    this.solver.addLocalImpulse(
      pressed.x, pressed.y, pressed.z,
      -nrm.x * strength, -nrm.y * strength, -nrm.z * strength,
      r,
    );
    // 拍打是「压扁」，补体积让它回弹而不是凹下去一块
    this.solver.preserveVolume(1.0, 0.25);
    this.swingVel.x += (Math.random() - 0.5) * 0.6;
    this.swingVel.y += (Math.random() - 0.5) * 0.6;
  }

  wake() {
    this.sleeping = false;
    this.idleTime = 0;
  }

  grab(worldPoint) {
    // 用户主动上手 → 立刻恢复解算（参数静置期不能把拖拽也冻住）
    this.settleDelay = 0;
    this.wake();
    const localHit = this.group.worldToLocal(worldPoint.clone());
    this.hitPoint = this.hitPoint || new THREE.Vector3();
    this.hitPoint.copy(localHit);
    this.grabLocal = localHit.clone();          // 抓点在「身体局部坐标」里的位置（不变）
    this.grabWorldTarget.copy(worldPoint);      // 光标当前所在（世界坐标）
    // 整块果冻要跟着光标走：记录抓取瞬间「身体 ↔ 光标」的偏移
    this.grabOffsetWorld.copy(this.group.position).sub(worldPoint);
    this.dragVel.set(0, 0, 0);
    this._grabJustStarted = true;   // 起手第一帧限速，避免瞬间猛冲
    this.anchorPos.copy(this.group.position);
    this._bindGrab(localHit);
    // 立刻把抓取目标定在「当前抓点」，让约束从一开始就咬住这里。
    // 少了这一步，起手第一帧抓点还是自由的，身体会被惯性拽得先往下沉一下。
    this.grabLocalTarget = this.grabLocal.clone();
    // 【第 49 轮】grabBodyTarget 的语义改成「抓点在世界里该在哪」，
    // 不再是「本体原点该去哪」。倾覆力矩要拿真正的支点算，
    // 原点只是被支点拽着走的结果。
    this.grabBodyTarget = worldPoint.clone();
    // 抓取瞬间「原点 − 抓点」的偏移：main.js 那边冻结的是同一个量，
    // 它给过来的位置是原点目标，这里要减掉才能还原成抓点。
    this._grabOriginOffset.copy(this.group.position).sub(worldPoint);
    // 抬升量的基准也必须是「抓点」，否则起手第一帧就凭空多出半个半径的抬升，
    // 倾角会立刻被 gate 放开、整块还没离地就开始翻。
    this._grabStartGroup.copy(this.grabBodyTarget);
    this.grabOffsetWorld.set(0, 0, 0);
    this.impactPending = 0;
    // 揪起来时允许底部轻微形变：盘子对果冻的「托举」改成只在贴地附近生效
    this.liftBottomRelax = 1;
    // 记录抓取瞬间被抓节点的高度基准（整块不再位移，抬升量要按节点算）
    this._grabAnchorWorldY = localHit.y * (this.group.scale.y || 1) + this.group.position.y;
    // 重心倾斜的支点 = 抓取点（手指所在的那一点），见 _applyOrientation
    this._grabPivotLocal = localHit.clone();
    this._recenterCom = null;
  }

  /**
   * 抓取绑定：抓点附近若干节点，按高斯距离给权重
   *
   * 两种模式的区别：
   *   single —— 只钉最近 1 个节点，形变靠约束传导（整块被「拎」起来，自然下垂）
   *   area   —— 一片区域，高斯权重从中心向外平滑衰减（没有生硬边界）
   */
  _bindGrab(point) {
    const x = this.solver.x;
    const n = this.solver.nodeCount;
    const cand = [];
    for (let i = 0; i < n; i++) {
      const dx = x[i * 3] - point.x, dy = x[i * 3 + 1] - point.y, dz = x[i * 3 + 2] - point.z;
      cand.push({ i, d: dx * dx + dy * dy + dz * dz });
    }
    cand.sort((a, b) => a.d - b.d);
    const ids = [];
    const ws = [];

    if (this.grabMode === 'single') {
      // 单点揪起：钉住抓点这一小圈。
      //
      // 用户给的参考图（Blender 软体）是：抓点被拉成一个尖，其余部分自然下垂成泪滴。
      // 如果钉住一大片，被拎起来的就是「一大片壳」，形状是个平顶的大鼓包，
      // 永远出不来那个尖。所以这里把 sigma 收到半径的 0.30 倍：
      // 只带紧贴抓点的两三圈，剩下的下垂完全交给 XPBD 约束去拽。
      //
      // 【第 46 轮】0.18 → 0.30：0.18 只咬住极少数节点，拉出来是一根细针
      // （用户参考图里是「被钩子勾住」的圆润尖，不是针）。0.30 让尖端
      // 有一小片被牢牢钩住，往下自然摊成饱满的泪滴。
      const sigma = (this.bodyRadius || 3.2) * 0.30;
      const sigma2 = 2 * sigma * sigma;
      // 【第 58 轮】40 → 全是这个半径内的节点，权重曲线换成余弦衰减。
      //   原来只钉最近 40 个节点 + (1-t)² 收尾：那 40 个点被钉死，
      //   相邻的点完全自由，网格在它们之间被折出密密麻麻的褶子 ——
      //   截图里头顶那团「揉皱的纸」就是它，而不是参考图的圆润尖。
      //   现在把「抓点盖住的一小片」整体按权重钩住，权重从中心平滑降到 0，
      //   尖端就是一个连续的圆帽，下面的褶子自然消失。
      const N = Math.min(220, cand.length);
      for (let k = 0; k < N; k++) {
        const d2 = cand[k].d;
        if (d2 > sigma2 * 3.0) break;
        const t = Math.sqrt(d2 / (sigma2 * 3.0));   // 0 = 中心，1 = 边缘
        // 余弦钟形：中心 1，边缘 0，且边缘斜率也为 0（不留硬折线）
        const w = 0.5 * (1 + Math.cos(Math.PI * t));
        if (w < 0.01) continue;
        ids.push(cand[k].i);
        ws.push(w);
      }
      if (!ids.length) { ids.push(cand[0].i); ws.push(1); }
    } else {
      // 一片区域：高斯权重，范围由 grabRadius 控制（UI 可调）
      // 权重在边缘平滑趋近 0 → 抓取区与周围是渐变过渡，不会出现图四那种生硬边界
      const gR = Math.max(0.3, Math.min(1.5, this.grabRadius == null ? 0.95 : this.grabRadius));
      const sigma = (this.bodyRadius || 3.2) * (0.12 + 0.18 * gR);
      const sigma2 = 2 * sigma * sigma;
      const N = Math.min(48, cand.length);
      for (let k = 0; k < N; k++) {
        const d2 = cand[k].d;
        if (d2 > sigma2 * 4.5) break;
        const t = d2 / (sigma2 * 4.5);
        const w = Math.exp(-d2 / sigma2) * (1 - t) * (1 - t);
        if (w < 0.004) continue;
        ids.push(cand[k].i);
        ws.push(w);
      }
      if (ids.length === 0) { ids.push(cand[0].i); ws.push(1); }
    }
    this._grabIds = ids;
    this._grabWs = ws;
    this.solver.setGrab(0, ids, ws, [point.x, point.y, point.z], true);
  }

  /** 抓取点跟随鼠标（世界坐标 → 局部） */
  /**
   * 拖拽：光标位置 → (1) 整块果冻跟过去 (2) 抓点相对身体再拉出一段（局部拉伸）
   *
   * 之前的实现只做 (2)，身体原地不动，所以感觉「钉住了」。
   * 现在 (1) 用弹簧驱动 group.position，(2) 交给 XPBD 约束，两者叠加才是真果冻手感。
   */
  moveGrab(worldPoint) {
    if (!this.isDragging) return;
    // main.js 给过来的是「本体原点应该去的地方」（它冻结了 原点−抓点 的偏移）。
    // 这里减回去，换算成「抓点该在哪」——倾覆力矩必须拿真正的支点算。
    this.grabWorldTarget.copy(worldPoint);
    this.grabBodyTarget.copy(worldPoint).sub(this._grabOriginOffset);
  }

  release() {
    this.solver.setGrab(0, [], [], [0, 0, 0], false);
    this.grabLocalTarget = null;
    this.grabBodyTarget = null;
    this._recenterCom = null;
    // 松手立刻取消脖子填充，否则果冻掉回盘子的途中还顶着漏斗形的轮廓
    this._neckFill = 0;
    // 支点没了：倾角交给 _updateTilt 的弹簧分支自己站直
    this._grabPivotLocal = null;
    // 【第 58 轮 · 松手为什么「卡住、不掉下去」】
    //   拖拽期间每帧都把 dragVel 清零（见 update 的 isDragging 分支），
    //   松手那一帧竖直速度是 0，重力要下一帧才开始积累；
    //   偏偏这时倾斜弹簧又开始用 7.5 的阻尼往回扳 —— 两者叠加，
    //   本体看着就是「松了手却停半空、或者只歪一点就僵住」。
    //   现在松手时直接继承解算器的实际速度：被甩出去的果冻继续飞、
    //   被拉住的果冻立刻开始掉，不再有一帧的空白。
    if (this._releasedFromDrag) {
      // 用物理网格的实际平均速度兜底（比 dragVel 更真实：它包含了碰撞被挡回的成分）
      const v = this.solver.v;
      const n = this.solver.nodeCount || 0;
      if (n > 0) {
        let sx = 0, sy = 0, sz = 0;
        for (let i = 0; i < n; i++) {
          sx += v[i * 3]; sy += v[i * 3 + 1]; sz += v[i * 3 + 2];
        }
        this.dragVel.set(sx / n, sy / n, sz / n);
      }
      this._releasedFromDrag = false;
    }
    // 松手后的一小段时间里不要「一帧就站直」：先让它自己倒下去、荡两下，
    // 由 _updateTilt 的弹簧分支慢慢收回。
    this._tiltSettleGrace = 0.12;
  }

  /** 标记「这一帧是从拖拽中松手的」，让 release() 能继承真实速度 */
  _markReleasedFromDrag() { this._releasedFromDrag = true; }

  /** 重置：形状回到静止、位置回到盘子上（按当前参数重新落地） */
  resetShape() {
    this.solver.x.set(this.restPos);
    this.solver.v.fill(0);
    this.solver.setGrab(0, [], [], [0, 0, 0], false);
    this.grabLocalTarget = null;
    this.grabBodyTarget = null;
    this.isDragging = false;
    this._neckFill = 0;
    this.dragVel.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this._prevCom = null;
    this.swingPos.set(0, 0);
    this.swingVel.set(0, 0);
    this.tiltQuat.set(0, 0, 0, 1);
    this.tiltOmega.set(0, 0, 0);
    this._grabPivotLocal = null;
    this.smoothWarm = 0;
    this.group.rotation.set(0, 0, 0);
    this.group.quaternion.identity();
    this.applyScaleAndHeight();
    this.group.position.set(0, this.floorY, 0);
    this.updateFloor();
    this.sleeping = false;
    this.idleTime = 0;
    this._writeMeshes();
  }

  /** 被揪住的那些节点，现在比抓取那一刻高了多少（世界单位） */
  grabLiftWorld() {
    if (!this._grabIds || !this._grabIds.length) return 0;
    const x = this.solver.x;
    let cy = 0;
    for (const id of this._grabIds) cy += x[id * 3 + 1];
    cy /= this._grabIds.length;
    const world = cy * (this.group.scale.y || 1) + this.group.position.y;
    return world - (this._grabAnchorWorldY == null ? world : this._grabAnchorWorldY);
  }

  /** 清空线速度（拖拽开始时避免残留惯性） */  zeroVelocity() {
    this.solver.v.fill(0);
    this.velocity.set(0, 0, 0);
    this._lastGrabWorld = null;
  }

  /** 松手抛掷：把拖拽的位移速度注入到被抓的节点 */
  throwWith(scale) {
    if (!this._grabIds || !this._grabIds.length) return;
    const localTarget = this.grabLocalTarget;
    if (!localTarget || !this.grabLocal) return;
    const dx = localTarget.x - this.grabLocal.x;
    const dy = localTarget.y - this.grabLocal.y;
    const dz = localTarget.z - this.grabLocal.z;
    // 松手瞬间的拉扯方向 → 节点初速度（越软飞得越远）
    // 【第 46 轮】6.0 → 3.6：被钩子勾住时脖子能拉长到 1.95 倍半径（原来是 1.15），
    // 同样的系数会让松手瞬间甩得过猛（直接撞到速度上限、整块乱飞）。
    const k = (0.35 + BodyEnv.Config.bounce * 0.012) * (scale || 1);
    const vx = dx * 3.6 * k, vy = dy * 3.6 * k, vz = dz * 3.6 * k;
    const x = this.solver.x;
    let cx = 0, cy = 0, cz = 0;
    for (const id of this._grabIds) { cx += x[id*3]; cy += x[id*3+1]; cz += x[id*3+2]; }
    cx /= this._grabIds.length; cy /= this._grabIds.length; cz /= this._grabIds.length;
    this.solver.addLocalImpulse(cx, cy, cz, vx, vy, vz, 3.2);
  }

  triggerImpact(localPoint, strength = 1) {
    const p = localPoint || new THREE.Vector3(0, this.bottomY, 0);
    const r = 4.5;
    this.solver.addLocalImpulse(p.x, p.y, p.z, 0, -5.0 * BodyEnv.Config.pokeForce * strength, 0, r);
    // 落地 / 重摔：通知外部（播放拍击声）
    if (typeof BodyEnv.onImpact === 'function') {
      BodyEnv.onImpact(strength, 'land');
    }
  }

  /** 外部碰撞（道具等）把果冻唤醒：休眠中的果冻被砸到也要动 */
  wakeByContact() {
    this.settleDelay = 0;
    this.sleeping = false;
    this.idleTime = 0;
    this.contactWake = 0.35;
  }

  /**
   * 摇晃盘子：果冻是粘在盘面上的，盘子挪到哪里，果冻的底座就跟到哪里。
   *
   * 【第 37 轮】上一版只把盘面的速度「推」进果冻，底座本身不跟着盘面平移，
   * 于是盘子从下面滑过去 —— 看起来像「拿盘子刷果冻」。真实情况是：
   *   1) 底座粘在盘面上，盘子一挪，底座跟着走（整体平移）；
   *   2) 上半身有惯性，跟不上，于是一瞬间「落在后面」，接着被约束拽回来并过冲，
   *      形成从下往上传播的一层层摆动（这就是摇盘子时果冻的样子）。
   * 这里两步都做：先把整块平移 dx/dz，再给越靠上的节点越大的**反向**速度，
   * 让它们在局部坐标里保持原位 —— 世界坐标里就是「顶端滞后」。
   *
   * @param {number} dx 盘面这一帧在 x 方向移动的距离（世界单位）
   * @param {number} dz 盘面这一帧在 z 方向移动的距离
   * @param {number} vx 盘面在 x 方向的速度（世界单位/秒）
   * @param {number} vz 盘面在 z 方向的速度
   */
  /**
   * 摇盘：整块用「弹簧-质量」去追盘子，而不是焊死在盘子上。
   *
   * 【为什么要这样】求解器的形状记忆（restPos）会把每个节点拽回静止位置，
   * 所以「整块位移」永远只能落在 group 上；而如果把 group 直接等于盘子的位置，
   * 求解器在移动坐标系里看不到任何相对运动 —— 实测形变只有 1%，肉眼看就是铁块。
   * 反过来只让摩擦推节点也不行：实测底部节点速度 2.24、质心位移 0.006。
   *
   * 这里把整块当成一个挂在盘子上的阻尼弹簧：
   *   § 盘子先动 → 整块因为惯性慢半拍 → 这才是用户要的「延迟跟随」；
   *   § 盘子骤然停下 → 整块继续滑、被盘沿挤回来 → 「来回挤压回弹」；
   *   § 阻尼调到 0.85 临界比 → 几秒内衰减静止，不会无限弹。
   * 同时把「盘子相对本体」的位置与速度喂给求解器，接触层才有东西可摩擦。
   */
  _integratePlateFollow(dt) {
    if (!this.group || this.isDragging) return;
    const tx = this._plateWorldX || 0;
    const tz = this._plateWorldZ || 0;
    const gx = this.group.position.x;
    const gz = this.group.position.z;

    // 自己已经贴在盘子上了就没什么可做的（避免静止时被微噪声推来推去）
    const ex = tx - gx, ez = tz - gz;
    if (ex * ex + ez * ez < 1e-9 && (!this._followVelX || Math.abs(this._followVelX) < 1e-4)
      && (!this._followVelZ || Math.abs(this._followVelZ) < 1e-4)) {
      return;
    }

    // ω0 = √K ≈ 9.5 rad/s、ζ ≈ 0.86：慢摇跟得紧，快摇（2.6Hz 左右）明显滞后
    const k = 90;
    const c = 16;
    let vx = this._followVelX || 0;
    let vz = this._followVelZ || 0;
    vx += (ex * k - vx * c) * dt;
    vz += (ez * k - vz * c) * dt;
    this._followVelX = vx;
    this._followVelZ = vz;
    this.group.position.x = gx + vx * dt;
    this.group.position.z = gz + vz * dt;
  }

  /**
   * 「盘子先动、上面还没跟上」的那份惯性力，按高度加权打进节点速度。
   *
   * 为什么一定要有它：求解器的形状记忆把每个节点钉在静止位置上，
   * 整块的平移只能在 group 上做，光是「整块弹簧 + 盘面摩擦」的话，
   * 底部节点确实被蹭得很快（实测速度 6~10），但上面纹丝不动
   * （实测顶部形变只有 0.002~0.004，等于没有）。真实果冻不是这样：
   * 盘子一动，贴在盘面上的那一层先被带走，上面的部分因为惯性留在原地，
   * 于是整块被剪成「下面跟着走、上面甩在后面」的斜桶形。
   *
   * 这里把盘子加速度按 -a 打进节点（达朗贝尔惯性力），并让权重随高度从
   * 0.15 递增到 1.75：顶部吃满、底部几乎不吃（底部已经被摩擦约束住了）。
   * 数值实测（amp 0.35 / 2.6Hz）：gain 1.0 → 顶部形变 0.20、底部 0.10、
   * 停手 0.55 秒内静止；gain 2.0 以上会撞到速度上限（26），看着发飘。
   */
  _applyShakeInertia(dt) {
    if (this.isDragging || !this.solver) return;
    const ax = this._plateAccX || 0;
    const az = this._plateAccZ || 0;
    if (ax === 0 && az === 0) return;
    if (!this._shakeWeights) {
      // 按静止形状把节点高度归一化到 0~1（只在换网格后算一次）
      const { nodeCount, restPos } = this.solver;
      if (!nodeCount || !restPos) return;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < nodeCount; i++) {
        const y = restPos[i * 3 + 1];
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      const span = Math.max(1e-6, hi - lo);
      const w = new Float32Array(nodeCount);
      for (let i = 0; i < nodeCount; i++) {
        const t = (restPos[i * 3 + 1] - lo) / span;
        w[i] = 0.15 + 1.6 * t;
      }
      this._shakeWeights = w;
    }
    const gain = 1.15;
    const scale = this.group.scale.x || 1;
    const w = this._shakeWeights;
    const { nodeCount, v } = this.solver;
    const k = gain * dt / scale;
    for (let i = 0; i < nodeCount; i++) {
      const wi = w[i] * k;
      v[i * 3] -= ax * wi;
      v[i * 3 + 2] -= az * wi;
    }
  }

  followPlate(dx, dz, vx, vz, dt) {
    if (!this.group) return;
    // 被拎在手里的时候不跟盘子（否则会和拖拽的抓取约束抢位置）
    if (this.isDragging) return;

    // 【第 37 轮 · 按用户 m01671 的物理清单重做】
    //
    // 前两版都不对：
    //   · 「整块 group 直接 = 盘子位置」→ 求解器在移动坐标系里看不到相对运动，
    //     下半段像铁块，只有上半部分在抖；
    //   · 「把盘子位移按高度写进节点」→ 整块被手硬拉扯，用户说「又变回去了」。
    //
    // 现在：group 由 _integratePlateFollow 里的阻尼弹簧去追盘子（滞后跟随），
    // 盘子相对本体的位置 / 速度交给求解器做接触与摩擦（挤压、撞沿、回弹）。
    const scale = this.group.scale.x || 1;
    this._plateWorldX = (this._plateWorldX || 0) + dx;
    this._plateWorldZ = (this._plateWorldZ || 0) + dz;

    // 盘面相对本体的速度（摩擦用）：盘子速度 − 整块自己速度
    this.plateVelLocal = {
      x: (vx - (this._followVelX || 0)) / scale,
      z: (vz - (this._followVelZ || 0)) / scale,
    };

    // 盘子加速度（惯性力的来源）。摇完 90ms 后清零，否则停手还会继续踢。
    const pdt = dt > 1e-4 ? dt : 1 / 60;
    if (this._plateVX == null) { this._plateVX = vx; this._plateVZ = vz; }
    this._plateAccX = (vx - this._plateVX) / pdt;
    this._plateAccZ = (vz - this._plateVZ) / pdt;
    this._plateVX = vx;
    this._plateVZ = vz;
    clearTimeout(this._plateVelTimer);
    this._plateVelTimer = setTimeout(() => {
      this.plateVelLocal = null;
      // 摇完了：摩擦与惯性力一起停（留着会一直踢，果冻停不下来）
      this._plateAccX = 0;
      this._plateAccZ = 0;
      this._plateVX = null;
      this._plateVZ = null;
    }, 90);

    // 摇的过程里不能让它睡着
    this.sleeping = false;
    this.idleTime = 0;
    this.contactWake = Math.max(this.contactWake, 0.25);
  }

  /**
   * 参数变更后的静置期：先把速度清零、形状摆正，等 secs 秒再开始解算。
   * 装饰 / 表情 / 颜色 / 尺寸这类「只改外观」的调整都走这里。
   * @param {number} [secs=1.2] 1~2 秒之间比较合适
   */
  settle(secs = 1.2) {
    this.settleDelay = Math.max(0.4, Math.min(2.5, secs));
    this.solver.v.fill(0);
    this.dragVel.set(0, 0, 0);
    this.sleeping = false;
    this.idleTime = 0;
  }

  // ---------------- 求解 ----------------

  update(dt) {
    // 第一帧 clock.getDelta() 可能返回 0：直接跳过，避免 1/dt² 爆掉
    if (!(dt > 1e-4) || !Number.isFinite(dt)) return;
    dt = Math.min(dt, 1 / 30);
    this.time += dt;

    // ---- 摇盘的第一步：整块用阻尼弹簧去追盘子（滞后跟随）----
    // 必须在参数打包之前做：盘面相对本体的位置 / 速度要一起喂给求解器。
    this._integratePlateFollow(dt);

    // ---- 重心倾覆：必须在拖拽块之前算 ----
    // 拖拽块要把「光标在哪」换算成身体局部坐标，而这个换算依赖本体当前的朝向。
    // 如果先算局部目标、再转身，果冻一转，被揪住的那个尖就会从光标上滑开。
    // 先转好、再换算，尖才会精确停在手指底下。
    this._updateTilt(dt);
    this._applyOrientation();

    // ---- 拖拽：像「被钩子勾住」一样往上提 ----
    // 【第 38 轮】只靠抓取约束拉顶部时，身体被形状记忆和盘面支撑按在原地，
    // 用户看到的是「揪得起一个尖、整块抬不起来，一松又掉回去」。
    if (this.isDragging && this.grabBodyTarget) {
      // 【第 46 轮 · 用户要的「被钩子勾住」手感】
      // 参考图是 Blender 软体被一个点吊起来：顶端被拎成一个尖，下面整块
      // **离开盘子**、受重力垂成长泪滴，而不是整块跟着手平移。
      //
      // 【第 47 轮 · 数值实测后的修正】
      // 上一版把「重心只跟 60%」当成拉长来源，这是错的：那个系数只是让
      // 重心**慢一点**追上光标，几帧之后仍然会严丝合缝地贴上去，
      // 抓点相对本体又变成零位移 —— 于是又回到「刚体平移」。
      // 无头实测：光标抬 12 单位，重心最终停在 11.99，残余拉伸只有 0.01。
      //
      // 真正让脖子上出现的，是让重心**永远**留在光标下方一段距离（"hang"）：
      //   光标抬得越高，这段下垂越长；抓点被钉在光标上，差值全部变成脖子。
      // 实测 hang = 0.45×抬升高度时，本体高度从 3.03 拉到 6.6，轮廓连续收窄。
      const follow = 1 - Math.exp(-14 * dt);
      const gp = this.group.position;
      // 光标相对抓取起点的抬升量（只用纵向，横向拖动不产生下垂）
      const rise = Math.max(0, this.grabBodyTarget.y - (this._grabStartGroup.y || 0));
      // 下垂长度：抬得越高垂得越长，但封顶，避免拉成一根针。
      //
      // 【第 49 轮】从 0.18 再收到 0.10：抓点现在是真的钉在光标上，
      // 本体也真的会绕它转下去，「吊在手指下面」这段长度已经由倾角自己提供了。
      // 再叠一个大 hang 等于把同一件事算两遍 —— 视觉上会变成
      // 「手没动、果冻自己往下出溜」，松手时还会猛地弹回去。
      //
      // 【第 58 轮 · 单点揪起要的是参考图那种长水滴，不是整块被拎起来】
      //   无头实测 0.10 这一档：抓顶点往上拉 3.2，本体总高只从 4.088 变到 4.458
      //   （只长了 0.37），而 group.position.y 已经跑到 4.511 ——
      //   也就是「整块刚性平移 + 顶上一小个包」，正是用户说的「不是生硬单点凸起」。
      //   参考图里果冻是被钩子勾住、下面整段垂成饱满泪滴，颈部长度接近一个半径。
      //   所以单点模式把系数提回 0.46（封顶 1.15 个半径）：
      //   光标抬 3.2 时颈部约 1.4，加上倾角带来的下垂，轮廓才连成一个尖。
      //   区域抓取（area）仍然用原来的 0.10 —— 那是「拖一整片」，
      //   叠大 hang 会变成每个抓取都自己往下出溜。
      const hangK = this.grabMode === 'single' ? 0.46 : 0.10;
      const hangCap = (this.bodyRadius || 3.2) * (this.grabMode === 'single' ? 1.15 : 0.8);
      const hang = Math.min(rise * hangK, hangCap);
      // 填充强度跟着「真的离地多少」走：
      // 只是横向拖一下盘子、果冻没被拎起来时，绝对不能撑大 ——
      // 那就是用户明令禁止的「漏气气球」观感。
      this._neckFill = Math.min(1, rise / ((this.bodyRadius || 3.2) * 1.6));

      // ---- 本体该停在哪：让「抓点」挂在光标上 ----
      //
      // 【第 49 轮 · 这是抓侧面能转下去的关键】
      // 以前这里是把**本体原点**拉到光标（再减一个 hang），也就是说
      // 「光标 → 原点」永远是竖直向下的。倾覆力矩的平衡位置是「重心落在
      // 抓点正下方」；原点被强行按在光标底下之后，那个平衡位置只剩下
      // 「完全竖直」这一种解 —— 于是无论怎么转，位置逻辑都会把它拽回原样，
      // 表现出来就是用户说的「抓侧面完全不翻转」。
      //
      // 改成「抓点 = 光标」：本体停在光标 − R·S·抓点偏移 的地方。
      // 抓点在世界里被钉住，本体就能绕它自由摆；摆到重心正下方时力矩归零，
      // 侧面抓取自然停在「整块吊在手指下面」的姿态。
      _tmpOff.copy(this.grabLocal).multiply(this.group.scale)
        .applyQuaternion(this.group.quaternion);
      const wantX = this.grabBodyTarget.x - _tmpOff.x;
      const wantY = this.grabBodyTarget.y - _tmpOff.y - hang;
      const wantZ = this.grabBodyTarget.z - _tmpOff.z;
      gp.x += (wantX - gp.x) * follow;
      gp.y += (wantY - gp.y) * follow;
      gp.z += (wantZ - gp.z) * follow;
      // 抓点该被拉到哪儿（局部坐标）。
      //
      // 【第 49 轮】本体现在会绕抓取点倾覆，世界坐标和身体局部坐标之间
      // 差了一个旋转，必须先把世界差值转回局部再除缩放。
      //
      // 另外：本体位置已经按「抓点 = 光标」算好了，所以
      //     R⁻¹·(光标 − 本体位置) / 缩放
      // 本身就是抓点该去的局部位置，**不能再加一次 grabLocal**。
      // 旧写法加了一次，等于抓取瞬间就把抓点往外拉了一个「本体半径」的距离，
      // 一上手整块就猛地被抻长 —— 那不是脖子，是重复计算。
      const sx = this.group.scale.x || 1;
      const sy = this.group.scale.y || 1;
      _tmpV.copy(this.grabBodyTarget).sub(this.group.position)
        .applyQuaternion(_qInv.copy(this.group.quaternion).invert());
      const localTarget = new THREE.Vector3(_tmpV.x / sx, _tmpV.y / sy, _tmpV.z / sx);
      // 拉伸上限 = 钩子能拉出的「脖子」长度。
      // 1.15 倍半径只够拉出一个小凸起；1.95 倍才是参考图那种长泪滴。
      // 再长（>2.4）脖子会细成一根线，失去「凝胶固体」的体积感。
      const maxPull = (this.bodyRadius || 3.2) * 1.95;
      const delta = localTarget.clone().sub(this.grabLocal);
      const d = delta.length();
      if (d > maxPull) {
        delta.multiplyScalar(maxPull / d);
        localTarget.copy(this.grabLocal).add(delta);
      }
      this.solver.setGrab(0, this._grabIds, this._grabWs,
        [localTarget.x, localTarget.y, localTarget.z], true);
      this.grabLocalTarget = localTarget;
    }

    // ---- 参数变更后的「静置期」 ----
    // 改装饰 / 表情 / 颜色 / 尺寸等参数后，先不动解算 1~2 秒，
    // 让形状稳定下来再开始跑物理，避免画面立刻抖一下。
    if (this.settleDelay > 0) {
      this.settleDelay -= dt;
      this.solver.v.fill(0);
      this._updateSwing(dt, true);
      if (this.settleDelay <= 0) {
        this.settleDelay = 0;
        this.sleeping = false;
        this.idleTime = 0;
      }
      this._writeMeshes();
      return;
    }

    // ---- 休眠机制 ----
    // 没有拖拽、速度极小、形变已归零 → 连续 idleSleepTime 秒后进入休眠，
    // 休眠期间完全跳过求解与写回，静止画面 0 物理开销（防卡顿）
    // 注意：有外部碰撞（道具）时不能睡，否则道具会「悬空」压在果冻上不动
    if (this.contactWake > 0) this.contactWake -= dt;
    const externalForce = this.contactWake > 0 || BodyEnv.externalForce === true;
    if (this.isDragging) {
      this.idleTime = 0;
      this.quietFrames = 0;
      this.sleeping = false;
    } else {
      // ---- 休眠判据 ----
      // 【第 29 轮重写】先在页面上做了标定，才知道门槛该定在哪：
      //   · 戳一下 → 最大速度 6.63、均方根速度 2.16
      //   · 0.4 秒后 → 已经掉到最大 0.1~0.2、均方根 0.03~0.09
      //   · 然后**一直停在这个量级**，再也掉不下去
      // 也就是说，静止时确实存在一个 0.1 量级的「极限环」：接触层每子步
      // 把节点钳回盘面，位置差被速度公式算成真实运动，重力又把它压回去。
      // 这个环在画面上是亚像素的（每帧位移 0.001 单位），肉眼看不见，
      // 但它会让「最大速度」永远有个底噪 —— 旧判据 `speed > 0.05` 就永远为真，
      // quietFrames 每几帧被清零，果冻永远睡不着、静止时一直极轻微地抖。
      //
      // 所以判据改用**均方根速度**（整块的典型速度，不是单个最热的节点）：
      // 真运动时 0.3~2.2，极限环只有 0.03~0.09，中间有一个很干净的窗口。
      // 再用一个瞬时尖峰兜底（speed > 1.2 说明有节点确实在飞），
      // 配合残余张力 / 拖拽速度 / 落点偏差，一起决定「这块果冻静了没有」。
      const speed = this.solver.getMaxSpeed();
      const eAvg = this._meanKinetic();
      const rmsV = Math.sqrt(eAvg);
      const moving = externalForce
        || rmsV > 0.25                  // 整块确实在动（戳、弹、被拉）
        || speed > 1.2                  // 单个节点在高速飞（局部被拉爆的早期信号）
        || this._residualTension(rmsV)
        || this.dragVel.length() > 0.15
        || Math.abs(this.group.position.y - this.floorY) > 0.02;

      // 防抖：连续若干帧都「安静」才休眠，避免刚好在某个过零瞬间误判
      this.quietFrames = moving ? 0 : (this.quietFrames || 0) + 1;
      this.idleTime = moving ? 0 : (this.idleTime || 0) + dt;

      if (!this.sleeping && this.quietFrames >= 6 && this.idleTime > 0.8) {
        // 入睡：把速度清零，并记下「此刻的形状」作为入静基准，
        // 之后的残余张力都拿它来比（这样休息中的果冻才判定得出来「已经安静了」）
        this.solver.v.fill(0);
        this.settledPos = Float64Array.from(this.solver.x);
        this._quietRef = Float64Array.from(this.solver.x);
        this.sleeping = true;
      }
      if (this.sleeping) {
        // 休眠里只保留极轻的装饰摆动，保证画面还是「活」的
        this._updateSwing(dt, true);
        // 休眠期间不跑 substep，也就没有兜底扫描 —— 万一这一刻状态里混进了
        // 非有限值（例如被外部代码改坏、或入睡那一帧刚好算坏），它会一直躺着
        // 不修，直到被碰醒为止。这里花 O(n) 检查一次，坏了就主动醒过来，
        // 让下一帧的 substep 走一次兜底复位。
        const sx = this.solver.x;
        for (let i = 0; i < sx.length; i++) {
          if (!Number.isFinite(sx[i])) {
            this.sleeping = false;
            this.quietFrames = 0;
            this.idleTime = 0;
            this.settledPos = null;
            break;
          }
        }
        // 休眠中也可能被道具撞到：外部碰撞钩子仍然要跑（只做位置投影）
        if (typeof BodyEnv.onPostSolve === 'function') {
          BodyEnv.onPostSolve(this, dt);
        }
        return;
      }
    }

    const s = this.group.scale.y || 1;
    const floorLocal = this.floorLocal;

    const soft = BodyEnv.Config.softness;      // 0..100（越大越软）
    const boun = BodyEnv.Config.bounce;
    const bal = BodyEnv.Config.stiffnessBalance == null ? 50 : BodyEnv.Config.stiffnessBalance;
    // ---- 果冻水含量（第 33 轮）----
    // 0 稠厚扎实 ~ 100 稀汤水嫩。它和 softness / stiffnessBalance 不是一回事：
    //   softness          「按下去多难按」——乘在柔度上的整体倍率
    //   stiffnessBalance  「撑不撑得住」——反向倍率
    //   水含量            「按下去之后流不流」——只放大体积/剪切/形状记忆三种柔度，
    //                     并让体积保持、阻尼、余震跟着变
    // 这样两条老滑块的手感不会被新滑块打乱，而新滑块拉到底就是真的「稀」：
    // 会自己往下淌、戳一下的坑慢慢渗回去、抖动的尾巴拖很长。
    const waterRaw = BodyEnv.Config.jellyWater == null ? 50 : BodyEnv.Config.jellyWater;
    const water = Math.max(0, Math.min(100, waterRaw)) / 100;   // 0..1
    // 【第 34 轮】把两端拉开：
    //   以前 0→0.22×、100→2.6× 是线性，拉到 100 也只是「有点软」，
    //   离用户要的「像水加多了那样软趴趴」还差一截。
    //   现在中线（50）仍然是 1.45×（老预设的手感不变），但两端扩到
    //   0 → 0.20×（稠到几乎不流动，像硬糖 / 蜜饯）
    //   100 → 4.80×（稀到会自己往下淌，像水母 / 稀糖水）
    //   用分段曲线而不是直接拉大线性系数，是为了不把中间那些预设一起改味。
    const waterMul = water <= 0.5
      ? 0.20 + (water / 0.5) * (1.45 - 0.20)
      : 1.45 + Math.pow((water - 0.5) / 0.5, 1.6) * (4.80 - 1.45);
    // 越稀越「流」：高水含量时额外放开求解器的柔度上限，
    // 否则再大的柔度也会被 core 里的 alpha 上限截住，手感到顶就不动了。
    // 【第 35 轮】上限里再加上 softness：软度拉满时它自己就要 1.2× 的柔度倍率，
    // 只按水含量放开的话，`水母` 那一档的柔度目标会被核心的 alpha 上限截在
    // 「有点软」的位置 —— 这就是「软趴趴」到不了底的原因。
    const complianceCapMul = 4.5
      + Math.max(0, water - 0.5) * 2.4
      + (Math.max(0, Math.min(100, soft)) / 100) * 3.0;

    // 盘子：世界里的盘面高度 → 物理局部坐标
    // floorLocal 已经是「盘面所在的局部平面」：静止贴盘时等于 localBottom，
    // 被拎起来时它跟着变低 → 底部自然离地，可以轻微下垂。
    const plateRadiusLocal = this.plateRadiusWorld == null ? 0 : this.plateRadiusWorld / (this.group.scale.x || 1);
    // 被揪起来时**不再**给底部提供支撑：以前这里减 0.55，等于把一块「假地板」
    // 托在果冻底下，所以拎到半空时底部依然是平的（像顶帽子），完全不会下垂。
    // 现在拖拽时把盘面放得很低（等于没有支撑），让底部只受重力和约束 → 自然下垂；
    // 下面的 roomFloorLocal 仍然保留真实地面，避免拖到地板下方时穿模。
    // 【第 37 轮】拖拽时盘面支撑照旧生效。
    // 以前拖拽时把盘面放到 -999（等于撤掉支撑），本意是让底部自由下垂；
    // 但现在整块不再跟着光标平移，撤掉支撑的结果是「一抓，下半身直接穿过盘子
    // 掉到地板上」。真正该做的是：盘面继续托着没被揪起来的部分，
    // 被揪起来的部分靠约束把下方的肉一层层拽上去 —— 那才是果冻。
    const plateLocalY = this.floorLocal;
    // ---- 接触面固定按「局部水平面」算（第 49 轮修正）----
    //
    // 曾经试过把世界水平面换算成「本体倾斜后的局部斜面」交给求解器，
    // 想的是「本体转了多少，盘面在局部就斜多少」。结果很糟：
    // 本体一旦转到 60°~70°，那个斜面就直接横切过果冻体内，
    // 半个身体的节点被判成「在盘面以下」，于是每子步被沿法线推出去一大堆，
    // rigidPush 再把整块往侧面甩 —— 表现就是用户看到的
    // 「自由模式下果冻被压成一张大饼」「松手卡在奇怪的角度掉不下来」。
    //
    // 现实里倾斜的果冻确实只有一条边贴着盘子，但那需要「接触只发生在边缘」，
    // 而不是「平面切到哪里就压到哪里」。这里就用水平面：
    // 悬空时接触本来就不生效，落回盘子时倾角已经归零，两者都安全。
    const platePlane = null;
    const floorPlane = null;
    // 房间地板（盘子外面）在局部坐标里的高度 —— 始终有效：
    // 果冻从盘沿滚出去、或盘子被隐藏时，都靠这层接住。
    const roomFloorLocal = BodyEnv.roomFloorY == null
      ? plateLocalY
      : (BodyEnv.roomFloorY - this.group.position.y) / (this.group.scale.y || 1);

    const params = {
      // 内部节点重力 = 整块自由落体用的同一个重力（Config.gravity）。
      // 【第 28 轮修正】原来是 *2.2，等于体内节点受 77 的重力、而整块自由落体只有 35：
      // 两套重力不一致，果冻被盘面顶住时体内还在被 77 往下压，
      // 每帧压扁→体积约束弹开→再压扁，变成一台停不下来的「上下泵」
      // （实测顶部节点 -5、底部 +2.6，肉眼就是越来越大的摇摆）。
      gravity: BodyEnv.Config.gravity,
      // 重力方向（局部坐标）：本体会倾覆，局部坐标系跟着歪，
      // 所以「世界的向下」要先转进局部坐标再交给求解器（见 core 的预测步）。
      gravityVec: _tiltV.set(0, BodyEnv.Config.gravity, 0)
        .applyQuaternion(_qInv.copy(this.group.quaternion).invert())
        .toArray(),
      // 「阻尼比」滑块的真实作用：以前这条滑块只喂给装饰摆动（_updateSwing），
      // 完全没进求解器 —— 拖动它物理手感一点都不变。现在把它接成「每子步速度衰减」：
      //   阻尼比 0.10 → 0.995（晃很久）；0.90 → 0.955（几下就停）
      // 「阻尼比」滑块 → 每子步速度衰减。
      // 【第 37 轮】去翻了参考站（jelly.scotsun.io）的求解器：它的速度衰减是
      // exp(-0.025*dt)，也就是每秒只掉 2.5%，果冻会「嗡嗡」很久才停。
      // 我们原来是 1-(0.005+ratio*0.045)，中档约每秒掉 96%，所以一碰就死、
      // 看着生硬。这里整体放松到大约三分之一重（中档约每秒掉 70%），
      // 让它有回弹余韵，又不会永远停不下来。
      velocityDamping: 1 - (0.0025 + Math.max(0, Math.min(1, BodyEnv.Config.dampingRatio)) * 0.016),
      iterations: 8,
      // ---- 软硬：由 softness（0 硬 ~ 100 软）和 stiffnessBalance（0 松 ~ 100 紧）共同决定 ----
      // balance 以前完全没进求解器（只用在拖拽弹簧上），所以「软硬平衡」这条滑块
      // 拖了没有手感变化；现在它和 softness 一起算柔度，两条滑块都真实生效。
      //   balance 越大 → 柔度越小 → 越硬挺、越不塌
      //
      // 【第 28 轮】把两个滑块改成「乘在求解器柔度上的倍率」，
      // 不再只改某个系数的一部分 —— 现在 softness 从 0 到 100 是真正的
      // 1.0× ~ 7.5× 柔度跨度，balance 从 0 到 100 是 1.5× ~ 0.45× 的反向跨度，
      // 两条滑块都是「拖一下手感立刻变」。
      // 【第 28 轮】把两个滑块改成「乘在求解器柔度上的倍率」，
      // 不再只改某个系数的一部分 —— 两条滑块都是「拖一下手感立刻变」。
      //
      // 注意：倍率必须**有界**。柔度一旦大到和 1/质量 同量级，约束就等于失效，
      // 果冻会被重力一直往下压、然后被盘面位置钳位抬回来，而速度又按
      // (x - prev)/dt 重算 —— 这一钳位会把速度放大成几十上百，整块当场炸开。
      // 所以这里只给 1.0×~2.2×（软）和 1.5×~0.45×（硬）的跨度，
      // 再配合 core 里的 alpha 上限 + 速度上限做兜底。
      softnessMul: 1.0 + (Math.max(0, Math.min(100, soft)) / 100) * 1.2,
      stiffnessMul: 1.5 - (Math.max(0, Math.min(100, bal)) / 100) * 1.05,
      // 【第 37 轮】按参考站的刚度比例重排：
      //   那边的常量是 shear 1200 / bulk 65000 → 剪切柔度约是体积柔度的 54 倍，
      //   也就是「体积几乎不可压、但很容易被剪长」—— 揪起来才会拉成一个
      //   保持体积的水滴/尖锥，而不是整块被压扁或拉成细丝。
      //   我们原来是 2 倍关系（剪切甚至比体积还硬），所以拉起来发木。
      //   这里把关系挪到 ~9 倍：剪切明显变软（能拉长）、体积更硬（保持不吃亏）。
      // 【第 45 轮】拖拽时体积守恒更硬、剪切更软，让下半身在重力下自然垂成水滴；
      // 形状记忆放松到 1.65×，松手后下垂与回弹更明显。
      bulkCompliance: (this.isDragging
        ? (1.5e-5 + soft * 3.0e-7)
        : (1.6e-5 + soft * 5.0e-7)) * waterMul,
      shearCompliance: (this.isDragging
        ? (4.5e-4 + soft * 2.5e-6)
        : (2.6e-4 + soft * 2.6e-6)) * waterMul,
      restCompliance: (2e-4 + soft * 2.2e-5) * (0.5 + waterMul * 0.5) * 1.65,
      // 抓取刚度：抓点要「跟得住光标」，被揪起来的那一小块才会被拉成一个
      // 尖锥/水滴形（参考图），而不是整块一起平移。
      // 0.22 太软 → 抓点追不上光标，形态永远是圆的。
      // 【第 46 轮】0.55 → 0.72：钩子要「钩得死」，抓点必须紧贴光标，
      // 否则脖子根部会自己滑动，看起来像手在果冻表面蹭而不是勾住它。
      grabStiffness: this.isDragging ? 0.72 : 0,
      // 单步最大位移也放大一点：脖子要拉得长，每迭代只走 0.32 会明显追不上。
      grabMaxStep: this.isDragging ? 0.44 : 0,
      friction: BodyEnv.Config.friction == null ? 0.22 : BodyEnv.Config.friction,
      // 【第 44 轮】回弹上限 0.65 → 0.85：落下后弹得更高、更有弹性。
      restitution: BodyEnv.Config.restitution == null ? (0.12 + 0.73 * (boun / 100)) : BodyEnv.Config.restitution,
      floorSolid: true,
      floorY: roomFloorLocal,
      // 盘子接触：盘面 + 盘沿，果冻会被盘子实打实托住
      plateY: plateLocalY,
      plateRadius: plateRadiusLocal,
      plateRim: 0.0,
      // 接触面的局部平面（有倾角时是斜面，没倾角时就是 (0,1,0) 的水平面）
      plateN: platePlane ? platePlane.n : null,
      platePt: platePlane ? platePlane.pt : null,
      floorN: floorPlane ? floorPlane.n : null,
      floorPt: floorPlane ? floorPlane.pt : null,
      // 盘面在本体坐标系里的位置 / 速度（摇盘时由 followPlate 写入）
      // 球形障碍（吊灯等场景物件）：果冻撞上去会被挤开，同时把反作用力记在 ob.push 里
      obstacles: this._buildObstacles(),
      // 墙壁：始终生效的四面墙（把世界坐标的房间边界换算到身体局部坐标）
      walls: this._localWalls(),
      plasticity: BodyEnv.Config.plasticity || 0,
      damping: BodyEnv.Config.dampingRatio,
      // 「波速」= 余震回弹的快慢：数值越大，形变恢复得越急促。
      // 水含量在这里再压一道：稀的果冻恢复得慢，余震尾巴拖得长。
      // 【第 34 轮】高水含量段额外再压一次，稀到极限时回弹会慢到「渗回去」。
      waveSpeed: (BodyEnv.Config.waveSpeed == null ? 50 : BodyEnv.Config.waveSpeed)
        * (1.25 - water * 0.5)
        * (1 - Math.max(0, water - 0.5) * 0.55),
      // 体积保持：果冻不会像漏气气球一样瘪掉。水越多，体积越「守不住」，
      // 整块会往下淌、底部摊开一点。第 35 轮把高水段的放开量再加大一档
      // （0.55 → 0.75），让「软趴趴」那一端真的会往下堆，而不是只是回弹变慢。
      volumeKeep: true,
      volumeKeepStrength: (this.isDragging ? 0.85 : 0.9)
        * (1.15 - water * 0.35 - Math.max(0, water - 0.5) * 0.75),
      // 高水含量放开柔度上限（见上面 complianceCapMul 的说明）
      complianceCapMul,
      // 「全局形变幅度」：整体把形变缩放，0 = 几乎不变形
      deformScale: BodyEnv.Config.globalDeform == null ? 1 : BodyEnv.Config.globalDeform,
      // 自由节点（没有四面体的底盘内点 / 顶盖封口点）的归位基准：
      // 它们应该跟着本体一起平移，而不是被重力单独拽下去。
      anchorDelta: [0, 0, 0],
      // 墙 / 盘面把节点挡回来的位移 → 交给下面统一换算成「整块被推开」。
      // 没有这一层，果冻撞墙只会把节点压成一排贴在墙上（摊成一张饼），
      // 而墙对整块本体完全没有反作用力。
      rigidPush: this._rigidPush,
      // 摇盘子：盘面在本体坐标系里的位置与速度（见 _integratePlateFollow 注释）。
      // 每帧现算，不用缓存 —— 整块还在追、盘面已经停了的时候，这两个量不一样。
      plateCX: ((this._plateWorldX || 0) - this.group.position.x) / (this.group.scale.x || 1),
      plateCZ: ((this._plateWorldZ || 0) - this.group.position.z) / (this.group.scale.x || 1),
      plateVel: this.plateVelLocal || null,
    };

    // ---- 固定内部步长（第 31 轮）----
    //
    // 【为什么要固定】XPBD 的柔度 alpha = compliance / dt²，同一个预设在不同帧率
    // 下解出来的软硬并不一样。更糟的是：把子步数写死成 2、每步 dt/2，就等于
    // 「帧越慢、每步越大」，30fps 时单步 dt=1/60 → 实际是 1/30 的半步，
    // 约束求解直接进入不收敛区。实测（速度清零后手动步进 150 帧）：
    //   60fps → 残余动能 0（能停）；30fps → 残余动能 205.3（网格）/ 640.3（Delaunay）恒定不降。
    // 表现就是「余震拖很久、偶尔自己往上顶一下」（静止自晃的第二个源头）。
    //
    // 【修法】内部始终按 1/120 秒一步走，帧长多大就多走几步（上限 6 步防卡顿）。
    // 这样无论显示器是 60/90/120/144Hz、还是偶发掉帧，解算用的步长都一样，
    // 两种拓扑的手感也因此一致 —— 这是「同一套预设在两个网格上表现相同」的前提。
    // 指令数会随帧率上升，所以上限 6 步：1/120×6 = 1/20 秒，正好覆盖 20fps 以上的掉帧。
    const FIXED_STEP = 1 / 120;
    const sub = Math.min(6, Math.max(1, Math.round(dt / FIXED_STEP)));
    const sdt = dt / sub;
    // 摇盘惯性：一帧打一次，顶多吃满、底部几乎不吃（见 _applyShakeInertia）
    this._applyShakeInertia(dt);
    for (let i = 0; i < sub; i++) {
      this.solver.substep(sdt, params);
    }

    // ---- 刚性接触反作用：把「节点被挡回来的量」变成整块的位移与反弹 ----
    // 这一层就是牛顿第三定律：墙推果冻，果冻被弹开；盘面顶果冻，果冻被托住。
    // 做法：每个子步把各节点的「被挡回去的位移」求平均，按接触比例换成本体的位移，
    // 并把法向速度按回弹系数反弹。整块一动，所有节点就跟着一起被带出去，
    // 不会再被墙面一格一格压扁。
    this._applyRigidReaction(params, dt);

    // ---- 拖拽：身体中心跟手（上面已 lerp），这里只刷新落点 ----
    // 【第 38 轮】原来的「质心重定心」会把 group 跟着质心搬走，和「中心跟光标」
    // 两套位移打架：每帧重定心加一点、下一帧 moveGrab 又整个覆盖掉，
    // 拖起来一顿一顿的。现在只保留一条规则：group = 光标目标，抓点 = 光标，
    // 两者差值就是脖子被拉长的量；松手后由非拖拽分支的重力把它接回去。
    if (this.isDragging) {
      this.dragVel.set(0, 0, 0);
      this.updateFloor();
    } else {
      this._recenterCom = null;
      // 非拖拽：阻尼 + 重力下落 + 落地压扁回弹
      // 真正的抛体飞行（离地 > 0.15）只受重力，不加空气阻尼 ——
      // 否则落下时速度被吃掉一半、弹起来的高度也不对，看起来「弹一下就停」。
      // 贴地附近才加阻尼，用来快速收敛、避免微跳。
      const airborne = (this.group.position.y - this.floorY) > 0.15;
      if (!airborne) this.dragVel.multiplyScalar(Math.exp(-4.5 * dt));
      // 【第 31 轮】记下这一帧「本来站在哪」，用来分清「真的从空中落下」和
      // 「本来贴着地面、被重力的一个步长压下去一点」——这两个必须分开处理。
      const prevY = this.group.position.y;
      this.dragVel.y += BodyEnv.Config.gravity * dt;
      this.group.position.addScaledVector(this.dragVel, dt);

      // 每帧先判定支撑面：果冻被推着滚出盘沿时，落点要跟着换成房间地面
      this._refreshFloorY();

      if (this.group.position.y <= this.floorY) {
        // 【第 31 轮 · 静止自晃的真正源头】
        //
        // 以前这里直接拿 `impactSpeed = -dragVel.y` 当落地冲击。
        // 但贴地站着时，每帧的竖直速度就是「重力攒了一帧的量」：
        //   y 已在盘面 → 阻尼后 vy≈0 → vy += g·dt → y -= g·dt² 掉到盘面下 0.039
        //   → 被判成「落地」，冲击速度 g·dt = 35×0.0333 = 1.17 > 0.8 阈值 →
        //   每帧都触发一次落地回弹（往底部节点灌 -0.55×1.17 的速度）。
        // 帧率越低 g·dt 越大，灌得越狠：实测速度清零后手动步进 150 帧，
        //   60fps/120fps → 残余动能收敛到 0（能安静下来）
        //   30fps        → 恒定停在 205.3（网格）/ 640.3（Delaunay），永不衰减
        // 这就是「静止时一直在极轻微地晃、余震拖很久、Delaunay 尤其停不下来」。
        //
        // 修法：拿**这一帧从上面掉下来的距离**判定冲击，而不是看速度大小。
        // 本来就在盘面上（prevY 已在盘面上/下）→ 这不是落体，直接贴住、静音，
        // 不灌任何速度。只有真的从空中穿过盘面，才按 impactSpeed 走回弹分支。
        const descent = prevY - this.floorY;      // >0 表示这一帧是从上方掉下来的
        const impactSpeed = -this.dragVel.y;      // 落地瞬间向下的速度
        const realLanding = descent > 1e-3 && impactSpeed > 0.8;
        if (this.bounceGrace == null) this.bounceGrace = 0;

        // 反弹宽限期：刚弹起来的那一小段时间里，身体可能还在「落点」附近徘徊。
        // 这时不能把它当成一次新的落地（否则刚获得的上升速度会被立刻抹掉）。
        // 只在「确实是往下掉」时才托住位置；正在上升就完全放行，让它真的飞起来。
        if (this.bounceGrace > 0) {
          this.bounceGrace -= dt;
          if (this.dragVel.y < 0) {
            this.group.position.y = this.floorY;
            this.dragVel.y = 0;
          } else {
            // 正在上升：把落点临时放到身体下方，避免被 updateFloor 又按回去
            this.group.position.y = Math.max(this.group.position.y, this.floorY);
          }
          this.updateFloor();
          return;
        }

        this.group.position.y = this.floorY;

        if (realLanding) {
          // ---- 落地反弹（XPBD 软体真正的回弹）----
          // 以前只把整块位置的 dragVel 取反、还打了 0.5 折，
          // 力学上等于「整块刚体弹一下」，软体节点完全没有被压缩再弹回。
          // 现在：① 把冲击速度注入底部节点的竖直速度（产生真实的压扁→回弹）
          //       ② 整块也按回弹系数真实上抛，能被弹起来离开地面
          const strength = Math.min(1.0, impactSpeed / 14);

          // ① 节点级：底部一圈被压扁（速度向下 → 约束再把它弹回来）
          this.solver.addLocalImpulse(
            0, this.localBottom * 0.85, 0,
            0, -impactSpeed * 0.55 * strength, 0,
            Math.max(2.0, (this.bodyRadius || 3.2) * 1.15),
          );
          // 体积补偿：压扁后立刻回弹而不是塌陷
          this.solver.preserveVolume(0.9, 0.20);
          this.preserveHoldBoost = 0.35;

          // ② 整块级：按真实回弹系数上抛（软硬/回弹预设直接生效）
          const rest = Math.max(0.02, Math.min(0.92, BodyEnv.Config.restitution == null ? 0.35 : BodyEnv.Config.restitution));
          this.dragVel.y = impactSpeed * rest;
          if (this.dragVel.y < 0.5) this.dragVel.y = 0;
          this.dragVel.x *= 0.86;
          this.dragVel.z *= 0.86;

          // 把身体直接抬离地面，给下一帧留出「确实在上升」的空间。
          // 只抬 vy*dt*1.2 的话位移太小（约 0.03），下一帧又落回地面判定区内，
          // 刚弹上去的速度立刻被当成本次落地的冲击吃掉 → 表现为「弹了一下就没了」。
          // 这里按「一帧内预计上升量的 3 倍」起步，保证真正脱离接触。
          if (this.dragVel.y > 0.5) {
            const liftStep = this.dragVel.y * Math.max(dt, 0.008) * 3.0;
            this.group.position.y = this.floorY + liftStep;
            // 反弹后的宽限期：这段时间内落地判定不再吞速度，
            // 让整块真的一次跳起来、再由重力自然回落（否则会出现
            // 「弹一下 → 又被判落地 → 速度被抹平」的死循环）。
            this.bounceGrace = 0.12;
          }

          // 余震摆动 + 音效回调（只在这里触发一次，不再每帧刷）
          this.swingVel.x += (Math.random() - 0.5) * strength * 2.0;
          this.swingVel.y += (Math.random() - 0.5) * strength * 2.0;
          this.triggerImpact(new THREE.Vector3(0, this.localBottom, 0), strength);
          this.lastLandAt = this.time;
        } else {
          // 轻轻贴地：不弹，避免静止时反复微跳
          this.dragVel.y = 0;
          this.dragVel.x *= 0.8;
          this.dragVel.z *= 0.8;
        }
      }
      this.updateFloor();
    }

    // 求解后做一次轻微的位置平滑：抓取区边缘不会出现折痕/尖刺。
    // 只在拖拽 / 松手余韵期间启用，静止时关闭（否则法线会逐帧抖动）
    // 注意：平滑力度要克制 —— 太强会把被揪起的局部「揉平」，
    // 结果就是图 1-2 那种失去体积的软塌感。这里只做很轻的边缘柔化。
    this.smoothWarm = this.smoothWarm == null ? 0 : this.smoothWarm;
    if (this.isDragging) this.smoothWarm = 1.0;
    else this.smoothWarm = Math.max(0, this.smoothWarm - dt * 3.0);
    if (this.smoothWarm > 0.01) {
      this.solver.smoothNodes(0.10 * this.smoothWarm, dt * 1.2 * this.smoothWarm);
    }

    // ---- 体积保持（关键的「实体感」）----
    // 以前拖拽时只给 0.75 的力度、单次最多缩放 10%，而拖拽一个子步内
    // 节点被拉出的体积远不止 10%，补不回来 → 越拖越扁，最后整块塌成一张饼。
    // 现在：拖拽时用满力度 + 更大的单次上限，保证「揪起来也不会瘪掉」。
    //
    // 【第 28 轮】搬到求解之后**带死区**调用，并且只在「明显瘪了 / 明显鼓了」时出手：
    // 静止贴盘时体积本来就比建模时小 2%（被重力压扁），
    // 如果照旧每帧补一次，这一步缩放会被算成速度，变成停不下来的呼吸泵。
    const volStrength = this.isDragging ? 1.0 : 0.75;
    const volMaxStep = this.isDragging ? 0.35 : 0.12;
    // 拖拽时必须补（被揪起来会把体积拉大），静止时给 3% 死区
    this.solver.preserveVolume(volStrength, volMaxStep, this.isDragging ? 0 : 0.03);
    if (this.isDragging) this.solver.preserveVolume(1.0, 0.25);

    // 记录整体速度（供 UI / 松手判定使用）
    this._comVsPrev(dt);

    // ---- 吊灯等球形障碍的反作用：果冻把它顶开一点点 ----
    // 求解器在约束阶段把「果冻推障碍」的累计量写进了 lamp.push，
    // 这里按帧把它换算成一点点位移（灯会晃一下，而不是纹丝不动）。
    const lamp = BodyEnv.lampObstacle;
    if (lamp && lamp.push && lamp.push.n > 0) {
      const s = this.group.scale.x || 1;
      // 反作用方向 = 灯被推离果冻的方向；强度随压入量增长
      const mag = Math.hypot(lamp.push.x, lamp.push.y, lamp.push.z);
      if (mag > 1e-6) {
        // 灯是「挂着」的：加速度式响应，并且积一点角速度感（左右荡）
        if (!lamp.vel) lamp.vel = { x: 0, y: 0, z: 0 };
        const k = Math.min(26, mag * 40 * s);
        const inv = 1 / mag;
        lamp.vel.x += lamp.push.x * inv * k * dt;
        lamp.vel.y += lamp.push.y * inv * k * dt;
        lamp.vel.z += lamp.push.z * inv * k * dt;
        // 限速：灯不会被顶飞
        const vl = Math.hypot(lamp.vel.x, lamp.vel.y, lamp.vel.z);
        if (vl > 3.2) {
          const f = 3.2 / vl;
          lamp.vel.x *= f; lamp.vel.y *= f; lamp.vel.z *= f;
        }
        lamp.touched = true;
      }
      lamp.push.x = 0; lamp.push.y = 0; lamp.push.z = 0; lamp.push.n = 0;
    }

    // 吊灯的摆动（弹簧回原位 + 阻尼），即使这一帧没接触也要更新
    if (lamp && lamp.home) {
      if (!lamp.vel) lamp.vel = { x: 0, y: 0, z: 0 };
      const K = 55, C = 3.4;      // 回位刚度 / 阻尼
      lamp.vel.x += (lamp.home.x - lamp.center.x) * K * dt - lamp.vel.x * C * dt;
      lamp.vel.y += (lamp.home.y - lamp.center.y) * K * dt - lamp.vel.y * C * dt;
      lamp.vel.z += (lamp.home.z - lamp.center.z) * K * dt - lamp.vel.z * C * dt;
      lamp.center.x += lamp.vel.x * dt;
      lamp.center.y += lamp.vel.y * dt;
      lamp.center.z += lamp.vel.z * dt;
      // 位移上限：最多被顶开 1.2 单位
      const dx = lamp.center.x - lamp.home.x, dy = lamp.center.y - lamp.home.y, dz = lamp.center.z - lamp.home.z;
      const dd = Math.hypot(dx, dy, dz);
      if (dd > 1.2) {
        const f = 1.2 / dd;
        lamp.center.x = lamp.home.x + dx * f;
        lamp.center.y = lamp.home.y + dy * f;
        lamp.center.z = lamp.home.z + dz * f;
      }
    }

    // 求解之后、写回渲染网格之前：外部碰撞（场景道具等）可以在这里改节点位置
    if (typeof BodyEnv.onPostSolve === 'function') {
      BodyEnv.onPostSolve(this, dt);
    }

    // ---- 写回渲染网格 ----
    this._writeMeshes();

    // ---- 装饰性摆动（不参与物理，只是让造型更活） ----
    // 倾覆已在上面（拖拽之前）积分过，这里只叠微晃并刷新朝向。
    this._updateSwing(dt, true);
  }

  /**
   * 刚性接触反作用（牛顿第三定律）。
   *
   * 背景：求解器里墙 / 盘面通过「把节点位置钳回接触面」来挡住果冻。
   * 如果只钳节点、整块本体不动，果冻撞墙时就会把那一排节点压扁、摊成一张饼
   * 贴在墙上 —— 墙对整块毫无反作用力，看起来完全不像果冻。
   *
   * 这里把「本子步被挡回去的位移」求平均，换成整块本体的位移与速度变化：
   *   · 位移：整块被推到刚好贴住墙的位置（不再压进去）
   *   · 速度：法向分量按回弹系数反弹，切向分量按摩擦衰减
   * 因为整块一动，所有节点跟着动，所以果冻是「被弹开」而不是「被压扁」。
   *
   * @param {object} params 本帧求解参数（含 rigidPush 累加器）
   * @param {number} dt
   */
  _applyRigidReaction(params, dt) {
    const rp = params.rigidPush;
    if (!rp || rp.n <= 0) return;
    const n = rp.n;
    // 每个子步平均被挡回去多少（局部单位）
    const sx = rp.x / n, sy = rp.y / n, sz = rp.z / n;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return;

    const s = this.group.scale.x || 1;
    // 整块本体按「世界位移」挪过去
    const pushX = sx * s, pushY = sy * (this.group.scale.y || 1), pushZ = sz * s;
    // 压到接触面就意味着撞上了：把本体的速度也一并按回弹系数处理
    const rest = Math.max(0.02, Math.min(0.95, BodyEnv.Config.restitution == null ? 0.34 : BodyEnv.Config.restitution));
    const fric = BodyEnv.Config.friction == null ? 0.22 : BodyEnv.Config.friction;

    if (pushX !== 0) {
      this.group.position.x += pushX;
      if ((pushX > 0 && this.dragVel.x < 0) || (pushX < 0 && this.dragVel.x > 0)) {
        this.dragVel.x = -this.dragVel.x * rest;
        this.dragVel.z *= (1 - fric);
      }
    }
    if (pushZ !== 0) {
      this.group.position.z += pushZ;
      if ((pushZ > 0 && this.dragVel.z < 0) || (pushZ < 0 && this.dragVel.z > 0)) {
        this.dragVel.z = -this.dragVel.z * rest;
        this.dragVel.x *= (1 - fric);
      }
    }
    if (pushY !== 0) {
      // 竖直方向：**只**处理回弹速度，绝不把整块往上平移。
      //
      // 这里曾经有 `this.group.position.y += pushY;`，但它和求解器里的接触层
      // 重复计算了同一个位移：节点被盘面挡回去 → 求解器已经把它们按回原位，
      // 整块又被抬起来同样的高度 → 下一帧重力再把节点压下去 → 再抬一次……
      // 于是每帧净涨一点，软预设（麻薯 / 豆乳布丁 / 魔芋）在几秒内高度
      // 从 3.8 一路涨到 7.9，本体自己「胀」离盘面 —— 就是用户看到的塌/崩。
      // 支持面本来由 update() 里的 floorY 逻辑负责，这里不能再动位置。
      if (pushY > 0 && this.dragVel.y < 0) {
        const impact = -this.dragVel.y;
        if (impact > 0.8) {
          this.dragVel.y = impact * rest;
          if (this.dragVel.y < 0.5) this.dragVel.y = 0;
        } else {
          this.dragVel.y = 0;
        }
      }
    }

    // 同步 prevPos / 物理地面，避免下一帧被判成「瞬移」
    this.prevPos.copy(this.group.position);
    this.updateFloor();
  }

  _writeMeshes() {
    const x = this.solver.x;
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      // 只有「全身 UV 包裹」的装饰网格才需要按本体顶点复制；
      // 投影贴片（isFace）自己带绑定权重，走下面的常规路径。
      if (data.isDeco && !data.isFace) {
        const src = this.physicsData.find(d => !d.isFace && !d.isDeco);
        if (src) {
          const pa = data.mesh.geometry.attributes.position;
          const sa = src.mesh.geometry.attributes.position;
          const na = src.mesh.geometry.attributes.normal;
          const lift = 0.012;
          for (let i = 0; i < pa.count; i++) {
            const o = i * 3;
            pa.array[o] = sa.array[o] + na.array[o] * lift;
            pa.array[o + 1] = sa.array[o + 1] + na.array[o + 1] * lift;
            pa.array[o + 2] = sa.array[o + 2] + na.array[o + 2] * lift;
          }
          pa.needsUpdate = true;
          data.mesh.geometry.computeVertexNormals();
        }
        continue;
      }
      const attr = data.mesh.geometry.attributes.position;
      const arr = attr.array;
      const base = data.basePos;
      const rest = data.restInterp;
      const ids = data.bindIds, ws = data.bindWeights;
      for (let v = 0; v < data.count; v++) {
        const o = v * 4;
        let px = 0, py = 0, pz = 0;
        for (let k = 0; k < 4; k++) {
          const id3 = ids[o + k] * 3;
          const w = ws[o + k];
          px += x[id3] * w; py += x[id3 + 1] * w; pz += x[id3 + 2] * w;
        }
        const v3 = v * 3;
        arr[v3] = base[v3] + (px - rest[v3]);
        arr[v3 + 1] = base[v3 + 1] + (py - rest[v3 + 1]);
        arr[v3 + 2] = base[v3 + 2] + (pz - rest[v3 + 2]);
      }
      attr.needsUpdate = true;
    }
    // ---- 脖子包络填充 ----
    // 被钩子吊起来时，顶部那截「脖子」在物理上会被拉成一根细柱：
    // 体积守恒让它必须变细，但细到参考图之外就失去了凝胶的实体感。
    // 这里在**渲染阶段**把比「平滑泪滴包络」还瘦的部分往外撑，
    // 只往外不往内，所以静置时完全不起作用（静置轮廓本来就比包络胖）。
    // 【第 58 轮】基线体积已在构造器里量好了（静止姿态），这里不再重复记。
    if (this.isDragging) {
      this._applyNeckFill();
      // 【第 58 轮】撑完之后必须把体积还回去。
      // 只靠调小 strength 压不住：0.85 → 0.34 只把涨幅从 +22.5% 降到 +11%，
      // 再小下去脖子又会瘦成一根线（就回到用户说的「不像果冻」）。
      // 所以换个思路：先按参考图撑出形状，再以质心为中心整体缩回去，
      // 让**网格体积严格等于静止时的体积**。等比缩放不会破坏泪滴轮廓，
      // 只是整块略小一点 —— 这正是「体积不变、形变只是挤压位移」。
      this._restoreMeshVolume();
    }

    // 法线后算，避免顶点法线全部朝同一方向
    for (let p = 0; p < this.physicsData.length; p++) {
      const d = this.physicsData[p];
      if (!d.isFace && !d.isDeco) d.mesh.geometry.computeVertexNormals();
    }
    // ---- 焊接组的法量求平均（把车削接缝上的硬边抹掉）----
    // 车削几何首尾两列顶点位置完全重合，但它们的法线是各自按「自己那半边」
    // 的三角形算出来的 —— 两列法线一差，光照下就显出一条纵向硬缝。
    // 这里把同一位置的所有顶点法线取平均再写回，接缝处法线连续，缝就看不见了。
    for (let p = 0; p < this.physicsData.length; p++) {
      const d = this.physicsData[p];
      if (d.isFace || d.isDeco) continue;
      const groups = d.weldGroups;
      if (!groups || !groups.length) continue;
      const nAttr = d.mesh.geometry.attributes.normal;
      if (!nAttr) continue;
      const na = nAttr.array;
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let nx = 0, ny = 0, nz = 0;
        for (let m = 0; m < g.length; m++) {
          const v3 = g[m] * 3;
          nx += na[v3]; ny += na[v3 + 1]; nz += na[v3 + 2];
        }
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (!(len > 1e-8)) continue;
        nx /= len; ny /= len; nz /= len;
        for (let m = 0; m < g.length; m++) {
          const v3 = g[m] * 3;
          na[v3] = nx; na[v3 + 1] = ny; na[v3 + 2] = nz;
        }
      }
      nAttr.needsUpdate = true;
    }
    // 网格线框跟着物理节点走（只在打开时更新，避免白算）
    if (this.wire && this.wire.visible) {
      const pairs = this.wireNodePairs;
      const arr = this.wire.geometry.attributes.position.array;
      const nPairs = pairs.length / 2;
      // 沿「相对竖直轴」的径向把顶点外推一点点，让线浮在果冻表面上方，
      // 避免和表面同深度互相啃出锯齿
      const LIFT = 0.05;
      for (let e = 0; e < nPairs; e++) {
        const a3 = pairs[e * 2] * 3, b3 = pairs[e * 2 + 1] * 3;
        const o = e * 6;
        for (let s = 0; s < 2; s++) {
          const src = s === 0 ? a3 : b3;
          const px = x[src], py = x[src + 1], pz = x[src + 2];
          const rr = Math.hypot(px, pz);
          const k = rr > 1e-6 ? (rr + LIFT) / rr : 0;
          arr[o + s * 3] = px * k;
          arr[o + s * 3 + 1] = py + LIFT * 0.5;
          arr[o + s * 3 + 2] = pz * k;
        }
      }
      this.wire.geometry.attributes.position.needsUpdate = true;
    }
  }

  /**
   * 渲染期「脖子包络填充」。
   *
   * 问题：钩子把果冻拎起来时，XPBD + 体积守恒会把上半截抽成一根细脖子，
   * 看起来像被拉长的口香糖，不是参考图里那种从球体连续收窄的泪滴。
   * 物理上加宽它需要改形状记忆目标（会牵连整块的手感），代价太大。
   *
   * 做法：解算完之后，按「当前高度」算一条**平滑泪滴包络**，
   * 把比包络还瘦的顶点沿水平方向往外撑到包络上；比包络胖的顶点原地不动。
   *   - 只往外撑：静置 / 晃盘时轮廓本来就比包络胖，函数什么都不做，
   *     所以不会破坏「贴盘子内壁挤压」那套手感；
   *   - 拖动时才有意义：把细脖子填成漏斗，接住参考图的形体。
   *
   * 顶点位置已经写进 mesh（`base + (解算 - rest)`），这里只改 arr，
   * 下一帧会根据解算结果重写，所以不会累积漂移；法线在之后统一重算。
   */
  _applyNeckFill() {
    // 【第 58 轮 · 这里曾经把体积偷偷放大 22%】
    //   无头实测（散度定理算闭合网格体积）：静止 93.73 → 单点揪起 114.79，
    //   而同一时刻求解器的四面体体积是 92.72 → 92.70（完全守恒）。
    //   也就是说物理是对的，是这一步「撑胖」把肉加回来了 ——
    //   用户明令「✅ 正确：保持体积守恒，形变只是挤压位移，总体积不变」，
    //   撑出去 22% 等于又变成漏气气球的反向版本：越拉越鼓。
    //
    //   但也不能整套删掉：XPBD 在体积守恒下会把脖子拉成一根细柱，
    //   而参考图（Blender 软体，压力 12.1）是一段饱满的泪滴。
    //   折中：把包络的「兜底半径」抬高、撑开力度减半，
    //   让它只负责「别瘦成一根线」，不负责「把整块吹胖」。
    //   目标：揪起时网格体积涨幅 ≤ 6%。
    const tipFrac = 0.34;   // 顶端保留的最小半径比例，避免收成数学尖点
    const power = 2.2;      // 越大越「上窄下宽」
    const soften = 0.62;    // 包络曲线的圆润程度
    const gated = Math.min(1, Math.max(0, this._neckFill || 0));
    // 【第 49 轮】这条包络是「本体竖直地被吊着」时才好用的：
    // 它按本体自己的竖直方向把上沿往外撑成漏斗。可是现在整块会真的绕
    // 抓取点转到侧向吊挂，那时候重力方向已经和本体纵轴差了七八十度，
    // 再按纵轴撑漏斗，漏斗就长在碗的侧面 —— 看着像被压歪的帽子。
    // 所以倾角一大就把填充收掉，交给 XPBD 自己顺着重力垂。
    const tilt = 2 * Math.acos(Math.min(1, Math.abs(this.tiltQuat.w)));
    const tiltFade = Math.min(1, Math.max(0, 1 - tilt / 0.55));
    // 0.85 → 0.34：见函数开头的说明。这一步只补「太瘦」的地方，
    // 补到够用为止，不能把整块往外吹。
    const strength = 0.34 * gated * tiltFade;
    if (!(strength > 0.01)) return;
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      if (data.isFace) continue;    // 表情贴片不参与
      const attr = data.mesh.geometry.attributes.position;
      const arr = attr.array;
      const n = data.count;
      if (!n) continue;
      // 这一件的竖直范围（本地坐标），用来把高度归一化到 0..1
      let lo = Infinity, hi = -Infinity, maxR = 0;
      for (let v = 0; v < n; v++) {
        const y = arr[v * 3 + 1];
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      const span = hi - lo;
      if (!(span > 1e-4)) continue;
      // 先量出每一件最胖的半径，包络以它为基准，保证腰部不被夸张
      for (let v = 0; v < n; v++) {
        const r = Math.hypot(arr[v * 3], arr[v * 3 + 2]);
        if (r > maxR) maxR = r;
      }
      if (!(maxR > 1e-4)) continue;
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const x0 = arr[o], y0 = arr[o + 1], z0 = arr[o + 2];
        const r = Math.hypot(x0, z0);
        if (!(r > 1e-5)) continue;
        const u = Math.min(1, Math.max(0, (y0 - lo) / span));
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
        // 0.42 以下完全不动，0.42→0.67 线性淡入，避免出现一圈硬棱。
        const ramp = Math.min(1, Math.max(0, (u - 0.42) / 0.25));
        if (ramp <= 0) continue;
        const env = Math.pow(Math.max(0, 1 - Math.pow(u, power)), soften);
        const target = maxR * (tipFrac + (1 - tipFrac) * env);
        if (r >= target) continue;
        const k = 1 + (target / r - 1) * strength * ramp;
        arr[o] = x0 * k;
        arr[o + 2] = z0 * k;
      }
      attr.needsUpdate = true;
    }
  }

  /**
   * 把本体网格的体积缩回「静止时的体积」。
   *
   * 【第 58 轮 · 为什么需要这一步】
   * 用户对这块果冻的第一条硬约束是：
   *   ✅ 正确：保持体积守恒，形变只是挤压位移，总体积不变
   *   ❌ 禁止：拖动 / 摇晃时整体像漏气气球直接瘪掉、塌成薄片
   *
   * XPBD 求解器本身是守恒的（实测揪起全程四面体体积 92.72 → 92.70），
   * 但渲染阶段有两步会改写顶点：`_applyNeckFill()` 把瘦的地方往外撑。
   * 撑完网格体积会多出 10% 左右 —— 手感上就是「越拉越鼓、松手缩回去」，
   * 和「漏气瘪掉」是同一个错误的两面。
   *
   * 这里用散度定理算一次闭合网格体积，然后以质心为中心等比缩回去。
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   */
  _restoreMeshVolume() {
    const body = this.physicsData.find(d => !d.isFace && !d.isDeco);
    if (!body) return;
    if (!(this._restMeshVol > 1e-6)) return;
    const vol = this._meshVolume(body);
    if (!(vol > 1e-6)) return;
    const ratio = this._restMeshVol / vol;
    // 不求精确：留 3% 的容差，避免每帧都在两个方向之间反复横跳
    if (Math.abs(ratio - 1) < 0.03) return;
    const s = Math.cbrt(ratio);
    const arr = body.mesh.geometry.attributes.position.array;
    const n = body.count;
    let cx = 0, cy = 0, cz = 0;
    for (let v = 0; v < n; v++) { cx += arr[v * 3]; cy += arr[v * 3 + 1]; cz += arr[v * 3 + 2]; }
    cx /= n; cy /= n; cz /= n;
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      arr[o] = cx + (arr[o] - cx) * s;
      arr[o + 1] = cy + (arr[o + 1] - cy) * s;
      arr[o + 2] = cz + (arr[o + 2] - cz) * s;
    }
    body.mesh.geometry.attributes.position.needsUpdate = true;
  }

  /** 闭合网格体积（散度定理：V = Σ a·(b×c) / 6） */
  _meshVolume(data) {
    const g = data.mesh.geometry;
    const pos = g.attributes.position.array;
    const idx = g.index ? g.index.array : null;
    // 【第 58 轮】必须走索引缓冲。
    // 本体几何是 indexed 的（20441 个顶点 / 61323 个索引），
    // 直接按「每三个顶点是一个三角形」遍历，量到的不是体积而是一堆错配的四面体，
    // 还会因为 NaN 传出去变成 null。没有索引的几何（toNonIndexed 出来的）才走另一条路。
    let v = 0;
    if (idx) {
      const n = idx.length;
      for (let i = 0; i + 2 < n; i += 3) {
        const i0 = idx[i] * 3, i1 = idx[i + 1] * 3, i2 = idx[i + 2] * 3;
        const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
        const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
        const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];
        v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      }
    } else {
      const n = pos.length;
      for (let i = 0; i + 8 < n; i += 9) {
        const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
        const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
        const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
        v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
      }
    }
    return Math.abs(v);
  }

  /** 显示 / 隐藏物理网格线框 */
  setWireframe(on) {
    this.wireVisible = Boolean(on);
    if (!this.wire) return;
    this.wire.visible = this.wireVisible;
    if (this.wireVisible) this._writeMeshes();
  }

  _updateSwing(dt, skipTilt) {
    // 倾覆（重心摆）要不要在这一步积分：update() 的主体已经在拖拽之前算过一次，
    // 在那里重复积分等于把角速度翻倍、阻尼也吃两遍，果冻会转得又快又飘。
    if (!skipTilt) this._updateTilt(dt);
    if (BodyEnv.Config.swingLock < 0.99) {
      const swingK = 90 * (1 - BodyEnv.Config.swingLock * 0.8);
      const swingDamp = 9 + BodyEnv.Config.dampingRatio * 10;
      this.swingVel.x += (0 - this.swingPos.x) * swingK * dt - this.swingVel.x * swingDamp * dt;
      this.swingVel.y += (0 - this.swingPos.y) * swingK * dt - this.swingVel.y * swingDamp * dt;
      this.swingPos.x += this.swingVel.x * dt;
      this.swingPos.y += this.swingVel.y * dt;
      this.swingPos.x = THREE.MathUtils.clamp(this.swingPos.x, -0.22, 0.22);
      this.swingPos.y = THREE.MathUtils.clamp(this.swingPos.y, -0.22, 0.22);
    }
    this._applyOrientation();
  }

  /**
   * 重心倾覆：整块绕「抓取点」这根支点轴摆下去。
   *
   * 【为什么需要它】以前的求解器里，重力只是给每个节点各自加一个加速度
   * （`v.y += gravity * dt`），整套网格没有「绕某点转动」这一层自由度 ——
   * 于是你从侧面把它拎起来时，整块就像被一根看不见的钢筋撑着，姿态一动不动。
   * 真实果冻不会这样：手指勾住侧面往上一提，重心会自己荡到手指正下方，
   * 整块顺着重力翻下来，那个「往下垂」的力矩就是倾覆感。
   *
   * 【做法】把整块看成一个挂在支点上的摆：
   *   · 支点 = 光标（抓取点）
   *   · 摆锤 = 重心（局部坐标里的几何中心，随本体一起转）
   *   · 力矩 = 重心相对支点的位移 × 重力，方向永远把重心拽到支点正下方
   * 角速度积分成四元数，再乘到 group 上。
   *
   * 【为什么不直接把质量塞进 XPBD 网格】那会改掉每个节点的 invMass，
   * 而整套柔度标定（alphaCap / alphaV / alphaE…）全是按当前质量尺度定的，
   * 一动就会让几十个预设手感一起漂。这里用「刚体层」实现同一件事：
   * 重心主导惯性与力矩，外层网格继续只管自己的软形变，两者互不干扰。
   */
  _updateTilt(dt) {
    if (!(dt > 1e-5)) return;
    const cfg = BodyEnv.Config;
    const G = Math.abs(cfg.gravity == null ? -35 : cfg.gravity);
    const R = this.bodyRadius || 3.2;
    // 转动惯量按实心球估：I = 0.4·m·R²，单位质量下 invI = 2.5 / R²。
    // 再乘 0.35 是「果冻比一个同尺寸实心球更沉、更拖泥带水」的经验修正：
    // 不修正时 α 能到 27 rad/s²，抬手的瞬间整块会「啪」地甩过去；
    // 修到约 9.5 rad/s²，翻下去需要半秒左右，才有「坠」的实感。
    const invI = (2.5 / (R * R)) * 0.75;

    const dragging = this.isDragging && this.grabBodyTarget;
    // 只有真的把果冻拎离盘子才让重力把它翻下去。
    //   · 贴着盘子横向拖：盘面还托着整块，翻它不真实；
    //   · 刚离地一点点就翻：底部会从盘面上扫过去（视觉上穿盘）。
    // 所以先让「起手位移」吃掉 0.15 的余量，再按 0.35 倍半径爬到满力。
    //
    // 【第 58 轮 · 抓侧面为什么完全不翻】
    //   旧写法只看**纵向抬升** rise = 抓点y − 起手y。抓侧面往侧面拖、或者只把
    //   侧面往外提一点点，rise 一直是 0 → gate = 0 → 力矩整个不算，
    //   只剩弹簧把本体死死按回竖直。用户说的「抓侧面像块石头」就是这个。
    //   现在把「抓点相对起手位置的总位移」也算进去：
    //   横向拉开同样的距离，重心同样拥有力臂，本体就该绕手指翻下去。
    let gate = 0;
    if (dragging) {
      const start = this._grabStartGroup;
      const dx = this.grabBodyTarget.x - (start.x || 0);
      const dy = Math.max(0, this.grabBodyTarget.y - (start.y || 0));
      const dz = this.grabBodyTarget.z - (start.z || 0);
      // 竖直方向 1:1 计入；水平方向打 0.75 折（横向拖主要是「拖着走」，
      // 不该像拎起来那样立刻翻倒，但仍要能被拖翻）。
      const travel = Math.hypot(dx * 0.75, dy, dz * 0.75);
      gate = Math.min(1, Math.max(0, travel - 0.15) / (R * 0.35));
    }

    let wx = 0, wy = 0, wz = 0;
    if (gate > 0.001) {
      // 重心在世界里的位置 = 本体位置 + 旋转·缩放后的局部位移。
      // 缩放这一步不能漏：_comLocal 是物理网格（未缩放）里的坐标，
      // 漏掉它，果冻被缩到一半大时重心还留在原来那圈，力臂算大了将近一倍，
      // 侧面一拎就翻过头。
      _tiltV.copy(this._comLocal)
        .multiply(this.group.scale)
        .applyQuaternion(this.tiltQuat)
        .add(this.group.position);
      // r = 重心 − 支点（支点就是手指勾住的那一点）
      _tiltR.copy(_tiltV).sub(this.grabBodyTarget);
      // τ = r × F，F = (0, −G, 0)  →  τ = (G·r.z, 0, −G·r.x)
      // 平衡位置就是「重心正好落在支点正下方」，所以它会自己荡到那里停住。
      wx = G * _tiltR.z * invI * gate;
      wz = -G * _tiltR.x * invI * gate;
    } else {
      // 没在拖 / 还没拎起来：用弹簧把倾角拉回竖直。
      //
      // 这里以前写成 ω = q.xyz · k（k=90），拿四元数的 xyz 直接当角度用。
      // 小角度时 q.xyz ≈ 半角，还凑合；倾到 70° 时 q.x ≈ 0.57，
      // 算出来的角速度是 51 rad/s —— 一帧转 0.85 弧度，弹簧立刻飞出可行域，
      // 于是松手后本体不是「站直」，而是在几十度之间乱抖最后卡在某个角度。
      // 正确做法是还原成轴角：ω = 轴 · 角度 · k。
      //
      // 【符号】四元数增量是 premultiply(dq)，dq 绕「当前转轴的方向」转正角 → 倾角变大。
      // 想让本体站回去，角速度必须取**反方向**。上一版这里是正的，
      // 于是松手后本体不是回正，而是被这个「弹簧」一路推着越翻越倒
      // （实测 0.5 秒 −8°、1.5 秒 −26°、2.5 秒 −78° 直到限幅卡死）——
      // 用户说的「松手卡住、不会完全掉下来」就是它。
      const q = this.tiltQuat;
      const w = Math.min(1, Math.abs(q.w));
      const ang = 2 * Math.acos(w);          // [0, π]
      if (ang > 1e-5) {
        const sinHalf = Math.sin(ang * 0.5);
        const k = 11;                         // 约 0.3 秒站直
        const gain = -(ang * k) / sinHalf;
        const s = q.w >= 0 ? 1 : -1;
        wx = q.x * s * gain;
        wy = q.y * s * gain;
        wz = q.z * s * gain;
      }
    }

    this.tiltOmega.x += wx * dt;
    this.tiltOmega.y += wy * dt;
    this.tiltOmega.z += wz * dt;
    // 阻尼：拖拽时小（让它真的荡下去），回正时大（两三个来回内停住）
    //
    // 【第 58 轮】松手后的 0.12 秒里也用「拖拽级」的小阻尼：
    //   否则刚松手就被 7.5 的阻尼把角速度吃掉，本体在 78° 附近僵住 ——
    //   用户说的「松手卡住、不会完全掉下来」里就有一半是这里造成的。
    if (this._tiltSettleGrace > 0) this._tiltSettleGrace = Math.max(0, this._tiltSettleGrace - dt);
    const damp = (gate > 0.001 || this._tiltSettleGrace > 0) ? 1.4 : 7.5;
    const decay = Math.exp(-damp * dt);
    this.tiltOmega.multiplyScalar(decay);

    // 角速度 → 四元数增量：dq = 0.5 · ω ⊗ q
    const wl = this.tiltOmega.length();
    if (wl > 1e-6) {
      _tiltQ.setFromAxisAngle(_tiltAxis.copy(this.tiltOmega).divideScalar(wl), wl * dt);
      this.tiltQuat.premultiply(_tiltQ).normalize();
    }

    // 限幅：最多翻 78°，再大就变成倒立了，不是果冻该有的样子
    const ang = 2 * Math.acos(Math.min(1, Math.abs(this.tiltQuat.w)));
    if (ang > 1.36) {
      _tiltQ.setFromAxisAngle(_tiltAxis.set(this.tiltQuat.x, this.tiltQuat.y, this.tiltQuat.z).normalize(), 1.36);
      this.tiltQuat.copy(_tiltQ);
      this.tiltOmega.multiplyScalar(0.4);
    }
    // 完全站直时归零，避免长期累积浮点噪声让本体一直「歪一丝」
    if (ang < 1e-4 && this.tiltOmega.length() < 1e-4) {
      this.tiltQuat.set(0, 0, 0, 1);
      this.tiltOmega.set(0, 0, 0);
    }
  }

  /** 把「倾覆四元数」和「装饰性微晃」合成为本体的最终朝向 */
  _applyOrientation() {
    _tiltE.set(this.swingPos.y, 0, this.swingPos.x, 'XYZ');
    _tiltQ2.setFromEuler(_tiltE);
    // 只负责「转」。绕支点带来的位移补偿放在拖拽块里做 ——
    // 那里才是每帧重新决定本体该停在哪的地方，混在一起会互相覆盖。
    this.group.quaternion.copy(this.tiltQuat).multiply(_tiltQ2);
  }
}
