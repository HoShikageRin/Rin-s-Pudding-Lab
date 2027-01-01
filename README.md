# 星糖凛的果冻工坊（Pudding Lab）

> 浏览器端的果冻软体模拟器：自选造型、物理参数与材质色彩，戳一戳、拖一拖，看它 Q 弹形变。

~~自己做着玩的 嘿嘿 =w=~~

## ✨ 项目简介

纯前端运行的软质物体模拟小工具。可选动物果冻、云朵团子等模型，自由调整渲染风格、表情、物理属性、材质质感与渐变配色，模拟果冻、软糖、布丁、水球、棉花糖等不同手感，支持戳击、拖拽、掉落、捏合缩放等交互。全部运算在本地浏览器完成。

## 🎯 主要功能

### 🧸 模型与外观
- **模型**：小熊 / 小猫 / 小狗 / 小兔 / 熊猫 / 小猪 / 狐狸 / 老鼠 / 仓鼠 / 绵羊 / 小牛 / 小虎 / 小鹿 / 垂耳兔，以及无耳的云朵团子
- **渲染**：写实果冻透光高光 / 三渲二卡通描边（描边颜色、粗细可调）
- **表情（Canvas 实时手绘）**：53 套预设（基础 / 开心 / 难过 / 生气 / 心动 / 惊讶 / 搞怪），26 种眼型、18 种嘴型、7 种眉型、10 种眼神高光、3 套睫毛，眼型 / 嘴型 / 眉型可单独覆盖预设
- **配色**：11 色可调（描线、瞳色、高光、嘴巴、舌头、腮红、泪滴、怒气、镜框 + 异色瞳）；支持上传本地 PNG / WebP 贴图
- **装饰**：13 种配饰（蝴蝶结 / 小花 / 星星夹 / 创可贴 / 小水滴 / 小芽 / 小樱桃 / 小铃铛 / 细缎带 / 小云朵 / 眼罩 / 敷料垫 / 医用眼罩）、15 种特效（怒气 / 汗滴 / 眼泪 / 闪光 / 爱心 / Zzz / 问号 / 红晕 / 音符 / 晕圈 / 感叹号 / 省略号 / 斜线红晕 / 冒气 / 爆闪）、11 种腮红、4 种眼镜，均可叠加多份并单独调位置 / 大小 / 旋转 / 颜色
- **细节**：自动眨眼（2~5 秒随机）、戳击反应（惊讶眼 + 惊呼嘴）、一键随机表情；配饰与特效按「实例」管理，一个 ID 一个编辑卡，单件可独立上色

### ⚙️ 物理模拟
- 状态：固定（直接戳）/ 自由（拖拽、掉落）
- 两种求解器共用 25 套物理预设：标准果冻、Q 弹软糖、硬质软糖、布丁奶冻、黏土面团、橡胶球、水球、气球、硬块石头、棉花糖等
- 可调：尺寸、软度、回弹、软硬平衡、阻尼、戳击范围 / 力度、波速、形变幅度、重力、塑性形变、摩擦力、网格精细度、拉扯形变程度
- 抓取方式：一片区域（柔和）/ 单个顶点（集中），单点模式能把整块拉成尖顶水滴
- **手感细节**：拖拽松手不会被弹回盘心；侧倒落地按当前倾角算落点、不穿盘；倒地后约 0.6 秒柔和晃回而不是「啪」地立正；体积全程守恒（容差 0.8%）
- **辅助**：帧率 HUD（FPS / 物理节点数 / 状态）、显示网格线框开关、重置果冻按钮

### 🎨 材质与颜色
- 10 套质感预设：透明果冻、奶冻布丁、焦糖布丁、磨砂果冻、玻璃、金属漆、丝绸绒面、虹彩肥皂泡、哑光橡胶、陶瓷；另可细调透射、清漆高光、粗糙度、金属度、IOR、厚度、衰减距离、虹彩强度等
- 果味色系（草莓 / 蓝莓 / 葡萄 / 柠檬 / 青苹果 / 蜜桃 / 西瓜 / 芒果 / 荔枝 / 薄荷）与甜点色系（焦糖 / 咖啡 / 巧克力 / 奶油 / 抹茶 / 香芋），支持顶 / 底 / 耳朵分色与渐变位置、范围调节

### 📸 截图与录制
- 一键存 JPG 截图（不含设置面板，质量 0.94）
- 录 MP4（`MediaRecorder`，Edge / Chrome 出 H.264，其余自动退回 webm）
- 录 GIF（本地逐帧抓取 + 自研调色板量化与 LZW 压缩，默认 520px / 12fps，带帧间差分，体积可省约 2/3）
- 录制时长 1~10 秒可调，状态栏实时显示进度

## 📝 使用说明

1. 在面板选择果冻模型；
2. 切换渲染风格，按需开启描边；
3. 选择表情预设，或上传自定义贴图；
4. 在「果冻手感 → 基础手感 → 物理求解器」选择自写 XPBD（默认）或 Cannon.js，再选预设或微调参数。切换求解器会保留当前预设、参数和形变；
5. 调整材质质感与色彩渐变，打造专属外观；
6. 鼠标 / 触屏戳击或拖拽果冻，观察形变反馈；滚轮缩放，移动端可双指捏合。

## ⚠️ 注意事项

- 所有效果在浏览器本地计算，不上传图片与参数；
- 自定义表情仅在当前会话生效，刷新即重置；无云端存档，刷新后全部恢复默认；
- 参数调到极端值可能出现卡顿，可适当降低全局形变幅度、重力；
- 滚轮缩放为无极连续（向上拉近、向下推远）；
- 改完表情 / 尺寸 / 颜色类参数会先静置约 1.2 秒再开始解算，属正常表现；抓起果冻或戳一下就立刻恢复。

## 🛠 技术要点

- **双求解器软体物理**：XPBD 直接调整网格节点的位置，Cannon.js 通过冲量调整速度。两者共用同一张四面体网格和抓取、碰撞逻辑，回弹与晃动手感有所不同。默认的 XPBD 会自动用 WebAssembly 加速部分物理计算；模块不可用时回到 JavaScript。详见[完整说明](<README.full.md>)。
- **网格生成**（`jelly.gridmesh.js`）：规则三角网格，顶盖与底盘用六方密排播种 + Lloyd 松弛做均匀 Delaunay 三角网（无中心放射辐条，面积变异系数从 21.5% 降到 14.3%），外圈复用主体节点保证边界无缝；默认精度构网约 15ms
- **渲染**：WebGPU 优先，自动回退 WebGL2，右下角徽标显示当前后端，下拉框选择记入 localStorage
- **装饰包裹**（`JS/decowrap.js`）：表情画布按经纬度重采样为 2048×512 包裹贴图，装饰与特效铺满全身并随皮肤一起形变，接缝藏到后脑勺
- **场景**：`JS/scene.worldbox.js` 世界盒（天穹 + 大地圆环 + 远景丘陵环），任何机位都不露白底；盘面有跟随灯光移动的地面光斑（焦散）；道具按表面高度场托在果冻顶面，不会穿透
- **程序化音效**（`audio.js`）：纯 WebAudio 合成，无音频文件；果冻拍击声、53 套表情各自的角色声线、音符旋律、待机音，独立开关与音量，可调音调与角色声延后
- **工程结构**：`index.html` 只留一行 module 入口，逻辑全部在 `JS/`，根目录只剩 `index.html` / `style.css` / `README.md`，运行资源在 `assets/`（`audio`、`fonts`、`icons`、`textures`、`twemoji`），表情参考图与贴图原图在 `old_assets/`

## 📄 第三方许可

项目目前将第三方运行依赖随仓库保存，从本站本地路径加载，不再在运行时从 CDN 获取 three.js、cannon-es、Twemoji 或 Font Awesome。下表中的上游网站仅用于来源与许可查询，不是页面运行时的资源地址。

| 组件 | 当前用途与加载位置 | 许可说明 |
| --- | --- | --- |
| **three.js r187** | WebGPU / WebGL2 渲染；由 [页面 import map](<index.html>) 从 [本地 three.js 资源](<assets/three/>) 加载 | MIT |
| **Cannon.js（cannon-es 0.20.0）** | 可选物理求解器；[适配模块](<JS/softbody.cannon.js>) 引用[本地库](<JS/vendor/cannon-es.js>) | [MIT](<JS/vendor/cannon-es.LICENSE>)，Copyright (c) 2015 cannon.js Authors |
| **Twemoji 14.0.2** | 界面 Emoji 的统一显示；[本地加载模块](<JS/twemoji.js>) 使用随仓库保存的 [解析脚本](<JS/vendor/twemoji.min.js>) 与 [SVG 图片](<assets/twemoji/svg/>)。果冻的手绘五官由 Canvas 绘制，并非 Twemoji 图片 | **JavaScript 代码为 MIT；图片为 CC BY 4.0**，图片署名归 Twitter, Inc. 和其他贡献者 |
| **Font Awesome Free 6.4.0** | 设置面板与按钮图标；[本地样式](<assets/fontawesome/css/all.min.css>) 与 [图标字体](<assets/fontawesome/webfonts/>) | CSS 代码为 MIT；图标素材为 CC BY 4.0；字体为 SIL OFL 1.1 |
| **界面与台词字体** | 包图小白体、极影毁片圆、濑户字体及全濑体（台词中文缺字回退）；文件保存在 [本地字体目录](<assets/fonts/>)，由 [页面样式](<style.css>) 引用 | 分别遵循各自授权，不属于项目原创代码许可；来源与现有授权说明见第三方声明 |

详细来源、署名及已收录的许可原文见 [第三方组件声明](<THIRD-PARTY-NOTICES.md>)。项目原创代码的限制**不会取代第三方组件各自的许可**；第三方组件允许的用途，也不代表本项目原创代码可以同样使用。

## License
This project is **source-available, NON-COMMERCIAL ONLY**.
You may view, locally run and modify the original code solely for personal, non-commercial study.
Commercial use, monetization, selling and integration into commercial products are prohibited. Redistribution, repackaging, publishing, public hosting or sharing copies with third parties — including modified copies and public forks — are also prohibited under the current license.
See [LICENSE](<LICENSE>) for the binding terms and [THIRD-PARTY-NOTICES.md](<THIRD-PARTY-NOTICES.md>) for independent third-party licenses.
> Note: Third-party dependencies (three.js, cannon-es, Twemoji, Font Awesome Free, fonts) retain their original licenses independently.
