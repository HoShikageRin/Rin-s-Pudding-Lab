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
};

/** 房间里的可活动范围（道具 / 碰撞用）—— 比墙面内缩，物体不会贴到墙里 */
export const ROOM_BOUNDS = {
  minX: -ROOM.halfX + 0.6,
  maxX: ROOM.halfX - 0.6,
  minZ: ROOM.backZ + 0.6,
  maxZ: ROOM.frontZ - 0.6,
  floorY: ROOM.floorY,
};
