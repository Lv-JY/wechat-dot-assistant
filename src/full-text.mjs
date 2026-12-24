// This filter is only for an explicitly authorized Dot -> owner text copy.
// It must never replace the stricter rules for WeChat previews, tasks or chat.
export const fullLimit = 24000;
export const concealed = '【凭据已隐藏】';
const privateUrl = '【私密链接已隐藏】';
const asciiToken =
  /(?:^|[^a-z0-9])(?:sk-(?:(?:proj|ant|svcacct)-)?[a-z0-9_-]{8,}|gh[pousr]_[a-z0-9_]{8,}|github_pat_[a-z0-9_]+|xox[baprs]-[\w-]+|whsec_[\w+/=-]+|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[\w-]{6,}\.[\w-]{5,}\.[\w-]{4,}|(?:rk|sk)_(?:live|test)_[a-z0-9]+|AIza[\w-]{28,})/iu;
const labeled =
  /验证码|短信码|口令|密码|通行码|支付码|安全口令|登录凭据|登录凭证|访问凭证|校验代码|验证代码|动态口令|找回码|令牌|令鑰|金鑰|密鑰|密匙|密保答案|一次性代码|密碼|密钥|秘钥|私钥|驗證碼|動態碼|校验码|登录码|登陆码|安全码|一次性码|动态码|备份码|恢复码|救援码|授权码|助记词|认证码|身份验证代码|两步验证|二次验证|确认码|激活码|提取码|取件码|取餐码|核销码|卡背面|信用卡号|银行卡号|(?:^|[^a-z0-9])(?:pin|otp|totp|2fa|mfa|cvv2?|cvc2?|pass(?:word|code|phrase)|passwd|pwd|(?:one[\s-]?time|verification|authentication|backup|recovery|sign[\s-]?in|login|security|access|activation|auth|confirmation)[\s_-]*(?:code|pin)|(?:private|api|access|secret|signing)[\s_-]*key|(?:session|access|identity|refresh|auth|bot|id)[\s_-]*token|(?:client|app)[\s_-]*secret|seed[\s-]?phrase|bearer|authorization|set-cookie|cookie|secret|token|code\s+is|code(?=\s*[:=]?\s*\d{4,8}(?:\D|$))|mfa\s*code|auth[_-]?key|access[_-]?key[_-]?id)(?![a-z0-9])/iu;
const urlPattern =
  /(?:https?|otpauth|weixin|ftp|ssh|sftp|file|data|javascript):[^\s<>"'`，。；、！？【】（）]+|www\.[^\s<>"'`，。；、！？【】（）]+/giu;
const forbiddenParam =
  /(?:^|[?&;#/:])(?:[^?&;#/:=]{0,32}[-_.])?(?:secret|key|apikey|accesskey|password|pwd|passcode|code|auth|authorization|session|sessionid|sid|ticket|token|signature|sig|credential|jwt|otp|sso|samlresponse|code_verifier|assertion|authkey|auth[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|x-amz-security-token)\s*=/iu;

function sensitiveLink(raw) {
  let s = raw.normalize('NFKC');
  if (!/^(?:https?:\/\/|www\.)/iu.test(s)) return true;
  for (let i = 0; i < 3; i++) {
    if (
      /https?:\/\/[^/?#\s]*@/iu.test(s) ||
      /(?:^|\/)(?:magic[-_]?link|password[-_]?reset|reset[-_]?password|one[-_]?time|verify[-_]?login|login[-_]?link|autologin|sso|reset|recover|auth\/callback|oauth2?\/authorize)(?:\/|[?#]|$)/iu.test(
        s,
      ) ||
      /\/(?:sign[_-]?in|login|recover(?:y)?|verify|confirm|activate|reset[_-]?password)(?:[/?#][^\s]+)$/iu.test(
        s,
      ) ||
      /[?&#](?:t|k|hash|secret|invite|invitecode)=[a-z0-9%._~-]{12,}/iu.test(s) ||
      forbiddenParam.test(s) ||
      asciiToken.test(s)
    )
      return true;
    if (!/%[a-f0-9]{2}/iu.test(s)) break;
    try {
      s = decodeURIComponent(s);
    } catch {
      return true;
    }
  }
  return false;
}

const labelMatch = (s) => labeled.test(s) || labeled.test(s.replace(/\s/gu, ''));
function scrubLine(line, continuation) {
  if (!line.trim()) return { text: line, next: continuation };
  if (continuation) return { text: concealed, next: /^(?:```|~~~)/u.test(line.trim()) };
  const cleaned = line.replace(urlPattern, (url) => (sensitiveLink(url) ? privateUrl : url));
  // Recognizable numeric codes can be hidden without losing the amount or
  // the next action in the same sentence. Ambiguous phrases use the wider mask.
  const sanitized = cleaned.replace(
    /(?:验\s*证\s*码|校验码|短信码|安全码|动态码|确认码|登录码|(?:verification|security|one[- ]time)\s+code|\botp|\bcode)\s*(?:[:=：]|为|是|is)?\s*[0-9０-９](?:[ -]?[0-9０-９]){3,7}(?=\s*[,，。.!！:：;；?？])/giu,
    concealed,
  );
  // Keep the rest of the message, including amounts, email addresses and ordinary
  // web links. Mask the whole affected clause for passphrases containing spaces.
  let next = false;
  const text = sanitized
    .split(/(?<=[。；！？])/u)
    .map((part) => {
      const normalized = part
        .normalize('NFKC')
        .replace(/[\p{Cf}\u034f]/gu, '')
        .trim();
      if (!normalized) return part;
      const label = labelMatch(normalized);
      if (label) {
        const tail = normalized.replace(/[\s`*_'"“”]/gu, '');
        next =
          /(?:[:=]|如下|如下所示|是|为|见下行)$/u.test(tail) ||
          /^(?:密码|口令|密钥|私钥|助记词|验证码|动态码|登录码|token|password|passphrase|otp|apikey|verificationcode)$/iu.test(
            tail,
          );
      }
      if (
        label ||
        asciiToken.test(normalized) ||
        forbiddenParam.test(normalized) ||
        /^(?:\d[ -]?){4,8}$/u.test(normalized) ||
        /(?:^|\D)(?:\d[ -]?){4,8}\s*(?:是[您你]|用于登录|is (?:your|the) (?:code|pin))/iu.test(
          normalized,
        ) ||
        /(?:^|\D)\d{4}(?:[ -]\d{4}){3}(?!\d)|(?:^|\D)(?:[3456]\d{14,15}|62\d{17})(?!\d)/u.test(
          normalized,
        ) ||
        /(?:^|\s)(?:--password|--token|--user|-u)\s+\S+|(?:^|\s)[a-f0-9]{32,}(?=$|\s)/iu.test(normalized)
      )
        return concealed;
      return part;
    })
    .join('');
  return { text, next };
}

export function filterFullText(raw) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > fullLimit) throw Error('unsafe_output');
  const value = raw
    .replace(/\r\n?/gu, '\n')
    .replace(
      /[\u0000-\u0008\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu,
      '',
    )
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/giu,
      concealed,
    )
    .trim();
  if (!value) throw Error('unsafe_output');
  let pending = false;
  const text = value
    .split('\n')
    .map((line) => {
      const { text, next } = scrubLine(line, pending);
      pending = next;
      return text;
    })
    .join('\n')
    .trim();
  return { text, redacted: text.includes(concealed) || text.includes(privateUrl) };
}
