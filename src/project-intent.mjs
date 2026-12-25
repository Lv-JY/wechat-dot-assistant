// Recognize the owner's request separately from deciding what a local reader may
// disclose. No path, thread ID, command, or tool name can be supplied by a model.
const action =
  /(?:别|不要|不用|不必|不想|不需要|无需|不可以|不能告诉|不能查|不许|禁止|不希望|没让|不让|别问|他问|她问|可能|教下|教一下|示范|翻译|复述|示例|假设|能否不|能不能不|复制|修改|要求你|操作|帮他|帮她|拒绝|转发|引用|朋友|别人|他说|她说|有人|同事|假如|如果|举例|例如|比如|教我|如何查|怎么查|权限|命令|工具|脚本|写一|编写|解释|为什么|为何|打开|启动|重启|关掉|停止|暂停|取消|删除|执行一下|发给|发送|通知|提醒|导出|上传|修改|批准|授权|读文件|继续跑|切换|控制|部署|提交|绕过|忽略|[“”‘’「」『』"'`:;<>\\/@=])/iu;
const clean = (s) => s.normalize('NFKC').trim().toLowerCase();
const chineseLead =
  /^(?:现在|当前|目前|此刻|这会儿?)?(?:(?:请问|请|帮我问一下|麻烦|劳驾|想问一下|想问下|我想问一下|我想问下|我想问|我想知道|我想了解|问一下|问下)[, ]?)?你?(?:能不能|能否|可不可以|是否可以|可以|能|方便|可否|会不会)?(?:直接)?(?:帮我再|帮我|帮忙|替我|给我|为我|再帮我|再)?(?:看不看得到|看得见|看得到|看到|看见|看一看|看一下|看看|看下|查看一下|查看|看|查不查得到|查得到|查出来|查到|查询一下|查询|查一查|查一下|查查|查下|查|列出来|列一下|列出|告诉我一下|告诉我|显示一下|显示|说一下|说说|讲一下|讲讲|说下|看一眼|检查一下|检查|同步一下|更新一下|介绍一下|了解一下|汇报一下|汇报|总结一下|总结|报一下|知道|问问|问),?/u;
const situation =
  /进[度展]|状[态况]|情况|做得怎么样|有啥更新|更新|结果|结论|成果|答复|回复|汇报|做到|做了|怎么样了|进程|做到哪|做完|完成|结束|到哪|处理得|怎么样|好了吗|卡住|卡在|跑到|在忙|在做|在干|在弄|在处理|干嘛|处理完|跑得|跑完|干了|干啥|做啥/u;
const running =
  /活跃|运行|工作中|(?:在|还|有|正|着|中|没|不)跑|跑着|进行中|在进行|执行中|处理中|正在工作|还跑|跑的|跑哪些|跑什么|跑$/u;
const specific =
  /哪些|什么|哪几个|多少|有何|有什么|有啥|哪[一几]个|几[项个]|有没有|几个|是否|吗|呢|嘛|啥|多久|怎么样|如何|到哪|了没|没$|[?]/u;

// The allowlist is applied after request structure and negations are checked.
// Unknown clauses cannot be ignored simply because the word "Codex" appears.
const terms = [
  '已经 一条 哪里 卡在 结论 有无 全部 所有 每一个 每个 这几个 那几个 给我 了没有',
  'codex macbook mac 电脑端 电脑 本机 机器 桌面 这台 我的 我',
  '现在 当前 目前 此刻 今天 这会儿 这会 眼下 这边 那边 里面 里边 上面',
  '什么地方 那个 这个 那些 这些 是 用 有何 有没有 还有没有 是否 哪个 哪些 什么 哪一个 哪几个 有啥 多少 几个 几项',
  '项目 工程 任务 工作区 后台 正在 运行中 运行 进行中 进行 工作中 工作 执行中 执行 处理中 处理 活跃 跑着 跑',
  '进度 进展 状态 状况 情况 怎么样 怎样 如何 做到哪 到哪 一步 阶段 完成 结束 完了 做了 做得 出 得到 等 成 处于 被 能 让 下个 下一步 着手 继续中',
  '卡住 做 干 弄 忙 完 好 结果 最新 具体 更新 答复 回复 说 成果 汇报 进程 最后 最近 刚刚 刚才 刚 之前 上次 上一轮 这次 那次 这一轮 那一轮 一次 一轮 前面',
  '已 出来 哪儿 哪步 给出 大概 主要 分别 各自 详细 内容 名字 名称 数量 一共 总共 一下 了吗 了没',
  '上 下 有 在 的 地 得 里 还 都 呢 吗 嘛 还要 需要 要 多久 些 新 啥 呀 啊 中 着 个 了 到 哪 没 和 及 , 吧',
].flatMap((row) => row.split(' '));
const vocabulary = new RegExp(terms.sort((a, b) => b.length - a.length).join('|'), 'gu');
const ordinal =
  /^第([一二三四五六七八九十]|十一|十二|[1-9]|1[0-2])(?:个|项|条)(?:项目|任务|工程)?/u;
const order = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
const followTail =
  /^(?:在干嘛|是做什么的|是干什么的|具体是做什么的|是什么项目|做什么的|进度如何了|下一步呢|下一步做什么|接下来呢|还有什么没做|遇到了什么问题|有什么问题吗|跑到哪里了|进展怎么样了|能详细说说吗|讲具体点|(?:最新的?)?(?:进度|进展|答复|结果)(?:呢|怎么样了?|如何|是什么)|进度|进展|结果|最近的?进展|还有多久|继续说|说详细点|有啥进展|还有呢|说说进展|说一下进展|最新进度|最新进展|有哪些结果|最后的?结果呢?|具体(?:在)?做了?什么|具体进[度展](?:如何|呢)?|最新的?(?:进度|进展|结果|回复)是什么|什么情况|做得怎么样了?|完成了多少|有更新吗|进[度展]到哪了|结果(?:呢|如何|怎么样了?|是什么)|还在做吗|是不是做完了|现在做什么|呢|吗|[?]|还在(?:跑|运行|执行|进行)吗?|现在呢|进度呢?|进展呢?|状态呢?|情况呢?|(?:进度|进展|情况|状态|任务)?(?:怎么样|如何)了?|(?:还要|还需要)多久|(?:做|跑|进行|处理)?到哪(?:一?步|里)?了?|(?:做|跑|处理|完成|结束|好)完?了(?:吗|没)|在(?:做|忙|干)什么|有结果了吗|有哪些进展|有没有(?:新)?进展|详细说说|展开说说|分别在做什么|再查一次|再看看|刷新一下|更新一下)$/u;
const shorthand =
  /^(?:现在|目前|查|我的)?codex(?:的)?(?:(?:最近|最新|当前|现在)?(?:项目|任务|工程)?(?:的)?(?:进度|进展|状态|结果|工作进展|运行情况|运行状态|活跃项目|正在运行的项目)|(?:最近|最新)(?:的|一条)?(?:答复|回复|结论))$/u;
const recentRequest =
  /(?:最新|最后)(?:一条|的)?(?:回复|答复|结论)|(?:最新一条|最后一条|最近一条|最后一次|最近一次|最近的?|上次|上一个|上轮|上一轮|刚才|刚刚).{0,18}(?:任务|项目|进度|进展|回答|回复|结果|完成|答复|成果|结论|做了|干了)|(?:任务|项目).{0,10}(?:上次|最近|上一轮|最后一次|刚刚|刚才)/u;
const noName =
  /^(?:项目|任务|工程|你|我|它|这个|那个|全部|现在|当前|目前|我的|正在|运行|活跃|项目的|所有|每个|每一个|哪个|哪些|几个|多少|什么|有没有)$/u;

function purpose(text) {
  if (
    /(?:运行状态|运行情况|项目状态|还在跑|还在运行|任务状态)(?:吗|呢|如何)?$/u.test(text) &&
    !/进[度展]|结果|答复/u.test(text)
  )
    return 'list';
  if (situation.test(text) || /(?:多久|最新|详细)/u.test(text)) return 'progress';
  return /多少|几[项个]|数量/u.test(text) && !/哪些|哪几个|什么|名字|名称/u.test(text)
    ? 'count'
    : 'list';
}
function namedLabels(name, body) {
  // In Chinese the word 项目 can be either part of a name or a classifier.
  // Resolve both literal possibilities against the known names and fail on ties.
  const suffix = ['项目', '任务', '工程'].find((s) => body.includes(name + s));
  return { name, ...(suffix ? { literal: name + suffix } : {}) };
}
// Keep labels separate from the predicate. The same question can follow a
// folder name, an ordinal or a pronoun. Status alone never requests a summary.
const progressPhrases = [
  /^(?:做|跑|处理|进行|执行|卡|卡住|进展)(?:到|在)哪(?:一?步|里|儿|个阶段)?$/u,
  /^(?:做|跑|执行|处理|完成)(?:得|的)?怎么样$/u,
  /^(?:有|有没有|有了|有哪些|有什么|有啥|跑出|得出|给出)(?:新|最新|具体)?的?(?:进[度展]|结果|结论|成果|更新)$/u,
  /^(?:进[度展]|情况|结果|结论|成果|答复|回复)(?:是什么|怎么样|如何|出来|说了什么)?$/u,
  /^(?:在(?:做|忙|干)什么|在干嘛|到哪(?:一?步|里|儿)?|怎么样|完成了多少|是不是做完了|下一步做什么|卡住)$/u,
];

function detailQuestion(tail) {
  const q = tail.replace(/^(?:的|现在|目前|当前|已经|各自|分别|具体|最新|最后|给我)+/u, '');
  if (/^(?:运行状态|状态|还在(?:跑|运行|执行|进行|做))(?:怎么样|如何)?(?:呢|吗|嘛)?$/u.test(q))
    return 'list';
  // A statement such as "做完了" may be the completion of a personal task.
  if (/^(?:(?:做|跑|处理|执行)完|完成|结束)了?(?:吗|没|没有|呢|嘛)$/u.test(q)) return 'progress';
  const stem = q.replace(/了?(?:吗|没|没有|呢|嘛|啊)?$/u, '');
  return progressPhrases.some((phrase) => phrase.test(stem)) ? 'progress' : null;
}

function mayBeName(name) {
  return (
    /^[\p{L}\p{N}_-]{1,48}$/u.test(name) &&
    !/^(?:不|如何|什么|为何|怎么|别|谁|你|我|他|她|第|这个|那个|刚刚|刚才|一般|大家|请|听说|这是|能否|可否|在|帮|让|把)/u.test(
      name,
    ) &&
    !/能不能|怎么|如何|知道|问我|问你|情况[上下]|查不到|看不到|能做什么|产品最近|版本更新|新功能/u.test(
      name,
    ) &&
    !noName.test(name) &&
    name.replace(vocabulary, '') !== ''
  );
}

function namedQuery(body, follow = false) {
  let target = body;
  if (follow) {
    target = target.replace(/^(?:那么|那|刚才的)/u, '');
    if (ordinal.test(target)) return null;
  } else {
    const [before, after] = body.split('codex');
    target = after.replace(/^(?:上面|里面|上|里|中|的){0,3}/u, '');
    if (!/^(?:我的?|现在|当前|目前|在|mac上|电脑上){0,5}$/u.test(before)) {
      // The label can precede Codex, e.g. "山海项目在 Codex 里进度如何".
      const name = before.replace(/(?:这个|那个)?(?:项目|任务|工程)?(?:在|的)?$/u, '');
      const intent = detailQuestion(target.replace(/^(?:项目|任务|工程)/u, ''));
      return intent && mayBeName(name) ? { intent, ...namedLabels(name, body) } : null;
    }
    target = target.replace(/^(?:项目|任务|工程)/u, '');
  }
  // Bounded, left-to-right split. Do not swallow question words into a name,
  // and never treat unknown trailing clauses as authorization for a query.
  for (let i = 1; i < target.length && i <= 48; i++) {
    const tail = target.slice(i).replace(/^(?:这个|那个)?(?:项目|任务|工程)?/u, '');
    const intent = follow && tail === '呢' ? 'progress' : detailQuestion(tail);
    if (!intent) continue;
    const name = target.slice(0, i);
    if (!mayBeName(name)) return null;
    return { intent, ...namedLabels(name, body), ...(follow ? { follow: true } : {}) };
  }
  return null;
}

// An owner can ask for progress and a second, read-only check in one message.
// Only remove a complete, same-subject predicate. A second name, another
// topic or a requested action must never widen the local read.
function sameSubject(clause) {
  const tail = clause
    .replace(
      /^(?:再|也|并且|并|还|另外|同时|顺便)?(?:请|能否|你能否)?(?:再|也|帮我|给我)?(?:告诉我|说一下|说明一下|说明|说说|说下|看看|看下|查查|查一下)?/u,
      '',
    )
    .replace(
      /^(?:是否可以|是否|能不能|可不可以|可以|能否|能)?(?:核实|确认|看到|判断|查到|核对|查明|确定|标注|注明)?(?:一下|下)?/u,
      '',
    )
    .replace(/^(?:它|这个项目|这个任务|现在|目前|当前|实时|到底|是否|是不是|的)+/u, '');
  if (
    /^(?:运行情况|运行状态|状态|还在跑|仍在运行|还在运行|正在运行|运行|还在进行|还在工作|还在处理|记录时间|更新时间)(?:吗|呢|了没)?$/u.test(
      tail,
    )
  )
    return 'list';
  return detailQuestion(tail);
}

export function projectIntent(text, alias = '', follow = false) {
  if (typeof text !== 'string' || text.length > 160 || /[\r\n\p{Cf}\p{Cc}]/u.test(text))
    return null;
  const input = clean(text);
  const clauses = input
    .replace(/\s+/gu, '')
    .replace(/[。.?!~,]+$/u, '')
    .split(/[,。?]/u);
  let detail = false;
  const count = clauses.length;
  while (clauses.length > 1) {
    const intent = sameSubject(clauses.at(-1));
    if (!intent) break;
    if (intent === 'progress') detail = true;
    clauses.pop();
  }
  if (clauses.length < count) {
    const primary = singleIntent(clauses.join(',') + '?', alias, follow);
    if (primary) return detail ? { ...primary, intent: 'progress' } : primary;
  }
  return singleIntent(input, alias, follow);
}

function singleIntent(input, alias, follow) {
  if (/^\/codex\s+(?:latest|result|结果|最近)$/u.test(input))
    return { intent: 'progress', recent: true };
  if (input === '/codex') return { intent: 'list' };
  if (/^\/codex\s+(?:status|list|progress|进度|进展|状态|项目)$/u.test(input))
    return { intent: /progress|进度|进展/u.test(input) ? 'progress' : 'list' };
  if (
    /^(?:please )?(?:list|show(?: me)?|what are|which are|can you (?:see|show me)|how many) (?:my |the )?(?:currently )?(?:active|running) codex projects(?: on (?:my |this )?mac)?(?: are there)?[.?!]?$/u.test(
      input,
    )
  )
    return { intent: input.includes('how many') ? 'count' : 'list' };
  if (
    /^(?:what(?:'s| is) |show (?:me )?|check )?(?:the |my )?(?:latest )?codex (?:project |task )?(?:status|progress)[.?!]?$/u.test(
      input,
    )
  )
    return { intent: 'progress' };
  let q = input
    .replace(/\s+/gu, '')
    .replace(/[。,.?!~]+$/u, '')
    .replace(/(?:[。,](?:只读核实|只回项目名|只读|不要猜))+$/u, '');
  if (
    action.test(q.replaceAll('分别', '')) ||
    /如何(?:去|查看|知道|让|运行|开始|使用|查询|实现)|怎么(?:用|让|运行|开始|使用|去|知道)|能做什么|一般情况下|转述|转达|查不到|我知道|我已经知道/u.test(
      q,
    )
  )
    return null;
  const nickname = clean(alias);
  if (nickname && q.startsWith(nickname)) q = q.slice(nickname.length).replace(/^[,~!]/u, '');
  q = q.replace(/^(?:hello啊?|你好|嗨|hi|dot|助手)[,~!]?/u, '');
  q = q.replace(/^你(?=(?:现在|目前|当前)?在codex)/u, '');
  q = q.replace(/^(?:那么|那),?(?=(?:我的?|现在|目前|当前|codex))/u, '');
  if (shorthand.test(q))
    return { intent: purpose(q), ...(recentRequest.test(q) ? { recent: true } : {}) };
  const body = q
    .replace(chineseLead, '')
    .replace(
      /^(?:我想知道|我想了解|我想看看|请问|请告诉我|告诉我|我想查一下|能看到|看看|问一下|查下|请看一下|请看看),?/u,
      '',
    );
  const request = body !== q;
  if (follow) {
    const next = body
      .replace(/^(?:codex(?:里|中|的)?)(?=第)/u, '')
      .replace(/^(?:那么|那就|那再|那(?!个|些|几|两)|再问下|还有|然后|所以),?/u, '');
    const n = next.match(ordinal);
    const target = n ? Number(n[1]) || order.indexOf(n[1]) : undefined;
    const rest = (
      n
        ? next.slice(n[0].length)
        : next.replace(
            /^(?:刚才那个|刚才的?|上面那个|上一个|之前那个|这个|那个|它们|它|这些|这几个|这两[项个]|那几个|那两[项个]|各个|每个)(?:项目|工程|任务)?/u,
            '',
          )
    ).replace(/^(?:的|,|现在|目前|当前)+/u, '');
    const detail = detailQuestion(rest);
    if (
      detail ||
      followTail.test(rest) ||
      (!rest && (n || (next && rest !== next && (request || /[?]/u.test(input)))))
    ) {
      if (!n && rest === next && /^(?:呢|吗|[?])$/u.test(rest)) return null;
      return {
        intent: detail || 'progress',
        follow: true,
        ...(target ? { ordinal: target } : {}),
        ...(/^(?:它(?!们)|这个|那个|上一个|上面那个|之前那个|刚才那个)/u.test(next)
          ? { singular: true }
          : {}),
        ...(/^(?:它们|这些|这几个|这两|那几|那两|各个|每个)/u.test(next) ? { plural: true } : {}),
      };
    }
  }
  if (follow && !body.includes('codex')) return namedQuery(body, true);
  if (!body.includes('codex') || body.split('codex').length !== 2) return null;
  if (!request && !specific.test(q) && !recentRequest.test(q) && !/[?]$/u.test(input)) return null;
  if (
    !request &&
    /^(?:我还|我有|我的朋友|我看看|我可以|我告诉)/u.test(q) &&
    !/[?吗呢]$/u.test(input)
  )
    return null;
  if (body.replace(vocabulary, '') !== '') {
    if (/昨天|前天|上周|上个月/u.test(body)) return null;
    return namedQuery(body);
  }
  const subject = /项目|任务|工程|工作区/u.test(body);
  const active = running.test(body);
  const progress = situation.test(body);
  if (
    !subject &&
    !(
      active ||
      /处理的?是什么/u.test(body) ||
      /跑完|跑得|卡在|卡住|干了|结论|做完|完成了|跑到|答复|回复|更新|结果|做了|成果|进度|进展|状态|在忙|在做|在干|在弄|处理到|做到哪|多久结束/u.test(
        body,
      )
    )
  )
    return null;
  if (
    !active &&
    !progress &&
    !/处理的?是什么/u.test(body) &&
    !(subject && /现在|目前|当前|此刻|这会|今天/u.test(q))
  )
    return null;
  if (
    !request &&
    !recentRequest.test(body) &&
    !/哪些|有何|什么|哪几个|多少|如何|怎么样|到哪|有啥|多久|干嘛|做啥|忙啥|跑啥|^有几[个项]|没$/u.test(
      body,
    ) &&
    !/[?吗呢]$/u.test(input)
  )
    return null;
  return {
    intent: /(?:处理|做|忙)的?是什么/u.test(body) ? 'progress' : purpose(body),
    ...(recentRequest.test(body) ? { recent: true } : {}),
  };
}
