/**
 * 房间尺寸（单独一个文件：物理 / 道具 / 相机都要读它）
 *
 * 房间是一个**封闭的盒子**：四面墙 + 地面 + 天花板。
 * 之前只有三面墙（前方敞开），所以转到背后 / 从上方俯视都会看到"外面"，
 * 拉远相机时整个房间又缩成一小块、四周全是空白。
 *
 *   floorY     世界地面高度
 *   halfX      左右墙位置（±）
 *   backZ      后墙 z
 *   frontZ     前墙 z（现在是真墙，不再是软边界）
 *   wallH      墙高
 *   floorHalf  地面 / 天花板半宽（比墙大一圈，边角不会露缝）
 *   ceilY      天花板高度
 */
export const ROOM = {
  floorY: -1.72,
  halfX: 9.0,
  backZ: -7.0,
  frontZ: 9.0,
  wallH: 12.0,
  floorHalf: 14.0,
  // 天花板：比墙高再多一点，斜视角看天花板也不会露边
  ceilY: -1.72 + 12.0,
  // 盒子外扩：墙面会比「可活动范围」再往外一点，避免贴边时看到接缝
  shellPad: 0.6,
};

/**
 * 后墙窗户（窗外的甜点世界都按这套数值摆位）
 *
 *   x / y   窗洞中心的世界坐标
 *           y 用「离地多高」来写（floorY + 3.6）：窗洞下沿正好离地 1.5，
 *           房间里的相机（目标在原点附近、俯仰受限）才看得到窗外那片地。
 *   width   窗洞开口宽        height  窗洞开口高
 *
 * 【为什么略偏左】房间正中是果冻和盘子，窗洞放在正中会被果冻挡掉下半截；
 * 往左挪 3.2 之后，从默认机位看过去窗户就在果冻旁边，窗外景全程无遮挡。
 */
export const WINDOW = {
  x: -3.2,
  y: ROOM.floorY + 3.6,
  width: 3.4,
  height: 4.2,
  sillDepth: 0.62,
  sillInset: 0.02,
};

/**
 * 右墙上的门（开场镜头的入口）
 *
 * 【为什么门也要写进配置】门洞要在后墙上抠一个洞、门框要按门洞画、
 * 门扇的开合角度又要和门窗店的摆动区分开；三处用同一份数字才不会对不齐。
 *   x        门洞中心（世界坐标 x）
 *   width    门洞宽
 *   height   门洞高（从 floorY 量起，和墙的坐标一致）
 *   sillY    门口那一级台阶的顶面高 —— 院子里的门廊平台和它齐平，
 *            所以门扇底边正好落在台阶上，从外面看进来不会悬空
 *   openAngle 全开时的旋转角（弧度，绕左侧门轴向屋里开）
 */
export const DOOR = {
  x: ROOM.halfX,
  z: -0.8,
  width: 2.7,
  height: 5.9,
  sillY: ROOM.floorY + 0.185,
  openAngle: (100 * Math.PI) / 180,
  leafThickness: 0.17,
  // 右墙入口。x / z 是洞口中心的世界坐标。
  wall: 'right',
};

/**
 * 门坐标框架，intro / 门扇 / 院子共用。
 * 局部原点在洞口中心地面；局部 +x 沿墙朝世界 -Z，+y 朝上，+z 朝屋外 +X。
 * y 参数是离室内地面的高度；门槛使用 DOOR.sillY - ROOM.floorY。
 */
export const DOOR_FRAME = {
  origin: { x: DOOR.x, y: ROOM.floorY, z: DOOR.z },
  rotationY: Math.PI / 2,
  tangent: { x: 0, y: 0, z: -1 },
  upward: { x: 0, y: 1, z: 0 },
  outward: { x: 1, y: 0, z: 0 },
};

export function doorLocalToWorld(x = 0, y = 0, z = 0) {
  return { x: DOOR_FRAME.origin.x + z, y: DOOR_FRAME.origin.y + y, z: DOOR_FRAME.origin.z - x };
}

/** 门墙世界位置及方向；新代码请使用 frame / outward 而非旧的 z / out 标量。 */
export const DOOR_WALL = {
  x: DOOR.x,
  z: DOOR.z,
  out: 1,
  rotationY: DOOR_FRAME.rotationY,
  tangent: DOOR_FRAME.tangent,
  outward: DOOR_FRAME.outward,
  frame: DOOR_FRAME,
};

/** 房间里的可活动范围（道具 / 碰撞用）—— 比墙面内缩，物体不会贴到墙里 */
export const ROOM_BOUNDS = {
  minX: -ROOM.halfX + 0.6,
  maxX: ROOM.halfX - 0.6,
  minZ: ROOM.backZ + 0.6,
  maxZ: ROOM.frontZ - 0.6,
  floorY: ROOM.floorY,
};
