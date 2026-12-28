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
import { bindSurface, bindingFrame, bindingNodeFrames } from './softbody.mesh.js';
import { appendSoftParts } from './softbody.parts.js';
import { createSoftPartContact } from './softbody.selfcontact.js';
import { createSolver } from './softbody.core.js?v=dual-1';
import { createContactPulse, advanceContactPulse } from './softbody.contact.js';

const _tmpV = new THREE.Vector3();

// 天花板碰撞面与天花板平面之间的余量（世界单位）。
// 留一点点是因为渲染网格的顶点会略高于物理节点（表面鼓包 / 落体拉长），
// 完全贴到 0 的话高速顶上去那一瞬间可能有一两帧穿进天花板平面里。
// 0.05 在画面上看不出来（果冻总高 3.0 单位，约 1.7%），
// 但足够吸收网格那点外扩，不会再有「离天花板还有一大截」的空隙。
const CEILING_MARGIN = 0.05;
// 天花板碰撞的恢复系数：接触瞬间向上的速度按这个比例反向弹回。
// 0 = 完全非弹性（旧行为，顶上去像撞隐形墙，直接停住）；
// 0.32 让果冻被天花板接住后还能弹一下再落回去。
const CEILING_RESTITUTION = 0.32;
// 天花板摩擦：接触的那一层节点，水平速度按 (1 - µ) 衰减。
// 斜着甩上去不会贴着天花板滑行，而是被「磨」一下再掉。
const CEILING_FRICTION = 0.38;
// 接触层厚度（占整块世界高度的比例）：只有顶部这一薄层吃碰撞冲量，
// 更深处继续往上顶，靠 XPBD 形状约束把果冻压扁 —— 这才是「撞」而不是「钉住」。
const CEILING_BAND_FRAC = 0.075;
// 重心倾斜用的一次性临时量（避免每帧 new）
const _tiltV = new THREE.Vector3();
const _tiltR = new THREE.Vector3();
const _tmpOff = new THREE.Vector3();
const _tiltAxis = new THREE.Vector3();
const _tiltQ = new THREE.Quaternion();
const _tiltQ2 = new THREE.Quaternion();
const _tiltE = new THREE.Euler();
const _qInv = new THREE.Quaternion();
// 天花板石膏线凸壳碰撞用的临时量（避免每帧 new）
const _moldInv = new THREE.Matrix4();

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
  // 房间天花板高度（世界坐标）。果冻整块顶到它就会被推回来 ——
  // 0 重力下把果冻往上拖、或者松手后它自己往上飘，都不会穿过天花板飞出房间。
  roomCeilingY: null,
  // 顶部与天花板之间留出的余量（世界单位），默认见文件头 CEILING_MARGIN
  ceilingMargin: null,
  // 天花板碰撞的恢复系数 / 摩擦（不填就用文件头 CEILING_RESTITUTION / CEILING_FRICTION）
  ceilingRestitution: null,
  ceilingFriction: null,
  // 天花板石膏线的粗略凸壳（世界坐标 AABB 数组，m46498）：每个盒子自身即凸体
  ceilingMoldingHulls: null,
  // 天花板吊灯（球形障碍）：{ center: Vector3, home: Vector3, radius, push: {x,y,z,n} }
  // 果冻撞到它会被挤开，同时把反作用累计进 push，由 main.js / body 把灯顶得晃一下。
  lampObstacle: null,
  // 房间装饰（静态球形障碍数组）：[{ center: Vector3, radius }]
  // 和吊灯走同一条碰撞通道，只是不产生反作用（家具不会被顶飞）。
  decorObstacles: null,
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
    // 松手后继续抹平轴对称的剩余时间（秒）
    this._symWarm = 0;

    this.swingPos = new THREE.Vector2(0, 0);
    this.swingVel = new THREE.Vector2(0, 0);

    // ---- 重心质点（第 49 轮）----
    // 松手后继续抹平轴对称的剩余时间（秒）
    // 这里单开一个低频振荡器承担「停了之后还在抖 2~3 秒」，见 _integrateWobble。
    this._wobX = 0; this._wobZ = 0;
    this._wobVX = 0; this._wobVZ = 0;
    this._shakeDrive = 0;         // 摇盘强度的衰减记忆（停手后用来续上一个初始振幅）
    this._lastShakeAt = -1e9;
    this._shakeDirX = 0; this._shakeDirZ = 0;

    // ---- 重心质点（第 49 轮）----
    // 用户要的「在中心加一个高密度质量质点」：整块的惯性 / 重力 / 力矩都由它主导，
    // 外层网格只负责果冻自己的拉伸挤压。它**不渲染、不可见**。
    //
    // 实现方式：它是「刚体层」的重心——抓取点当支点、重心当摆锤。
    // XPBD 网格另外管理真实节点质量；相对重量改变节点惯性与自重形变，
    // 材料柔度始终按 1x 网格标定，避免校准抵消质量变化。
    this._comLocal = new THREE.Vector3(0, 0, 0);   // 重心（身体局部坐标）
    this.tiltQuat = new THREE.Quaternion();        // 整块相对竖直的倾角
    this.tiltOmega = new THREE.Vector3();          // 角速度（世界轴）
    this._grabPivotLocal = null;                   // 抓取点（身体局部坐标）

    this.squash = 0;
    this.squashVel = 0;
    // 【第 66 轮·失重感】松手后的整块下落原先只是「刚性平移」：
    // position.y 在变，网格本身一个顶点都不动。真实果冻从空中掉下来，
    // 会因为下端被空气和自重压住而拉长（颈缩），落地那一下再压扁回弹。
    // 这个量在这里单独跟踪（0 = 静止比例，正 = 竖向拉长，负 = 压扁），
    // 由 _updateBodyFallShape 每帧推进，_writeMeshes 里以重心为原点等比应用，
    // 横向反向缩放保持体积。 */
    this.fallStretch = 0;
    this.fallStretchVel = 0;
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
    this.softSolids = meshEntries.flatMap(entry => entry.softSolids || []);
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
      // Transmissive bodies use the refracted-light pass; opaque materials
      // still cast their regular shadow when the material is changed.
      mesh.castShadow = !entry.isFace && !entry.isDeco && !(entry.mat.transmission > 0.05);
      mesh.receiveShadow = !entry.isFace;
      if (entry.isFace) mesh.renderOrder = 10;
      this.group.add(mesh);

      const count = geo.attributes.position.count;
      const basePos = geo.attributes.position.array.slice();
      // 【第 58 轮】isBodyMask：区分「车削本体顶点」和「耳朵 / 角顶点」。
      // main.js 在合并前的每个几何上写了一个 isBody(0/1) 属性，合并后仍保留。
      // 轴对称恢复只对本体成立（本体是旋成体，耳朵不是），
      // 不分就只能把耳朵一起按圈抹平，揉出一片褶皱披肩。
      const isBodyMask = geo.attributes.isBody
        ? Float32Array.from(geo.attributes.isBody.array)
        : null;
      this.physicsData.push({
        isFace: Boolean(entry.isFace),
        isDeco: Boolean(entry.isDeco),
        mesh,
        basePos,
        isBodyMask,
        softParts: geo.attributes.softPart ? Uint16Array.from(geo.attributes.softPart.array) : null,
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

    // Cache the primary body entry once. It is reused by every render writeback
    // and avoids repeatedly scanning physicsData on the hot path.
    this._bodyData = this.physicsData.find(d => !d.isFace && !d.isDeco) || null;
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
      const restBody = this._bodyData;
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
      // Give the 0.5..2 control a visible density range (240..3200 body
      // nodes), rather than a 600..1000 change diluted by the cube root.
      const nodeTarget = Math.round(Math.max(240, Math.min(3200, 800 * d * d)));
      phys = buildJellyDelaunay({
        height: prof.height,
        bottom: prof.bottom,
        radiusAt: prof.radiusAt,
        nodeTarget,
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
    phys = appendSoftParts(phys, this.softSolids, this.center);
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
      engine: BodyEnv.Config.physicsEngine,
      nodes,
      nodeCount: phys.nodeCount,
      delaunay: useDelaunay,
      bodyNodeCount: phys.bodyNodeCount,
      bodyTetCount: phys.bodyTetCount,
      attachmentEdges: phys.attachmentEdges,
      tets: phys.tets, tetCount: phys.tetCount, restVol: phys.restVol,
      edges: phys.edges, edgeCount: phys.edgeCount, restLen: phys.restLen,
      invMass: phys.invMass, totalMass: phys.totalMass,
      nodeDepth,
      nodeComplianceScale: phys.nodeComplianceScale || null,
      anchoredFree: phys.anchoredFree || null,
      surfIds: new Int32Array(0), surfWeights: new Float32Array(0), surfaceCount: 0,
    });
    this.solver.setMassScale(BodyEnv.Config.massScale ?? 1);
    this._softPartContact = createSoftPartContact(this.phys, this.solver);
    if (!this._contactPulses) this._contactPulses = []; else this._contactPulses.length = 0;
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
    const bind = bindSurface(data.basePos, phys, data.softParts);
    const rest = data.restInterp;
    data.bindIds = bind.ids;
    data.bindWeights = bind.weights;
    data.binding = bind;
    // Capture authored smooth normals once; mesh rebuilding may happen after deformation.
    if (!data.bindingRestNormals) data.bindingRestNormals = Float32Array.from(data.mesh.geometry.attributes.normal.array);
    // Body skin uses a continuous nodal rotation field; appendages use cell rotation.
    // No distance cutoff creates a seam across the body skin.
    if(data.isBodyMask)for(let v=0;v<data.count;v++)
      // Exterior offsets describe unresolved skin thickness and appendage detail.
      // Stretch belongs to the solved nodes; straining this thickness again
      // amplifies compressed cap cells into an artificial raised ring.
      bind.rigidOffsets[v]=data.softParts?.[v] > 0 ? 0 : (data.isBodyMask[v]>.5?2:1);
    // Binding tetrahedra are dense integer ids. An indexed cache avoids Map
    // hashing for every attached vertex during mesh writeback.
    data.transportFrames = new Array(this.phys.tetCount);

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
        const key = (data.softParts?.[v] || 0) + ':' + Math.round(data.basePos[v * 3] / R) + ',' +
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
        bind.tetIds[v] = bind.tetIds[f];
        bind.rigidOffsets[v] = bind.rigidOffsets[f];
        for (let k=0;k<3;k++) bind.offsets[v*3+k] = bind.offsets[f*3+k];
        groups[rec.group].push(v);
      }
      // 只保留「真的有多份」的组，写回网格时用它同步法线
      data.weldGroups = groups.filter(g => g.length > 1);
      // UV duplicates retain different one-sided authored normals. Weld the
      // immutable source too, before physical normal transport reads it.
      const normals=data.bindingRestNormals;
      for(const group of data.weldGroups) {
        let nx=0,ny=0,nz=0;
        for(const v of group){nx+=normals[v*3];ny+=normals[v*3+1];nz+=normals[v*3+2];}
        const length=Math.hypot(nx,ny,nz);
        if(length>1e-12) for(const v of group){normals[v*3]=nx/length;normals[v*3+1]=ny/length;normals[v*3+2]=nz/length;}
      }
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
    this.restCom = this._com();
    this._surfaceRotation = null;
    // 渲染网格重新绑定
    this.physicsData.forEach(d => this._bindEntry(d));
    this._buildWire();
    this.setWireframe(this.wireVisible);
    this.settle(1.2);
    this._writeMeshes();
    // 【第 58 轮】重建网格后静止体积会变，基线跟着重记一次
    this._restMeshVol = 0;
    {
      const restBody = this._bodyData;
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
   * 天花板碰撞（第 87 轮加限位，第 95 轮改成真碰撞）
   *
   * 房间是个封闭的盒子：四面墙 + 地面在求解器里都有约束，唯独天花板没有。
   * 0 重力模式下把果冻往上拖、或者松手后它自己往上飘，就会直接穿过天花板飞出去。
   *
   * 【为什么不写进求解器】用户明确要求「不要动软体全局 XPBD 运算」，
   * 所以这里做的是**求解之后**的位置级碰撞，不动任何约束 / 参数：
   *   · 整块（group）往下推回，不逐节点改坐标 —— 形变完全保持原样；
   *   · 推回之后给「贴着天花板的那一层节点」一次冲量：向上的速度按恢复系数
   *     反向（会弹回来），水平速度按摩擦衰减 —— 这是碰撞，不是硬钳制；
   *   · 更深的节点继续往上顶，靠 XPBD 形状约束把果冻压扁再弹开，
   *     所以画面是「顶到天花板 → 压一下 → 被接住再落回」，不是瞬间定住；
   *   · 拖拽时把光标目标一起压下来，避免抓取约束每帧又把果冻往天花板里拉。
   * 碰撞面高度 = 天花板 y − margin（见 CEILING_MARGIN / BodyEnv.ceilingMargin）。
   */

  /** 顶部最多能到的高度（世界坐标）；没有配置天花板时返回 null */
  _ceilingLimitY() {
    const ceil = BodyEnv.roomCeilingY;
    if (ceil == null || !Number.isFinite(ceil)) return null;
    const m = BodyEnv.ceilingMargin;
    return ceil - (Number.isFinite(m) ? m : CEILING_MARGIN);
  }

  /**
   * 整块果冻现在最高的一点（世界坐标）。
   * 物理节点是「身体局部坐标」，要过一遍 group 的世界矩阵（含倾角 / 缩放），
   * 只算世界 y 分量，省掉另外两行的乘法。
   */
  _worldTopY() {
    const solver = this.solver;
    if (!solver || !(solver.nodeCount > 0)) {
      return this.group.position.y + (this.topY || 0) * (this.group.scale.y || 1);
    }
    const m = this.group.matrixWorld.elements;
    const x = solver.x;
    const n = solver.nodeCount;
    let top = -Infinity;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const wy = m[1] * x[i3] + m[5] * x[i3 + 1] + m[9] * x[i3 + 2] + m[13];
      if (wy > top) top = wy;
    }
    return Number.isFinite(top) ? top : this.group.position.y;
  }

  /**
   * 拖拽侧限位：把光标目标压到「整块顶部刚好碰到天花板」的位置。
   * 抓点之上还有多高，就往下让多少 —— 抓着底部往上拖一样不会穿顶。
   */
  _clampGrabTargetToCeiling() {
    const limit = this._ceilingLimitY();
    if (limit == null || !this.grabBodyTarget) return;
    this.group.updateMatrixWorld(true);
    const above = Math.max(0, this._worldTopY() - this.grabBodyTarget.y);
    const maxY = limit - above;
    if (this.grabBodyTarget.y > maxY) this.grabBodyTarget.y = maxY;
  }

  /**
   * 天花板碰撞：顶部越界就把整块推回，并给接触层一次反弹冲量。
   * 必须在求解之后、写回网格之前调用。
   * @returns {number} 这一帧被推回的位移（0 = 没顶到天花板）
   */
  clampToCeiling() {
    const limit = this._ceilingLimitY();
    if (limit == null || !this.group) return 0;
    // 位置刚被改过时矩阵还是上一帧的，先刷新一次再量顶部
    this.group.updateMatrixWorld(true);
    const top = this._worldTopY();
    const over = top - limit;
    if (!(over > 0)) { this._ceilingPush = 0; return 0; }

    // 1) 整块下移（位置级；节点坐标一个都不改，形变保持原样）
    this.group.position.y -= over;
    this.group.updateMatrixWorld(true);
    // 地面位置缓存跟着刷新，免得下一帧拿旧位移算接触
    this.updateFloor();

    // 2) 接触冲量（碰撞，不是钳制）：只作用于顶部的接触层
    //    向上的速度按恢复系数反向 → 会弹回来；水平速度按摩擦衰减 → 不会贴着滑。
    //    更深的节点不动它，让 XPBD 形状约束把果冻压扁再弹开。
    const cfgR = BodyEnv.ceilingRestitution;
    const R = Number.isFinite(cfgR) ? Math.min(1, Math.max(0, cfgR)) : CEILING_RESTITUTION;
    const cfgMu = BodyEnv.ceilingFriction;
    const mu = Number.isFinite(cfgMu) ? Math.min(1, Math.max(0, cfgMu)) : CEILING_FRICTION;
    const grip = 1 - mu;
    const s = this.group.scale.y || 1;
    const height = Math.max(0.2, (this.heightRange || 3.2) * s);
    const bandY = limit - Math.max(0.06, CEILING_BAND_FRAC * height);
    const m = this.group.matrixWorld.elements;
    const v = this.solver.v;
    const x = this.solver.x;
    const n = this.solver.nodeCount;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const wy = m[1] * x[i3] + m[5] * x[i3 + 1] + m[9] * x[i3 + 2] + m[13];
      if (!(wy >= bandY)) continue;         // 只有贴顶的那一层吃冲量
      if (v[i3 + 1] > 0) v[i3 + 1] = -v[i3 + 1] * R;
      v[i3] *= grip;
      v[i3 + 2] *= grip;
    }
    // 整块的世界速度 / 拖拽速度同步反弹，别让上层逻辑当成「还在往上飞」
    if (this.velocity.y > 0) this.velocity.y = -this.velocity.y * R;
    if (this.dragVel.y > 0) this.dragVel.y = -this.dragVel.y * R;

    // 3) 拖拽目标同步下移，否则抓取约束会把果冻往天花板里继续拉长
    if (this.isDragging && this.grabBodyTarget) this.grabBodyTarget.y -= over;

    // 4) 贴顶也算「有接触」：保持解算状态，别在顶到天花板时睡着
    this.contactWake = Math.max(this.contactWake || 0, 0.2);
    this._ceilingPush = over;
    return over;
  }

  /**
   * 天花板石膏线的粗略凸壳碰撞（m46498）。
   * 石膏线沿四边墙顶一圈，用 4 条靠墙长条 AABB 近似（每条自身就是凸盒）。
   * 位置级碰撞：只有整块接近天花板高度时才逐节点检查，把穿入盒子的节点沿
   * 最浅的可退方向推出并衰减速度。放在 clampToCeiling 之后、写网格之前。
   * @returns {number} 被修正的节点数（0 = 没碰到）
   */
  _collideCeilingMolding() {
    const hulls = BodyEnv.ceilingMoldingHulls;
    const solver = this.solver;
    if (!hulls || !hulls.length || !solver) return 0;
    const n = solver.nodeCount;
    if (!(n > 0)) return 0;
    this.group.updateMatrixWorld(true);
    const e = this.group.matrixWorld.elements;
    const x = solver.x;
    let bottom = Infinity;
    for (let hi = 0; hi < hulls.length; hi++) {
      if (hulls[hi].minY < bottom) bottom = hulls[hi].minY;
    }
    const PAD = 0.03;
    // O(1) 快速剔除（含旋转/摆动余量）：离天花板还远就不扫节点，日常零开销
    const approxTop = this.group.position.y + (this.topY || 0) * (this.group.scale.y || 1) + 1.2;
    if (!(approxTop > bottom - PAD)) return 0;
    let top = -Infinity;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const wy = e[1] * x[i3] + e[5] * x[i3 + 1] + e[9] * x[i3 + 2] + e[13];
      if (wy > top) top = wy;
    }
    if (!(top > bottom - PAD)) return 0;
    _moldInv.copy(this.group.matrixWorld).invert();
    const ie = _moldInv.elements;
    const v = solver.v;
    let hits = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const lx = x[i3], ly = x[i3 + 1], lz = x[i3 + 2];
      let wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      let wy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      let wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      if (wy < bottom - PAD) continue;
      let moved = false;
      for (let hi = 0; hi < hulls.length; hi++) {
        const h = hulls[hi];
        if (wx <= h.minX - PAD || wx >= h.maxX + PAD) continue;
        if (wz <= h.minZ - PAD || wz >= h.maxZ + PAD) continue;
        if (wy <= h.minY - PAD || wy >= h.maxY + PAD) continue;
        // 选穿透最浅的可退面；不往 +Y 推（上面就是天花板）
        let bestD = Infinity, nx = 0, ny = 0, nz = 0;
        const dMinX = wx - (h.minX - PAD);
        if (dMinX < bestD) { bestD = dMinX; nx = -1; ny = 0; nz = 0; }
        const dMaxX = (h.maxX + PAD) - wx;
        if (dMaxX < bestD) { bestD = dMaxX; nx = 1; ny = 0; nz = 0; }
        const dMinY = wy - (h.minY - PAD);
        if (dMinY < bestD) { bestD = dMinY; nx = 0; ny = -1; nz = 0; }
        const dMinZ = wz - (h.minZ - PAD);
        if (dMinZ < bestD) { bestD = dMinZ; nx = 0; ny = 0; nz = -1; }
        const dMaxZ = (h.maxZ + PAD) - wz;
        if (dMaxZ < bestD) { bestD = dMaxZ; nx = 0; ny = 0; nz = 1; }
        wx += nx * bestD; wy += ny * bestD; wz += nz * bestD;
        moved = true;
      }
      if (!moved) continue;
      x[i3] = ie[0] * wx + ie[4] * wy + ie[8] * wz + ie[12];
      x[i3 + 1] = ie[1] * wx + ie[5] * wy + ie[9] * wz + ie[13];
      x[i3 + 2] = ie[2] * wx + ie[6] * wy + ie[10] * wz + ie[14];
      v[i3] *= 0.7; v[i3 + 1] *= 0.7; v[i3 + 2] *= 0.7;
      hits++;
    }
    if (hits > 0) this.contactWake = Math.max(this.contactWake || 0, 0.2);
    return hits;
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
    const sx = this.group.scale.x || 1;
    const sy = this.group.scale.y || 1;
    const sz = this.group.scale.z || 1;
    const gx = this.group.position.x, gy = this.group.position.y, gz = this.group.position.z;
    const lamp = BodyEnv.lampObstacle;      // { center: Vector3, radius: number, push: Vector3, count }
    if (lamp && lamp.center) {
      // 换算到「物理节点局部坐标」（节点坐标 = 世界坐标 - group 位移，再除缩放）
      list.push({
        x: (lamp.center.x - gx) / sx,
        y: (lamp.center.y - gy) / sy,
        z: (lamp.center.z - gz) / sz,
        r: (lamp.radius || 0.62) / Math.max(sx, 1e-3),
        push: lamp.push,          // 共享同一个对象，求解器会往里累加
        ref: lamp,
      });
    }
    // 房间装饰（甜甜圈垫 / 蘑菇凳 / 糖果罐 / 盆栽）：静态实心球障碍。
    // 和吊灯用同一条碰撞通道：果冻被挤上去会压出凹陷，体积从旁边鼓出来。
    const decor = BodyEnv.decorObstacles;
    if (decor && decor.length) {
      for (let i = 0; i < decor.length; i++) {
        const d = decor[i];
        if (!d || !d.center) continue;
        list.push({
          x: (d.center.x - gx) / sx,
          y: (d.center.y - gy) / sy,
          z: (d.center.z - gz) / sz,
          r: (d.radius || 0.5) / Math.max(sx, 1e-3),
          push: null,
          ref: d,
        });
      }
    }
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
    const strain=this.solver.getMaterialStrain();
    // A moving reference must not absorb a folded material configuration.
    // Thresholds allow small static gravitational compression, while rejecting
    // stretched edges and nearly collapsed tets regardless of current speed.
    // Thin ears settle with a little more local compression than the broad
    // body. Accept that supported equilibrium only after motion has decayed;
    // keep rejecting a collapsed cell, broad strain, or a moving appendage.
    if(strain.max>0.12 || strain.rms>0.015 || strain.minVolume<0.6
      || (strain.max>0.08 && (rmsHint == null || rmsHint>0.02))) return true;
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

  _com(out) {
    const x = this.solver.x;
    const n = this.solver.nodeCount;
    let sx = 0, sy = 0, sz = 0, total=0;
    for (let i = 0; i < n; i++) {
      const m=this.solver.mass[i] || 0;
      sx += x[i * 3]*m; sy += x[i * 3 + 1]*m; sz += x[i * 3 + 2]*m; total+=m;
    }
    if (out) {
      if (total > 0) { out[0]=sx/total; out[1]=sy/total; out[2]=sz/total; }
      else { out[0]=0; out[1]=0; out[2]=0; }
      return out;
    }
    return total>0 ? [sx/total,sy/total,sz/total] : [0,0,0];
  }

  applyScaleAndHeight() {
    const baseS = BodyEnv.Config.puddingScale * this.baseScale;
    this.group.scale.setScalar(baseS);
    const plate = BodyEnv.plate;
    const plateTop = plate && plate.visible !== false
      ? plate.position.y + (plate.geometry.parameters.height * plate.scale.y) / 2
      : null;
    this.plateTopWorldY = plateTop;
    this.plateRadiusWorld = plateTop == null
      ? 0
      : (BodyEnv.plateRadius == null ? 3.35 : BodyEnv.plateRadius) * plate.scale.x;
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
  /**
   * 整块现在「从旋转中心往下伸出多远」。
   *
   * 没倾斜时就是半个高度（bottomY 的绝对值）；一旦绕水平轴倒下，
   * 侧面那一圈半径就顶到地面上了 —— 倾斜 90° 时伸出的长度就是 bodyRadius。
   * 用 h·cos、R·sin 两个分量合成（椭球近似），中间角度也连续。
   *
   * 少了这一项，躺下的果冻会被当成立着的来算落点：
   * 它的一半身子会插进盘子，然后靠 rigdpush 弹出来 —— 那一下就是用户说的
   * 「松手瞬间跳一下」。
   */
  _tiltExtent() {
    const sy = this.group.scale.y || 1;
    const sx = this.group.scale.x || 1;
    const h = Math.max(1e-3, -this.bottomY * sy);
    const r = Math.max(1e-3, (this.bodyRadius || 3.2) * sx);
    const q = this.tiltQuat;
    const ang = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
    const c = Math.cos(ang), s = Math.sin(ang);
    return Math.sqrt(h * h * c * c + r * r * s * s);
  }

  _refreshFloorY() {
    const plateTop = this.plateTopWorldY;
    const plateR = this.plateRadiusWorld || 0;
    let groundTop;
    if (plateTop == null) {
      // 盘子不存在 → 直接落在房间地面
      groundTop = BodyEnv.roomFloorY == null ? 0 : BodyEnv.roomFloorY;
    } else {
      // 盘子存在：看果冻的水平位置是否还在盘子圆盘上方
      const rr = Math.hypot(this.group.position.x-(this._plateWorldX||0), this.group.position.z-(this._plateWorldZ||0));
      const stillOnPlate = rr <= plateR;
      groundTop = stillOnPlate
        ? plateTop
        : (BodyEnv.roomFloorY == null ? plateTop : BodyEnv.roomFloorY);
    }
    this._activeGroundTop = groundTop;
    // 落点 = 支撑面 + 一点点抬升 + 身体从旋转中心往下伸出的长度
    // （bottomY 是负数，原来的 `- bottomY * s` 其实就是「加一个正的伸出量」；
    //   这里换成按倾角算的同一个量，立着时数值完全一样）
    //
    // 【第 63 轮】「身体最低点」改成按当前倾角算：立着时还是 2.04，躺下时变成
    // 半径 3.4 → 落点自动抬高，躺着的果冻才不会一半陷进盘子里。
    this.floorY = groundTop + this.plateLift + this._tiltExtent();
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
    const top = this.plateTopWorldY == null ? (BodyEnv.roomFloorY || 0) : this.plateTopWorldY;
    return (top + this.plateLift - this.group.position.y) / (this.group.scale.y || 1);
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
    this._startContact(worldPoint, opts.worldNormal || opts.normal, opts, false);
  }

  _startContact(worldPoint, worldNormal, opts, spoon) {
    this.group.updateWorldMatrix(true, false);
    const localHit = this.group.worldToLocal(worldPoint.clone());
    let localNormal = null;
    if (worldNormal) {
      // Normals pull back with the transpose of the local-to-world transform.
      // This remains correct with a rotated parent and nonuniform body scale.
      localNormal = worldNormal.clone().applyMatrix3(
        new THREE.Matrix3().setFromMatrix4(this.group.matrixWorld).transpose(),
      ).normalize();
    }
    const effect = Math.max(0, Math.min(1, (BodyEnv.Config.effectRadius ?? 62) / 100));
    const radius = opts.radius ?? this.bodyRadius * (spoon ? 0.20 + 0.20*effect : 0.14 + 0.17*effect);
    const pulse = createContactPulse(this.solver, this.phys.indices, localHit, localNormal, {
      ...opts, radius,
      strength: opts.strength ?? (spoon ? 180 : 240) * (BodyEnv.Config.pokeForce ?? 1),
    });
    if (!pulse) return;
    if ((BodyEnv.Config.plasticity || 0) > 0) this.solver.beginPlasticContact(pulse.ids, pulse.dv.map(Math.abs), pulse.radius);
    this.wake();
    this.settleDelay = 0;
    this.quietFrames = 0;
    this.contactWake = Math.max(this.contactWake, pulse.duration + 0.15);
    if (this._contactPulses.length >= 4) this._contactPulses.shift();
    this.hitPoint = this.hitPoint || new THREE.Vector3();
    this.hitPoint.copy(localHit);
    this._contactPulses.push(pulse);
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
    this._startContact(worldPoint, worldNormal, opts, true);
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
      // 【第 58 轮】0.30 → 0.58。
      //   0.30 时只有抓点附近一小片被牢牢钩住，周围全是「跟不上的邻居」——
      //   那一片被拉成一根细柱，柱子侧面就是用户看到的褶皱。
      //   0.58 让「头顶半个球」作为一个整体被拎起来：
      //   轮廓变成一个饱满的圆顶收口，正是参考图那个泪滴的尖。
      // 【第 59 轮】0.58 → 0.34。
      //   0.58 时抓取钟形的有效半径是 √3·σ ≈ 3.46，比整个头顶还大：
      //   实测（probe_ear3.js）揪起顶点时 `_grabIds` 有 935 个节点，
      //   其中把**耳朵**（半径 1.04~2.6 的那 3888 个顶点所绑定的节点）也一起
      //   钉在光标上 —— 耳朵被硬拽上去 2.57 个单位，渲染成两片半透明的
      //   「褶皱披肩」披在脖子两侧（截图 pull_hi.png）。
      //   收到 0.34 后有效半径 ≈ 2.03，只盖住头顶那半个球，耳朵不再被钩住；
      //   同时最大边拉伸从 1.713 降到 1.51（probe_sigma.js），褶皱更少。
      // 【第 71 轮 · 用户改口：单点揪起只许「局部小凸起」】
      //   用户（m17375）明确否掉了第 70 轮的方向。
      // 有一小片被牢牢钩住，往下自然摊成饱满的泪滴。
      // 有一小片被牢牢钩住，往下自然摊成饱满的泪滴。
      // 有一小片被牢牢钩住，往下自然摊成饱满的泪滴。
      //   所以这里把钟形的有效半径从 0.34（≈2 个单位，能盖住整个头顶
      //   和半张脸）收到 0.13（≈0.75 个单位，只咬住抓点周围两三圈）。
      // 只带紧贴抓点的两三圈，剩下的下垂完全交给 XPBD 约束去拽。
      //   现在把「抓点盖住的一小片」整体按权重钩住，权重从中心平滑降到 0，
      const sigmaMul = this.grabSigmaMul == null ? 0.13 : this.grabSigmaMul;
      const sigma = (this.bodyRadius || 3.2) * sigmaMul;
      const sigma2 = 2 * sigma * sigma;
      // 【第 58 轮】40 → 全是这个半径内的节点，权重曲线换成余弦衰减。
      //   原来只钉最近 40 个节点 + (1-t)² 收尾：那 40 个点被钉死，
      //   相邻的点完全自由，网格在它们之间被折出密密麻麻的褶子 ——
      //   相邻的点完全自由，网格在它们之间被折出密密麻麻的褶子 ——
      //   现在把「抓点盖住的一小片」整体按权重钩住，权重从中心平滑降到 0，
      //   相邻的点完全自由，网格在它们之间被折出密密麻麻的褶子 ——
      // 【第 59 轮】去掉 220 个的硬上限。
      //   之前 `Math.min(220, cand.length)` 把「抓取范围」从余弦钟形的 4.9
      //   硬砍到 2.4 左右：第 220 个候选的权重还有 0.41，第 221 个直接变成 0。
      //   这条断崖就是揪起时侧面那团「揉皱的纸」——被钉住的一圈跟着光标走，
      //   紧邻的下一圈一点不动，中间那一排边被硬拽出 7~9 倍的拉伸。
      //   现在把「抓点盖住的一小片」整体按权重钩住，权重从中心平滑降到 0，
      const N = cand.length;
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
    // 松手之后再抹 0.9 秒的轴对称（见 _writeMeshes 里的注释）
    this._symWarm = 0.9;
  }

  /** 标记「这一帧是从拖拽中松手的」，让 release() 能继承真实速度 */
  _markReleasedFromDrag() { this._releasedFromDrag = true; }

  /** 重置：形状回到静止、位置回到盘子上（按当前参数重新落地） */
  resetShape() {
    // 【第 65 轮】用求解器自己的 resetToRest()，它会把 x / prev / restPos
    // 三份坐标一起写回建模形状（以前这里只写 x，prev 还停在旧坐标，
    // 重置后第一帧按 (x - prev)/dt 算出巨大速度，果冻当场被弹成一团）。
    this.solver.resetToRest();
    this._contactPulses.length = 0;
    this.setGrabRelease();
    this.grabLocalTarget = null;
    this.grabBodyTarget = null;
    this.isDragging = false;
    this._neckFill = 0;
    this._symWarm = 0;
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
    // 重置后重新量一次静止体积，别让旧基线跟着变形过的形状一起留下来
    this._restMeshVol = 0;
    const restBody = this._bodyData;
    if (restBody) this._restMeshVol = this._meshVolume(restBody);
    this.sleeping = false;
    this.idleTime = 0;
    this.settle(0.35);
    this._writeMeshes();
  }

  /** 把所有抓取权重清零（不改变目标点，只解绑） */
  setGrabRelease() {
    this.solver.setGrab(0, [], [], [0, 0, 0], false);
    this._grabIds = null;
    this._grabWs = null;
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
    this._contactPulses.length = 0;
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
   * 这里把整块当成一个挂在盘子上的阻尼弹簧：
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
    // Compatibility hook; plate motion is transmitted only by node contact constraints.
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
    const ax = (this._plateAccX || 0) + (this._bodyAccX || 0);
    const az = (this._plateAccZ || 0) + (this._bodyAccZ || 0);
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
    // 【第 76 轮】gain 1.15 → 2.4：摇盘时「上面甩在后面」是用户清单里的第一条观感。
    //   实测 gain 1.15 时顶部相对质心的剪切只有 0.13 局部单位（本体半径 3.45），
    //   剪切角 tan≈0.055 —— 肉眼看就是一块整体平移的果冻。
    //   gain 2.4 能把顶部甩到 0.3 左右（tan≈0.12），侧面才看得出「底跟着盘走、上还在原地」。
    //   速度上限（core 里 26）足够兜住，amp 0.35 以内不会发飘。
    const gain = 2.4;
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
    // 记住「盘子还在动」这件事：只有盘子动过之后的一小段时间里，
    // 整块的弹簧才去追盘心（见 _integratePlateFollow）。
    // 盘子停稳之后这条标记自然过期，果冻就留在它自己该在的地方。
    // 【第 76 轮】0.3 → 2.2 秒：这 2.2 秒就是「停手后还在盘里来回挤」的余震时间，
    // 整块的弹簧才去追盘心（见 _integratePlateFollow）。
    this._plateShakeUntil = this.time + 2.2;

    // 盘面相对本体的速度（摩擦用）：盘子速度 − 整块自己速度
    this.plateVelLocal = {
      x: vx / scale,
      z: vz / scale,
    };

    // 盘子加速度（惯性力的来源）。摇完 90ms 后清零，否则停手还会继续踢。
    const pdt = dt > 1e-4 ? dt : 1 / 60;
    if (this._plateVX == null) { this._plateVX = vx; this._plateVZ = vz; }
    this._plateAccX = (vx - this._plateVX) / pdt;
    this._plateAccZ = (vz - this._plateVZ) / pdt;
    this._plateVX = vx;
    this._plateVZ = vz;

    // 【第 76 轮 · 停手之后还要晃两秒】
    // 停手之后用它当「余震」的初始振幅 —— 见 _integrateWobble。
    //   摇得越猛，这一项越大；停手后 _shakeDrive 自己衰减，余震就自然收尾。
    const aMag = Math.hypot(this._plateAccX, this._plateAccZ);
    if (aMag > 0.5) {
      this._shakeDrive = Math.max((this._shakeDrive || 0) * 0.92, aMag);
      this._lastShakeAt = this.time;
      if (aMag > 1e-6) {
        this._shakeDirX = this._plateAccX / aMag;
        this._shakeDirZ = this._plateAccZ / aMag;
      }
      // 摇完了：摩擦与惯性力一起停（留着会一直踢，果冻停不下来）
      // 系数标定：amp 0.5 / 2.4Hz 时盘子加速度峰值约 100，
      // 0.0085 的注入让停手瞬间的振幅落在 0.25~0.32 世界单位
      // （本体半径 3.45 的 7~9%，顶部横摆约 10~12px），肉眼才读得出「还在抖」。
      // 再小（0.0016）实测只有 0.05，几乎是静止。
      this._wobVX += this._shakeDirX * Math.min(aMag, 60) * 0.0085 * (dt / 0.0166);
      this._wobVZ += this._shakeDirZ * Math.min(aMag, 60) * 0.0085 * (dt / 0.0166);
    }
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

  /**
   * 「停手之后还在抖」的余震摆动（整块层面的低频晃）。
   *
   * 【为什么单独做一层】求解器的形状记忆把节点钉得很紧：实测（b101）
   * 无论阻尼比拖到 0.32 / 0.16 / 0.08，停手后形变偏离都在 0.3 秒内回到
   * 0.013~0.018 的接触层底噪，肉眼就是「瞬间冻住」。用户要的是
   * 「停止晃动后，果冻会持续衰减式抖动，振幅慢慢变小，几秒后静止」。
   * 既然求解器自己压不住这个时长，就在这里补一个显式的低频振荡器：
   *   · ω≈2π×1.7（约 1.7 Hz，人眼读作「果冻在晃」的低频）
   *   · ζ≈0.10 → 衰减时间常数 1/(ζω)≈0.94 秒，抖 2~3 秒自然停下
   * 它只在**节点位移**上体现（见 _applyWobbleToNodes），是剪切式倾斜，
   * 体积严格守恒，顶部晃、底部钉在盘面上 —— 正是用户描述的
   * 「底部贴盘子、上半部分随惯性左右晃」。
   *
   * 注入能量：摇盘时把「盘子加速度」按方向打进振荡器的速度（见 followPlate），
   * 摇得越猛、甩得越开；一停手就只剩自身衰减，不会再被外力续命。
   */
  _integrateWobble(dt) {
    if (!(dt > 1e-4)) return;
    const w0 = 2 * Math.PI * 1.7;
    const zeta = 0.10;
    const c = 2 * zeta * w0;
    const k = w0 * w0;
    this._wobVX += (-k * this._wobX - c * this._wobVX) * dt;
    this._wobVZ += (-k * this._wobZ - c * this._wobVZ) * dt;
    this._wobX += this._wobVX * dt;
    this._wobZ += this._wobVZ * dt;
    // 幅度上限：剪切量约 0.30 世界单位（本体半径 3.45 的 9%），再大会像被手拉扯
    const amp = Math.hypot(this._wobX, this._wobZ);
    if (amp > 0.30) {
      const f = 0.30 / amp;
      this._wobX *= f; this._wobZ *= f;
      this._wobVX *= f; this._wobVZ *= f;
    }
    // 拖拽块要把「光标在哪」换算成身体局部坐标，而这个换算依赖本体当前的朝向。
    if (Math.abs(this._wobX) < 2e-4 && Math.abs(this._wobVX) < 2e-3) {
      this._wobX = 0; this._wobVX = 0;
    }
    if (Math.abs(this._wobZ) < 2e-4 && Math.abs(this._wobVZ) < 2e-3) {
      this._wobZ = 0; this._wobVZ = 0;
    }
  }

  /**
   * 把余震摆动写进物理节点（剪切式倾斜，体积不变）。
   *
   * 按静止高度归一化取 t² 权重：底部几乎是 0（被盘面托住、钉在原地），
   * 顶部吃满 ——于是整块像一棵被风推的树，底座不动、上面晃。
   * 直接改 solver.x 而不改 prev / v：下一个子步开头 prev 会从 x 重新拷贝，
   * 所以这一步不会凭空注入速度，只影响「这一帧的形状」。
   */
  _applyWobbleToNodes() {
    const amp = Math.hypot(this._wobX || 0, this._wobZ || 0);
    if (amp < 2e-4) return;
    if (this.isDragging || this.settleDelay > 0) return;
    const s = this.solver;
    if (!s || !s.nodeCount) return;
    if (!this._wobWeights) {
      const { nodeCount, restPos } = s;
      if (!restPos) return;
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
        w[i] = t * t;
      }
      this._wobWeights = w;
    }
    const scale = this.group.scale.x || 1;
    const w = this._wobWeights;
    const { nodeCount, x } = s;
    const dx = (this._wobX || 0) / scale;
    const dz = (this._wobZ || 0) / scale;
    for (let i = 0; i < nodeCount; i++) {
      const wi = w[i];
      x[i * 3] += dx * wi;
      x[i * 3 + 2] += dz * wi;
    }
  }

  // ---------------- 求解 ----------------

  /**
   * 休眠帧的全部工作：极轻的装饰摆动 + 残余落体形变归零 + 非有限值自检 +
   * 外部碰撞钩子。求解完全跳过。
   * 抽成独立方法是为了让「已经睡着」的帧能直接走这条快路径，不再先跑一遍
   * 只为判定「要不要入睡」的整块 O(节点数) 计算（均方根速度、支撑扫描、
   * 四面体应变 getMaterialStrain）。判定结果的唯一用途是入睡，睡着时它算完
   * 就被原样 return 掉；唤醒由拖拽 / 碰撞 / 非有限值三条路径负责。
   */
  _sleepTick(dt) {
    // 休眠里只保留极轻的装饰摆动，保证画面还是「活」的
    this._updateSwing(dt, true);
    // 内馅惯性弹簧在休眠时也要继续衰减回原位（否则睡着那一帧的偏移会被冻住）
    if (this.fillings) this.fillings.update(this);
    // 【第 66 轮】睡着之后要把残余的落体形变收回原样，
    // 否则「睡着那一刻正好被拉长」的形状会被永久冻在画面上。
    // 只在真的还没归零时才写一次网格 —— 归零后这里不再有任何开销，
    // 休眠的「静止帧 0 物理开销」承诺不变。
    if (Math.abs(this.fallStretch) > 1e-4) {
      this.fallStretch = 0;
      this._writeMeshes();
    }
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
  }

  update(dt) {
    // 第一帧 clock.getDelta() 可能返回 0：直接跳过，避免 1/dt² 爆掉
    if (!(dt > 1e-4) || !Number.isFinite(dt)) return;
    dt = Math.min(dt, 1 / 30);
    // Update live masses before grabs, contacts and sleep checks. Do not rebuild
    // or recalibrate the mesh: more mass must load the same material springs.
    if (this.solver.setMassScale(BodyEnv.Config.massScale ?? 1)) {
      this.wake();
      this.quietFrames = 0;
      this.settleDelay = 0;
    }
    this.time += dt;

    // The group is a coordinate frame only; every movement comes from solver nodes.
    this._applyOrientation();
    this._refreshFloorY();
    if (this.isDragging && this.grabBodyTarget) {
      // 天花板限位（拖拽侧）：光标目标先压到天花板以下，
      // 否则抓取约束会一直把果冻往顶上拉，全被限位推回来、白白拉长
      this._clampGrabTargetToCeiling();
      const localTarget = this.group.worldToLocal(this.grabBodyTarget.clone());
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
    const plasticRecovering = (BodyEnv.Config.plasticRecovery ?? 0) > 0 && (this.solver.plasticState?.amount ?? 0) > 1e-5;
    const externalForce = this.contactWake > 0 || BodyEnv.externalForce === true || plasticRecovering || this.solver.plasticState?.capturing;
    if (this.isDragging) {
      this.idleTime = 0;
      this.quietFrames = 0;
      this.sleeping = false;
    } else if (this.sleeping && !externalForce) {
      // 【性能】已经睡着、也没有外力压着：下面整块「还动没动」的判定是为
      // 「要不要入睡」服务的，睡着时它每帧都要算 O(节点数) 的均方根速度、
      // 支撑扫描和四面体应变，算完原样 return。这里直接走休眠帧，
      // 状态判定不受影响（入睡条件与唤醒路径都不经过这里）。
      return this._sleepTick(dt);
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
      // A quiet airborne body still has gravity to integrate. Only a real
      // plate/floor contact can support sleep, regardless of its orientation.
      const p = this._lastParams;
      let supported = false;
      if (p?.floorSolid) for (let i=0;i<this.solver.x.length;i+=3) {
        const x=this.solver.x[i], y=this.solver.x[i+1], z=this.solver.x[i+2];
        const onPlate=p.plateY!=null && (p.plateContain || Math.hypot(x-(p.plateCX||0),z-(p.plateCZ||0))<=p.plateRadius);
        const level=onPlate?p.plateY:p.floorY;
        if (Number.isFinite(level) && Math.abs(y-level)<0.025) {supported=true;break;}
      }
      const moving = externalForce
        || !supported
        || rmsV > 0.25                  // 整块确实在动（戳、弹、被拉）
        || speed > 1.2                  // 单个节点在高速飞（局部被拉爆的早期信号）
        || this._residualTension(rmsV)
        || this.dragVel.length() > 0.15;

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
      if (this.sleeping) return this._sleepTick(dt);
    }

    const s = this.group.scale.y || 1;
    const floorLocal = this.floorLocal;

    const soft = BodyEnv.Config.softness;      // 0..100（越大越软）
    const boun = BodyEnv.Config.bounce;
    const stretch = Math.max(0, Math.min(1, this.stretchScale ?? 0.32));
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
      gravityVec: [0, BodyEnv.Config.gravity / s, 0],
      // 「阻尼比」滑块的真实作用：以前这条滑块只喂给装饰摆动（_updateSwing），
      // 完全没进求解器 —— 拖动它物理手感一点都不变。现在把它接成「每子步速度衰减」：
      //   阻尼比 0.10 → 0.995（晃很久）；0.90 → 0.955（几下就停）
      // 「阻尼比」滑块 → 每子步速度衰减。
      // 【第 37 轮】去翻了参考站（jelly.scotsun.io）的求解器：它的速度衰减是
      // exp(-0.025*dt)，也就是每秒只掉 2.5%，果冻会「嗡嗡」很久才停。
      // 我们原来是 1-(0.005+ratio*0.045)，中档约每秒掉 96%，所以一碰就死、
      // 看着生硬。这里整体放松到大约三分之一重（中档约每秒掉 70%），
      // 让它有回弹余韵，又不会永远停不下来。
      // 【第 83 轮 · 再放松一档，让「余震」真的能看见】
      //   用户 m03054 的清单第 4 条：快速急晃之后「果冻会持续衰减式抖动
      //   （振幅慢慢变小，几秒后静止，阻尼不能太小，不会无限弹）」。
      //   上一版（0.0025 + ratio*0.016，中档 0.34 → 每子步 0.99206）实测
      //   从摇完到看不出动只有 0.69 秒（probe_decay.js：dx 在 0.69s 内就落回 5%）；
      //   改到 0.0016/0.012 也只到 0.85 秒 —— 眼睛只来得及看到「抖一下」。
      //   按子步算衰减：每子步 0.99432、每秒约 240 子步 → 每秒只剩约 25%，
      //   也就是 0.7 秒掉到 1/4。Too dead。
      //   这一版 0.0006 + ratio*0.0060（中档 0.34 → 每子步 0.99736 → 每秒约剩 53%），
      //   实测余震能撑到 2 秒上下，振幅是「慢慢变小」而不是「一抖就死」，
      //   也不会无限弹（>3 秒后安静）。
      //   注意别再加：阻尼太小时静置的呼吸泵会重新出现（见 core 的体积死区注释），
      //   所以每改一次都要跑 probe_ring 看后段 Hpp 有没有停在零附近。
      // Wave speed changes how quickly a deformation travels and recovers; it
      // must not change bulk compliance, or lowering it makes the jelly collapse.
      dampingRatio: BodyEnv.Config.dampingRatio,
      velocityDamping: 1 - (0.0006 + Math.max(0, Math.min(1, BodyEnv.Config.dampingRatio)) * 0.0060),
      // Idle frames use fewer XPBD projection passes; interaction, contact, and
      // impact frames keep more passes for stable collisions and taps.
      // 【性能】自适应迭代数：按上一帧求解耗时在 5/4/3 档之间调节，
      // 每次迭代要遍历全部 3290 四面体 + 8633 边，墙钟预算超了会自动降档。
      // 【性能】按上一版自适应档位的实测值：交互/接触帧 3–4 次、最低档 2 次都仍高于
      // 帧预算；固定 2 次在 30fps 附近能稳住形状，接触由 acceptFeasible 收尾钳位保证不穿盘。
      iterations: 2,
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
      //   也就是「体积几乎不可压、但很容易被剪长」—— 揪起来才会拉成一个
      //   我们原来是 2 倍关系（剪切甚至比体积还硬），所以拉起来发木。
      //   这里把关系挪到 ~9 倍：剪切明显变软（能拉长）、体积更硬（保持不吃亏）。
      // 【第 45 轮】拖拽时体积守恒更硬、剪切更软，让下半身在重力下自然垂成水滴；
      // 形状记忆放松到 1.65×，松手后下垂与回弹更明显。
      bulkCompliance: (this.isDragging
        ? (1.5e-5 + soft * 3.0e-7)
        : (1.6e-5 + soft * 5.0e-7)) * waterMul,
      // Bulk compression and shear are independent: supporting volume must not create a rigid skin.
      compressionResistance: Math.max(0, Math.min(100, BodyEnv.Config.compressionResistance ?? 65)) / 100,
      shearCompliance: (this.isDragging
        ? (4.5e-4 + soft * 2.5e-6)
        : (2.6e-4 + soft * 2.6e-6)) * waterMul
        * (this.isDragging ? 0.15 + 1.1 * stretch : 1),
      grabMaxStretch: 1.15 + 1.35 * stretch,
      restCompliance: (2e-4 + soft * 2.2e-5) * (0.5 + waterMul * 0.5) * 1.65
        * (this.isDragging ? (this.restDragMul == null ? 1 : this.restDragMul) : 1),
      // 形状记忆的「实际修正比例」。柔度一旦超过 complianceCap 就被夹住，
      // 再怎么加柔度都不会更松，所以单点揪起时力矩全靠这一项放开。
      restCorrMul: this.isDragging ? (this.restCorrMul == null ? 1 : this.restCorrMul) : 1,
      // alpha 上限倍率：这是「软到一定程度不再更软」的那道闸门。
      // 拖动时放开一点，让重力和形状记忆真正能把它拉成水滴。
      complianceCapMul: this.isDragging ? (this.complianceCapMul == null ? 4.5 : this.complianceCapMul) : 4.5,
      // 抓点周围的记忆松弛半径（局部单位）：让揪起处的形变平滑过渡到静止身体。
      restReliefRadius: this.isDragging
        ? (this.restReliefRadius == null ? (this.bodyRadius || 3.2) * 1.15 : this.restReliefRadius)
        : 0,
      restReliefMul: this.restReliefMul == null ? 12 : this.restReliefMul,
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
      // 【第 37 轮】按参考站的刚度比例重排：
      // 「全局形变幅度」：整体把形变缩放，0 = 几乎不变形
      //   实测（shift 2.4 之后）径向最远点只到 2.73，而盘半径 3.35：整块离壁差 0.62，
      //   也就是说摇得再狠也**永远碰不到盘沿**，用户要的「边缘贴内壁被压扁」
      //   「不会直接穿出盘子边缘」这两条在物理上根本没被触发过（plateRim 恒 0）。
      //   现在给 0.50 个局部单位（≈0.40 世界单位）的壁厚：
      //   果冻静止时边缘 3.45 < 限位 3.74，碰不到，不会卡死；
      //   一旦被盘子甩到一侧（实测侧移 0.70 局部），外缘就会顶在限位上被压扁，
      // 墙壁：始终生效的四面墙（把世界坐标的房间边界换算到身体局部坐标）
      // The finite plate supports contact vertically. The former radial clamp
      // pulled nodes inward on landing and acted like an attraction to its center.
      plateRim: 0,
      // 接触面的局部平面（有倾角时是斜面，没倾角时就是 (0,1,0) 的水平面）
      plateN: platePlane ? platePlane.n : null,
      platePt: platePlane ? platePlane.pt : null,
      floorN: floorPlane ? floorPlane.n : null,
      floorPt: floorPlane ? floorPlane.pt : null,
      // 盘面在本体坐标系里的位置 / 速度（摇盘时由 followPlate 写入）
      // 球形障碍（吊灯等场景物件）：果冻撞上去会被挤开，同时把反作用力记在 ob.push 里
      obstacles: this._buildObstacles(),
      contactProject: (h) => {
        this._softPartContact?.project();
        if (typeof BodyEnv.onPostSolve === 'function') BodyEnv.onPostSolve(this, h);
      },
      // 墙壁：始终生效的四面墙（把世界坐标的房间边界换算到身体局部坐标）
      walls: this._localWalls(),
      shearThickening: BodyEnv.Config.shearThickening === true,
      plasticMode: BodyEnv.Config.plasticMode,
      plasticity: BodyEnv.Config.plasticity || 0,
      plasticRecovery: BodyEnv.Config.plasticRecovery || 0,
      plasticActive: this.isDragging,
      damping: BodyEnv.Config.dampingRatio,
      // 水含量在这里再压一道：稀的果冻恢复得慢，余震尾巴拖得长。
      // 水含量在这里再压一道：稀的果冻恢复得慢，余震尾巴拖得长。
      // 【第 34 轮】高水含量段额外再压一次，稀到极限时回弹会慢到「渗回去」。
      // Keep wave speed as a propagation control, not a bulk-softness switch.
      // The solver maps this value into compliance, so compress the user range
      // around its neutral midpoint before water scaling; waveSpeed=0 must not
      // turn a stable jelly into a collapsed body.
      waveSpeed: (50 + ((BodyEnv.Config.waveSpeed == null ? 50 : BodyEnv.Config.waveSpeed) - 50) * 0.18)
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
      rigidPush: null,
      // 摇盘子：盘面在本体坐标系里的位置与速度（见 _integratePlateFollow 注释）。
      // 每帧现算，不用缓存 —— 整块还在追、盘面已经停了的时候，这两个量不一样。
      plateCX: ((this._plateWorldX || 0) - this.group.position.x) / (this.group.scale.x || 1),
      plateCZ: ((this._plateWorldZ || 0) - this.group.position.z) / (this.group.scale.x || 1),
      plateVel: this.plateVelLocal || null,
      // 【第 80 轮】整块是否还压在这块盘子上（判据见 softbody.core.js 的 plateContact）。
      //   只要本体中心还在盘面圆附近，就按「所有节点都坐在盘面上」算：
      //   盘面托底与盘沿径向限位始终生效，摇到极限也只是外缘被压扁，不会穿盘、不会越沿掉下去。
      //   留出 6% 余量：整块被拖到盘沿外、或盘子被隐藏时才退回逐节点判据。
      // Each node contacts the finite plate independently. A body center near
      // the plate must never pull distant nodes back onto it.
      plateContain: false,
    };
    // 【第 82 轮】渲染阶段的收尾钳位要用同一份数据（见 `_clampMeshToPlate`）。
    // 每帧现算的 plateRadius / plateRim / plateCX / plateCZ / plateContain 都在这份里。
    this._lastParams = params;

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
    // 【性能】固定 1/120 步长，但每帧最多走 2 步；掉帧时宁可模拟变慢，
    // 也不把步数拉满形成「越卡越慢」的死循环。累计器保证 60/90/120/144Hz
    // 下平均步频一致。
    // （曾试过 level2 改成单步 1/60：大步长触发 travelLength 内部细分，反而更慢，已回退。）
    const FIXED_STEP = 1 / 120;
    this._physAcc = Math.min((this._physAcc || 0) + dt, FIXED_STEP * 2);
    const solveStart = performance.now();
    let ranSteps = 0;
    while (this._physAcc >= FIXED_STEP - 1e-9 && ranSteps < 2) {
      // 【性能】求解每帧都跑：接触脉冲的数组原地收缩，避免 filter 每帧新建数组增加 GC 停顿。
      const pulses = this._contactPulses;
      if (pulses && pulses.length) {
        let w = 0;
        for (let pi = 0; pi < pulses.length; pi++) {
          const pulse = pulses[pi];
          if (advanceContactPulse(this.solver, pulse, FIXED_STEP)) pulses[w++] = pulse;
        }
        pulses.length = w;
      }
      this.solver.substep(FIXED_STEP, params);
      this._physAcc -= FIXED_STEP;
      ranSteps++;
    }
    if (this._physAcc < 0) this._physAcc = 0;
    // 求解耗时 EMA（ms）：用于下一帧的迭代档位自适应
    const solveMs = performance.now() - solveStart;
    this._solveEma = this._solveEma == null ? solveMs : this._solveEma + (solveMs - this._solveEma) * 0.15;
    this._solverLevelFrames = (this._solverLevelFrames || 0) + 1;
    this._normalThrottle = true;
    // 【性能】阈值按 30fps 帧预算定：一帧 33ms 里渲染+写网格+脚本固定要吃掉约 18–20ms，
    // 解算最多只能占 8ms 左右。原来 >12ms 才升档，导致 level1（3/4 次迭代）的 ~12ms
    // 永远够不到阈值、卡住不降迭代；改成 >8ms 升档、<5ms 回档，形成稳定迟滞。
    if (this._solverLevelFrames > 20) {
      if (this._solveEma > 8 && (this._solverLevel || 0) < 2) {
        this._solverLevel = (this._solverLevel || 0) + 1;
        this._solverLevelFrames = 0;
      } else if (this._solveEma < 5 && (this._solverLevel || 0) > 0) {
        this._solverLevel = (this._solverLevel || 0) - 1;
        this._solverLevelFrames = 0;
      }
    }

    // Recenter the frame for UI anchors while preserving every world node and velocity.
    const c = this._com();
    const dx=c[0]-this.restCom[0], dy=c[1]-this.restCom[1], dz=c[2]-this.restCom[2];
    this.solver.translateFrame(dx,dy,dz);
    this.group.position.x += dx*this.group.scale.x;
    this.group.position.y += dy*this.group.scale.y;
    this.group.position.z += dz*this.group.scale.z;
    this.group.updateMatrixWorld(true);
    for (const ref of [this._quietRef,this.settledPos]) {
      if (ref) for(let i=0;i<ref.length;i+=3) { ref[i]-=dx;ref[i+1]-=dy;ref[i+2]-=dz; }
    }
    const v=this.solver.v, count=this.solver.nodeCount;
    this.velocity.set(0,0,0);
    for(let i=0;i<count;i++) { this.velocity.x+=v[i*3];this.velocity.y+=v[i*3+1];this.velocity.z+=v[i*3+2]; }
    this.velocity.multiply(this.group.scale).divideScalar(Math.max(1,count));
    this.dragVel.copy(this.velocity);
    this.updateFloor();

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

    // External contacts are projected inside each XPBD iteration before velocity reconstruction.

    // ---- 天花板碰撞（求解之外的位置级限位）----
    // 放在落地观察与写回网格之前：这一帧写出去的画面就已经被压在天花板下面了。
    this.clampToCeiling();
    this._collideCeilingMolding();

    // ---- 落地观察（只读）----
    // 物理核心不再主动发落体事件（triggerImpact 没有调用点了），
    // 但「落地啪一声 + 坠落表情」这条链路一直挂在 BodyEnv.onImpact 上。
    // 这里只读求解结果，判断「上一帧还在空中、这一帧贴回支撑面、且下落够快」，
    // 然后补发一次事件；不改任何节点位置 / 速度。
    this._observeLanding();

    // ---- 写回渲染网格 ----
    this._writeMeshes();

    // ---- 装饰性摆动（不参与物理，只是让造型更活） ----
    // 倾覆已在上面（拖拽之前）积分过，这里只叠微晃并刷新朝向。
    this._updateSwing(dt, true);
  }

  /**
   * 落地观察：只读地判断「刚落地」，给音效 / 坠落表情发事件。
   *
   * 判据（和求解无关，纯观察）：
   *   · 本帧最低节点离支撑面 > 0.15 → 在空中；≤ 0.15 → 贴地
   *   · 从空中变成贴地、且上一帧整块竖直速度 < -2.2（≈ 自由落体 7cm）才算落地
   *   · 拖拽中不算（那是「放下」，不是「摔下」）
   *
   * 支撑面用 _refreshFloorY() 已经算好的 _activeGroundTop（盘面 / 地板）。
   */
  _observeLanding() {
    const n = this.solver.nodeCount;
    if (!(n > 0)) { this._landPrevAir = false; return; }
    const sy = this.group.scale.y || 1;
    const x = this.solver.x;
    let minY = Infinity;
    for (let i = 0; i < n; i++) {
      const y = x[i * 3 + 1];
      if (y < minY) minY = y;
    }
    const bottomWorld = this.group.position.y + minY * sy;
    const support = this._activeGroundTop != null ? this._activeGroundTop : this.floorY;
    const air = !this.isDragging && bottomWorld - support > 0.12;
    const fallVy = this._landPrevVy == null ? 0 : this._landPrevVy;
    if (this._landPrevAir && !air && fallVy < -1.8) {
      const speed = -fallVy;
      // 强度 0.18 起（轻碰只出声），越快越接近 1.2（狠狠摔一下）
      const strength = Math.min(1.2, 0.18 + speed / 9);
      this.lastLandAt = this.time;
      this._landSquash = Math.min(0.09, 0.02 + strength * 0.05);
      if (typeof BodyEnv.onImpact === 'function') BodyEnv.onImpact(strength, 'land');
    }
    this._landPrevAir = air;
    // 拖拽时竖直速度没有意义，清成 0 免得松手第一帧误判
    this._landPrevVy = this.isDragging ? 0 : this.velocity.y;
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
    // Compatibility hook; node contacts already carry the complete reaction.
  }

  /**
   * 撞到盘沿时「整块被顶起来一点」。
   *
   * 用户清单第 3 条：「晃动幅度大时，果冻轻微抬离盘底一点点，随即落回盘子，
   * 落地产生二次小幅抖动」。真实果冻撞到盘子内壁不是被一面竖直墙硬顶回来 ——
   * 盘内壁是带圆角的斜面，横向冲击在接触点会分解出一份向上的分力，
   * 整块就顺着壁稍微骑上去一点，横向冲击一过又被重力拽回来，「啪」地落回盘面。
   *
   * 这里把它做成整块层面的一个小抬升：撞壁时的横向速度越大，抬得越高，
   * 抬升量夹在 0.18 世界单位以内（离盘底的「一点点」，按当前盘半径 3.35 约 5%），
   * 并给 0.24 秒冷却，免得连续撞壁时一直往上飘。落回来的那一下走 update() 里
   * 既有的落地分支，于是自带压扁 → 回弹 → 二次抖动，不需要另写一套。
   *
   * 【数值标定】0.04 世界单位在 900px 画面里只有 4px，肉眼读不出来（第 76 轮实测）。
   * 抬高到 0.10~0.18（约 10~17px）才看得出「骑上去一点又落回来」。
   */
  _tryRimHop(pushX, pushZ, dt, impactSpeed) {
    // Compatibility hook: node contacts already carry rim reactions.
  }

  _bindingOffset(data, vertex, out) {
    const binding=data.binding;
    if(!binding){const k=vertex*3;return out.set(data.basePos[k]-data.restInterp[k],data.basePos[k+1]-data.restInterp[k+1],data.basePos[k+2]-data.restInterp[k+2]).applyQuaternion(this._surfaceRotation);}
    const k=vertex*3,dx=binding.offsets[k],dy=binding.offsets[k+1],dz=binding.offsets[k+2];
    if(dx*dx+dy*dy+dz*dz<1e-24)return out.set(0,0,0);
    if (binding.rigidOffsets[vertex] !== 1) {
      if (!this._bindingFramesValid) {
        this._bindingNodeFrames = bindingNodeFrames(this.phys, binding, this.solver.x, this._bindingNodeFrames);
        this._bindingFramesValid = true;
      }
      const gradients = binding.rigidOffsets[vertex] === 2
        ? this._bindingNodeFrames.rotations : this._bindingNodeFrames.gradients;
      let x=0,y=0,z=0;
      for (let j=0;j<4;j++) {
        const o=binding.ids[vertex*4+j]*9, w=binding.weights[vertex*4+j];
        x+=w*(gradients[o]*dx+gradients[o+1]*dy+gradients[o+2]*dz);
        y+=w*(gradients[o+3]*dx+gradients[o+4]*dy+gradients[o+5]*dz);
        z+=w*(gradients[o+6]*dx+gradients[o+7]*dy+gradients[o+8]*dz);
      }
      return out.set(x,y,z);
    }
    const tet=binding.tetIds[vertex];
    let frame=data.transportFrames[tet];
    if(!frame) frame=data.transportFrames[tet]=bindingFrame(this.phys,binding,this.solver.x,tet);
    const m=frame.R;
    return out.set(m[0]*dx+m[1]*dy+m[2]*dz,m[3]*dx+m[4]*dy+m[5]*dz,m[6]*dx+m[7]*dy+m[8]*dz);
  }

  _writeMeshes() {
    const __prof = globalThis.__softProfW;
    let __t = __prof ? performance.now() : 0;
    const __mark = (name) => { if (__prof) { const n = performance.now(); __prof[name] = (__prof[name] || 0) + (n - __t); __t = n; } };
    const x = this.solver.x;
    this._bindingFramesValid = false;
    for(const data of this.physicsData) {
      if (data.transportFrames) data.transportFrames.fill(undefined);
    }
    // Transport the static binding offset with the rotation measured from physical nodes.
    // Without this, ears and surface offsets would stay upright as the solver rotates.
    const current=this._com(this._comTmp || (this._comTmp=new Float64Array(3))), rest=this.restCom;
    // 复用临时缓冲，避免每帧新建几个小对象/数组带来 GC 停顿。
    const covariance=this._covariance || (this._covariance=new Float64Array(9));
    covariance.fill(0);
    for(let i=0;i<this.solver.nodeCount;i++) {
      const weight=this.solver.mass[i] || 0;
      for(let a=0;a<3;a++) for(let b=0;b<3;b++)
        covariance[b*3+a]+=(x[i*3+a]-current[a])*(this.restPos[i*3+b]-rest[b])*weight;
    }
    const rotation=this._surfaceRotation || (this._surfaceRotation=new THREE.Quaternion());
    const matrix=this._rotMatrix || (this._rotMatrix=new THREE.Matrix4()), axis=_tmpV, increment=_qInv;
    for(let it=0;it<16;it++) {
      const e=matrix.makeRotationFromQuaternion(rotation).elements;
      let ax=0,ay=0,az=0,alignment=0;
      for(let k=0;k<3;k++) {
        const rx=e[k*4],ry=e[k*4+1],rz=e[k*4+2];
        const cx=covariance[k*3],cy=covariance[k*3+1],cz=covariance[k*3+2];
        alignment+=rx*cx+ry*cy+rz*cz;
        ax+=ry*cz-rz*cy;
        ay+=rz*cx-rx*cz;
        az+=rx*cy-ry*cx;
      }
      const scale=1/(Math.abs(alignment)+1e-9);
      axis.set(ax*scale,ay*scale,az*scale);
      const angle=axis.length();
      if(angle<1e-8) break;
      axis.multiplyScalar(1/angle);
      increment.setFromAxisAngle(axis,Math.min(angle,0.5));
      rotation.premultiply(increment).normalize();
    }
    const offset=this._bindingOffsetVec || (this._bindingOffsetVec=new THREE.Vector3());
    __mark('rotation');
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      // 只有「全身 UV 包裹」的装饰网格才需要按本体顶点复制；
      // 投影贴片（isFace）自己带绑定权重，走下面的常规路径。
      if (data.isDeco && !data.isFace) {
        const src = this._bodyData;
        if (src) {
          const pa = data.mesh.geometry.attributes.position;
          const sa = src.mesh.geometry.attributes.position;
          const na = src.mesh.geometry.attributes.normal;
          // 【第 70 轮】抬升量必须大于表情贴片的 0.035。
          //
          //   表情层是一块独立贴片，建好时就沿法线外推了 0.035 浮在皮肤前面；
          //   装饰层是和本体共用的几何，原来只抬 0.012 —— 比表情贴片还靠里，
          //   深度测试一开，眼罩就被五官盖住了（用户看到的「眼罩上透出眼睛」）。
          //   抬到 0.06 后装饰稳定压在最前面；这个量肉眼看不出来，但足以越过贴片。
          const lift = 0.06;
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
      const ids = data.bindIds, ws = data.bindWeights;
      // 【性能】把 _bindingOffset 的逐顶点函数调用内联并提前取出数组引用：
      // 主网格 2 万顶点，每个顶点一次函数调用 + 多次属性查找是写回耗时的大头。
      const binding = data.binding;
      const bindingIds = binding ? binding.ids : null;
      const bindingWeights = binding ? binding.weights : null;
      const bindingOffsets = binding ? binding.offsets : null;
      const rigidOffsets = binding ? binding.rigidOffsets : null;
      const tetIds = binding ? binding.tetIds : null;
      const transportFrames = data.transportFrames;
      let nodeFrames = null;
      for (let v = 0; v < data.count; v++) {
        const o = v * 4;
        let px = 0, py = 0, pz = 0;
        for (let k = 0; k < 4; k++) {
          const id3 = ids[o + k] * 3;
          const w = ws[o + k];
          px += x[id3] * w; py += x[id3 + 1] * w; pz += x[id3 + 2] * w;
        }
        const v3 = v * 3;
        if (!binding) {
          this._bindingOffset(data, v, offset);
          arr[v3] = px + offset.x;
          arr[v3 + 1] = py + offset.y;
          arr[v3 + 2] = pz + offset.z;
          continue;
        }
        const dx = bindingOffsets[v3], dy = bindingOffsets[v3 + 1], dz = bindingOffsets[v3 + 2];
        if (dx * dx + dy * dy + dz * dz < 1e-24) {
          arr[v3] = px; arr[v3 + 1] = py; arr[v3 + 2] = pz;
          continue;
        }
        const ro = rigidOffsets[v];
        if (ro !== 1) {
          if (!nodeFrames) {
            if (!this._bindingFramesValid) {
              this._bindingNodeFrames = bindingNodeFrames(this.phys, binding, x, this._bindingNodeFrames);
              this._bindingFramesValid = true;
            }
            nodeFrames = this._bindingNodeFrames;
          }
          const gradients = ro === 2 ? nodeFrames.rotations : nodeFrames.gradients;
          let ox = 0, oy = 0, oz = 0;
          for (let j = 0; j < 4; j++) {
            const oo = bindingIds[o + j] * 9, w = bindingWeights[o + j];
            ox += w * (gradients[oo] * dx + gradients[oo + 1] * dy + gradients[oo + 2] * dz);
            oy += w * (gradients[oo + 3] * dx + gradients[oo + 4] * dy + gradients[oo + 5] * dz);
            oz += w * (gradients[oo + 6] * dx + gradients[oo + 7] * dy + gradients[oo + 8] * dz);
          }
          arr[v3] = px + ox; arr[v3 + 1] = py + oy; arr[v3 + 2] = pz + oz;
        } else {
          const tet = tetIds[v];
          let frame = transportFrames[tet];
          if (!frame) frame = transportFrames[tet] = bindingFrame(this.phys, binding, x, tet);
          const m = frame.R;
          arr[v3] = px + m[0] * dx + m[1] * dy + m[2] * dz;
          arr[v3 + 1] = py + m[3] * dx + m[4] * dy + m[5] * dz;
          arr[v3 + 2] = pz + m[6] * dx + m[7] * dy + m[8] * dz;
        }
      }
      attr.needsUpdate = true;
    }
    __mark('positions');
    // Transform authored smooth skin normals with the same continuous physical
    // field used for attachment offsets. This is the affine normal law F^-T,
    // not a neighborhood blur of the rendered triangles.
    // 【性能】求解降档时法线每两帧更新一次（位置仍逐帧），省掉 20k 顶点法线遍历的一半。
    this._normalParity = !this._normalParity;
    const skipNormalUpdate = Boolean(this._normalThrottle) && !this._normalParity;
    let needsNormalFallback = false;
    if (!skipNormalUpdate) for (const data of this.physicsData) {
      if (data.isFace || data.isDeco || !data.bindingRestNormals || !data.binding) continue;
      if (!this._bindingFramesValid) {
        this._bindingNodeFrames = bindingNodeFrames(this.phys, data.binding, x, this._bindingNodeFrames);
        this._bindingFramesValid = true;
      }
      const g=this._bindingNodeFrames.gradients, b=data.binding, rest=data.bindingRestNormals;
      const normal=data.mesh.geometry.attributes.normal;
      const a=data.transportedNormals?.length===normal.array.length ? data.transportedNormals : (data.transportedNormals=new Float32Array(normal.array.length));
      let complete=true;
      for(let v=0;v<data.count;v++) {
        const k=v*3,nx=rest[k],ny=rest[k+1],nz=rest[k+2];
        if (b.rigidOffsets[v] === 2) {
          let rx=0,ry=0,rz=0;
          const rotations=this._bindingNodeFrames.rotations;
          for(let j=0;j<4;j++) {
            const o=b.ids[v*4+j]*9,w=b.weights[v*4+j];
            rx+=w*(rotations[o]*nx+rotations[o+1]*ny+rotations[o+2]*nz);
            ry+=w*(rotations[o+3]*nx+rotations[o+4]*ny+rotations[o+5]*nz);
            rz+=w*(rotations[o+6]*nx+rotations[o+7]*ny+rotations[o+8]*nz);
          }
          const length=Math.sqrt(rx*rx+ry*ry+rz*rz);
          if(length>1e-12){a[k]=rx/length;a[k+1]=ry/length;a[k+2]=rz/length;}
          else {a[k]=NaN;complete=false;}
          continue;
        }
        if (b.rigidOffsets[v] === 1) {
          const tet=b.tetIds[v];
          let frame=data.transportFrames[tet];
          if(!frame) frame=data.transportFrames[tet]=bindingFrame(this.phys,b,x,tet);
          const r=frame.R;
          a[k]=r[0]*nx+r[1]*ny+r[2]*nz;
          a[k+1]=r[3]*nx+r[4]*ny+r[5]*nz;
          a[k+2]=r[6]*nx+r[7]*ny+r[8]*nz;
          continue;
        }
        let m00=0,m01=0,m02=0,m10=0,m11=0,m12=0,m20=0,m21=0,m22=0;
        for(let j=0;j<4;j++) {const o=b.ids[v*4+j]*9,w=b.weights[v*4+j];m00+=g[o]*w;m01+=g[o+1]*w;m02+=g[o+2]*w;m10+=g[o+3]*w;m11+=g[o+4]*w;m12+=g[o+5]*w;m20+=g[o+6]*w;m21+=g[o+7]*w;m22+=g[o+8]*w;}
        let rx=(m11*m22-m12*m21)*nx+(m12*m20-m10*m22)*ny+(m10*m21-m11*m20)*nz;
        let ry=(m02*m21-m01*m22)*nx+(m00*m22-m02*m20)*ny+(m01*m20-m00*m21)*nz;
        let rz=(m01*m12-m02*m11)*nx+(m02*m10-m00*m12)*ny+(m00*m11-m01*m10)*nz;
        const determinant=m00*(m11*m22-m12*m21)-m01*(m10*m22-m12*m20)+m02*(m10*m21-m11*m20);
        const length=Math.sqrt(rx*rx+ry*ry+rz*rz), sign=determinant<0?-1:1;
        if(length>1e-12){a[k]=sign*rx/length;a[k+1]=sign*ry/length;a[k+2]=sign*rz/length;}
        else {a[k]=NaN;complete=false;}
      }
      data.transportedNormalsComplete=complete;
      if(!complete) needsNormalFallback=true;
    }

    __mark('normals');
    for (const data of this.physicsData) {
      if (!data.isFace && !data.isDeco && (!data.binding || !data.bindingRestNormals)) needsNormalFallback=true;
    }
    // The physical field replaces every normal in a regular mesh. Retain the
    // old smoothing only when a degenerate field leaves a normal undefined.
    if (needsNormalFallback && !skipNormalUpdate) {
      for (let p = 0; p < this.physicsData.length; p++) {
        const d = this.physicsData[p];
        if (!d.isFace && !d.isDeco && !d.bindingRestNormals) d.mesh.geometry.computeVertexNormals();
      }
      if (!this.isDragging && this._plateShakeUntil && this.time < this._plateShakeUntil) {
        this._blurNormals(0.6, 3);
      }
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
      if (this.isDragging) {
        const a = this.grabLocal;
        const onAxis = a ? Math.hypot(a.x, a.z) < (this.bodyRadius || 3.2) * 0.03 : false;
        const data = this._bodyData;
        const normals = data && data.mesh.geometry.attributes.normal;
        const local = this.grabMode === 'single' && normals && this._bumpMask;
        if (local) {
          if (!this._pullNormalBase || this._pullNormalBase.length !== normals.array.length) {
            this._pullNormalBase = new Float32Array(normals.array.length);
          }
          this._pullNormalBase.set(normals.array);
        }
        if (this.grabMode === 'single' && onAxis && !this._noLatheNormals) {
          this._smoothLatheNormals(2);
          this._blurNormals(0.25, 1);
        } else {
          this._blurNormals(0.5, this.grabMode === 'single' ? 2 : 1);
        }
        if (local) {
          const arr = normals.array, original = this._pullNormalBase;
          for (let v = 0; v < arr.length / 3; v++) {
            const o = v * 3, w = this._bumpMask[v];
            if (!w) {
              arr[o] = original[o]; arr[o + 1] = original[o + 1]; arr[o + 2] = original[o + 2];
              continue;
            }
            const x = original[o] + (arr[o] - original[o]) * w;
            const y = original[o + 1] + (arr[o + 1] - original[o + 1]) * w;
            const z = original[o + 2] + (arr[o + 2] - original[o + 2]) * w;
            const length = Math.hypot(x, y, z) || 1;
            arr[o] = x / length; arr[o + 1] = y / length; arr[o + 2] = z / length;
          }
          normals.needsUpdate = true;
        }
      }
  
    }
    __mark('fallback');
    if (!skipNormalUpdate) for (const data of this.physicsData) {
      if (data.isFace || data.isDeco || !data.bindingRestNormals || !data.binding) continue;
      const normal=data.mesh.geometry.attributes.normal, a=data.transportedNormals;
      if(data.transportedNormalsComplete) normal.array.set(a);
      else for(let k=0;k<a.length;k+=3) if(!Number.isNaN(a[k])) {
        normal.array[k]=a[k];normal.array[k+1]=a[k+1];normal.array[k+2]=a[k+2];
      }
      normal.needsUpdate=true;
    }

    __mark('copyNormals');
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

    __mark('wire');
    // 果冻内馅（纯视觉配料）：跟着本体四面体节点一起变形
    if (this.fillings) this.fillings.update(this);
    __mark('fillings');
  }

  /**
   *   - 只往外撑：静置 / 晃盘时轮廓本来就比包络胖，函数什么都不做，
   *
   * 【第 59 轮】见 `_writeMeshes` 里调用处的说明。
   *
   * 把比包络还瘦的顶点沿水平方向往外撑到包络上；比包络胖的顶点原地不动。
   *   1. 建一次「耳朵顶点集合」和「它们的根部锚点」（按建模位置里最低的那批
   *      耳朵顶点——与本体相接的地方——的平均位移作为这一件的整体位移）；
   *   2. 每帧把耳朵的每个顶点写回 `basePos + 该件的整体位移`。
   *   于是耳朵始终是一只完整的、有体积的耳朵，只会跟着头顶走到哪儿到哪儿，
   *     所以不会破坏「贴盘子内壁挤压」那套手感；
   *
   * 只在「本体正在被拉扯」时启用（`_neckFill` 大于阈值或正在拖拽），
   *   - 只往外撑：静置 / 晃盘时轮廓本来就比包络胖，函数什么都不做，
   */
  _applyEarRigid() {
    const data = this._bodyData;
    if (!data || !data.isBodyMask) return;
    const dragging = this.isDragging;
    // 【第 59 轮】不再只在拖拽 / 拎起时生效。
    //   实测快速晃盘（shkf_08_fast.png）：右边那只耳朵被拉成一整片粉色薄扇，
    //   也就是说物理是对的，是这一步「撑胖」把肉加回来了 ——
    //   也就是说物理是对的，是这一步「撑胖」把肉加回来了 ——
    //   根部位移接近 0，算出来的平移也就是 0，视觉上完全不动。
    const shaking = this._plateShakeUntil && this.time < this._plateShakeUntil;
    if (!dragging && !shaking && !(this._neckFill > 0.05)) return;
    const geo = data.mesh.geometry;
    const arr = geo.attributes.position.array;
    const base = data.basePos;
    const mask = data.isBodyMask;
    const n = data.count || (arr.length / 3);
    // ---- 分组：把耳朵顶点按「离竖直轴的角度」聚类成一簇簇 ----
    // 每件装饰是一小块连着本体的几何，顶点在建模位置里连成一个连通的团；
    //   也就是说物理是对的，是这一步「撑胖」把肉加回来了 ——
    // 这里按 basePos 的 y 从低到高的分界不适用，所以直接按「是否 isBody=0」
    // 收成一个集合，再按空间位置分成左右两件（x 的正负）。
    if (!this._earGroups || this._earGroupsCount !== n) {
      const pos = new Map();   // side(-1/+1) → 顶点数组
      for (let v = 0; v < n; v++) {
        if (mask[v] > 0.5) continue;
        const side = base[v * 3] >= 0 ? 1 : -1;
        let g = pos.get(side);
        if (!g) { g = []; pos.set(side, g); }
        g.push(v);
      }
      // 每件再单独算出「根部」：这件里建模高度最低的 12% 顶点
      const groups = [];
      pos.forEach((vs) => {
        let yMin = Infinity, yMax = -Infinity;
        for (const v of vs) { const y = base[v * 3 + 1]; if (y < yMin) yMin = y; if (y > yMax) yMax = y; }
        const cut = yMin + (yMax - yMin) * 0.12;
        const roots = vs.filter(v => base[v * 3 + 1] <= cut);
        groups.push({ vs, roots: roots.length ? roots : vs.slice(0, 1) });
      });
      this._earGroups = groups;
      this._earGroupsCount = n;
    }
    const groups = this._earGroups;
    if (!groups || !groups.length) return;
    const x = this.solver.x;
    const ids = data.bindIds, ws = data.bindWeights;
    const rest = data.restInterp;
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      // 这一件的整体位移 = 根部顶点的位移平均值（根部贴着本体，跟着皮肤走）
      let dx = 0, dy = 0, dz = 0;
      for (const v of g.roots) {
        let px = 0, py = 0, pz = 0;
        for (let k = 0; k < 4; k++) {
          const id3 = ids[v * 4 + k] * 3;
          const w = ws[v * 4 + k];
          px += x[id3] * w; py += x[id3 + 1] * w; pz += x[id3 + 2] * w;
        }
        dx += px - rest[v * 3];
        dy += py - rest[v * 3 + 1];
        dz += pz - rest[v * 3 + 2];
      }
      const c = g.roots.length || 1;
      dx /= c; dy /= c; dz /= c;
      for (const v of g.vs) {
        const o = v * 3;
        arr[o] = base[o] + dx;
        arr[o + 1] = base[o + 1] + dy;
        arr[o + 2] = base[o + 2] + dz;
      }
    }
    geo.attributes.position.needsUpdate = true;
  }

  /**
   * 下一帧会根据解算结果重写，所以不会累积漂移；法线在之后统一重算。
   *
   * 问题：钩子把果冻拎起来时，XPBD + 体积守恒会把上半截抽成一根细脖子，
   * 下一帧会根据解算结果重写，所以不会累积漂移；法线在之后统一重算。
   * 下一帧会根据解算结果重写，所以不会累积漂移；法线在之后统一重算。
   *
   * 做法：解算完之后，按「当前高度」算一份**平滑泪滴包络**。
   * 下一帧会根据解算结果重写，所以不会累积漂移；法线在之后统一重算。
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
    const tipFrac = this._envTip == null ? 0.05 : this._envTip;
    const power = this._envPower == null ? 1.6 : this._envPower;
    const soften = this._envSoften == null ? 0.5 : this._envSoften;
    const gated = Math.min(1, Math.max(0, this._neckFill || 0));
    // 当前包络模式（循环内外都要用，所以提到这里算一次）
    const envModeRef = (this._envMode == null ? 'ref' : this._envMode) === 'ref';
    // 【第 49 轮】这条包络是「本体竖直地被吊着」时才好用的：
    // 抓取点转到侧向吊挂，那时候重力方向已经和本体纵轴差了七八十度，
    // 再按纵轴撑漏斗，漏斗就长在碗的侧面 —— 看着像被压歪的帽子。
    // 再按纵轴撑漏斗，漏斗就长在碗的侧面 —— 看着像被压歪的帽子。
    // 所以倾角一大就把填充收掉，交给 XPBD 自己顺着重力垂。
    const tilt = 2 * Math.acos(Math.min(1, Math.abs(this.tiltQuat.w)));
    const tiltFade = Math.min(1, Math.max(0, 1 - tilt / 0.55));
    // 【第 59 轮】力度 0.34 → 0.62 → 1.00（'ref' 模式下）：
    // 休眠判定用：连续安静帧数 + 入静时记下的形状（残余张力拿它做基准，
    // 补到够用为止，不能把整块往外吹。
    //    ① 体积变胖 —— 后面紧跟着的 `_restoreMeshVolume()` 每帧把网格体积
    const baseStrength = this._envStrength == null
      ? (this._envMode === 'drop' || this._envMode === 'drop2' || this._envMode === 'legacy' ? 0.62 : 1.3)
      : this._envStrength;
    // 【第 69 轮】· 'ref' 的闸门要按「真的离盘多少」开，不能按 bodyRadius*1.6。
    //   `_neckFill = rise / (bodyRadius * 1.6)` 是为「只塑脖子」那套设计的。
    //   光标到 2.2 时它只有 0.43，于是包络只有 43% 的力度被使出来——
    //   实测剖面底部仍是 1.00、肚子 0.865，也就是**大半个帐篷还在**。
    //   现在剖面表是整块水滴，要的是「离盘就按表塑形」，
    //   所以这里把 'ref' 的闸门放到 2.8 倍（neckFill 0.36 即拉满）。
    const gatedRef = Math.min(1, Math.max(0, (this._neckFill || 0) * 2.8));
    const strength = baseStrength * (envModeRef ? gatedRef : gated) * tiltFade;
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
        let ramp = 1;
        let target;
        // 【第 59 轮· 默认就用参考图剖面】
        //   旧的指数包络只会在底边最胖，撑出来必然是一顶帐篷；
        //   参考图的最胖点在 55%~62% 高度、底端只到 62%。
        //   默认 'ref'（按参考图实测的剖面表），传 'drop' / 'legacy' 可做对照。
        const envMode = this._envMode == null ? 'ref' : this._envMode;
        if (envMode === 'drop') {
          // 【第 59 轮·参考图侧影】
          //   实测参考图（15236... / 70c65...）的侧影，按高度 12 带量出的归一
          //   半径是 [0.12,0.26,0.61,0.60,0.76,0.90,0.98,1.00,1.00,0.96,0.83,0.62]：
          //   **最胖的地方在 62% 高度**，底下是一段圆底，上面才收进钩尖。
          //   而旧包络把最胖点放在底边（u=0 时 env=1），撑出来的永远是一顶帐篷/圆锥。
          //   换成 sin 型「肚」曲线：u=0 处 0、u=belly 处 1、u=1 处 0，
          //   最胖点放在 `_envBelly`。中上段被撑鼓 → 再经
          //   `_restoreMeshVolume()` 整体等比缩回 → 底边相对变窄、肚子相对变鼓。
          //
          // 【第 59 轮·为什么这里的 ramp 要平滑淡入，而不是直接取 1】
          //   实测 dp_01 / dp_02（ramp=1、只往外撑）：底段被整段撑鼓之后，
          //   和上面还没撑到的部分之间出现一道**横向的转折**。
          //   屏幕上读起来是「像穿了腰封」。所以现在改成：
          //     · 盘底 20% 高度以下完全交给物理和盘子碰撞（ramp=0）；
          //     · 20%~60% 用 smoothstep 淡入，转折处斜率为零，不会出棱。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          ramp = Math.min(1, Math.max(0, (u - 0.20) / 0.40));
          ramp = ramp * ramp * (3 - 2 * ramp);   // smoothstep，避免边界处斜率突变
          const b = this._envBelly == null ? 0.55 : this._envBelly;
          const aExp = Math.log(0.5) / Math.log(b);
          const s = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, aExp))), 0.85);
          target = maxR * ((this._envT0 == null ? 0.10 : this._envT0) + (1 - (this._envT0 == null ? 0.10 : this._envT0)) * s);
        } else if (envMode === 'ref') {
          // 【第 69 轮· 整块做成「悬挂水滴」，不再只塑脖子】
          //
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //   但把实测轮廓和参考图（o4_ref / o2_ref）摆在一起看，差别根本不在脖子：
          //     现状（fn2_03_pull3 截图）：底边最宽，侧壁一条笔直的斜线收到顶 —— 一顶帐篷；
          //     参考：底端是**圆的、比肚子胖**，最宽处在 40% 高度，再向上才收进 neck。
          //   也就是说参考图是一颗**悬挂的水滴**（整块离盘、被顶端勾住），
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //   收成圆底、把肚子鼓在重心附近、把上方拉成 neck —— 这正是水滴。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //
          //   【第 70 轮· 为什么上半段要比「量出来的表」更肥】
          //     直接照抄量测表（0.36/0.55/0.71/0.80…）渲染出来仍然是**尖锥**。
          //     实测（probe_g2.js）拉扯态世界坐标剖面
          //       [0.46,0.70,0.79,0.88,0.96,1.00,0.98,0.90,0.81,0.71,0.59,0.49,0.43,0.29,0.22,0.18]
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //       [0.44,0.65,0.82,0.87,0.95,0.98,1.00,1.00,0.98,0.96,0.89,0.80,0.71,0.55,0.36,0.16]
          //     —— 差别全在**上半段**：第 9~13 档我这边 0.81/0.71/0.59/0.49/0.43，
          //     参考是 0.98/0.96/0.89/0.80/0.71。于是最宽处被拉到 37% 高度。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //     原因：u 空间的圈被拉长后映射到世界空间会**把顶部挤扁**
          //     （dY 顶三档 2.60/1.77/1.37，底部只有 0.13/0.20）。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          // 【第 71 轮 · 这张表是「按最终世界剖面反解」出来的。
          //   用户参考图（ref2/ref3/ref4，Blender 软体 + 压力 12.1）里的水滴：
          //   最胖在 35%~40% 高度，往**上半段要一路收到针尖**，往下是圆底，
          //   上一版表 [0.44,0.70,0.88,0.96,1,1,0.99,0.97,0.94,0.89,0.81,0.71,0.59,0.44,0.28,0.10]
          //   渲染出来上半段还是胖（u=0.65 处 0.71、u=0.75 处 0.44），
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //   原因：K 是**期望值**，而每帧只按 strength 往目标 lerp 一次，
          //   加上体积平账会等比缩放，稳态剖面始终比 K 胖一截；
          //   直接在纸上反推不收敛。所以改成在浏览器里**闭环标定**
          //   （probe_cal.js：按住不松，逐轮量剖面、按 目标/实测 修正 K，
          //   迭代 16 轮后收敛，残差 < 0.005）。
          //   表值就是标定输出，改它请重跑 probe_cal.js，不要手调。
          const K = this._refProf || [
            0.440, 0.777, 0.900, 0.951, 0.989, 1.000, 0.990, 0.963,
            0.896, 0.819, 0.691, 0.532, 0.361, 0.160, 0.090, 0.030,
          ];
          const f = u * (K.length - 1);
          const i0 = Math.min(K.length - 1, Math.floor(f));
          const i1 = Math.min(K.length - 1, i0 + 1);
          const lerp = f - i0;
          let tv = K[i0] * (1 - lerp) + K[i1] * lerp;
          // 【第 69 轮 · 去掉额外端帽。
          //   旧代码在 u>0.96 再乘一个 sqrt(1-q²)，等于把半径在最上 4% 高度上
          //   从 0.5 猛地压到 0 ——顶点会被削成一个「平顶圆锥」
          //   （截图 big_t8：水滴顶部长出一顶帽子，帽子下沿还有一道横向折痕）。
          //   剖面表自己已经平滑收到（0.04→0.32 → 0.16 → 0.04），
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //
          // 【第 69 轮 · 这一步才是「帐篷」→「水滴」的关键。
          //   把基准取成 maxR 有个致命后果：maxR 本身就在**底部**那条边上
          //   （底边是整圈最宽的地方），于是 K[0]=0.50 也永远只会把底边
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //   屏幕上底边永远是 1.00，剖面测出来第一档就是 1.0。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //
          //   和上面还没撑到的部分之间出现一个**横向的转折**，
          //   剖面表 K 给出相对轮廓（不含单位），整段高度 h 已知，
          //   那么这一件的体积是 π·h·R²·Σ(K²·Δu)。让这个体积等于本体
          //   静止时的体积，就唯一地解出 R ——与「此刻谁最胖」无关。
          //   解出来的 R 一定比底部那圈的半径小（水滴的底窄于肚子）。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          const u2 = [];
          let sumK2 = 0;
          const NK = 32;
          for (let q = 0; q <= NK; q++) {
            const uu = q / NK;
            const ff = uu * (K.length - 1);
            const a0 = Math.min(K.length - 1, Math.floor(ff));
            const a1 = Math.min(K.length - 1, a0 + 1);
            const dd = ff - a0;
            let kk = K[a0] * (1 - dd) + K[a1] * dd;
            u2.push(kk);
            if (q) sumK2 += kk * kk / NK;
          }
          // 该件的「静止体积」近似：从 t=0 时的等比口径太脆，
          // 直接拿整件高度 span 与静止时的最胖半径估计；
          //   体积照样由后面的 `_restoreMeshVolume(true)` 严格平账。
          const restSpan = this._refSpan || span;
          const vol = this._restMeshVol || (Math.PI * restSpan * maxR * maxR * 0.55);
          const shapeVol = Math.PI * span * sumK2;   // = Σ πR²K²Δu 除以 R²
          let R = Math.sqrt(Math.max(1e-6, vol / Math.max(1e-6, shapeVol)));
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          if (R > maxR * 1.15) R = maxR * 1.15;
          target = R * tv;
          // 【第 69 轮 · 底部淡入必须去掉。
          //   以前在 0~8% 不塑形，理由是「贴盘那圈还在碰撞，硬拽会穿帮」。
          // *导入**法线贴图，不再程序化生成
          //   实测剖面 [1.00, 0.704, 0.713, 0.793, 0.854, 0.866, ...] ——
          //   第一档 1.00、第二档掉到 0.70，屏幕上就是底边一圈外翻的裙边
          //   （截图 sheet_t4 里那块「地毯边」）。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
          //   所以 u 从 0 起就完全交给剖面表；uv 表本身以 0.50 起底，是球冠收口。
          ramp = 1;
        } else {
          target = maxR * (tipFrac + (1 - tipFrac) * env);
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
        // 0.42 以下完全不动，0.42→0.67 线性淡入，避免出现一圈硬棱。
          ramp = Math.min(1, Math.max(0, (u - 0.42) / 0.25));
          if (ramp <= 0) continue;
        }
        // 【第 70 轮 · 'ref' 不再是单向闸，改成双向但力度封顶 1.0。
        //   第 68 轮加这道单向闸（只收不放）是为了排除「帽檐」，也就是那圈被
        //   吹回原半径的边。它当时确实有效，但现在它成了**上半段永远胖不起来**。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
        //     拖拽时体积守恒会把被竖着拉长的上段半径压细（实测顶三档 dY
        //     2.60/1.77/1.37，横向反而缩），此刻 r 恒小于 target。
        //     于是 `continue` ——剖面表对上半段形同虚设。
        //   实测证据（probe_g2.js，表已加肥到 1.00/1.00/0.99/0.96/0.90/0.76/0.52/0.20）：
        //     拉扯态剖面仍是 [0.47,0.67,0.77,0.86,0.93,0.97,1.00,0.95,0.86,0.75,0.63,0.52,0.45,0.31,0.23,0.19]
        //     ——从第 8 档之后一路掉，和没改表时一模一样，说明改动根本没落到顶点上。
        //   所以现在两个方向都允许，但 'ref' 的力度封顶 1.0（不越过目标值）。
        //   避免来回过冲把表面搓出棱；撑出来的体积仍由紧随其后的
        //   体积照样由后面的 `_restoreMeshVolume(true)` 严格平账。
        const wMax = envMode === 'ref' ? 1.35 : strength;
        const w = Math.min(wMax, strength * ramp);
        if (!(w > 1e-4)) continue;
        const r2 = r * (1 - w) + target * w;
        const k = r2 / r;
        arr[o] = x0 * k;
        arr[o + 2] = z0 * k;
      }
      attr.needsUpdate = true;
    }
    // 【第 71 轮 · 最后再收一次「帽檐」。
    this._taperTip();
  }

  /**
   * 每帧扫一遍上顶点（约 2 万，只在拖拽期间）耗时可接受。
   *
   * 渲染网格的顶端松弛：只压掉「刺状褶皱」，不动整体轮廓。
   *   `_applyNeckFill()` 是按**每个顶点自己的高度**去查剖面表的。
   *   顶端那一撮顶点在拉扯时 y 会互相穿插：实测（probe_tiptab.js）最顶三档
   *   的高度是 4.408 / 4.410 / 4.416，最顶那圈反而**比下面一圈低** 0.002，
   *   于是它的 u 更小、查表查到一个更大的半径 ——实测 0.1349 对 0.1131，
   *   顶圈比下圈粗 19%，还压在下面一圈上。渲染出来就是尖上那顶
   *   **外翻的帽子**（tip2_t40.png：水滴尖上一圈薄薄的小帽）。
   *   表本身没有错：越往尖越细；错的是「顶点自己的 y」带噪声。
   *   而表在这个区间很陡（0.16 → 0.09 → 0.03，只有 12.5% 高度），
   *   0.002 的高度噪声就能换出 20% 的半径噪声。
   *
   * 【怎么收】把顶端切成 10 个高度带，按带求平均半径，再从下往上
   *   做一次「r[b] → r[b-1]」的单调化（只收不放，绝不把尖撑胖）。
   *   最后按带把每个顶点等比缩回去。顺带把被压到下面去的带轻轻抬回
   *   ——抬高量只有 0.35 个带宽，只够消掉穿插，不会把尖拉长。
   *
   * 只在「本体正在被拉扯」时启用（`_neckFill` 大于阈值或正在拖拽），
   */
  _taperTip() {
    const gated = Math.min(1, Math.max(0, (this._neckFill || 0) * 2.8));
    if (!(gated > 0.15)) return;
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
    //   第一版按当前 u 切成 10 个高度带，结果完全没生效：拉扯态总高 6.6，
    //   12% 就是 0.79 个世界单位，而顶端这十几圈彼此只差 0.006 ——
    //   整撮顶点全落在**同一个带**，平均之后 0.13 与 0.11 被抹成一个数，
    //   单调化无从下手（实测 probe_taperchk.js：调用了 80 次，顶圈仍是 0.1333）。
        // 下半身留给盘子碰撞：那里正在和内壁挤压，撑出去会穿帮。
    const RINGS = 16;
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      if (data.isFace) continue;
      const attr = data.mesh.geometry.attributes.position;
      const arr = attr.array;
      const n = data.count;
      if (!n) continue;
      if (!this._ringOf || this._ringCount !== n) this._buildRingIndex(data, n);
      const ringOf = this._ringOf;
      const lastRing = this._ringTop;
      if (!ringOf || lastRing < 1) continue;
      const mask = data.isBodyMask;
      const nR = Math.min(RINGS, lastRing + 1);
      const accY = new Float64Array(nR);
      const accR = new Float64Array(nR);
      const cnt = new Float64Array(nR);
      const b0 = lastRing - nR + 1;
      for (let v = 0; v < n; v++) {
        if (mask && !mask[v]) continue;
        const rIdx = ringOf[v];
        if (rIdx < b0) continue;
        const b = rIdx - b0;
        accY[b] += arr[v * 3 + 1];
        accR[b] += Math.hypot(arr[v * 3], arr[v * 3 + 2]);
        cnt[b]++;
      }
      let lo = Infinity, hi = -Infinity;
      for (let v = 0; v < n; v++) { const y = arr[v * 3 + 1]; if (y < lo) lo = y; if (y > hi) hi = y; }
      const span = hi - lo;
      if (!(span > 1e-4)) continue;
      const rT = new Float64Array(nR);
      const yT = new Float64Array(nR);
      let prevR = Infinity, prevY = -Infinity;
      const minGap = span * 0.0015;
      for (let b = 0; b < nR; b++) {
        if (!cnt[b]) { rT[b] = prevR === Infinity ? 0 : prevR; yT[b] = prevY; continue; }
        let r = accR[b] / cnt[b];
        let y = accY[b] / cnt[b];
        if (r > prevR) r = prevR;                    // 只收不放：上面的圈永远不比下面粗
        if (y < prevY + minGap) y = prevY + minGap;  // 消掉上下圈穿插
        rT[b] = r; yT[b] = y;
        prevR = r; prevY = y;
      }
      const fade = 0.9 * gated;
      for (let v = 0; v < n; v++) {
        if (mask && !mask[v]) continue;
        const rIdx = ringOf[v];
        if (rIdx < b0) continue;
        const b = rIdx - b0;
        if (!cnt[b]) continue;
        const rCur = accR[b] / cnt[b];
        if (!(rCur > 1e-5) || !(rT[b] > 1e-5)) continue;
        const k = 1 + (rT[b] / rCur - 1) * fade;
        const o = v * 3;
        arr[o] *= k;
        arr[o + 2] *= k;
        arr[o + 1] += (yT[b] - accY[b] / cnt[b]) * fade;
      }
      attr.needsUpdate = true;
    }
  }

  /**
   * 按「静止高度」给每个顶点分配圈号（车削体的每一圈 y 相同）。
   * 渲染网格的顶端松弛：只压掉「刺状褶皱」，不动整体轮廓。
   */
  _buildRingIndex(data, n) {
    const arr = data.basePos;
    const mask = data.isBodyMask;
    const ys = new Set();
    for (let v = 0; v < n; v++) {
      if (mask && !mask[v]) continue;
      ys.add(Math.round(arr[v * 3 + 1] * 1e4));
    }
    const sorted = [...ys].sort((a, b) => a - b);
    const idx = new Map();
    for (let i = 0; i < sorted.length; i++) idx.set(sorted[i], i);
    const out = new Int32Array(n).fill(-1);
    let top = -1;
    for (let v = 0; v < n; v++) {
      if (mask && !mask[v]) continue;
      const r = idx.get(Math.round(arr[v * 3 + 1] * 1e4));
      out[v] = r == null ? -1 : r;
      if (r != null && r > top) top = r;
    }
    this._ringOf = out;
    this._ringCount = n;
    this._ringTop = top;
  }

  /**
   * 渲染网格的顶端松弛：只压掉「刺状褶皱」，不动整体轮廓。
   *
   * 【为什么只做上半段】下半身贴着盘子，那里的顶点本来就挤在内壁上，
   * 松弛会把接触面抹圆、看起来像陷进盘子里。
   *
   * 【为什么必须用邻接表】车削网格是一圈圈的环，同一圈上相邻顶点就是
   * 真正该「拉平」的方向。按索引重建邻接很便宜（只做一次），
   * 每帧扫一遍上顶点（约 2 万，只在拖拽期间）耗时可接受。
   */
  _smoothMeshTop(strength) {
    const data = this._bodyData;
    if (!data) return;
    const geo = data.mesh.geometry;
    const attr = geo.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0)) return;
    // 邻接表按需建一次（几何只在重建物理时换掉，那时会重置 _smoothAdj）
    if (!this._smoothAdj || this._smoothAdjCount !== n) {
      this._smoothAdj = this._buildRingAdjacency(geo, n);
      this._smoothAdjCount = n;
    }
    const adj = this._smoothAdj;
    if (!adj) return;
    // 先量这一帧的高度范围，只在脖子上半段（u > 0.55）动手
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < n; v++) {
      const y = arr[v * 3 + 1];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = hi - lo;
    if (!(span > 1e-4)) return;
    // 临时缓冲：松弛必须「同时」算完再写回，否则结果跟顶点遍历顺序有关，
    // 会沿一圈产生方向性的偏移（看起来像整块在旋转）
    if (!this._smoothTmp || this._smoothTmp.length < n * 3) {
      this._smoothTmp = new Float32Array(n * 3);
    }
    const tmp = this._smoothTmp;
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      const u = (arr[o + 1] - lo) / span;
      // 0.50 以下完全不动，0.50→0.72 平滑淡入
      let w = (u - 0.50) / 0.22;
      if (w <= 0) { tmp[o] = arr[o]; tmp[o + 1] = arr[o + 1]; tmp[o + 2] = arr[o + 2]; continue; }
      if (w > 1) w = 1;
      const nb = adj[v];
      if (!nb || !nb.length) { tmp[o] = arr[o]; tmp[o + 1] = arr[o + 1]; tmp[o + 2] = arr[o + 2]; continue; }
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nb.length; k++) {
        const j = nb[k] * 3;
        ax += arr[j]; ay += arr[j + 1]; az += arr[j + 2];
      }
      ax /= nb.length; ay /= nb.length; az /= nb.length;
      const t = strength * w;
      tmp[o] = arr[o] + (ax - arr[o]) * t;
      tmp[o + 1] = arr[o + 1] + (ay - arr[o + 1]) * t;
      tmp[o + 2] = arr[o + 2] + (az - arr[o + 2]) * t;
    }
    for (let v = 0; v < n * 3; v++) arr[v] = tmp[v];
    attr.needsUpdate = true;
  }

  /**
   * 单点揪起时的「水滴顶」塑形。
   *
   * 【为什么要这一步】松弛之后顶上是圆钝的一坨，像一颗贴在果冻上的珍珠。
   * 参考图（Blender 软体，压力 12.1）的尖端是：被钩子勾住的那一点收得很窄，
   * 往下迅速变宽成饱满的弧，整段是一个连续的水滴锥。
   *
   * 【怎么收】只改「顶端 35% 高度」的顶点：把它们朝竖直轴按比例收拢，
   * 收缩量随高度平滑增长（越靠尖越细），并给顶端一个很小的圆角，
   * 避免收成数学尖点（尖点渲染时会闪). 体积由 _restoreMeshVolume 统一还回去。
   */
  _applyDropApex() {
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0)) return;
    // 只有真的被揪起来才收；平放时不改轮廓
    if (!(this._neckFill > 0.02)) return;
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < n; v++) {
      const y = arr[v * 3 + 1];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = hi - lo;
    if (!(span > 1e-4)) return;
    // 【第 59 轮】顶端收口范围 0.35 → 0.18。
    // 参考图（Blender 软体，压力 12.1）的尖是圆钝的：颈部最细处仍有
    //   只有最上面一小截（约 15~20% 高度）被收成尖；而 0.35 会把三分之一的高度
    //   都削成锥面，揪到 1.5 个半径时整块就从「圆果冻」变成「一根蜡烛」
    //   （截图 pull_zoom.png：细长漏斗、侧面还有锯齿棱）。
    //   收到 0.18 之后，下面 82% 的轮廓完全交给 XPBD 自己维持饱满。
    const bandTop = this._apexBand == null ? 0.09 : this._apexBand;
    // 【第 58 轮】尖端原来的 tipR = 0.06，收得太狠，顶部像被削成一支铅笔。
    // 参考图（Blender 软体，压力 12.1）的尖是圆钝的：颈部最细处仍有
    // 约 0.18 个半径粗，再往上迅速收拢成一个小圆头。
    // 所以把最小相对半径抬到 0.19，并把收拢曲线从 t³ 换成 t².⁴ ———
    // 三次方太陡，几乎只动最顶上那一小撮，看着像「粘了个锥子」。
    const tipR = this._apexTipR == null ? 0.10 : this._apexTipR;
    // 【第 59 轮】收拢曲线的指数也放松：2.4 → 1.6。
    //   2.4 让「收口」集中在最顶上那一小撮，轮廓是「球 + 突然冒出的锥尖」两段拼起来；
    //   1.6 让收窄从收口起点就开始均匀地累积，出来是一条连续的内凹弧
    //   （参考图侧影的 S 形：先圆鼓、再平滑收进细颈）。
    const apexPow = this._apexPow == null ? 1.6 : this._apexPow;
    const gate = Math.min(1, this._neckFill);
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      const u = (arr[o + 1] - lo) / span;
      if (u < 1 - bandTop) continue;                 // 只动顶端
      const t = (u - (1 - bandTop)) / bandTop;       // 0 = 收口起点，1 = 尖
      // 平滑曲线：起点不收，尖处收到 tipR。指数 2.4 比三次方缓，
      // 收拢从中段就开始，轮廓是连续的锥而不是顶部一小截细柱。
      const shrink = 1 - (1 - tipR) * Math.pow(t, apexPow);
      const k = 1 + (shrink - 1) * gate;
      arr[o] *= k;
      arr[o + 2] *= k;
    }
    // ---- 最后收成「半球形的尖」----
    // 【第 58 轮】光靠上面的锥形收口，尖端最后剩下一小段平顶：
    // 最顶上那十几个顶点半径已经很小但没有归零，各自绑着不同物理节点，
    // 被拉开成一小簇竖纹（截图 only5c.png 顶上那点「烛芯」）。
    // 这里在最后 6% 高度上套一个半球盖：半径 ∝ √(1−h²)，h=1 处正好收到 0。
    // 半径归零之后那一圈顶点全部落到轴心上，不再有可被拉散的余量。
    const yApexx = hi;
    const capSpan = this._apexCapH == null ? 0.06 : this._apexCapH;
    const yCap = yApexx - span * capSpan;
    // 【第 70 轮 · 半球盖不能再收到 0。
    //   盖到 0 等于把最后那圈顶点全部焊到轴心上 —— 一圈退化三角形，
    //   法线在那儿算不出来，屏幕上就是顶端一道**横向灰带 + 黑斑**
    //   （截图 apex_zoom2.png：红锥顶上压着一条灰线）。
    // 0.22 太软 → 抓点追不上光标，形态永远是圆的。
    // 参考图（Blender 软体，压力 12.1）的尖是圆钝的：颈部最细处仍有
    const capMin = this._apexCapMin == null ? 0.06 : this._apexCapMin;
    if (yApexx > yCap) {
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const y = arr[o + 1];
        if (y <= yCap) continue;
        const h = Math.min(1, (y - yCap) / Math.max(1e-5, yApexx - yCap));
        // 【第 70 轮 · 盖子里为什么要用余弦，而不用 √(1−h²) 或「底+斜线」。
    // 这里在最后 6% 高度上套一个半球盖：半径 ∝ √(1−h²)，h=1 处正好收到 0。
    // 半径归零之后那一圈顶点全部落到轴心上，不再有可被拉散的余量。
        //   （截图 apex_zoom2.png 顶上的灰线）。
        //   而「常数底 + 0.35h 斜线」虽然不退化，却在**盖子的起点**留下斜率突变
        //   ——渲染出来是顶锥上一圈深色接缝（截图 sheet_t27.png）。
        //   余弦 cos(h·π/2)：起点斜率 0（与下方剖面表平滑衔接）。
        //   终点斜率有限且不为 0（半径以 0.06 收尾，不会塌成退化圈）。
    // 半径归零之后那一圈顶点全部落到轴心上，不再有可被拉散的余量。
        const cap = capMin + (1 - capMin) * Math.cos(h * Math.PI * 0.5);
        arr[o] *= cap;
        arr[o + 2] *= cap;
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 把本体网格拉回「轴对称」：同一圈上的顶点取同一个半径、同一个高度。
   *
   * 【第 58 轮 · 这是消除经线褶皱的根治办法】
   *
   *   本体是车削出来的，静止时是严格的旋转对称体：每一圈顶点到轴的距离完全相同。
   *   揪起来时，每个顶点按自己绑定的四个物理节点插值，而这些节点在圈上的
   *   分布不是等距的（物理网格是四面体剖分，节点密度有起伏）。
   *   于是同一圈上的顶点各自跑了不同的距离 —— 在渲染上就是一圈竖直的棱，
   *   看上去像「揉皱的纸」或「橘子皮」。
   *
   *   上一版用拉普拉斯松弛去抹，只能压低幅度、抹不干净（实测褶皱带宽度
   *   从 0.166 只降到 0.213，甚至更差，因为松弛把顶点抹到了圈外）。
   *
   *   正确的做法是直接恢复这个对称性：按「建模时的圈」分组（用 basePos 的 y 量化），
   *   每帧把同组顶点的 (半径, 高度) 统一成组内的加权平均。
   *   这不是作弊 —— 轴对称是这颗果冻本来就有的几何性质，
   *   物理网格的四面体剖分破坏它只是离散化误差。
   */
  _enforceAxisymmetry(strength) {
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0)) return;
    // 用「建模位置」的分组建一次，之后每帧复用。
    // 必须用 basePos 而不是当前顶点：形变之后 y 已经乱了，再按 y 分组会把
    // 不同圈混在一起。
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      // 同时缓存本体掩码，供分组循环里排除耳朵顶点
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    // 顶端一段才需要（下本身贴着盘子，那里不该被强行抹成圆）。
    // 用当前高度判断：低于 55% 的圈完全不动。
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < n; v++) {
      const y = arr[v * 3 + 1];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = hi - lo;
    if (!(span > 1e-4)) return;
    // 本体的「竖直轴」：所有本体顶点的平均水平位置。
    // 整体平移 / 翻倒时它跟着走，只把各圈之间的相对偏心抹掉（见下方圈心修正）。
    let axisX = 0, axisZ = 0, axisCnt = 0;
    {
      const isBodyAxis = this._isBodyMask;
      for (let v = 0; v < n; v++) {
        if (isBodyAxis && !isBodyAxis[v]) continue;
        axisX += arr[v * 3]; axisZ += arr[v * 3 + 2]; axisCnt++;
      }
      if (axisCnt > 0) { axisX /= axisCnt; axisZ /= axisCnt; }
    }
    // ---- 按建模圈抹平（恢复轴对称）----
    // 【第 58 轮】试过改成「按高度分带的半径包络」，实测反而更差：
    // 包络把每带的顶点全部拉到该带最大半径上，带与带之间落差形成一圈圈凹坑，
    // 顶端像被削出来的火山口（截图 only4.png）。按建模圈抹平才符合这颗果冻的
    // 真实拓扑 —— 车削出来的每一圈顶点本来就该共半径、共高度。
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const m = g.length;
      if (m < 2) continue;
      const isBody = this._isBodyMask;
      // 组内平均高度 + 平均半径（只统计本体顶点）
      let sy = 0, sr = 0, cnt = 0;
      for (let k = 0; k < m; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        sy += arr[o + 1];
        sr += Math.hypot(arr[o], arr[o + 2]);
        cnt++;
      }
      if (cnt < 3) continue;
      const ay = sy / cnt;
      const ar = sr / cnt;
      // 必须确认这一「组」真的是一个圆环。车削顶盖是一块平圆盘：
      // 盘心和外圈同高，按高度分组会塞进同一组，统一成平均半径后
      // 圆盘被压成细管，顶上留下收口毛刺。真圆环的半径离散度很小，
      // 平圆盘会差好几倍 —— 用极差把它们排除掉。
      let rmin2 = Infinity, rmax2 = 0;
      for (let k = 0; k < m; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        const r = Math.hypot(arr[o], arr[o + 2]);
        if (r < rmin2) rmin2 = r;
        if (r > rmax2) rmax2 = r;
      }
      if (!(rmin2 > 1e-6)) continue;
      // ---- 这一组到底是不是一个「圈」？----
      // 【第 58 轮 · 顶端那一簇白刺的最后一个根因】
      //   判据原来用的是**当前**半径的极差（rmax2 > rmin2 * 1.35 就当成平圆盘跳过）。
      //   但真圆环被物理拉散之后，当前半径本身就会差好几倍 ——
      //   实测最顶那几圈 rmin 0.011 / rmax 0.267，极差 24 倍，
      //   于是每一帧都被这条判据当成「平圆盘」跳过，永远不给它抹平，
      //   那圈顶点就一直保持散开的细丝状（截图 apex12.png 顶上那 3~4 根刺）。
      //   平圆盘的特征只在**建模位置**里：同一个 y 上半径从 0 铺到 rmax。
      //   所以判据改用 basePos —— 建模时是圆环就永远是圆环，跟现在被拉成什么样无关。
      const bstat = (() => {
        const b = data.basePos;
        let bmin = Infinity, bmax = 0;
        for (let k = 0; k < m; k++) {
          if (isBody && !isBody[g[k]]) continue;
          const br = Math.hypot(b[g[k] * 3], b[g[k] * 3 + 2]);
          if (br < bmin) bmin = br;
          if (br > bmax) bmax = br;
        }
        return { bmin, bmax };
      })();
      if (!(bstat.bmin >= 0)) continue;
      // 建模时半径跨度为 0（整个组就是极点上的一个点）→ 按极点处理
      const isPole = bstat.bmax < 0.05;
      // 建模时半径从 0 铺到明显大于 0 的半径 → 平圆盘，不能抹成细管
      const isDisc = !isPole && bstat.bmin < bstat.bmax * 0.35;
      // ---- 极点：整圈塌成一个点 ----
      // 【第 58 轮 · 「烛芯」的根因，以及为什么判据必须看建模位置】
      //   车削几何最顶上那一圈半径是 0：128 个顶点全都叠在同一个位置。
      //   被揪起来时它们各自绑着不同的物理节点，会被拉散成一簇细丝，
      //   渲染出来就是尖端上那一片跳动的白点（截图 ab_ac.png 用法线材质确认是几何问题）。
      //
      //   原来用「当前半径 < 0.06」判断极点 —— 但被拉散之后它们当前半径已经不小了，
      //   判据失效，这一圈就再也收不回去。改成看**建模时**的半径：
      //   basePos 里躺在一起的才是极点，跟现在被拉成什么样无关。
      // 按「建模时」的半径判极点 / 平圆盘（见上方注释）
      if (isDisc) continue;
      if (isPole) {
        let sx = 0, sz = 0, syy = 0;
        for (let k = 0; k < m; k++) {
          if (isBody && !isBody[g[k]]) continue;
          const o = g[k] * 3;
          sx += arr[o]; syy += arr[o + 1]; sz += arr[o + 2];
        }
        sx /= cnt; syy /= cnt; sz /= cnt;
        // 全量收拢（不再留 15% 余量）：零点几个像素的偏差也会在
        // 相邻三角形上放大成一圈噪点。
        for (let k = 0; k < m; k++) {
          if (isBody && !isBody[g[k]]) continue;
          const o = g[k] * 3;
          arr[o] += (sx - arr[o]) * strength;
          arr[o + 1] += (syy - arr[o + 1]) * strength;
          arr[o + 2] += (sz - arr[o + 2]) * strength;
        }
        continue;
      }
      // ---- 圈心必须落在同一个轴上 ----
      // 【第 58 轮】半径抹平之后顶端还是歪的：实测最顶两圈的圆心
      // 偏离本体轴 (0.049, -0.095)，下一圈 (0.024, -0.027) ——
      // 每圈各往一边偏，侧影上就是左右不对称的歪尖，正上方看还是一片碎面。
      // 半径统一了不等于圆心统一，圆心也得拉回共同的轴。
      //
      //   轴不能写死成原点：整颗果冻被拖着平移、被抓着翻倒时，
      //   所有圈心本来就该一起走。所以轴取「这一刻本体全部顶点的平均水平位置」，
      //   它天然跟着整体走，只把各圈之间的相对偏移抹掉。
      //   只平移圆心、不动各圈半径与高度，轮廓不被破坏。
      {
        let cxs = 0, czs = 0;
        for (let k = 0; k < m; k++) {
          if (isBody && !isBody[g[k]]) continue;
          const o = g[k] * 3;
          cxs += arr[o]; czs += arr[o + 2];
        }
        cxs /= cnt; czs /= cnt;
        const push = strength * 0.85;
        const dx = (cxs - axisX) * push;
        const dz = (czs - axisZ) * push;
        if (dx || dz) {
          for (let k = 0; k < m; k++) {
            if (isBody && !isBody[g[k]]) continue;
            const o = g[k] * 3;
            arr[o] -= dx;
            arr[o + 2] -= dz;
          }
        }
      }
      // 注意：这里不能再按「当前半径极差」判断平圆盘。
      // 被拉散的真圆环当前半径就差 20 倍以上（实测 rmin 0.01 / rmax 0.27），
      // 那条判据会把顶端每一圈都跳过 —— 整形等于没生效（实测 before 与 after 完全相同）。
      // 平圆盘已经用建模半径判过了（isDisc），这里不再重复判。
      // 淡入：越靠上越强。
      // 【第 58 轮】0.42 → 0.30、宽度 0.14 → 0.20：按建模圈判据修好之后，
      // 顶端那几圈终于能被抹平了，但淡入区起点太高会让脖子中段留一圈细纹。
      let w = ((ay - lo) / span - (this._symFadeStart == null ? 0.30 : this._symFadeStart)) / (this._symFadeWidth == null ? 0.20 : this._symFadeWidth);
      if (w <= 0) continue;
      if (w > 1) w = 1;
      const t = strength * w;
      for (let k = 0; k < m; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        const x0 = arr[o], z0 = arr[o + 2];
        const r0 = Math.hypot(x0, z0);
        const r1 = r0 + (ar - r0) * t;
        const s = r0 > 1e-6 ? r1 / r0 : 1;
        arr[o] = x0 * s;
        arr[o + 2] = z0 * s;
        // 高度也统一：同一圈上下错开会沿经线产生斜棱
        arr[o + 1] = arr[o + 1] + (ay - arr[o + 1]) * t;
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 按「旋转体」解析地算法线。
   *
   * 【为什么必须在几何整形之后重算法线】
   *   整形（轴对称 + 圈间距 + 半径单调）之后，形状是对的，
   *   但 `computeVertexNormals()` 仍然按三角形面积加权平均。
   *   顶端那几十圈本身已被物理挤得极密，三角形面积只剩 1e-5 量级，
   *   面积加权的平均就变成了「谁的碎片大听谁的」——
   *   于是沿经线出现一条条明暗竖纹（截图 ab4_bc.png / ab4_ac.png）。
   *   用 MeshNormalMaterial 单独渲染确认过：纹路在纯法线材质下同样存在，
   *   与贴图、透明、折射、花纹叠加层全都无关，纯粹是法线的问题。
   *
   * 【解析法】
   *   本体是旋转面 P(θ,s) = (r(s)cosθ, y(s), r(s)sinθ)。
   *   偏导叉乘化简后，法线只跟「剖面切线的斜率」和「顶点所在角度」有关：
   *       N = ( y'·cosθ, −r', y'·sinθ )   再归一化
   *   其中 (r', y') 是相邻两圈的 (半径, 高度) 差分。
   *   这样每条经线上的法线只由剖面决定，绕圈连续，不可能出现竖纹。
   *   极点（r≈0）用法线朝上处理，避免除零。
   */
  _smoothLatheNormals(soften) {
    const data = this._bodyData;
    if (!data) return;
    const geo = data.mesh.geometry;
    const pa = geo.attributes.position;
    const na = geo.attributes.normal;
    if (!pa || !na) return;
    const arr = pa.array;
    const nrm = na.array;
    const n = data.count || (arr.length / 3);
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
      this._ringOrder = null;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    const isBody = this._isBodyMask;
    if (!this._ringOrder) {
      const withY = [];
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sy = 0, cnt = 0;
        for (let k = 0; k < g.length; k++) {
          if (isBody && !isBody[g[k]]) continue;
          sy += data.basePos[g[k] * 3 + 1]; cnt++;
        }
        if (cnt >= 3) withY.push({ gi, y: sy / cnt });
      }
      withY.sort((a, b) => a.y - b.y);
      this._ringOrder = withY;
    }
    const order = this._ringOrder;
    const R = order.length;
    if (R < 4) return;
    // 每圈的 (半径, 高度)
    const ry = new Float64Array(R * 2);
    for (let i = 0; i < R; i++) {
      const g = groups[order[i].gi];
      let sy = 0, sr = 0, c = 0;
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        sy += arr[o + 1];
        sr += Math.hypot(arr[o], arr[o + 2]);
        c++;
      }
      ry[i * 2] = c ? sr / c : 0;
      ry[i * 2 + 1] = c ? sy / c : 0;
    }
    // 剖面斜率（中心差分，两端用单侧差分）
    //
    // 【第 85 轮 · soften：先抹平剖面再求斜率】
    //   揪起时抓点附近的圈距被压得很紧，剖面在「包根」处有一个折角。
    //   直接中心差分会让折角两侧各算出一条偏大半圈的法线，光照上就是
    //   凸起根部一圈暗带（也就是注释里反复提到的「年轮」）。
    //   用 [0.25, 0.5, 0.25] 核把 (r, y) 抹 `soften` 遍再差分，
    //   折角变成圆角，暗带就散了；静置形状的剖面本来就光滑，抹两遍无影响。
    const passes = soften || 0;
    for (let it = 0; it < passes; it++) {
      const tr = new Float64Array(R * 2);
      tr.set(ry);
      for (let i = 1; i < R - 1; i++) {
        ry[i * 2] = (tr[(i - 1) * 2] + 2 * tr[i * 2] + tr[(i + 1) * 2]) * 0.25;
        ry[i * 2 + 1] = (tr[(i - 1) * 2 + 1] + 2 * tr[i * 2 + 1] + tr[(i + 1) * 2 + 1]) * 0.25;
      }
    }
    const drds = new Float64Array(R);
    const dyds = new Float64Array(R);
    for (let i = 0; i < R; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(R - 1, i + 1);
      const dr = ry[b * 2] - ry[a * 2];
      const dy = ry[b * 2 + 1] - ry[a * 2 + 1];
      const len = Math.hypot(dr, dy) || 1;
      drds[i] = dr / len;
      dyds[i] = dy / len;
    }
    for (let i = 0; i < R; i++) {
      const g = groups[order[i].gi];
      const rPrime = drds[i];
      const yPrime = dyds[i];
      // 两端兜底：剖面退化时按竖直圆柱处理
      let ny0 = -rPrime, nr = yPrime;
      if (Math.abs(ny0) < 1e-4 && Math.abs(nr) < 1e-4) { ny0 = 0; nr = 1; }
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const v = g[k];
        const o = v * 3;
        const x = arr[o], z = arr[o + 2];
        const r = Math.hypot(x, z);
        let nx2, nz2;
        if (r < 1e-5) {
          // 极点：法线朝上（或朝下，看剖面方向）
          nx2 = 0; nz2 = 0;
          nrm[o] = 0; nrm[o + 1] = yPrime >= 0 ? 1 : -1; nrm[o + 2] = 0;
          continue;
        }
        const cs = x / r, sn = z / r;
        // 旋转面切线为 (r', y')，外法线为 (y' cosθ, -r', y' sinθ)。
        nx2 = nr * cs;
        nz2 = nr * sn;
        const ln = Math.hypot(nx2, ny0, nz2) || 1;
        nrm[o] = nx2 / ln;
        nrm[o + 1] = ny0 / ln;
        nrm[o + 2] = nz2 / ln;
      }
    }
    na.needsUpdate = true;
  }

  /**
   * 让相邻两圈之间保持一个最小高度差。
   *
   * 【这是顶端毛刺的真正成因】
   *   果冻被拉起时，顶部几十圈会被 XPBD 挤到近似同一高度上。
   *   相邻两圈高度一重合，它们之间的四边形就压成一条线，三角形面积 ≈ 0；
   *   顶点法线由相邻三角形面积加权平均，面积为 0 的三角形贡献的是没归一化的
   *   零向量，结果法线在那一圈上乱跳 —— 渲染出来就是一圈跳动的白点 / 暗色竖纹。
   *
   *   用 NormalMaterial 验证过：毛刺在法线材质下同样存在（截图 ab_ac.png），
   *   所以它和贴图、透明、折射、花纹叠加层都无关，纯粹是几何退化。
   *
   * 【做法】只调整「圈的平均高度」，沿竖直方向把重叠的圈推开，
   *   保证相邻圈至少相差 minGap；顶点在圈内的相对高度保持不变。
   *   只动 y、不动半径 —— 这样侧影轮廓完全不变，只是把压扁的层重新撑开。
   *   每帧跑一次，配合轴对称为这三遍之后的最后一道整形。
   */
  _relaxRingHeights(gate) {
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0) || !(gate > 0.02)) return;
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
      this._ringOrder = null;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    const isBody = this._isBodyMask;
    if (!this._ringOrder) {
      const withY = [];
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sy = 0, cnt = 0;
        for (let k = 0; k < g.length; k++) {
          if (isBody && !isBody[g[k]]) continue;
          sy += data.basePos[g[k] * 3 + 1]; cnt++;
        }
        if (cnt >= 3) withY.push({ gi, y: sy / cnt });
      }
      withY.sort((a, b) => a.y - b.y);
      this._ringOrder = withY;
    }
    const order = this._ringOrder;
    const R = order.length;
    if (R < 12) return;
    // 目标间距：静止时相邻圈间距的 45%。
    // 太小起不到作用，太大会把整段撑得比物理还长（就变成「拉长」了）。
    const restGap = 4.1 / Math.max(1, R - 1);
    const minGap = restGap * 0.45;
    // 逐圈算当前平均高度与平均半径
    const ys = new Float64Array(R);
    const rs = new Float64Array(R);
    for (let i = 0; i < R; i++) {
      const g = groups[order[i].gi];
      let sy = 0, sr = 0, c = 0;
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        sy += arr[o + 1];
        sr += Math.hypot(arr[o], arr[o + 2]);
        c++;
      }
      ys[i] = c >= 3 ? sy / c : NaN;
      rs[i] = c >= 3 ? sr / c : NaN;
    }
    let any = false;
    // ---- 1. 半径必须单调收窄（越往上越细）----
    // 实测顶端 22 圈的平均半径是 0.78 → 0.059 一路收窄，但中间出现
    // 0.059 → 0.093 → 0.14 → 0.107 这样的回弹。每次「上圈比下圈粗」，
    // 侧影上就多一道环形台阶；法线在台阶处突变，渲染成那圈白点 / 暗纹。
    // 这里从尖往下一路压成单调不增，台阶被抹平成一条光滑收口曲线。
    //
    // 【第 58 轮 · 只从顶端往下扫，且必须扫到最后一圈】
    //   上一版从 R-2 扫到 0，但顶端两圈（极点与它下面一圈）的半径本来
    //   就接近 0，扫过之后仍留下 0.14 → 0.107 的「蘑菇伞」——
    //   伞沿挡住正上方的光，渲染成顶上那圈暗环。
    //   现在改为「以最顶圈为准，从顶往下不许变大」：顶端最细，
    //   往下逐步放宽，绝不会再出现伞沿。
    for (let i = R - 2; i >= 0; i--) {
      if (Number.isNaN(rs[i]) || Number.isNaN(rs[i + 1])) continue;
      // 只处理顶端 30%：下本身该有的鼓起（腰部）不能被压平
      if (ys[i] < ys[0] + (ys[R - 1] - ys[0]) * 0.7) continue;
      if (rs[i] < rs[i + 1]) { rs[i] = rs[i + 1]; any = true; }
    }
    // ---- 2. 圈与圈之间留出最小高度差 ----
    // 只往上抬、不往下压 —— 底下贴着盘子，往下压会穿盘。
    // 抬高的那部分体积由随后的 _restoreMeshVolume 统一平账。
    let prev = -Infinity;
    const ty = new Float64Array(R);
    for (let i = 0; i < R; i++) {
      if (Number.isNaN(ys[i])) { ty[i] = NaN; continue; }
      const want = prev + minGap;
      ty[i] = ys[i] < want ? want : ys[i];
      if (ty[i] - ys[i] > 1e-5) any = true;
      prev = ty[i];
    }
    if (!any) return;
    for (let i = 0; i < R; i++) {
      if (Number.isNaN(ty[i])) continue;
      const g = groups[order[i].gi];
      // 高度：只抬不压，按 gate 淡入
      const dy = (ty[i] - ys[i]) * gate;
      // 半径：按「目标半径 / 当前平均半径」等比缩放整圈
      let kR = 1;
      if (!Number.isNaN(rs[i]) && rs[i] > 1e-5) {
        kR = 1 + (rs[i] / Math.max(1e-5, (() => {
          let sr = 0, c = 0;
          for (let q = 0; q < g.length; q++) {
            if (isBody && !isBody[g[q]]) continue;
            const o = g[q] * 3;
            sr += Math.hypot(arr[o], arr[o + 2]); c++;
          }
          return c ? sr / c : 1;
        })()) - 1) * gate;
      }
      const moveY = Math.abs(dy) > 1e-6;
      const moveR = Math.abs(kR - 1) > 1e-4;
      if (!moveY && !moveR) continue;
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        if (moveY) arr[o + 1] += dy;
        if (moveR) { arr[o] *= kR; arr[o + 2] *= kR; }
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 把被揪起后的「顶端」收成一个圆头。
   *
   * 【只改半径，绝不改高度】
   *   之前试过连高度一起重排（_reshapeNeck），结果侧面撕满裂缝。
   *   原因很简单：高度一动，竖直方向那条边的两个端点就不再相邻，
   *   三角形大面积翻面。高度交给物理，这里只统一每圈的半径。
   *
   * 【为什么能消掉顶端那圈毛刺】
   *   轴对称恢复之后，每圈内部半径已经一致了；剩下的是**圈与圈之间**的错位：
   *   相邻两圈被拉到几乎同一高度，半径却一粗一细，视觉上就是一圈跳动的尖刺。
   *   把顶端若干圈的半径换成一条单调递减的曲线，粗细顺序不再由物理抖动决定，
   *   毛刺就消失了，轮廓仍是圆头。
   */
  _capApex(gate) {
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0) || !(gate > 0.02)) return;
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
      this._ringOrder = null;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    const isBody = this._isBodyMask;
    if (!this._ringOrder) {
      const withY = [];
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sy = 0, cnt = 0;
        for (let k = 0; k < g.length; k++) {
          if (isBody && !isBody[g[k]]) continue;
          sy += data.basePos[g[k] * 3 + 1]; cnt++;
        }
        if (cnt >= 3) withY.push({ gi, y: sy / cnt });
      }
      withY.sort((a, b) => a.y - b.y);
      this._ringOrder = withY;
    }
    const order = this._ringOrder;
    const R = order.length;
    if (R < 12) return;
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < n; v++) {
      if (isBody && !isBody[v]) continue;
      const y = arr[v * 3 + 1];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = hi - lo;
    if (!(span > 1e-4)) return;
    // 只处理顶端 12% 高度
    const yStart = lo + span * 0.88;
    // 逐圈算出当前平均半径与平均高度
    const rings = [];
    for (let i = 0; i < R; i++) {
      const g = groups[order[i].gi];
      let sy = 0, sr = 0, c = 0;
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        sy += arr[o + 1];
        sr += Math.hypot(arr[o], arr[o + 2]);
        c++;
      }
      if (c < 3) continue;
      rings.push({ gi: order[i].gi, y: sy / c, r: sr / c });
    }
    if (rings.length < 6) return;
    // 找出顶端带里要重排的那一段
    let i0 = -1;
    for (let i = 0; i < rings.length; i++) {
      if (rings[i].y >= yStart) { i0 = i; break; }
    }
    if (i0 < 0 || i0 >= rings.length - 2) return;
    const R0 = rings[i0].r;             // 带子起点处的半径（与下方连续）
    const cnt = rings.length - i0;
    for (let j = 0; j < cnt; j++) {
      const ring = rings[i0 + j];
      const s = (j + 1) / cnt;          // 0..1，1 = 最顶
      // 圆头曲线：s=0 处仍等于 R0，s→1 时收到 R0 的 12%（留一点，不要塌成点）
      const rad = R0 * (1 - 0.88 * Math.pow(s, 1.35));
      const g = groups[ring.gi];
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        const x0 = arr[o], z0 = arr[o + 2];
        const r0 = Math.hypot(x0, z0);
        if (r0 < 1e-6) continue;
        const k2 = 1 + (rad / r0 - 1) * gate;
        arr[o] = x0 * k2;
        arr[o + 2] = z0 * k2;
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 把被揪起的「脖子」重建成一条光滑的水滴锥。
   *
   * 【为什么必须整段重建，而不是修补】
   *   前面的棱、毛刺、烛芯，本质都是同一个原因：车削本体在竖直方向上
   *   有 129 圈环，被物理拉长时这些环会互相挤压、挤到同一高度上。
   *   一旦两圈环的高度重合，它们之间的三角形面积变成 0，
   *   法线算不出来（归一化失败）→ 渲染成一片白色碎纹。
   *   这不是「打磨一下」能解决的，是拓扑被压扁了。
   *
   * 【做法】以环为单位重新排布：
   *   1. 把脖子起点以上的环按「建模顺序」重新均匀分配到 [yNeck, yApex]，
   *      每圈高度不再由物理决定 —— 保证相邻环永远有明确的间距，不会塌成零面积；
   *   2. 每一圈的半径按同一条解析曲线收缩：g(s) = (1 - s^1.7)^0.5，
   *      s=0 处等于本体半径（与下半身接缝连续），s=1 处收到 0（尖点）。
   *      这条曲线的形状就是参考图的水滴：中段饱满、越靠尖收得越快。
   *
   *   它是「形状约束」而不是物理：只在单点揪起、且确实拉长了的时候生效，
   *   松手后立刻退出，物理状态完全不动（只改渲染顶点）。
   */
  _reshapeNeck(gate) {
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0) || !(gate > 0.02)) return;
    // 只重建本体顶点
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
      this._ringOrder = null;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    // 按建模高度给环排序（车削是从下往上生成的）
    if (!this._ringOrder) {
      const isBody = this._isBodyMask;
      const withY = [];
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sy = 0, cnt = 0;
        for (let k = 0; k < g.length; k++) {
          if (isBody && !isBody[g[k]]) continue;
          sy += data.basePos[g[k] * 3 + 1]; cnt++;
        }
        if (cnt >= 3) withY.push({ gi, y: sy / cnt });
      }
      withY.sort((a, b) => a.y - b.y);
      this._ringOrder = withY;
    }
    const order = this._ringOrder;
    const R = order.length;
    if (R < 8) return;
    // 当前整体高度范围
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < n; v++) {
      const y = arr[v * 3 + 1];
      if (y < lo) lo = y;
      if (y > hi) hi = y;
    }
    const span = hi - lo;
    if (!(span > 1e-4)) return;
    // 脖子从整体高度的 62% 开始重建（下半身保持物理给出的轮廓）。
    // 阈值不能再低：低到 50% 以下会把鼓起的中段也压成锥，看着像圆锥体。
    const yNeck = lo + span * 0.62;
    const yApex = hi;
    // 找第一个在脖子起点之上的环
    let i0 = R - 1;
    for (let i = 0; i < R; i++) {
      const g = groups[order[i].gi];
      let sy = 0, cnt = 0;
      const isBody = this._isBodyMask;
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        sy += arr[g[k] * 3 + 1]; cnt++;
      }
      if (cnt < 3) continue;
      if (sy / cnt > yNeck) { i0 = i; break; }
    }
    if (i0 >= R - 1) return;
    // 接缝处沿用物理给出的半径，保证和下半身连续
    const seamG = groups[order[i0].gi];
    let sr = 0, sc = 0;
    const isBody = this._isBodyMask;
    for (let k = 0; k < seamG.length; k++) {
      if (isBody && !isBody[seamG[k]]) continue;
      const o = seamG[k] * 3;
      sr += Math.hypot(arr[o], arr[o + 2]); sc++;
    }
    const R0 = sc > 0 ? sr / sc : 1;
    const nAbove = R - i0;                 // 参与重建的环数
    for (let i = i0; i < R; i++) {
      const g = groups[order[i].gi];
      const s = (i - i0 + 1) / nAbove;     // 0..1，1 = 最顶
      // 环高度：均匀铺开，杜绝两圈塌在同一高度（零面积三角形的来源）
      const ty = yNeck + (yApex - yNeck) * Math.pow(s, 1.15);
      // 半径：水滴曲线。指数 1.7 让中段保持饱满、靠近尖端才急速收口。
      // 最后留一个半径下限（R0 的 8%）：真正把半径收到 0 会让最顶上几十个
      // 顶点挤成同一个点，它们之间的三角形全部退化成零面积 ——
      // 法线算不出来，渲染上就是顶端散布的白色碎纹（截图 nrm9c.png）。
      // 留一个小圆台，视觉上仍是尖的，但网格是健康的。
      const rad = Math.max(R0 * 0.08, R0 * Math.pow(Math.max(0, 1 - Math.pow(s, 1.7)), 0.5));
      for (let k = 0; k < g.length; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        const x0 = arr[o], z0 = arr[o + 2];
        const r0 = Math.hypot(x0, z0);
        // 顶点在环上的角度保持不变（只改半径），侧影就永远是光滑旋转面
        const sc2 = r0 > 1e-6 ? 1 / r0 : 0;
        const nx = x0 * sc2 * rad, nz = z0 * sc2 * rad;
        arr[o] = x0 + (nx - x0) * gate;
        arr[o + 1] = arr[o + 1] + (ty - arr[o + 1]) * gate;
        arr[o + 2] = z0 + (nz - z0) * gate;
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 按建模位置把顶点分成「同高度的圈」。
   *
   * 【第 58 轮 · 为什么不能用「按固定步长量化高度」】
   *   本体是车削体，竖直方向 127 圈，圈间距 4.1/127 ≈ 0.0323。
   *   曾经用 Q=1e-3 量化：细过圈间距，同一圈被浮点误差劈成 6 段（实测 784 组）。
   *   改成 Q=0.008 又过粗：一圈 0.0323 跨 4 个桶，相邻两圈会落进同一个桶（实测 262 组）。
   *   两种都会把「不同半径的点」当成一圈去取平均，侧面直接被撕出裂缝
   *   —— 法线渲染出来是一片乱彩色（截图 nrm8c.png）。
   *
   *   正确做法是**按实际间隙聚类**：把本体顶点的 y 排序，相邻两点差值
   *   远大于典型间距的地方就是圈与圈的分界。这样不依赖任何魔法数字。
   */
  _buildRingGroups(basePos, n, isBody) {
    // 【第 58 轮 · 为什么不能靠「间隙」聚类】
    //   实测：本体 16553 个顶点、只有 129 个不同高度，但圈间距并不均匀 ——
    //   最小 0.0005、中位 0.0124、最大 0.0776（车削剖面在收口处采样更密）。
    //   拿任何「中位数 × 系数」当分界阈值，都会把密的地方并圈、把疏的地方拆圈，
    //   分组一变，同一圈里就混进不同半径的顶点，取平均后侧面直接撕开
    //   （实测 127 圈被并成 50~56 组，法线渲染是一片乱彩色）。
    //
    //   这里改回「同高即同圈」，但先把本体掩码应用上：
    //   以前不分掩码，5660 个耳朵顶点散落在各种高度上，把圈数撑成 784，
    //   那才是分组碎掉的真正原因。
    //   容差 2e-4：远小于最小圈距 5e-4，同一圈内的浮点噪声（<1e-5）也能收进来。
    const Q = 2e-4;
    const map = new Map();
    for (let v = 0; v < n; v++) {
      if (isBody && !isBody[v]) continue;
      const key = Math.round(basePos[v * 3 + 1] / Q);
      let g = map.get(key);
      if (!g) { g = []; map.set(key, g); }
      g.push(v);
    }
    // 只保留点数 ≥ 4 的圈（极点那种只有几个点的组，抹平会出问题）
    const out = [];
    map.forEach((g) => {
      if (g.length >= 4) out.push(g);
    });
    return out;
  }

  /** 由索引缓冲建「一环邻居」表：每个顶点连到同一圈上紧邻的两个顶点 */
  _buildRingAdjacency(geo, n) {
    const idx = geo.index ? geo.index.array : null;
    if (!idx) return null;
    const adj = new Array(n);
    for (let i = 0; i < n; i++) adj[i] = [];
    // 只收「同一高度附近」的边：车削网格的纵向边跨度大，横向边跨度小，
    // 用「两端点的 y 差 < 半径×0.08」把纵向边滤掉，只留下同圈的连接。
    const pos = geo.attributes.position.array;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const pairs = [[a, b], [b, c], [c, a]];
      for (let k = 0; k < 3; k++) {
        const p = pairs[k][0], q = pairs[k][1];
        const dy = Math.abs(pos[p * 3 + 1] - pos[q * 3 + 1]);
        const dp = Math.hypot(pos[p * 3] - pos[q * 3], pos[p * 3 + 2] - pos[q * 3 + 2]);
        if (dy > 0.30 || dp > 0.30) continue;
        adj[p].push(q);
        adj[q].push(p);
      }
    }
    return adj;
  }

  /**
   * 把本体网格的体积缩回「静止时的体积」。
   *
   * 【用途】只看 `_writeMeshes` 里摇盘那一支：急晃时圈与圈被挤到一起，
   * 每个三角形的面积缩到原先的几十分之一，`computeVertexNormals()`
   * 用户对这块果冻的第一条硬约束是：
   * 「揉皱的锡纸」那种大片硬折面（截图 shk9_08_fast.png 白色下段）。
   * 位置本身没有这么碎（实测同圈半径离散度只从 0.123 涨到 0.139~0.190），
   *   ✅ 正确：保持体积守恒，形变只是挤压位移，总体积不变
   *
   * 【为什么不用解析法线】`_smoothLatheNormals()` 能治噪，但摇晃时剖面在
   * 和「漏气瘪掉」是同一个错误的两面。
   * 和「漏气瘪掉」是同一个错误的两面。
   *
   * @param {number} strength 0~1，每次迭代朝邻域均值移动的比例
   * @param {number} passes   迭代遍数
   */
  _blurNormals(strength, passes) {
    const data = this._bodyData;
    if (!data) return;
    const geo = data.mesh.geometry;
    const nAttr = geo.attributes.normal;
    if (!nAttr) return;
    const n = data.count || nAttr.count;
    if (!(n > 0)) return;
    // 全向邻接（横向 + 纵向都要），只在几何重建时重建一次
    if (!this._normalAdj || this._normalAdjCount !== n) {
      this._normalAdj = this._buildFullAdjacency(geo, n);
      this._normalAdjCount = n;
    }
    const adj = this._normalAdj;
    if (!adj) return;
    const na = nAttr.array;
    if (!this._blurTmpN || this._blurTmpN.length < n * 3) this._blurTmpN = new Float32Array(n * 3);
    const tmp = this._blurTmpN;
    for (let it = 0; it < passes; it++) {
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const nb = adj[v];
        const len = nb ? nb.length : 0;
        if (len < 3) { tmp[o] = na[o]; tmp[o + 1] = na[o + 1]; tmp[o + 2] = na[o + 2]; continue; }
        let ax = 0, ay = 0, az = 0;
        for (let k = 0; k < len; k++) {
          const j = nb[k] * 3;
          ax += na[j]; ay += na[j + 1]; az += na[j + 2];
        }
        ax /= len; ay /= len; az /= len;
        let nx = na[o] + (ax - na[o]) * strength;
        let ny = na[o + 1] + (ay - na[o + 1]) * strength;
        let nz = na[o + 2] + (az - na[o + 2]) * strength;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        tmp[o] = nx / l; tmp[o + 1] = ny / l; tmp[o + 2] = nz / l;
      }
      for (let i = 0; i < n * 3; i++) na[i] = tmp[i];
    }
    nAttr.needsUpdate = true;
  }

  /**
   * 单点揪起的「形变传播范围」限制（第 71 轮）。
   *
   *   果冻被拉起时，顶部几十圈会被 XPBD 挤到近似同一高度上。
   * 这一步只决定「哪一段的形变会被画出来」：
   *   以抓点为球心算每个顶点到抓点的距离 r，
   *   权重 w = 0.5·(1+cos(π·r/rOut))，r ≥ rOut 时 w = 0 直接写回静止轮廓。
   *   于是屏幕上只剩抓点周围一个**圆头凸起**，其余部分保持原本的球形。
   * 位移再夹一个上限（0.32R）：没有它，抓点会被拉成一根两倍身高的细针。
   *
   * 影响半径：area → 0.45R、single → 0.38R（`_localPullOut` 可覆盖）。
   *
   * 只作用于本体（不含耳朵、脸、装饰），拖拽期间（area / single 两档）都生效，
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   */
  _limitLocalPull() {
    if (!this.isDragging) return;
    if (this._localPullOff) return;
    const anchor = this.grabLocal;
    if (!anchor) return;
    const single = this.grabMode === 'single';
    const R = this.bodyRadius || 3.2;
    // 【第 71 轮 · 从「台阶 + 帽子」改成余弦钟形。
    //   第一版是「rIn 以内原样、rIn→rOut 用 smoothstep 收敛到 0」：
    //   rIn 那一小片内部位移完全相同，等于把一小段**圆柱**整根抬起来，
    //   顶面平、侧面直，渲染出来是插在圆球上的一根针（sheet_t49.png 左/右）。
    //   用户要的是「一小块凸起、自然下垂」，所以改成单峰余弦：
    //   中心权重 1，向外一路平滑降到 0，凸起天生是圆头，没有平台也没有折边。
    // 【第 77 轮 · 单点揪起的位移上限从 0.32R 抬到 0.95R】
    //   0.32R 是这一版「顶端被削成一根针」的直接原因：余弦窗本身已经让
    //   离抓点远的顶点少动，再叠一个 0.32R 的硬上限，整段脖子被压成一截
    //   **等高的圆柱**——顶面平、侧面直，渲染出来就是插在圆球上的一根针。
    //   实测（probe_cap2.js，抬 3.6）：上限 0.32R 时本体高 3.90 / 宽 5.45（h/w 0.72），
    //   去掉上限后高 5.19 / 宽 5.04（h/w 1.03），轮廓从「钟罩 + 针」变成连续水滴。
    //   所以这里只把上限放到 0.95R（防极端拉扯时的失控），余弦窗仍然是形状的主因。
    //
    //   【第 79 轮 · 单点档整体关掉这一步，因为它是「针」的另一半根因】
    //   余弦窗 rOut = 0.38R 只让抓点周围一小片动，其余全部写回静止轮廓 ——
    //   而参考图要的是一颗**整块离盘、被顶端勾住的水滴**（H/W = 1.14）。
    //   无头实测同一帧对比（probe_lo.js，抬 3.6、松手前）：
    //     · 开启：H=4.02 W=4.30 h/w=0.936，剖面
    //       [0.09,0.11,0.16,0.20,0.28,0.37,0.57,0.68,0.76,0.82,0.86,0.89,0.92,0.94,0.95,1.00]
    //       —— 下半段被削平、顶部一段 0.09 的细针，正是用户看到的「生硬单点凸起」；
    //     · 关闭：H=4.14 W=3.61 h/w=1.145，剖面
    //       [0.22,0.39,0.54,0.69,0.81,0.89,0.94,0.99,1.00,1.00,0.99,0.98,0.95,0.90,0.85,0.72]
    //       —— 连续圆润收口，最胖在 50%~55%，和参考图 70c65... 量到的 1.136 / 55%~62% 吻合。
    //   所以 single 档默认 `localOff = true`（走 `_localPullOut` / `_localPullMax` 做极端保护），
    //   area 档（拖一整片）仍然照旧。调试可置 `_localPullOnSingle` 打开旧行为。
    //   所以 single 档从第 84 轮起**重新打开**这一步，但用更小的窗口：
    //   用户要的是「只有被点中的那一小片动，其余原样」，窗口就必须比 area 更窄。
    //   调试想退回第 79 轮的「整颗水滴」可置 `_localPullOffSingle = true`。
    // 【第 85 轮 · 单点档的窗口按「小凸起尖」重设】
    //   第 84 轮默认 0.30R / 0.55R 的窗口实测（probe single 260px）：顶面被抬起 1.0，
    //   渲染成一根带尖的发亮锥体（截图 single_pull260_zoom.png），
    //   后来放到 0.40R / 0.30R 仍然是一顶「帐篷」（宽底 + 尖顶）。
    //   用户要的是「小尖刺 / 小凸起尖」：底座只有抓点附近一两圈，
    //   所以窗口收回 0.26R、位移上限收到 0.24R —— 实测这组下
    //   远离抓点 662 个点位移为 0，侧影宽 6.90 完全不变，尖端抬起 0.62，
    //   配合包根平滑后是一个干净的小锥，不再是一顶帐篷。
    if (single && this._localPullOffSingle) return;
    const rOutA = R * (this._localPullOut == null ? (single ? 0.26 : 0.45) : this._localPullOut);
    const maxDisp = R * (this._localPullMax == null ? (single ? 0.24 : 0.32) : this._localPullMax);
    const invOut = 1 / Math.max(1e-4, rOutA);
    for (let p = 0; p < this.physicsData.length; p++) {
      const data = this.physicsData[p];
      if (data.isFace || data.isDeco) continue;
      const attr = data.mesh.geometry.attributes.position;
      const arr = attr.array;
      const base = data.basePos;
      const n = data.count;
      if (!n || !base) continue;
      let dirty = false;
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        let dx = arr[o] - base[o];
        let dy = arr[o + 1] - base[o + 1];
        let dz = arr[o + 2] - base[o + 2];
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const ax = base[o] - anchor.x, ay = base[o + 1] - anchor.y, az = base[o + 2] - anchor.z;
        const r = Math.sqrt(ax * ax + ay * ay + az * az);
        let w;
        if (r >= rOutA) w = 0;
        else {
          // 单峰钟形：0.5·(1+cos(π·r/rOutA))。中心 1、边缘 0 且两边导数为 0。
    // 在那里重复积分等于把角速度翻倍、阻尼也吃两遍，果冻会转得又快又飘。
          w = (1 + Math.cos(Math.PI * r * invOut)) * 0.5;
        }
        if (w <= 0) {
          arr[o] = base[o]; arr[o + 1] = base[o + 1]; arr[o + 2] = base[o + 2];
          dirty = true;
          continue;
        }
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const cap = len > maxDisp ? maxDisp / len : 1;
        const k = w * cap;
        arr[o] = base[o] + dx * k;
        arr[o + 1] = base[o + 1] + dy * k;
        arr[o + 2] = base[o + 2] + dz * k;
        dirty = true;
      }
      if (dirty) attr.needsUpdate = true;
    }
  }

  /**
   * 单点揪起时的**局部**位移平滑（第 71 轮）。
   *
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   * 在凸起表面留下的碎褶；**它不碰圈的形状** ——这正是和
   * `_enforceAxisymmetry` 的区别：那个会把一圈抹成同心圆（整颗变水滴），
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   *
   * 揉完再把焊接组（车削首尾那一列重合顶点）重新对齐一次，
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   */
  /**
   * 单点揪起时把「脖子」顶部理顺（第 77 轮）。
   *
   * 【为什么需要它】
   *   位移上限放开之后，脖子能真的拉长了，但顶端那一簇顶点是车削的极点：
   *   建模时 128 个顶点叠在同一个位置，被物理拉散后各自跑到不同高度，
   *   渲染出来就是一根白色的「烛芯」插在水滴尖上（cp2_02 那张截图）。
   *   单点揪起时又刻意不做全圈轴对称（做了会变钟罩），所以这一簇没人管。
   *
   * 【做法】只处理建模位置高于 62% 的圈：把这些圈的圆心/高度收敛到各自圈均值，
   *   越靠顶权重越大。半径不动 —— 侧影轮廓完全留给物理求解器，
   *   所以不会把水滴重新抹成钟罩。只改渲染顶点，不影响手感。
   */
  _tidyNeckTip(strength) {
    if (this._tidyNeckOff) return;
    const data = this._bodyData;
    if (!data) return;
    const attr = data.mesh.geometry.attributes.position;
    const arr = attr.array;
    const n = data.count || (arr.length / 3);
    if (!(n > 0)) return;
    if (!this._ringGroups || this._ringGroupsCount !== n) {
      this._isBodyMask = data.isBodyMask || null;
      this._ringGroups = this._buildRingGroups(data.basePos, n, this._isBodyMask);
      this._ringGroupsCount = n;
    }
    const groups = this._ringGroups;
    if (!groups || !groups.length) return;
    const isBody = this._isBodyMask;
    const base = data.basePos;
    let bLo = Infinity, bHi = -Infinity;
    for (let v = 0; v < n; v++) {
      if (isBody && !isBody[v]) continue;
      const y = base[v * 3 + 1];
      if (y < bLo) bLo = y;
      if (y > bHi) bHi = y;
    }
    const span = bHi - bLo;
    if (!(span > 1e-4)) return;
    const cut = bLo + span * 0.62;
    const R = this.bodyRadius || 3.2;
    for (let gi = 0; gi < groups.length; gi++) {
      const g = groups[gi];
      const m = g.length;
      if (m < 3) continue;
      let cnt = 0, sy = 0, sx = 0, sz = 0, sby = 0, sbr = 0;
      for (let k = 0; k < m; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        sy += arr[o + 1]; sx += arr[o]; sz += arr[o + 2];
        sby += base[o + 1];
        sbr += Math.hypot(base[o], base[o + 2]);
        cnt++;
      }
      if (cnt < 3) continue;
      const bY = sby / cnt;
      if (bY < cut) continue;
      let w = (bY - cut) / Math.max(1e-4, bHi - cut);
      if (w > 1) w = 1;
      const t = strength * w;
      const mY = sy / cnt, mX = sx / cnt, mZ = sz / cnt;
      // 细圈（建模半径 < 0.42R）把圆心也收拢；粗圈只理高度，免得把侧影抹平
      const narrow = (sbr / cnt) < R * 0.42;
      for (let k = 0; k < m; k++) {
        if (isBody && !isBody[g[k]]) continue;
        const o = g[k] * 3;
        if (narrow) {
          arr[o] += (mX - arr[o]) * t * 0.9;
          arr[o + 2] += (mZ - arr[o + 2]) * t * 0.9;
        }
        arr[o + 1] += (mY - arr[o + 1]) * t * 0.75;
      }
    }
    attr.needsUpdate = true;
  }

  _blurMeshLocal(strength, passes) {
    const data = this._bodyData;
    if (!data) return;
    const geo = data.mesh.geometry;
    const attr = geo.attributes.position;
    const n = data.count || attr.count;
    if (!(n > 0)) return;
    if (!this._normalAdj || this._normalAdjCount !== n) {
      this._normalAdj = this._buildFullAdjacency(geo, n);
      this._normalAdjCount = n;
    }
    const adj = this._normalAdj;
    if (!adj) return;
    const arr = attr.array;
    if (!this._blurTmpP || this._blurTmpP.length < n * 3) this._blurTmpP = new Float32Array(n * 3);
    const tmp = this._blurTmpP;
    for (let it = 0; it < passes; it++) {
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const nb = adj[v];
        const len = nb ? nb.length : 0;
        if (len < 3) { tmp[o] = arr[o]; tmp[o + 1] = arr[o + 1]; tmp[o + 2] = arr[o + 2]; continue; }
        let ax = 0, ay = 0, az = 0;
        for (let k = 0; k < len; k++) {
          const j = nb[k] * 3;
          ax += arr[j]; ay += arr[j + 1]; az += arr[j + 2];
        }
        ax /= len; ay /= len; az /= len;
        tmp[o] = arr[o] + (ax - arr[o]) * strength;
        tmp[o + 1] = arr[o + 1] + (ay - arr[o + 1]) * strength;
        tmp[o + 2] = arr[o + 2] + (az - arr[o + 2]) * strength;
      }
      for (let i = 0; i < n * 3; i++) arr[i] = tmp[i];
    }
    const groups = data.weldGroups;
    if (groups && groups.length) {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < g.length; k++) { const j = g[k] * 3; sx += arr[j]; sy += arr[j + 1]; sz += arr[j + 2]; }
        sx /= g.length; sy /= g.length; sz /= g.length;
        for (let k = 0; k < g.length; k++) { const j = g[k] * 3; arr[j] = sx; arr[j + 1] = sy; arr[j + 2] = sz; }
      }
    }
    attr.needsUpdate = true;
  }

  /**
   * 只在抓点周围一小片做拉普拉斯平滑（第 85 轮）。
   *
   * `_blurMeshLocal` 是整颗网的平滑，拖拽一开始已经跑过两遍；
   * 这里补的是「被余弦窗口拉高之后才出现」的包根折角：
   * 窗口边缘落在粗网格的一两圈里，表面在那个位置有一个坡度突变，
   * 光照下是一圈暗带。只在 rMax 以内平滑，窗口外不动，侧影不受影响。
   *
   * @param {number} strength 0~1
   * @param {number} passes   迭代遍数
   * @param {number} rMax     平滑半径（身体局部单位，到抓点的距离）
   */
  _smoothBumpRegion(strength, passes, rMax) {
    const data = this._bodyData;
    const anchor = this.grabLocal;
    if (!data || !data.mesh || !anchor) return;
    const geo = data.mesh.geometry;
    const attr = geo.attributes.position;
    const arr = attr.array;
    const n = data.count || attr.count;
    if (!(n > 0)) return;
    if (!this._normalAdj || this._normalAdjCount !== n) {
      this._normalAdj = this._buildFullAdjacency(geo, n);
      this._normalAdjCount = n;
    }
    const adj = this._normalAdj;
    if (!adj) return;
    const base = data.basePos;
    if (!base) return;
    if (!this._bumpMask || this._bumpMaskCount !== n || this._bumpMaskBase !== base ||
        this._bumpMaskR !== rMax || this._bumpAnchorX !== anchor.x ||
        this._bumpAnchorY !== anchor.y || this._bumpAnchorZ !== anchor.z) {
      const mask = new Float32Array(n);
      const k = 1 / Math.max(1e-4, rMax);
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const dx = base[o] - anchor.x, dy = base[o + 1] - anchor.y, dz = base[o + 2] - anchor.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        // 余弦钟形：抓点处权重 1，到 rMax 平滑降到 0 —— 平滑不会在窗口边缘留台阶
        mask[v] = d >= rMax ? 0 : 0.5 * (1 + Math.cos(Math.PI * d * k));
      }
      this._bumpMask = mask;
      this._bumpMaskCount = n;
      this._bumpMaskR = rMax;
      this._bumpMaskBase = base;
      this._bumpAnchorX = anchor.x;
      this._bumpAnchorY = anchor.y;
      this._bumpAnchorZ = anchor.z;
    }
    const mask = this._bumpMask;
    for (let it = 0; it < passes; it++) {
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        const m = mask[v];
        if (m < 0.01) continue;
        const nb = adj[v];
        const len = nb ? nb.length : 0;
        if (len < 3) continue;
        let ax = 0, ay = 0, az = 0;
        for (let k = 0; k < len; k++) {
          const j = nb[k] * 3;
          ax += arr[j]; ay += arr[j + 1]; az += arr[j + 2];
        }
        ax /= len; ay /= len; az /= len;
        const s = strength * m;
        arr[o] += (ax - arr[o]) * s;
        arr[o + 1] += (ay - arr[o + 1]) * s;
        arr[o + 2] += (az - arr[o + 2]) * s;
      }
    }
    // 车削接缝：同一位置的两列顶点会因为各自邻居不同而错开，
    // 平滑完再按焊接组取平均，接缝上就不会出现一道细缝。
    const groups = data.weldGroups;
    if (groups && groups.length) {
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (let k = 0; k < g.length; k++) {
          if (!mask[g[k]]) continue;
          const j = g[k] * 3; sx += arr[j]; sy += arr[j + 1]; sz += arr[j + 2]; cnt++;
        }
        if (cnt < 2) continue;
        sx /= cnt; sy /= cnt; sz /= cnt;
        for (let k = 0; k < g.length; k++) {
          if (!mask[g[k]]) continue;
          const j = g[k] * 3;
          arr[j] = sx; arr[j + 1] = sy; arr[j + 2] = sz;
        }
      }
    }
    attr.needsUpdate = true;
  }

  /** 由索引缓冲建「全向一环邻居」表（横向、纵向边都要，供法线平滑用） */
  _buildFullAdjacency(geo, n) {
    const idx = geo.index ? geo.index.array : null;
    if (!idx) return null;
    const adj = new Array(n);
    for (let i = 0; i < n; i++) adj[i] = [];
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      adj[a].push(b, c);
      adj[b].push(a, c);
      adj[c].push(a, b);
    }
    return adj;
  }

  /**
   * 把渲染顶点夹回「盘沿限位」以内（第 82 轮）。
   *
   * 【为什么要单独加这一道】
   * 求解器已经把节点挡在 `plateRadius - plateRim` 以内了（实测大摇时节点径向
   * 3.84，限位 3.74），可是**画出来的果冻**能到 5.42 —— 也就是屏幕上看到
   * 「果冻盖过盘沿、像要掉出去」根本不是物理穿透，而是渲染阶段的塑形把它撑出去的：
   * 实测逐步打点（probe_stages.js，大摇 amp=1.20 / 2.2Hz 的一帧）：
   *   写回后 4.42 → 耳朵刚体 3.97 → 轴对称三遍 4.04~4.08 → 圈距松弛 4.08
   *   → 体积平账 4.11。每一步都在「按整圈的均值把顶点往外推」，
   *   单看都不多（0.03~0.07），但一帧叠十几步，就有了 0.9 的溢出。
   *   而且这一步是纯渲染的：它不会注入速度，却会实打实地违反用户的
   *   「果冻不能直接穿出盘子边缘」。
   *
   * 【做法】只缩半径、不动高度（和 `_restoreMeshVolume(true)` 同一个道理），
   * 逐顶点判断：超出限位的按 `limit / rr` 拉回圆周上，本来就够不着的不动。
   * 用余弦软收口（离限位还剩 12% 时开始压），避免在盘沿内侧压出一圈硬折痕。
   *
   * 注：耳朵（isBodyMask=0）不参与，它是装饰件，跟着本体走、本来就在盘沿内。
   */
  // 第 85 轮 · 拖拽期间的网格钳位一律关掉（详见上方注释）。
  _clampMeshToPlate() {
    if (this._noPlateClamp) return; // 调试开关：关掉后可以对比「有钳位 / 无钳位」的静置轮廓
    // 【第 85 轮 · 拖拽期间不夹】
    //   这道钳位的本意是「盘沿挡住果冻，越沿的那部分被压回来」。但拖拽时整块
    //   本来就会离开盘心（实测单点往上揪，光标走过屏幕，整块沿 z 退了 1.28 个单位），
    //   此时盘心在局部坐标里偏出 1.6 —— 离盘心最远的壳顶点半径 = 3.45+1.6 = 5.05，
    //   远大于限位 3.74，于是整圈壳被当成「越沿」每帧按 1.2~1.4 个单位往盘心拉。
    //   实测远离抓点的 4500 个顶点每帧被改写（groupY 每帧重算）。
    //   拖拽的形状由求解器 + `_limitLocalPull` 负责，这里不再插手。
    if (this.isDragging) return;
    const p = this._lastParams;
    // 【第 85 轮 · 只夹「真的越界」的顶点，不再逐帧塑性】
    //   以前这一步对每个顶点都按 rr 算一次软收口，即使 rr 已经在限位内，
    //   也会因为 pcx/pcz 是本体的当前偏移而把整块往里外「归一化」——
    const lim = p && p.plateRadius > 0 ? (p.plateRadius - (p.plateRim || 0)) : 0;
    if (!(lim > 1e-6)) return;
    if (!(p.plateContain === true)) return;
    const pcx = p.plateCX || 0, pcz = p.plateCZ || 0;
    const planeY = p.plateY;
    // 【软收口窗口必须窄】第一版取 lim*0.88 = 3.29，而静置时最宽处的半径是 3.45 ——
    // 于是静置状态下这道钳位就在压侧壁，把本来略呈椭圆的侧影抹成标准圆，
    // 同时逐圈压出等距的横向条带（zoom_lower.png：本体下半段出现一圈圈横纹）。
    // 现在只在「离盘沿还剩 3%」的薄层里起作用（3.63~3.74），
    // 静置轮廓（3.45）完全不碰，越沿的那部分照样被压回来。
    const softFrom = lim * 0.97;
    const body = this._bodyData;
    if (!body || !body.mesh) return;
    const attr = body.mesh.geometry.attributes.position;
    const arr = attr.array;
    const base = body.basePos;
    const group = this.group;
    const mask = body.isBodyMask;
    const n = body.count || (arr.length / 3);
    // 只处理贴着盘面的那一段（盘面以上 0.5R 以内）。
    //   越沿只发生在底盘外圈；把整颗都按盘心半径夹，等盘心一偏就会挤到上半身。
    const R = this.bodyRadius || 3.2;
    const bandTop = (planeY != null && Number.isFinite(planeY)) ? planeY + R * 0.5 : Infinity;
    let dirty = false;
    for (let v = 0; v < n; v++) {
      if (mask && mask[v] < 0.5) continue;
      const o = v * 3;
      const dx = arr[o] - pcx;
      const dz = arr[o + 2] - pcz;
      const rr = Math.sqrt(dx * dx + dz * dz);
      // 越沿的顶点只可能出现在「建模时就在盘沿附近」的圈上（底盘外圈）。
      //   用建模半径先筛一遍，壳腰/顶部的顶点不管当前走到哪都不参与。
      const bx = base[o] - 0, bz = base[o + 2] - 0;
      const br = Math.sqrt(bx * bx + bz * bz);
      if (br > softFrom && br > 1e-6 && arr[o + 1] <= bandTop && rr > softFrom) {
        // t: softFrom → lim 之间 0→1；超过 lim 之后恒为 1
        const t = Math.min(1, (rr - softFrom) / Math.max(1e-6, lim - softFrom));
        // 余弦软收口：靠近限位时压得多，刚开始压时几乎不动
        const w = 0.5 - 0.5 * Math.cos(Math.PI * t);
        const target = rr - (rr - Math.min(rr, lim)) * w;
        const k = target / rr;
        arr[o] = pcx + dx * k;
        arr[o + 2] = pcz + dz * k;
        dirty = true;
      }
      // 竖直：只在「真的插进盘面以下」时托上来。
      // 不给软收口带宽：静置时底部本来就贴着盘面（实测 -2.05 vs 盘面 -2.04），
      // 一加带宽就会把整块扁平的底盘整体抬高（实测抬高 0.33，果冻看着浮在盘子上）。
      // 盘面以下没有「软过渡」这一说 —— 那里是陶瓷，看见就是穿模。
      if (planeY != null && Number.isFinite(planeY) && arr[o + 1] < planeY) {
        arr[o + 1] = planeY;
        dirty = true;
      }
    }
    if (dirty) attr.needsUpdate = true;
  }

  /**
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   *
   * 【第 58 轮 · 为什么需要这一步】
   * 用户对这块果冻的第一条硬约束是：
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   *   ❌ 禁止：拖动 / 摇晃时整体像漏气气球直接瘪掉、塌成薄片
   *
   * XPBD 求解器本身是守恒的（实测揪起全程四面体体积 92.72 → 92.70），
   * 但渲染阶段有两步会改写顶点：`_applyNeckFill()` 把瘦的地方往外撑。
   * 撑完网格体积会多出 10% 左右 —— 手感上就是「越拉越鼓、松手缩回去」，
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   *
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   * 只改渲染顶点，不动求解器状态，所以不会注入任何速度、不影响手感。
   */
  _restoreMeshVolume(radialOnly) {
    const body = this._bodyData;
    if (!body) return;
    if (!(this._restMeshVol > 1e-6)) return;
    const vol = this._meshVolume(body);
    if (!(vol > 1e-6)) return;
    const ratio = this._restMeshVol / vol;
    // 【第 58 轮】容差 3% → 0.8%。
    // 3% 的容差本意是「避免每帧反复横跳」，但收口带来的涨幅正好是 2.1% ——
    // 落在容差里，等于完全没平账。0.8% 既能真的把账平掉，
    // 又比 3% 更不容易抖（因为每帧只改 0.8% 的缩量，视觉上察觉不到）。
    if (Math.abs(ratio - 1) < 0.008) return;
    const arr = body.mesh.geometry.attributes.position.array;
    const n = body.count;
    let cx = 0, cy = 0, cz = 0;
    for (let v = 0; v < n; v++) { cx += arr[v * 3]; cy += arr[v * 3 + 1]; cz += arr[v * 3 + 2]; }
    cx /= n; cy /= n; cz /= n;
    if (radialOnly) {
      // 【第 59 轮 · 揪起时要「只缩半径、不缩高度」】
      //   各向等比缩（cbrt）会把上一步刚收窄的盘底又等比放大回去，剖面比例
    // 在那里重复积分等于把角速度翻倍、阻尼也吃两遍，果冻会转得又快又飘。
      //   底→顶 10 带仍是 2.92,2.73,2.61,2.41,...，最胖还在盘底，
      //   屏幕上就是「水桶 / 兜帽」而不是参考图的水滴。
      //   只缩半径（体积 ∝ 半径²）恰好保住剖面**比例**：形状是参考图的
    // 在那里重复积分等于把角速度翻倍、阻尼也吃两遍，果冻会转得又快又飘。
      const sR = Math.sqrt(ratio);
      for (let v = 0; v < n; v++) {
        const o = v * 3;
        arr[o] = cx + (arr[o] - cx) * sR;
        arr[o + 2] = cz + (arr[o + 2] - cz) * sR;
      }
      body.mesh.geometry.attributes.position.needsUpdate = true;
      return;
    }
    const s = Math.cbrt(ratio);
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      arr[o] = cx + (arr[o] - cx) * s;
      arr[o + 1] = cy + (arr[o + 1] - cy) * s;
      arr[o + 2] = cz + (arr[o + 2] - cz) * s;
    }
    body.mesh.geometry.attributes.position.needsUpdate = true;
  }

  /**
   * 落体形变：真实果冻从空中掉下来时的「拉长 / 压扁」
   *
   * 【第 66 轮 · 用户说「掉落和失重似的」】
   *   原来的松手只是把 group.position.y 当刚体往下搬：位置在变，网格本身
   *   一个顶点都不动，所以屏幕上就是一颗形状完全不变的果冻匀速平移，
   *   眼睛读到的就是「失重漂浮」，而不是「掉下来」。
   *
   *   真实的软体从空中落下会：
   *     下落中 —— 下端被空气和自重拖住，整块沿竖直方向被拉长一点（颈缩）；
   *     触地那一下 —— 被盘子顶住，竖向被压扁、横向鼓出去；
   *     之后 —— 像弹簧一样来回摆两下，振幅衰减，最后回到原比例。
   *
   *   这里用一个二阶弹簧跟踪 fallStretch（0 = 原比例）：
   *     · 离地且在下落时，目标值随下落速度线性拉长（最多 +12%）；
   *     · 落地瞬间由调用方给 fallStretchVel 一个负向冲量（压扁），
   *       弹簧把它带回来时会自然过冲成正向，就是「弹起来那一下的细长」；
   *     · 贴地且静止时目标回到 0，强阻尼快速收敛。
   *
   *   settle = true 表示「强制归零」（休眠 / 被拎在手上时用），
   *   这时不跑弹簧，直接按强阻尼衰减回 0，避免状态卡在拉伸上。
   */
  _updateFallShape(dt, settle) {
    if (!(dt > 1e-4)) return;
    // 静止判断：贴地且竖直速度很小 —— 这时不该有任何落体形变
    const airborne = (this.group.position.y - this.floorY) > 0.15;
    const vy = this.dragVel.y;

    let target = 0;
    if (!settle) {
      // 【第 67 轮·落地压扁】
      //   只给一个负向速度不够 —— 目标是 0 的话，弹簧把速度吃掉之前
      //   fallStretch 还停在「被拉长」的正值上（实测落地后第 3 帧仍是 +0.076，
      //   画面读成「掉下来反而更高了」）。所以要有一个压扁窗口：
      //   落地后 0.26 秒内目标值取负，弹簧把整块压矮，窗口结束再落回 0，
      //   于是「着地 → 矮胖 → 弹回原样」这三段都能看见。
      const sinceLand = this.time - (this.lastLandAt == null ? -1e9 : this.lastLandAt);
      if (sinceLand >= 0 && sinceLand < 0.26) {
        target = -(this._landSquash || 0) * (1 - sinceLand / 0.26);
      } else if (airborne && vy < -1.2) {
        // 掉得越快拉得越长；上限 12%，再多就不像凝胶而像一根面条了。
        // 【第 67 轮】系数 0.016 → 0.026：实测下落速度 -6.96 时只拉到 0.007
        // （肉眼完全看不出），提到 0.026 后能到 0.10，4.1 → 4.5 的高度变化
        // 才读得出来是「被拽长了一点」。
        target = Math.min(0.12, (-vy - 1.2) * 0.026);
      }
    }

    // 弹簧：k 决定「回弹多快」，damp 决定「摆几下就停」
    // 【第 67 轮】k 从 18 提到 90：一整段下落只有十来帧（约 0.2 秒），
    // k=18 的弹簧根本来不及追上目标，实测下落速度 -6.96 时只拉到 0.012，
    // 相当于没做。k=90（临界阻尼约 19）让它在这段时间内就到位，
    // 落地那一下的压扁回弹也会在两三帧内成形，读得出来是「果冻」。
    const k = settle ? 60 : 90;
    const damp = settle ? 14 : 11;
    this.fallStretchVel += (-k * (this.fallStretch - target)) * dt;
    this.fallStretchVel *= Math.exp(-damp * dt);
    this.fallStretch += this.fallStretchVel * dt;

    // 兜底：数值上不许跑飞（真跑飞了整个果冻会被拉成一根针）
    if (!Number.isFinite(this.fallStretch)) { this.fallStretch = 0; this.fallStretchVel = 0; }
    if (this.fallStretch > 0.16) { this.fallStretch = 0.16; this.fallStretchVel = Math.min(0, this.fallStretchVel); }
    if (this.fallStretch < -0.16) { this.fallStretch = -0.16; this.fallStretchVel = Math.max(0, this.fallStretchVel); }
    // 小到看不出来就归零，避免每帧都在做无意义的写法线
    if (Math.abs(this.fallStretch) < 2e-4 && Math.abs(this.fallStretchVel) < 2e-3) {
      this.fallStretch = 0; this.fallStretchVel = 0;
    }
  }

  /** 把 fallStretch 应用成本体的竖向拉长 / 横向收缩（体积守恒） */
  _applyFallShape() {
    const e = this.fallStretch;
    if (Math.abs(e) < 2e-4) return;
    const body = this._bodyData;
    if (!body) return;
    const arr = body.mesh.geometry.attributes.position.array;
    const n = body.count;
    // 以本体竖直中心为原点缩放：底部贴着盘子不动，变形往上走，
    // 这样「压扁」看起来是被盘子顶住，而不是整块凭空变矮。
    let y0 = Infinity, y1 = -Infinity, cy = 0;
    for (let v = 0; v < n; v++) {
      const y = arr[v * 3 + 1];
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      cy += y;
    }
    cy /= n;
    const sy = 1 + e;
    // 体积守恒：竖向缩放 sy，横向就按 1/sqrt(sy) 等比缩，
    // 体积 ∝ sy * sx² ，令 sx = sy^(-1/2) 即严格不变。
    const sxz = 1 / Math.sqrt(sy);
    const pivot = y0 + (y1 - y0) * 0.18;   // 支点略高于盘面：底部不会穿进盘子
    for (let v = 0; v < n; v++) {
      const o = v * 3;
      arr[o] *= sxz;
      arr[o + 2] *= sxz;
      arr[o + 1] = pivot + (arr[o + 1] - pivot) * sy;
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
    this._applyOrientation();
  }

  _updateTilt(dt) {
    // Compatibility hook: rotation is represented by solver.x/v.
  }

  _applyOrientation() {
    this.group.quaternion.identity();
    this.tiltQuat.identity();
    this.tiltOmega.set(0,0,0);
  }
}
