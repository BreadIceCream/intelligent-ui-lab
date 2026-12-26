# Phase 1 组件属性验收记录

本轮对应 [component-properties](specs/component-properties/spec.md) 的 4 项要求、8 个场景。检查使用 Windows 桌面 Chrome、固定节点树和本地事件。预览器中选择任意基础组件，切换“默认”和“自定义”即可复查。字段说明见[组件属性表](../../../../fixtures/README.md#自定义属性)。

## 执行结果

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck`、`pnpm build` | TypeScript 检查、Vite 生产构建通过 |
| `pnpm test --maxWorkers=4` | 14 个测试文件，499 项全部通过 |
| `pnpm test:e2e --workers=3` | 49 项全部通过，含 4 项新增属性测试。两项按 30 类循环，覆盖两种样式和两个视口 |
| `openspec validate extend-component-properties --type change --strict` | 通过 |

## 逐项对照

下表从最终一轮 Chrome 的计算样式和几何记录中为每个类型摘取一个指标。箭头表示默认到自定义的变化。每对样本使用相同的预览宽度、内容和事件标识。尺寸单位为 CSS 像素。网格列宽受间距和内边距影响，窄屏两份预设均为单列。

| 类型 | 指标 | 1280px 浅色 | 375px 深色 |
| --- | --- | --- | --- |
| `Box` | 内边距 | 0px → 24px | 0px → 24px |
| `Row` | 主轴分布 | space-between → center | space-between → center |
| `Grid` | 网格列宽 | 308px 308px → 608px | 343px → 295px |
| `Card` | 圆角 | 16px → 8px | 16px → 8px |
| `List` | 条目间距 | 8px → 4px | 8px → 4px |
| `Disclosure` | 摘要字号 | 20px → 22px | 20px → 22px |
| `Divider` | 上边框样式 | solid → dashed | solid → dashed |
| `Heading` | 标题元素 | H2 → H1 | H2 → H1 |
| `Text` | 字号 | 16px → 18px | 16px → 18px |
| `Markdown` | 段间距 | 16px → 8px | 16px → 8px |
| `Image` | 图片宽度 | 656px → 328px | 343px → 171.5px |
| `Icon` | 图标宽度 | 20px → 24px | 20px → 24px |
| `Avatar` | 头像圆角 | 50% → 8px | 50% → 8px |
| `Badge` | 徽标字号 | 12px → 14px | 12px → 14px |
| `CodeBlock` | 代码换行 | pre → pre-wrap | pre → pre-wrap |
| `Value` | 字重 | 600 → 400 | 600 → 400 |
| `Progress` | 轨道高度 | 4px → 8px | 4px → 8px |
| `Table` | 单元格内距 | 8px 12px → 4px 8px | 8px 12px → 4px 8px |
| `BarChart` | 网格线数 | 4 → 0 | 4 → 0 |
| `LineChart` | 网格线数 | 4 → 0 | 4 → 0 |
| `Button` | 按钮宽度 | 96px → 656px | 96px → 343px |
| `Slider` | 滑块高度 | 32px → 40px | 44px → 52px |
| `Stepper` | 加减按钮宽度 | 32px → 40px | 44px → 52px |
| `Input` | 输入高度 | 32px → 40px | 44px → 52px |
| `Textarea` | 文本区高度 | 78px → 170px | 90px → 170px |
| `Checkbox` | 复选框宽度 | 16px → 18px | 16px → 18px |
| `Switch` | 轨道宽度 | 32px → 36px | 32px → 36px |
| `Select` | 触发器高度 | 32px → 40px | 44px → 52px |
| `RadioGroup` | 选项布局 | grid → flex | grid → flex |
| `SegmentedControl` | 分段宽度 | 54px → 324px | 54px → 167.5px |

## 规格场景与证据

| 规格场景 | 验收方法和结果 |
| --- | --- |
| 旧树与显式属性 | [协议矩阵](../../../../packages/protocol/src/optional-properties.test.ts)检查省略时不增加新键，保留选项和显式 false。[渲染器测试](../../../../packages/renderer-react/src/component-properties.test.tsx)逐项核对注入字段。原有组合的温度、食谱和预算联动通过 |
| 非法覆盖 | 提交负步长、原始样式、未注册图标和越界尺寸，诊断命中对应字段。旧滑块值 24、关联读数 48 份和按钮依然可用，修正后恢复。属性文档的 JSON 示例也已通过校验，步长改为 3 时指出 `$.children[0].props.max` |
| 内容与数据 | [浏览器测试](../../../../tests/e2e/component-properties.spec.ts)比较可见元素的具体属性和几何。图表的网格消失、数据保留，图片尺寸和表格对齐改变。两态均展开和收起折叠面板 |
| 组合与窄屏 | 逐项检查页面宽度，另以 375px、根字号 200% 检查长中文、自定义样本恢复和折叠面板。[层级测试](../../../../tests/e2e/ui-tree.spec.ts)继续覆盖嵌套标题、箭头、焦点和缩放 |
| 修改与交付 | 两种样式下操作十类输入和按钮，核对节点、事件标识、载荷、禁用和事件次数。下拉菜单展开验证唯一选项和 Escape 取消。数值步长 4 时从 92 调至 96 |
| 组合计算 | 自定义容器中滑块 20 → 24，读数 40 → 48 份，校验报错后仍能收到按钮事件。渲染器另测小数步长和样式保留 |
| 对照全部组件 | 30 个单项 × 默认及自定义 × 两个视口，共 120 张预览截图，另有 4 张展开菜单截图和 1 张组合截图 |
| 还原和切换 | 还原编辑后的自定义预设仍处于自定义，切换组件回到默认。首轮全量测试中旧用例没有处理丢弃草稿确认，48 项通过、1 项失败。补测取消后保留旧视图和诊断、确认放弃后恢复，两条路径均通过 |

## 复查与边界

完整浏览器输出在根目录 `test-results/e2e/`。查找 `computed-1280-light.json`、`computed-375-dark.json` 及同目录 `screenshots/<类型>/`。每次浏览器测试都会刷新输出。此次另存 `test-results/component-comparison.html` 为内嵌截图的离线快照，测试输出目录不纳入 Git。

每类至少验证一套自定义预设和一套默认预设，不穷举所有属性组合。未进行真机、多浏览器或完整无障碍认证。服务端编译、流式状态和真实模型留待后续阶段。
