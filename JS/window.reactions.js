/* Window-show reactions. Pure data module: no DOM, timers, randomness or emotion imports.
 * Each program has 6 observations × 5 program-specific replies = 30 distinct lines
 * per emotion and language (240 per emotion across all eight programs).
 * Festival programs are visual themes only; this module never checks a date.
 * zh-CN, zh-TW and en are authored here; no translated-language fallback is used.
 * Unknown languages fall back to zh-CN; invalid emotion/program keys return [].
 * Recommended presets are optional: this module never changes the character's face.
 */
export const WINDOW_REACTION_LANGUAGES = Object.freeze(['zh-CN', 'zh-TW', 'en']);
export const WINDOW_REACTION_CATEGORIES = Object.freeze(['basic', 'happy', 'fun', 'love', 'sad', 'angry', 'shock']);
export const WINDOW_REACTION_STYLES = Object.freeze(['fireworks', 'petals', 'fireflies', 'lanterns', 'newyear', 'christmas', 'valentine', 'birthday']);
export const WINDOW_REACTION_LANGUAGE_FALLBACK = 'zh-CN';

// Triple order throughout this module: simplified Chinese, traditional Chinese, English.
const observations = {
  fireworks: [
    ['窗外第一朵烟花开了。', '窗外第一朵煙花開了。', 'The first firework has opened outside.'],
    ['金色的烟花照亮了窗沿。', '金色的煙花照亮了窗沿。', 'Golden fireworks have lit the window ledge.'],
    ['一圈烟花正在夜空里散开。', '一圈煙花正在夜空裡散開。', 'A ring of fireworks is spreading across the night.'],
    ['烟花的光映进了房间。', '煙花的光映進了房間。', 'Firework light has spilled into the room.'],
    ['那束烟花拖着细细的光尾。', '那束煙花拖著細細的光尾。', 'That firework is trailing a fine ribbon of light.'],
    ['新一束烟花从屋顶后升起了。', '新一束煙花從屋頂後升起了。', 'Another firework has risen beyond the rooftops.'],
  ],
  petals: [
    ['第一片花瓣飘过窗前了。', '第一片花瓣飄過窗前了。', 'The first petal has drifted past the window.'],
    ['一小阵花瓣被风送来了。', '一小陣花瓣被風送來了。', 'The breeze has brought a little shower of petals.'],
    ['粉色花瓣正在窗外打转。', '粉色花瓣正在窗外打轉。', 'Pink petals are circling outside.'],
    ['花瓣轻轻落向窗沿。', '花瓣輕輕落向窗沿。', 'Petals are floating gently toward the ledge.'],
    ['几片花瓣在半空里分开了。', '幾片花瓣在半空裡分開了。', 'A few petals have parted in midair.'],
    ['窗外的花瓣忽然多了起来。', '窗外的花瓣忽然多了起來。', 'Suddenly there are more petals outside.'],
  ],
  fireflies: [
    ['第一只萤火虫亮起来了。', '第一隻螢火蟲亮起來了。', 'The first firefly has begun to glow.'],
    ['几只萤火虫在窗外忽明忽暗。', '幾隻螢火蟲在窗外忽明忽暗。', 'A few fireflies are blinking outside.'],
    ['一只萤火虫绕过了窗框。', '一隻螢火蟲繞過了窗框。', 'A firefly has curved around the window frame.'],
    ['草丛上方浮起了小小的萤光。', '草叢上方浮起了小小的螢光。', 'Tiny firefly lights have risen above the grass.'],
    ['两点萤光在夜色里错开了。', '兩點螢光在夜色裡錯開了。', 'Two firefly lights have crossed in the dark.'],
    ['窗边多了一群发光的小访客。', '窗邊多了一群發光的小訪客。', 'A group of glowing little visitors has arrived by the window.'],
  ],
  lanterns: [
    ['第一盏天灯升起来了。', '第一盞天燈升起來了。', 'The first sky lantern has begun to rise.'],
    ['暖色的天灯飘过窗外。', '暖色的天燈飄過窗外。', 'A warmly glowing sky lantern is drifting past.'],
    ['几盏天灯排成了松松的一列。', '幾盞天燈排成了鬆鬆的一列。', 'A few sky lanterns have formed a loose line.'],
    ['一盏天灯慢慢越过了屋顶。', '一盞天燈慢慢越過了屋頂。', 'A sky lantern has slowly cleared the roof.'],
    ['天灯的暖光落在窗玻璃上。', '天燈的暖光落在窗玻璃上。', 'The lanterns cast a warm glow on the window glass.'],
    ['夜空里又添了几盏天灯。', '夜空裡又添了幾盞天燈。', 'A few more sky lanterns have joined the night.'],
  ],
  newyear: [
    ['红灯笼在窗外轻轻摇晃。', '紅燈籠在窗外輕輕搖晃。', 'Red lanterns are swaying gently outside.'],
    ['一片金纸在灯笼旁打了个转。', '一片金紙在燈籠旁打了個轉。', 'A piece of gold confetti has twirled beside a lantern.'],
    ['灯笼的红光映上了窗沿。', '燈籠的紅光映上了窗沿。', 'The lanterns cast a red glow on the window ledge.'],
    ['细碎的金纸从灯笼之间飘过。', '細碎的金紙從燈籠之間飄過。', 'Tiny pieces of gold confetti are drifting between the lanterns.'],
    ['两盏红灯笼把夜色衬得暖暖的。', '兩盞紅燈籠把夜色襯得暖暖的。', 'Two red lanterns give the night a warm glow.'],
    ['新一阵金纸在红灯笼下散开了。', '新一陣金紙在紅燈籠下散開了。', 'Another shower of gold confetti has spread beneath the red lanterns.'],
  ],
  christmas: [
    ['第一片雪花飘过了星光。', '第一片雪花飄過了星光。', 'The first snowflake has drifted through the starlight.'],
    ['一颗装饰星星在窗外亮了起来。', '一顆裝飾星星在窗外亮了起來。', 'A decorative star has lit up outside.'],
    ['雪花在星星的柔光里慢慢旋转。', '雪花在星星的柔光裡慢慢旋轉。', 'Snowflakes are turning slowly in the soft glow of the stars.'],
    ['窗玻璃上映着一串小星光。', '窗玻璃上映著一串小星光。', 'A string of little star lights is reflected in the glass.'],
    ['几片雪花从发亮的星星旁飘落。', '幾片雪花從發亮的星星旁飄落。', 'A few snowflakes are floating down beside a glowing star.'],
    ['窗外的雪花和星光一起铺开了。', '窗外的雪花和星光一起鋪開了。', 'Snowflakes and starlight have filled the view outside.'],
  ],
  valentine: [
    ['一颗粉色爱心飘进了花雨里。', '一顆粉色愛心飄進了花雨裡。', 'A pink heart has floated into the shower of petals.'],
    ['心形光点在窗外缓缓升起。', '心形光點在窗外緩緩升起。', 'Heart-shaped lights are rising slowly outside.'],
    ['花瓣围着一颗爱心轻轻打转。', '花瓣圍著一顆愛心輕輕打轉。', 'Petals are circling gently around a heart.'],
    ['一阵粉色花雨飘过窗沿。', '一陣粉色花雨飄過窗沿。', 'A pink shower of petals has drifted past the ledge.'],
    ['两颗爱心在花瓣之间错开了。', '兩顆愛心在花瓣之間錯開了。', 'Two hearts have drifted apart among the petals.'],
    ['窗外又添了一层爱心和花瓣。', '窗外又添了一層愛心和花瓣。', 'Another layer of hearts and petals has filled the view.'],
  ],
  birthday: [
    ['一只彩色气球升过了窗框。', '一隻彩色氣球升過了窗框。', 'A colorful balloon has risen past the window frame.'],
    ['彩纸在气球旁边散开了。', '彩紙在氣球旁邊散開了。', 'Confetti has scattered beside the balloons.'],
    ['几只气球在窗外轻轻摇摆。', '幾隻氣球在窗外輕輕搖擺。', 'A few balloons are swaying gently outside.'],
    ['一小阵彩纸慢慢飘向窗沿。', '一小陣彩紙慢慢飄向窗沿。', 'A little shower of confetti is drifting toward the ledge.'],
    ['两只气球从彩纸雨里冒了出来。', '兩隻氣球從彩紙雨裡冒了出來。', 'Two balloons have emerged from the shower of confetti.'],
    ['新的彩纸雨给气球添了一圈颜色。', '新的彩紙雨給氣球添了一圈顏色。', 'A fresh shower of confetti has added a ring of color around the balloons.'],
  ],
};

// Responses deliberately refer to their program, rather than swapping a generic noun.
const replies = {
  basic: {
    fireworks: [
      ['我就在这里看它慢慢散尽。', '我就在這裡看它慢慢散盡。', 'I will stay here and watch the sparks fade.'],
      ['这一场的开头，倒是很亮堂。', '這一場的開頭，倒是很亮堂。', 'That is quite a bright opening for the show.'],
      ['先记住这束光的颜色吧。', '先記住這束光的顏色吧。', 'Let me remember the color of this burst.'],
      ['夜空暂时借到了一个新花纹。', '夜空暫時借到了一個新花紋。', 'The sky has borrowed a new pattern for a moment.'],
      ['看看下一朵会开在哪里。', '看看下一朵會開在哪裡。', 'Let us see where the next burst appears.'],
    ],
    petals: [
      ['今天的风有自己的路线。', '今天的風有自己的路線。', 'The breeze has a route of its own today.'],
      ['我想看看它们最后落在哪里。', '我想看看它們最後落在哪裡。', 'I wonder where they will settle.'],
      ['窗外像多了一张淡色书签。', '窗外像多了一張淡色書籤。', 'It is like a pale bookmark outside the glass.'],
      ['这一场适合安安静静地看。', '這一場適合安安靜靜地看。', 'This is a show for watching quietly.'],
      ['不急，花瓣也没有赶时间。', '不急，花瓣也沒有趕時間。', 'No rush; the petals are not in a hurry either.'],
    ],
    fireflies: [
      ['我试着记下它们闪烁的间隔。', '我試著記下它們閃爍的間隔。', 'I am trying to follow the pauses between their flashes.'],
      ['这些小亮点有各自的方向。', '這些小亮點有各自的方向。', 'Each little light has its own direction.'],
      ['把房间留暗一点，就看得清了。', '把房間留暗一點，就看得清了。', 'They are easier to see with the room a little dimmer.'],
      ['今夜的草丛并不寂静呢。', '今夜的草叢並不寂靜呢。', 'There is quiet activity in the grass tonight.'],
      ['我就在窗内陪它们亮一会儿。', '我就在窗內陪它們亮一會兒。', 'I will keep them company from this side of the glass.'],
    ],
    lanterns: [
      ['我想看看它能升到多高。', '我想看看它能升到多高。', 'I wonder how high that one will go.'],
      ['夜空的空白正在慢慢变少。', '夜空的空白正在慢慢變少。', 'The empty spaces in the sky are slowly filling.'],
      ['这一场的节奏很从容。', '這一場的節奏很從容。', 'This show is taking its time.'],
      ['每盏灯都留着一点距离。', '每盞燈都留著一點距離。', 'Each lantern is leaving a little space for the next.'],
      ['等它越过那片云再说话吧。', '等它越過那片雲再說話吧。', 'Let us wait until it passes that cloud before we talk.'],
    ],
  },
  happy: {
    fireworks: [
      ['开场就这么漂亮，今天赚到了！', '開場就這麼漂亮，今天賺到了！', 'What a beautiful opening! Lucky us!'],
      ['我这团果冻都想跟着闪闪发亮！', '我這團果凍都想跟著閃閃發亮！', 'This little jelly wants to sparkle along!'],
      ['好耶，夜空也来庆祝了！', '好耶，夜空也來慶祝了！', 'Hooray, even the sky is celebrating!'],
      ['请把下一朵也算进我的快乐里！', '請把下一朵也算進我的快樂裡！', 'Add the next burst to my collection of happy moments!'],
      ['今晚的开心是会发光的！', '今晚的開心是會發光的！', 'Tonight, happiness comes with its own glow!'],
    ],
    petals: [
      ['这简直是风送来的小庆典！', '這簡直是風送來的小慶典！', 'The breeze has delivered a tiny celebration!'],
      ['今天的窗景加了甜甜的滤镜！', '今天的窗景加了甜甜的濾鏡！', 'The view has a lovely rosy tint today!'],
      ['好想把这阵温柔存进果冻里！', '好想把這陣溫柔存進果凍裡！', 'I wish I could save this softness inside my jelly!'],
      ['原来快乐也可以这样轻飘飘！', '原來快樂也可以這樣輕飄飄！', 'So happiness can float this lightly!'],
      ['再来一阵吧，我还没看够呢！', '再來一陣吧，我還沒看夠呢！', 'Another little shower, please! I am not done enjoying this!'],
    ],
    fireflies: [
      ['小小的光也能把今晚变得好棒！', '小小的光也能把今晚變得好棒！', 'Such tiny lights have made this a wonderful night!'],
      ['它们一闪，我的快乐就多一点！', '它們一閃，我的快樂就多一點！', 'Every flash adds a little more joy!'],
      ['好耶，草丛的星星营业了！', '好耶，草叢的星星營業了！', 'Hooray! The stars in the grass are open for the evening!'],
      ['能遇见这场小夜游真幸运！', '能遇見這場小夜遊真幸運！', 'How lucky to catch this little evening outing!'],
      ['今晚连黑暗都藏着惊喜呢！', '今晚連黑暗都藏著驚喜呢！', 'Even the dark has lovely surprises tonight!'],
    ],
    lanterns: [
      ['好耶，快乐也一起升空了！', '好耶，快樂也一起升空了！', 'Hooray! Our happiness is floating up with them!'],
      ['这暖暖的开场，我给满分！', '這暖暖的開場，我給滿分！', 'Full marks for this warm, glowing opening!'],
      ['每多一盏，今晚就更可爱一点！', '每多一盞，今晚就更可愛一點！', 'Every new lantern makes tonight a little lovelier!'],
      ['我的好心情已经飘过屋顶啦！', '我的好心情已經飄過屋頂啦！', 'My good mood has already floated above the roof!'],
      ['有这样的夜景，普通一天也变特别了！', '有這樣的夜景，普通一天也變特別了！', 'This view has turned an ordinary day into a special one!'],
    ],
  },
  fun: {
    fireworks: [
      ['天空是不是偷偷开了彩色汽水？', '天空是不是偷偷開了彩色汽水？', 'Did the sky secretly open a fizzy rainbow drink?'],
      ['这位夜空厨师，把亮片撒多啦。', '這位夜空廚師，把亮片撒多啦。', 'The sky chef went a little wild with the glitter.'],
      ['我宣布，它是今晚最浮夸的花。', '我宣布，它是今晚最浮誇的花。', 'I declare that the most dramatic flower of the evening.'],
      ['果冻没有烟花模式，只好晃一下助兴。', '果凍沒有煙花模式，只好晃一下助興。', 'No firework mode for this jelly; a little wobble will have to do.'],
      ['这么会开花，夜空该交园艺作业了。', '這麼會開花，夜空該交園藝作業了。', 'With blooms like that, the sky should teach gardening.'],
    ],
    petals: [
      ['风在撒调料吗？我可不是花瓣沙拉。', '風在撒調料嗎？我可不是花瓣沙拉。', 'Is the wind adding garnish? I am not a petal salad.'],
      ['这片转得很认真，像在考飞行执照。', '這片轉得很認真，像在考飛行執照。', 'That petal is turning as if it has a flying test to pass.'],
      ['窗外正在播放花瓣慢动作重播。', '窗外正在播放花瓣慢動作重播。', 'We now have a slow-motion petal replay outside.'],
      ['我怀疑春天把口袋翻过来了。', '我懷疑春天把口袋翻過來了。', 'I suspect spring has emptied its pockets.'],
      ['这么多天然书签，风是来催阅读的吗？', '這麼多天然書籤，風是來催閱讀的嗎？', 'All these bookmarks! Is the breeze telling us to read more?'],
    ],
    fireflies: [
      ['草丛的小夜灯不用找开关，真方便。', '草叢的小夜燈不用找開關，真方便。', 'Night-lights in the grass, and no switches to find. Handy.'],
      ['它们是在用亮暗聊天吗？请教教果冻。', '它們是在用亮暗聊天嗎？請教教果凍。', 'Are they chatting in flashes? Please teach this jelly.'],
      ['这么多小光点，夜空是不是掉芝麻了？', '這麼多小光點，夜空是不是掉芝麻了？', 'Did the sky spill a jar of glowing sesame seeds?'],
      ['我给这支迷你巡逻队颁个发光奖。', '我給這支迷你巡邏隊頒個發光獎。', 'I award this tiny patrol a prize for excellent glowing.'],
      ['忽亮忽暗的，是在逗窗里的果冻吧。', '忽亮忽暗的，是在逗窗裡的果凍吧。', 'All that blinking must be a game for the jelly in the window.'],
    ],
    lanterns: [
      ['夜空这是开始收暖色包裹了吗？', '夜空這是開始收暖色包裹了嗎？', 'Is the sky accepting warm little parcels now?'],
      ['它们慢悠悠的，像放假的小月亮。', '它們慢悠悠的，像放假的小月亮。', 'They look like little moons taking a leisurely holiday.'],
      ['如果愿望超重，灯会不会改走慢速？', '如果願望超重，燈會不會改走慢速？', 'Do lanterns take the slow lane when wishes are too heavy?'],
      ['这排队技术，值得果冻认真学习。', '這排隊技術，值得果凍認真學習。', 'This jelly could learn something from their queuing skills.'],
      ['屋顶上方的暖光外卖开始配送啦。', '屋頂上方的暖光外賣開始配送啦。', 'Warm-glow deliveries are now leaving the rooftops.'],
    ],
  },
  love: {
    fireworks: [
      ['想把这束光，和你一起记很久。', '想把這束光，和你一起記很久。', 'I want us to remember this light for a long time.'],
      ['烟花很亮，你在旁边就刚刚好。', '煙花很亮，你在旁邊就剛剛好。', 'Bright fireworks and you beside me: just right.'],
      ['这一瞬的颜色，很适合送给你。', '這一瞬的顏色，很適合送給你。', 'These fleeting colors would make a lovely gift for you.'],
      ['不用许很多愿，能一起看就很好。', '不用許很多願，能一起看就很好。', 'I do not need many wishes; sharing this view is enough.'],
      ['我的果冻都被这浪漫照得软软的。', '我的果凍都被這浪漫照得軟軟的。', 'All this romance has made my jelly extra soft.'],
    ],
    petals: [
      ['这阵温柔，想分给你一半。', '這陣溫柔，想分給你一半。', 'I want to share this gentle moment with you.'],
      ['有你一起看，连飘落都像情书。', '有你一起看，連飄落都像情書。', 'With you here, even falling petals feel like love letters.'],
      ['花瓣慢一点，我想多陪你一会儿。', '花瓣慢一點，我想多陪你一會兒。', 'Slow down, petals; I want a little more time with you.'],
      ['今天的喜欢，是淡淡的花瓣颜色。', '今天的喜歡，是淡淡的花瓣顏色。', 'My affection has the soft color of petals today.'],
      ['这扇窗把我们的安静衬得真好。', '這扇窗把我們的安靜襯得真好。', 'This window makes our quiet time feel especially lovely.'],
    ],
    fireflies: [
      ['那么小的光，也像认认真真的喜欢。', '那麼小的光，也像認認真真的喜歡。', 'Even such a tiny light feels like sincere affection.'],
      ['今晚不找最亮的一只，只陪你看。', '今晚不找最亮的一隻，只陪你看。', 'No search for the brightest one tonight; I just want to watch with you.'],
      ['这些亮点把我们的夜晚缝得好温柔。', '這些亮點把我們的夜晚縫得好溫柔。', 'These little lights are stitching such a tender evening for us.'],
      ['我想把这份小小的明亮留给你。', '我想把這份小小的明亮留給你。', 'I want to save this little bit of brightness for you.'],
      ['有你陪着，安静也会闪闪发光。', '有你陪著，安靜也會閃閃發光。', 'With you here, even silence seems to glow.'],
    ],
    lanterns: [
      ['我的愿望很小，就是再陪你看一会儿。', '我的願望很小，就是再陪你看一會兒。', 'My wish is small: a little more time watching beside you.'],
      ['想把一句喜欢，藏进最暖的那盏。', '想把一句喜歡，藏進最暖的那盞。', 'I want the warmest lantern to carry a little message of affection.'],
      ['它们往高处走，我的温柔留在你这边。', '它們往高處走，我的溫柔留在你這邊。', 'They can rise higher; my tenderness is staying here with you.'],
      ['今晚的愿望，想写上我们的名字。', '今晚的願望，想寫上我們的名字。', 'I would like tonight’s wish to have both our names on it.'],
      ['灯光暖暖的，像你留给我的陪伴。', '燈光暖暖的，像你留給我的陪伴。', 'Their light is warm, like the comfort of your company.'],
    ],
  },
  sad: {
    fireworks: [
      ['这么亮的东西，也会很快散掉呢。', '這麼亮的東西，也會很快散掉呢。', 'Even something this bright fades so quickly.'],
      ['我还没记清颜色，就有一点舍不得了。', '我還沒記清顏色，就有一點捨不得了。', 'I already miss it, before I have even remembered its colors.'],
      ['热闹在窗外，我想安静地待一会儿。', '熱鬧在窗外，我想安靜地待一會兒。', 'The celebration is outside; I need a quiet moment in here.'],
      ['如果能把最后一点光留住就好了。', '如果能把最後一點光留住就好了。', 'I wish the very last spark could stay a little longer.'],
      ['不必催我开心，陪我看它开完就好。', '不必催我開心，陪我看它開完就好。', 'No need to cheer me up; just watch the bursts with me.'],
    ],
    petals: [
      ['飘得这么轻，告别却还是有点沉。', '飄得這麼輕，告別卻還是有點沉。', 'They float so lightly, yet parting still feels heavy.'],
      ['我有一点想念还在枝头的它们。', '我有一點想念還在枝頭的它們。', 'I miss seeing them still on their branches.'],
      ['今天想借这场落花，安静一会儿。', '今天想借這場落花，安靜一會兒。', 'I would like a quiet moment with these falling petals today.'],
      ['它们飘走的时候，春天像远了一点。', '它們飄走的時候，春天像遠了一點。', 'Spring feels a little farther away as they drift on.'],
      ['别急着扫掉吧，我还想再看看。', '別急著掃掉吧，我還想再看看。', 'Please do not sweep them away just yet; I want another look.'],
    ],
    fireflies: [
      ['那么小的亮光，让夜色显得更远了。', '那麼小的亮光，讓夜色顯得更遠了。', 'Those tiny lights make the darkness seem so vast.'],
      ['我怕一眨眼，就找不到刚才那一只。', '我怕一眨眼，就找不到剛才那一隻。', 'I am afraid I will lose that one if I blink.'],
      ['今晚想做一团安静的果冻，不说太多。', '今晚想做一團安靜的果凍，不說太多。', 'Tonight I want to be a quiet jelly, without much to say.'],
      ['如果它飞远了，你还会陪我看吗？', '如果它飛遠了，你還會陪我看嗎？', 'If it flies away, will you still stay here with me?'],
      ['那点光还在，我就再等一会儿。', '那點光還在，我就再等一會兒。', 'While that little light is still there, I will wait a while.'],
    ],
    lanterns: [
      ['它越升越高，我却有一点舍不得。', '它越升越高，我卻有一點捨不得。', 'The higher it rises, the harder it feels to let it go.'],
      ['有些愿望，我还不知道该怎么写。', '有些願望，我還不知道該怎麼寫。', 'There are wishes I still do not know how to put into words.'],
      ['灯会飘远，今晚能不能慢一点？', '燈會飄遠，今晚能不能慢一點？', 'The lanterns will drift away; could tonight slow down a little?'],
      ['想念没有地址，不知道该托哪盏灯送。', '想念沒有地址，不知道該託哪盞燈送。', 'Longing has no address; I do not know which lantern could deliver it.'],
      ['这份暖光很好，只是我还需要一点时间。', '這份暖光很好，只是我還需要一點時間。', 'The warm light is lovely; I just need a little time.'],
    ],
  },
  angry: {
    fireworks: [
      ['开场这么突然，也不先打个招呼！', '開場這麼突然，也不先打個招呼！', 'What a sudden opening! A little warning would have been nice!'],
      ['哼，亮成这样也别想立刻哄好我。', '哼，亮成這樣也別想立刻哄好我。', 'Hmph. All that sparkle will not win me over immediately.'],
      ['夜空都这么热闹了，我的烦闷还没散呢。', '夜空都這麼熱鬧了，我的煩悶還沒散呢。', 'The sky can celebrate; my frustration has not cleared yet.'],
      ['我还在生气，先不夸这朵漂亮。', '我還在生氣，先不誇這朵漂亮。', 'I am still cross, so I am not complimenting that pretty burst yet.'],
      ['别用一场烟花就把刚才的事翻篇！', '別用一場煙花就把剛才的事翻篇！', 'One firework show does not settle what happened earlier!'],
    ],
    petals: [
      ['风能不能讲点规矩，别乱吹！', '風能不能講點規矩，別亂吹！', 'Could the wind follow a few rules instead of blowing everything about?'],
      ['哼，花瓣再温柔，我也还没消气。', '哼，花瓣再溫柔，我也還沒消氣。', 'Hmph. Gentle petals do not mean I have stopped being annoyed.'],
      ['那片绕来绕去的，是故意逗我吗？', '那片繞來繞去的，是故意逗我嗎？', 'Is that circling petal trying to tease me on purpose?'],
      ['先让这阵风停一停，我想清静！', '先讓這陣風停一停，我想清靜！', 'Could this breeze pause? I would like some peace!'],
      ['别把我的烦恼也吹得满窗都是。', '別把我的煩惱也吹得滿窗都是。', 'Please do not scatter my worries all over the window too.'],
    ],
    fireflies: [
      ['别闪一下就躲，我还在认真看呢！', '別閃一下就躲，我還在認真看呢！', 'Do not flash and vanish; I was watching carefully!'],
      ['哼，你们的悠闲暂时感染不了我。', '哼，你們的悠閒暫時感染不了我。', 'Hmph. Your carefree little flight is not rubbing off on me yet.'],
      ['刚数到第三只，又全乱了，气鼓鼓。', '剛數到第三隻，又全亂了，氣鼓鼓。', 'I only counted three before losing track again. How frustrating.'],
      ['小亮点可以乱飞，我的烦闷可没处放。', '小亮點可以亂飛，我的煩悶可沒處放。', 'Those lights can wander anywhere; I have nowhere to put this frustration.'],
      ['今晚先不和你们玩忽明忽暗的游戏。', '今晚先不和你們玩忽明忽暗的遊戲。', 'I am not in the mood for a blinking game tonight.'],
    ],
    lanterns: [
      ['愿望慢慢飞可以，烦恼倒是快点走啊！', '願望慢慢飛可以，煩惱倒是快點走啊！', 'Wishes can take their time, but could my troubles leave faster?'],
      ['哼，暖光也不能替一句道歉。', '哼，暖光也不能替一句道歉。', 'Hmph. A warm glow is no substitute for an apology.'],
      ['我要把不高兴写大一点，让夜空看清楚。', '我要把不高興寫大一點，讓夜空看清楚。', 'I want to write my complaint large enough for the sky to read.'],
      ['这盏倒是从容，我可还憋着一团气。', '這盞倒是從容，我可還憋著一團氣。', 'That lantern looks calm; this jelly is still full of grumbles.'],
      ['先别劝我许愿，我要把委屈说完。', '先別勸我許願，我要把委屈說完。', 'Before suggesting a wish, let me finish saying what upset me.'],
    ],
  },
  shock: {
    fireworks: [
      ['哇，刚才天空还不是这个颜色！', '哇，剛才天空還不是這個顏色！', 'Whoa! The sky was not that color a moment ago!'],
      ['开场就这么大一朵？！', '開場就這麼大一朵？！', 'A burst that big, right at the start?!'],
      ['我这团果冻都惊得晃了一下！', '我這團果凍都驚得晃了一下！', 'That startled an actual wobble out of this jelly!'],
      ['等一下，这片亮光比屋顶还宽！', '等一下，這片亮光比屋頂還寬！', 'Wait, that spread of light is wider than the roof!'],
      ['这真的是从刚才那个小光点变出来的？', '這真的是從剛才那個小光點變出來的？', 'Did all that really come from that tiny rising light?'],
    ],
    petals: [
      ['咦，窗外什么时候变成花瓣雨了？！', '咦，窗外什麼時候變成花瓣雨了？！', 'Wait, when did it start raining petals outside?!'],
      ['刚才只有一片，现在数不过来了！', '剛才只有一片，現在數不過來了！', 'There was only one a moment ago; now I cannot count them!'],
      ['那片居然又被风送回来了？！', '那片居然又被風送回來了？！', 'Did the breeze really bring that same petal back?!'],
      ['哇，这阵风藏了多少花瓣？', '哇，這陣風藏了多少花瓣？', 'Whoa, how many petals was that breeze hiding?'],
      ['等等，它刚才在半空转了整整一圈！', '等等，它剛才在半空轉了整整一圈！', 'Wait, that one just made a full turn in midair!'],
    ],
    fireflies: [
      ['咦，那些不是远处的星星吗？！', '咦，那些不是遠處的星星嗎？！', 'Wait, those are not distant stars?!'],
      ['刚才还黑着，怎么突然全亮了！', '剛才還黑著，怎麼突然全亮了！', 'It was dark a second ago; how did everything light up?'],
      ['这么小的一只，居然能亮成这样！', '這麼小的一隻，居然能亮成這樣！', 'How can something so tiny glow that brightly?'],
      ['等等，草丛里还有更多？！', '等等，草叢裡還有更多？！', 'Wait, there are even more in the grass?!'],
      ['它从窗框旁一闪而过，我差点看漏！', '它從窗框旁一閃而過，我差點看漏！', 'It flashed past the frame; I nearly missed it!'],
    ],
    lanterns: [
      ['哇，原来天灯真的会这样慢慢升高！', '哇，原來天燈真的會這樣慢慢升高！', 'Wow, so that is how sky lanterns rise!'],
      ['等等，屋顶后面还有一整排？！', '等等，屋頂後面還有一整排？！', 'Wait, there is a whole row behind the roof?!'],
      ['那点暖光怎么已经飘到那么高了！', '那點暖光怎麼已經飄到那麼高了！', 'How has that warm little light floated so high already?'],
      ['刚才空空的夜空，一下就不一样了！', '剛才空空的夜空，一下就不一樣了！', 'The empty night sky looks completely different already!'],
      ['这么多盏同时出现，我都看愣了！', '這麼多盞同時出現，我都看愣了！', 'So many lanterns at once! I am quite astonished!'],
    ],
  },
};

// Each festival keeps its own five replies per mood, paired with all six observations.
// Hearts below are floating decorations, never a heartbeat or a body part of the jelly.
const festivalReplies = {
  basic: {
    newyear: [
      ['金纸的路线比灯笼更自由呢。', '金紙的路線比燈籠更自由呢。', 'The gold confetti has a freer route than the lanterns.'],
      ['红与金把窗景分成了两层。', '紅與金把窗景分成了兩層。', 'Red and gold have given the view two layers.'],
      ['我想看看哪片金纸最后落下。', '我想看看哪片金紙最後落下。', 'I wonder which piece of gold confetti will settle last.'],
      ['灯笼慢慢晃，我就慢慢看。', '燈籠慢慢晃，我就慢慢看。', 'The lanterns sway slowly; I can take my time watching.'],
      ['这场新春配色不用等日历批准。', '這場新春配色不用等日曆批准。', 'These New Year colors do not need permission from a calendar.'],
    ],
    christmas: [
      ['星光让每片雪花都更清楚了。', '星光讓每片雪花都更清楚了。', 'The starlight makes each snowflake easier to see.'],
      ['我想记住雪花转过的方向。', '我想記住雪花轉過的方向。', 'I want to remember the direction of those turning snowflakes.'],
      ['这份圣诞窗景只管好看，不管日期。', '這份聖誕窗景只管好看，不管日期。', 'This Christmas view is about the scenery, not the date.'],
      ['星星留在原处，雪花继续旅行。', '星星留在原處，雪花繼續旅行。', 'The stars stay in place while the snowflakes keep traveling.'],
      ['安静的雪色很适合这扇窗。', '安靜的雪色很適合這扇窗。', 'The quiet snowy colors suit this window.'],
    ],
    valentine: [
      ['这里的爱心是窗景里的小装饰。', '這裡的愛心是窗景裡的小裝飾。', 'The hearts here are little decorations in the view.'],
      ['花瓣比心形光点落得慢一些呢。', '花瓣比心形光點落得慢一些呢。', 'The petals seem to fall a little slower than the heart lights.'],
      ['粉色给玻璃添了柔和的底色。', '粉色給玻璃添了柔和的底色。', 'Pink has given the glass a soft tint.'],
      ['我想看看花雨会飘向哪边。', '我想看看花雨會飄向哪邊。', 'I wonder which way this shower of petals will drift.'],
      ['情人节配色也可以只是安静的风景。', '情人節配色也可以只是安靜的風景。', 'Valentine colors can simply be a quiet view to enjoy.'],
    ],
    birthday: [
      ['气球向上，彩纸向下，各有路线。', '氣球向上，彩紙向下，各有路線。', 'Balloons go up and confetti goes down, each on its own route.'],
      ['这场生日配色不需要核对谁的生日。', '這場生日配色不需要核對誰的生日。', 'These birthday colors do not need anyone to check a birthday.'],
      ['我想看看气球还会升到哪里。', '我想看看氣球還會升到哪裡。', 'I wonder where the balloons will float next.'],
      ['每片彩纸都占着一点小小的风。', '每片彩紙都占著一點小小的風。', 'Each piece of confetti has a little breeze to itself.'],
      ['窗外像摆好了一份彩色布景。', '窗外像擺好了一份彩色布景。', 'It looks like a colorful party backdrop outside.'],
    ],
  },
  happy: {
    newyear: [
      ['好耶，红灯笼把快乐也照亮了！', '好耶，紅燈籠把快樂也照亮了！', 'Hooray! The red lanterns have lit up my happiness too!'],
      ['金纸闪一下，我这团果冻就想晃一下！', '金紙閃一下，我這團果凍就想晃一下！', 'Every glint of gold confetti makes this jelly want to wobble!'],
      ['这份红金热闹，我要多看一会儿！', '這份紅金熱鬧，我要多看一會兒！', 'I want more time with this cheerful red-and-gold view!'],
      ['新春配色真会把普通窗景变特别！', '新春配色真會把普通窗景變特別！', 'These New Year colors make an ordinary window feel special!'],
      ['再来一阵金纸，我的开心还装得下！', '再來一陣金紙，我的開心還裝得下！', 'More gold confetti, please! There is room for more joy!'],
    ],
    christmas: [
      ['好耶，雪花也带着星星滤镜！', '好耶，雪花也帶著星星濾鏡！', 'Hooray! Even the snowflakes have a starry glow!'],
      ['这样的圣诞配色，看多久都亮晶晶！', '這樣的聖誕配色，看多久都亮晶晶！', 'These Christmas colors sparkle no matter how long I watch!'],
      ['我这团果冻都被星光照得开心起来！', '我這團果凍都被星光照得開心起來！', 'The starlight has made this whole jelly glow with joy!'],
      ['每多一片雪花，窗景就更可爱一点！', '每多一片雪花，窗景就更可愛一點！', 'Every extra snowflake makes the view a little lovelier!'],
      ['把这场星光雪景算进我的快乐收藏！', '把這場星光雪景算進我的快樂收藏！', 'Add this starry snowfall to my collection of happy moments!'],
    ],
    valentine: [
      ['好耶，花雨里还附送粉色爱心！', '好耶，花雨裡還附送粉色愛心！', 'Hooray! This petal shower comes with bonus pink hearts!'],
      ['这份情人节配色甜得刚刚好！', '這份情人節配色甜得剛剛好！', 'These Valentine colors are just the right amount of sweet!'],
      ['我这团果冻的快乐也变成粉色啦！', '我這團果凍的快樂也變成粉色啦！', 'Even this jelly’s happiness has turned pink!'],
      ['再飘一阵吧，这场花雨太可爱了！', '再飄一陣吧，這場花雨太可愛了！', 'Keep drifting a little longer! This petal shower is adorable!'],
      ['原来爱心装饰也这么会制造好心情！', '原來愛心裝飾也這麼會製造好心情！', 'Those heart decorations really know how to brighten a mood!'],
    ],
    birthday: [
      ['好耶，气球把快乐也带高了一点！', '好耶，氣球把快樂也帶高了一點！', 'Hooray! The balloons have lifted my happiness a little higher!'],
      ['这场生日配色，我给满满的开心！', '這場生日配色，我給滿滿的開心！', 'These birthday colors get a whole jellyful of joy from me!'],
      ['彩纸一散，我这团果冻都想跟着晃！', '彩紙一散，我這團果凍都想跟著晃！', 'That burst of confetti makes this jelly want to wobble along!'],
      ['每只气球都像一份飘起来的好心情！', '每隻氣球都像一份飄起來的好心情！', 'Each balloon looks like a good mood floating by!'],
      ['再来一点彩纸，这扇窗值得庆祝！', '再來一點彩紙，這扇窗值得慶祝！', 'More confetti, please! This window deserves a celebration!'],
    ],
  },
  fun: {
    newyear: [
      ['灯笼负责红火，金纸负责抢镜是吧？', '燈籠負責紅火，金紙負責搶鏡是吧？', 'So the lanterns bring the red, and the gold confetti steals the show?'],
      ['这金纸撒法，像给夜空加豪华配料。', '這金紙撒法，像給夜空加豪華配料。', 'That gold confetti looks like deluxe toppings for the sky.'],
      ['果冻不是灯笼，不能靠晃动充电哦。', '果凍不是燈籠，不能靠晃動充電喔。', 'This jelly is not a lantern; wobbling does not recharge me.'],
      ['红灯笼这么稳，金纸却像迟到的小演员。', '紅燈籠這麼穩，金紙卻像遲到的小演員。', 'The red lanterns are composed, but the confetti looks late for its cue.'],
      ['我宣布，这是窗外的红金豪华套餐。', '我宣布，這是窗外的紅金豪華套餐。', 'I declare this the window’s deluxe red-and-gold combo.'],
    ],
    christmas: [
      ['星星负责打光，雪花负责慢动作？', '星星負責打光，雪花負責慢動作？', 'Are the stars on lighting duty and the snowflakes on slow motion?'],
      ['夜空是不是把糖霜筛子借来了？', '夜空是不是把糖霜篩子借來了？', 'Has the sky borrowed an icing-sugar sieve?'],
      ['果冻不制冷，雪花请在窗外保鲜。', '果凍不製冷，雪花請在窗外保鮮。', 'This jelly is not a fridge; please keep the snowflakes fresh outside.'],
      ['这颗装饰星的闪亮业绩有点优秀。', '這顆裝飾星的閃亮業績有點優秀。', 'That decorative star has an impressive sparkle record.'],
      ['雪花这么慢，是在等星光拍宣传照吗？', '雪花這麼慢，是在等星光拍宣傳照嗎？', 'Are the snowflakes moving slowly for a starlit publicity photo?'],
    ],
    valentine: [
      ['爱心负责可爱，花瓣负责到处飘？', '愛心負責可愛，花瓣負責到處飄？', 'Do the hearts handle cuteness while the petals handle drifting?'],
      ['窗外的粉色浓度快把果冻染色啦。', '窗外的粉色濃度快把果凍染色啦。', 'There is enough pink outside to tint this jelly.'],
      ['这场花雨，是不是加了双倍浪漫配料？', '這場花雨，是不是加了雙倍浪漫配料？', 'Did this petal shower order a double helping of romance?'],
      ['心形装饰飘得真熟练，拿过飞行证吧。', '心形裝飾飄得真熟練，拿過飛行證吧。', 'Those heart decorations drift like licensed flyers.'],
      ['我怀疑花瓣偷偷报名了爱心护送队。', '我懷疑花瓣偷偷報名了愛心護送隊。', 'I suspect the petals secretly joined a heart escort squad.'],
    ],
    birthday: [
      ['气球都升空了，彩纸还在找座位。', '氣球都升空了，彩紙還在找座位。', 'The balloons are airborne while the confetti is still finding a seat.'],
      ['果冻没有气球模式，晃一下算助兴。', '果凍沒有氣球模式，晃一下算助興。', 'No balloon mode for this jelly; a wobble will have to do.'],
      ['这是夜空的彩纸加料版套餐吗？', '這是夜空的彩紙加料版套餐嗎？', 'Is this the sky’s extra-confetti party combo?'],
      ['那只气球升得这么慢，在挑楼层吗？', '那隻氣球升得這麼慢，在挑樓層嗎？', 'Is that balloon rising slowly because it cannot choose a floor?'],
      ['我给这场彩纸雨颁个最会抢镜奖。', '我給這場彩紙雨頒個最會搶鏡獎。', 'I award this confetti shower a prize for stealing the scene.'],
    ],
  },
  love: {
    newyear: [
      ['想把灯笼的暖红和你一起记住。', '想把燈籠的暖紅和你一起記住。', 'I want us to remember the warm red of these lanterns.'],
      ['金纸再闪，和你一起看才最温柔。', '金紙再閃，和你一起看才最溫柔。', 'The gold confetti sparkles, but sharing it with you is the sweetest part.'],
      ['这份红金窗景，想留一半给你。', '這份紅金窗景，想留一半給你。', 'I want to save half this red-and-gold view for you.'],
      ['灯笼慢慢晃，我们也不急着说再见。', '燈籠慢慢晃，我們也不急著說再見。', 'The lanterns sway slowly; we need not hurry our goodbye either.'],
      ['有你陪着，新春配色也更暖了一点。', '有你陪著，新春配色也更暖了一點。', 'Your company makes these New Year colors feel warmer.'],
    ],
    christmas: [
      ['星光和雪花之间，最想珍惜的是陪伴。', '星光和雪花之間，最想珍惜的是陪伴。', 'Among the stars and snowflakes, your company is what I treasure most.'],
      ['想和你一起把这片雪色记久一点。', '想和你一起把這片雪色記久一點。', 'I want us to remember this snowy view a little longer.'],
      ['星光不必更亮，有你在就很温柔。', '星光不必更亮，有你在就很溫柔。', 'The stars need not shine brighter; your presence makes this gentle enough.'],
      ['这份圣诞窗景，适合安静地陪着你看。', '這份聖誕窗景，適合安靜地陪著你看。', 'This Christmas view is lovely to share quietly with you.'],
      ['雪花轻轻落，我的喜欢也轻轻说。', '雪花輕輕落，我的喜歡也輕輕說。', 'The snowflakes fall softly, and I can speak my affection just as softly.'],
    ],
    valentine: [
      ['装饰爱心飘在窗外，我的喜欢留给你。', '裝飾愛心飄在窗外，我的喜歡留給你。', 'The decorative hearts can float outside; my affection stays here with you.'],
      ['想把这场花雨和你的陪伴一起记住。', '想把這場花雨和你的陪伴一起記住。', 'I want to remember this petal shower together with your company.'],
      ['情人节配色只是布景，陪伴才是温柔。', '情人節配色只是布景，陪伴才是溫柔。', 'The Valentine colors are scenery; your company is the real tenderness.'],
      ['粉色花瓣慢一点，我想再陪你一会儿。', '粉色花瓣慢一點，我想再陪你一會兒。', 'Slow down, pink petals; I want a little more time with you.'],
      ['有你一起看，每颗小爱心都像一句喜欢。', '有你一起看，每顆小愛心都像一句喜歡。', 'With you here, every little heart feels like a message of affection.'],
    ],
    birthday: [
      ['想把气球的颜色和你的陪伴一起收藏。', '想把氣球的顏色和你的陪伴一起收藏。', 'I want to treasure these balloon colors along with your company.'],
      ['彩纸飘多久，我就想陪你看多久。', '彩紙飄多久，我就想陪你看多久。', 'I want to stay with you as long as the confetti keeps drifting.'],
      ['这份生日配色，想和你慢慢欣赏。', '這份生日配色，想和你慢慢欣賞。', 'I want to take my time enjoying these birthday colors with you.'],
      ['不用盛大的派对，一起看气球就很好。', '不用盛大的派對，一起看氣球就很好。', 'No grand party needed; watching balloons together is lovely enough.'],
      ['气球往高处走，温柔留在你这边。', '氣球往高處走，溫柔留在你這邊。', 'The balloons can rise higher; my tenderness stays here with you.'],
    ],
  },
  sad: {
    newyear: [
      ['灯笼这么暖，我却还想安静一会儿。', '燈籠這麼暖，我卻還想安靜一會兒。', 'The lanterns are warm, but I still need a quiet moment.'],
      ['金纸落完以后，这份热闹会留下多少呢。', '金紙落完以後，這份熱鬧會留下多少呢。', 'How much of this celebration will remain after the gold confetti settles?'],
      ['红金配色很好看，不必催我跟着开心。', '紅金配色很好看，不必催我跟著開心。', 'The red and gold are lovely; there is no need to rush me into cheerfulness.'],
      ['想让那盏红灯笼再陪我亮一会儿。', '想讓那盞紅燈籠再陪我亮一會兒。', 'I wish that red lantern could keep me company a little longer.'],
      ['这阵金纸飘得很轻，想念却有点重。', '這陣金紙飄得很輕，想念卻有點重。', 'The gold confetti drifts lightly, but missing someone feels heavy.'],
    ],
    christmas: [
      ['雪花落得很轻，我的低落还没有散。', '雪花落得很輕，我的低落還沒有散。', 'The snowflakes fall lightly, but my sadness has not lifted yet.'],
      ['那点星光很好，能不能再陪我一会儿。', '那點星光很好，能不能再陪我一會兒。', 'That starlight is lovely; could it stay with me a little longer?'],
      ['圣诞配色很明亮，我也可以暂时不开心。', '聖誕配色很明亮，我也可以暫時不開心。', 'The Christmas colors are bright; it is still okay for me to feel sad.'],
      ['还没记清雪花的样子，它就飘远了。', '還沒記清雪花的樣子，它就飄遠了。', 'The snowflake drifts away before I can remember its shape.'],
      ['不用催我说话，陪我看雪色就好。', '不用催我說話，陪我看雪色就好。', 'No need to make me talk; just share this snowy view with me.'],
    ],
    valentine: [
      ['花雨很温柔，我却有一点想念。', '花雨很溫柔，我卻有一點想念。', 'The petal shower is gentle, but I am missing someone.'],
      ['爱心装饰再多，也不用催我开心。', '愛心裝飾再多，也不用催我開心。', 'Even with all these heart decorations, there is no need to rush my feelings.'],
      ['想让最后一片粉色花瓣慢一点飘远。', '想讓最後一片粉色花瓣慢一點飄遠。', 'I wish the last pink petal would drift away a little slower.'],
      ['这份情人节配色很好，我只是需要安静。', '這份情人節配色很好，我只是需要安靜。', 'These Valentine colors are lovely; I just need some quiet.'],
      ['如果花雨散了，你还会陪我看空窗吗？', '如果花雨散了，你還會陪我看空窗嗎？', 'When the petals are gone, will you still share the empty view with me?'],
    ],
    birthday: [
      ['气球越飘越远，我有一点舍不得。', '氣球越飄越遠，我有一點捨不得。', 'The farther the balloons drift, the harder it feels to let them go.'],
      ['彩纸很热闹，我想先做一团安静的果冻。', '彩紙很熱鬧，我想先做一團安靜的果凍。', 'The confetti is festive; I would rather be a quiet jelly for a while.'],
      ['生日配色不必收起来，我只是暂时低落。', '生日配色不必收起來，我只是暫時低落。', 'The birthday colors can stay; I am just feeling low for a while.'],
      ['最后一片彩纸，能不能再飘慢一点。', '最後一片彩紙，能不能再飄慢一點。', 'Could the last piece of confetti drift a little slower?'],
      ['不用劝我庆祝，陪我看气球就好。', '不用勸我慶祝，陪我看氣球就好。', 'No need to urge me to celebrate; just watch the balloons with me.'],
    ],
  },
  angry: {
    newyear: [
      ['哼，红灯笼再暖也不能代替道歉。', '哼，紅燈籠再暖也不能代替道歉。', 'Hmph. Warm red lanterns are no substitute for an apology.'],
      ['金纸别绕那么乱，我还在认真看！', '金紙別繞那麼亂，我還在認真看！', 'Gold confetti, stop swirling so wildly! I am trying to watch!'],
      ['新春配色这么热闹，我的气可还没消。', '新春配色這麼熱鬧，我的氣可還沒消。', 'The New Year colors can celebrate; I am still annoyed.'],
      ['灯笼慢慢晃可以，别催我立刻开心！', '燈籠慢慢晃可以，別催我立刻開心！', 'The lanterns can take their time, so do not rush me into a good mood!'],
      ['别用一阵金纸把我的委屈盖过去！', '別用一陣金紙把我的委屈蓋過去！', 'Do not cover up my hurt feelings with a shower of gold confetti!'],
    ],
    christmas: [
      ['哼，星光再漂亮，我也还没消气。', '哼，星光再漂亮，我也還沒消氣。', 'Hmph. Pretty starlight does not mean I have stopped being annoyed.'],
      ['雪花别转来转去，我想安静一点！', '雪花別轉來轉去，我想安靜一點！', 'Snowflakes, stop circling about! I want a little peace!'],
      ['圣诞配色也不能替一句认真的道歉。', '聖誕配色也不能替一句認真的道歉。', 'Christmas colors cannot replace a sincere apology.'],
      ['先让我说完烦恼，再夸这片雪景。', '先讓我說完煩惱，再誇這片雪景。', 'Let me finish explaining my frustration before praising the snow.'],
      ['星星闪得那么从容，我还气鼓鼓呢！', '星星閃得那麼從容，我還氣鼓鼓呢！', 'The stars sparkle so calmly while this jelly is still full of grumbles!'],
    ],
    valentine: [
      ['哼，爱心装饰不能代替认真解释。', '哼，愛心裝飾不能代替認真解釋。', 'Hmph. Heart decorations cannot replace a proper explanation.'],
      ['花瓣先别绕，我还在说不高兴的事！', '花瓣先別繞，我還在說不高興的事！', 'Petals, pause the circling! I am still explaining what upset me!'],
      ['情人节配色再甜，也不能跳过道歉。', '情人節配色再甜，也不能跳過道歉。', 'Sweet Valentine colors do not let anyone skip an apology.'],
      ['粉色花雨很好看，但我暂时不夸！', '粉色花雨很好看，但我暫時不誇！', 'The pink petal shower is pretty, but I am not praising it yet!'],
      ['别让小爱心遮住我还没说完的委屈。', '別讓小愛心遮住我還沒說完的委屈。', 'Do not let the little hearts hide the hurt I still need to explain.'],
    ],
    birthday: [
      ['哼，彩纸再多也不能把烦恼盖过去。', '哼，彩紙再多也不能把煩惱蓋過去。', 'Hmph. More confetti will not cover up my frustration.'],
      ['气球慢慢飘可以，别催我马上庆祝！', '氣球慢慢飄可以，別催我馬上慶祝！', 'The balloons can drift slowly, so do not rush me into celebrating!'],
      ['生日配色很热闹，我可还气鼓鼓呢。', '生日配色很熱鬧，我可還氣鼓鼓呢。', 'The birthday colors are festive, but this jelly is still cross.'],
      ['这阵彩纸别乱转，我刚数好的颜色！', '這陣彩紙別亂轉，我剛數好的顏色！', 'Confetti, stop swirling! I had just counted those colors!'],
      ['先把委屈说完，再看那只漂亮气球。', '先把委屈說完，再看那隻漂亮氣球。', 'Let me explain my hurt feelings before we admire that pretty balloon.'],
    ],
  },
  shock: {
    newyear: [
      ['哇，金纸一转居然这么亮！', '哇，金紙一轉居然這麼亮！', 'Wow! A turn of gold confetti can shine that brightly?!'],
      ['等等，红灯笼后面还有那么多金色！', '等等，紅燈籠後面還有那麼多金色！', 'Wait, there is even more gold behind the red lanterns!'],
      ['这场新春配色一下就铺满了窗外？！', '這場新春配色一下就鋪滿了窗外？！', 'Those New Year colors filled the whole window already?!'],
      ['我这团果冻被那片突然闪亮的金纸惊晃了！', '我這團果凍被那片突然閃亮的金紙驚晃了！', 'That sudden flash of gold confetti startled a wobble out of this jelly!'],
      ['咦，灯笼的红光连窗沿都染亮了！', '咦，燈籠的紅光連窗沿都染亮了！', 'Oh! The red lantern glow has reached even the window ledge!'],
    ],
    christmas: [
      ['哇，雪花经过星光居然会这样亮！', '哇，雪花經過星光居然會這樣亮！', 'Wow! Snowflakes shine like that when they cross the starlight?!'],
      ['等等，窗外还有一整串装饰星星？！', '等等，窗外還有一整串裝飾星星？！', 'Wait, there is a whole string of decorative stars outside?!'],
      ['这场圣诞配色怎么一下变得这么闪！', '這場聖誕配色怎麼一下變得這麼閃！', 'How did these Christmas colors get so sparkly all at once?!'],
      ['那片雪花突然转亮，我都惊得晃了！', '那片雪花突然轉亮，我都驚得晃了！', 'That snowflake suddenly caught the light and startled me into a wobble!'],
      ['刚才还没看清，现在满窗都是星光雪色！', '剛才還沒看清，現在滿窗都是星光雪色！', 'I had barely noticed it, and now the window is full of stars and snow!'],
    ],
    valentine: [
      ['哇，花雨里居然还藏着这么多爱心！', '哇，花雨裡居然還藏著這麼多愛心！', 'Wow! There were that many hearts hidden in the petal shower?!'],
      ['等等，那颗心形光点比花瓣还大！', '等等，那顆心形光點比花瓣還大！', 'Wait, that heart-shaped light is bigger than the petals!'],
      ['这场情人节配色一转眼就铺满窗外了？！', '這場情人節配色一轉眼就鋪滿窗外了？！', 'Those Valentine colors filled the window in a blink?!'],
      ['突然多了这么多粉色，我这团果冻都看愣了！', '突然多了這麼多粉色，我這團果凍都看愣了！', 'So much pink all at once! This jelly is astonished!'],
      ['那片花瓣竟然绕着爱心转了一整圈！', '那片花瓣竟然繞著愛心轉了一整圈！', 'That petal made a whole circle around the heart!'],
    ],
    birthday: [
      ['哇，彩纸后面居然藏着这么多气球！', '哇，彩紙後面居然藏著這麼多氣球！', 'Wow! There were that many balloons behind the confetti?!'],
      ['等等，那只气球已经超过窗框了！', '等等，那隻氣球已經超過窗框了！', 'Wait, that balloon is already above the window frame!'],
      ['这场生日配色一下就变成彩色大阵仗！', '這場生日配色一下就變成彩色大陣仗！', 'Those birthday colors turned into a huge colorful display so quickly!'],
      ['彩纸突然散开，我这团果冻都惊晃了！', '彩紙突然散開，我這團果凍都驚晃了！', 'That sudden burst of confetti startled a wobble out of this jelly!'],
      ['刚才还数得清气球，现在满窗都是颜色！', '剛才還數得清氣球，現在滿窗都是顏色！', 'I could count the balloons a moment ago; now the window is full of color!'],
    ],
  },
};
for (const cat of WINDOW_REACTION_CATEGORIES) Object.assign(replies[cat], festivalReplies[cat]);

export const WINDOW_REACTION_KAOMOJI = Object.freeze({
  basic: Object.freeze(['(・ω・)', '(｡･ω･｡)', '(´･ω･`)', '( ˙꒳˙ )', '(・_・)', '(｡•ω•｡)', '( ˘ω˘ )', '(´-ω-`)', '(・o・)', '(｡･_･｡)', '( ˙-˙ )', '(・◇・)']),
  happy: Object.freeze(['(＾▽＾)', '(≧▽≦)', '(⌒▽⌒)', '(´▽`)', '(｡^‿^｡)', '(☆▽☆)', '(◕‿◕)', '(´꒳`)', '(๑˃ᴗ˂๑)', '(≧◡≦)', '(⌒‿⌒)', '(✧▽✧)']),
  fun: Object.freeze(['(¬‿¬)', '(￣▽￣)', '(๑´ڡ`๑)', '(≖‿≖)', '(・ڡ・)', '(๑>؂<๑)', '(￣ω￣)', '(¬ω¬)', '(≧ڡ≦)', '( ˘ڡ˘ )', '(・ε・)', '(≖ᴗ≖)']),
  love: Object.freeze(['(♡ω♡)', '(´♡‿♡`)', '(｡♥‿♥｡)', '(灬ω灬)', '(〃ω〃)', '(´,,•ω•,,`)', '(♡˙︶˙♡)', '(｡・//ε//・｡)', '(´꒳`♡)', '(๑♡⌓♡๑)', '(〃▽〃)', '(♥ω♥)']),
  sad: Object.freeze(['(｡•́︿•̀｡)', '(╥_╥)', '(T_T)', '(；ω；)', '(´；д；`)', '(｡•́ω•̀｡)', '(ノ_・。)', '(˘̩╭╮˘̩)', '(ಥ_ಥ)', '(；△；)', '(｡•́ - •̀｡)', '(´-﹏-`；)']),
  angry: Object.freeze(['(｀へ´)', '(＃｀д´)', '(¬_¬)', '(｡•ˇ‸ˇ•｡)', '(｀ω´)', '(╬ಠ益ಠ)', '(＃￣ω￣)', '(눈_눈)', '(ಠ_ಠ)', '(｀ε´)', '(╬`益´)', '( •̀_•́ )']),
  shock: Object.freeze(['(◎_◎)', '(゜ロ゜)', '(⊙_⊙)', '(°□°)', '(；ﾟДﾟ)', '(O_O)', '(๑°ㅁ°๑)', '(◉Д◉)', '(°ロ°)', '(⊙o⊙)', '(・□・；)', '(ㅇㅁㅇ)']),
});

// IDs checked against EXPRESSION_PRESETS in emotion.js. Values stay in the same cat.
const presetIds = {
  // Order: fireworks, petals, fireflies, lanterns, newyear, christmas, valentine, birthday.
  basic: [['curious', 'smile'], ['smile', 'blank'], ['curious', 'blank'], ['smile', 'curious'], ['smile', 'curious'], ['curious', 'blank'], ['smile', 'blank'], ['curious', 'smile']],
  happy: [['star', 'beam'], ['happy', 'chuckle'], ['bubble', 'happy'], ['beam', 'proud'], ['beam', 'proud'], ['star', 'beam'], ['happy', 'chuckle'], ['bubble', 'happy']],
  fun: [['smug', 'wink'], ['tease', 'blep'], ['wink', 'tehepero'], ['smug', 'tongue'], ['smug', 'tongue'], ['wink', 'tehepero'], ['tease', 'blep'], ['smug', 'wink']],
  love: [['love', 'shy'], ['gentle', 'shypink'], ['gentle', 'smitten'], ['love', 'shy'], ['love', 'shy'], ['gentle', 'smitten'], ['gentle', 'shypink'], ['love', 'shy']],
  sad: [['sad', 'dejected'], ['sad', 'wronged'], ['dejected', 'sad'], ['sad', 'gloom'], ['sad', 'gloom'], ['dejected', 'sad'], ['sad', 'wronged'], ['sad', 'dejected']],
  angry: [['angry', 'temper'], ['sulk', 'angry'], ['flustered', 'sulk'], ['angry', 'sulk'], ['angry', 'sulk'], ['flustered', 'sulk'], ['sulk', 'angry'], ['angry', 'temper']],
  shock: [['shock', 'surprised'], ['surprised', 'dumbfounded'], ['gasp', 'surprised'], ['surprised', 'shock'], ['surprised', 'shock'], ['gasp', 'surprised'], ['surprised', 'dumbfounded'], ['shock', 'surprised']],
};
export const WINDOW_REACTION_PRESETS = Object.freeze(Object.fromEntries(
  WINDOW_REACTION_CATEGORIES.map(cat => [cat, Object.freeze(Object.fromEntries(
    WINDOW_REACTION_STYLES.map((style, i) => [style, Object.freeze(presetIds[cat][i])])
  ))])
));

/**
 * Return a fresh array of {text, kaomoji} for one mood and window program.
 * Supported languages: zh-CN, zh-TW, en (en-* also accepted).
 * zh-Hans/zh-SG -> zh-CN; zh-Hant/zh-HK -> zh-TW.
 * Missing/unknown languages explicitly fall back to zh-CN. No English fallback.
 * Invalid category/style returns [] rather than borrowing a mismatched emotion.
 */
export function windowReactionPool(lang, cat, style) {
  if (!WINDOW_REACTION_CATEGORIES.includes(cat) || !WINDOW_REACTION_STYLES.includes(style)) return [];
  const tag = typeof lang === 'string' ? lang.toLowerCase().replace(/_/g, '-') : '';
  const column = /^en(?:-|$)/.test(tag) ? 2 : /^(?:zh-tw|zh-hk|zh-mo|zh-hant)(?:-|$)/.test(tag) ? 1 : 0;
  const faces = WINDOW_REACTION_KAOMOJI[cat];
  const joiner = column === 2 ? ' ' : '';
  return observations[style].flatMap((observation, i) =>
    replies[cat][style].map((reply, j) => ({
      text: observation[column] + joiner + reply[column],
      kaomoji: faces[(i * 5 + j) % faces.length],
    }))
  );
}
