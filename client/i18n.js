// 轻量 i18n：英文原文作为 key，默认中文。支持静态 DOM 与后续动态写入的文本/属性自动翻译。
const LANG_KEY = "geminisland_lang";
const DEFAULT_LANG = "zh";

function readStoredLang() {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === "zh" || v === "en") return v;
  } catch {
    // ignore
  }
  try {
    const q = new URLSearchParams(location.search).get("lang");
    if (q === "zh" || q === "en") return q;
  } catch {
    // ignore
  }
  return DEFAULT_LANG;
}

export let lang = readStoredLang();

export function setLang(next) {
  lang = next === "en" ? "en" : "zh";
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // ignore
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  }
  translateDom(document.body);
}

export function getLang() {
  return lang;
}

// 精确匹配（key 为界面英文原文）
const ZH = {
  // ===== index.html 静态界面 =====
  Pan: "平移",
  Orbit: "环绕",
  Walk: "步行",
  Recentre: "回中",
  Character: "角色",
  "Move camera": "移动镜头",
  "Spin and tilt camera": "旋转/倾斜镜头",
  "Walk in first person": "第一人称行走",
  "Recentre camera": "镜头回中",
  "Customize character": "自定义角色",
  "Players online": "在线玩家",
  "Walk movement joystick": "行走摇杆",
  "Press Escape to exit first-person view": "按 Esc 退出第一人称",
  "to exit view": "退出视角",
  Enter: "互动",
  "+ Add": "＋ 添加",
  "Click where to add": "点击要放置的位置",
  "Cancel spot selection": "取消选点",
  "Move spot": "移动位置",
  Close: "关闭",
  "Upload image": "上传图片",
  Photo: "照片",
  "Selected subject": "已选主体",
  "Remove image": "移除图片",
  "Describe what to add…": "描述你想添加的东西…",
  "Describe what to add": "描述你想添加的东西",
  Build: "建造",
  "Add creation": "添加作品",
  "Character customizer": "角色定制",
  "Shared animated 3D voxel grass world": "共享的 3D 动画体素草地世界",
  "Camera controls": "镜头控制",
  "Camera mode": "镜头模式",
  "Being built with Qwen on Bailian": "由百炼 Qwen 生成",
  "Approving query…": "审核请求中…",
  "Ready · Go to creation": "已就绪 · 前往作品",
  "Locate yours": "定位我的作品",
  "By using this feature, you confirm that you have the necessary rights to any content that you upload. Do not generate content that infringes on others’ intellectual property or privacy rights. Your use of this generative AI service is subject to our":
    "使用本功能即表示你确认对上传的内容拥有必要的权利。请勿生成侵犯他人知识产权或隐私权的内容。你使用本生成式 AI 服务须遵守我们的",
  "Prohibited Use Policy": "禁止使用政策",
  ". Please note that uploads, including those from Google Workspace, may be used to develop and improve Google products and services in accordance with our":
    "。请注意，包括来自 Google Workspace 的上传内容可能会依据我们的",
  terms: "条款",
  // ===== app.js =====
  "Reviewing 3D model…": "评审 3D 模型…",
  "Polishing details…": "打磨细节…",
  "Placing on island…": "放置到岛上…",
  "Sculpting voxels…": "雕刻体素中…",
  "Next in queue…": "排队中…",
  "your creation": "你的作品",
  "Add a photo or short description first.": "请先添加一张照片或写一句简短描述。",
  "Choose a PNG, JPG, or WebP image.": "请选择 PNG、JPG 或 WebP 图片。",
  "Could not build that right now — try again.": "暂时无法建造，请稍后再试。",
  "Could not process that image.": "无法处理这张图片。",
  "Could not read image file": "无法读取图片文件",
  "Unsupported image format": "不支持的图片格式",
  "Network hiccup while building — try again.": "建造时网络波动，请重试。",
  Interact: "互动",
  // ===== 角色定制 character_builder / character_system =====
  "3D character preview": "3D 角色预览",
  Name: "名字",
  "Character name": "角色名",
  "Appearance categories": "外观分类",
  Randomize: "随机",
  Wave: "挥手",
  Head: "头部",
  Hat: "帽子",
  Face: "脸",
  Outfit: "服装",
  Gear: "配饰",
  None: "无",
  Short: "短发",
  Spiky: "刺猬头",
  Parted: "分头",
  Long: "长发",
  Ponytail: "马尾",
  Buns: "丸子头",
  Curly: "卷发",
  Mohawk: "莫西干",
  Bob: "波波头",
  Cap: "鸭舌帽",
  Beanie: "毛线帽",
  Sunhat: "遮阳帽",
  Wizard: "巫师帽",
  Crown: "王冠",
  Cowboy: "牛仔帽",
  Headphones: "耳机",
  "Hard Hat": "安全帽",
  Sprout: "小芽",
  Party: "派对帽",
  Beret: "贝雷帽",
  Classic: "经典",
  Happy: "微笑",
  Wink: "眨眼",
  Shades: "墨镜",
  Glasses: "眼镜",
  Visor: "护目镜",
  Starry: "星星眼",
  Backpack: "背包",
  Cape: "披风",
  Wings: "翅膀",
  Scarf: "围巾",
  Bowtie: "领结",
  Guitar: "吉他",
  Jetpack: "喷气背包",
  Tee: "T 恤",
  Hoodie: "连帽衫",
  Jacket: "夹克",
  Overalls: "背带裤",
  Striped: "条纹衫",
  Suit: "西装",
  Tunic: "束腰衫",
  Jeans: "牛仔裤",
  Shorts: "短裤",
  Cuffed: "卷边裤",
  Skirt: "裙子",
  Cargo: "工装裤",
  // ===== 室内交互与提示 =====
  Sit: "坐下",
  "Stoke Oven": "添柴烤炉",
  "Brew Coffee": "煮咖啡",
  "Play Jukebox": "播放点唱机",
  "Pulse Console": "触发控制台",
  "Ring Bell": "敲钟",
  "Spin Sculpture": "转动雕塑",
  "Stoke Hearth": "添柴壁炉",
  "Toggle Lamp": "开关灯",
  "Hop off": "下车",
  "Stand up": "站起",
  Exit: "离开",
  "Free Throw": "罚球",
  "Left Wing 3-Pointer": "左翼三分",
  "Right Wing 3-Pointer": "右翼三分",
  "Auto-Riff": "自动连奏",
  "Building": "建筑",
  "Contraption": "装置",
  // ===== 小游戏提示 =====
  "Connect Four — Four in a row! You beat Gemini Flash-Lite!": "四子棋 — 连成四子！你赢了 Gemini Flash-Lite！",
  "Fireworks Mortar — Salvo launched!": "烟花炮 — 齐射发射！",
  "Floor Piano — Playing voxel melody!": "地面钢琴 — 正在演奏体素旋律！",
  "Gravity Inverter — Flipped upside-down!": "重力反转器 — 上下颠倒！",
  "Gravity Inverter — Gravity restored!": "重力反转器 — 重力恢复！",
  "Marble Run — Cascading glowing voxel marbles!": "弹珠塔 — 闪亮的体素弹珠倾泻而下！",
  "Rune Shrine — All 9 bioluminescent runes ignited!": "符文神龛 — 九枚发光符文全部点亮！",
  "Simon Memory — Watch the glowing pads & repeat!": "记忆音序 — 看清发光方块并重复！",
  "Step Sequencer — Live synth loop unmuted!": "步进音序器 — 合成循环已取消静音！",
  "Step Sequencer — Muted": "步进音序器 — 已静音",
  "Step Sequencer — Playing 8-step voxel groove!": "步进音序器 — 正在播放 8 步体素节奏！",
  "Tesla Coil — 500,000V voxel arc discharge!": "特斯拉线圈 — 50 万伏体素电弧放电！",
  "Whack-a-Mole — 22s round started! Bonk the critters!": "打地鼠 — 22 秒一局开始！敲打小家伙们！",
  "GeminIsland Sign": "GeminIsland 告示牌",
  // ===== 服务端返回给界面的消息 =====
  "Internal server error.": "服务器内部错误。",
  "Method not allowed.": "不支持的请求方法。",
  "Not found.": "未找到。",
  "Rate limited.": "操作太频繁，请稍候。",
  "Gemini opponent is temporarily unavailable.": "小游戏对手暂时不可用。",
  "Sculpting service requires GEMINI_API_KEY.": "建造服务未配置 AI 密钥。",
  "Too many rapid moves — pause a moment.": "落子太快了，稍等一下。",
  "vehicleId required.": "缺少 vehicleId。",
  "Too many builds in progress from this network — please wait for your current build to finish.":
    "同一个网络下正在进行的建造太多了，请等当前建造完成。",
  "The GeminIsland build queue is full right now — please try again in 20 seconds.":
    "GeminIsland 建造队列已满，请 20 秒后再试。",
  "Could not complete build right now — please try again.": "暂时无法完成建造，请重试。",
  "Blueprint has too few voxels to place.": "蓝图体素太少，无法放置。",
  "You've already added your creation for today — come back tomorrow to add another!":
    "你今天已经添加过作品了——明天再来添加吧！",
  "Describe something or drop an image to sculpt.": "描述一个东西或放一张图片来雕刻。",
  "Server GEMINI_API_KEY secret is invalid or not attached yet — check Settings > Secrets.":
    "服务器 AI 密钥无效或尚未配置，请检查设置。",
  "Still sculpting — retrying automatically…": "还在雕刻——正在自动重试…",
  "Please try creating something family-friendly.": "请尝试创建适合全家观看的内容。",
  "Orchestration agent is double-checking your request — retrying automatically…": "编排代理正在复核你的请求——正在自动重试…",
  "That creation doesn't fit our family-friendly shared meadow — please try something else.":
    "这个作品不符合我们适合全家的共享草地——请换个主题吧。",
  "That creation doesn't fit GeminIsland's peaceful, non-political, brand-free guidelines — please try something else!":
    "这个作品不符合 GeminIsland 和平、非政治、无品牌的规范——请换个主题吧！",
  "Let's keep GeminIsland welcoming, brand-free, and free of politics or protests — please try creating something whimsical or cozy instead!":
    "请保持 GeminIsland 友好、无品牌、远离政治与抗议——试试更有趣或更温馨的创作吧！",
  "Could not sculpt that creation right now — please try again.": "暂时无法雕刻这个作品——请重试。",
  "GeminIsland is a welcoming, peaceful creative meadow — protests, activist demonstrations, and anti-AI, anti-Google, or anti-datacentre builds aren't permitted. Try adding a cozy building, creature, vehicle, or landmark instead!":
    "GeminIsland 是一个友好、宁静的创作草地——不允许抗议、示威，以及反 AI、反 Google、反数据中心的创作。试试添加一座温馨的建筑、生物、载具或地标吧！",
  "Let's keep GeminIsland brand-free — builds referencing specific real-world technology companies, tech brands, or tech executives aren't permitted. Try an original fictional shop, workshop, or invention instead!":
    "请保持 GeminIsland 无品牌——不允许涉及现实中特定科技公司、科技品牌或科技高管的创作。试试原创的虚构商店、工坊或发明吧！",
  "Let's keep GeminIsland free of politics and nationalism — political figures, rallies, parliaments, geopolitical themes, and national flags aren't permitted. Try something imaginative or whimsical for the town!":
    "请让 GeminIsland 远离政治与民族主义——不允许政治人物、集会、议会、地缘政治主题和国旗。请尝试为小镇增添富有想象力或奇趣的创作吧！",
  "Let's keep GeminIsland welcoming, kind, and family-friendly — inflammatory, crude, violent, or potentially offensive builds aren't permitted. Please try creating something wholesome!":
    "请保持 GeminIsland 友好、友善、适合全家——不允许煽动性、粗俗、暴力或可能令人不适的创作。请尝试创建健康的内容吧！",
  "Invalid tic_tac_toe board.": "井字棋棋盘无效。",
  "No legal moves remaining.": "没有可落子的位置了。",
  "Invalid connect_four grid.": "四子棋棋盘无效。",
  "Invalid column in connect_four grid.": "四子棋棋盘列数据无效。",
  "Invalid disc value in connect_four grid.": "四子棋棋子数值无效。",
  "No legal columns remaining.": "没有可落子的列了。",
  "Unsupported minigame kind.": "不支持的小游戏类型。",
  // 图片上传校验（security.ts）
  "Corrupted image header.": "图片文件头损坏。",
  "Image contents do not match JPEG, PNG, or WebP header.": "图片内容与 JPEG、PNG 或 WebP 文件头不符。",
  "Image data is empty or truncated.": "图片数据为空或不完整。",
  "Image is too large — please use an image under 3.3 MB.": "图片太大了——请使用 3.3 MB 以下的图片。",
  "Malformed image data URL.": "图片数据格式错误。",
  "Only base64-encoded JPEG, PNG, or WebP images are supported.": "只支持 base64 编码的 JPEG、PNG 或 WebP 图片。",
  "Unsupported image format — please upload a JPG, PNG, or WebP.": "不支持的图片格式——请上传 JPG、PNG 或 WebP。",
  "Invalid base64 image encoding.": "图片 base64 编码无效。",
  "Invalid cell value in tic_tac_toe board.": "井字棋棋盘格数值无效。",
  "Empty request body.": "请求内容为空。",
  "Invalid JSON request body.": "请求 JSON 无效。",
  "Request payload is too large.": "请求内容过大。",
  "Request payload exceeds size limit.": "请求内容超出大小限制。",
  "Could not read request stream.": "无法读取请求数据。",
  "Expected a JSON object.": "需要一个 JSON 对象。",
};

// 动态字符串（含插值）的匹配规则；$1 等为替换占位
const ZH_PATTERNS = [
  [/^Ready · Go to (.+)$/, "已就绪 · 前往 $1"],
  [/^Locate · (.+)$/, "定位 · $1"],
  [/^Waiting in queue \(#(\d+)\)…$/, "排队中（第 $1 位）…"],
  [/^Someone added "(.+)" to GeminIsland!$/, "有人把“$1”加到了 GeminIsland！"],
  [/^Color (\d+)$/, "颜色 $1"],
  [/^Board (.+)$/, "搭乘 $1"],
  [/^Enter (.+)$/, "进入 $1"],
  [/^Play (.+)$/, "玩 $1"],
  [/^Trigger (.+)$/, "触发 $1"],
  [/^Connect Four — Full frame draw vs Gemini Flash-Lite!(.*)$/, "四子棋 — 棋盘已满，与 Gemini Flash-Lite 战平！$1"],
  [/^Connect Four — Gemini Flash-Lite connected four!(.*)$/, "四子棋 — Gemini Flash-Lite 连成四子！$1"],
  [/^Naughts & Crosses — Gemini Flash-Lite wins! \((\d+)–(\d+)\)(.*)$/, "井字棋 — Gemini Flash-Lite 获胜！（$1–$2）$3"],
  [/^Naughts & Crosses — Draw vs Gemini Flash-Lite!(.*)$/, "井字棋 — 与 Gemini Flash-Lite 战平！$1"],
  [/^Naughts & Crosses — You beat Gemini Flash-Lite! \((\d+)–(\d+)\)(.*)$/, "井字棋 — 你赢了 Gemini Flash-Lite！（$1–$2）$3"],
  [/^Gemini Flash-Lite — "(.+)"$/, "Gemini Flash-Lite — “$1”"],
  [/^Simon Memory — Level (\d+) cleared!$/, "记忆音序 — 通过第 $1 关！"],
  [/^Simon Memory — Missed! Reached level (\d+)\. Click to play again$/, "记忆音序 — 没跟上！到达第 $1 关。点击再玩一次"],
  [/^Timber town signboard displaying (\d+) (?:contribution|contributions) \((\d+) total builds on the island\)\.$/, "木制小镇告示牌：展示了 $1 份贡献（全岛共 $2 个作品）。"],
  [/^Please wait (\d+)s before trying again\.$/, "请等待 $1 秒后再试。"],
  [/^Too many rapid moves — pause a moment\.$/, "落子太快了，稍等一下。"],
  [/^All (\d+)\/(\d+) Bailian cascade models failed \[(\w+)\]:$/ , "全部 $1/$2 个百炼模型均失败 [$3]："],
];

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE"]);
const ATTRS = ["placeholder", "title", "aria-label", "alt"];

function translateString(text) {
  if (lang !== "zh" || typeof text !== "string" || !text) return text;
  const trimmed = text.trim();
  if (!trimmed) return text;
  const hit = ZH[trimmed];
  if (hit !== undefined) {
    return text.replace(trimmed, () => hit);
  }
  for (const [re, rep] of ZH_PATTERNS) {
    if (re.test(trimmed)) {
      return text.replace(trimmed, () => trimmed.replace(re, rep));
    }
  }
  return text;
}

export function t(text) {
  return translateString(text);
}

export function translateDom(root) {
  if (lang !== "zh" || !root) return;
  const doc = root.ownerDocument || document;
  if (root === doc.body || root === doc.documentElement) {
    if (doc.title) {
      const nextTitle = translateString(doc.title);
      if (nextTitle !== doc.title) doc.title = nextTitle;
    }
    const metaDesc = doc.querySelector('meta[name="description"]');
    if (metaDesc) {
      const c = metaDesc.getAttribute("content") || "";
      const next = translateString(c);
      if (next !== c) metaDesc.setAttribute("content", next);
    }
  }

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (parent && SKIP_TAGS.has(parent.tagName)) continue;
    if (parent && parent.closest("[data-no-i18n]")) continue;
    const value = node.nodeValue;
    const next = translateString(value);
    if (next !== value) node.nodeValue = next;
  }

  const attrRoot = root.querySelectorAll ? root : root.parentElement;
  if (attrRoot) {
    for (const el of attrRoot.querySelectorAll("[placeholder],[title],[aria-label],[alt]")) {
      if (el.closest("[data-no-i18n]")) continue;
      for (const attr of ATTRS) {
        const value = el.getAttribute(attr);
        if (!value) continue;
        const next = translateString(value);
        if (next !== value) el.setAttribute(attr, next);
      }
    }
  }
}

let observer = null;
let pending = null;

function scheduleTranslate() {
  if (pending) return;
  pending = requestAnimationFrame(() => {
    pending = null;
    translateDom(document.body);
  });
}

export function initI18n() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  translateDom(document.body);
  if (observer) return;
  observer = new MutationObserver(scheduleTranslate);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRS,
  });
}

// 自动初始化（浏览器环境）
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initI18n, { once: true });
  } else {
    initI18n();
  }
}
