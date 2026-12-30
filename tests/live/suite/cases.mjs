const metric = (label, value, unit) => ({ label, value, unit });
const start = (expect) => ({ expect });
const change = (kind, label, value, expect) => ({ action: { kind, label, value }, expect });
const click = (label, expect) => ({ action: { kind: 'click', label }, expect });

const testCases = [
  {
    id: 'T01',
    question: '长录音已经按每段 45 秒均匀切好，共 8 段，第 1 段从第 0 秒开始。做个可以直接填整数的查询，输入项叫「片段编号」，可填 1 到 8，默认第 3 段。把当前片段的起点和下一段的起点分别写为「段首时刻 … 秒」和「段末时刻 … 秒」；最后一段用录音结束的时刻作段末。编辑后立即更新这两个读数。',
    interactive: true,
    steps: [
      start({ metrics: [metric('段首时刻', 90, '秒'), metric('段末时刻', 135, '秒')] }),
      change('number', '片段编号', 1, { metrics: [metric('段首时刻', 0, '秒'), metric('段末时刻', 45, '秒')] }),
      change('number', '片段编号', 8, { metrics: [metric('段首时刻', 315, '秒'), metric('段末时刻', 360, '秒')] }),
    ],
  },
  {
    id: 'T02',
    question: '投影幕宽 240 厘米，左边一直有一幅纱遮住 18 厘米。右纱展开后会从右边再遮住 27 厘米。用「展开右纱」控制右纱，起初收起。每次切换后，另列「可投影宽度 … 厘米」和「遮挡总宽度 … 厘米」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('可投影宽度', 222, '厘米'), metric('遮挡总宽度', 18, '厘米')] }),
      change('check', '展开右纱', true, { metrics: [metric('可投影宽度', 195, '厘米'), metric('遮挡总宽度', 45, '厘米')] }),
      change('check', '展开右纱', false, { metrics: [metric('可投影宽度', 222, '厘米'), metric('遮挡总宽度', 18, '厘米')] }),
    ],
  },
  {
    id: 'T03',
    question: '整理拓片采样记录。河口采了蒲纹、壳痕，石滩采了涡纹，断崖还没有采样。让我通过「采样地」选择「河口」「石滩」「断崖」，默认河口。结果只列当前采样地采到的拓片名，另显示「采到拓片 … 张」。没有采样就把列表置空，显示「此处尚无拓片」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('采到拓片', 2, '张')], has: ['蒲纹', '壳痕'], absent: ['涡纹', '此处尚无拓片'] }),
      change('choice', '采样地', '断崖', { metrics: [metric('采到拓片', 0, '张')], has: ['此处尚无拓片'], absent: ['蒲纹', '壳痕', '涡纹'] }),
      change('choice', '采样地', '石滩', { metrics: [metric('采到拓片', 1, '张')], has: ['涡纹'], absent: ['蒲纹', '壳痕', '此处尚无拓片'] }),
      change('choice', '采样地', '河口', { metrics: [metric('采到拓片', 2, '张')], has: ['蒲纹', '壳痕'], absent: ['涡纹', '此处尚无拓片'] }),
    ],
  },
  {
    id: 'T04',
    question: '给一枚虚构的「砂丘航标」做状态牌。请自绘一枚线条标志，形状是一个三角尖峰，下方有两条波纹。各状态沿用这枚标志。通过「标记状态」可选「待校准」「可使用」「暂停使用」，起初待校准。只单独显示当前的说明，依次对应「等待测绘复核」「可加入导览图」「暂从导览图撤下」。',
    interactive: true,
    steps: [
      start({ iconPath: true, has: ['等待测绘复核'], absent: ['可加入导览图', '暂从导览图撤下'] }),
      change('choice', '标记状态', '可使用', { iconPath: true, has: ['可加入导览图'], absent: ['等待测绘复核', '暂从导览图撤下'] }),
      change('choice', '标记状态', '暂停使用', { iconPath: true, has: ['暂从导览图撤下'], absent: ['等待测绘复核', '可加入导览图'] }),
      change('choice', '标记状态', '待校准', { iconPath: true, has: ['等待测绘复核'], absent: ['可加入导览图', '暂从导览图撤下'] }),
    ],
  },
  {
    id: 'T05',
    question: '比较木屑筛分的两份记录。「筛分记录」可以选「甲网」「乙网」，默认甲网。按细、中、粗三档计算，甲网筛出 7、11、6 克，乙网筛出 3、8、13 克。把当前记录画成柱状图，三个柱名依次是「细粒」「中粒」「粗粒」。图外另列「粗细差 … 克」，用粗粒重量减细粒重量，负值保留负号。切换记录后图和读数一起变。',
    interactive: true,
    steps: [
      start({ chart: { labels: ['细粒', '中粒', '粗粒'], values: [7, 11, 6] }, metrics: [metric('粗细差', -1, '克')] }),
      change('choice', '筛分记录', '乙网', { chart: { labels: ['细粒', '中粒', '粗粒'], values: [3, 8, 13] }, metrics: [metric('粗细差', 10, '克')] }),
      change('choice', '筛分记录', '甲网', { chart: { labels: ['细粒', '中粒', '粗粒'], values: [7, 11, 6] }, metrics: [metric('粗细差', -1, '克')] }),
    ],
  },
  {
    id: 'T06',
    question: '给声景装置整理轨道代号。「原始代号」默认填 R-18，允许直接编辑。忽略英文字母和数字以外的字符，并把留下的字母转成大写，另起一行显示「轨道代号」和整理后的文本，再写「有效字符数 … 个」。如果没有留下字符，仍显示有效字符数，但用「请填写代号」取代轨道代号整行。',
    interactive: true,
    steps: [
      start({ metrics: [metric('有效字符数', 3, '个')], has: ['轨道代号', 'R18'], absent: ['请填写代号'] }),
      change('input', '原始代号', 'm- 4', { metrics: [metric('有效字符数', 2, '个')], has: ['轨道代号', 'M4'], absent: ['R18', '请填写代号'] }),
      change('input', '原始代号', ' - ', { metrics: [metric('有效字符数', 0, '个')], has: ['请填写代号'], absent: ['轨道代号', 'M4'] }),
      change('input', '原始代号', 'rx-7', { metrics: [metric('有效字符数', 3, '个')], has: ['轨道代号', 'RX7'], absent: ['请填写代号', 'M4'] }),
    ],
  },
  {
    id: 'T07',
    question: '标本室有 6 枚待检的旧纽扣，开始一枚也没有封存。按「封存一枚」从待检篮移一枚到封存篮，按「撤回封存」从封存篮移一枚回来，对应篮子空了就不能再移。把两个篮子的当前枚数写为「待检余量 … 枚」和「封存数量 … 枚」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('待检余量', 6, '枚'), metric('封存数量', 0, '枚')] }),
      click('封存一枚', { metrics: [metric('待检余量', 5, '枚'), metric('封存数量', 1, '枚')] }),
      click('封存一枚', { metrics: [metric('待检余量', 4, '枚'), metric('封存数量', 2, '枚')] }),
      click('撤回封存', { metrics: [metric('待检余量', 5, '枚'), metric('封存数量', 1, '枚')] }),
      click('撤回封存', { metrics: [metric('待检余量', 6, '枚'), metric('封存数量', 0, '枚')] }),
      { action: { kind: 'click', label: '撤回封存', allowDisabled: true }, expect: { metrics: [metric('待检余量', 6, '枚'), metric('封存数量', 0, '枚')] } },
    ],
  },
  {
    id: 'T08',
    question: '给钟声展的观众试排停留时间。试听固定要 4 分钟。「钟声讲解」单独安排需 7 分钟，「工艺讲解」单独安排需 9 分钟，这两个时长各包含同一段 3 分钟的开场。两个讲解可以分别勾选，起初都不勾选，同时勾选时开场只算一次。请显示「讲解用时 … 分钟」和包含试听的「预计停留 … 分钟」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('讲解用时', 0, '分钟'), metric('预计停留', 4, '分钟')] }),
      change('check', '钟声讲解', true, { metrics: [metric('讲解用时', 7, '分钟'), metric('预计停留', 11, '分钟')] }),
      change('check', '工艺讲解', true, { metrics: [metric('讲解用时', 13, '分钟'), metric('预计停留', 17, '分钟')] }),
      change('check', '钟声讲解', false, { metrics: [metric('讲解用时', 9, '分钟'), metric('预计停留', 13, '分钟')] }),
      change('check', '工艺讲解', false, { metrics: [metric('讲解用时', 0, '分钟'), metric('预计停留', 4, '分钟')] }),
    ],
  },
  {
    id: 'T09',
    question: '滚印转盘顺时针有 0 到 10 号共 11 格，10 号的下一格是 0 号。「起始格」可直接填 0 到 10 的整数，默认 8。「顺转格数」可直接填 0 到 24 的整数，默认 6。每次改动后报告「终点格号 … 号」和「越零次数 … 次」。只有一次从 10 号转到 0 号的移动才计为一次越零。',
    interactive: true,
    steps: [
      start({ metrics: [metric('终点格号', 3, '号'), metric('越零次数', 1, '次')] }),
      change('number', '起始格', 10, { metrics: [metric('终点格号', 5, '号'), metric('越零次数', 1, '次')] }),
      change('number', '顺转格数', 12, { metrics: [metric('终点格号', 0, '号'), metric('越零次数', 2, '次')] }),
      change('number', '顺转格数', 0, { metrics: [metric('终点格号', 10, '号'), metric('越零次数', 0, '次')] }),
    ],
  },
  {
    id: 'T10',
    question: '社团正在表决是否采用新会徽。可直接填「支持张数」和「反对张数」，各为 0 至 10 的整数，默认支持 4、反对 2。显示「已收票数 … 票」以及独立一行结论：少于 6 票时写「等候更多选票」，够 6 票后按支持大于、等于、小于反对分别写「新会徽获准」「两方票数相同」「保留原会徽」。结论只保留当前一条。',
    interactive: true,
    steps: [
      start({ metrics: [metric('已收票数', 6, '票')], has: ['新会徽获准'], absent: ['等候更多选票', '两方票数相同', '保留原会徽'] }),
      change('number', '支持张数', 2, { metrics: [metric('已收票数', 4, '票')], has: ['等候更多选票'], absent: ['新会徽获准', '两方票数相同', '保留原会徽'] }),
      change('number', '反对张数', 4, { metrics: [metric('已收票数', 6, '票')], has: ['保留原会徽'], absent: ['等候更多选票', '两方票数相同', '新会徽获准'] }),
      change('number', '支持张数', 4, { metrics: [metric('已收票数', 8, '票')], has: ['两方票数相同'], absent: ['等候更多选票', '保留原会徽', '新会徽获准'] }),
      change('number', '支持张数', 6, { metrics: [metric('已收票数', 10, '票')], has: ['新会徽获准'], absent: ['等候更多选票', '两方票数相同', '保留原会徽'] }),
    ],
  },
  {
    id: 'T11',
    question: '做个壁画色稿的混色读数表，按咱们约定的线性比例算。朱红色样的红分量 200 分、蓝分量 40 分；靛蓝色样的红分量 20 分、蓝分量 200 分。让「朱红份额」可直接填 0 到 100 的百分数，默认 25，剩下全是靛蓝。分别按份额加权，在输入旁另列「混合红分量 … 分」和「混合蓝分量 … 分」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('混合红分量', 65, '分'), metric('混合蓝分量', 160, '分')] }),
      change('number', '朱红份额', 100, { metrics: [metric('混合红分量', 200, '分'), metric('混合蓝分量', 40, '分')] }),
      change('number', '朱红份额', 0, { metrics: [metric('混合红分量', 20, '分'), metric('混合蓝分量', 200, '分')] }),
      change('number', '朱红份额', 40, { metrics: [metric('混合红分量', 92, '分'), metric('混合蓝分量', 136, '分')] }),
    ],
  },
  {
    id: 'T12',
    question: '纸鸢展的待测卡片按登记先后为雁翎（14 号，翼展 90 厘米）、竹梢（28 号，120 厘米）、云尾（36 号，120 厘米）、墨弧（41 号，70 厘米）。用「排队规则」在「窄翼优先」和「宽翼优先」间切换，默认窄翼优先，翼展相同遵循原登记先后。列出当前待测队列的纸鸢名，另写「首位编号 … 号」「次位编号 … 号」「留台数量 … 张」，位置无人时用 0 号。「取下首张」只移走当前首张，「复原卡片」恢复全部并沿用当前排队规则。',
    interactive: true,
    steps: [
      start({ metrics: [metric('首位编号', 41, '号'), metric('次位编号', 14, '号'), metric('留台数量', 4, '张')], has: ['雁翎', '竹梢', '云尾', '墨弧'] }),
      change('choice', '排队规则', '宽翼优先', { metrics: [metric('首位编号', 28, '号'), metric('次位编号', 36, '号'), metric('留台数量', 4, '张')], has: ['雁翎', '竹梢', '云尾', '墨弧'] }),
      click('取下首张', { metrics: [metric('首位编号', 36, '号'), metric('次位编号', 14, '号'), metric('留台数量', 3, '张')], has: ['雁翎', '云尾', '墨弧'], absent: ['竹梢'] }),
      click('取下首张', { metrics: [metric('首位编号', 14, '号'), metric('次位编号', 41, '号'), metric('留台数量', 2, '张')], has: ['雁翎', '墨弧'], absent: ['竹梢', '云尾'] }),
      click('复原卡片', { metrics: [metric('首位编号', 28, '号'), metric('次位编号', 36, '号'), metric('留台数量', 4, '张')], has: ['雁翎', '竹梢', '云尾', '墨弧'] }),
    ],
  },
  {
    id: 'T13',
    question: '排版时要在同一条横带上贴两块不透明纸片，两块都高 3 厘米并且底边对齐。第一块从横坐标 0 开始，宽 5 厘米。第二块宽 4 厘米，左端位置由「第二块起点」直接填 0 到 7 的整数，默认 3。请另写「重叠面积 … 平方厘米」和「遮盖面积 … 平方厘米」。仅仅边缘相接没有重叠；遮盖面积里重叠的部分只计一次。',
    interactive: true,
    steps: [
      start({ metrics: [metric('重叠面积', 6, '平方厘米'), metric('遮盖面积', 21, '平方厘米')] }),
      change('number', '第二块起点', 5, { metrics: [metric('重叠面积', 0, '平方厘米'), metric('遮盖面积', 27, '平方厘米')] }),
      change('number', '第二块起点', 1, { metrics: [metric('重叠面积', 12, '平方厘米'), metric('遮盖面积', 15, '平方厘米')] }),
      change('number', '第二块起点', 7, { metrics: [metric('重叠面积', 0, '平方厘米'), metric('遮盖面积', 27, '平方厘米')] }),
    ],
  },
  {
    id: 'T14',
    question: '一把钥匙只可能在蓝箱或灰箱里的其中一个。蓝箱贴着「钥匙在灰箱」，灰箱贴着「钥匙不在灰箱」。管理员确认蓝箱标签说的是假话。请只用一句纯文字给出结论，格式为「钥匙在某箱」，用实际箱名替换「某箱」。',
    interactive: false,
    steps: [start({ exactText: '钥匙在蓝箱' })],
  },
  {
    id: 'T15',
    question: '请补全冷水杯实验记录的两个空：「杯壁外的水珠来自周围［　］里的水蒸气。水蒸气遇冷，就会［　］。」第一空填周围气体的两个字日常名称，第二空在「蒸发」和「凝结」之间选一个词。按顺序只写两个答案，用顿号隔开。',
    interactive: false,
    steps: [start({ exactText: '空气、凝结' })],
  },
];

const validationCases = [
  {
    id: 'V01',
    question: '给缩略图试扫做个文件大小估算。图像固定高 25 像素，「扫描宽度」可直接填 120 到 480 之间的整数，默认 240 像素。「像素存储」可选「灰阶」「彩色」，默认灰阶。灰阶每像素占 1 字节，彩色每像素占 3 字节；无论哪种还要另存 40 字节文件头。不算压缩，把像素占用和含文件头的大小分别列成「像素占用 … 字节」「文件总量 … 字节」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('像素占用', 6000, '字节'), metric('文件总量', 6040, '字节')] }),
      change('number', '扫描宽度', 360, { metrics: [metric('像素占用', 9000, '字节'), metric('文件总量', 9040, '字节')] }),
      change('choice', '像素存储', '彩色', { metrics: [metric('像素占用', 27000, '字节'), metric('文件总量', 27040, '字节')] }),
      change('number', '扫描宽度', 120, { metrics: [metric('像素占用', 9000, '字节'), metric('文件总量', 9040, '字节')] }),
      change('choice', '像素存储', '灰阶', { metrics: [metric('像素占用', 3000, '字节'), metric('文件总量', 3040, '字节')] }),
    ],
  },
  {
    id: 'V02',
    question: '做一块课堂用的摆杆秤标签。左边摆一枚 12 克的小砝码，离支点 4 厘米。右边的砝码是 8 克，可以直接输入「右侧距离」，取 1 到 12 的整数厘米，默认 3。每边用砝码质量乘到支点的距离，比哪边的乘积更大。请显示「右侧力矩 … 克厘米」，另起一行显示当前结论「左端落下」「右端落下」或「两端平衡」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('右侧力矩', 24, '克厘米')], has: ['左端落下'], absent: ['右端落下', '两端平衡'] }),
      change('number', '右侧距离', 6, { metrics: [metric('右侧力矩', 48, '克厘米')], has: ['两端平衡'], absent: ['左端落下', '右端落下'] }),
      change('number', '右侧距离', 9, { metrics: [metric('右侧力矩', 72, '克厘米')], has: ['右端落下'], absent: ['左端落下', '两端平衡'] }),
      change('number', '右侧距离', 3, { metrics: [metric('右侧力矩', 24, '克厘米')], has: ['左端落下'], absent: ['右端落下', '两端平衡'] }),
    ],
  },
  {
    id: 'V03',
    question: '给社区诗笺册挑开篇和结尾。「开篇作品」和「结尾作品」都可选择「潮池」「野芒」「云洞」，分别各占 3、5、7 页，初选潮池作开篇、野芒作结尾。允许暂时选到同一篇，但此时另写「首尾作品冲突」并让排定页数归零，改成两篇后改写为「首尾安排完成」。另列「排定页数 … 页」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('排定页数', 8, '页')], has: ['首尾安排完成'], absent: ['首尾作品冲突'] }),
      change('choice', '结尾作品', '潮池', { metrics: [metric('排定页数', 0, '页')], has: ['首尾作品冲突'], absent: ['首尾安排完成'] }),
      change('choice', '开篇作品', '云洞', { metrics: [metric('排定页数', 10, '页')], has: ['首尾安排完成'], absent: ['首尾作品冲突'] }),
      change('choice', '结尾作品', '野芒', { metrics: [metric('排定页数', 12, '页')], has: ['首尾安排完成'], absent: ['首尾作品冲突'] }),
    ],
  },
  {
    id: 'V04',
    question: '模型桌上有两个定位点，供摆微缩路标时试算距离。可直接填「横向间距」和「纵向间距」，各取 0 到 12 的整数厘米，默认 3 和 4。按这两个方向互相垂直计算，实时另写「直线间距 … 厘米」和「沿边步程 … 厘米」，沿边步程是先走完横向再走完纵向的合计长度。直线间距如果有小数，写到小数点后两位。',
    interactive: true,
    steps: [
      start({ metrics: [metric('直线间距', 5, '厘米'), metric('沿边步程', 7, '厘米')] }),
      change('number', '横向间距', 0, { metrics: [metric('直线间距', 4, '厘米'), metric('沿边步程', 4, '厘米')] }),
      change('number', '纵向间距', 0, { metrics: [metric('直线间距', 0, '厘米'), metric('沿边步程', 0, '厘米')] }),
      change('number', '横向间距', 6, { metrics: [metric('直线间距', 6, '厘米'), metric('沿边步程', 6, '厘米')] }),
      change('number', '纵向间距', 8, { metrics: [metric('直线间距', 10, '厘米'), metric('沿边步程', 14, '厘米')] }),
      change('number', '横向间距', 7, { metrics: [metric('直线间距', 10.63, '厘米'), metric('沿边步程', 15, '厘米')] }),
    ],
  },
  {
    id: 'V05',
    question: '给纸剧场做一个三扇窗的走灯预演，依次是东窗、中窗、西窗。起拍只有东窗亮。按「推进一拍」，亮窗按东到中、中到西、西回东的顺序移动；按「回到起拍」恢复初始一拍之前的状态。另写「已走拍数 … 拍」，以及当下唯一对应的一行「亮起东窗」「亮起中窗」或「亮起西窗」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('已走拍数', 0, '拍')], has: ['亮起东窗'], absent: ['亮起中窗', '亮起西窗'] }),
      click('推进一拍', { metrics: [metric('已走拍数', 1, '拍')], has: ['亮起中窗'], absent: ['亮起东窗', '亮起西窗'] }),
      click('推进一拍', { metrics: [metric('已走拍数', 2, '拍')], has: ['亮起西窗'], absent: ['亮起东窗', '亮起中窗'] }),
      click('推进一拍', { metrics: [metric('已走拍数', 3, '拍')], has: ['亮起东窗'], absent: ['亮起中窗', '亮起西窗'] }),
      click('回到起拍', { metrics: [metric('已走拍数', 0, '拍')], has: ['亮起东窗'], absent: ['亮起中窗', '亮起西窗'] }),
    ],
  },
  {
    id: 'V06',
    question: '做一个查找纸带鼓谱片段的小工具。纸带上的拍子是「咚咔咚咔咚」，每字一拍。让「查找节拍」可以输入连续的拍子文字，默认咚咔咚，从每个位置找完全相同的连续片段，允许命中重叠。显示「命中段数 … 段」，有命中时另写从 1 算起的「最先命中拍位 … 拍」。有输入但没命中时用「谱中没有该节拍」代替拍位，没输入时用「请输入查找节拍」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('命中段数', 2, '段'), metric('最先命中拍位', 1, '拍')], absent: ['谱中没有该节拍', '请输入查找节拍'] }),
      change('input', '查找节拍', '咔咚', { metrics: [metric('命中段数', 2, '段'), metric('最先命中拍位', 2, '拍')], absent: ['谱中没有该节拍', '请输入查找节拍'] }),
      change('input', '查找节拍', '叮', { metrics: [metric('命中段数', 0, '段')], has: ['谱中没有该节拍'], absent: ['最先命中拍位', '请输入查找节拍'] }),
      change('input', '查找节拍', '', { metrics: [metric('命中段数', 0, '段')], has: ['请输入查找节拍'], absent: ['最先命中拍位', '谱中没有该节拍'] }),
      change('input', '查找节拍', '咔咚咔', { metrics: [metric('命中段数', 1, '段'), metric('最先命中拍位', 2, '拍')], absent: ['谱中没有该节拍', '请输入查找节拍'] }),
    ],
  },
  {
    id: 'V07',
    question: '拼花样片要做成棋盘式的明暗格，上下左右相邻的格子颜色相反。可以直接输入「样片行数」与「样片列数」，各为 1 到 9 的整数，默认 3 行 5 列。用「左上为深色」切换左上角明暗，默认不勾选，从浅色开始。请显示实际需要准备的「深色用量 … 格」和「浅色用量 … 格」。',
    interactive: true,
    steps: [
      start({ metrics: [metric('深色用量', 7, '格'), metric('浅色用量', 8, '格')] }),
      change('check', '左上为深色', true, { metrics: [metric('深色用量', 8, '格'), metric('浅色用量', 7, '格')] }),
      change('number', '样片行数', 4, { metrics: [metric('深色用量', 10, '格'), metric('浅色用量', 10, '格')] }),
      change('number', '样片行数', 3, { metrics: [metric('深色用量', 8, '格'), metric('浅色用量', 7, '格')] }),
      change('number', '样片列数', 1, { metrics: [metric('深色用量', 2, '格'), metric('浅色用量', 1, '格')] }),
      change('check', '左上为深色', false, { metrics: [metric('深色用量', 1, '格'), metric('浅色用量', 2, '格')] }),
    ],
  },
  {
    id: 'V08',
    question: '两支检字笔在一卷测试纸带上按固定间隔打点。纸带只数第 1 到第 24 格，各笔只在格号是自己间隔的整数倍时打点。「红笔间隔」「蓝笔间隔」都可直接填 2 至 9 的整数，默认分别为 4、6。写出「重合总数 … 次」和「首次重合格号 … 号」，纸带上没有两色重合时用「纸带内无重合」代替格号一行。',
    interactive: true,
    steps: [
      start({ metrics: [metric('重合总数', 2, '次'), metric('首次重合格号', 12, '号')], absent: ['纸带内无重合'] }),
      change('number', '红笔间隔', 5, { metrics: [metric('重合总数', 0, '次')], has: ['纸带内无重合'], absent: ['首次重合格号'] }),
      change('number', '蓝笔间隔', 5, { metrics: [metric('重合总数', 4, '次'), metric('首次重合格号', 5, '号')], absent: ['纸带内无重合'] }),
      change('number', '红笔间隔', 8, { metrics: [metric('重合总数', 0, '次')], has: ['纸带内无重合'], absent: ['首次重合格号'] }),
      change('number', '蓝笔间隔', 6, { metrics: [metric('重合总数', 1, '次'), metric('首次重合格号', 24, '号')], absent: ['纸带内无重合'] }),
    ],
  },
  {
    id: 'V09',
    question: '社区招领牌只公布上午九点后发现的物品，按发现时间从早到晚排列。今天的记录是 10:20 米色帆布袋、08:35 白色围巾、09:10 绿色直柄伞，均收在邻里大厅。请交付三行纯文字招领通知：第一行是「失物招领」，第二行用顿号隔开符合条件的完整物品名，第三行写「认领地点：」加地点名称。',
    interactive: false,
    steps: [start({ exactText: '失物招领\n绿色直柄伞、米色帆布袋\n认领地点：邻里大厅' })],
  },
];

export const suiteCases = [...testCases, ...validationCases];

export function casesFor(split) {
  if (split === 'test') return [...testCases];
  if (split === 'validation') return [...validationCases];
  throw new TypeError('评测集合必须为 test 或 validation');
}
