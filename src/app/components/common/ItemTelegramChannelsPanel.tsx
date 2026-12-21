import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Bot, Check, Copy, LifeBuoy, Loader2, Megaphone, Plus, Power, Send, Unlink, Users } from 'lucide-react';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { useConfirm } from '../../context/ConfirmContext';
import * as api from '../../api/itemTelegramChannels';
import * as hrBotApi from '../../api/hrTelegramBots';
import { sendSupportRequest } from '../../api/supportRequests';

type Channel = api.ItemTelegramChannel;
type Kind = 'channel' | 'group';

/** v-item-telegram-wait — the open popup checks every 3 s for its first
 *  3 minutes, then every 10 s until the code expires (no "Check again");
 *  coming back to the tab from Telegram checks at once. */
const POLL_MS = 3000;
const SLOW_POLL_MS = 10_000;
const FAST_POLL_FOR_MS = 3 * 60_000;
/** How long a chat that just connected stays highlighted in the list. */
const JUST_LINKED_MS = 2400;
/** The server leaves expired codes out of the list. A waited row that
 *  vanishes this close to its expiry (clocks differ a little) expired;
 *  earlier than that it was merged into a chat already connected. */
const EXPIRY_SKEW_MS = 5 * 60_000;
/** v-item-telegram-single-chat — what the support message starts as. */
const SUPPORT_MESSAGE = 'Please allow us to connect more Telegram chats for items.';

/** The Add-to-Telegram control — the same pixels as the Team group card's
 *  (v-add-group-progress): idle, waiting and "Check again" are one control
 *  to the eye, whether it is an <a> or a <button>. */
const ADD_BTN =
  'flex w-full items-center justify-center gap-2 rounded-full bg-sky-600 hover:bg-sky-700 ' +
  'text-white text-sm font-semibold px-4 h-11 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed';

function expiryOf(c: Channel): number {
  return c.linkCodeExpiresAt ? new Date(c.linkCodeExpiresAt).getTime() : NaN;
}

function isLivePending(c: Channel, now = Date.now()): boolean {
  if (c.linked || !c.linkCode) return false;
  const exp = expiryOf(c);
  return isNaN(exp) || now < exp;
}

function fmt(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

interface Props {
  /** Polling and loading run only while the section is on screen. */
  active: boolean;
  /** stock:update — connect / disconnect. Without it the list is read-only. */
  canUpdate: boolean;
  /** hr_telegram:update — when the company has no Telegram bot yet, Add
   *  sets one up in its popup first instead of sending people elsewhere. */
  canSetUpBot?: boolean;
  /** Told the number of connected channels after every change, so the
   *  Items page can show or hide its Post buttons. */
  onLinkedCountChange?: (count: number) => void;
}

/**
 * v-item-telegram-post — Items → Settings → Telegram: the channels and
 * groups the company posts items to. The Team group card (Settings →
 * Telegram Bot) with a different purpose, and built the same way so one
 * teaches the other: Add → a popup with the link to paste (`/link@bot
 * CODE`, with Copy), "Waiting for the channel…" and, last, "Open and paste
 * to Telegram …" (copies the link, opens Telegram) from the moment it
 * opens (v-item-telegram-open-paste) → it checks until the chat is
 * linked, then closes and the new chat flashes in the list
 * (v-item-telegram-wait). Cancel (✕ / Esc) drops the code; a click
 * outside does not, so coming back from Telegram keeps it.
 *
 * A group links in one tap (startgroup carries the code). A channel too
 * (startchannel), when the bot can tell this user apart in Telegram: the
 * bot hears who made it an admin and the API matches that person to this
 * Add. Otherwise the link is posted in the channel once the bot is in it.
 *
 * v-item-telegram-bot-inline — with no bot at all, Add opens the same popup
 * on a bot step (username + token, or "Turn on" for a bot that is off), then
 * carries on to the link step without leaving the page.
 *
 * v-item-telegram-single-chat — a company connects one chat for items
 * (maxChats). At that many, Add channel / Add group open "Contact support"
 * instead: a message box whose Send lands on the Super Admin's Support
 * Requests page.
 */
export function ItemTelegramChannelsPanel({ active, canUpdate, canSetUpBot = false, onLinkedCountChange }: Props) {
  const confirm = useConfirm();
  const [data, setData] = useState<api.ItemTelegramChannels | null>(null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState<Kind | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ id: string; kind: Kind } | null>(null);
  const [copied, setCopied] = useState(false);
  /** Bumped by a new code, so checking restarts at the fast pace. */
  const [pollRound, setPollRound] = useState(0);
  const [, forceTick] = useState(0);
  /** The chat that just connected: flashes in the list for a moment. */
  const [justLinked, setJustLinked] = useState<string | null>(null);
  /** The popup's bot step is open (no bot yet), for this kind of chat. */
  const [setupKind, setSetupKind] = useState<Kind | null>(null);
  /** The company's own bot row: undefined while loading, null when none. */
  const [ownBot, setOwnBot] = useState<hrBotApi.HrTelegramBot | null | undefined>(undefined);
  const [botName, setBotName] = useState('');
  const [botToken, setBotToken] = useState('');
  const [savingBot, setSavingBot] = useState(false);
  /** "Contact support" is open: the company has all the chats it may. */
  const [supportOpen, setSupportOpen] = useState(false);
  const [supportText, setSupportText] = useState(SUPPORT_MESSAGE);
  const [sendingSupport, setSendingSupport] = useState(false);
  /** v-item-telegram-no-ask — the chat this browser posts to without asking. */
  const [noAsk, setNoAsk] = useState<string | null>(null);
  useEffect(() => {
    const ids = (data?.channels ?? []).map(c => c.id);
    setNoAsk(ids.find(id => api.postsWithoutAsking(id)) ?? null);
  }, [data]);

  const dataRef = useRef(data);
  dataRef.current = data;
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;
  const countRef = useRef(onLinkedCountChange);
  countRef.current = onLinkedCountChange;

  /** Replace the list with a server snapshot. With `announce`, the row
   *  the popup waits on is reported once linked (or merged into a chat
   *  already connected), which also closes the popup. */
  const apply = useCallback((next: api.ItemTelegramChannels, announce: boolean) => {
    const waiting = dialogRef.current;
    const old = waiting ? dataRef.current?.channels.find(c => c.id === waiting.id) : undefined;
    if (announce && old && !old.linked) {
      const cur = next.channels.find(c => c.id === old.id);
      const exp = expiryOf(old);
      if (cur?.linked) {
        setDialog(null);
        setJustLinked(cur.id);
        toast.success(cur.title ? `Connected to «${cur.title}»` : 'Connected');
      } else if (!cur && !isNaN(exp) && exp - Date.now() < EXPIRY_SKEW_MS) {
        // The server let the code expire first: keep the popup, on
        // "This code has expired" with New code.
        const expired = { ...old, linkCodeExpiresAt: new Date(Math.min(exp, Date.now() - 1)).toISOString() };
        next = { ...next, channels: [...next.channels, expired] };
      } else if (!cur) {
        setDialog(null);
        toast.info('That chat was already connected. The existing connection was kept.');
      }
    }
    dataRef.current = next;
    setData(next);
    countRef.current?.(next.channels.filter(c => c.linked).length);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    setLoading(true);
    api.listChannels()
      .then(d => { if (!cancelled) apply(d, false); })
      .catch(e => toast.error(errMsg(e, 'Failed to load Telegram channels')))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [active, apply]);

  const now = Date.now();
  const pending = dialog ? data?.channels.find(c => c.id === dialog.id) ?? null : null;
  const waitingLive = !!pending && isLivePending(pending, now);

  // Re-render when the code expires, so the popup says so and polling stops.
  const nextExpiry = pending && waitingLive ? expiryOf(pending) : Infinity;
  useEffect(() => {
    if (!isFinite(nextExpiry) || isNaN(nextExpiry)) return;
    const t = window.setTimeout(() => forceTick(n => n + 1),
      Math.min(Math.max(nextExpiry - Date.now() + 50, 0), 2 ** 31 - 1));
    return () => window.clearTimeout(t);
  }, [nextExpiry]);

  // Check while the popup waits on a live code: fast at first, then
  // slower, until the code expires. Hidden tabs skip a tick; coming back
  // to the tab (from Telegram) checks at once.
  useEffect(() => {
    if (!active || !waitingLive) return;
    const started = Date.now();
    let cancelled = false;
    let inFlight = false;
    let timer = 0;
    const check = () => {
      if (cancelled || inFlight || document.hidden) return;
      inFlight = true;
      api.listChannels()
        .then(d => { if (!cancelled) apply(d, true); })
        .catch(() => { /* transient — the next tick retries */ })
        .finally(() => { inFlight = false; });
    };
    const tick = () => {
      check();
      timer = window.setTimeout(tick, Date.now() - started < FAST_POLL_FOR_MS ? POLL_MS : SLOW_POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    const onBack = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [active, waitingLive, pollRound, apply]);

  // The flash on a chat that just connected fades on its own.
  useEffect(() => {
    if (!justLinked) return;
    const t = window.setTimeout(() => setJustLinked(null), JUST_LINKED_MS);
    return () => window.clearTimeout(t);
  }, [justLinked]);

  const add = async (kind: Kind) => {
    setAdding(kind);
    setCopied(false);
    try {
      const c = await api.addChannel();
      const cur = dataRef.current;
      const next = cur
        ? { ...cur, channels: [...cur.channels.filter(x => x.id !== c.id), c] }
        : { botAvailable: true, botUsername: null, oneTapChannel: false, channels: [c], maxChats: null };
      dataRef.current = next;
      setData(next);
      setDialog({ id: c.id, kind });
      setPollRound(n => n + 1);
    } catch (e) {
      if ((e as { status?: number })?.status === 409) {
        // Another chat connected meanwhile (another tab, someone else) and
        // the company is at its limit: refresh, and offer support instead.
        api.listChannels().then(d => apply(d, false)).catch(() => {});
        openSupport();
        return;
      }
      toast.error(errMsg(e, 'Failed to start connecting'));
    } finally {
      setAdding(null);
    }
  };

  const openSupport = () => {
    setSupportText(SUPPORT_MESSAGE);
    setSupportOpen(true);
  };

  const sendSupport = async () => {
    const message = supportText.trim();
    if (!message || sendingSupport) return;
    setSendingSupport(true);
    try {
      await sendSupportRequest('item_telegram_chats', message);
      setSupportOpen(false);
      toast.success('Sent to support');
    } catch (e) {
      toast.error(errMsg(e, 'Failed to send'));
    } finally {
      setSendingSupport(false);
    }
  };

  const dropRow = (id: string) => {
    const cur = dataRef.current;
    if (!cur) return;
    const next = { ...cur, channels: cur.channels.filter(x => x.id !== id) };
    dataRef.current = next;
    setData(next);
    countRef.current?.(next.channels.filter(c => c.linked).length);
  };

  const openBotStep = (kind: Kind) => {
    setSetupKind(kind);
    setOwnBot(undefined);
    setBotToken('');
    hrBotApi.getBot()
      .then(b => { setOwnBot(b); if (b && !botName) setBotName(b.botUsername); })
      .catch(() => setOwnBot(null));
  };

  const botNameClean = api.normalizeBotUsername(botName);
  const botNameOk = api.looksLikeBotUsername(botNameClean);
  const botTokenOk = api.looksLikeBotToken(botToken);
  /** A bot the company switched off: one tap turns it back on. */
  const botIsOff = !!ownBot && !ownBot.enabled;

  const connectBot = async () => {
    const kind = setupKind;
    if (!kind || savingBot) return;
    setSavingBot(true);
    try {
      if (botIsOff) await hrBotApi.setEnabled(true);
      else await hrBotApi.registerOrUpdate({ botUsername: botNameClean, botToken: botToken.trim(), enabled: true });
      setBotToken('');
      const next = await api.listChannels();
      apply(next, false);
      if (!next.botAvailable) { toast.error('The bot could not be turned on'); return; }
      await add(kind); // the popup moves on to the link step
      setSetupKind(null);
    } catch (e) {
      toast.error(errMsg(e, 'Failed to connect the bot'));
    } finally {
      setSavingBot(false);
    }
  };

  const cancelPending = async (c: Channel) => {
    setBusyId(c.id);
    try {
      await api.removeChannel(c.id);
      dropRow(c.id);
      setDialog(null);
    } catch (e) {
      if ((e as { status?: number })?.status === 404) {
        // Already gone (linked or merged meanwhile) — close and refresh.
        setDialog(null);
        api.listChannels().then(d => apply(d, false)).catch(() => {});
        return;
      }
      toast.error(errMsg(e, 'Failed to cancel'));
    } finally {
      setBusyId(null);
    }
  };

  const disconnect = async (c: Channel) => {
    const ok = await confirm({
      title: `Disconnect ${api.chatKindLabel(c.chatType).toLowerCase()}?`,
      message: `Items can no longer be posted to «${c.title ?? 'this chat'}».`,
      confirmLabel: 'Disconnect',
      variant: 'destructive',
    });
    if (!ok) return;
    setBusyId(c.id);
    try {
      await api.removeChannel(c.id);
      dropRow(c.id);
      toast.success('Disconnected');
    } catch (e) {
      toast.error(errMsg(e, 'Failed to disconnect'));
    } finally {
      setBusyId(null);
    }
  };

  const newCode = async (c: Channel) => {
    setBusyId(c.id);
    try {
      const fresh = await api.newLinkCode(c.id);
      const cur = dataRef.current;
      if (cur) {
        const next = { ...cur, channels: cur.channels.map(x => (x.id === fresh.id ? fresh : x)) };
        dataRef.current = next;
        setData(next);
      }
      setCopied(false);
      setPollRound(n => n + 1);
    } catch (e) {
      toast.error(errMsg(e, 'Failed to make a new code'));
    } finally {
      setBusyId(null);
    }
  };

  const bot = data?.botUsername ?? null;
  /* v-link-at-bot — addressed to the bot by name, as for team groups. */
  const linkCommand = (c: Channel) => (c.linkCode ? `/link${bot ? `@${bot}` : ''} ${c.linkCode}` : '');

  /** quiet — the Open button copies on its way to Telegram; a failed copy
   *  there must not raise a toast while the new tab opens. */
  const copyCommand = async (c: Channel, quiet = false) => {
    const text = linkCommand(c);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      if (!quiet) toast.error('Copy failed — select the command and copy it by hand');
    }
  };

  const renderCommand = (c: Channel) => (
    <div className="flex items-center gap-2">
      <code data-itg-link className="flex-1 min-w-0 rounded-md bg-gray-50 border px-2.5 py-1.5 font-mono text-sm select-all break-all">{linkCommand(c)}</code>
      <Button type="button" variant="outline" size="sm" className="h-8 shrink-0" onClick={() => copyCommand(c)}>
        {copied ? <Check className="h-3.5 w-3.5 mr-1" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );

  /** Telegram's channel picker; the bot joins as an admin that can post
   *  (and delete a `/link` post afterwards). */
  const channelUrl = bot ? `https://t.me/${bot}?startchannel&admin=post_messages+edit_messages+delete_messages` : '';
  /** Telegram's group picker; it adds the bot and sends it the code. */
  const groupUrl = (c: Channel) =>
    bot && c.linkCode ? `https://t.me/${bot}?startgroup=${encodeURIComponent(c.linkCode)}` : '';

  /** The popup's body — v-item-telegram-wait: it reads as working from the
   *  moment it opens. v-item-telegram-open-paste: the link to paste and
   *  "Waiting for the …" come first; last, right above Cancel, one button
   *  copies the link and opens Telegram, so the user only has to paste. */
  const renderPendingSteps = (c: Channel, kind: Kind) => {
    const exp = expiryOf(c);
    const codeExpired = !isNaN(exp) && now >= exp;
    const url = kind === 'channel' ? channelUrl : groupUrl(c);
    if (codeExpired) {
      return (
        <div className="flex items-center justify-between gap-2 text-sm">
          <p className="text-xs text-red-600">This code has expired.</p>
          <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => newCode(c)} disabled={busyId === c.id}>
            {busyId === c.id && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
            New code
          </Button>
        </div>
      );
    }
    return (
      <div className="space-y-3 text-sm">
        {c.linkCode && (
          <div className="space-y-1.5">
            <p className="text-xs text-gray-600">Paste this in the {kind}:</p>
            {renderCommand(c)}
          </div>
        )}
        <div role="status" data-itg-waiting className="flex items-center justify-center gap-2 text-xs font-medium text-sky-700">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          Waiting for the {kind}…
        </div>
        {c.linkCodeExpiresAt && (
          <p className="text-center text-[11px] text-gray-500">Code expires {fmt(c.linkCodeExpiresAt)}</p>
        )}
        {url && (
          // Copies in the click itself (the page still has focus), then the
          // link's own default opens Telegram in a new tab.
          <a href={url} target="_blank" rel="noreferrer" className={ADD_BTN} data-itg-open
            onClick={() => void copyCommand(c, true)}>
            <Send className="h-4 w-4" />
            Open and paste to Telegram {kind}
          </a>
        )}
      </div>
    );
  };

  /** The popup's first step when the company has no bot yet. */
  const renderBotStep = () => {
    if (ownBot === undefined) {
      return (
        <div className="py-3 text-center text-sm text-gray-500">
          <Loader2 className="h-4 w-4 mr-2 animate-spin inline" /> Loading…
        </div>
      );
    }
    if (botIsOff) {
      return (
        <button type="button" onClick={() => void connectBot()} className={ADD_BTN} disabled={savingBot}>
          {savingBot ? <Loader2 className="h-4 w-4 animate-spin" /> : <Power className="h-4 w-4" />}
          Turn on @{ownBot!.botUsername}
        </button>
      );
    }
    return (
      <form className="space-y-3 text-sm" autoComplete="off"
        onSubmit={e => { e.preventDefault(); if (botNameOk && botTokenOk) void connectBot(); }}>
        <div className="space-y-1.5">
          <Label htmlFor="itg-bot-name">Bot username</Label>
          <Input id="itg-bot-name" value={botName} onChange={e => setBotName(e.target.value)}
            placeholder="MyShopBot" autoComplete="off" spellCheck={false} autoFocus />
          {botName.trim() && !botNameOk && (
            <p className="text-[11px] text-red-600">A bot username ends in “bot”.</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="itg-bot-token">Bot token</Label>
          <Input id="itg-bot-token" type="password" autoComplete="new-password" value={botToken}
            onChange={e => setBotToken(e.target.value)} placeholder="123456:ABC-DEF..." />
          {botToken.trim() && !botTokenOk && (
            <p className="text-[11px] text-red-600">Paste the whole token from @BotFather.</p>
          )}
        </div>
        <button type="submit" className={ADD_BTN} disabled={!botNameOk || !botTokenOk || savingBot}>
          {savingBot ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
          Connect bot
        </button>
        <a href="https://t.me/BotFather" target="_blank" rel="noreferrer"
          className="block text-center text-xs text-sky-700 hover:underline">
          Get a bot from @BotFather
        </a>
      </form>
    );
  };

  const renderLinked = (c: Channel) => {
    const isBusy = busyId === c.id;
    const fresh = justLinked === c.id;
    return (
      <div key={c.id} data-itg-chat={c.id} data-just-linked={fresh || undefined}
        className={`rounded-md border px-3 py-2.5 transition-colors duration-700 ${fresh ? 'bg-emerald-50 border-emerald-300' : ''}`}>
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm min-w-0 truncate">
            ✅ <span className="font-medium">«{c.title ?? 'Telegram chat'}»</span>
            <span className="text-[11px] text-gray-500">
              {' · '}{api.chatKindLabel(c.chatType)}
              {c.lastPostedAt ? ` · last post ${fmtDate(c.lastPostedAt)}` : c.linkedAt ? ` · since ${fmtDate(c.linkedAt)}` : ''}
            </span>
          </div>
          {canUpdate && (
            <Button variant="ghost" size="sm"
              className="h-7 px-2 text-red-700 hover:bg-red-50 hover:text-red-800 shrink-0"
              onClick={() => disconnect(c)} disabled={isBusy}>
              {isBusy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Unlink className="h-3.5 w-3.5 mr-1" />}
              Disconnect
            </Button>
          )}
        </div>
        {/* v-item-telegram-no-ask — the way back from "Don't show this again". */}
        {noAsk === c.id && (
          <div className="mt-1 text-[11px] text-gray-500">
            Posts without asking ·{' '}
            <button type="button" className="text-sky-700 hover:underline" data-itg-ask-again=""
              onClick={() => { api.setPostWithoutAsking(null); setNoAsk(null); }}>
              Ask before posting
            </button>
          </div>
        )}
      </div>
    );
  };

  const linked = (data?.channels ?? []).filter(c => c.linked);
  const linkedCount = linked.length;
  const botMissing = !!data && !data.botAvailable;
  /** Add works when a bot is there, or this person can set one up. */
  const atLimit = api.atChatLimit(data);
  const maxChats = data?.maxChats ?? 1;
  /** Add works when a bot is there, or this person can set one up — or,
   *  at the chat limit, to ask support for more. */
  const canAdd = canUpdate && (atLimit || !botMissing || canSetUpBot);
  const onAdd = (kind: Kind) =>
    atLimit ? openSupport() : botMissing ? openBotStep(kind) : void add(kind);
  const cancelling = !!pending && busyId === pending.id;
  const popupKind = dialog?.kind ?? setupKind;
  const closePopup = () => {
    if (pending) { if (!cancelling) void cancelPending(pending); }
    else if (!savingBot) setSetupKind(null);
  };

  return (
    <div className="rounded-md border p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold inline-flex items-center gap-1.5">
            <Send className="h-4 w-4 text-sky-600" />
            Item channel
          </h3>
          <p className="text-[11px] text-gray-500">Post items (photo, name, price) to Telegram</p>
        </div>
        {linkedCount > 0 && (
          <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 shrink-0">
            {linkedCount === 1 ? 'Connected' : `${linkedCount} connected`}
          </Badge>
        )}
      </div>

      {loading && !data ? (
        <div className="py-3 text-center text-sm text-gray-500">
          <Loader2 className="h-4 w-4 mr-2 animate-spin inline" /> Loading…
        </div>
      ) : linkedCount > 0 ? (
        <div className="space-y-2.5">{linked.map(renderLinked)}</div>
      ) : botMissing && !canAdd ? (
        <p className="text-xs text-gray-500">No Telegram bot yet — ask an admin.</p>
      ) : (
        <p className="text-xs text-gray-500">No channels yet — add one, then post items from the list.</p>
      )}

      {canAdd && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={linkedCount ? 'outline' : 'default'} onClick={() => onAdd('channel')}
            disabled={!!adding || !data}>
            {adding === 'channel' ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />}
            Add channel
          </Button>
          <Button size="sm" variant="outline" onClick={() => onAdd('group')} disabled={!!adding || !data}>
            {adding === 'group' ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Plus className="h-4 w-4 mr-1.5" />}
            Add group
          </Button>
        </div>
      )}

      {/* The "Add" popup: one waiting chat at a time. Closes on its own once
          the chat connects; Cancel, ✕ or Esc drop the waiting code. A click
          outside does nothing — coming back from Telegram must not lose it.
          With no bot yet it opens on the bot step first. */}
      <Dialog
        open={!!pending || !!setupKind}
        onOpenChange={open => { if (!open) closePopup(); }}
      >
        <DialogContent className="sm:max-w-md" onInteractOutside={e => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {popupKind === 'channel'
                ? <Megaphone className="h-4 w-4 text-sky-600" />
                : <Users className="h-4 w-4 text-sky-600" />}
              {popupKind === 'channel' ? 'Add a Telegram channel' : 'Add a Telegram group'}
            </DialogTitle>
            <DialogDescription className="sr-only">
              Connect a Telegram {popupKind ?? 'chat'} to post items to.
            </DialogDescription>
          </DialogHeader>
          {pending && dialog ? renderPendingSteps(pending, dialog.kind) : setupKind ? renderBotStep() : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="w-full rounded-full"
              onClick={closePopup} disabled={cancelling || savingBot}>
              {cancelling && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v-item-telegram-single-chat — at the chat limit, Add asks support. */}
      <Dialog open={supportOpen} onOpenChange={open => { if (!open && !sendingSupport) setSupportOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <LifeBuoy className="h-4 w-4 text-sky-600" />
              Contact support
            </DialogTitle>
            <DialogDescription>
              {maxChats === 1
                ? 'Your company can connect 1 Telegram chat for items.'
                : `Your company can connect ${maxChats} Telegram chats for items.`}
            </DialogDescription>
          </DialogHeader>
          <form id="itg-support" className="space-y-1.5"
            onSubmit={e => { e.preventDefault(); void sendSupport(); }}>
            <Label htmlFor="itg-support-message">Message</Label>
            <Textarea id="itg-support-message" value={supportText} rows={4} maxLength={2000}
              onChange={e => setSupportText(e.target.value)} autoFocus />
          </form>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" className="rounded-full"
              onClick={() => setSupportOpen(false)} disabled={sendingSupport}>
              Cancel
            </Button>
            <Button type="submit" form="itg-support" className="rounded-full"
              disabled={!supportText.trim() || sendingSupport} aria-busy={sendingSupport}>
              {sendingSupport ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
              Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
