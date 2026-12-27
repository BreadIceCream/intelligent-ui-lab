# 验收记录

## 离线与历史回放

- pnpm typecheck、pnpm build 通过。全量 pnpm test --maxWorkers=3 --testTimeout=20000 通过 65 个文件 1511 项。第一轮有一项页面测试在 5 秒超时，拆分后模型页 39 项在默认时限通过。全量并行复跑使用 20 秒单项上限，未调整运行时资源预算。
- QuickJS 隔离测试、内建入口一致性、原生程序对照、循环与集合、跨块声明及事件原子提交通过。浏览器共 52 项首轮 51 通过，D3 旧用例期望客体可以写 globalThis，更新为明确拒绝、界面和宿主不变及后续正常交互后，隔离和原生程序复跑 8/8。桌面和窄屏通过。见 test-results/quickjs-native-preflight 和 quickjs-native-isolation-rerun。
- node tests/live/check-computation.mjs 重放三份旧失败前缀，进度 0→25%、补货 30→52、工期 6→9。另用 rebuild-view.mjs 重编此前完整的八份真实流，逐片结果与整篇严格编译一致。部分标准数据错误现在要到 QuickJS 求值阶段才能判断，失败时保留已提交版本，未承诺隔离任意运行异常。

## 真实生成

本机批次 quickjs-runtime-v8 使用 gpt-6-luna、CFG、v8 指令。顺序 GROUP SCHEDULE RANGE TEMP FILTER LAB QUOTE OPS POWER CAFE PLAN。11 次主生成均取得完整协议输出，8 题严格通过，3 题部分显示；已发布版本均通过初始执行。合计输入 50257 token、输出 24620 token。没有本地属性替换或额外模型修复，本次无法估计真实模型修复成功率。

- SCHEDULE 用真实双层循环、动态下标、push、展开。2 台 20/19 分钟，3 台 13/13/13，1 台 39。RANGE 去重、无效输入和空态通过。TEMP、FILTER、POWER 的核心检查点通过。
- LAB 费用 16.80→18.48、耗时 82.5 分钟、切换和复制可用。清单首轮脚本未准确定位。QUOTE 金额、复制与重置正确，顶端大数字未固定两位。OPS 7 天总量 52、上海 46、茶 16，空态通过；清空筛选保留天数 7，脚本默认期望 5 天不适用。
- GROUP 单个 JSX 块含多个并列组件，语法隔离；CAFE 视图早于计算声明，依赖组件暂缺；PLAN 动态 icon 被契约拒绝。这三项均属于协议或组件绑定问题，单列后续变更，保留首轮失败。
- 原文、逐片快照、运行和浏览器截图 trace 在 test-results/quickjs-runtime-v8，原始数据未入库。未达成所有业务细节或生产级安全认证。
