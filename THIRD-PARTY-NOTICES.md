> **Important Notice**
> The original source code of this project is released under a **Non-Commercial Source-Available License** (see [LICENSE](./LICENSE)).
> Any commercial use of this project's original code is prohibited.
> Redistribution, repackaging, public hosting or sharing of this project's original code (modified or unmodified) to third parties is also prohibited, even for non-commercial use.
>
> The third-party components listed in this file (libraries, fonts, and assets) are **governed by their own original licenses** and are **not** subject to this project's restrictions. For example, three.js and Twemoji are themselves licensed for commercial use under their upstream licenses — that permission comes from their own terms, not from this project.



# 第三方组件许可

## three.js r187

本项目通过 `index.html` 中的 import map，从本地 `assets/three/` 加载 three.js r187（`three.webgpu.js`、`three.tsl.js`、`three.core.js` 以及 `examples/jsm/` 下的附加模块），页面运行时不请求任何 CDN。

three.js 以 MIT 许可证发布，许可原文如下：

```text
The MIT License

Copyright © 2010-2021 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

```text
@license
Copyright 2010-2021 Three.js Authors
SPDX-License-Identifier: MIT
```

上游项目：<https://threejs.org/> · 源码：<https://github.com/mrdoob/three.js>

## Cannon.js（cannon-es 0.20.0）

- Copyright (c) 2015 cannon.js Authors · MIT · [随包附带的完整许可与免责声明](<JS/vendor/cannon-es.LICENSE>)
- [cannon-es 上游项目](https://github.com/pmndrs/cannon-es) · [对应版本](https://www.npmjs.com/package/cannon-es/v/0.20.0) · [原始 cannon.js 项目](https://github.com/schteppe/cannon.js)
- [本地库](<JS/vendor/cannon-es.js>) 提供 `GSSolver` 和 `Equation`。选择 Cannon.js 后，[项目适配代码](<JS/softbody.cannon.js>) 使用它们计算果冻的拉伸、弯曲和体积变化。默认的 XPBD 求解器由本项目自行实现。
- 复制本库或其重要部分时，须保留上游版权声明和许可声明。该 MIT 许可不适用于本项目自行编写的适配代码。

## AssemblyScript 0.28.8（构建工具）

感谢 [AssemblyScript 项目](https://github.com/AssemblyScript/assemblyscript) 提供 WebAssembly 编译器。编译器使用 [Apache License 2.0](<JS/physics/AssemblyScript.LICENSE>)，只在构建时使用，不随网页加载。网页使用本项目自行编写的计算模块；项目原创代码的授权不变。

## Font Awesome Free

本项目在 `assets/fontawesome/` 保存 Font Awesome Free 6.4.0 的 CSS 与 woff2 字体文件（`css/all.min.css`、`webfonts/`），页面运行时不请求任何 CDN。上游项目：<https://fontawesome.com/> · 源码：<https://github.com/FortAwesome/Font-Awesome>。

- 代码（CSS）采用 MIT License
- 图标素材采用 Creative Commons Attribution 4.0 International（CC BY 4.0）
- 字体文件采用 SIL Open Font License 1.1（OFL-1.1）

## Twemoji

本项目通过 `JS/twemoji.js` 加载 Twemoji 14.0.2 JavaScript 表情解析器。解析器脚本随仓库保存在 `JS/vendor/twemoji.min.js`，页面实际用到的 SVG 图片保存在 `assets/twemoji/svg/`，页面运行时不请求任何 CDN。上游 JavaScript 文件地址：<https://cdn.jsdelivr.net/npm/twemoji@14.0.2/dist/twemoji.min.js>。上游 Twemoji SVG 图片地址：<https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/>。

名称及来源：Twemoji（Twitter Emoji），作者为 Twitter, Inc. 和其他贡献者；本项目使用的版本上游为 <https://github.com/twitter/twemoji/tree/v14.0.2>。JavaScript 代码采用 MIT License（官方许可：<https://github.com/twitter/twemoji/blob/v14.0.2/LICENSE>）；图片素材采用 Creative Commons Attribution 4.0 International（CC BY 4.0，官方许可：<https://github.com/twitter/twemoji/blob/v14.0.2/LICENSE-GRAPHICS>）。图像归属为 Twitter, Inc. 和其他贡献者，本项目原样保存这些图片，未修改图片。CC BY 4.0 许可全文及署名要求：<https://creativecommons.org/licenses/by/4.0/>。

Twemoji JavaScript 代码的 MIT 许可原文如下：

```text
The MIT License (MIT)

Copyright (c) 2020 Twitter, Inc and other contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## 字体资源
> 注意：项目原创代码采用 [LICENSE](<LICENSE>) 中的非商业源码可见许可，并非 MIT。字体文件／网页字体遵循各自独立授权，不适用原创代码的许可限制。下列字体授权记录不替代字体随附的正式许可文件。

当前 [页面样式](<style.css>) 实际引用四个本地字体文件：

| 字体文件 | 页面用途 | 对应说明 |
| --- | --- | --- |
| [BaoTuXiaoBaiTi-2.subset.woff2](<assets/fonts/BaoTuXiaoBaiTi-2.subset.woff2>) | 标题字体 | 包图小白体；文件名标明为子集版本 |
| [jyhphy-2.woff2](<assets/fonts/jyhphy-2.woff2>) | 界面正文字体 | 极影毁片圆 |
| [SetoFont-1.woff2](<assets/fonts/SetoFont-1.woff2>) | 台词主字体 | 濑户字体 |
| [cjkFonts-allseto-v1.11-2.woff2](<assets/fonts/cjkFonts-allseto-v1.11-2.woff2>) | 台词缺字回退字体 | 全濑体（cjkFonts AllSeto），由项目维护者确认字体名称；具体授权仍应以该字体自身的许可文件为准 |

本地字体目录当前未附完整授权文件。下面保留已有来源与授权记录；需要再分发字体前，应核对原始下载包、嵌入／子集化条款，并补齐对应许可。

### 包图小白体
- 授权：免费商用公益字体
- 来源：包图网
- 备注：网页项目内嵌入使用免费商用；不可单独提取字体文件进行二次分发、售卖。

### 极影毁片圆
- 作者：九阳飞羽 (ZeoSeven Fonts)
- 授权：SIL Open Font License 1.1 (OFL-1.1)
- 项目主页：https://fonts.zeoseven.com/items/190/
- OFL协议官方：https://openfontlicense.org/

### 濑户字体（Seto Font / 瀬戸フォント）
- 作者：瀬戸のぞみ（Nozomi Seto）
- 授权：SIL Open Font License 1.1 (OFL‑1.1)
- 历史来源：原 OSDN 项目（现已下线）
- OFL协议官方：https://openfontlicense.org/
- 备注：支持中日文字，允许免费商用、修改分发；禁止单独售卖字体文件，遵循OFL‑1.1全部约束。原项目已于2014年后停止更新维护。

### 全濑体（cjkFonts AllSeto）
- 本地文件：[cjkFonts-allseto-v1.11-2.woff2](<assets/fonts/cjkFonts-allseto-v1.11-2.woff2>)。
- 名称确认：项目维护者确认该文件为全濑体。
- 用途：台词的中文缺字回退，与濑户字体主字体分开加载。
- 字体信息页（项目维护者提供）：[全濑体介绍](https://www.fonts.net.cn/font-32388259555.html)。
- 授权记录：完整许可文件仍待补齐；字体介绍页不替代正式授权，不直接套用原版濑户字体的许可说明。

