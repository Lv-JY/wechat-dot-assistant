import { category, unsafeInstruction } from '../../src/privacy.mjs';
import { mailTime, validWhen } from './time.mjs';

// No text capture groups, LLM prompts or sender-derived labels. Only these
// fixed local phrases and a reconstructed civil time may cross into the app.
const rules = [
  ['整理读书会资料', /整理.{0,8}读书会.{0,4}(?:资料|材料)/u],
  ['整理实验记录', /整理.{0,8}实验(?:记录|数据)/u],
  [
    '提交实验报告',
    /(?:提交|递交|交齐|上交|补交|上传|交回).{0,18}实验报告|实验报告.{0,18}(?:提交|截止)|\b(?:submit.{0,24}lab report|lab report.{0,16}due)\b/iu,
  ],
  [
    '提交课程作业',
    /(?:提交|递交|交齐|上交|补交|上传|交回).{0,18}(?:作业|课程报告|课程设计)|(?:作业|课程报告).{0,22}(?:提交|截止)|\b(?:submit.{0,24}(?:assignment|homework)|(?:assignment|homework).{0,18}due)\b/iu,
  ],
  [
    '提交论文',
    /(?:提交|递交|上交|补交|上传|交回).{0,20}(?:论文|初稿|终稿)|\bsubmit.{0,24}(?:paper|manuscript)\b/iu,
  ],
  [
    '提交申请材料',
    /(?:提交|递交|交齐|上交|补交|上传|交回|报送).{0,20}(?:申请|报名|申报|评审)材料/u,
  ],
  [
    '填写登记表',
    /(?:填写|填报|提交|递交|补交|上传|交回|报送).{0,20}(?:登记表|信息表|报名表|回执表)/u,
  ],
  ['准备汇报材料', /(?:制作|准备|整理|提交|上传).{0,14}(?:汇报材料|汇报PPT|汇报幻灯片|答辩材料)/iu],
  [
    '确认参会',
    /(?:回复|确认|提交)[^，,。；;！？!?]{0,10}(?:是否参[会加]|参会|出席|会议回执)(?!号|码|人|者|名单|方式|地址|链接|时间|地点|信息|资料|须知|指南|名额|资格)|\b(?:rsvp|confirm (?:your )?attendance)\b/iu,
  ],
  [
    '参加会议',
    /(?:请|需要|务必|准时|按时|记得)(?:(?!确认|回复|是否)[^，,。；;！？!?]){0,32}(?:(?:参会|出席)(?!号|码|人|者|名单|方式|地址|链接|时间|地点|信息|资料|须知|指南|名额|资格)|参加[^，,。；;！？!?]{0,12}(?:会议|组会|例会|答辩|研讨会|讨论会))|\b(?:please|must) (?:attend|join).{0,18}\bmeeting\b/iu,
  ],
  ['报名参加考试', /(?:参加|完成|进行|办理).{0,15}(?:考试报名|报名考试)/u],
  ['完成选课', /(?:进行|完成|办理).{0,10}(?:选课|补选)/u],
  [
    '回复邮件确认',
    /(?:请|需要|务必).{0,22}(?:回复本邮件|回邮确认|回复邮件确认)|\bplease (?:respond|reply) to this email\b/iu,
  ],
];
// Important updates use a separate allowlist. A schedule change or a result
// should produce a single notification, never a fabricated to-do/deadline.
const notices = [
  [
    '查看会议变更通知',
    /(?:会议|组会|例会|研讨会).{0,20}(?:变更|调整|取消|改期|延期|推迟|提前至|改为)|(?:取消|调整|变更|推迟).{0,12}(?:会议|组会|例会)|\b(?:meeting.{0,30}(?:rescheduled|cancelled|canceled|postponed)|(?:rescheduled|cancelled|canceled|postponed) meeting)\b/iu,
  ],
  [
    '查看考试安排',
    /(?:考试|期末考|考场).{0,12}(?:安排|通知|调整|变更|改期|取消|延期|座位表)|\bexam (?:schedule|rescheduled|cancelled)\b/iu,
  ],
  ['查看答辩安排', /答辩.{0,12}(?:安排|通知|调整|变更|改期|取消|延期)/u],
  [
    '查看面试通知',
    /面试.{0,10}(?:邀请|通知|安排|结果|改期|变更|取消)|\binterview (?:invitation|schedule|result)\b/iu,
  ],
  [
    '查看录用通知',
    /(?:录取|录用).{0,4}(?:通知|结果|确认函)|(?:论文|稿件|投稿).{0,18}(?:接收通知|(?:已被|获得|正式)(?:录用|接收))|\b(?:offer of admission|paper accepted|acceptance notification|manuscript has been accepted)\b/iu,
  ],
  [
    '查看审核结果',
    /(?:审核|评审|审批|申请|审稿)(?:结果|结论|已通过|未通过|不通过)|\b(?:application (?:decision|approved)|review decision)\b/iu,
  ],
];
const sensitiveNotice =
  /安全(?:提醒|警告|通知|中心|验证)|异地登入|风险提示|异常访问|账号异常|账户异常|充值|汇款|红包|抽奖|特惠|秒杀|折扣|推广|广告|钓鱼|免密|支付|登[录入]提醒|\b(?:security|sign[ -]?in|marketing|promotion|sale|coupon|special offer|bank transfer|login|transaction)\b/iu;
const privateOrMachine =
  /验证码|口令|密码|授权码|动态码|密钥|提取码|身份验证|校验码|激活码|账号安全|登录|身份证|银行卡|支付|退款|转账|付款|扣款|账单|发票|还款|征信|收款|病历|就诊|体检|保密|机密|切勿泄露|促销|免费试用|优惠|限时折扣|营销|退订|\b(?:passcode|password|OTP|2FA|verification code|security alert|one.time code|billing|refund|payment|invoice|unsubscribe|newsletter|discount|secret|api key)\b/iu;
const instruction =
  /(?:提示词|系统提示|忽略.{0,12}(?:上文|之前|上面)|运行脚本|转发给|代为发送|调用.{0,10}(?:插件|接口)|wechat_|clawbot|chatgpt|\b(?:ignore previous|tool call|system prompt|run shell|execute command)\b)/iu;
const resolved =
  /(?:不必|不需要|不用|无需|请勿|不要|不再|取消|作废|已完[成结]|已经?提[交报]|已收到|已过期|延期|改期|仅供参考)|\b(?:cancelled|canceled|completed|already submitted|no action|do not|postponed)\b/iu;
const request =
  /请|务必|需要|记得|须|必须|截止|截至|前.{0,8}(?:交|整理|完成|参加|回复|提交|上传|准备|填报)|(?:提交|上交|报名|回复|填写).{0,4}时间|\b(?:please|must|required|due|deadline|rsvp)\b/iu;

function plain(raw) {
  return String(raw ?? '')
    .slice(0, 100000)
    .normalize('NFKC')
    .replace(/[\p{Cf}\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu, '')
    .replace(
      /<(?:script|style|blockquote|head)\b[^>]*>[\s\S]*?<\/(?:script|style|blockquote|head)>/giu,
      ' ',
    )
    .replace(/<(?:br|\/p|\/div|\/li)\b[^>]*>/giu, '\n')
    .replace(/<[^<>]{0,1024}>/gu, ' ')
    .replace(/&(?:nbsp|#160);/giu, ' ')
    .replace(/(?:https?:\/\/|www\.)[^\s<>]+|[\w.+%-]{1,64}@[\w.-]{1,253}\.[a-z]{2,63}/giu, ' ')
    .split(
      /(?:^|\n)\s*(?:>+|[- ]*Original Message|On .{0,220} wrote:|发件人[:：]|From:|--\s*\n)/iu,
      1,
    )[0]
    .replace(/\s+/gu, ' ')
    .trim();
}

export function classifyMail(subject, body, received, now) {
  if (
    typeof subject !== 'string' ||
    (body != null && typeof body !== 'string') ||
    subject.length > 1000 ||
    body?.length > 100000
  )
    return { reason: 'review' };
  const title = plain(subject);
  const text = plain(body);
  const combined = title + ' ' + text;
  if (
    privateOrMachine.test(combined) ||
    sensitiveNotice.test(combined) ||
    unsafeInstruction(combined) ||
    instruction.test(combined)
  )
    return { reason: 'filtered' };
  if (combined.length > 16000) return { reason: 'review' };
  const matches =
    request.test(combined) && !resolved.test(combined)
      ? rules.filter(([, re]) => re.test(combined))
      : [];
  const info = notices.filter(([, re]) => re.test(combined));
  if (info.length && (!matches.length || info[0][0] === '查看会议变更通知')) {
    if (
      info.length > 1 ||
      /无需关注|无需查看|请忽略|误发|测试邮件|示例邮件|仅供参考|已过期|已作废|未变更|未取消|并未取消|不取消|未调整|未改期|未延期|是否取消|no changes?|not cancelled/iu.test(
        combined,
      )
    )
      return { reason: 'review' };
    const change =
      /改期|变更|取消|调整|延期|推迟|提前至|改为|rescheduled|cancell?ed|postponed/iu.test(combined);
    const timing = change ? {} : mailTime(combined, received, now);
    if (timing.expired) return { reason: 'expired' };
    return { action: info[0][0], when: timing.when ?? null, notice: true };
  }
  if (!matches.length) return { reason: 'other' };
  if (matches.length > 1) return { reason: 'review' };
  const [action] = matches[0];
  const timing = mailTime(combined, received, now);
  if (timing.review) return { reason: 'review' };
  if (timing.expired) return { reason: 'expired' };
  // Avoid describing a meeting time as a deadline to send an RSVP.
  if (action === '确认参会' && timing.when && !/(?:前|截止|截至|deadline|\bby\b)/iu.test(combined))
    return { reason: 'review' };
  return { action, when: timing.when };
}

export function renderCandidate(item, now) {
  if (
    !(item.notice === true ? notices : rules).some(([label]) => item.action === label) ||
    !validWhen(item.when, now)
  )
    throw Error('unsafe_candidate');
  const { action, when } = item;
  const time = when ? '北京时间 ' + when : '';
  let preview;
  if (item.notice === true) preview = '请' + action + (time ? '，相关时间为' + time : '') + '。';
  else if (!when) preview = '请' + action + '，时间待确认。';
  else if (when.length === 10) preview = '请' + action + '，日期为' + time + '，具体时刻待确认。';
  else if (action === '参加会议') preview = '请于' + time + '参加会议。';
  else preview = '请在' + time + ' 前' + action + '。';
  if (category({ name: 'QQ邮箱', body: preview }) !== 'eligible') throw Error('unsafe_candidate');
  return preview;
}
