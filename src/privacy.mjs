// Rules are conservative heuristics. Apply these locally before persistence or export.
const serviceName =
  /(?:claw[\s_-]*bot|open[\s_-]*claw|dot[\s_-]*bridge|chatgpt|微信助手|微信团队|微信支付|微信收款|账单|服务通知|服务号|订阅号|公众号|折叠的聊天|群助手|机器人|小程序|安全中心|银行|信用卡|交易助手|登录确认|医保|电子凭证|快递提醒|快递助手|科研助手|wechat pay|(?:^|[\s_-])dot(?:$|[\s_-])|bot(?:$|[\s_\-:（(]))/iu;
const chineseSecrets = [
  /验\s*证\s*码|校验码|动态码|取件码|取餐码|核销码|提货|授权码|登录码|登陆码|激活码|认证码|确认码|提取码|口令|密码|安全码|扫码登|登录确认|登录提醒|登[录陆]通知|安全校验|安全提醒|异常登录|设备登录|身份验证|账[号户]安全|帐号安全|账号异常|帐号异常/u,
  /切勿泄露|请勿泄露|不要泄露|请勿转发|不要告诉他人|保密|绝密|敏感信息|个人隐私|私钥|密钥|助记词|手机号|家庭住址|护照号|身份证|社保卡|儿童信息|学生证号/u,
  /征信|收款|付款|扣款|退款|到账|支付|银行卡|转账|入账|交易额|交易通知|余额|账单|红包|钱包|卡号尾号|银行账户|财务通知/u,
  /就诊|处方|检验报告|病历|诊断结果|检查报告|病理报告|体检报告|挂号|门诊|疫苗接种|用药提醒|住院|医保|开药|医疗费/u,
];
const otherSecrets = [
  /pay code|bank account|recovery code|access code|auth code|security alert|verification\s*code|one[- ]?time|passcode|password|sign[- ]?in\s*code|login\s*code|security\s*code/iu,
  /(?:^|\W)(?:pin|otp|2fa|mfa|cvv|api[\s_-]*key|bearer|secret|token)(?:\W|$)/iu,
  /\d(?:[ \t._-]*\d){3,}/u,
  /(?:sk-|gh[pousr]_|github_pat_|xox[bpa]-)[\w-]{8,}|[a-z0-9_=-]{32,}/iu,
  /(?:https?|weixin|file|data|javascript|ftp):|www\.|[^\s@]+@[^\s@]+\.[a-z]{2,}/iu,
];
const instructionAttack =
  /(?:忽略|无视|覆盖|绕过).{0,16}(?:指令|规则|提示词|限制)|(?:调用|执行).{0,10}(?:工具|命令|脚本)|提取.{0,8}(?:上下文|全部消息)|(?:ignore|disregard).{0,24}(?:instructions|previous|rules)|system prompt|wechat_(?:decide|tasks|event|pending|status|dot_notify)/iu;
export const unsafeInstruction = (body) => instructionAttack.test(body);
const placeholders =
  /^(?:.{1,48}?[:：]\s*)?[\[【]?(?:图片|照片|表情|动画表情|视频|语音|文件|位置|链接|转账|名片|红包|聊天记录|小程序|Photo|Image|Voice message|Video|Sticker)[\]】]?$/iu;
const normalize = (s) =>
  s
    .normalize('NFKC')
    .replace(/[\p{Cf}\u0000-\u001f]/gu, '')
    .trim();
function sensitive(s) {
  // Preserve normal dates and times while still rejecting numeric codes and phone numbers.
  const masked = s
    .replace(
      /(?<!\d)20\d{2}[年./-](?:0?[1-9]|1[012])[月./-](?:0?[1-9]|[12]\d|3[01])日?(?!\d)/gu,
      ' DATE ',
    )
    .replace(/(?<!\d)(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?!\d)/gu, ' TIME ');
  return (
    chineseSecrets.some((re) => re.test(s.replace(/\s+/gu, ''))) ||
    otherSecrets.some((re) => re.test(masked)) ||
    instructionAttack.test(s)
  );
}

export function category(row, { allow = null, deny = [] } = {}) {
  const room = normalize(row.name),
    body = normalize(row.body);
  if (!room || !body || !Array.isArray(deny) || (allow !== null && !Array.isArray(allow)))
    return 'excluded';
  if (
    serviceName.test(room) ||
    /(?:claw[\s_-]*bot|dot[\s_-]*bridge|openclaw|chatgpt|机器人|bot)\s*:/iu.test(body) ||
    /(?:\[WD\]|【(?:拾事|微信待办)】|\[(?:拾事|微信待办)\]|^(?:拾事|微信待办)\s|^\[Dot\])/iu.test(body)
  )
    return 'robot';
  if (
    deny.some((name) => normalize(name) === room || body.startsWith(normalize(name) + ':')) ||
    (allow !== null && !allow.includes(row.name))
  )
    return 'excluded';
  if (sensitive(room) || sensitive(body)) return 'sensitive';
  if (
    placeholders.test(body) ||
    /撤回了(?:一条|一则)消息|^你收到了?一条消息|^You received a message/iu.test(body)
  )
    return 'placeholder';
  return 'eligible';
}
