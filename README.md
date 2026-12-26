# Intelligence UI Lab

Phase 1 提供 30 个基础组件的默认和自定义预览，以及三个可操作的组合示例。选中一项即可查看或编辑节点树 JSON。控件事件、食材用量、温度换算与出行预算都在本地处理，无需模型密钥或业务服务。

## 启动预览

在项目根目录使用 Node.js 24 和 pnpm 11.22.0 运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端显示的本地地址，默认是 [http://localhost:5173](http://localhost:5173)。按 Ctrl+C 停止预览。

默认打开松饼食谱。通过组件目录切换示例和单项预览。右上角的检查器可以查看、编辑节点树，并核对最近一次事件及事件次数。

1. **松饼食谱**　把份数从 3 调到 6。七项用量同步翻倍，面粉从 150 克变成 300 克，牛奶从 180 毫升变成 360 毫升。
2. **温度换算**　把摄氏温度调到 30，华氏温度应显示 86 °F。查看事件，确认传递的是数值。
3. **出行预算**　展开费用明细，将人数从 2 增至 3。车费、午餐和门票同时更新，总价从 336 元变成 504 元。
4. **基础组件**　在目录里搜索 `Select`，打开“研磨粗细”菜单。用方向键移动高亮，按 Escape 取消，或按 Enter 提交。选中项旁的勾选标记与检查器中的事件可用来核对结果。
5. **对照外观**　搜索 `Disclosure`，切换“默认”和“自定义”，分别展开查看标题层级、边框与间距。打开检查器可在 `props` 中将 `size` 改为 `"sm"`，应用即可查看小尺寸效果。另可搜索 `Slider`，对比按一次方向右键时默认的 92 → 93 和自定义的 92 → 96。
6. **编辑与恢复**　在温度样本的节点树中将滑块 `value` 改为 101，应用后查看诊断与保留的有效界面。改回 30 即可恢复。还原将恢复当前预设，切换到另一组件会打开其默认预设。切换与还原都会清空临时输入和事件，未应用的草稿需要确认后才会丢弃。

图片仅允许使用项目内登记的资源。打开 `Image` 后，在检查器中把 `asset` 从 `coast` 改成 `alpine`，即可更换插图。可选的宽高比为 `16:9`、`4:3` 和 `1:1`。

节点字段与事件约定见[样本说明](fixtures/README.md)。共享校验入口在 `packages/protocol`，React 注册表在 `packages/renderer-react`，组件及视觉样式在 `packages/components` 和 `packages/design-system`。

## 运行检查

```sh
pnpm typecheck
pnpm build
pnpm test
pnpm test:e2e
```

浏览器测试会独立启动本地预览，请保留 `127.0.0.1:4173` 端口。Windows 若已在默认的 Program Files 目录安装 Chrome，测试直接使用该浏览器。其他环境首次运行前请执行 `pnpm exec playwright install chromium`。截图和失败跟踪保存在 `test-results/e2e/`，下次运行时会刷新。

## 项目文档

- [架构设计](docs/architecture.md)
- [组件选型调研与目录](docs/component-inventory.md)
- [30 种组件的自定义属性与默认值](fixtures/README.md#自定义属性)
- [开发流程](docs/development-workflow.md)
- [验收标准](docs/acceptance-criteria.md)
