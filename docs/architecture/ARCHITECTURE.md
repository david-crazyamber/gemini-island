# GeminIsland 程序说明

面向"想搞懂这个程序怎么运转"的读者。所有结论都带 `文件:行号`，可以直接跳过去看。

- 规模：服务端 `src/` 1.87 万行 TypeScript，客户端 `client/` 2.04 万行 JavaScript，Three.js 0.186 + Vite 8 + 原生 WebSocket。
- 没有数据库、没有 ORM、没有游戏引擎。世界状态就是一个 JSON 文件。
- 没有任何贴图文件、没有 GLTF/FBX 模型文件：**所有几何都是代码现算出来的**。

## 1. 数据存在哪里

| 数据 | 位置 | 说明 |
|---|---|---|
| 出厂种子世界 | `src/data/live_world_seed.json` | 随 git 走。174 个作品、113 条路径、82 个道具、28 个生态区、19 个村民。读取入口 `src/world_store.ts:241` |
| 备用种子 | `src/seed_world.ts` | 上面的 JSON 读不到时，程序化生成一份（`src/world_store.ts:325`） |
| 运行后世界（你造的东西在这里） | `<项目>/data/world-state.json` | 启动时由 `server.ts` 里的 `ensureDataDir()` / `resolveWorldStatePath()` 创建，`DATA_DIR`、`WORLD_STATE_PATH` 可覆盖；首次启动会从旧临时目录自动迁移 |
| 种子副本 | `<项目>/data/live_world_seed.json` | `ensureSeedCopy()` 首次启动从 `src/data/` 复制，运行时不改写 |
| 浏览器本地 | `localStorage`：`geminisland_visitor_token_v1`（访客身份号）、`geminisland_avatar_v1`（角色外观） | `client/app.js:81`、`client/voxel/character_system.js:6`。没有 IndexedDB |
| 只在内存里 | 建造队列 jobs、耗时统计 telemetry、交通事故记录 | `src/world_store.ts:279-284`，其中 jobs / trafficIncidents 不落盘 |

**启动时怎么合并**（`src/world_store.ts:307-400`）：先装种子，再把磁盘文件里的作品按 id 覆盖/追加（`byId` 合并），路径和道具只有"磁盘版不少于种子版"才采用，版本号取大的。也就是说：**你的作品 = 种子 + 你造的东西**，种子文件永远不会被改写。

**写盘**：`schedulePersist` 防抖后 `flushPersist` 整体重写 JSON（`src/world_store.ts:401-450`）。不是增量写，进程被杀有丢最近几秒的风险。

**数据目录**：所有持久化数据现在都在项目根目录的 `data/` 下（`server.ts` 的 `ensureDataDir()` 负责创建；可用 `DATA_DIR` 改别处）。`gitignore` 里已排除 `data/`，不会误提交；部署到 VPS 时把整个目录（`data/` 一起）带过去即可，换机器也不会丢。

**历史说明**：早期默认写到 `os.tmpdir()`，因为项目原本跑在 AI Studio 预览 / Cloud Run 上，容器工作目录可能只读或是临时盘。现在默认改为项目内 `data/`，并在启动时把旧的临时文件自动复制过来。

## 2. 资源怎么管理

**没有外部资源可加载**——这句话是本节的核心。

- 颜色：内置调色板 `VOX_PALETTE`（`src/voxel_dsl.ts:17`）与客户端副本 `PALETTE`（`client/voxel/vox.js:37`）。模型自带的 `palette`（十六进制）优先，非法色名回落到内置色。
- 几何：`blueprint.ops`（一组立方体/圆柱/球/锥/屋顶等"操作指令"）→ `Vox` 体素哈希表（`client/voxel/vox.js:261`，键由 `packVoxKey` 打包）→ `buildVoxelMesh`（`vox.js:804`）只把**暴露在外的面**写进一个 BufferGeometry，内部体素不产生三角形。
- 材质：`getVoxelMaterialForLayer(0..7)`（`vox.js:774`）缓存 8 个 `MeshStandardMaterial`，通过 `onBeforeCompile` 往标准着色器里注入：体素接缝暗角、每格随机明暗抖动（属性 `aJitterSeed`）、棱边法线扰动（假倒角）、自发光（属性 `aEmit`）。因为 `customProgramCacheKey` 固定（`vox.js:770`），8 个材质共用同一份编译好的着色器程序，只换 uniform。
- 批处理与复用：道路虚线用一个 `InstancedMesh`（`meadow_engine.js:4310`）；所有道路丝带切片按 `polygonOffset` 分桶后合并成单网格（`buildMergedRibbonMesh`，`meadow_engine.js:1473`）；树/灌木网格共享（`buildMeadowTreeMesh` 1526）。
- 显式释放：静态批次重建前 `disposeStaticBatchGroup`（`meadow_engine.js:3950`）；`buildCreationGroup` 在栅格化完成后立刻丢弃 `Vox` 大表，只保留中心 7×7 列占用集合，注释里写明这是为了省下"115 个建造的数百 MB"（`vox.js:1313-1329`）。
- 增量跳过：世界快照算签名，签名不变就不重建。三处签名 —— 周边树木避让 `lastClearanceSig`（`meadow_engine.js:3963`）、道路道具 `lastPathsPropsSig`（`meadow_engine.js:4052`）、单个作品的 `computeBlueprintSignature`（`meadow_engine.js:1556`，作品换蓝图才重造网格）。

## 3. 分不分 layer？能不能单独控制某一层可见

分四种"层"，各自用途不同，只有第一种是传统意义的分组显隐。

### 3.1 Object3D 分组（整类显隐）
`meadow_engine.js:3288-3430`：`pathsGroup`、`propsGroup`、`creationsGroup`、`villagersGroup`、`perimeterTreesGroup`、`remotePlayers.group`、`localAvatarRig.root`。
现成的整层开关：截图/分享模式下 `localAvatarRig.root.visible = !ogMode`、`remotePlayers.group.visible = !ogMode`（`meadow_engine.js:3424-3430`）。要加"隐藏所有道路/隐藏村民"这种功能，就是往这些 group 上设 `.visible`。

### 3.2 Three.js `layers` 位掩码（命中测试隔离）
`INTERACTIVE_HIT_LAYER = 2`（`client/voxel/interactive_games.js:9`）。可点的网格 `mesh.layers.set(2)`（`interactive_games.js:90`），射线 `interactiveRaycaster.layers.set(2)`（`meadow_engine.js:3733`、`interiors_and_transit.js:1406`）。**地面、建筑体素不在这层，所以点不动**——点击只可能命中小游戏棋盘、琴键、按钮等。

### 3.3 `depthLayer`（材质/渲染层，控闪面）
`buildVoxelMesh(vox, {depthLayer})` 决定用哪一份缓存材质（`vox.js:804-812`）。主体 `depthLayer 0`，动画部件按 `(i % 6) + 1` 轮转（`vox.js:1345`），配合 `polygonOffset` 和 `scale 0.9985`（`vox.js:1348`）压掉共面闪烁。道路体素贴片也分 layer1 / layer2 桶（`meadow_engine.js:4083-4085`）。

### 3.4 单对象可见性与自动遮蔽
- 直接 `visible = false`：建造脚手架 `group.visible = false`（`meadow_engine.js:766-768`）、实时数据牌 `feedMesh.visible`（`meadow_engine.js:1780-1802`）、第一人称天穹切换（`meadow_engine.js:3568-3594`）。
- **自动避让隐藏**：`updatePerimeterTreeClearance`（`meadow_engine.js:3960-4035`）把每个作品的占地半径算出来，和道路安全宽度一起判断，被压住的周边树木按位掩码隐藏。你放个大城堡，它下面的装饰树会自动消失。
- **室内空间在"另一个高度层"**：`INTERIOR_ORIGIN = {x:0, y:520, z:0}`（`interiors_and_transit.js:23`）。每个可进入建筑的室内体建在 520 米高空，正常俯视看不见；进入时把玩家坐标搬过去。室内房间缓存上限 6 间。

## 4. 每个物件的行为怎么控制

**结论：全部是数据驱动，程序不接受、也不执行任何外部脚本。**

### 4.1 位移行为：五选一判别联合
`src/types.ts:149-196` 的 `CreationBehavior`：

| type | 关键参数 | 语义 |
|---|---|---|
| `vehicle_route` | `waypoints`、`stops`（含 `nearCreationId`、`dwellSec`）、`loopMode: loop\|pingpong`、`speed` | 沿闭合线路行驶、到站停靠 |
| `wander` | `style: walk\|hop\|trot\|glide`、`homeX/homeZ`、`radius`、`hoverHeight`、`targets` | 在 Home 周围游荡 |
| `fly_circle` | `altitude`、`centerX/centerZ`、`radius`、`waypoints` | 空中盘旋/飞线路径 |
| `water_float` | `pondX/pondZ`、`radius` | 水面漂浮 |
| `landmark` | `facingYaw`、`activity` | 不动，只提供朝向和状态语 |

每条都带 `statusLine`（气泡文本）。服务端怎么决定类型见 `src/neon_director.ts:542/583/600/631/810/1115/1178/1207/1218/1229`。客户端解释器是 `class CreationSimEntity`（`client/voxel/meadow_engine.js:1610`），按 `behavior.type` 分支推进位置（`meadow_engine.js:3714-3720`、`4412`、`4883-4948`）。

### 4.2 部件动画：八种 kind
`VoxelPart`（`src/types.ts:21-32`）：`kind ∈ wheel / spinX / spinY / spinZ / bob / swingX / swingY / swingZ`，加 `speed`、`amp`（摆幅）、`phase`（相位，左右腿用 0 和 3.14 反相）、`pivot`（枢轴点，部件内 ops 以局部 `[0,0,0]` 为原点）。
`buildCreationGroup` 把每个部件建成独立 `THREE.Group` + 闭包动画器（`vox.js:1371-1404`），每帧统一 `for (const fn of animators) fn(t, motion)`，`motion` 由载体的实际速度驱动轮子转速。

### 4.3 交互玩法：十三种白名单
`InteractionKind`（`src/types.ts:34-48`）：`tic_tac_toe`、`connect_four`、`whack_a_mole`、`floor_piano`、`simon_synth`、`lights_out`、`step_sequencer`、`basketball_hoop`、`slot_machine`、`fireworks_mortar`、`tesla_coil`、`gravity_inverter`、`marble_run`。服务端 `sanitizeInteraction`（`src/voxel_dsl.ts:1030`）只允许这 13 个字符串，其余归零。玩法实现全在 `client/voxel/interactive_games.js`（2362 行）。井字棋/四子棋的 AI 落子走服务端 `/api/minigame-move`。

### 4.4 "行为脚本能在运行期动态加载吗"
不能加载脚本，**但能在运行期改行为**——机制是补丁（patch），不是代码：

- 补丁数据结构 `WorldPatch`（`src/neon_director.ts:56-75`）：`updatedBehaviors[]`（换 behavior、description、category、yaw、integratedLevel、liveFeed、`removeStationaryFootpath`、`blueprintAmendment`）、`companionCreations[]`、`newPaths[]`、`removePathIds[]`、`newProps[]`、`newTerrainZones[]`、`newVillagers[]`、`weaveNote`。
- 蓝图级补丁 `BlueprintAmendment`（`src/types.ts:206-212`）：`stripPlinth`、`clearOps`、`upsertParts`、`category`、`scaleClass`。执行在 `sanitizeBlueprintAmendment` + `applyBlueprintAmendment`（`src/voxel_dsl.ts:1559` / `1639`）。
- 应用与广播：`applyWorldPatch`（`src/world_store.ts:1498`）→ `auditAndRepairWorld`（`src/world_store.ts:490`）→ `onBroadcast({type:"world_updated", world})`，客户端按签名增量重建，不用刷新页面。
- 三个触发点：新作品放置后排入 `integrationQueue`（`src/world_store.ts:1812`）、定时编排 cron（`src/world_store.ts:1954`）、以及 `/api/audit`。

全仓库没有 `eval`、没有 `new Function`、没有从网络 `import` 模块。模型只能产出 JSON，JSON 必须过服务端清洗，客户端只认枚举值。**所以"动态"体现在数据上，代码是封闭集合。**

## 5. 地形、海、道路、地基怎么构造

### 5.1 岛的形状（服务端和客户端各有一份同样的数学）
- `ISLAND_HALF_EXTENT = 163.5`、超椭圆指数 `3.1`（`meadow_engine.js:53-54`，服务端镜像 `src/town_planner.ts:54-55`）。
- `getIslandCoastWarp(theta)`（`meadow_engine.js:56`）：5 个正弦谐波叠加（9.2/7.8/5.6/4.1/2.6 米），让海岸线弯弯曲曲。
- `getIslandInlandMargin(x,z)`（`meadow_engine.js:78`）：正数 = 在内陆平顶上，0 = 海岸 crest，负数 = 已出岛。服务端 `chooseSimCityPlot` 用它保证建筑不压海岸。
- `getIslandGroundHeight`（`meadow_engine.js:107`）：内陆 `y=0` 完全平；出海岸后沙滩按 `-2.95·t^1.12` 下沉，海岬按 `getIslandCliffFactor` 混入 **0.42 米一阶的台阶悬崖**（`Math.round(raw/0.42)*0.42`，故意做成体素感）。水线在 `y = -0.56`。
- `clampPointToIsland`（`meadow_engine.js:90`）：二分 12 次把点收回岛内，保证至少留 `minInlandMargin` 安全距离。

### 5.2 地形网格与生态区
`buildIslandTerrainGeometry`（`meadow_engine.js:1051`）：408 米见方、细分 256，但先按 32×32 的 macro cell（12.75 米一格）分类——**只有海岸带（`-25.5 < margin < 5.5`）才用 1.59 米细分辨率**，完全平的 interior plateau 和被海水盖住的海底用粗四边形。这是这个程序最主要的网格预算优化。
草地是自定义 ShaderMaterial（`buildEndlessGrassMaterial`，`meadow_engine.js:859`），生态区以 uniform 数组传给 GPU：`BIOME_IDS` 8 种（`meadow_engine.js:114`），`terrainZones` 的前 N 个填进 `uZones` + `uZoneCount`（`meadow_engine.js:3924-3942`）。所以"某块地变成雪山/火山岩/秋林"不需要改几何，只是往 uniform 里塞 `(x, z, radius, biomeId)`。

### 5.3 海
**一片不透明大平面 + 一个着色器**，不是体素水：`buildIslandOceanMaterial`（`meadow_engine.js:1194-1294`）。
片段着色器里做：按离岸距离 `offshore` 四段混色（浅绿松 → 泻湖 `cLagoon` → 陆架 `cShelf` → 深蓝 `cDeep`）、**体素量化的浪胞**（把水面 cell 量化，做出方块浪 + 焦散闪烁）、拍岸泡沫带、金色斜阳高光、地平线雾融合；并且把内陆平顶正下方的海水 `discard` 掉省填充率（`meadow_engine.js:1239`）。
小水塘不走这套：`props` 里 `kind: "pond"`（`src/types.ts:265`），引擎拿它的圆心和半径做避让与漂浮判定（`meadow_engine.js:2000-2024`、`2084`）。

### 5.4 道路
世界数据里道路只是折线：`WorldPath{ id, kind, points:[x,z][], closed }`，`kind ∈ road / cottage_road / footpath / dirt_trail / cobblestone / boardwalk / volcanic_trail`（`src/types.ts:246-252`，种子分布 42 cobblestone + 37 cottage_road + 19 boardwalk + 9 road + 4 footpath + 2 dirt_trail）。
渲染在 `rebuildPathsAndProps`（`meadow_engine.js:4052` 起）：

1. `points` → `CatmullRomCurve3`（centripetal，closed 支持环）→ 按长度重采样（主干路最多 180 点，小路 120）。
2. **等级**：`path-main-loop` rank 0，其他闭合环线 rank 1，支线 rank 2+（`meadow_engine.js:4097`）——高优先级的路不被低级的压缝。
3. **T 字口吸附**：开放道路端点若离别的道路 ≤3.35 米，端点直接吸附到那条路上（`snapRoadTJunctionEnd`，`meadow_engine.js:4099-4130`），路口就闭合了；距其他路中心 2.85 米内不再铺面，避免双重叠面。
4. 每条路切成丝带片（`buildRibbonSliceData` 1327），按 `polygonOffset` 分桶 → 合并成一个网格（1473）；中心虚线 InstancedMesh；木板路单独一层带投影。
5. 服务端只负责保证有外环（`ensureOuterRingRoad`，`src/town_planner.ts:15`）和把新支线作为 `newPaths` 补丁加进来（导演输出，`src/neon_director.ts` 织路阶段）。

**路宽/通行与作品的关系**：`road` 避让带宽 3.8 米，`cottage_road` 2.75，其他 2.35（`meadow_engine.js:3986`）。

### 5.5 建筑"地基"
**程序里没有地基几何，规则是"贴地 Y=0 起建 + 禁止垫台"**：

- 提示词硬规定：`NEVER put artificial raised concrete platforms / wide base pedestal slabs / plinth blocks`，墙、门、柱、轮子、爪都直接落在 `Y=0`（`src/neon_sculptor.ts:122`；载具/生物/水具/地貌一律禁 plinth，见 131-138）。
- 服务端兜底清洗：`stripRaisedPlatformOps`（`src/voxel_dsl.ts:1121`）把抬起的平台 slab 类 op 剥掉。
- 归一化：`normalizeAndGroundBlueprint`（`src/voxel_dsl.ts:1337`）清洗 palette / ops（≤96）/ parts（≤16，pivot 夹在 ±28 / 0..62）、算出 `stats.{voxels, footprintX, footprintZ, maxY}`，朝向角由 `detectBlueprintFrontAngle`（`src/voxel_dsl.ts:1314`）推。
- 找地块：`chooseSimCityPlot`（`src/town_planner.ts:247`）——用户点了坐标就优先那里（先 `clampPointToIsland` 退让海岸，再 `isSpotClear` 查重叠），冲突就**细粒度螺旋搜索**就近填空位；网格吸附步长 2 米（`snapGrid`）。
- 朝向：`shouldCreationFaceRoad`（`src/town_planner.ts:155`）判断该不该朝路，`computeIntelligentBuildingYaw`（`src/town_planner.ts:199`）算朝路偏航，`snapAngleToSimCityGrid`（185）吸附到 90° 网格。放置处调用见 `src/world_store.ts:1742-1747`。

## 6. 物件之间的关系怎么形成

没有"关系表"，关系由三类东西承载：

1. **显式 id 引用**
   - `WorldCreation.isCompanion` / `companionOfId`（`src/types.ts:239-240`）：主从配对，比如矿井配自卸卡车。导演通过 `companionCreations` 生成（`src/neon_director.ts:68`）。
   - `RouteStop.nearCreationId`（`src/types.ts:146`）：把停靠站绑到某个作品上。
   - `creatorBuilds` / `creationId`：访客与自己的作品的对应（`src/world_store.ts:468`）。
   - `liveFeed`：把作品接到真实世界数据源（`src/types.ts:6-16`，取数在 `src/live_feeds.ts`，读实时天气/浪/风/时间/月相/ISS）。

2. **共享世界几何带来的隐式约束**（引擎每帧处理，不进数据）
   - 车辆绕行建筑：`computeRouteBuildingDetour`（`meadow_engine.js:1572`），只把 `building` / `landmark` 当障碍。
   - 车辆互相避让与去扎堆：`deBunchVehicleRoutes`（`meadow_engine.js:3018`）、`stepVehicleUnitKinematics` 里的 `vehiclePeers`（2084、2495）。
   - 游荡目标避开池塘和别的实体：`sanitizeWanderTarget`（`meadow_engine.js:2000`）、服务端 `nudgeWanderPointClearOfWorld`（`src/town_planner.ts:734`）。
   - 周边树木让位给作品（`updatePerimeterTreeClearance`）。

3. **全局调度/治理**
   - 拥堵分析与改道：`analyzeWorldTrafficCongestion` / `chooseLeastCongestedRoad` / `decongestWorldTraffic`（`src/town_planner.ts:968/1151/1201`）；客户端上报事故 `/api/traffic-incident`（`server.ts:307`），服务端 `reportTrafficIncident` + `resolveTrafficIncidentsWithObserver`（`src/world_store.ts:1872`、`src/town_planner.ts:1394`）。
   - 街区迁移：`src/curated_district_relocations.ts`（把某些作品整片搬到新区，并直接写 `integratedLevel: 2`）。
   - 整合度字段 `integratedLevel`（1=已放置，2=已接上下文路/同伴/村民，3=导演再强化），低于 2 的作品会在定时织网时被优先处理（`src/neon_director.ts:1627`、`1657`）。
   - 一致性修复：`auditAndRepairWorld`（`src/world_store.ts:490`）定期体检并自动修，累计次数记在 `totalAutoRepairs`。

## 7. 从"一张图/一句话"到体素模型的流程

见同目录的 `GENERATION-PIPELINE.md`。要点：文本+图片喂给多模态模型，模型吐** voxel DSL JSON**，服务端栅格化自检、渲染 PNG 让模型"看"自己的作品再改，最多三轮，然后清洗、选地块、朝向吸附、落盘广播。

> 文生图模型（百炼的 `wan2.7-image`）**目前不在这条链路上**。当前是"看图 → 吐 JSON"，不是"先生图 → 再转体素"。

## 8. HTTP / WebSocket 接口

`server.ts` 里的路由（`vite` 中间件与静态文件在 `/api` 之外）：

| 路径 | 方法 | 用途 | 位置 |
|---|---|---|---|
| `/api/build` | POST | 提交建造，入队 | `server.ts:394` |
| `/api/job?id=` | GET | 查队列/进度（done 时顺带回 world + feeds） | `server.ts:248` |
| `/api/world` | GET | 世界快照（含 `myCreationId`） | `server.ts:231` |
| `/api/feeds` | GET | 实时数据读数 | `server.ts:272` |
| `/api/minigame-move` | POST | 小游戏 AI 落子 | `server.ts:353` |
| `/api/traffic-incident` | POST | 客户端上报车辆事故 | `server.ts:307` |
| `/api/audit`、`/api/eta` | GET | 世界体检报告、ETA 统计 | `server.ts:283`、`293` |
| `/api/mp` | WS upgrade | 多人同游（位置广播 `mp_pose`） | `server.ts:215`、`src/multiplayer_hub.ts:420` |

写接口都要过 `verifyMutationSecurity`：`Origin`/`Sec-Fetch-Site` + `X-Meadow-Client: 1` + `application/json`（`src/security.ts:142`），本地回环已放行（`src/security.ts:120`）。

## 9. 安全清洗（AI 输出的每一层）

1. 文本：`sanitizePlainText`（`src/security.ts`）长度截断 + 控制字符剥离。
2. 内容策略：确定性正则集 `src/content_policy.ts`（政治/品牌/抗议/低俗），入队前、导演审核前、审核后（对模型自述的 `detectedSubject`）、放置前、放置后再查一次（`src/world_store.ts:977`、`src/neon_director.ts:1734/1781/1850`、`src/neon_sculptor.ts:64`）。
3. 蓝图：`sanitizeOp`（每个 op 的字段夹到合法区间，`src/voxel_dsl.ts:676`）、palette 键名黑名单（防 `__proto__` 原型污染，`src/voxel_dsl.ts:1346`）、ops≤96 / parts≤16。
4. 交互：13 种枚举白名单。
5. 图片：`validateImageDataUrl` 限类型与体积，请求体上限 5 MB（`server.ts:411`）。
6. 密钥：日志与错误文本一律过 `redactSecrets`（`src/security.ts:42`），API key 只在 header 传，不进 URL。

## 10. 常用改动入口

| 想做的事 | 改哪里 |
|---|---|
| 换/加模型、调超时与级联 | `src/gemini_models.ts:24-32`（级联）、`:352`（超时）、`:721`（入口） |
| 改雕刻规则、坐标上限 | `src/neon_sculptor.ts:97-228` 的 system prompt |
| 加一种行为类型 | `src/types.ts:149` 加联合成员 + `client/voxel/meadow_engine.js:1610` 起加解释分支 + `src/neon_director.ts` 生成端 |
| 加一种小游戏 | `src/types.ts:34` 枚举 + `src/voxel_dsl.ts:1030` 白名单 + `client/voxel/interactive_games.js` 实现 + 提示词 `src/neon_sculptor.ts:188` |
| 改岛形状/海外观 | `client/voxel/meadow_engine.js:53-122`（形状，记得同步 `src/town_planner.ts:54-99`）、`:1194`（海着色器） |
| 改道路渲染质感/宽度 | `client/voxel/meadow_engine.js:4052-4330` |
| 加生态区 | `meadow_engine.js:114` BIOME_IDS + 草皮着色器分支 + `src/types.ts:255` 类型 |
| 数据落盘位置 | `src/world_store.ts:297`，或启动时给 `WORLD_STATE_PATH` |
| 导出作品 | 目前没有导出接口；`blueprint` 本身就是完整可移植描述（见第 3 节管线文档末段） |

## 10.5 多语言（i18n）

- 客户端：`client/i18n.js`，以英文原文为 key 的中文字典 + 动态串正则规则；`translateDom()` 翻译 DOM 文本节点与 `placeholder`/`title`/`aria-label`/`alt`，并用 `MutationObserver` 自动翻译后续动态写入的内容。默认中文，`?lang=en` 或在控制台 `localStorage.setItem("geminisland_lang","en")` 可切回英文。
- 服务端：`src/live_feeds.ts` 的实时数据文案已直接中文化；其余服务端错误文案保留英文，由客户端字典兜底翻译。
- 模型生成的名称/描述/小游戏台词属于内容数据，仍由模型按英文输出。

## 11. 本地跑起来

```bash
cd <项目目录>
bun install
GEMINI_API_KEY='<百炼 DashScope key>' bun run dev   # http://localhost:3000
```

- 模型端点硬编码在 `src/gemini_models.ts:4`（`BAILIAN_BASE_URL`），密钥变量名沿用 `GEMINI_API_KEY`。
- 其他可选环境变量：`HYDROGEN_MODEL` / `NEON_MODEL` / `FALLBACK_MODEL` / `MINIGAME_MODEL` / `DATA_DIR` / `WORLD_STATE_PATH` / `CREATOR_HMAC_SECRET` / `PORT`（`src/env_types.ts:26-38`、`server.ts`）。
- 校验：`bun run lint`（就是 `tsc --noEmit`）；生产构建 `bun run build`（Vite）+ `bun start`。
- 建造耗时实测：一轮雕刻约 2–3 分钟，含评审的完整建造约 3 分钟，触发重雕会更久。
