// Shared candy mould, in canvas coordinates. Also accepts a THREE.Shape via a scaled adapter.
export function pawOutline(path, scale = 1, vertical = scale) {
  const curve = (a,b,c,d,x,y) => path.bezierCurveTo(a*scale,b*vertical,c*scale,d*vertical,x*scale,y*vertical);
  path.moveTo(0, -4.62*vertical);
  curve(.54,-4.62,.5,-5.94,1.98,-5.94);
  curve(3.28,-5.94,3.67,-4.66,3.63,-3.55);
  curve(3.6,-2.94,4.02,-3.72,4.98,-3.52);
  curve(6.86,-3.12,6.47,-.44,5.39,.86);
  curve(4.67,1.74,5.39,3.65,3.66,4.91);
  curve(2.33,5.88,1.12,5.29,0,5.29);
  curve(-1.12,5.29,-2.33,5.88,-3.66,4.91);
  curve(-5.39,3.65,-4.67,1.74,-5.39,.86);
  curve(-6.47,-.44,-6.86,-3.12,-4.98,-3.52);
  curve(-4.02,-3.72,-3.6,-2.94,-3.63,-3.55);
  curve(-3.67,-4.66,-3.28,-5.94,-1.98,-5.94);
  curve(-.5,-5.94,-.54,-4.62,0,-4.62);
}
export function pawPad(path, scale = 1, vertical = scale) {
  path.moveTo(0, -.62*vertical);
  for (const s of [scale, -scale]) {
    const y = vertical;
    if (s > 0) {
      path.bezierCurveTo(1.39*s,-.62*y,1.42*s,.52*y,2.6*s,1.26*y);
      path.bezierCurveTo(4.38*s,2.87*y,2.6*s,4.55*y,0,3.59*y);
    } else {
      path.bezierCurveTo(2.6*s,4.55*y,4.38*s,2.87*y,2.6*s,1.26*y);
      path.bezierCurveTo(1.42*s,.52*y,1.39*s,-.62*y,0,-.62*y);
    }
  }
}
export function pawToes(draw) {
  for (const s of [-1,1]) {
    draw(s*1.65,-3.15,.94,1.42,s*.15);
    draw(s*4.32,-1.42,.86,1.22,s*.45);
  }
}
