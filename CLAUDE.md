# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概览

Visual Prompt Builder 是一个 Manifest V3 浏览器扩展（Chrome / Edge）：向任意普通网页注入 Shadow DOM 悬浮编辑器，用户点选 DOM 元素后自动提取结构与文本，与手写文字混排成提示词并一键复制。扩展不发起任何网络请求，所有数据仅保存在本地 `chrome.storage.local`。

技术栈：WXT 0.21 · React 18 · TypeScript（strict）· Tailwind CSS 4 · Tiptap 2（ProseMirror）· Vitest + happy-dom。

## 常用命令

- `npm install`：安装依赖；`postinstall` 会自动执行 `wxt prepare` 生成 `.wxt/`（package.json）。要求 Node.js ≥ 20（README）。
- `npm run dev`：WXT 开发模式，自动启动 Chrome 并加载扩展、热更新（package.json `dev: wxt`；README）。`npm run dev:edge` 使用 Edge（`wxt -b edge`）。
- `npm run build`：生产构建，产物在 `.output/chrome-mv3`（package.json `build: wxt build`；已实测通过）。`npm run build:edge` 构建 Edge 版本，`npm run zip` 打包（package.json）。
- `npm run compile`：`tsc --noEmit` 类型检查（package.json；已实测通过）。它依赖 `.wxt/tsconfig.json`，若 `.wxt` 缺失需先执行 `npx wxt prepare`。
- `npm run test`：Vitest 全量单元测试（`vitest run`，happy-dom，匹配 `tests/**/*.test.ts`）（package.json、vitest.config.ts；已实测 25 个文件、352 个用例全部通过）。
- `npx vitest run tests/positioning.test.ts`：只运行单个测试文件（已实测）。
- `npm run test:page`：启动本地静态服务器并在 `http://127.0.0.1:4173/test-page.html` 提供手动测试页（package.json、scripts/serve-test-page.mjs；README）。
- `npm run icons`：重新生成 `public/icon/*.png`（package.json、scripts/generate-icons.mjs）。

仓库没有 lint 脚本，也没有 ESLint/Prettier 配置文件；静态检查以 `npm run compile` 为准。

## 架构总览

### 入口与消息流

- `entrypoints/background.ts`：MV3 background，只做消息路由。监听运行时消息，把 `CommandMessage`（`{ type: 'vpb:command', command }`）转发给当前活动标签页的 content script，失败时返回中文错误（无活动标签页、页面不支持注入等）。
- `entrypoints/popup/`：React Popup。采用紧凑竖向三按钮布局（大号「选择元素」、「复制」、「设置」），挂载时仅静默读取 `get-state` 与当前快捷键，不自动打开编辑器也不占常驻状态栏。`actions.ts` 封装 `start-picking` / `stop-picking`、`prepare-copy` + popup 侧写剪贴板 + `complete-copy`、以及 `runtime.openOptionsPage()`；操作结果以轻量临时提示展示。
- `entrypoints/options/`：React 快捷键设置页。读取并保存 `vpb:shortcut:v1` / `vpb:shortcut:area:v1` / `vpb:shortcut:clear:v1` / `vpb:shortcut:screenshot:v1` / `vpb:shortcut:panel:v1`，五个快捷键均支持录制、保存、恢复默认与冲突校验；content script 通过 `storage.onChanged` 即时换用新配置。
- `entrypoints/content/index.ts`：content script 入口，`matches: ['<all_urls>']`、`runAt: 'document_idle'`、`cssInjectionMode: 'ui'`。通过 `createShadowRootUi` 创建宿主 `<visual-prompt-builder-root>`（anchor body、`isolateEvents: true`），在其中挂载 React 编辑器，并把收到的命令转交给 `AppController`。启动时先读取快捷键配置，`pagehide` 时退出选择模式。

### 状态机与控制器

`entrypoints/content/app-controller.ts` 的 `AppController` 是单个标签页内的唯一状态源：

- 模式为 `'hidden' | 'editing' | 'selecting'`，通过 `subscribe` / `getModeSnapshot` 供 React 的 `useSyncExternalStore` 订阅。
- `setMode` 同时驱动 `ElementPicker` 的 `start()` / `stop()`、编辑器自动聚焦和订阅者通知；进入 `selecting` 与 `editing` 都会聚焦输入框。
- 编辑器实例通过 `attachEditor` / `detachEditor` 注册，插入元素、清空、聚焦都经由 controller。
- 快捷键默认值为元素选择 `Alt + Shift + X`（`vpb:shortcut:v1`）、范围选择 `Alt + Shift + Z`（`vpb:shortcut:area:v1`）、清空输入框 `Alt + Shift + C`（`vpb:shortcut:clear:v1`）、保存元素截图 `Alt + Shift + S`（`vpb:shortcut:screenshot:v1`）、呼出/收起输入框面板 `Alt + Shift + E`（`vpb:shortcut:panel:v1`），均可在 options 设置页配置，非法值回退默认。`AppController` 在 `document` 捕获阶段用 `core/shortcut.ts` 的 `matchesShortcut` 精确匹配 `event.code` 与修饰键，忽略 `repeat` 与 `isComposing`；元素选择在 hidden 时直接 `startPicking()`、editing/selecting 之间切换；面板快捷键在输入框隐藏时切到 `editing` 并聚焦（不进入选择模式），输入框已显示时 `close()` 收起并在选择/范围选择态同时退出，由 `togglePanel()` 统一处理。
- 快捷键允许在编辑器聚焦时触发（不再按 `composedPath()` 过滤插件宿主）：进入选择模式后编辑器会自动聚焦，若继续过滤会导致再按无法切回编辑；输入法组合期由 `isComposing` 拦截，录制页也会拒绝 Ctrl/Cmd + C/V/X/Z/A 等常用编辑组合。

### 编辑器数据模型（核心）

编辑器是 Tiptap 文档，唯一自定义节点 `elementBlock`（`entrypoints/content/editor/extensions/ElementBlock.ts`）是**行内原子节点**，完整 `ElementSnapshot` 存在节点 `attrs.snapshot` 中，React NodeView `ElementTag` 只渲染彩色标签。

- 插入逻辑在 `AppController.appendInlineTagAtEnd`：始终追加到文档末尾。`insertSnapshot` 插入 `[elementBlock, 零宽空格+普通空格文本节点]` 并执行 `setTextSelection(appendAt + 3)`；页面路径标签与元素截图仍只插入 `[节点, 零宽空格文本节点]` 并定位到 `appendAt + 2`。改节点结构时必须同步这段偏移计算。
- 零宽空格（`ZERO_WIDTH_SPACE`，`core/constants.ts`）是中文输入法的组合锚点，元素标签后还会自动追加一个普通 ASCII 空格（与零宽空格在同一文本节点内，光标停在空格之后）；导出、复制和字数统计都会过滤零宽空格，导出层会对文本段 trim，因此标签后的自动空格不会产生多余空白或空行，用户文字内部空格保留。
- 标签上显示的编号不是存储数据，而是 `style.css` 里的 CSS counter（`.vpb-element-tag`）按文档顺序生成；删除标签后自动重排。导出时 `buildPromptText` 再按文档顺序重新编号（`【元素 N】`）。
- 标签删除：`ElementTag` / `PagePathTagView` / `ScreenshotThumb` 的叉号统一调用 `editor/delete-tag.ts` 的 `deleteInlineTagNode`，先校验 `getPos()` 与当前位置节点类型，再派发带 `TAG_DELETE_META`（`core/constants.ts`）标记的删除事务；`ImeAnchor` 的防覆盖卫士识别该标记后放行，即使处于中文输入法组合期或 `compositionend` 后 120ms 保护窗口内也不会把被删标签恢复回来。删除事务触发 `onUpdate`，由 controller 的 `syncSelectedBlocks` 同步已选元素蒙版与编号。
- 导出与复制：`core/prompt-builder.ts` 的 `buildPromptText` 按显示顺序遍历顶层 block 的行内内容，混排文字与元素块；`buildCopyText` 在开头加 `页面路径: <pathname+search>`；超过 `MAX_PROMPT_LENGTH`（60000）截断。
- 持久化和复制都以 `editor.getJSON()` 为准。`ElementBlock` 的 `renderHTML` 只输出占位 `span[data-element-block]`，`parseHTML` 不恢复 snapshot，因此 `editor.getHTML()` 不能还原元素数据。

### 元素选择与快照提取

- `picker/element-picker.ts`：类似 DevTools Inspect。在 document 捕获阶段注册 `mousemove`、`mousedown`、`mouseup`、`pointerdown`、`pointerup`、`click`、`keydown`，并监听 window 的 `scroll`（捕获）/ `resize`。选择模式下拦截页面默认行为（click 额外调用 `stopImmediatePropagation`），防止链接跳转、表单提交等误触。
- 目标元素通过 `composedPath()[0]` 解析，因此能穿透 open shadow root；`composedPath()` 包含插件宿主的事件会被忽略。`Ctrl` / `Cmd` 状态在按下阶段记录（`modifierPressed`），点击时决定 `keepActive`，实现连续多选而不退出；`Esc` 取消。
- 高亮层 `picker/highlight-layer.ts` 用独立的 fixed 定位 div（`data-vpb-highlight`）绘制，不修改目标元素任何样式。
- 已选元素蒙版 `picker/selected-overlay.ts`：`SelectedOverlayLayer` 用独立 fixed 节点（`data-vpb-selected`）绘制半透明黑色蒙版与「已选」徽标，不修改目标元素样式；`update(elements, visible)` / `refresh()` / `destroy()` 接口保持兼容。仅当 `visible` 且存在已选元素时保持监听：window 的 `scroll`（捕获）/`resize`/`focus`/`popstate`/`hashchange`、document 的 `visibilitychange`、window 的 `pageshow`/`pagehide`，以及 `MutationObserver`（`childList`/`subtree`/`attributes` 过滤/`characterData`，过滤自身 `data-vpb-selected` 节点避免自触发循环）和 `ResizeObserver`（仅观察已选元素，环境缺失时优雅降级），变化经 rAF 合并后刷新。`refresh` 按每个元素的 `isConnected`、计算样式 `display`/`visibility`、矩形宽高与视口相交动态更新：断开元素移除蒙版与条目并触发回调，隐藏或移出视口只隐藏条目（滚回/恢复可见后重新显示），位置尺寸变化就地写 style（与上次相同则不重复写）。页面隐藏或 `pagehide` 时隐藏蒙版并断开观察器/暂停事件监听，`visibilitychange` 恢复可见或 `pageshow`（含 bfcache）后重新监听并校验；`update(false)`、空元素列表或 `destroy()` 会移除所有事件监听、断开观察器并取消待执行 rAF。断开元素通过构造选项 `onElementsDisconnected` 通知 controller 清理 `selectedElements`/`knownElements` 中对应映射与最近截图目标（不修改编辑器标签/文本与复制结果）。
- 提取链路：`extractor/dom-extractor.ts` 生成快照并截断（HTML 3000 字符 / 6 层、文本 500 字符，剔除 `script`/`noscript`/`style`/样式表 `link`），并用 `core/html-sanitizer.ts` 的 `stripCssAttributes()` 移除所有元素的 `class`/`style` 属性。快照只保留结构、文本与页面元信息，不采集计算样式、class 或选择器。

### 范围选择（拖拽框选）

- `picker/area-picker.ts`：拖拽框选交互控制器。拖拽开始与松手时调用 `collectAreaCandidates` 缓存文档坐标候选矩形（视口矩形 + 滚动偏移），拖拽过程中只做纯矩形比较；实时预览与松手命中都调用 `selectAreaElementsFromCandidates`，并过滤已选元素。
- `picker/area-selection.ts`：命中规则为严格完整包裹，只有 `rectContains(selectionRect, candidate.rect)` 为 true（保留 0.5px 亚像素容差）的元素才进入命中集；不再支持部分相交、擦边或「无完整包含时回退相交元素」。`scope` 为 `top-level` 时在命中集内用 `filterTopLevelElements` 做祖先去重，只保留最外层父元素；`all` 保留全部命中元素；结果经 `dedupeInDocumentOrder` 去重并保持 DOM 顺序。
- `collectAreaCandidates` 排除页面元数据/根容器（`html`/`body`、`main`、`role=main`、`#app/#root` 等及铺满视口的布局壳）、插件覆盖层与隐藏/零尺寸元素；拖拽期间页面滚动只更新选区与预览，不取消拖拽。

### 存储与页面隔离

`core/storage.ts` 统一封装 `wxt/browser` 的 `storage.local`：

- 编辑内容按 `origin + pathname` 隔离（忽略 query 与 hash），键为 `vpb:content:<pageKey>`；窗口状态是全局键 `vpb:window-state:v4`（版本后缀用于废弃旧尺寸数据）；快捷键配置为全局键 `vpb:shortcut:v1`、`vpb:shortcut:area:v1`、`vpb:shortcut:clear:v1`、`vpb:shortcut:screenshot:v1`、`vpb:shortcut:panel:v1`。
- 内容保存防抖 400ms（`pagehide` 时 flush），窗口状态防抖 300ms。
- 复制内容里的页面路径使用 `pathname + search`，与存储键忽略 query 是有意不同的。
- 所有读取都做结构校验并吞掉异常；存储失败不应打断编辑流程。

### 布局与定位

- 尺寸、间距、z-index 等常量集中在 `core/constants.ts`（输入框默认 400×56、圆角 12、层级 `2147483647` / `2147483646` 等）。
- `editor/positioning.ts` 的 `computeAnchoredPosition` 是纯函数：优先放在元素下方（用 `top`），空间不足翻转到上方（用 `bottom`，内容增高时向上扩展），水平居中并夹紧在视口内。
- `editor/App.tsx` 负责窗口：用 `ResizeObserver` 测量编辑区高度，胶囊高度取「用户设定最小高度」与「内容高度 + padding」的较大值，限制在 56px 到视口 42.5% 之间；折叠高度 44px。插入元素后通过 rAF + 80ms 定时器兜底应用锚点位置（后台标签页 rAF 可能被节流）；用户手动拖动或视口 resize 后清除锚点，回退到保存位置；拖动顶部边缘调整高度时锚点仍然生效。

## 关键约定与易踩的坑

1. **保持 Shadow DOM 边界**：content 侧样式只写在 `entrypoints/content/editor/style.css`（由 `mount.tsx` 引入，WXT 以 `cssInjectionMode: 'ui'` 注入 shadow root），不要添加会作用到宿主页面的全局样式。任何 document/window 级监听都要用 `composedPath()` 判断插件宿主并忽略插件内部事件，参考 `ElementPicker.pathContainsPlugin`。`AppController` 的快捷键是唯一例外：它需要在编辑器聚焦时也能切换选择模式或呼出/收起面板，靠 `isComposing` 与录制页的编辑组合黑名单兜底。
2. **ElementBlock 是数据载体**：快照必须保持 JSON 可序列化；不要依赖 `getHTML()` 持久化。修改节点定义时，同步检查 `buildPromptText`、`countElementBlocks` / `countTextCharacters`、插入时的位置偏移、`Editor.tsx` 的统计和 `style.css` 的 counter。
3. **不要改动标签的不可选中语义**：`ElementBlock` 的 `selectable: false` / `draggable: false`，以及用 CSS counter 而非在 NodeView 中订阅 transaction 生成编号，都是为了不破坏中文输入法组合与 ProseMirror 选区；标签旁的零宽空格（以及元素标签后的自动空格）也不能删。
4. **Schema 是刻意压平的**：`Editor.tsx` 禁用了 StarterKit 的 heading、列表、引用、代码块、行内样式等节点。`buildPromptText` 只遍历顶层 block 的行内内容；若要启用嵌套块节点（列表、引用等），必须先扩展导出逻辑，否则嵌套块中的文字会被无分隔地直接拼接、丢失块级结构。
5. **内容加载完成前不要保存**：`Editor.tsx` 用 `loadedRef` 阻止恢复完成前的 `onUpdate` 触发保存，否则会用空文档覆盖已存内容。新增存储键时保持版本化命名，并校验 `doc.type === 'doc'`。
6. **聚焦逻辑有输入法与节流兜底**：`focusEditorSoon` 在 `editor.view.composing` 时等待 `compositionend`，`ensureEditorFocus` 在 60ms 后兜底调用 `view.focus()`（Tiptap 的 focus 依赖 rAF，后台页可能不执行）。重构聚焦时保留这两处。
7. **选择模式的捕获监听优先级很高**：picker 的捕获阶段监听会拦截页面事件，期间新增的全局 click/mousedown 逻辑可能收不到事件。扩展选择交互应接入 `ElementPicker` / `AppController`，不要另起一套 document 监听。
8. **统一使用 `wxt/browser`**：浏览器 API 从 `wxt/browser` 导入（测试也是 mock 这个模块），不要直接用 `chrome.*`。源码统一使用相对路径导入，虽然生成的 `.wxt/tsconfig.json` 提供 `@` 别名，但现有代码未使用。
9. **已知能力边界**：不支持跨 iframe 选择元素，也不支持跨 shadow 边界定位。目标元素在选中瞬间被移除时会抛错并提示，而不是崩溃（README、提取器实现）。快照不包含计算样式、class 或选择器；导出历史快照时 `formatElementSnapshot` 会再次调用 `sanitizeHtml()` 清洗旧 HTML。
10. **权限与注入范围**：manifest 使用 `storage`、`activeTab` 和 `<all_urls>` host 权限（wxt.config.ts）。浏览器内部页面和扩展商店无法注入 content script，background 会返回友好错误；不要假设所有标签页都能响应命令。

## 测试约定

- Vitest 配置在 `vitest.config.ts`：`environment: 'happy-dom'`，只收集 `tests/**/*.test.ts`，没有 setup 文件；测试通过相对路径直接导入源码。
- `tests/ime-anchor.test.ts` 覆盖输入法防覆盖卫与锚点不变量（含带 `TAG_DELETE_META` 的删除事务放行）；`tests/tag-delete.test.ts` 通过真实 Tiptap/React NodeView 点击三个标签的叉号，验证普通状态、组合期与 120ms 保护窗口内均可删除并触发更新；`tests/app-controller.test.ts` 用 picker stub 和基于 `@tiptap/pm/model` 的轻量 editor stub 验证状态机、快捷键（含面板快捷键的显示/收起与选择态退出）、插入位置偏移、聚焦时序以及 DOM 移除已选元素后的选中映射/蒙版清理；`tests/selected-overlay.test.ts` 覆盖蒙版动态刷新（DOM/属性变化、移动/改尺寸/隐藏/移出视口/移除、可见性与 bfcache 恢复、监听与观察器清理、缺少 ResizeObserver 降级）；`tests/shortcut.test.ts` 覆盖快捷键匹配、校验、录制提取、格式化、保留组合与五个默认值；`tests/storage.test.ts` 用 `vi.mock('wxt/browser')` 隔离存储 API；`tests/options-shortcuts.test.ts` / `tests/options-tabs.test.ts` 覆盖设置页五个快捷键的展示、录制、保存、恢复默认、冲突校验与两列网格；`tests/element-picker.test.ts` 通过 spy `document.addEventListener` 验证监听成对增删。
- happy-dom 没有真实布局，`getBoundingClientRect` 等需要按用例手动 stub。新增测试放在 `tests/` 下并以 `.test.ts` 结尾。
