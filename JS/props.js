/**
 * 场景道具（Scene Props）
 *
 * 设计目标：
 *   · 道具是「刚体」：受重力、会被甩飞、会滚、会和果冻互相碰撞
 *   · 使用各甜点的独立外形；物理使用共享尺寸的局部空间距离场。
 *     圆环保留孔洞，细棒参与碰撞，检测跟随道具旋转与缩放。
 *   · 与果冻的碰撞：果冻表面物理节点 vs 道具解析体，双向冲量
 *     （果冻被压出坑、道具被弹开或被夹住），道具也会被果冻托住
 *
 * 坐标：全部在世界坐标（scene 空间），和果冻 group 用同一套单位
 */

import * as THREE from 'three';

/** 道具目录：左边面板里每点一次就新建一个（软萌甜点系：奶油 / 糖果 / 水果） */
export const PROP_STYLES = [
  { id: 'strawberry',  names: { 'zh-CN': '草莓', 'zh-TW': '草莓', en: 'Strawberry' },  r: 0.52, mass: 0.9,  bounce: 0.30, friction: 0.52, shape: 'strawberry', sy: 1.18, color: '#FF9DB5', soft: 0.38 },
  { id: 'cherry',      names: { 'zh-CN': '樱桃', 'zh-TW': '櫻桃', en: 'Cherry' },      r: 0.44, mass: 0.6,  bounce: 0.34, friction: 0.42, shape: 'sphere',    color: '#FF7FA8', soft: 0.34 },
  { id: 'blueberry',   names: { 'zh-CN': '蓝莓', 'zh-TW': '藍莓', en: 'Blueberry' },   r: 0.38, mass: 0.5,  bounce: 0.32, friction: 0.46, shape: 'sphere',    color: '#AFC0FF', soft: 0.36 },
  { id: 'peach',       names: { 'zh-CN': '蜜桃', 'zh-TW': '蜜桃', en: 'Peach' },       r: 0.55, mass: 0.85, bounce: 0.26, friction: 0.5,  shape: 'ellipsoid', sy: 1.06, color: '#FFC0A8', soft: 0.44 },
  { id: 'macaron',     names: { 'zh-CN': '马卡龙', 'zh-TW': '馬卡龍', en: 'Macaron' }, r: 0.60, mass: 0.8,  bounce: 0.20, friction: 0.55, shape: 'macaron',   color: '#FFC6DD', soft: 0.4 },
  { id: 'marshmallow', names: { 'zh-CN': '棉花糖', 'zh-TW': '棉花糖', en: 'Marshmallow' }, r: 0.55, mass: 0.45, bounce: 0.26, friction: 0.62, shape: 'capsule', color: '#FFF2F7', soft: 0.62, sy: 0.74 },
  { id: 'creamDollop', names: { 'zh-CN': '奶油团', 'zh-TW': '奶油糰', en: 'Cream Dollop' }, r: 0.54, mass: 0.4, bounce: 0.24, friction: 0.56, shape: 'cream', color: '#FFF8F0', soft: 0.55, sy: 0.95 },
  { id: 'pudding',     names: { 'zh-CN': '布丁', 'zh-TW': '布丁', en: 'Pudding' },       r: 0.58, mass: 0.8,  bounce: 0.22, friction: 0.5,  shape: 'pudding', color: '#FFDF9E', soft: 0.5, sy: 0.9 },
  { id: 'donut',       names: { 'zh-CN': '甜甜圈', 'zh-TW': '甜甜圈', en: 'Donut' },    r: 0.62, mass: 0.7,  bounce: 0.24, friction: 0.5,  shape: 'donut',    color: '#FFB3C9', soft: 0.42 },
  { id: 'lollipop',    names: { 'zh-CN': '棒棒糖', 'zh-TW': '棒棒糖', en: 'Lollipop' }, r: 0.58, mass: 0.55, bounce: 0.30, friction: 0.4,  shape: 'lollipop', color: '#FFD3EA', soft: 0.26 },
  { id: 'cupcake',     names: { 'zh-CN': '纸杯蛋糕', 'zh-TW': '紙杯蛋糕', en: 'Cupcake' }, r: 0.6, mass: 0.85, bounce: 0.20, friction: 0.55, shape: 'cupcake', color: '#FFD9BE', soft: 0.42 },
  { id: 'dango',       names: { 'zh-CN': '团子串', 'zh-TW': '糰子串', en: 'Dango' },    r: 0.56, mass: 0.5,  bounce: 0.26, friction: 0.55, shape: 'dango',    color: '#FFF0F6', soft: 0.55 },
  { id: 'cookie',      names: { 'zh-CN': '小饼干', 'zh-TW': '小餅乾', en: 'Cookie' },   r: 0.5,  mass: 0.7,  bounce: 0.18, friction: 0.6,  shape: 'cookie',   color: '#F6D7A8', soft: 0.3 },
  { id: 'starCandy',   names: { 'zh-CN': '星星糖', 'zh-TW': '星星糖', en: 'Star Candy' }, r: 0.56, mass: 0.6,  bounce: 0.34, friction: 0.36, shape: 'star',   color: '#FFE38F', soft: 0.28 },
  { id: 'heartCandy',  names: { 'zh-CN': '爱心糖', 'zh-TW': '愛心糖', en: 'Heart Candy' }, r: 0.56, mass: 0.6, bounce: 0.32, friction: 0.4, shape: 'heart',   color: '#FF8FB8', soft: 0.28 },
  { id: 'ringCandy',   names: { 'zh-CN': '糖果圈', 'zh-TW': '糖果圈', en: 'Candy Ring' }, r: 0.58, mass: 0.5, bounce: 0.32, friction: 0.4,  shape: 'torus', color: '#C9B6FF', soft: 0.3 },
  { id: 'konpeito',    names: { 'zh-CN': '金平糖', 'zh-TW': '金平糖', en: 'Konpeito' }, r: 0.36, mass: 0.4,  bounce: 0.44, friction: 0.3,  shape: 'star',    color: '#FFC4DB', soft: 0.24 },
  { id: 'mintBall',    names: { 'zh-CN': '薄荷糖', 'zh-TW': '薄荷糖', en: 'Mint Candy' }, r: 0.40, mass: 0.5, bounce: 0.40, friction: 0.3,  shape: 'sphere',  color: '#A9E7D4', soft: 0.3 },
];

const STYLE_MAP = new Map(PROP_STYLES.map(s => [s.id, s]));

export function propStyle(id) {
  return STYLE_MAP.get(id) || PROP_STYLES[0];
}

/* ---------------- 几何 ---------------- */

/** 圆角五角星（避免尖角） */
function roundedStarShape(points, outerR, innerR, round) {
  const shape = new THREE.Shape();
  const n = points * 2;
  const step = Math.PI / points;
  const verts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + i * step;
    const rr = (i % 2 === 0) ? outerR : innerR;
    verts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  for (let i = 0; i < n; i++) {
    const p = verts[i];
    const prev = verts[(i - 1 + n) % n];
    const next = verts[(i + 1) % n];
    const toPrev = new THREE.Vector2(prev[0] - p[0], prev[1] - p[1]);
    const toNext = new THREE.Vector2(next[0] - p[0], next[1] - p[1]);
    const lp = toPrev.length() || 1;
    const ln = toNext.length() || 1;
    const cp = new THREE.Vector2(p[0] + toPrev.x / lp * round, p[1] + toPrev.y / lp * round);
    const cn = new THREE.Vector2(p[0] + toNext.x / ln * round, p[1] + toNext.y / ln * round);
    if (i === 0) shape.moveTo(cp.x, cp.y);
    else shape.lineTo(cp.x, cp.y);
    shape.quadraticCurveTo(p[0], p[1], cn.x, cn.y);
  }
  shape.closePath();
  return shape;
}

/** 爱心轮廓 */
function heartShape(size) {
  const s = new THREE.Shape();
  const k = size / 1.0;
  s.moveTo(0, -0.95 * k);
  s.bezierCurveTo(-0.22 * k, -0.65 * k, -1.08 * k, -0.05 * k, -0.80 * k, 0.48 * k);
  s.bezierCurveTo(-0.58 * k, 0.95 * k, -0.12 * k, 0.80 * k, 0, 0.48 * k);
  s.bezierCurveTo(0.12 * k, 0.80 * k, 0.58 * k, 0.95 * k, 0.80 * k, 0.48 * k);
  s.bezierCurveTo(1.08 * k, -0.05 * k, 0.22 * k, -0.65 * k, 0, -0.95 * k);
  s.closePath();
  return s;
}

/**
 * 生成道具的渲染几何
 * @returns {{geo: THREE.BufferGeometry, colliderR: number, colliderH: number}}
 *   colliderR = 水平碰撞半径，colliderH = 竖直半高（世界单位，未乘 scale）
 */
export function buildPropGeometry(styleId, quality = 1) {
  const st = propStyle(styleId);
  const seg = Math.max(32, Math.round(48 * quality));
  const r = st.r;
  const sy = st.sy == null ? 1 : st.sy;
  let geo;
  let colliderR = r;
  let colliderH = r * sy;

  switch (st.shape) {
    case 'strawberry': {
      const fruit = new THREE.SphereGeometry(r, seg, 36);
      const pos = fruit.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const t = pos.getY(i) / r;
        const taper = 0.78 + 0.22 * t;
        pos.setXYZ(i, pos.getX(i) * taper, pos.getY(i) * sy, pos.getZ(i) * taper);
      }
      smoothNormals(fruit);
      const parts = [paint(fruit, '#F35B7D')];
      for (let row = 0; row < 5; row++) {
        const t = -0.65 + row * 0.30;
        const radial = Math.sqrt(1 - t * t) * (0.78 + 0.22 * t) * r;
        for (let j = 0; j < 9; j++) {
          const a = (j + (row % 2) * 0.5) * Math.PI * 2 / 9;
          const seed = new THREE.SphereGeometry(r * 0.035, 12, 8);
          seed.scale(0.65, 1.3, 0.65);
          seed.translate(Math.cos(a) * radial, t * r * sy, Math.sin(a) * radial);
          parts.push(paint(seed, '#FFE4A1'));
        }
      }
      for (let j = 0; j < 5; j++) {
        const leaf = new THREE.SphereGeometry(r * 0.32, 24, 12);
        leaf.scale(1, 0.15, 0.38);
        leaf.translate(r * 0.20, r * sy * 0.91, 0);
        leaf.rotateY(j * Math.PI * 2 / 5);
        parts.push(paint(leaf, '#58A54C'));
      }
      geo = mergeSimple(parts);
      break;
    }
    case 'cream': {
      geo = creamGeometry(r,sy,seg);
      // The piped ridges and curved tip are built directly into the smooth profile.
      break;
    }
    case 'pudding': {
      const cake=latheProfile([[0,-0.675*sy],[0.78,-0.675*sy],[0.91,-0.64*sy],[0.94,-0.55*sy],[0.71,0.58*sy],[0.68,0.675*sy],[0,0.675*sy]],r,seg*2);
      const caramel=latheProfile([[0,0.63*sy],[0.68,0.63*sy],[0.71,0.66*sy],[0.68,0.72*sy],[0,0.72*sy]],r,seg*2);
      geo=mergeSimple([paint(cake,'#FFE09B'),paint(caramel,'#A95A2F')]);
      break;
    }
    case 'sphere':
      geo = new THREE.SphereGeometry(r, seg, Math.max(8, Math.round(seg * 0.62)));
      colliderH = r;
      break;

    case 'ellipsoid': {
      geo = new THREE.SphereGeometry(r, seg, Math.max(8, Math.round(seg * 0.62)));
      geo.scale(1, sy, 1);
      colliderH = r * sy;
      break;
    }

    case 'capsule': {
      // 圆柱 + 上下两个半球（真胶囊），水平半径略收
      const hr = r * 0.52;
      const halfCyl = Math.max(0.05, (r * sy) / 2);
      geo = new THREE.CapsuleGeometry(hr, halfCyl * 2, Math.round(seg * 0.36), seg);
      geo.scale(1, 1, 1);
      colliderR = hr * 1.06;
      colliderH = halfCyl + hr;
      break;
    }

    case 'macaron': {
      const parts=[];
      for(const sign of [-1,1]) {
        const shell=latheProfile([[0,0.43],[0.35,0.42],[0.68,0.37],[0.90,0.26],[0.98,0.15],[0.96,0.08],[0,0.08]],r,seg);
        if(sign<0) shell.rotateX(Math.PI);
        parts.push(paint(shell,st.color));
        const foot=new THREE.TorusGeometry(r*0.92,r*0.055,12,seg*2);
        foot.rotateX(Math.PI/2);
        const p=foot.attributes.position;
        for(let i=0;i<p.count;i++) {
          const a=Math.atan2(p.getZ(i),p.getX(i));
          p.setY(i,p.getY(i)+r*(sign*0.105+0.012*Math.sin(a*37)+0.008*Math.sin(a*61)));
        }
        smoothNormals(foot); parts.push(paint(foot,sign>0?'#F5ADCB':'#E998BD'));
      }
      parts.push(paint(latheProfile([[0,-0.08],[0.85,-0.08],[0.97,-0.045],[0.97,0.045],[0.85,0.08],[0,0.08]],r,seg),'#FFF3DA'));
      geo=mergeSimple(parts);
      break;
    }

    case 'box': {
      const side = r * 1.5;
      geo = new THREE.BoxGeometry(side, side, side, 3, 3, 3);
      vertexBevel(geo, r * 0.09);
      // 顶点吸附到球面 → 方块的自然圆角
      colliderR = r * 1.02;
      colliderH = r * 1.02;
      break;
    }

    case 'star': {
      geo = new THREE.ExtrudeGeometry(roundedStarShape(5, r * 1.12, r * 0.5, r * 0.13), {
        depth: r * 0.5, bevelEnabled: true, bevelSegments: 6,
        bevelSize: r * 0.09, bevelThickness: r * 0.09, curveSegments: 16,
      });
      geo.center();
      smoothNormals(geo);
      colliderR = r * 0.88;
      colliderH = r * 0.55;
      break;
    }

    case 'heart': {
      geo = new THREE.ExtrudeGeometry(heartShape(r * 1.15), {
        depth: r * 0.46, bevelEnabled: true, bevelSegments: 6,
        bevelSize: r * 0.09, bevelThickness: r * 0.09, curveSegments: 20,
      });
      geo.center();
      smoothNormals(geo);
      colliderR = r * 0.86;
      colliderH = r * 0.55;
      break;
    }

    case 'torus': {
      geo = new THREE.TorusGeometry(r * 0.76, r * 0.30, Math.round(seg * 0.5), seg);
      geo.rotateX(Math.PI * 0.5);
      colliderR = r * 0.98;
      colliderH = r * 0.32;
      break;
    }

    case 'donut': {
      const dough=new THREE.TorusGeometry(r*0.72,r*0.30,32,seg*2);
      dough.rotateX(Math.PI/2);
      const icing=new THREE.TorusGeometry(r*0.72,r*0.305,24,seg*2,Math.PI*2);
      // Keep only the upper tube half, with a gently dripping scalloped rim.
      const ip=icing.attributes.position;
      for(let i=0;i<ip.count;i++) {
        const u=icing.attributes.uv.getX(i)*Math.PI*2;
        const v=icing.attributes.uv.getY(i)*Math.PI;
        const edge=0.12+0.12*Math.sin(u*9)+0.06*Math.sin(u*17);
        const tube=edge+(Math.PI-2*edge)*v/Math.PI;
        const rr=r*0.72+r*0.305*Math.cos(tube);
        ip.setXYZ(i,rr*Math.cos(u),r*0.305*Math.sin(tube),rr*Math.sin(u));
      }
      smoothNormals(icing);
      const parts=[paint(dough,'#DEA05F'),paint(icing,st.color)];
      for(let j=0;j<36;j++) {
        const a=j*2.399963, t=0.40+(j%5)*0.55;
        const rad=r*(0.72+0.309*Math.cos(t));
        const sprinkle=new THREE.CapsuleGeometry(r*0.014,r*0.075,4,8);
        sprinkle.rotateZ(0.6+j); sprinkle.rotateY(a);
        sprinkle.translate(rad*Math.cos(a),r*0.309*Math.sin(t),rad*Math.sin(a));
        parts.push(paint(sprinkle,['#FFF2C6','#8C5268','#FFFFFF','#A0D9CD'][j%4]));
      }
      geo=mergeSimple(parts);
      break;
    }

    case 'lollipop': {
      const head=new THREE.SphereGeometry(r*0.72,seg,32);
      head.scale(1,1,0.42); head.translate(0,r*0.38,0);
      const stick=new THREE.CapsuleGeometry(r*0.065,r*1.34,8,20);
      stick.translate(0,-r*0.71,0);
      const parts=[paint(head,'#FFF1D9'),paint(stick,'#FFFDF3')];
      for(const side of [-1,1]) {
        const points=[];
        for(let i=0;i<=200;i++) {
          const t=i/200, a=t*Math.PI*6, rad=r*(0.03+0.64*t);
          const z=side*r*(0.72*0.42*Math.sqrt(Math.max(0,1-(rad/(r*0.72))**2))+0.008);
          points.push(new THREE.Vector3(rad*Math.cos(a),r*0.38+rad*Math.sin(a),z));
        }
        parts.push(paint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),200,r*0.035,8,false),'#EF78A5'));
      }
      geo=mergeSimple(parts);
      break;
    }

    case 'cupcake': {
      const cup = new THREE.CylinderGeometry(r*0.60,r*0.42,r*0.78,seg*2,8);
      const cp=cup.attributes.position;
      for(let i=0;i<cp.count;i++) {
        const a=Math.atan2(cp.getZ(i),cp.getX(i)), ridge=1+0.032*Math.cos(a*24);
        cp.setXYZ(i,cp.getX(i)*ridge,cp.getY(i)-r*0.26,cp.getZ(i)*ridge);
      }
      smoothNormals(cup);
      const cake=new THREE.SphereGeometry(r*0.59,seg,24);
      cake.scale(1,0.32,1); cake.translate(0,r*0.13,0);
      const frosting=creamGeometry(r*0.63,0.94,seg);
      frosting.translate(0,r*0.63,0);
      const cherry = new THREE.SphereGeometry(r*0.13,24,16);
      cherry.translate(r*0.06,r*1.23,0);
      const rim=new THREE.TorusGeometry(r*0.60,r*0.018,10,seg*2);
      rim.rotateX(Math.PI/2); rim.translate(0,r*0.13,0);
      geo=mergeSimple([paint(cup,'#DAA4B6'),paint(cake,'#DFA967'),paint(frosting,'#FFF4E6'),paint(cherry,'#D93863'),paint(rim,'#F6D9DC')]);
      colliderR = r * 0.68;
      colliderH = r * 0.95;
      break;
    }

    case 'dango': {
      // 团子串：三颗圆团 + 竹签
      const br = r * 0.34;
      const parts = [];
      for (let i = 0; i < 3; i++) {
        const b = new THREE.SphereGeometry(br, seg, Math.max(8, Math.round(seg * 0.6)));
        b.translate(0, (i - 1) * br * 1.72, 0);
        parts.push(paint(b, ['#A7D58D', '#FFF5E6', '#F2A7BA'][i]));
      }
      const stick = new THREE.CylinderGeometry(r * 0.055, r * 0.055, r * 1.55, 8, 1, false);
      parts.push(paint(stick, '#CDA66B'));
      geo = mergeSimple(parts);
      colliderR = br * 1.05;
      colliderH = r * 0.95;
      break;
    }

    case 'cookie': {
      // 小饼干：扁圆 + 圆角
      geo = new THREE.CylinderGeometry(r * 0.92, r * 0.92, r * 0.30, seg, 2, false);
      vertexBevel(geo, r * 0.05);
      colliderR = r * 0.95;
      colliderH = r * 0.16;
      break;
    }

    case 'cylinder': {
      geo = new THREE.CylinderGeometry(r, r, r * 0.28, seg, 2, false);
      colliderR = r;
      colliderH = r * 0.15;
      break;
    }

    case 'cone': {
      geo = new THREE.SphereGeometry(r * 0.95, seg, Math.max(8, Math.round(seg * 0.62)));
      geo.scale(1, sy, 1);
      const pos2 = geo.attributes.position;
      for (let i = 0; i < pos2.count; i++) {
        const y = pos2.getY(i);
        if (y > 0) {
          const t = y / (r * 0.95 * sy);
          const k = 1 - 0.32 * t * t;
          pos2.setX(i, pos2.getX(i) * k);
          pos2.setZ(i, pos2.getZ(i) * k);
        }
      }
      geo.computeVertexNormals();
      colliderH = r * 0.95 * sy;
      break;
    }

    default:
      geo = new THREE.SphereGeometry(r, seg, Math.max(8, Math.round(seg * 0.62)));
      colliderH = r;
  }

  if (!geo.attributes.color) paint(geo, st.color);
  if (['cherry', 'blueberry', 'peach', 'cookie', 'macaron'].includes(st.id)) {
    const parts = [geo];
    if (st.id === 'cherry') {
      const stemPath=new THREE.CatmullRomCurve3([new THREE.Vector3(0,r*0.89,0),new THREE.Vector3(r*0.02,r*1.15,0),new THREE.Vector3(r*0.16,r*1.43,r*0.015),new THREE.Vector3(r*0.30,r*1.52,r*0.03)]);
      const stem=new THREE.TubeGeometry(stemPath,24,r*0.04,12,false);
      parts.push(paint(stem,'#64854A'));
      const leaf=new THREE.SphereGeometry(r*0.24,24,12);
      leaf.scale(1,0.10,0.40); leaf.rotateZ(-0.22); leaf.translate(r*0.33,r*1.43,0);
      parts.push(paint(leaf,'#79A65A'));
    } else if (st.id === 'blueberry') {
      const crown = new THREE.TorusGeometry(r*0.20, r*0.06, 16, 40);
      crown.rotateX(Math.PI/2); crown.translate(0,r*0.94,0);
      parts.push(paint(crown, '#6875A7'));
    } else if (st.id === 'peach') {
      const leaf = new THREE.SphereGeometry(r*0.36, 28, 16);
      leaf.scale(1,0.12,0.40); leaf.rotateZ(0.28); leaf.translate(r*0.18,r*sy,0);
      parts.push(paint(leaf, '#78AB58'));
      const seam = new THREE.TorusGeometry(r*1.005, r*0.018, 10, 64, Math.PI);
      seam.scale(1,sy,1); seam.rotateZ(-Math.PI/2);
      parts.push(paint(seam, '#E69688'));
    } else if (st.id === 'cookie') {
      for (let j=0;j<9;j++) {
        const a=j*2.399, rad=r*(j===0?0:0.30+0.42*(j%3)/2);
        const chip = new THREE.SphereGeometry(r*0.09,12,8);
        chip.scale(1,0.45,1); chip.translate(Math.cos(a)*rad,r*0.16,Math.sin(a)*rad);
        parts.push(paint(chip,'#744638'));
      }
    }
    geo=mergeSimple(parts);
  }
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  colliderR = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z));
  colliderH = Math.max(Math.abs(box.min.y), Math.abs(box.max.y));
  return { geo, colliderR, colliderH, collider: makeCollider(st, geo) };
}

function latheProfile(profile,r,seg) {
  const points=[];
  for(let i=0;i<profile.length-1;i++) {
    const [ax,ay]=profile[i], [bx,by]=profile[i+1];
    for(let k=0;k<5;k++) {
      const t=k/5, s=t*t*(3-2*t);
      points.push(new THREE.Vector2((ax+(bx-ax)*s)*r,(ay+(by-ay)*t)*r));
    }
  }
  points.push(new THREE.Vector2(...profile[profile.length-1]).multiplyScalar(r));
  const geo=new THREE.LatheGeometry(points,seg);
  smoothNormals(geo);
  return geo;
}

function creamGeometry(r,sy,seg) {
  const profile=[[0,-0.65],[0.75,-0.65],[0.92,-0.42],[0.78,-0.12],[0.60,0.20],[0.40,0.52],[0.16,0.82],[0,1.08]];
  const geo=latheProfile(profile,r,seg*2), p=geo.attributes.position;
  for(let i=0;i<p.count;i++) {
    const y=p.getY(i)*sy, a=Math.atan2(p.getZ(i),p.getX(i));
    const ridge=1+0.10*Math.cos(a*6-y/r*4);
    p.setXYZ(i,p.getX(i)*ridge+Math.max(0,y/r-0.5)*r*0.16,y,p.getZ(i)*ridge);
  }
  smoothNormals(geo);
  return geo;
}

// Average coincident seam normals after modifying a smooth indexed primitive.
function smoothNormals(geo) {
  geo.computeVertexNormals();
  const p=geo.attributes.position, n=geo.attributes.normal, groups=new Map();
  for(let i=0;i<p.count;i++) {
    const key=[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.round(v*1e6)).join(',');
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(i);
  }
  const sum=new THREE.Vector3();
  for(const ids of groups.values()) {
    sum.set(0,0,0);
    for(const i of ids) sum.add(new THREE.Vector3().fromBufferAttribute(n,i));
    sum.normalize();
    for(const i of ids) n.setXYZ(i,sum.x,sum.y,sum.z);
  }
  return geo;
}

/** 顶点沿法向膨胀一点 → 自然圆角（方块 / 硬糖不再死硬） */
function vertexBevel(geo, amount) {
  const pos = geo.attributes.position;
  const len = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    len.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (len.lengthSq() < 1e-9) continue;
    len.normalize();
    pos.setXYZ(i,
      pos.getX(i) + len.x * amount,
      pos.getY(i) + len.y * amount,
      pos.getZ(i) + len.z * amount);
  }
  geo.computeVertexNormals();
}

/** 极简几何合并（只处理同构的索引几何：position / normal / uv） */
function paint(geo, color) {
  const c = new THREE.Color(color);
  const values = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < values.length; i += 3) { values[i] = c.r; values[i+1] = c.g; values[i+2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(values, 3));
  return geo;
}

function mergeSimple(geos) {
  const parts = geos.map(g => g.index ? g.toNonIndexed() : g);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv', 'color']) {
    if (!parts.every(g => g.attributes[name])) continue;
    const size = parts[0].attributes[name].itemSize;
    const values = new Float32Array(parts.reduce((n,g) => n+g.attributes[name].array.length,0));
    let offset = 0;
    for (const g of parts) { values.set(g.attributes[name].array,offset); offset += g.attributes[name].array.length; }
    out.setAttribute(name,new THREE.BufferAttribute(values,size));
  }
  for (let i=0;i<parts.length;i++) { if (parts[i] !== geos[i]) parts[i].dispose(); geos[i].dispose(); }
  // toNonIndexed preserves the source smooth normals. Recomputing here would
  // create one independent normal per triangle and turn every merged model flat.
  if (!out.attributes.normal) out.computeVertexNormals();
  return out;
}

// All contact paths evaluate the same shape in local coordinates. Negative means inside.
function makeCollider(st, geo) {
  const r = st.r, sy = st.sy ?? 1;
  const ball = (x,y,z,cx,cy,cz,rx,ry=rx,rz=rx) => {
    const q = Math.hypot((x-cx)/rx,(y-cy)/ry,(z-cz)/rz);
    const q2 = Math.hypot((x-cx)/(rx*rx),(y-cy)/(ry*ry),(z-cz)/(rz*rz));
    return q2 > 1e-9 ? q*(q-1)/q2 : -Math.min(rx,ry,rz);
  };
  const cylinder = (x,y,z,rad,half,cy=0) => {
    const a = Math.hypot(x,z)-rad, b = Math.abs(y-cy)-half;
    return Math.hypot(Math.max(a,0),Math.max(b,0))+Math.min(Math.max(a,b),0);
  };
  const capsule=(x,y,z,ax,ay,az,bx,by,bz,rad)=>{
    const dx=bx-ax,dy=by-ay,dz=bz-az;
    const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy+(z-az)*dz)/(dx*dx+dy*dy+dz*dz)));
    return Math.hypot(x-ax-dx*t,y-ay-dy*t,z-az-dz*t)-rad;
  };
  const creamDistance=(x,y,z,rr,ys)=>{
    const profile=[[-0.65,0.75],[-0.42,0.92],[-0.12,0.78],[0.20,0.60],[0.52,0.40],[0.82,0.16],[1.08,0]];
    const yy=y/(rr*ys), xx=x-Math.max(0,y/rr-0.5)*rr*0.16;
    let radius=0;
    for(let i=1;i<profile.length;i++) if(yy<=profile[i][0]) {
      const [ay,ar]=profile[i-1], [by,br]=profile[i];
      const t=Math.max(0,Math.min(1,(yy-ay)/(by-ay))), s=t*t*(3-2*t);
      radius=ar+(br-ar)*s; break;
    }
    const rad=rr*radius*(1+0.10*Math.cos(Math.atan2(z,xx)*6-y/rr*4));
    return Math.max(Math.hypot(xx,z)-rad,-rr*0.65*ys-y,y-rr*1.08*ys);
  };
  let outline;
  if (st.shape === 'star' || st.shape === 'heart') {
    const shape = st.shape === 'star' ? roundedStarShape(5,r*1.12,r*0.5,r*0.13) : heartShape(r*1.15);
    outline = shape.getPoints(12);
    const bounds = new THREE.Box2().setFromPoints(outline), center = bounds.getCenter(new THREE.Vector2());
    for (const p of outline) p.sub(center);
  }
  const distance = (x,y,z) => {
    switch(st.shape) {
      case 'torus': case 'donut':
        return Math.hypot(Math.hypot(x,z)-r*(st.shape==='donut'?0.72:0.76),y)-r*0.30;
      case 'lollipop':
        return Math.min(ball(x,y,z,0,r*0.38,0,r*0.72,r*0.72,r*0.72*0.42),capsule(x,y,z,0,-r*1.38,0,0,-r*0.04,0,r*0.065));
      case 'dango':
        return Math.min(...[-1,0,1].map(i=>ball(x,y,z,0,i*r*0.34*1.72,0,r*0.34)),cylinder(x,y,z,r*0.055,r*0.775));
      case 'capsule':
        return Math.hypot(x, y-Math.max(-r*sy/2,Math.min(r*sy/2,y)), z)-r*0.52;
      case 'cookie': return cylinder(x,y,z,r*0.95,r*0.18);
      case 'macaron': return Math.min(cylinder(x,y,z,r*0.98,r*0.13),ball(x,y,z,0,r*0.13,0,r*0.98,r*0.30),ball(x,y,z,0,-r*0.13,0,r*0.98,r*0.30));
      case 'strawberry': {
        const taper = 0.78+0.22*Math.max(-1,Math.min(1,y/(r*sy)));
        return ball(x,y,z,0,0,0,r*taper,r*sy,r*taper);
      }
      case 'cream': return creamDistance(x,y,z,r,sy);
      case 'pudding': {
        const h=r*0.675*sy, t=Math.max(0,Math.min(1,(y+h)/(2*h)));
        return Math.max(Math.hypot(x,z)-r*(0.94-0.25*t),Math.abs(y)-h-r*0.045);
      }
      case 'cupcake': {
        const t=Math.max(0,Math.min(1,(y/r+0.65)/0.78));
        const cup=Math.max(Math.hypot(x,z)-r*(0.42+0.18*t)*(1+0.032*Math.cos(Math.atan2(z,x)*24)),Math.abs(y+r*0.26)-r*0.39);
        return Math.min(cup,ball(x,y,z,0,r*0.13,0,r*0.59,r*0.59*0.32),creamDistance(x,y-r*0.63,z,r*0.63,0.94),ball(x,y,z,r*0.06,r*1.23,0,r*0.13));
      }
      case 'star': case 'heart': {
        let d2=Infinity, inside=false;
        for(let i=0,j=outline.length-1;i<outline.length;j=i++) {
          const a=outline[i],b=outline[j],ex=b.x-a.x,ey=b.y-a.y;
          const t=Math.max(0,Math.min(1,((x-a.x)*ex+(y-a.y)*ey)/(ex*ex+ey*ey || 1)));
          d2=Math.min(d2,(x-a.x-ex*t)**2+(y-a.y-ey*t)**2);
          if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
        }
        const a=Math.sqrt(d2)*(inside?-1:1)-r*0.07, b=Math.abs(z)-r*(st.shape==='star'?0.34:0.32);
        return Math.hypot(Math.max(a,0),Math.max(b,0))+Math.min(Math.max(a,b),0);
      }
      default: {
        let d=ball(x,y,z,0,0,0,r,r*sy,r);
        if(st.id==='cherry') {
          d=Math.min(d,capsule(x,y,z,0,r*0.89,0,r*0.02,r*1.15,0,r*0.04),capsule(x,y,z,r*0.02,r*1.15,0,r*0.16,r*1.43,r*0.015,r*0.04),capsule(x,y,z,r*0.16,r*1.43,r*0.015,r*0.30,r*1.52,r*0.03,r*0.04));
          const a=0.22,dx=x-r*0.33,dy=y-r*1.43;
          d=Math.min(d,ball(dx*Math.cos(a)-dy*Math.sin(a),dx*Math.sin(a)+dy*Math.cos(a),z,0,0,0,r*0.24,r*0.024,r*0.096));
        }
        return d;
      }
    }
  };
  const samples=[];
  const pos=geo.attributes.position, seen=new Set();
  // Surface samples provide symmetric prop contacts, including concave rings and thin sticks.
  const stride=Math.max(1,Math.floor(pos.count/240));
  for(let i=0;i<pos.count;i+=stride) {
    const p=new THREE.Vector3().fromBufferAttribute(pos,i), key=[p.x,p.y,p.z].map(v=>v.toFixed(3)).join(',');
    if (!seen.has(key)) { seen.add(key); samples.push(p); }
  }
  const radius=geo.boundingBox.getBoundingSphere(new THREE.Sphere()).radius + geo.boundingBox.getCenter(new THREE.Vector3()).length();
  return { distance, samples, positions: geo.attributes.position, bounds: geo.boundingBox.clone(), radius };
}
