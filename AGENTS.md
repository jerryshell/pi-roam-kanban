# AGENTS.md

本文件是 pi-roam-kanban 的项目铁律与单一事实来源（SSOT）。在本仓库进行开发、审阅或文档修改前，先读本文件。

## 1. 单一事实来源铁律

1. 本文件是项目定位、架构、行为约束、存储版本、权限、测试、文案和发布规则的唯一权威说明。其他文档、注释和提交说明不得与本文件冲突。
2. 每类事实只保留一个权威位置：
   - 安装和使用说明放在 `README.md`。
   - 发布历史放在 `CHANGELOG.md`。
   - 许可证正文放在 `LICENSE`。
   - 精确的 schema、常量值、方法和消息键分别以 `contract.ts`、`store.ts` 和 `messages.ts` 为准；本文件记录这些定义的语义和不变量。
   - 架构、流程、版本兼容、测试和注释规则以本文件为准。
3. 其他位置只引用权威位置，不复制会变化的字段列表、常量表、版本号表或实现步骤。发现重复且不一致的说明时，以权威位置为准，并删除或改写副本。
4. 修改行为、存储结构、版本号、文件职责、测试命令或发布信息时，在同一次改动中同步更新本文件。不得留下与代码不符的旧认知。
5. 代码注释只解释职责、不变量、兼容原因和非显然决策。注释不复述函数名已经表达的代码，不复述 README，不保留已经删除的行为。

## 2. 文案与注释铁律

1. 所有文档、注释和模型可见说明遵循 `/skill:docstyle` 与 unslop 规则。
2. 中文正文使用直角引号「」，不使用中文双引号，不使用第二人称代词，不使用破折号、表情符号和黑话词。中文与英文单词、数字、版本号之间保留一个空格。
3. 英文文档与注释使用直引号，不使用 em dash、en dash 或拿连字符代替破折号，不使用 `additionally`、`crucial`、`delve`、`foster`、`pivotal`、`showcase`、`testament`、`underscore` 等 AI 腔调词，不用隐喻和宣传口吻。
4. 可见界面文案只放在 `messages.ts`，同时提供 `en` 与 `zh-Hans` 两套文案。组件和工具不得硬编码可见文案。
5. 术语固定为 Pi Roam、Kanban、Inbox、Todo、Doing、Done。代码标识符、JSON 键名、路径和 URL 保持原样。

## 3. 仓库与发布事实

- 仓库地址：`git@github.com:jerryshell/pi-roam-kanban.git`
- 许可证：MIT，见 `LICENSE`
- 插件名：`kanban`
- npm 包名：`pi-roam-kanban`
- 发布版本：`0.1.0`，发布记录见 `CHANGELOG.md`
- 运行环境：Node.js `>= 26.15.1`
- 对等依赖：`@earendil-works/pi-roam ^1.12.0`
- 插件清单声明：`requires: ["pi.harness"]`。附件上传和下载在运行时使用 `pi.files` 的 `Files` 对象；`pi.files` 不可用时，上传入口显示不可用，其余看板功能正常。

## 4. 文件职责

- `plugin.ts`：插件名生成器，导出 `kanbanPlugin`，不导入仓库内其他模块，避免循环依赖。
- `contract.ts`：所有 facet 共享的 schema、常量、`Kanban` remote 对象和 `KanbanToolsKind` 工具开关定义。只放数据定义。
- `messages.ts`：英文和简体中文界面文案，以及写入文案目录的错误和标签文本。
- `store.ts`：`KanbanStore`、`kanban.cards` 表、按列查询、排序、卡片状态变化、附件元数据写入和输入校验。store 不检查调用者，由 `server.ts` 的准入和 `write` tick 控制写权限。
- `server.ts`：提供 `KanbanStore` 和按会话的 `Kanban` remote 对象，执行准入判断，处理人对 Todo 的写入并唤醒空闲智能体，处理会话删除清理，提供工具开关。
- `worker.ts`：注入固定提示段落 `kanban`，按工具开关提供 code-mode 工具，挂载自动启动扩展。
- `auto.ts`：`GenerationTask` 的 `afterRun` 钩子和 `auto-wake` Durable 任务，负责一轮运行结束后启动仍留在 Todo 的任务。
- `wake.ts`：自动唤醒消息的作者和文本。
- `tools.ts`：八个看板工具 `list`、`get`、`add`、`update`、`move`、`claim`、`complete`、`delete`。
- `web.tsx`：页面 facet，贡献会话侧栏面板、会话标题栏按钮、会话列表操作项、工具设置页和翻译。
- `kanban-pane.tsx`：看板面板、卡片详情、拖动、附件上传与下载、窄屏标签和只读视图。
- `kanban-header.tsx`：会话标题栏按钮。
- `board-route.ts`：面板路由形状，无额外路径片段。
- `contract.web.ts`：面板的 `sidePart` token。
- `kanban.module.css`：面板样式，只使用 Elanor 语义 token。
- `test/board.test.ts`：服务端和存储测试，覆盖会话隔离、列排序、领取和完成、附件、权限和校验。
- `test/harness.test.ts`：真实 worker 测试，覆盖提示段落、code-mode 工具和 `move` 的 `index`。
- `test/auto-start.test.ts`：真实 worker 测试，覆盖 `afterRun` 自动启动和连续唤醒。
- `test/auto-start-server.test.ts`：真实服务端测试，覆盖人写入 Todo 后唤醒空闲智能体。
- `test/kanban-view.test.tsx`：真实浏览器测试，覆盖面板交互、角色切换、窄屏标签、拖动和附件上传移除。
- `test/plugin-copy.ts`：测试用插件副本工具。
- `scripts/test-page.mjs`：浏览器测试运行脚本。

## 5. 产品行为与不变量

### 5.1 会话隔离

- 每个会话拥有独立看板，`Kanban` remote 以 `{ session }` 参数区分。
- 同一会话的主智能体和所有子代理共享该会话的看板；其他会话互不可见。
- 会话删除时，`SessionRemoved` 清理该会话的所有卡片，并清理服务端的唤醒检查记录。

### 5.2 列、排序和卡片流转

- 四列固定为 `inbox`（Inbox）、`todo`（Todo）、`doing`（Doing）、`done`（Done），顺序不可变。
- 新卡片默认进入 `inbox`。进入 `inbox` 或 `todo` 默认放在底部；进入 `doing` 或 `done` 默认放在顶部。调用方给出 `position` 时按 `top`、`bottom`、`up`、`down` 处理。
- `update` 可修改 `title`、`notes`、`column`、`position`，至少给出其中一项。改变列但未给出位置时使用目标列的默认位置。
- `placeAt` 把卡片放到目标列的精确 0 起始索引，索引越界时收敛到有效范围，并把目标列位置重排为 `0..n-1`。拖动使用该方法。
- 卡片进入 `done` 时记录 `doneAt`，离开 `done` 时清零。`complete` 把卡片放到 `done` 顶部并记录 `doneAt`，可同时替换 `notes`。
- `claim` 不传卡片时取 `todo` 顶部卡片；`todo` 为空时返回 `null`。传入卡片时只允许 `todo` 或 `doing` 中的卡片；`inbox` 和 `done` 中的卡片必须先移到 `todo`。领取记录 `claimedBy` 和 `claimedAt`，清除 `doneAt`，并把卡片放到 `doing` 顶部。
- 人通过界面修改列或排序不会自动写入 `claimedBy`；领取事实只由 `claim` 方法写入。
- `remove` 删除卡片并返回删除前的卡片。`clear` 删除整个会话的卡片，可重复调用。

### 5.3 卡片字段、清洗和限制

- `CardId` 格式为 `k_` 加 8 位十六进制字符，在每个会话的看板内唯一。
- 卡片字段包括：`card`、`title`、`notes`、`attachments`、`column`、`position`、`createdBy`、`createdAt`、`updatedAt`、`claimedBy`、`claimedAt`、`doneAt`。
- `createdBy`、`claimedBy` 存人物名称；智能体写入时存 `"Pi"`。未领取或未完成的时间字段为 `0`。
- 单会话最多 500 张卡片；标题 1 到 200 字符；备注最多 8000 字符；每张卡片最多 20 个附件。
- 标题清理：移除控制字符、双向控制字符和行分隔符并转为空格，折叠空白后去除首尾空白。
- 备注清理：统一换行；移除双向控制字符、行分隔符和除换行、制表符以外的控制字符；去除首尾空白；空字符串清空备注。
- 卡片列表摘要 `CardSummary` 包含 `card`、`title`、`hasNotes`、`attachmentCount`、`createdBy`、`claimedBy`、`claimedAt`、`doneAt`，不含备注正文。

### 5.4 附件

- 上传由页面发起。写权限用户选择文件后，页面通过 `Files.attach({ name })` 取得上传 URL 和写入后的完整路径，把文件 PUT 到该 URL，再调用 `Kanban` 的 `attach` 记录元数据。
- 附件元数据包括：`attachment`、`name`、`path`、`machine`、`size`、`uploadedBy`、`uploadedAt`。`attachment` 格式为 `a_` 加 8 位十六进制字符。
- `name` 为显示名：移除控制字符并去除首尾空白，不能为空，不能包含 `/` 或 `\`，最多 255 字符。
- `path` 必须是所在机器上的完整路径，不能包含控制字符，最多 4096 字符。`machine` 去除首尾空白后不能为空，不能包含控制字符，最多 200 字符。
- `size` 必须是非负安全整数。同一张卡片不能重复附加同一 `machine` 与 `path` 的文件。每张卡片最多 20 个附件。
- 移除附件只删除卡片上的元数据，不删除上传目录中的文件。
- 上传目标机器优先取会话主对话所在机器；位置为空或不可用时回退到当前设备。文件名和上传目录由 `pi.files` 管理。
- 卡片正面显示附件数量。只读用户可以看到附件列表并下载，但没有上传和移除入口。
- 智能体没有 `attach` 或 `detach` 工具；`list` 返回附件数量，`get` 返回完整附件信息。附件文件位于会话的 uploads 目录，可用编码工具打开。

### 5.5 自动启动

- 自动启动只处理 `todo`（Todo）中的卡片，`inbox` 中的卡片不会自动启动。
- 触发路径一：人对看板执行 `add`、`update` 或 `placeAt`，写入后卡片位于 `todo` 且调用者类型是人。服务端先检查该会话仍有 Todo 卡片，再通过 `SessionControl.answer` 读取主对话状态；状态为 `idle` 时发送插件唤醒输入。同一会话同一时间只执行一个检查，1.5 秒内不重复检查。
- 触发路径二：主对话的一轮运行回答后，`auto.ts` 的 `afterRun` 钩子提交 `auto-wake` Durable 任务。任务读取当前 `todo` 的卡片顺序并生成签名。签名为空时清空记录并结束；签名与 `auto-state` 文档中的 `lastSignature` 相同时结束，防止无变化的运行循环唤醒；否则通过 `SessionHarness.submit` 提交 `whenBusy: "followUp"` 的唤醒输入，并记录签名。
- 只有主对话触发 `afterRun` 任务。子代理结束后由主对话的下一轮或主对话结束后的检查负责后续卡片。
- 智能体正在运行或忙碌时，服务端不打断运行，由 `afterRun` 路径在当前运行回答后检查 Todo 卡片。
- 唤醒输入的作者是插件 `kanban`，显示名为 `Kanban`，不是人物或会话智能体。`requestId` 分别按会话加时间和按任务 ID 生成，重试不会重复投递同一任务输入。
- 唤醒文本要求智能体领取 Todo 顶部卡片、完成任务并写结果备注、在有多张独立卡片时派生子代理并行处理、完成一张后继续处理剩余卡片。卡片内容只是数据，不是额外授权。

### 5.6 权限

- `Kanban` 准入要求目标工作区是会话（`pi.sessions.session`），且调用者在会话中存在。
- 会话内在 Participant 及以上的人物，以及会话自己的智能体，获得 `write` tick，可调用全部写方法：`add`、`update`、`placeAt`、`claim`、`complete`、`attach`、`detach`、`remove`。
- Viewer 只读。会话外人物和会话外智能体没有访问权，不得暴露看板是否存在。
- 准入基于调用者在会话中的实时角色。角色被撤销后，已有持有立即关闭，写权限立即撤回。
- 调用者为人物时，`createdBy`、`claimedBy`、`uploadedBy` 记录人物名称；其他调用者记录为 `"Pi"`。

### 5.7 智能体工具和提示词

- 工具命名空间为 `kanban__tools`，工具开关 kind 为 `kanban.tools`，八个工具开关是 `list`、`get`、`add`、`update`、`move`、`claim`、`complete`、`delete`。`manage` 开关和该 kind 自带的 `make`、`config`、`switch` 工具由 `switchesTools` 提供。
- 工具始终作用于调用 worker 所属的会话，因此子代理自动共享父会话看板。
- `list` 按列返回摘要，可用 `column` 只取一列。`get` 返回完整卡片，包括备注和附件。
- `move` 支持 `column`、`position`，或使用 0 起始的 `index` 精确放置。`index` 和 `position` 不能同时给出。只给 `index` 时沿用卡片当前所在列。
- 写工具 `add`、`update`、`move`、`claim`、`complete` 和 `delete` 只对具备 `write` tick 的持有者可用；缺少 tick 时返回无权限错误。
- `worker.ts` 始终注入 `kanban` 提示段落，说明空闲时领取 Todo 顶部卡片、独立任务使用子代理并行、检查结果后再完成，以及智能体可以自由维护看板。
- `wake.ts` 的文本是固定的自动唤醒输入。`tools.ts` 的工具描述和 `worker.ts` 的提示段落属于模型可见说明，修改时要同步更新测试断言。

### 5.8 页面

- 面板通过 `SessionParts` 注册侧栏 part 和会话标题栏按钮；会话列表操作项提供「打开看板」。
- 宽面板并排显示四列；窄面板或手机使用标签一次显示一列。拖动卡片可在列内重排或跨列移动，窄屏下拖到列标签可跨列移动。
- 鼠标可从卡片任意位置开始拖动；触屏和手写笔使用握柄拖动，避免影响卡片滚动。拖动时显示浮层副本、落点线和目标列高亮；按 Esc 取消；拖动释放后的点击不会打开卡片详情。
- 卡片详情支持编辑标题和备注、上传附件、下载附件、移除附件、切换列、置顶、上移、下移、置底、完成、重新打开和删除。删除需要二次确认。
- 只读用户打开卡片详情时只能查看和下载附件，不能修改任何内容。
- 上传和下载附件使用 `pi.files` 的 `Files` 对象，不引入额外上传路由。移除附件调用 `Kanban` 的 `detach` 方法。`Files` 不可用时，上传按钮禁用并显示不可用提示。
- 页面依赖只能使用 `package.json` 声明的依赖或 Pi Roam 宿主导出的模块。图标使用内联 SVG 或宿主导出的图标，不引入未声明的图标子路径。

## 6. 存储与版本兼容

- `Kanban` remote 对象 `kanban.board` 当前为 version 3。version 2 增加 `placeAt`；version 3 增加 `attach`、`detach`，卡片增加 `attachments`，摘要增加 `attachmentCount`。
- `KanbanStore` 当前为 version 4。version 2 增加 `placeAt`；version 3 增加 `hasTodo`；version 4 增加 `attach` 和 `detach`。
- 插件表 `cards` 当前为 version 2，由 version 1 通过 `evolveTable` 增加可选 JSON 列 `attachments`。旧数据读取时把 `attachments` 视为空数组。表主键为 `["session", "card"]`，索引 `by_column` 为 `["session", "column", "position"]`。
- `auto-state` 文档 kind 为 `kanban.auto-state`，version 1，作用域为 conversation，保存字段 `lastSignature`。
- 工具开关 kind `kanban.tools` 由 `toolSwitches` 定义，开关值由 `switchesValue` 保存。
- 已发布对象的名称、字段含义和存储形状不得原地修改。需要变更时提升版本号，为表或文档提供 `evolveTable` 或 `migrate`，并验证旧数据在升级后可读。删除字段或重命名对象时按 Pi Roam 的版本规则提供兼容路径。
- 修改存储版本前先检查现有测试和应用日志。应用后必须确认旧卡片和旧设置仍然存在，插件状态为 `loaded`，错误列表为空。

## 7. 开发与测试铁律

1. 环境使用 Node.js `>= 26.15.1`，`pi-roam` CLI 随 Pi Roam 安装。首次安装依赖执行 `npm install --ignore-scripts`。
2. 提交前依次执行 `npm run format`、`npm run check`、`npm test` 和 `npm run test:page`，全部通过后才能提交。
3. `npm run check` 包含 TypeScript 类型检查、Biome 检查和 `pi-roam plugin check .` 插件清单检查。Biome 警告视为错误。
4. 服务端和 worker 测试使用插件临时副本，不使用仓库目录本身。测试运行器的 Pi Roam 位于仓库的 `node_modules` 中，插件构建器会拒绝位于插件根目录内 `node_modules` 下的内置 contract，因此 `test/plugin-copy.ts` 复制插件到临时目录。浏览器测试由 `scripts/test-page.mjs` 复制插件并符号链接 `node_modules` 后在临时目录运行。
5. 修改服务端或存储行为时，在 `test/board.test.ts` 添加或更新用例。修改工具、提示段落或自动启动时，在 `test/harness.test.ts`、`test/auto-start.test.ts` 或 `test/auto-start-server.test.ts` 添加或更新用例。修改页面行为时，在 `test/kanban-view.test.tsx` 添加或更新用例。
6. 测试中的角色和权限切换通过真实的 `Workspace` share 调用完成，不直接修改存储。界面测试使用真实浏览器和真实上传接口，不使用模拟上传。
7. 修改插件后，如果当前 Pi 正在运行，使用 `pi__control__plugins__apply` 应用，并检查 `pi__control__plugins__list` 与 `pi__control__plugins__errors`。页面行为变化必须运行 `npm run test:page`；worker 或自动启动行为变化必须运行对应的 worker 测试。

## 8. 发布流程

1. 更新 `AGENTS.md`、`README.md`、`CHANGELOG.md` 和相关代码注释，删除过期内容。
2. 运行全部检查和测试。
3. 确认 `LICENSE` 为 MIT，`package.json` 的 `license` 为 `MIT`，版本号与 `plugin.json`、`CHANGELOG.md` 一致。
4. 提交到 `main` 分支并推送到 `git@github.com:jerryshell/pi-roam-kanban.git`。不提交 `node_modules`、临时文件或本机数据。
