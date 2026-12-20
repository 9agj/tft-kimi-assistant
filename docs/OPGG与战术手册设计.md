# OP.GG 与「哈基米·战术手册」设计契约

- 设计编号：`DS-20261204-01`，2026-12-04。
- 发布基线：v1.2.12 / versionCode 15；本轮候选：v1.3.0 / versionCode 16。
- 本文描述已确认的产品与数据契约；构建、浏览器验收、真机覆盖和发布状态分别见[构建与交付](<v1.3.0构建与交付.md>)。设计定案并不代表实际渲染已通过验收。
- 公开文档保留可复用规则。原始历史会话、真实环境连接信息、签名材料与本轮运行证据在维护者私有交接区保存。

## 1. 目标与保留范围

本轮把主界面、全部图鉴、阵容六页签和独立悬浮网页统一为「哈基米·战术手册」：深松墨底、暖白中文、薄荷操作色、麦金品牌点缀。查阵容和读攻略优先，品牌素材只辅助辨识。

功能范围：

- 五导航：阵容、装备、英雄、强化、羁绊；内部值保持 `comps / items / champions / augments / traits`。
- 阵容：中文/拼音搜索、来源筛选、评级筛选、综合/平均排名/登场排序、收藏、复制、低登场折叠、悬浮入口。
- 六详情：概览、攻略、英雄、装备、过渡、变阵；内部值保持 `overview / guide / heroes / items / transition / final`。
- 四类图鉴：装备、英雄、强化、羁绊；保持特殊单位、完整技能描述、装备分类和光明帧、强化变体/出现阶段、羁绊档位。
- 设置：快照/来源状态、手动同步、应用版本、检查更新、反馈。
- 独立 overlay：阵容选择、评级筛选、战绩、站位/装备/过渡/变阵四页签，保持原生拖动、缩放、透明度、猫球和关闭能力。

保留离线优先、旧收藏与原生偏好、现有快照校验协议、现有两源数据及其评级算法。OP.GG 是新增独立来源，不替换 MetaTFT 或 dataTFT，不把不同来源的推荐和统计混成同一事实。

### 1.1 仅 S19 正式服运行与交付（T24-LIVE-S19-20261208）

本节落实 2026-12-08 最新要求：所有 PBE 数据排除，只需要正式服 S19。全文涉及运行、交付数据的保留、兼容、回退及验收约定均受本节限定；§2.1/§2.2 的旧 PBE 身份兼容及 §5 第 2 项中旧 PBE 入口可用要求已被本节替代，原文仅保留历史决策，不再是运行许可。本节是待实施、验证的契约，不表示现有候选或云端已经符合。

- **R1 来源与赛季**：当前及后续运行、交付数据仅限正式服 `S19 / TFTSet19`。MetaTFT 请求使用 `queue=RANKED_TFT`，阵容 `compId` 使用 `_ranked` 后缀；OP.GG 与 dataTFT 各自须有可核验的正式服来源证据。仅 `set19`、`TFTSet19` 或 `patch19` 不足以证明正式服，不互借来源标签作证明。
- **R2 排除全部运行入口**：PBE 不进入抓取、合并、统计、展示、云快照、APK 内置数据或同步失败兜底；`_pbe` 旧入口及含 PBE 的旧缓存也不得重新进入运行链。不得将旧数据直接改标签、改 ID 后冒充正式服，也不新增允许 PBE 的开关。
- **R3 有条件的离线保旧**：身份可证明为正式服 S19 的当前包继续沿用原离线保旧行为；旧包为 PBE 或身份依据不足时，明确报告不符合来源范围或身份待核，不作为有效可用数据。保留旧收藏和原生偏好不等于允许其旧 PBE 数据重新进入运行链。
- **R4 污染与历史隔离**：正式服与 PBE 混合、来源未知的输入，按输入契约显式拒绝或标为不符合验收，不静默丢弃污染后伪报全通过。负向 fixture 可在 `tests` 隔离保存并明确标为反例，不充当运行输入；原始保全与历史档案不是运行来源，未经单独指示不销毁、不改写它们。
- **R5 交付证据与门禁**：新候选构建、云发布、后继云快照以及主界面/overlay 双端验收均须加入仅正式服 S19 的来源身份与实际内容证据，不仅检查标签或赛季号。生产部署仍须先保全、通过既有校验与原子切换，并检查后继快照持续供给；本节不替代实际验证或解除任何生产门禁。

### 1.2 正式 S19 资格、无合格快照与实际补丁（T29-QUALIFIED-S19-PATCH-20261208）

本节按 `T28-FORMAL-S19-PATCH-20261208` 完整技术定案补足 §1.1，新增接口与字段均为待实施契约，不是当前实现、构建、同步或生产通过。保留 T16、§2.3、T21、R1–R5 原文及历史依据；冲突处以本节优先：R1 的 `queue=RANKED_TFT` 限定为产品逻辑值而非上游 wire 枚举，§3.2/§5 的 S18 参考榜保留说法不再许可运行，§4/T21 的版本选择与保旧只作用于已合格包。资格与版本排序分开，正式资格与补丁精度分开；不重做数据层、不增 PBE 开关、不关闭同步、不靠前端过滤隐藏污染。

本节追加 **Q2′（2026-12-12 用户决策补充2）**，固定 `policy='s19-live-crosscheck-v2'`、lookup `method='cross-check'`。**生效条件：Q2′ 进入 docs、相应实现和独立复审全部完成后才生效；在此之前，现有资格门照旧执行，不得手工放行，也不得注入 eligible。** 本文定案不等于现有快照已合格；三轮同表链补证的 unknown 事实记录保留，不改写。

#### 来源资格与拒绝边界

- **Q1 MetaTFT**：产品逻辑队列及 manifest 兼容值为 `RANKED_TFT`，当前已证请求 wire 为 `queue=1100`，官网枚举 `1100=Ranked`、正式页 `/comps` 与 `/pbe-comps` 分开。保留真实请求及响应原值、类型与缺失；仅已证字段可把数值 `1100` 与字符串 `'1100'` 按该枚举比较，不任意 `parseInt`，不将 `null` 补成 ranked。pool/stats 须核请求/响应队列、set、cluster 关系及各条阵容/统计身份；catalog、units/items、detail 各核自身通道、队列/set/身份与实际补丁，不借 comps 标签。detail 另核 `cluster_id`、`results.cluster`、引用原响应及 lookup；相同 cluster 不证明相同补丁。`_ranked` 只能由合格输入生成。
- **Q2 必需 lookup**：基础 lookup 是独立必需来源，须有正式发布通道/release 与完整表的可核验关联，不能由统计队列、`TFTSet19`、不含 `pbe` 或人工改标签证明。T28 定案时最新完整 lookup 仍为 `_metadata.patch=pbe`、`release=rls-19.1.0.6056524.Set19.Shipping.pbe`；默认内置及旧候选也未合格。没有真实合格完整 lookup 时不得提交或装包，正向接受规则不得臆造。普通英雄/装备名称的旧赛季前缀不直接判非 S19，须核已证正式 lookup 精确成员和来源上下文。
- **Q3 OP.GG 与 dataTFT**：OP.GG 统计族须同时具备公开非 PBE decks 通道、独立原件 `population.scope='ranked-all'`、`generation.set19`、`archived=false`，以及 active/generation 的 set、patch、artifactVersion、runId 一致；缺 active/population 为 unknown。列表、detail、build-up 按 deckId 与 generation 绑定，缺字段只能由已证明父子 generation 关系解决，不自填。推荐族的 locale/patch/revision/同页 Action 仅证明版本关系，`channel='live'` 不自动等于正式，不借统计族资格；独立正式依据仍待补。dataTFT list/strategy/tips/positions 及码表各保原响应摘要、实际 ID/version 与正式通道依据，文件名和请求 version/season 不够，挂入 Meta 队伍的攻略也须独立合格；正式通道与同版 positions 码表仍待补。两源未知不改写成已正式。
- **Q4 评级与派生**：先核原始 `rankingSet/tier_list_set`、实际队列，再用合格 lookup 映射；不先筛共享 apiName 后把 S18/PBE 榜当 S19。已证官网无 query `augments_tiers` 的正式 S19 评级与旧带 `tft_set=TFTSet19` 的 PBE 响应分开；无合格评级则未评级/不可用，`ratedIds=0` 且无评级业务行，不回 S18 参考榜。unitItems 等派生输出须绑定全部实际贡献 details 与 lookup，生成函数写 `queue_id='ranked'` 不是证明，不改统计与评分算法。
- **Q5 整包与各族**：仅按已定义身份字段、已证 URL 通道和 ID 语法判污染，不全文搜 PBE。必要 core/lookup 失败则整候选不提交；可选来源或独立评级可在合并前整族明确拒绝，留原件、原因和零贡献，其余已合格族可生成 `status='eligible',coverage='partial'` 的内容合格包，但不得称所需全来源交付通过。族内身份污染不得静默筛成干净子集报 ok；既成混包不能读取时删行后升格，必须重新按完整准入生成。无法归因或未建规则为 unknown，不冒充 unavailable；正常说明/诊断/历史档案的 PBE 字样不是业务污染。

#### Q2′ 基础 lookup：来源限定、逐项核对与字段级披露

**旧 Q2 状态：已被 Q2′ 替代（2026-12-12 用户决策补充2）。** 上方 Q2 原文保留为历史规则；替代范围只限以下四表要求，其余来源边界不变。

Q2′仅替代 Q2 对英雄、装备、羁绊、强化四表的“肯定正式发布通道与完整表同表绑定”要求；不把 dataTFT 的所有攻略、OP.GG 推荐/统计、MetaTFT 详情自动升级。R2、Q1/Q3/Q4/Q5 的其他来源边界、文件承诺、单身份读取和先资格后排序继续有效。Q5 允许的拒绝范围新增本节明示的基础条目/字段筛选，不允许以此筛掉 PBE 后伪报全通过。

**放行与字段规则：**dataTFT 必须参与；dataTFT 与 MetaTFT 或 OP.GG 中任一方一致即可放行，分别标“两方一致”“三方一致”；缺项是“未覆盖”，不是同意或反对；已定位到同一条目的第三方身份冲突否决整条，不采取 2:1 多数票。数值字段改为**至少两方有可比值即比较**；冲突只隐藏该字段并留清单，条目保留；只有 dataTFT 有值时可显示，但标“未交叉核对”。这项字段规则取代任务初稿“三方都有数值才比较”的口径。原件自带显式别名可用；OP.GG 基础 ID 核对不要求 ranked-all，阵容统计仍要求 Q3。

1. **来源边界。**实际展示的基础表以 dataTFT 为主表，只选已确认的 S19 表；多赛季原容器按已声明的 S19 表根投影，不读取其他赛季表充数。MetaTFT 只采纳自身 `tft_set='TFTSet19'`、实际请求/响应按 Q1 合格的排位来源，wire 数值/字符串 1100 仅按既有枚举比较；不得把 `queue=null` 或请求 `RANKED_TFT` 补成 1100。OP.GG 作为基础核对方须有实际 Set19、`archived=false` 与目标版本的原件依据；仅网址含 19 或抓取成功不够。它不因此获得阵容统计资格。
2. **PBE 先排除。**原件的已定义身份字段/通道明确标 PBE，整个相应输入族不可参与、不可供图鉴/衍生/离线兜底，原件另存档。MetaTFT `_latest` lookup、CDragon tft-pbe 不参与本方法；PBE 来源不能充当第二票或第三票。PBE 与正式身份混在同一业务族时按 R4 拒绝整族；不得只删其坏行。普通说明或翻译文本中提到 PBE 不是身份污染。被排除来源的业务内容不嵌入可用 lookup，来源状态保留原因及零贡献。
3. **ID 精确相等。**先保留每方 rawId；仅使用来源原件明确给出的、已冻结的 S19 显式别名表做单跳规范化，再对规范 ID 做区分大小写的精确比较。记录 alias 原值、目标、证据 ID 和 JSONPointer；不做中文/拼音/相似名、删前后缀、跨赛季替换、大小写折叠、传递别名或文件名猜测。别名造成多条主表行归一到同 ID，或别名表自身不唯一，列冲突，不择一覆盖。不同站内数字 ID、图片名、数组槽号不直接互比。
4. **条目放行。**每条必须有 dataTFT 唯一主行，且至少一个合格对照方含同一规范 ID、同一实体类型，已提供的身份关系无矛盾；`matchedSources` 含 dataTFT 且长度至少 2。第三方未覆盖不否决；第三方已由精确键/显式映射证明是同一实体，却给出不相容的 ID、赛季、实体类型等身份时排除整条。没有精确关联、只是名字相似的另一 ID，不猜作同一实体：分别记未覆盖/仅该源存在。只有 MetaTFT+OP.GG 而 dataTFT 没有的条目不能加入主表。
5. **比较值而不混造事实。**ID/实体分类及可核验的分类、关联 ID 字段按下表检查；本来就不相同的翻译、富文本、图标 URL、站内数字 ID、统计胜率/排名不当作基础属性一致性字段。数值只有相同含义、单位、星级/等级/状态、且版本可比时才比；原值/类型保留，转换只允许冻结字段码表及严格有限十进制转换，不用 parseInt、任取系列第一项、四舍五入或误差带掩盖冲突。可比数值精确相等才标 checked。同一提供方多个页面值不一致也是冲突，不增加其票数。
6. **字段级隐藏。**数值冲突保留已合格条目的 ID/其余字段，从运行投影中省略该字段，记录所有原值与出处，UI 显示“数值冲突，已隐藏”，不回填 0、旧值或多数值。只有 dataTFT 有可解释值的字段照常显示，标“未交叉核对”；missing/null/空串/空数组各自保留状态，不互换或当零。无已证字段含义的值仍不显示，例如未证明的生命/攻击系列不能擅取首项；新资格规则不解除转换器的语义缺项。
7. **版本 19.1c。**目标是基础主表的 19.1c，不是 snapshot version 或运行日期。dataTFT 须保留配置 `/platforms/tft/versions/19='19.1c'`、配置到确切表载体及解码明文的已有可核验关系；不再额外索取旧 Q2 的正式分类同表链。OP.GG 被用作 19.1c 对照时须核实际内容或有证据的页面/数据绑定，且 Set19、非 archived；URL 参数本身不证明生效，不能借另一独立统计响应的 active 替本页补字段。MetaTFT 有自身 `resolved_patch={patch:'19.1',b_patch_version:'c'}` 才标 exact；pool/detail/评级未披露时保持 unknown/base-only，不按相同 cluster 或日期继承。未披露补丁的合格 Set19 排位 ID 可作身份存在佐证，不能作“19.1c 数值一致”的证明。显式 19.1b/19.2 等不参与本轮同版比较，列版本差异，不改写为 c。其他来源自身合格的不同补丁仍可按原设计分别展示。
8. **逐项可追溯。**全体候选、未覆盖、整条排除和隐藏字段都进入同一核对报告；运行图鉴只包含放行条目与可显示字段。必要四表各至少有一条合格记录，且实际输出/来源 bindings/派生引用闭合后，才可能形成 eligible；任何整表为空或必要来源/证据不可核验仍不能提交。部分放行必须标 partial，不能宣传“完整四表全通过”。

##### 逐表比较矩阵

| 主表与主键 | MetaTFT 对照范围 | OP.GG 对照范围 | 实际检查字段与缺项处理 |
|---|---|---|---|
| 英雄：`heros19[].key` → `units[].apiName` | `units.results[].unit`；合格 pool 的 units/name、合格 detail 的明确单位引用 | Set19 基础英雄元数据的 apiName，不用站内序号猜 | ID、实体类型；有同义字段时核羁绊 ID 集合、角色/形态等身份关系。cost、armor、magicResist、mana、initialMana、range、attackSpeed、已证同星级 hp/damage 等按字段规则。技能译文、图片不是投票字段。 |
| 装备：`equips19[].key` | `items.results[].itemName` 及合格 detail 的装备引用 | 基础装备元数据的 apiName；先解明确的数据引用，再按 ID 收敛槽位 | ID、物品类型；可证时核配方组件多重集、关联羁绊/类别。数值 effects 仅限有已证字段码表者；dataTFT effectAttr 目前不能自行解析成数值对象。配方重复组件保留。 |
| 羁绊：`races19[].key` + `jobs19[].key` | 合格 pool/name、detail 的明确羁绊 ID 引用；激活档位 token 仅按已证语法拆 ID 与档位 | 基础羁绊元数据的 apiName | ID、race/job 等已可证明的分类及关联身份；档位 minUnits/已证同分支数值按字段规则。未知 branch/style 不拍平、不由颜色推断。 |
| 强化：三组 `hexs19[][] .hexId` | 先补审自身 Set19/1100 的强化引用；本次已找到评级原件 006 的 type=augment、id；不把 S/A 评级当 rarity | 基础强化元数据的 apiName | ID、实体类型；有已证码表时核 Silver/Gold/Prismatic 分类、变体关联/出现阶段。等级数值按字段规则。Meta 只有 ID 不表示核过 rarity/效果或 19.1c。 |

非数值的实体分类/精确关联字段在两方有同义值时必须相容；实际比较路径及对应码表冻结在 converter 中，未证明的同名字段不强行比较。第三方未给这些字段记 not-covered。任何已证身份关系冲突排除条目，不以隐藏数值字段规避。

#### 最小资格载体与共同接口

保持既有 API 文件与封装；仅增 `manifest.eligibility` 摘要、`api/meta.json` 内完整 `eligibility`，以及需显示补丁的记录/facet 的 `sourceMeta.patchRef`。现有 `sourceMeta.patch/revision/runId/sourceUpdatedAt/fetchedAt` 和 `sourceProvenance` 含义不变，描述字段不冒充资格。

- `EligibilitySummary={schemaVersion:1,policy:'s19-live-crosscheck-v2',status:'eligible'|'ineligible',coverage:'complete'|'partial'}`；manifest 与 meta 四字段完全一致，status 必须由规则计算，单独标签不能授权。改 policy 是为了让旧消费者 fail closed，不以原 v1 eligible 标签解释新规则；旧 unknown/PBE 包不改标签迁移。`meta.eligibility=EligibilitySummary & {sources:Record<string,SourceQualification>,bindings:Record<string,OutputBinding>}`。
- `SourceQualification={family:string,ruleId:string,state:'verified'|'unavailable'|'unknown'|'rejected',issues:Issue[],evidence:Evidence[],converters:Converter[],patchInfo:PatchInfo}`。family/ruleId 是实现内冻结枚举，不是自定义脚本；每个 source key 对应一个来源族/身份版本，可细到 detail/guide。lookup、Meta pool/stats/catalog/detail/ranking、OP.GG recommended/stats/detail/build-up、dataTFT list/guide/positions 不能共用一张 ranked 证明。仅 lookup 增 `family='lookup',ruleId='lookup-crosscheck-v1',method='cross-check',crossCheck:LookupCrossCheck` 分支；原字段全部保留，其他来源 predicate 保持原语义。
- `Evidence={id:string,sha256:64小写hex,bytes:正整数,capturedAt:带时区ISO,httpStatus:number,request:{method:'GET'|'POST',url:安全公开URL,identity:已允许公开请求参数},observed:Record<JSONPointer,原JSON身份值>}`。observed 只含判定需要的 set/queue/patch/release/cluster/id/revision/generation/population/active 等小片段，保留缺失与 null、数值与字符串区别；保原响应摘要及出处，不放全文、私有绝对路径、Cookie/Authorization 或代理/签名秘密。HTTP 200 不构成正式证明。
- `Converter={id:string,version:string,sha256:64小写hex}`，绑定实际转换模块；`opgg-bottom-origin-v2` 仍只表示坐标转换。`OutputBinding={sourceIds:string[],records?:Record<string,string[]>}`，键为 manifest 允许的精确 API 路径；comps/guides 等混源集合按实际 compId/guide key 精确覆盖 records，detail 按本条及附加来源绑定，派生文档指全部实际输入。不得重复、漏记或额外加入业务记录，source key 必须存在。meta/seasons/来源状态等控制文档按固定 schema 验证。
- `Issue={code:string,sourceId?:string,path?:string,recordId?:string}`；固定 code 生成用户消息，原异常另留。资格 code 至少包含 `SOURCE_PBE / SOURCE_NON_S19 / SOURCE_UNKNOWN / SOURCE_MIXED / SOURCE_BINDING_MISMATCH / ELIGIBILITY_MISSING / ELIGIBILITY_SCHEMA_UNSUPPORTED / ELIGIBILITY_INVALID / CONTENT_BINDING_MISMATCH / PATCH_CONFLICT / VERSION_IDENTITY_CONFLICT`；入口另有 `NO_ELIGIBLE_SNAPSHOT / INVALID_COMP_ID / COMP_NOT_IN_SNAPSHOT`。保全部 issues，不用首错遮住其它矛盾。
- 生产者按原 bytes→SHA→observed 投影→来源 predicate→转换→输出 binding 核验。先生成来源结果、bindings 与 meta，再算现有 `manifest.files` 的 path/size/sha256 与 ZIP 摘要；不向 eligibility 重复放产物 hash 形成循环。运行端只复核内嵌证据、实际内容矛盾和文件承诺，不联网重新认证上游；发布验收仍须核包外原件与冻结转换代码，沿用现有 TLS/APK 信任模型，不另造 PKI。缺原件/无法重建的旧包保持 unknown，工具不自动补资格。
- 计划以唯一无 I/O 纯核 `shared/snapshot-eligibility.mjs` 及对应 `.d.mts` 供后端、工具、Web 共用，不建新包；Java 镜像同 schema/判定表并用共同 JSON 向量核一致性。接口固定为 `assessSourceEligibility({family,captures,relatedSources,converterFacts,crossCheckFacts?}):SourceQualification`、`validateSnapshotEligibility({manifest,documents,fileFacts}):EligibilityResult`、`assertSnapshotEligibility(input):EligibilityResult`（不合格抛含 code/issues 的 `EligibilityError`）、`formatPatchLabel(PatchInfo):string`。documents 是精确路径到解析值，fileFacts 来自同一原 bytes；纯核不做文件、网络、时间、写入操作，不改输入。
- Web 分阶段核仅增三个 runtime exports：`SNAPSHOT_BOOTSTRAP_PATHS`、`validateSnapshotBootstrap(input)`、`validateSnapshotDocument(input)`；原全量接口、结果与错误顺序保持，Node/Java/发布/构建不改成懒验。固定启动集合为 `api/seasons.json`、`api/lookups.json`、`api/comps.json`、`api/units.json`、`api/items.json`、`api/augments.json`、`api/unitItems.json`、`api/meta.json`，bootstrap 的 documents/fileFacts 键精确等于这八项，manifest 保留全部原文件承诺。
- `SnapshotIdentity={version,bundleSha256}`；bootstrap 无 issue 才返回 `{phase:'bootstrap',status:'ready',issues:[],context}`，否则为 `status:'rejected',context:null`。context 由纯核私有构造凭据与私有实例状态产生，clone/deepFreeze manifest/meta/computed sources/bindings/coverage/compIds；`checkedPaths` 仅为固定八项，`pendingPaths` 为原清单其余。plain/spread/JSON/as-any 或 `context.constructor` 不能伪造 context，不设跨请求可变“已验表”。`ready` 不是整包 `eligible`。
- bootstrap 核完整 manifest/bundle/路径三元组、两份摘要 schema/policy/status/coverage 与包头、全部 source 重算及 evidence/converter 身份、全部 binding 的路径/source/record/lookup/union 声明；任何 pending 文件绑定 unknown/rejected 源也立即拒绝。八项真实内容复用原 wrapper/content/inventory/record/patch checks；core compIds 与完整 detail 路径双向闭包。未读 bytes、实际 records、非空 facets 和 patchRef 保持 pending，不造 facts。
- 单文档门输入 `{context,path,document,fileFact}`，只接受核内真实 context、原清单允许路径及相同 size/SHA，复用原实际内容与记录/facet/source/patch checks，返回 `{phase:'document',status:'verified'|'rejected',identity,path,issues}`。`verified` 仅授权此 identity/path/bytes，不把 context 或整包升级；无合法 context 的 identity 为 null。完整 TS 类型包括 `SnapshotBootstrapPath`、`DeepReadonly<T>`、opaque `SnapshotEligibilityContext` 与两个 input/result，见[共享声明](<../shared/snapshot-eligibility.d.mts>)。
- 纯核不 I/O/hash/时钟，不能认证进入前已协同伪造的 documents+facts；Web 私有适配器必须对实收原 bytes 计算长度/SHA，再解析同 bytes。不得投影捕获的 manifest；CORE/detail 闭包、额外 docs/facts/bindings 或 handle 承诺变化可检出；进入前已协同删掉 optional 文件与 binding 而仍自洽的承诺，纯核不能知道历史删除，不新增 optional 必声明规则。Q2′ 文档定案不构成当前合格证明；docs、实现及独立复审全部完成前仍按现有门拒绝；真实 ready＋全部文档 verified ⇔ 全量 eligible 的正向性质等待真实正式输入，局部状态注入不能代替该证据。
- Node 读取适配器 `server/snapshot-validation.mjs` 提供 `verifySnapshotAt({root,layout:'snapshot'|'assets'})`，有限读取并核既有路径/size/SHA/文件集合后调用纯核，不自动修复、删文件或生成资格。snapshot 布局检查 ZIP 与清单；assets 布局检查 `api/manifest.json` 与实际 assets/api 成员，不伪称 APK 内不存在的 data.zip 已复核，原快照 ZIP 发布证据另保留。

#### Q2′ 核对报告与实际输出闭包

`state='verified'` 表示本规则下输出子集与披露方式经重算成立，**不表示上游 dataTFT 独立正式发布链已被证明**。`unavailable` 留给真实获取失败；证据缺失/身份未建规则为 unknown；显式 PBE/非 S19、结构无效/篡改、身份冲突造成整族不可用为 rejected。单条不足两方/字段冲突在报告内，不把每项非致命诊断提升为整包 ineligible；但四表任一无合格记录仍不能合格。

`Evidence` 仍为 `{id,sha256,bytes,capturedAt,httpStatus,request:{method,url,identity},observed}`，bytes/SHA 是实收原 HTTP body，不对重新 JSON.stringify 的投影算冒充原件；observed 仅允许真实原 JSONPointer。HTML/Flight 静态提取或已解码 dataTFT 明文不是新的 HTTP 200：在 crossCheck 的 artifacts 记录 `{id,kind:'derived-json',sha256,bytes,parentIds,converterId}`，连接至 evidence 原体或已有解码回执；其中的观察指针相对该 artifact 根。HTML 解析保 script/frame/Flight record 选择依据；不得把派生 `/data/...` 伪写成原 HTML 的 JSONPointer。不新解密、不执行下载 JS。未参与的 PBE 原体只在包外历史保全，运行诊断只记拒绝原因/零贡献。

以下是类型约束，不是可复制进生产的合成证据：

```ts
type Provider = 'datatft' | 'metatft' | 'opgg'
type Table = 'units' | 'items' | 'traits' | 'augments'
type Ref = { artifactId: string; pointer: string }
type Observation = {
  provider: Provider; rawId: string; canonicalId: string
  entityKind: string; refs: Ref[]
  fields: Record<string, { state: 'value'|'missing'|'null'|'empty'; raw?: JsonValue; refs: Ref[] }>
}
type LookupCrossCheck = {
  schemaVersion: 1; ruleId: 'lookup-crosscheck-v1'; target: { set: 'TFTSet19'; patch: '19.1c' }
  providers: Record<Provider, { state: 'usable'|'unknown'|'unavailable'|'rejected'; issues: Issue[] }>
  artifacts: Array<{ id: string; kind: 'http-body'|'derived-json'; sha256: string; bytes: number; parentIds: string[]; converterId?: string }>
  aliases: Array<{ from: string; to: string; basis: Ref }>
  observations: Record<Table, Observation[]>
  rows: Array<{
    key: string; table: Table; canonicalId: string; disposition: 'accepted'|'excluded'
    matchedSources: Provider[]; notCoveredSources: Provider[]; issues: Issue[]
    fields: Record<string, { state: 'checked'|'unchecked'|'hidden-conflict'|'missing'; refs: Ref[]; issues: Issue[] }>
    output?: JsonValue // 仅 accepted：由 dataTFT 机械投影、应用隐藏规则后的本条实际业务投影
  }>
  counts: Record<Table, { candidates: number; accepted: number; excluded: number; hiddenFields: number }>
  cascades: Array<{ path: string; recordId: string; issue: Issue; causedBy: string[] }>
}
```

- `key` 固定为 `table + ':' + canonicalId`。rawId 无效/重复等无法形成规范键的原行另以 artifactId+pointer 在 observations 的校验问题中保留，不丢行；不能拿数组序号冒充业务 ID。
- 三个 provider 槽都要报告；整体未取得和逐条未覆盖分开。一个 HTTP 响应中的重复记录不能算多个独立提供方。counts、matchedSources、notCoveredSources、fields.state、disposition、output 均由规则重算，不信任 producer 自填的结论。源数组顺序固定 datatft/metatft/opgg；报告按 table 固定顺序及区分大小写的 ID 排序，issues 的代码/路径/recordId 顺序 JS/Java 一致。
- 完整报告放 `api/meta.json.eligibility.sources.lookup.crossCheck`，在既有 meta 的 SHA/size 承诺内；不另加未受 bootstrap 校验的新 API。保全原体/完整对账明细另存本次 AWS 证据目录；运行报告不得放 Cookie/Authorization、秘密或私有路径。
- 增加 `LOOKUP_NOT_COVERED`、`LOOKUP_INSUFFICIENT_MATCH`、`LOOKUP_ID_CONFLICT`、`LOOKUP_FIELD_CONFLICT`、`LOOKUP_FIELD_UNCHECKED`、`LOOKUP_ALIAS_INVALID`、`LOOKUP_REFERENCE_UNRESOLVED`、`LOOKUP_CROSSCHECK_INVALID`。每个 issue 带 sourceId/path/recordId 中能确定者；fields/rows/cascades 存全列表，不只计数或首错。SOURCE_PBE、SOURCE_NON_S19、PATCH_CONFLICT、CONTENT_BINDING_MISMATCH 等原 code 继续使用。报告缺失/投影不符/非法 alias/计数伪造等升来源级致命问题；普通排除与字段隐藏留报告，不污染全包 fatal issues。
- 外层 lookup 的 OutputBinding 仍为 `sourceIds:['lookup']`，不另塞整个对照源进每个业务 binding；资格纯核核四表实际 ID 集合恰等 accepted 集合，实际字段恰等 output，hidden 字段确实不存在。其余 API/详情/facet 的原 records 精确闭包继续，所有基础引用须属于已接受集合；新增/漏记/字段复活都是 CONTENT_BINDING_MISMATCH。不得因报告写 accepted 就跳过真实内容。
- `assessSourceEligibility` 对 lookup 的输入新增可选 `crossCheckFacts`，从声明中取原观察并重算；recomputeSources、sourceEvidence 的 lookup 父源重验、完整验证、bootstrap 及逐文档门、Java 镜像都必须传同一事实，不能只补 producer。纯核不做 I/O/hash/时钟；包外发布核验必须用原体及冻结 converter 重建报告，现有 TLS/APK 信任边界不变。

**EligibilitySummary 与覆盖范围：**

- `status='eligible'`：必要基础子集、core、所用来源、实际内容与 bindings 全通过；不是“原始四表全部匹配”。四表任一为空、必要报告缺失、PBE 进入实际贡献、完整性不闭合等为 ineligible，不能提交/装包。
- `coverage='partial'`：任一条排除、provider/条目/比较字段未覆盖、unchecked/hidden 字段、级联拒绝或其他原设计来源族未完整合格时。当前事实只能预期 partial。
- `coverage='complete'`：既满足原设计全来源条件，又三方对全部主表条目覆盖且所有已声明可比较字段已核、无排除/隐藏/未核。complete 不由“有一行三方一致”或“无 fatal”推出；status 与 coverage 独立。manifest 与 meta 的四字段必须完全相同。
- 同源多页面相同不加覆盖票；未披露补丁/无可比字段必须在报告显示边界。不宣称确认了各家都没提供的所有游戏数值。

**下游不能半套。**基础条目不合格时，其独立图鉴/统计行不进入运行输出；含未放行单位的整条阵容及相应详情不输出，不删掉英雄后继续称完整阵容。装备推荐、变阵、羁绊成员列表、对象等可独立表达的 facet/引用行按既有 schema 整项拒绝并标缺项，记录父路径，不默默裁成“完整”。producer 必须报告源行数/接受/排除/字段隐藏与级联影响；不得依赖当前 model 的静默 filter 充当报告。

统一说明：“一致仅指已覆盖的身份与字段；未覆盖不代表相同。未交叉核对的值来自 dataTFT，数值冲突已隐藏。”两方放行不叫“三方已验证”“Riot 官方认证”或“正式发布链已证”。所有平台读同一份报告，不在 UI 另维护白名单。

#### Q2′ 报告结构补充（2026-12-12 队长裁定）

1. **提供方身份。**`provider.identityRefs: Ref[]` 指向本次观测所在 HTTP 响应链里真实的 set、archived、patch 字段。身份事实必须和观测值同属一个 HTTP 祖先，不能借用另一份独立响应；例如 OP.GG A02 不能借 A04 的 archived。身份不全的响应，其观测一律计为“未覆盖”，既不算同意，也不算反对。
2. **原值观察。**`artifact.observed` 的键为 `''`（整个响应）或 JSON Pointer，值是该位置的原始值。包外校验（抓取侧和 `verify_snapshot_readonly`）按原件 bytes/SHA 和转换器逐个核对 observed；包内（JS 纯核和 Java 门）只用 observed 重算，不读取原件。
3. **dataTFT 机械投影。**dataTFT 的 `fields.$output` 保存该条目机械投影后的输出行，以及指向 dataTFT artifact 的 refs。纯核核对 output 是否等于 observed 的机械投影，不一致则整包拒绝。
4. **可比单元格。**`cell.scope = {meaning, unit, level, state, patch}`，只有 scope 完全相同的单元格才互相比较；OP.GG 的 patch 必须正好是 `19.1c`。scope 不明或身份未证的值不比较，计为“未覆盖”。可比较字段的码表以交叉核对规则定案 §3 为准；scope 五个维度的取值码表由 A、B 共同固定，JS 与 Java 共用同一份，完整原文列入 t54/t55 的验收.md，运行时不能扩展。
5. **重算输入而非预设结论。**以上都是重算所需的最小输入，不是测试用证明。JS 纯核由 providers、artifacts、observed 重算 rows、counts、output；包内不信任任何预先算好的结论，缺这些字段的旧包仍然拒绝。
6. **基础四表来源入口。**抓取运行时不联网取基础四表，只读显式的封存证据包。入口为 `runScrape` 参数 `lookupEvidenceRoot` 或环境变量 `KIMI_LOOKUP_EVIDENCE_ROOT`，默认 `<root>/data/lookup-evidence`。证据包缺失、manifest 不符或父链不全时报错停止，不回落 PBE，也不回落网络。证据包由单独的有界封存步骤生成，补丁更新时重新封存；原有的统计采集请求不变。

#### 实际补丁与一致展示

- `PatchInfo={status:'exact'|'base-only'|'unknown'|'conflict',base:string|null,sub:string|null,basis:Array<{evidenceId:string,pointer:string}>,inheritedFrom?:string}`。basis 指本来源 Evidence 中的真实原值；`sourceMeta.patchRef` 指本记录/本 facet 实际贡献的 source key，多个来源贡献不得压成一个引用，各 facet/guide 独立保 ref 并经 bindings 追溯。Meta 列表战绩可引用已绑定 stats，详情站位/攻略/评级各指自己的来源。
- 统一 `formatPatchLabel`：exact 只接受已定义的小写 `a/b/c`，显示真实 `19.1a / 19.1b / 19.1c`；不扩任意字母。base-only 显示「19.1 · 子版本未披露」；unknown 显示「补丁未披露」；conflict 显示「补丁冲突」。只给 `19.1` 或对象的子版本字段 missing/null/空串时 `sub=null`，保留三者原差别，不据首版、日期、文件名、runId、`v28` 或请求 `patch=current` 补 a/b/c。有原件依据的 `{patch:'19.1',b_patch_version:'b'}` 与真实新响应对象 `{patch:'19.1',b_patch_version:'c'}` 可规范成相应 base/sub；原对象及两原子值的原类型仍保留，basis 仍指本 capture 的 `/resolved_patch`，不把对象改成展示字符串。stats/units/items 各投影自身的原 `resolved_patch`，missing 不造键、null 不填值，不跨族借补丁。`/resolved_patch` 标量、未知字母/类型及冲突沿用原问题与顺序；增加 c 不提升 lookup/PBE/未知来源的正式资格。
- `sourceMeta.patch` 只是描述：display 交叉核验接受裸 `19.x[a/b/c]` 或单层小写 `rls-` alias；两端行为一致，仅用于对照实际 `patchRef`，不扩来源 patch 语法、不作正式依据或继承。不同显式补丁保留 `PATCH_CONFLICT` 与对应 `CONTENT_BINDING_MISMATCH` 的真实 path/recordId；同 base 的 base-only 仍兼容。
- 继承仅限已验证的 generation/revision/response 绑定，并记录 `inheritedFrom` 和依据；相同 compId/cluster、近似抓取时间或当前请求不足。已证 Meta stats 的 `19.1b` 不能赋给缺独立 patch 的同 cluster detail。正式通道已证但 patch 未披露可显示未知，不因此判 PBE；依赖同补丁的合并/站位真值关系仍未验证。显式版本冲突报 `PATCH_CONFLICT` 及相应 binding mismatch，不用展示文字补证。
- 不同正式来源的 `19.1a / 19.1b / 19.1c` 可同包分别标注，不误判正式/PBE 混包，不把包头硬贴为最新 `19.1c`；全包补丁不唯一时显示「多来源补丁」。主列表/卡片、详情、overlay、设置/来源状态从同一 handle 解析 patchRef 并共用 formatter；来源原字符串/原 resolved_patch 对象、version/run、源更新/生成导入/抓取时间分别显示，不把 revision/artifactVersion 当补丁或更新时间。

#### 生产、工具及双端消费门

- **P1 生产与 fallback**：lookup/Meta 在 transform 前、各源在 transform/append/就地追加 guide 前完成资格；保原请求/响应证据，不丢 bytes 后补标签。旧 `requireSet` 只作赛季检查。OP.GG 固定公开 query，不让 path 许可任意 PBE query；资格错误不能被一般 partial 吞掉，普通请求错误保留。旧评级/detail fallback 仅可来自已合格旧包且本条来源/version、comp/cluster 与 lookup 绑定仍成立，文件存在不够，禁止旧 detail 配新 lookup。来源接线与已冻结坐标/对象实现串行，不重改选板。
- **P2 提交与工具**：最终完整 assert 位于 `current.next/rename` 前；失败不替换 current、不做旧包清理、不把 scrape-status 写成 `ok:true`。prepare 两条路径须在创建目标、改名旧 API、prune/copy 前验证源，目标完成后再验；readonly verify 共用同适配器且保 exit 0/1/2 的通过/失败/参数环境语义。build 在创建构建输出、aapt/签名前验证实际 `ASSETS_ROOT`，不能只靠 prepare。republish 的 dry-run/apply 均先验源，拒 PBE/unknown 换版洗白；仅合格原内容按严格新版本重发，保源时间/证据、单列 republishedAt，`bundle.path=snapshots/<to>/data.zip`，实核内容/ZIP，切 current 前再验目标。
- **N1 原生资格选择**：计划新增无 Android 依赖的 `SnapshotEligibility.evaluate(SnapshotFacts):EligibilityResult`，SnapshotFacts 包含 manifest、同包必要/声明文件校验、meta 证据、业务身份集合，不只传 eligible 布尔。DataSync 的 `readApi(String)`、`status()`、`sync(boolean,Callback)` 保持；内部不可变 `Selection{origin:NONE|BUNDLED|CACHED,manifest,eligibility,compIds,...}` 用一个 volatile 引用原子发布。`SnapshotSelection.choose(bundled,cached,expectedVersion)` 先验完整资格再排序，缓存另核 prefs、目录/version；较新合格胜，同版合格 cache 优先，高版本 PBE/unknown 不参加比较。两边非法选 NONE，保旧目录和用户 prefs，不扫描/清空历史或以 `active=null` 自动回 PBE 内置。主窗口/小窗继续共用同一 DataSync。
- **N2 无包与单包读取**：NONE 时业务 `readApi` 返回 null，由 LocalServer 返回 404；`/api/manifest.json` 与 `getDataStatus` 仍给可读 JSON，至少含 `runtime={available:false,selected:null,reason:'NO_ELIGIBLE_SNAPSHOT',candidates:[{origin,version?,code}]}`，不伪造有效 version/TFTSet19 manifest。合格时在真实 manifest 增 `runtime={available:true,selected:'bundled'|'cache',reason:null}`。选中包缺文件仍 404，不从另一包补洞，读出的 bytes 必须属于该 manifest。
### N1/N2 临时例外（2026-12-19，captain 批准，随 vc42 生效）

- **范围**：仅 Android 运行端 `DataSync.readApi` 的「NONE/未授权时按本包 manifest 申报 path+size+sha256 直读」，仅限该包内**已申报且哈希相符**的文件；未申报、哈希不符、路径不合法一律 404。
- **条件**：① 只能在 `status().runtime.display` 显式标注的降级态下发生（`waiting`/`degraded`/`verified` 三值，`degraded` 时 UI 必须可见「只读展示、未过资格」提示）；② 不改变 `available:false`、`reason:'NO_ELIGIBLE_SNAPSHOT'` 的真实语义，也不据此写同步成功或 `data-version`；③ 不用于 detail 跨包补洞。
- **原因**：App 侧在 256MB 堆上复算 13MB 资产资格会长期 GC 抖动（实测 `Clamp target GC heap from 314MB to 256MB`、503 常驻），资格门改由 CLI/构建期承担；运行端在无 attestation 前只做展示。
- **回退**：CLI 产出可核 attestation（小体积签名摘要，App 只做摘要校验）落地后，删除降级分支并恢复 N1/N2 原文语义；删除前 `docs/` 本段保留为唯一例外记录，其他条款不变。
- **验证**：vc42（`b1f7a8a3…`，vc42/1.5.4）虚拟屏实测：`/api/{seasons,lookups,comps,units,items,augments,unitItems,meta,opgg,datatft}.json` 全 200、`comps.json` 293274B/126 条、列表渲染「S19·正式服 126 套阵容」与卡片统计。
- **N3 同步与诊断**：先核清单结构/资格摘要；只有与已验证 active 同版且 bundle 摘要、file triples、资格声明完全一致，才可复用资格报未变，其余不能仅凭版本提前成功。保下载/ZIP/entry/size/path/SHA 校验，stage 完整核资格后才与合格 active 比较并提交。等版内容冲突拒 `VERSION_IDENTITY_CONFLICT`，较旧合格云包拒降级；本地 NONE 时旧 PBE 版本不能挡住合格包。已有目标目录不同内容不破坏性覆盖，须用新的唯一发布版本。新增诊断阶段 `ELIGIBILITY_VALIDATE` 与固定资格类别，事件仍仅 `{changed,message}`；仅有合格 active 才说继续使用当前数据，NONE 明确「当前没有合格正式 S19 数据」。保完整异常、TLS/CloudConfig/URL、20MiB ZIP/单 entry、64MiB 总解包、500 文件、1MiB 清单及原子指针规则；不自动重试，last-check 仅记尝试，失败不迁移 data-version 或用户偏好。
- **N4 悬浮入口**：DataSync 增 `canOpenComp(String):boolean` 或等价内部成员校验，接主桥、OverlayService、权限返回及 prefs 恢复。格式合法不等于当前合格集合成员；既有 CompIds 已拒 `_pbe` 的 ID 叶节点不重复改写/扩族。不删旧 comp 偏好，拒绝给明确原因，不换第一条。
- **W1 单身份读取**：只在原 api-client/overlay 入口合法可写后接线，不另建同作用入口或改名绕过 guard。原 client 提供 `getQualifiedSnapshot():Promise<QualifiedSnapshot>` 与 `readQualifiedDocument(handle,path):Promise<unknown>`；handle 冻结真实 manifest/meta/资格及 `snapshot identity=(version,bundle.sha256)`，逐文档核文件 SHA/size、来源 binding/记录 ID。跨请求 active 切换导致身份/hash 不合时报 `SNAPSHOT_CHANGED`，不拼包；meta/启动 core 可先验，detail 同 handle 延迟读取，不要求首屏下载全部详情。
- **W2 状态、缓存与偏好**：globalStore 仅在合格启动集合完整就绪时整体替换；只能保已有合格 handle 的内存数据，不保未验证请求缓存。列表/详情/units/items 缓存 key 加 snapshot identity，不只用 season/compId；独立强化页也走同门。持久化旧 season 不是证明，未就绪/无包/拒绝状态不得硬贴 S19 正式服。评分前设资格门，仅移除旧 `_pbe` 来源兼容并限制真实 ranked 缺 source 识别，不改分数/权重/百分位。overlay 无 Kimi 桥也经本地 HTTP 同门，保请求 token；非法、`_pbe` 或当前包不存在的深链明确拒绝，不静默选首条，未传 comp 的正常列表选择保持。收藏原 ID、三项 Web 持久化键及 `kimi/kimi-overlay/kimi-update` 保留，未匹配只提示，不迁移成 ranked。

#### 19c 抓取完成判据（T74-S19-ACQUISITION-20261218）

用户决策（2026-12-12 补充2 之后 `m07374`）：**取得当前小版本 `19.1c`，或取得有来源依据的当前最新 S19 阵容，即视为相应项已抓取**，不再以「完整 lookup 表的 formal-release-proof」作为抓取门槛。本条只解除抓取口径，不解除任何合格判据：Q2 原文的 formal-release-proof 继续作为 lookup 来源资格与最终快照 eligibility 的判据（上方各节照旧），**抓取完成不等于快照合格**。

- **判据边界（`s19-acquisition-v1`）**：`shared/snapshot-eligibility.mjs` 的 `assessAcquisition({family,captures})` 与 `android/src/com/kimi/tft/SnapshotEligibility.assessAcquisition` 逐行镜像，两端用同一输入得出同一结论；只吃本族 evidence 与来源自证指针，不读 `crossCheckFacts`、不判表完整度、不改 `assessSourceEligibility` 的 state。`state ∈ rejected | none | partial | complete`；`captureComplete` 只表示响应确实取到（`httpStatus=200`、observed 非空、sha/bytes/时间/请求身份与绑定一致），`targetDataFetchComplete` 另外要求 S19 set 身份与版本依据成立。
- **版本依据只有两类，且必须可指认到具体证据字段**：①显式 `19.1c`（`patchInfo.status='exact' && base='19.1' && sub='c'`，指针对齐上方既有补丁指针与 `b_patch_version` 规则）；②来源自证的当前指针——MetaTFT 统计族请求 `patch=current`（其响应 resolved patch 的已登记别名）且 set/queue 合格，或 OP.GG `metadata.active` 与 `metadata.generation` 的 set/patch/artifactVersion/runId 四字段一致且 `archived=false`。调用方声称的 latest、路径里的 19、抓取成功本身都不是依据；缺依据即 `ACQUISITION_VERSION_UNKNOWN`（state `partial`）。
- **仍被拒绝的输入**：显式 PBE（`SOURCE_PBE`）、PBE 与 live 同族混用（`SOURCE_MIXED`）、非 S19 赛季（`SOURCE_NON_S19`）、补丁互相冲突（`PATCH_CONFLICT`）、不满足来源约束（`ELIGIBILITY_INVALID` / `SOURCE_BINDING_MISMATCH`）→ state `rejected`；非 200、缺体、绑定与请求不符 → `ACQUISITION_INCOMPLETE` 且 state `none`。不完整或失败的原始抓取不能记成功，不得手填 `eligible` 或删除关键检查来放行。
- **与最终资格分开**：表完整、Q2′、阵容统计约束、绑定完整与最终 `state='eligible'` 仍按上方各节独立核验；`assessAcquisition` 的 `complete` 不得被任何调用方当作快照合格、装包或同步通过的依据。三轮同表链补证的 historical unknown 事实、§3.6 视觉口径与来源披露照旧保留。

#### 定向验收与未完成事项

按本节影响域核十类场景：①真实原件单源正向与真实完整正式包；②各源/包级显式 PBE；③ranked 顶层混 PBE lookup/detail/guide/position/ranking 及正式 a/b/c 分列；④缺 schema/未知 rule/只有 set19/patch19/缺证据、正常说明不误伤、base-only/unknown 与禁止无据继承；⑤实际非 S19 及无合格评级；⑥较新非法缓存、两合格排序/同版 cache 优先、两非法 NONE 且 prefs/目录不清；⑦网络/hash/资格/stage/pointer 失败只保合格 active 与单包 404；⑧桥/权限返回/prefs/深链/独立评级/cache/patchRef 及跨请求切包；⑨prepare/verify/build 实际 ASSETS_ROOT/republish/scrape 各路在替换、清理、签名、current 切换前拒绝；⑩同身份候选、同签名升级、真实 DataSync/主界面/overlay、保全后生产部署及后继更高版本 OP.GG 持续供给。只运行对应定向验证，不跑全仓；实际 Java 规则/选择类由真 JVM 测，不重写算法替身。

真实来源/patch 纯函数可用已绑定原件与隔离负例；合成判定值只测状态机，不引入生产可接受的 test-only proof，不以 synthetic 整包补签正式交付。旧「两包无效回内置」断言须按 NONE 契约替换但留原字节/覆盖，ID 叶节点既有定向段不重复。T28 定案时完整正式 lookup、推荐/dataTFT 的独立正式证据、原入口 guard、真实构建/设备/生产闭环仍有缺口；统计已证 `19.1b` 不证明详情同补丁或三源逐格同版，图三根因未据此解决。文档完成只解除实施文档前置，不解除 t7、独立复审或生产门禁。

## 2. 新增 OP.GG 数据契约

实现入口：[opgg.mjs](<../server/opgg.mjs>)、[opgg-model.mjs](<../server/opgg-model.mjs>)；快照接线位于 [scrape.mjs](<../server/scrape.mjs>)。

### 2.1 两类阵容保持独立身份

| 内容族 | `compId` | 实际含义 |
|---|---|---|
| 编辑推荐 | `opgg_19_recommended_[1-9][0-9]*` | OP.GG × TFT Labs 编辑推荐、真实出装/站位与分级攻略；首位非零 |
| 统计阵容 | `opgg_19_stats_<32位小写hex>` | OP.GG 正式服统计聚类及其统计详情 |

`compId` 是列表渲染、收藏、详情和原生悬浮入口的统一主键。上游 `id` 可为数字或字符串；OP.GG 不伪造 MetaTFT 的 `clusterId`。既有 `comp_19_[0-9]+_[0-9]+_(pbe|ranked)` 身份继续兼容。

### 2.2 来源、时间、单位

每条 OP.GG 记录携带 `source:'opgg'`、`sources:['opgg']`、`sourceKind`、`sourceId`、`sourceTier`、`tierSource:'opgg'`、`statsAvailable`、`sourceUrl`、`sourceUpdatedAt` 和 `fetchedAt`。`sourceMeta` 保存赛季、patch、revision/artifactVersion/runId、region、tier、窗口与样本口径。

旧MetaTFT向后兼容仅在共享评分逻辑的既有Meta桶内、`source === undefined`且`compId`匹配`^comp_19_[0-9]+_[0-9]+_(pbe|ranked)$`时，对增强输出补`source:'metatft'`供主界面/详情/overlay一致识别；原raw记录、评分与时间保持，未知ID、`source:null`、空字符串及显式其他来源均原样保留。

- 保留上游档位，包括统计阵容的 `OP`；缺档位显示「未评级」。OP.GG 档位不经过 MetaTFT 百分位重算。
- `sourceStats` 保存原始小数概率和计数；兼容顶层 `firstRate / top4Rate / pickRate` 转为百分数，`avg` 对应真实平均排名。
- 编辑推荐缺少独立对局统计时，统计字段省略且 `statsAvailable=false`。页面显示「编辑推荐」「—」，不补零或伪造影响值。
- 统计以来源自己的 `stat.label`、`compsCount / totalCount` 为依据，保留 `stat.deck` 与分母说明；不把对局出现率直接当玩家占比。
- 请求窗口 `window=72` 的小时参数与实际 `observedWindow` 分列，来源实际采样范围不能由请求值代替。
- `sourceUpdatedAt` 是兼容时间字段，语义必须结合 `sourceMeta.sourceTimeRole`：`source-updated` 才称「源更新时间」，`generation-imported` 称「生成/导入时间」，不得当作源内容更新时间。时间只接收带确定时区的原值；无时区日期保存在 `sourceMeta.sourceUpdatedAtRaw`，统一时间字段保持空值；`fetchedAt` 单列为抓取时间。revision 与 runId 不是内容更新时间。
- `set / patch / locale / revision / runId` 按相应族校验。推荐列表、推荐详情、统计列表、统计详情的表与版本不得交叉借用。

### 2.3 单位、站位与攻略

- 基础资料必须是 `TFTSet19`。先按 `apiName` 精确映射；仅唯一的大小写同名可规范化并记录。缺任一阵容单位则排除整条并保留原因，不按中文名猜测，也不悄悄交付半套队伍。
- 重复英雄使用 `unitInstances` 与全队 0-based `unitOrdinal` 区分。每个实例独立保存星级、装备和站位；不能以英雄 ID 为字典键合并两个同名单位。
- **规范坐标（2026-12-08 修正）**：`position` 继续采用底边起点 1..28，公共消费式为 `screenRow=3-Math.floor((position-1)/7)`、`screenCol=(position-1)%7`；各来源入站转换独立，不修改公共 `getRowCol` 或全局反转其他来源。
- **推荐与过渡**：源 `hex.row/hex.col` 为 0-based，归一化为 `position=hex.row*7+hex.col+1`；最终 board 与 `opggGuide.buildup.*.boards` 使用同一语义。官网推荐 renderer 的显示行为为 `screenRow=3-hex.row`、`screenCol=hex.col`。保留源实例 ordinal、星级、装备与 revision；此前 `(3-row)*7+col+1` 会在公共消费者处再次反向，已撤销为当前契约。
- **统计**：源 `cell.x/cell.y` 为 1-based，归一化为 `position=(cell.y-1)*7+cell.x`；官网统计 renderer 在屏幕行 `p`、列 `h` 匹配 `cell.x===h+1 && cell.y===4-p`。合法坐标范围与已有 `positioningBasis / level / sampleN` 保持。此前 `(4-y)*7+x` 展平显示行后再次被消费者反向，已撤销为当前契约；最终变阵列表仍不用于猜站位。
- **选板与变换分开**：上述方向关系由历史原响应与官网静态 renderer 独立核实；这不等于已实测官网默认选板。保持现有选板业务，当前不据有条件的本地选择器投影改写 guide、fallback 或 variant。官网 `getTftCompBuildUpAction` 的同 run 返回、服务端归一化与三来源同版本网页真图仍待补；特定 build-up 候选只有在上游响应/单位/等级等前提一致时才成立，不宣传为官网实选。
- **独立棋盘对象**：详情与对应的已观测棋盘可提供独立 `boardObjects` 集合，每个对象保留稳定 `objectId`、`sourceId`、精确 `metadataId`、对象类别或 `slot`、规范 `position`、原始 cell 与所属来源 board 身份。已有查找资料精确给出的 `assetNames` 可解析特殊对象，例如 `DA_OceanSong19_Rainstick` → `TFT19_Rainstick`（雨棍，`slot='beachPop1'`）；在已归档 build-up 样本 `cell={x:2,y:2}` 中对应 `position=9`。这是该输入样本，不是全局固定站位。
- **对象与英雄分账**：特殊对象不加入 `comp.units` 或 `unitInstances`，不增加人口、羁绊或英雄统计；普通英雄映射继续严格，不为特殊对象放开模糊匹配。按独立稳定身份保留对象，和英雄一起检查占格冲突；缺图用可读占位，缺坐标、未知映射或冲突明确记录缺项，不能静默丢弃后宣称整板完整。主界面/overlay 使用同一规范位置显示对象，并在板外提供名称/类别/来源位置说明，不混入英雄明细数量。
- **完整性与迁移**：原 `positioningComplete` 继续只表示英雄实例站位覆盖，整板对象覆盖另行表达；保留同名英雄的独立 ordinal。新归一化输出记录可区分新旧公式的转换版本或等效 provenance，并由已绑定原始输入重建严格递增版本的新快照。旧快照、原 fixture、回滚证据保留，不在前端读时普遍翻转旧 `position`，避免二次反转。只改适配器而沿用旧错误快照不算修复闭环。
- 源站未给站位时保留真实队伍/装备并显示缺项；`cell=null` 与合法空格分开。dataTFT 与 MetaTFT 本轮不跟随 OP.GG 翻转：dataTFT 攻略链接与独立站位缓存的输入不一致、缺对应旧缓存/同版码表，MetaTFT 缺同 cluster 原响应与网页真值；这些缺口单列保留，现归一化数据自洽不充当源站逐格依据。
- 原详情封装继续提供 `item / builds / positioning / positioningComplete / early_options / options / counters / final_level`，独立对象为可选增量字段，旧两源及无对象输入保持兼容。新增真实文本与分级内容归 `opggGuide`；编辑推荐装备没有独立 `count/avg`。

### 2.4 获取与失败边界

公开推荐页与其引用 chunk 提供列表及只读详情 action 定位；静态内容只解析，不执行。统计入口使用已确认的 `tft-api.op.gg` v4 decks 接口，ALL 段位省略 tier。详情请求与列表的版本/runId绑定。桌面客户端的 timeline 上传接口不是本项目的推荐数据入口。

请求保持限定公开 origin、35 秒超时、最多 2 路并发、响应体上限 8 MiB、最多 200 条详情。action ID 从本轮页面引用的静态代码按已确认函数名解析，而非永久写死某次部署值。

来源报告 `api/opgg.json` 使用 `{success:true,data}`，记录 `schemaVersion:1`、`set:'TFTSet19'`、两族状态、接受/排除计数、版本、时间、warnings 和原始错误。状态为 `ok / partial / unavailable`。manifest/meta增加相同来源摘要，保留旧消费者需要的兼容字段。

单族失败保留真实错误，另一族可独立加入；整源失败也必须可见。失败族不拿旧内容冒充本次新抓取。现有 MetaTFT/dataTFT 集合在 OP.GG 追加前完成其装备统计派生，避免新增推荐改变旧统计口径。

## 3. 可观察界面规则

### 3.1 视觉与布局

核心 tokens：背景 `#101816`、surface `#18231F`、抬升面 `#22302A`、主文字 `#F3F2E9`、次文字 `#B6C5BC`、薄荷操作 `#8DE0BC`、品牌麦金 `#E7C38A`。色值集中在应用主题层；独立 overlay 与原生底色使用等值映射，避免污染 monorepo 其他应用。

- 第一眼：阵容名称/等级 → 核心英雄和完整队伍 → 战绩 → 来源/时效 → 次操作。
- 手机宽 320–599 CSS px 使用底导航；600–839 保持底导航与增宽内容；≥840使用侧导航和详情 pane。
- 主界面有效中文至少 12px；攻略正文 14px / 23px；主触控至少 44×44 CSS px。overlay主文字13px、辅助至少11px。
- 长中文换行、真实队伍换行、统计可变2×2；通过布局分配空间，而不是无限缩字号。
- 交互动画120–220ms，并遵从 reduced-motion。对比度与布局以新运行图测量，tokens本身不算视觉通过证据。

### 3.2 来源和缺项

| 场景 | 展示与行为 |
|---|---|
| 来源不同 | 列表标记录来源；攻略、统计、站位各按自身来源标注；多源可展开查看 |
| 来源无记录 | 筛选区只显示有记录的来源，设置页仍报告来源不可用原因 |
| sourceTimeRole为generation-imported | 明确写「生成/导入于」，不标「源更新于」 |
| 时间只有 fetchedAt | 明确写「抓取于」，不用「更新于」替代 |
| 时间缺失或无效 | 「更新时间未知」，不出现 Invalid Date |
| 快照较早 | 超过2×refreshHours（缺参数时基线8小时）提示年龄，保持内容；这不是服务失败判据 |
| 数值缺失/非有限 | 「— / 暂无统计」；真实0正常显示 |
| 局部缺站位/攻略/统计 | 明确当前来源覆盖，其他可用内容继续展示 |
| 请求失败 | 局部错误与重新读取；与真实空内容分开 |
| 缺图 | 中性语义占位与实体名称；猫图只作品牌，不代替缺失英雄/装备 |
| 旧收藏未匹配当前快照 | 保留原ID并提示未匹配数量，不自动删除 |

稀有度（银/金/棱彩）、强化强度、阵容等级是三套口径。S18强化参考榜在S19目录中必须持续标明参考赛季；同apiName的强化变体保持独立。dataTFT攻略的字符串/数组tips与作者署名保持兼容。

### 3.3 双 WebView 与返回

主界面和 overlay 是独立页面，后者使用 `overlay.html?comp=<encoded-id>`。小窗内容不假设拥有主 WebView 的 `window.Kimi`，也不重复实现原生关闭、透明度和猫球控件。

主 WebView 保留12个桥方法：`openOverlay(compId,title)`、`closeOverlay()`、`hasOverlayPermission()`、`requestOverlayPermission()`、`syncData()`、`getDataStatus()`、`getVersion()`、`copyText(text)`、`minimize()`、`exit()`、`openExternal(url)`、`checkUpdate()`。

- 同步事件仍为 `kimi-sync-finished`，detail仍为 `{changed:boolean,message:string}`。`changed=false` 不是成功证明；保留原始message，区分等待、未变更、成功、失败。
- 返回按钮精确语义保持「返回阵容」「关闭设置」，新图鉴阅读层为「关闭图鉴」；系统返回先关闭可见最上层。
- 持久化键保持 `kimi-tab`、`kimi-favorites`、`kimi-global-storage` 及原生 `kimi / kimi-overlay / kimi-update`。
- 搜索/筛选/滚动按现有visited页面保持；关闭阅读层后恢复触发位置。
- 复制算法、`processComps`、`countCompTraits`、光明装备判定与官方帧、强化材质与阶段算法继续共享；小窗请求token继续防旧请求覆盖新阵容。

### 3.4 筛选收折与紧凑棋盘（T16-UI-20261208）

本节为 2026-12-08 已冻结的界面子契约，仅定义筛选交互与棋盘几何。设计完成不代表实现、运行或来源逐格验收通过；来源坐标与棋盘对象另行核证。本节不改变评分、来源、排序算法、统计口径、图鉴及原生窗口功能，不用 CSS 翻转或修改公共 `getRowCol` 修复来源方向。

#### 筛选与返回状态

- **F1 默认收起**：首次挂载 `filtersOpen=false`，桌面同样默认收起；搜索框和收藏按钮常驻同一行，下一行放筛选开关、有效条件摘要及有条件时的重置。来源、评级、排序三组 `FilterBar` 与评级解释一起收折；选择立即应用，不新增确定按钮，不自动收起。结果数继续复用 `role=status`，保留既有 `processComps` 与过滤顺序及真实零结果。
- **F2 条件与摘要**：条件数是已生效非空 `query`、`source !== 'all'`、`tier !== 'all'`、`favoritesOnly`、`sort !== 'composite'` 五个布尔条件之和；不用未生效的 `input` 计数。开关为「筛选」或「筛选 · N」。默认摘要「全部阵容 · 综合排序」；高级条件按来源、评级、排序列出非默认值，搜索和收藏由常驻控件表达。摘要允许两行，完整已选高级条件应直接可读，不只依靠截断文本或 `title`。
- **F3 精确重置**：工具条重置和零结果态「清除筛选」同时清空 `input/query`、恢复 `source/tier='all'`、`sort='composite'`、`favoritesOnly=false`；保留收藏集合、未匹配收藏、来源数据与收折状态。原「显示全部阵容」仍只退出收藏模式，搜索框清除仍只清查询。重置控件随条件数归零消失时，焦点回筛选开关。
- **F4 状态保持**：开合不改变筛选值、结果、列表滚动或 `VList` 实例；同一 visited 页面经详情返回、导航往返，保留输入、查询、来源、评级、排序、收藏模式、收折状态与滚动。新挂载或刷新恢复默认收起，不新增持久化键；实际条件变化后的滚动沿用既有行为。
- **F5 键盘与布局**：开关用 `button type=button`、`aria-expanded`、稳定 `aria-controls`，复用 `SlidersHorizontal` 与 `ChevronDown`。收起时内部选项和说明卸载，无隐藏可聚焦控件；展开不强制跳焦，Enter/Space 切换。焦点在面板内部时 Esc 只收起并归焦开关，不夺取详情或搜索按键。320–412px 下搜索与收藏同排，摘要可两行且开关/重置保持可用；展开面板 `max-height:min(40dvh,240px)`、纵向滚动，外置开关始终可达。≥840px 时三组可横排。折叠后不保留原筛选占位高度，运行时测量列表可视高度增加；状态不只靠颜色表达，遵从 reduced-motion。

#### 棋盘与板外明细

- **B1 坐标语义保持**：接收既有规范 `position` 与 `unitOrdinal`，固定 4×7、28 格，屏幕行列与公共 `getRowCol` 一致；0-based 行 1、3 右移半个水平节距。奇偶取棋盘行数据，不取混有方向提示的父容器 `nth-child`。主界面与 overlay 均保留 `data-position`、`data-board-row`，补 `data-board-col`；方向标签本身不作为来源方向正确的证据。
- **B2 唯一几何**：设棋盘内容可用宽为 `W` CSS px，主格宽上限 46px、间距 `g=4px`，overlay 上限 39px、`g=3px`；`w=min(cap,(W−6.5g)/7.5)`、`h=1.14w`。格子左上角为 `left=c*(w+g)+(r%2)*(w+g)/2`、`top=r*(h+g)`；总宽 `7.5w+6.5g` 居中，总高 `4h+3g`。允许 1 CSS px 内浮点舍入。两端采用同一六角轮廓 `polygon(50% 0%,100% 25%,100% 75%,50% 100%,0% 75%,0% 25%)`，不靠自然文本行高或负 margin 压缩相邻行。
- **B3 格内层**：仅头像/费用色边框底层裁成六角；真实星级与至多三件已有装备置独立绝对层，均在格框内，不增行高或被头像裁切。保留 `Item` 光明帧，未知星级不补一星，已知 1/2/3/4 星沿现 `starTier`；长名称和费用文本移出网格自然流。不按职业、费用或名称改位，同输入的主板和小窗保持 `unitOrdinal/stars/items` 一致。
- **B4 可达明细**：棋盘下复用 `details/summary`「棋子明细（N）」，首次打开阵容默认收起，summary 至少 44px，键盘可展开。完整显示名称、费用、真实星级或未知、装备名称/图标、副本 N、来源已给坐标；部分缺位也列身份。小格是非交互图示，不叠造互相覆盖的 44px 点击面；hover/title 仅作补充。缺图保语义占位与完整名称，保留原英雄/装备页签。
- **B5 实例与尺寸**：按 `unitOrdinal` 区分同名实例，不按英雄 ID 合并；保留每份独立装备、星级与站位。羁绊高亮/调暗保持且不移动格子。容器含方向提示和内部 padding、不含 section 标题及板外明细的高度目标：主 ≤270px、overlay ≤230px；上限网格分别约 221.8px/186.9px，提示与 padding 预算分别 ≤48px/43px。窄屏按宽度公式缩小，宽屏居中。以上均是待运行测量的设计阈值，不是当前实测结果。

#### 缺项与验收边界

- **E1 人口与路线 DOM**：合法站位仍是有限整数 1..28。先过滤到至少一个合法站位的 level，再建 section；无位 level 的标题、说明、名单、空棋盘和占位均不创建 DOM，notes-only 同样省略。无任何有效 level 的路线整体省略，全路线无位时不留空「OP.GG 运营路线」标题；既有非棋盘过渡分析有真实内容时仍展示，不按名单猜位。
- **E2 总空态与部分缺项**：概览/overlay 全无合法站位时沿原「暂无站位数据」，棋盘容器、28 格及前后排标签 DOM 均为零；overlay 完整队伍与核心出装保留。部分缺位时保留 28 格，只画已知实例并在板外标明缺项。错误/重试、加载与真实空态分别保持。
- **A1 本次验证**：沿 §5 既有视口，主 320×568、360×800、390×844、412×915、600×900、768×1024、840×900、1024×768；overlay 250×500、290×600、352×640、440×780。按本次影响域选定定向场景，记录闭合/展开、焦点和列表高度、组合条件/重置/返回滚动、28 格/半格错位/高度/无横溢出、明细/缺图/副本与无位 DOM；长姓名、0/1/3 装备、未知/3/4 星不改变格框。真实浏览器截图与 DOM 使用同一候选 Web/API 身份，旧通过数和本地替身不承接为新运行结果。
- **A2 来源真值另验**：几何自洽不等于三来源同阵容、同版本逐格一致。来源原坐标、特殊对象、dataTFT 输入矛盾及缺失原响应仍单列核证；在获得对应依据前，本 UI 子契约不对来源方向或网站实际默认选板签字。

### 3.5 小一号紧凑布局与石墨蓝灰冰蓝（T31-COMPACT-ICE-20261209）

本节按 `T30-COMPACT-ICE-20261209` 追加，优先替代 §1/§3.1 的松墨、暖白、薄荷配色及下述明确的 chrome/密度值，旧原文保留历史依据；不另造主题体系。T16 筛选与棋盘、§2.3 来源坐标/对象、T21、T24/T29 保持。**棋子 cap/g 未变：主 46/4、overlay 39/3**；不使用全页 `zoom/scale`，不新增主题开关，不删五导航、六详情、四图鉴、设置或原生悬浮功能。主触点 ≥44×44 CSS px、有效正文 ≥12px、攻略 14px/23px、overlay 主文字 13px/辅助 ≥11px，完整名称/队伍/星装/来源与长状态不能为减高而截掉。

**完整定值的固定权威引用**：本节摘要连同 [T30 中文冻结设计 §2–§7](<../../tft基米助手全面接手-20261208/前端/t30-紧凑新主题/紧凑蓝灰冰蓝设计.md#L33-L223>)（38021B，SHA-256 `bd22ce92537ca069c9e470e5fea76f253c606c7b902cd3d2d08cf9766fc22e50`）和 [T30 结构化冻结合同](<../../tft基米助手全面接手-20261208/前端/t30-紧凑新主题/design-contract.json>)（45660B，SHA-256 `c3edbd33e6ad3ec55c3b6810456d7538cbb4394984334bab2d02d56e65b26859`）共同构成本节契约。完整 24 项 `tokens`、46 项 `dimensions` 的精确 selector/现值/新值/媒体覆盖、`mode`、`preservedSemanticColors`、`hardcodedColorActions`、`board`、`patchAndStateSlots` 和 `acceptance` 均按这两份既有产物固定引用，不以可变 task.output 或本摘要替代；若身份或两载体定值不一致，先核对，不擅定。仅覆盖明确样式值，未列功能与约束不变。

#### 新主题与密度摘要（尺寸均为 CSS px）

- `color-scheme:dark`，字体栈保持；`--km-bg=#0F1724`、`--km-surface=#182435`、`--km-surface-raised=#223149`、`--km-surface-selected=#263F58`。
- `--km-text=#EDF4FC`、`--km-text-secondary=#B8C8DA`、`--km-text-muted=#96ABC2`、`--km-border=#40546D`、`--km-border-control=#7891AD`；`--km-accent=#91D5FF`、`--km-on-accent=#102436`、`--km-brand=#C8D9EE`、`--km-focus=#C2EAFF`。surface/selected/text 实色，不普遍叠 opacity；focus-visible 2px，主 offset3px、小窗内收2px。
- alpha 仅按原合同明确层：`--km-scrim=rgba(3,8,16,0.72)`、`--km-portrait-scrim=rgba(15,23,36,0.79)`、`--km-star-scrim=rgba(15,23,36,0.87)`、disabled `0.55`、shadow `0 8px 24px rgba(0,0,0,0.30)`；control radius `10→8px`、card radius `16→12px`。用户原生透明度不变，棋盘 dimmed `.45` 与事实匹配调暗 `.5` 保留。
- success `#A8DFB6`、warning `#F0CD8D`、error `#F2ABA4`、info `#B7D8EE` 保持；费用、S/A/B/C/D 评级、银/金/棱彩材质及官方光明帧沿合同逐值保留，星级 `#FFE58D`、主光明边框 `#EFC66E` 保留。overlay 已知评级不得被 OP.GG 统一 accent 覆盖，费用2绿色不是旧主题残留。
- 应用层 tokens 为唯一颜色源，主 kimi 映射沿用，overlay CSS 顶部 `@import './tokens.css'` 且 fallback 等值；既有 HTML theme-color 目标 `#0F1724`，先核原标签。头像/棋盘星底及未知费用 fallback 按 `hardcodedColorActions` 定点收口；不污染共享 UI/其它应用，neutral 滚动条与 reduced-motion 保持。

| 范围 | T30 现值 → 冻结新值摘要；精确覆盖仍见 46 项 dimensions |
|---|---|
| 标题/导航 | header padding `max(16,safe-top) 16 10→max(8,safe-top) 12 6`；avatar `44→32`，h1 `20/28→18/24`；安全区0常规模型 header `70→58`、单行 page heading `54→40`、底 nav min `64→56`，按钮 min `50→44`、图标 `21→18`；≥840 侧栏 `88→72`、按钮 basis `64→52`。安全区/长信息可增高，不作整屏缩小百分比。 |
| 列表/筛选/卡片 | page heading `22/30→18/24`、垂直 padding `12（桌16）→8`；controls bottom `12→8`、search gap/mb `8→6`、输入 `14→13/20`；filter gap `8→6`、panel mt `8→6`，`max-height:min(40dvh,240px)` 与 T16 行为不变。card padding `16（窄12）→全12`、row bottom `12→8`、title `16/24→15/22`；队伍头像 `48/52→40/44`、最小列 `56/64→52/56`、纵 gap `12→8`；完整队伍保留。 |
| 详情 | title `22/30→18/26`、header 水平 `16/24→12/20`、actions mt `12→8`；六 tab minW `64→60`、font `14→13/20`、H44 不变、list padding `4→2`；scroll `20 16 max40→12 12 max24`（safe-bottom 预算按完整表）、≥520 水平 `24→20`；section gap `24→16`、h2 `18→17`、h3 `16→15`、卡 padding `14→12`，攻略正文仍 14/23。 |
| 图鉴/设置 | 图鉴 page padding `16/24→12/16`、title `24/32→20/28`、toolbar mb `24→16`、grid min列/gap `104/12→96/8`、icon `48→40`、name `15/22→14/20`；阅读 icon `64→56`、间距 `24→16`，完整技能/变体/阶段/档位不删。设置 padding `20→16`、h2 `22→20`、section gap `20→16`、copy `14/23→13/21`、data padding `16→12`，长状态不钳行。 |
| overlay chrome | header padding `8 8 6→6 6 4`、name `14/21→13/18`、stamp `11/16.5→11/16`、content padding `8（≥400为10）→6`；menu option minH `60→52`；筛选 auto-fit/wrap、按钮 min44×44；tabs/retry H `40→44`、provenance summary `36→44`；≤290 战绩仍2×2。只压 chrome，不压触点或完整来源/patch。 |

#### 棋盘不变量与六宽理论预算

沿 T16 固定 4×7/28格、15 半轨与屏幕 row1/3 右移半节距，主 cap46/g4、小窗 cap39/g3、`h=1.14w`；`w=min(cap,(W-6.5g)/7.5)`、`left=c*(w+g)+(r%2)*(w+g)/2`、`top=r*(h+g)`、`B=7.5w+6.5g`、`H=4h+3g`。半轨 `t=(B-14g)/15`、`2t+g=w`；不由含方向标签的父容器 nth-child 推奇偶，不改公共 `getRowCol`、来源方向或选板业务。

主 320/390/412 的 `W=viewport-34`；840 沿既有 pane border-box 480，扣边框1、scroll 两侧20和 formation 两侧合计10，`W=429`，不因侧栏72改 pane；overlay `W=viewport-12`。主方向/padding/border 预算46、小窗38；以下含提示高度不含 section 标题或板外明细，**全为计算，不是 DOM/截图实测**，1px 舍入容差：

| 目标宽 | W | 格 w×h | 网格 B×H | 含方向/padding/border 高度 |
|---|---:|---:|---:|---:|
| main320 | 286 | 34.667×39.52 | 286×170.08 | 216.08 |
| main390 | 356 | 44×50.16 | 356×212.64 | 258.64 |
| main412 | 378 | 46×52.44 | 371×221.76 | 267.76 |
| main840 | 429 | 46×52.44 | 371×221.76 | 267.76 |
| overlay250 | 238 | 29.133×33.212 | 238×141.848 | 179.848 |
| overlay352 | 340 | 39×44.46 | 312×186.84 | 224.84 |

主 ≤270px、overlay ≤230px 是待运行高度门；不把计算支持下限变成 CSS min-width/clamp 撑出视口。只头像/费用边框裁六角，真实星级与至多三装独立 absolute 层不撑格；板外明细 summary ≥44px、全名/费用/星装/副本/缺位可读。对象与英雄分账不变，全无位棋盘/28格/方向标签 DOM=0，部分无位仍28格与缺项，无位 level/notes-only 路线继续先过滤；几何自洽不证明来源逐格真值。

#### 真实补丁与状态的既有消费槽位

仅消费 T29 的同一合格 handle、`sourceMeta.patchRef`、`bindings`、`PatchInfo` 与 `formatPatchLabel(PatchInfo)`，不新增字段或资格/继承规则。exact 为真实 `19.1a/19.1b`；base-only「19.1 · 子版本未披露」，unknown「补丁未披露」，conflict「补丁冲突」，全包不唯一「多来源补丁」。不据日期、文件名、run、v28 猜 a/b，不把统计补丁赋给缺证据详情；原补丁值、revision/run、源更新或生成/导入与抓取时间分列。

- 列表/卡片沿 SourceStamp/CompCard：`.km-patch-label` 12/18、padding2px 6px、radius4、border1、secondary+raised，紧邻来源；`.km-source-time` 可换下一行。详情沿 SourceDetails/各 facet 的 `.km-section-heading`，来源+本内容 patch 直接可见，按「统计/站位/攻略 · 来源 · label」分列；summary ≥44px，原值明细12/19、anywhere，不借统计覆盖详情。
- 全局/设置沿 App 的 `.kimi-status-strip/.kimi-data-card/.kimi-sync-message`，只在合格 handle 就绪后显示正式 S19；overlay 沿 `#source-stamp/.option-source/.section-source/.provenance`，来源/patch 11/16 可多行，各 tab/facet 独立标注、summary ≥44px。短 exact 保整体，长状态正常换行，不 ellipsis/仅 title；picker 标题省略不适用于 patch。
- NONE 沿 StatePanel/小窗 `.state-panel`/设置显示「当前没有合格正式 S19 数据」及固定 code 原因，warning/error 伴文字，不伪正式、不假填业务、不清收藏或自动选第一条；保设置与既有同步入口。长 sync message 主13/21、小窗12/18完整换行。数据 owner 从同 handle 解析 ref/formatter；主题 owner 仅定义表现类，不猜补丁或自行判合格。

#### 后继定向验收门（对应 T30 A1–A8，全部 Unverified）

| ID | 必须核验的可观察结果及证据 |
|---|---|
| A1 | 主列表/设置/六详情与 overlay computed tokens 同值且无旧操作色残留，事实语义色/来源不合并；同身份总览截图。 |
| A2 | 同数据、同字体缩放100%、同状态测 header/page heading/nav/card rect/字号/间距及闭合列表 viewport 增量；无全页 zoom/scale，触点≥44×44，长标题完整。 |
| A3 | 主320/840键盘与开合截图核 T16 默认收起、搜索收藏同排、五项计数/即时应用/精确重置/零结果/卸载/visited 与 VList 滚动、Esc 归焦；其余宽核布局。 |
| A4 | 六宽真实 DOM rect 与 data-position/row/col 核28格/15半轨/半格/高度/无横溢出；未知/3/4星、0/1/3装、长中文/缺图/同名副本及双端同输入星装位置保持。 |
| A5 | 实际 DOM 核全空/部分缺项/无位 level与路线省略、板外44px明细可达且完整，不改来源选板。 |
| A6 | 同 handle 的列表/详情/overlay/设置截图对照数据 owner formatter：exact/base-only/unknown/conflict/多来源各自 ref 与长状态正确，NONE 不硬贴正式服。 |
| A7 | 四图鉴全部内容、设置返回/dialog焦点锁定、同步等待/未变/拒降级/失败/成功分别可达；主320/840代表场景与小窗250长错误/长ID无溢出。 |
| A8 | computed font/contrast、Tab/Enter/Space/Esc、focus-visible、文字/aria状态、reduced-motion 与真实截图复审；主≥12/攻略14/23/overlay13与辅助≥11均保持。 |

必测主 **320×568、390×844、412×915、840×900**、overlay **250×500、352×640**；T16/§5 其它历史视口义务不取消，按影响域定向验证，不扩跑全仓。DOM/computedStyle/截图绑定同一候选 Web/API 身份；普通文字≥4.5:1、控件/焦点≥3:1 仍须核真实透明层/图片/调暗态，静态 sRGB 对比度、公式、SSR、旧截图及旧14/15、exit1都不是新视觉通过证据。

本节完成仅文档前置。后继主题/密度只定点改现有 CSS/既有 theme-color；资格/补丁接线另由数据 owner 串行执行，原 api-client/overlay 入口尚未合法恢复，CSS 设计不放行悬浮业务，不恢复/改名/另建入口绕 guard。12桥、评分/排序/统计、收藏持久化、原生拖缩/透明度/猫球/关闭保持；完整正式 lookup、推荐/dataTFT 正式依据、同版 Action/真图/三源逐格、图三根因、候选构建/同签名真机/生产及后继云快照门均未解除，独立技术/视觉复审须由新实例执行。

### 3.6 阵容阅读顺序与头像内星装（UI-R5-20261213）

采用 [R5 设计 §§2–5](../tft基米助手全面接手-20261204/前端/t48-UI重构/设计.md) 和 [逐项契约](../tft基米助手全面接手-20261204/前端/t48-UI重构/design-contract.json)。本节替代 §3.5/T30 中以下编号的冲突部分及 §3.4 B3 的星装排布。其余尺寸、24 色值与字体、事实色、F1–5、E1–2、B1–2、B4–5 及 A1–8 继续有效。保留原数据、路由、评级、离线资格、双窗通信、坐标与 T18 对象诊断。以下均为 CSS px，字阶按字号/行高记录。

- **03、07–08、11**　状态条 12/18，间隔 4×8，赛季、总数、更新时间逐段换行。阵容页保留语义标题和播报，总数只显示一次，筛选后另报匹配数。工具区 p8px 4px，搜索与收藏常驻，筛选和摘要另排。840 起两组按 1.2∶1 同排、间隔 6。阵容主列含内距最大 760 居中。卡片 p12、r12、边 1，行底 8，末项再留 8。底栏独占最小 56 加安全区，840 起左栏 72。筛选面板至多 min(40dvh,240px)，保留列表实例、滚动、焦点、五项计数和重置语义。
- **12、14–16**　卡头先评级和完整标题，间隔 8，标题 16/23，行下 4，打开高 ≥44。短节奏随标题，长标随来源。四战绩等宽四列，间隔 8×6、上下内距 6 和分隔线，标签 12/18、数值 15/22，保留零与缺值区别。全队最小列宽 52，600 起 56，间隔 6、外距 8px 0，姓名 12/18、距头像 2，名称自然换行。羁绊底距 8。来源种类、低出场、补丁、时间、复制与收藏放卡底，动作间隔 6，840 起 8。
- **18–19、21、27**　详情头为返回、18/26 全名和收藏，下一行身份。主次动作等宽，悬浮查看填冰蓝、复制描边。840 起抽屉宽 480。六页签等宽，每项至少 44×44、13/20、p6px 4px，行 p2px 8px、底边 1，必要时横滚。正文首节前 12，章距 16。概览先站位和对应来源，再棋盘、明细、战绩和羁绊。长来源进滚动区，攻略 14/23。图鉴无实例头像沿用原尺寸，独立装备和统计明细保留。
- **29、39**　图鉴标题与筛选之间放基础资料，左边 2 冰蓝、左内距 8、上下外距 12，页面单层 p12，600 起 p16。设置快照后列三方状态、实际补丁、抓取时间及四表接受/排除/隐藏计数，等宽四列、间隔 5、内距 10、12/18，数值右对齐。「未显示条目与原因」「隐藏字段」展开看 ID、原因、来源和比较范围。同步、版本和反馈操作保持。
- **40、43、46**　小窗来源及类型、补丁、时间三段 11/16、横距 6，按整段换行。战绩 ≤290 用 2×2、标签和值同排，间隔 2×8，否则四列上下排。四页签等宽，内容 p6 单区滚动，选项高 ≥52。正文 13/18、tab 12、辅助 11/16、指标 14/18。

#### 同一实例的头像与棋盘

列表、成型英雄、板外棋子、过渡及变阵、主副棋盘和小窗队伍只用本行实例。按英雄 ID 和原 `unitOrdinal` 配对，空数组明确无装。无独立实例的候选、统计和推荐不借装，不按同名合并。旧来源能明确归属的配置及独立出装明细保留。棋盘对象与空格没有英雄身份或星装。过渡只取对应路线与人口。未知星不补值。缺图保名称和缺失语义，窄装备用图形占位。原生资源路径中的字面加号仅编码一次。

普通实例框 50×64、费用边 1、圆角 7，脸图 cover，锚点 50% 40%。下沿居中绘制 1–4 颗实心五角 SVG（每颗 10、#FFE58D、底色 `--km-star-scrim`），下方原序横排最多三件装备（每件 14），两行各自间隔 1。无装时星贴底，无星不占行。读屏星组 role=img、名称如「2星」，单星隐藏且无焦点。无可见数字星级或框外随身装备。保留光明帧、独立装备全名与顺序、技能数值、条件和收藏星。

4×7，行 1、3 右移半节距。设净宽 W，主/窗间隔 g=4/3、上限 46/39。格宽 w=min(上限,(W−6.5g)/7.5)，格高 1.14w，15 半轨居中，含方向提示和边距主/窗 ≤270/230。只裁内层脸图和费用底框，空位保整格六角。主板星边 min(clamp(7px,2vw,9px),(w−1.5)/4)，装备边 min(clamp(10px,3vw,13px),(w−2)/3)，窗内对应 clamp(6px,2.3vw,8px) 和 clamp(8.5px,3.4vw,11px)。星距 0.5，装距 1。行高为图标边加 1，空行为 0。装备贴底，星行紧邻其上，脸图下内缩为两行高之和减普通 3、主板 6、窗板 5，最小 0。明细默认收起，展开保副本、费用、站位、装备全名和缺项。无合法站位省略棋盘与方向提示，保留缺位说明、对象与队伍明细。

#### 交互、披露与验收

触点 ≥44×44，完整标题、姓名和来源不钳行。悬停用 raised 和 1px 控件内边，按下 selected 和 2px accent 内边，主操作分别用 focus 与 info。选中保语义和形状提示。焦点 2px 实线、主偏移 3、导航与小窗 −2，Esc 退出最上层并归焦。禁用控件透明度 .55。颜色过渡 120ms ease-out，减少动态效果时关闭动画、过渡，滚动 auto。保加载、空、部分、失败、重试与播报，长消息主 13/21、窗 12/18。文字对比 ≥4.5∶1，关键轮廓和焦点 ≥3∶1。

按 §1.2 只取同一 `QualifiedSnapshot` 的 `meta.eligibility.sources.lookup.crossCheck` 与实际 lookup，以 `table:canonicalId` 定位。四图鉴写「基础资料：dataTFT · 交叉核对」，详情和小窗写「英雄/装备等基础资料：dataTFT，经交叉核对」。按实际来源列两方或三方一致、部分条目/字段未覆盖和未覆盖方，冲突位置显示「— · 数值冲突，已隐藏」，单方值标「未交叉核对」。统一说明为「一致仅指已覆盖的身份与字段；未覆盖不代表相同。未交叉核对的值来自 dataTFT，数值冲突已隐藏。」不得从观察值恢复隐藏内容。阵容、站位、攻略和战绩各按原引用与 `formatPatchLabel` 披露，异补丁逐项列出。无包时保留「当前没有合格正式 S19 数据」、原因和恢复操作。

AWS 同候选定向执行六库、严格 TS、Vite 双入口、Web 语法与行为、CSS 共 11 步，保留红绿日志及 SHA。核主 320×568、390×844、412×915、840×900 与窗 250×500、352×640 的实际截图和几何，舍入容差 1。核长标题、第二排姓名、末卡、两端同名实例、未知/1–4 星、0/1/3 装、缺图、光明、对象和全无站位。核设置、图鉴、六页签、焦点、动作状态与减少动态效果。320 和小窗分别留五类来源截图，夹具与实际快照分账。正式数据、最终视觉与 APK 另验。

## 4. 快照与升级边界

OP.GG 只增加允许路径内的JSON与来源元数据，沿用现有 `{success:true,data}` 封装、manifest逐文件hash/size、ZIP hash/size、赛季检查、文件数量和包容量边界、原子切换与单调版本策略。前端继续通过相对本地HTTP资源访问，`.png` 到同名 `.webp` 兼容和 `apiName/localIcon` 并集资源覆盖保持。

启动时旧缓存压住新版APK内置数据的历史问题，交由本轮原生实现与定向回归处理：比较合法缓存manifest与包内manifest，按现有版本字典序选较新完整快照；同版缓存优先；旧目录/prefs保留；单文件缺失返回404而非跨快照混读。是否已修复以实际构建/测试回报为准。

候选包即使内置 OP.GG，仍连接既有云服务。云端后续若产生更高版本的旧两源快照，客户端仍会按现有策略选新快照；新增来源持续供给需要后端部署另行闭环。APK构建成功不代表云端抓取器已更新。

### 4.1 同步阶段诊断与反馈（T21-SYNC-20261208）

- **S1 成功边界**：保持 `kimi-sync-finished` 的 `{changed:boolean,message:string}` 及 §3.3 的 12 个桥方法不变。只有新快照通过全部校验、快照目录和偏好中的版本指针均成功提交，并完成 `active` 切换后，才报告 `changed=true`；不能把仅下载完成或部分提交称为同步成功。
- **S2 未变与拒绝降级**：云端版本等于本地版本时明确报告「本次未变更」；云端版本早于本地版本时明确报告「拒绝降级，保留本地版本」。两者均为 `changed=false`，使用不同文案，不统一称为「已是最新」。
- **S3 失败诊断**：失败报告 `changed=false`。用户消息包含已确定的失败阶段（清单下载/校验、数据包下载/校验/解包、赛季校验、快照/指针提交）与可确定的类别（DNS、TLS、HTTP 状态、超时、网络、校验、存储或未知）；未知保持未知，不据失败位置猜测根因，也不声称本次已校验旧数据。用户消息须脱敏，不含响应体、认证值或绝对私有路径；取证日志保留原始异常类型、因果链与栈，不只以 `e.toString()` 丢失异常上下文。
- **S4 协议与离线保旧**：保持 TLS、`CloudConfig` 和云端 URL 配置，以及既有 hash/path、容量、赛季、单调版本和原子切换协议；同步失败沿用原离线保旧行为。不新增自动重试，不以关闭同步规避失败，不通过放宽校验掩盖问题。
- **S5 验证边界**：本节冻结的是诊断与反馈契约，不是图三故障根治结论。当前根因未知，原始设备异常与真实原生同步验证仍待补；定向替身/JVM 测试仅证明其覆盖的分支，不能充当设备同步成功或实际故障已修复的证据。

## 5. 验收口径

以下为验收要求，结果记录在[构建与交付](<v1.3.0构建与交付.md>)及维护者本轮证据中：

1. 五导航、四图鉴、六详情与独立overlay内容完整可达；搜索/拼音/排序/来源/收藏组合正确。
2. 两类真实OP.GG身份和旧pbe/ranked身份都可打开详情与悬浮入口；推荐/统计/攻略分别标明来源和单位。
3. 重复同名单位的星级、装备、格子互不覆盖；4×7方向与原羁绊计数保持。
4. 缺统计、缺站位、缺攻略、缺图、请求失败与零搜索结果各有真实状态；没有伪0、NaN或伪影响值。
5. 五类装备、特殊单位、技能、光明帧、强化变体/阶段/参考榜和羁绊效果全部保留。
6. 设置同步等待/未变/失败/成功分开，更新继续由用户选择GitHub下载页；不新增内置自动安装。
7. 主界面320px、360px、412px、768px、1024px及overlay250px、290px、352px、440px有运行证据；当前QA另外覆盖主界面390px、600px、840px边界，保留原设计尺寸而非替换。长中文、触控、对比度、focus与reduced-motion分别记录。
8. 离线快照、旧收藏、旧缓存与包内新数据选择、同签名升级、原生返回、悬浮权限/拖缩/透明度/猫球/旋转/关闭由各自层级验证。

浏览器stub可验证网页调用契约，不能替代真实Android权限、系统返回、升级缓存选择和浮窗生命周期。历史截图/历史通过数也不能作为本轮新界面的通过证据。
