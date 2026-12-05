// 表情缓存回归：从 index.yaml 抽出真实解析函数源码跑断言。
// 只截取 parseTheaterData 到「兜底自动换装」之前（本次改动只在这段），其余桩掉。
import fs from 'node:fs';

const yaml = fs.readFileSync(new URL('../src/童守岛祈愿录/index.yaml', import.meta.url), 'utf8');

/** 从 `marker` 起做花括号配平，截出完整函数/对象源码。
 *  计数时跳过字符串 / 模板串 / 注释 / 正则字面量里的花括号（tagRe 等含 \{ ）。 */
function sliceFrom(marker, open = '{', close = '}') {
  const start = yaml.indexOf(marker);
  if (start < 0) throw new Error('找不到 ' + marker);
  const i = yaml.indexOf(open, start);
  let depth = 0;
  let state = 'code';
  let prev = '';
  for (let j = i; j < yaml.length; j++) {
    const ch = yaml[j];
    const next = yaml[j + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') { state = 'line'; j++; continue; }
      if (ch === '/' && next === '*') { state = 'block'; j++; continue; }
      if (ch === "'") { state = 'sq'; continue; }
      if (ch === '"') { state = 'dq'; continue; }
      if (ch === '`') { state = 'tpl'; continue; }
      if (ch === '/' && /[(,=:[!&|?{};\n]/.test(prev)) { state = 're'; continue; }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return yaml.slice(start, j + 1);
      }
      if (!/\s/.test(ch)) prev = ch;
    } else if (state === 'line') {
      if (ch === '\n') { state = 'code'; prev = '\n'; }
    } else if (state === 'block') {
      if (ch === '*' && next === '/') { state = 'code'; j++; }
    } else if (state === 'sq' || state === 'dq' || state === 'tpl') {
      if (ch === '\\') { j++; continue; }
      if ((state === 'sq' && ch === "'") || (state === 'dq' && ch === '"') || (state === 'tpl' && ch === '`')) state = 'code';
    } else if (state === 're') {
      if (ch === '\\') { j++; continue; }
      if (ch === '[') state = 'reclass';
      else if (ch === '/') { state = 'code'; prev = '/'; }
    } else if (state === 'reclass') {
      if (ch === '\\') { j++; continue; }
      if (ch === ']') state = 're';
    }
  }
  throw new Error('配平失败 ' + marker);
}

const srcResolveEmo = sliceFrom('function resolveEmoEntry(');
const srcAlias = sliceFrom('const EMO_ALIAS_MAP =');
const srcTransform = sliceFrom('function parseTransformTokens(');
const srcStandalone = sliceFrom('function parseStandaloneCueLine(');
const srcFormat = sliceFrom('function formatCueSummary(');
let srcParse = (() => {
  const s = yaml.indexOf('function parseTheaterData(');
  const e = yaml.indexOf('// 兜底自动换装与跨场景换装追踪', s);
  if (s < 0 || e < 0) throw new Error('找不到 parseTheaterData 或截断点');
  return yaml.slice(s, e) + '\nreturn { displayItems, playItems };\n}';
})();

const EMO_KEYS = ['默认', '说话', '微笑', '开心', '大笑', '害羞', '惊讶', '思考', '认真', '得意', '生气', '愤怒', '悲伤', '郁闷', '汗颜'];
const EMO_CONFIG = Object.fromEntries(EMO_KEYS.map(k => [k, { videoKey: 'breath', params: {} }]));

const factory = new Function(
  'EMO_CONFIG', 'resolveMacros', 'isCameraTarget', 'isAllTarget', 'clampNum',
  `${srcAlias}\n${srcResolveEmo}\n${srcTransform}\n${srcStandalone}\n${srcFormat}\n${srcParse}\nreturn { parseTheaterData, parseStandaloneCueLine };`
);
const { parseTheaterData, parseStandaloneCueLine } = factory(
  EMO_CONFIG,
  s => s,
  t => /^(镜头|camera)$/i.test(t),
  t => /^(全员|所有人|all)$/i.test(t),
  (v, a, b) => Math.min(b, Math.max(a, v))
);

const emoOf = (items, speaker) => items.filter(i => i.type === 'dialogue' && i.speaker === speaker).map(i => i.emotion);

let bad = 0;
const ok = (name, cond, extra) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`);
  if (!cond) bad++;
};

// 1) 省略情绪词沿用上一次表情
const t1 = parseTheaterData(`{铃(害羞)} 你、你靠太近了……
{铃} ……别这样看着我。
{铃(左|点头)} 嗯。
{铃(默认)} 好了，说正事。`);
ok('省略情绪沿用害羞', JSON.stringify(emoOf(t1.playItems, '铃')) === JSON.stringify(['害羞', '害羞', '害羞', '默认']), emoOf(t1.playItems, '铃'));

// 2) 角色之间互不串味
const t2 = parseTheaterData(`{铃(害羞)} 呜……
{青木阳太(开心)} 哈哈！
{铃} 还笑！
{青木阳太} 好啦好啦。`);
ok('铃保持害羞', JSON.stringify(emoOf(t2.playItems, '铃')) === JSON.stringify(['害羞', '害羞']), emoOf(t2.playItems, '铃'));
ok('阳太保持开心', JSON.stringify(emoOf(t2.playItems, '青木阳太')) === JSON.stringify(['开心', '开心']), emoOf(t2.playItems, '青木阳太'));

// 3) 只写变换不写情绪：沿用
const t3 = parseTheaterData(`{汐(认真)} 潮位不对。
{汐(靠近|特写)} 你看这里。`);
ok('纯变换沿用认真', JSON.stringify(emoOf(t3.playItems, '汐')) === JSON.stringify(['认真', '认真']), emoOf(t3.playItems, '汐'));

// 4) 独立指令行换表情 + 后续沿用
const t4 = parseTheaterData(`[L2D: 主角 | 害羞]
{主角} ……嗯。
[L2D: 主角 | 默认 | 复位]
{主角} 走吧。`);
ok('指令行害羞生效', JSON.stringify(emoOf(t4.playItems, '主角')) === JSON.stringify(['害羞', '默认']), emoOf(t4.playItems, '主角'));
ok('纯情绪指令行被识别', parseStandaloneCueLine('[L2D: 铃 | 害羞]')?.emotion === '害羞', parseStandaloneCueLine('[L2D: 铃 | 害羞]'));

// 5) 首句没写情绪仍是默认（无缓存可沿用）
const t5 = parseTheaterData(`{眠} ……困。
{眠(微笑)} 晚安。`);
ok('首句无缓存=默认', JSON.stringify(emoOf(t5.playItems, '眠')) === JSON.stringify(['默认', '微笑']), emoOf(t5.playItems, '眠'));

// 6) 舞台回放缓存：非发言角色在后续行仍保持自己上一次情绪
const t6 = parseTheaterData(`{铃(害羞)} 呜……
{青木阳太(开心)} 哈哈！
{青木阳太} 好啦。`);
// computeStageStateAt 依赖 castNames/scriptLines 闭包，这里直接验证 playItems 携带的情绪序列
ok('舞台行情绪序列正确', t6.playItems.map(i => i.emotion).join(',') === '害羞,开心,开心', t6.playItems.map(i => i.emotion));

// 7) 舞台回放：非发言角色在后续行仍保持自己上一次情绪（真实 computeStageStateAt）
const srcStage = sliceFrom('function computeStageStateAt(');
const stageFactory = new Function('scope', `with (scope) { ${srcStage}\nreturn computeStageStateAt; }`);
const mkStub = () => function stub() { return {}; };
const runStage = (items, cast) => {
  const target = {
    scriptLines: items,
    castNames: cast,
    isCameraTarget: t => /^(镜头|camera)$/i.test(t),
    isAllTarget: t => /^(全员|所有人|all)$/i.test(t),
    clampNum: (v, a, b) => Math.min(b, Math.max(a, v)),
    createDefaultActorTransform: () => ({}),
    applyPersistToActor: () => {},
  };
  const scope = new Proxy(target, {
    has: () => true,
    get: (t, k) => {
      if (k in t) return t[k];
      if (k in globalThis) return globalThis[k];
      return mkStub();
    },
  });
  return stageFactory(scope);
};
const s7 = runStage(t6.playItems, ['铃', '青木阳太']);
const at1 = s7(1); // 阳太说话那一行：铃不该被打回默认
const at2 = s7(2);
ok('舞台:铃在非发言行保持害羞', at1.emotions['铃'] === '害羞' && at2.emotions['铃'] === '害羞', [at1.emotions, at2.emotions]);
ok('舞台:阳太沿用开心', at2.emotions['青木阳太'] === '开心', at2.emotions);

console.log(bad ? `\n${bad} 项 FAIL` : '\n表情缓存全部通过');
process.exit(bad ? 1 : 0);