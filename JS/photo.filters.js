// Brightness, contrast, saturation, sepia, hue, monochrome, top/bottom wash, opacity.
const collections = [
  [['奶油甜品','奶油甜品','Creamery'], [
    ['vanilla','香草奶霜','香草奶霜','Vanilla Cream',112,88,88,12,0,0,'#fff9da','#fff2ea',.14],
    ['berry','草莓牛乳','草莓牛乳','Strawberry Milk',108,91,114,5,-9,0,'#ffb1cb','#ffe6eb',.23],
    ['caramel','焦糖布丁','焦糖布丁','Caramel Custard',103,112,118,33,-6,0,'#ffd275','#ad542a',.17],
    ['matcha','抹茶拿铁','抹茶拿鐵','Matcha Latte',106,94,89,20,16,0,'#daffb0','#93bb85',.22],
    ['cocoa','可可松露','可可松露','Cocoa Truffle',91,117,78,40,-9,0,'#d6916e','#441f30',.2],
    ['taro','芋泥麻薯','芋泥麻糬','Taro Mochi',107,89,91,0,-16,0,'#ceafff','#f5deff',.24],
  ]],
  [['果味汽水','果味汽水','Fruit Soda'], [
    ['peach','白桃气泡','白桃氣泡','Peach Fizz',110,99,119,12,-4,0,'#fff4bc','#ff9e86',.2],
    ['lemon','蜂蜜柠檬','蜂蜜檸檬','Honey Lemon',112,105,128,20,6,0,'#fff779','#ffe6a0',.15],
    ['mint','薄荷苏打','薄荷蘇打','Mint Soda',106,101,110,0,10,0,'#78ffdc','#e6fff6',.23],
    ['blue','蓝莓冰沙','藍莓冰沙','Blueberry Slush',101,110,119,0,-15,0,'#829dff','#9cf7ff',.22],
    ['grape','葡萄软糖','葡萄軟糖','Grape Gummy',99,115,135,0,-22,0,'#be78ff','#ffb7e4',.19],
    ['melon','西瓜糖霜','西瓜糖霜','Watermelon Ice',108,104,138,0,-6,0,'#ff8096','#92ffd1',.21],
  ]],
  [['窗边时光','窗邊時光','By the Window'], [
    ['dawn','晨光烘焙','晨光烘焙','Morning Bakery',116,93,100,18,0,0,'#fffde9','#ffca75',.2],
    ['petals','樱花午后','櫻花午後','Cherry Blossom',112,90,105,0,-12,0,'#ffa8de','#fff7ed',.27],
    ['sunset','橘子落日','橘子落日','Tangerine Sunset',99,113,132,23,-11,0,'#ff943f','#bc457c',.26],
    ['rain','雨天玻璃','雨天玻璃','Rainy Glass',94,95,65,0,4,0,'#b0def0','#516693',.23],
    ['moon','月光布丁','月光布丁','Moonlit Pudding',85,112,83,0,-5,0,'#39488e','#acdcff',.28],
    ['aurora','极光糖纸','極光糖紙','Aurora Candy',102,118,127,0,12,0,'#69ffdf','#a469ff',.28],
  ]],
  [['手帐相册','手帳相簿','Scrapbook'], [
    ['film','复古胶片','復古膠片','Vintage Film',97,87,78,36,-5,0,'#ffdb99','#926b58',.14],
    ['instant','奶白拍立得','奶白拍立得','Milky Instant',107,82,81,9,0,0,'#fffcfb','#ede7da',.19],
    ['pop','糖果漫画','糖果漫畫','Candy Pop',105,132,158,0,0,0,'#fff1be','#ffb5d8',.08],
    ['ink','黑白速写','黑白速寫','Ink Sketch',105,128,100,0,0,100,'#ffffff','#222222',.06],
    ['rose','玫瑰旧照','玫瑰舊照','Rose Keepsake',105,104,100,0,0,100,'#ffb9c9','#bd7386',.36],
    ['dream','棉花糖梦境','棉花糖夢境','Cotton Candy Dream',114,85,124,0,-7,0,'#ffc4ea','#abeaff',.32],
  ]],
];

export function initPhotoFilters(canvas, background) {
  const select = document.getElementById('photoFilter');
  const strength = document.getElementById('photoStrength');
  const compare = document.getElementById('photoCompare');
  const labels = new Map();
  const presets = new Map();
  for (const [title, rows] of collections) {
    const group = document.createElement('optgroup');
    labels.set(group, title);
    for (const [id, cn, tw, en, ...values] of rows) {
      const option = new Option(cn, id);
      labels.set(option, [cn, tw, en]);
      presets.set(id, values);
      group.append(option);
    }
    select.append(group);
  }
  function translate(lang) {
    const index = lang === 'en' ? 2 : lang === 'zh-TW' ? 1 : 0;
    for (const [el, names] of labels) el.label = names[index];
  }
  const wash = document.createElement('div');
  wash.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  canvas.after(wash);
  let active = null;
  function refresh() {
    const preset = presets.get(select.value);
    const k = Number(strength.value) / 100;
    strength.disabled = !preset;
    compare.disabled = !preset || !k;
    document.getElementById('photoPercent').textContent = strength.value + '%';
    active = null;
    if (preset && k && !compare.checked) {
      const [b,c,s,sep,hue,gray,top,bottom,alpha] = preset;
      const scale = n => 1 + (n / 100 - 1) * k;
      const filter = `brightness(${scale(b)}) contrast(${scale(c)}) saturate(${scale(s)}) sepia(${sep*k}%) hue-rotate(${hue*k}deg) grayscale(${gray*k}%)`;
      active = {filter, top, bottom, opacity: alpha*k};
    }
    canvas.style.filter = active?.filter || '';
    canvas.style.backgroundColor = active ? background() : '';
    wash.hidden = !active;
    if (active) {
      wash.style.background = `linear-gradient(${active.top}, ${active.bottom})`;
      wash.style.opacity = active.opacity;
    }
  }
  select.onchange = () => { compare.checked = false; refresh(); };
  strength.oninput = () => { compare.checked = false; refresh(); };
  compare.onchange = refresh;
  refresh();
  return {translate, refresh, apply(ctx,w,h) {
    if (!active) return;
    // Canvas drawImage snapshots its source before writing, including self-draws.
    ctx.save();
    ctx.filter = active.filter;
    ctx.drawImage(ctx.canvas,0,0);
    ctx.filter = 'none';
    const gradient = ctx.createLinearGradient(0,0,0,h);
    gradient.addColorStop(0,active.top); gradient.addColorStop(1,active.bottom);
    ctx.globalAlpha = active.opacity;
    ctx.fillStyle = gradient; ctx.fillRect(0,0,w,h);
    ctx.restore();
  }};
}
