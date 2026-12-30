import { ownerCommand, localCommand } from './commands.mjs';
import { canSendMail } from './mail.mjs';
import { personalText } from './personal-text.mjs';
import { relayKey } from './channel.mjs';
import {
  chatScope,
  chatTopic,
  inputLimit,
  personalKey,
  validPersonalReply,
} from './conversation.mjs';
import { directProjectText, previousProjects, projectKey, projectSnapshot } from './projects.mjs';
import { currentNotice, validFullNotice } from './notices.mjs';
// Personal text-only iLink channel. The recipient is fixed at QR pairing.
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { category } from './privacy.mjs';

const base = 'https://ilinkai.weixin.qq.com';
const baseInfo = { channel_version: '3.0.0/wechat-dot-assistant', bot_agent: 'WeChatDot/1.2.0' };
function trustedBase(input) {
  const url = new URL(input || base);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !(
      url.hostname === new URL(base).hostname ||
      /^[a-zA-Z0-9-]+\.weixin\.qq\.com$/.test(url.hostname)
    )
  )
    throw Error('unexpected_ilink_domain');
  return url.origin;
}

export async function api(path, { origin = base, token, body, signal, timeout = 35000 } = {}) {
  const headers = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': String(3 << 16) };
  if (body) {
    headers['Content-Type'] = 'application/json';
    headers.AuthorizationType = 'ilink_bot_token';
    headers['X-WECHAT-UIN'] = Buffer.from(String(randomBytes(4).readUInt32BE(0))).toString(
      'base64',
    );
  }
  if (token) headers.Authorization = 'Bearer ' + token;
  const timer = AbortSignal.timeout(timeout);
  const r = await fetch(trustedBase(origin) + '/ilink/bot/' + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(token ? { ...body, base_info: baseInfo } : body) : undefined,
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
    redirect: 'error',
  });
  if (!r.ok) throw Error('http_' + r.status);
  const bytes = await r.text();
  if (bytes.length > 4 * 1024 * 1024) throw Error('oversize');
  // WeChat IDs can be unsigned 64-bit integers. JSON.parse's source preserves the exact ID.
  return JSON.parse(bytes, (k, v, c) =>
    ['message_id', 'seq'].includes(k) && typeof v === 'number' ? c.source : v,
  );
}
export class Pairing {
  constructor(home, request = api) {
    this.home = home;
    this.request = request;
    this.state = home.read('ilink') ? 'paired' : 'idle';
  }
  async start() {
    if (this.home.read('ilink') || !['idle', 'expired', 'error'].includes(this.state))
      throw Error('already_started');
    this.state = 'loading';
    this.abort = new AbortController();
    this.deadline = Date.now() + 240000;
    try {
      const qr = await this.request('get_bot_qrcode?bot_type=3', {
        body: { local_token_list: [] },
        timeout: 15000,
        signal: this.abort.signal,
      });
      if (!qr?.qrcode || !qr.qrcode_img_content) throw Error('no_code');
      this.code = qr.qrcode_img_content;
      this.state = 'scan';
      await this.poll(qr.qrcode);
    } catch {
      this.state = 'error';
    } finally {
      this.code = null;
      this.pin = null;
    }
  }
  async poll(qrcode) {
    let origin = base,
      failures = 0;
    while (!this.abort.signal.aborted && Date.now() < this.deadline) {
      if (this.state === 'pin' && !this.pin) {
        await sleep(300);
        continue;
      }
      const query = new URLSearchParams({ qrcode });
      if (this.pin) {
        query.set('verify_code', this.pin);
        this.pin = null;
        this.state = 'confirm';
      }
      let r;
      try {
        r = await this.request('get_qrcode_status?' + query, { origin, signal: this.abort.signal });
        failures = 0;
      } catch {
        if (++failures > 5) throw Error('offline');
        await sleep(1000);
        continue;
      }
      const state = r.status || 'wait';
      if (state === 'confirmed') {
        if (
          ![r.ilink_user_id, r.ilink_bot_id, r.bot_token].every(
            (x) => typeof x === 'string' && x.trim(),
          ) ||
          this.home.read('ilink')
        )
          throw Error('pairing_failed');
        this.home.save('ilink', {
          owner: r.ilink_user_id,
          bot: r.ilink_bot_id,
          token: r.bot_token,
          origin: trustedBase(r.baseurl || base),
          pairedAt: Date.now(),
        });
        this.state = 'paired';
        return;
      }
      if (state === 'binded_redirect') {
        this.state = 'already_bound';
        return;
      }
      if (state === 'expired' || state === 'verify_code_blocked') {
        this.state = 'expired';
        return;
      }
      if (state.includes('need_verifycode')) this.state = 'pin';
      if (state === 'scaned_but_redirect') origin = trustedBase('https://' + r.redirect_host);
      if (state === 'scaned' || state === 'scaned_but_redirect') this.state = 'confirm';
      await sleep(800);
    }
    this.state = 'expired';
  }
  stop() {
    this.abort?.abort();
  }
}

export class Weixin {
  constructor(
    home,
    store,
    request = api,
    channels = () => ({}),
    projectReader = undefined,
    progressReader = undefined,
  ) {
    this.progressReader = progressReader;
    this.projectReader = projectReader;
    this.channels = channels;
    this.home = home;
    this.db = store;
    this.request = request;
    this.credential = home.read('ilink');
    this.state = this.credential ? 'starting' : 'unpaired';
    this.abort = new AbortController();
    this.received = 0;
    this.filtered = 0;
    this.ignored = { other: 0, notOwner: 0, context: 0, invalid: 0, duplicate: 0 };
    this.polls = 0;
    this.lastSend = null;
    this.lastPoll = null;
  }
  async run() {
    if (!this.credential) return;
    let pause = 1000,
      timeout = 45000;
    const signal = this.abort.signal;
    const key = 'cursor:' + this.home.digest(this.credential.bot);
    while (!signal.aborted) {
      try {
        const data = await this.request('getupdates', {
          ...this.credential,
          signal,
          timeout,
          body: { get_updates_buf: this.db.get(key) || '' },
        });
        if (signal.aborted) return;
        if (data.ret === -14 || data.errcode === -14) {
          this.state = 'session_expired';
          await sleep(3600000, undefined, { signal });
          continue;
        }
        if ((data.ret ?? 0) !== 0 || (data.errcode ?? 0) !== 0) throw Error('rejected');
        this.polls++;
        this.lastPoll = new Date().toISOString();
        if (Number.isFinite(data.longpolling_timeout_ms))
          timeout = Math.min(90000, Math.max(15000, data.longpolling_timeout_ms + 10000));
        const afterCommit = this.db.tx(() => {
          const actions = [];
          for (const m of data.msgs || []) {
            const fn = this.receive(m, true);
            if (typeof fn === 'function') actions.push(fn);
          }
          if (typeof data.get_updates_buf === 'string' && data.get_updates_buf.length)
            this.db.set(key, data.get_updates_buf);
          return actions;
        });
        for (const fn of afterCommit) fn();
        pause = 1000;
        this.state = 'online';
        await sleep(500, undefined, { signal });
      } catch {
        if (signal.aborted) return;
        this.state = 'offline';
        await sleep(pause, undefined, { signal }).catch(() => {});
        pause = Math.min(pause * 2, 60000);
      }
    }
  }
  receive(m, defer = false) {
    const c = this.credential;
    if (
      !c ||
      !m ||
      m.message_type !== 1 ||
      m.group_id ||
      m.delete_time_ms > 0 ||
      (m.create_time_ms && m.create_time_ms < c.pairedAt - 30000)
    ) {
      this.ignored.other++;
      return;
    }
    if (m.from_user_id !== c.owner || (m.to_user_id && m.to_user_id !== c.bot)) {
      this.ignored.notOwner++;
      return;
    }
    if (typeof m.context_token !== 'string' || !m.context_token) {
      this.ignored.context++;
      return;
    }
    if (!Array.isArray(m.item_list)) {
      this.ignored.invalid++;
      return;
    }
    let text = (m.item_list || [])
      .map((x) => (x?.type === 1 ? x.text_item?.text : x?.type === 3 ? x.voice_item?.text : ''))
      .filter((x) => typeof x === 'string')
      .join('\n')
      .trim();
    if (!m.message_id && !m.client_id && !m.seq) {
      this.ignored.invalid++;
      return;
    }
    const unique = c.bot + ':' + (m.message_id || m.client_id || m.seq);
    const paired = this.home.read('ilink');
    if (c.owner !== paired?.owner || c.bot !== paired.bot || c.pairedAt !== paired.pairedAt) return;
    const scope = chatScope(this.home, c);
    const relay = scope && relayKey(this.home);
    if (relay) {
      const direct = directProjectText(m);
      // A voice transcript or the caption of a file must not execute a local
      // slash command. Only reserve the commands deliberately typed here.
      if (!direct || !localCommand(text)) {
        const topic = chatTopic(this.db, scope);
        const id = this.db.addRelay(unique, m, relay, topic);
        if (!id) {
          this.ignored.duplicate++;
          return;
        }
        this.received++;
        const enrich = () => {
          if (relay !== relayKey(this.home) || topic !== chatTopic(this.db, chatScope(this.home)))
            return;
          if (direct) {
            try {
              this.db.attachProjects(id, relay, topic, (request) =>
                projectSnapshot(
                  this.home,
                  request,
                  this.projectReader,
                  () => previousProjects(this.db, topic, Date.now(), id),
                  this.progressReader,
                ),
              );
            } catch {
              this.enrichmentErrors = (this.enrichmentErrors || 0) + 1;
            }
          }
          if (
            !this.db.projectReplies.waiting.has(id) &&
            (this.db.get('sub')?.expires || 0) <= Date.now()
          ) {
            const now = Date.now();
            this.db.queue(
              'offline:' + id,
              '已收到，当前订阅不可用。消息在本机最多保留一天，订阅恢复后再交给 Dot。',
              now,
              now,
            );
          }
        };
        if (defer) return enrich;
        enrich();
        return;
      }
    }
    const chat = scope && !localCommand(text);
    let reason = text ? category({ name: '我的提问', body: text }) : 'placeholder';
    const direct = chat && directProjectText(m);
    const personal = direct && personalKey(this.home, c);
    let expanded = null;
    if (personal && text.length <= inputLimit && ['sensitive', 'eligible'].includes(reason)) {
      const filtered = personalText(text);
      if (!filtered) reason = 'sensitive';
      else if (filtered !== text || reason !== 'eligible') {
        text = filtered;
        expanded = personal;
        reason = 'eligible';
      }
    }
    if (reason === 'robot') {
      this.filtered++;
      return;
    }
    if (chat && (reason !== 'eligible' || text.length > inputLimit)) {
      this.filtered++;
      const id = this.db.addOwner(unique, '本地格式提示', m.context_token);
      if (id)
        this.db.decide({
          id,
          action: 'reply',
          reply:
            reason === 'placeholder'
              ? '暂时只能接收文字或微信转写的语音。图片和文件请在 ChatGPT 中发给我。'
              : text.length > inputLimit
                ? '这条消息太长，请分段发来，或在 ChatGPT 中发送。'
                : '这条消息被本机隐私规则拦截，未发送给 Dot。可去掉链接或长数字，或回 ChatGPT 继续。',
        });
      return;
    }
    if (!text) {
      this.ignored.invalid++;
      return;
    }
    if (reason !== 'eligible') {
      this.filtered++;
      return;
    }
    const topic = chat ? chatTopic(this.db, scope) : null;
    const id = this.db.addOwner(
      unique,
      text,
      m.context_token,
      Date.now(),
      topic,
      topic && direct && !expanded
        ? () =>
            projectSnapshot(
              this.home,
              text,
              this.projectReader,
              () => previousProjects(this.db, topic),
              this.progressReader,
            )
        : null,
      expanded,
    );
    if (!id) {
      this.ignored.duplicate++;
      return;
    }
    this.received++;
    try {
      ownerCommand(this.db, id, text, m.create_time_ms, Date.now(), this.channels);
    } catch (e) {
      if (!['invalid_title', 'unsafe_output', 'invalid_date'].includes(e.message)) throw e;
      this.db.decide({
        id,
        action: 'reply',
        reply: '这条请求不符合本地筛选规则，请去掉敏感内容再试。',
      });
    }
  }
  hasContext() {
    return !!this.credential && !!this.db?.lastContext(this.credential.pairedAt);
  }
  currentRelay(item) {
    return (
      !item.relayGuard ||
      (item.relayGuard.key === relayKey(this.home) &&
        item.relayGuard.topic === chatTopic(this.db, chatScope(this.home)))
    );
  }
  async send(item) {
    const c = this.credential;
    if (!c || !this.currentRelay(item) || !canSendMail(this.db, item.mailGuard, c))
      return 'rejected';
    if (item.personalProof) {
      if (!validPersonalReply(this.home, item.id, item.text, item.personalProof, c))
        return 'rejected';
    } else if (item.id.startsWith('dot:') && item.id.includes(':full-')) {
      if (item.context || !validFullNotice(this.home, item.id, item.text, c)) return 'rejected';
    } else if (category({ name: '提醒', body: item.text }) !== 'eligible') return 'rejected';
    let prefix = '[微信待办] ';
    if (item.id.startsWith('chat:')) {
      const [index, total] = item.id.split(':').at(-1).split('-');
      prefix =
        (item.projectGuard?.local ? '[微信待办] 本机查询 · ' : '[Dot] ') +
        (total === '1' ? '' : index + '/' + total + ' · ');
    }
    const msg = {
      from_user_id: '',
      to_user_id: c.owner,
      client_id: randomUUID(),
      message_type: 2,
      message_state: 2,
      item_list: [{ type: 1, text_item: { text: prefix + item.text } }],
    };
    const context = item.context || this.db?.lastContext(c.pairedAt);
    if (context) msg.context_token = context;
    try {
      const r = await this.request('sendmessage', {
        ...c,
        body: { msg },
        timeout: 12000,
        signal: this.abort.signal,
      });
      this.lastSend = {
        at: new Date().toISOString(),
        context: !!context,
        code:
          Number.isSafeInteger(r.errcode) && r.errcode !== 0
            ? r.errcode
            : Number.isSafeInteger(r.ret)
              ? r.ret
              : null,
      };
      if (r.ret === 0 && !r.errcode) return 'accepted';
      if (r.ret != null || r.errcode || r.errmsg) return 'rejected';
      // Some successful iLink responses omit ret. Do not invent a delivery receipt.
      return typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length
        ? 'submitted'
        : 'uncertain';
    } catch (e) {
      return /^http_4(?:00|01|03|29)$/.test(e.message) ? 'rejected' : 'uncertain';
    }
  }
  async flush() {
    if (!this.credential || this.sending || this.state === 'session_expired' || !this.hasContext())
      return;
    this.sending = true;
    try {
      const item = this.db.claim();
      if (
        item &&
        (!this.currentRelay(item) || !canSendMail(this.db, item.mailGuard, this.credential))
      ) {
        this.db.settle(item.id, 'cancelled');
        return;
      }
      if (
        item?.personalProof &&
        !validPersonalReply(this.home, item.id, item.text, item.personalProof, this.credential)
      ) {
        this.db.settle(item.id, 'cancelled');
        return;
      }
      if (
        item?.projectGuard &&
        (item.projectGuard.key !== projectKey(this.home) ||
          item.projectGuard.topic !== chatTopic(this.db, chatScope(this.home)) ||
          Date.now() >= item.projectGuard.until)
      ) {
        this.db.settle(item.id, 'cancelled');
        return;
      }
      if (item?.id.startsWith('chat:')) {
        const scope = chatScope(this.home, this.credential);
        if (
          !scope ||
          scope !== chatScope(this.home) ||
          !item.id.startsWith('chat:' + scope + ':')
        ) {
          this.db.settle(item.id, 'cancelled');
          return;
        }
      }
      if (item?.id.startsWith('dot:')) {
        if (!currentNotice(this.home, item.id, this.credential)) {
          this.db.settle(item.id, 'cancelled');
          return;
        }
      }
      if (item) this.db.settle(item.id, await this.send(item));
    } finally {
      this.sending = false;
    }
  }
  stop() {
    this.abort.abort();
  }
}
