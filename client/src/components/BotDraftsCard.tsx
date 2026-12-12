import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, Send, X } from 'lucide-react';
import { api } from '@/lib/api';
import { ago } from '@/lib/time';
import { item } from '@/lib/motion';
import type { BotDraft } from '@/lib/types';

const dayLabel = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' })
  .format(new Date(`${iso}T12:00:00+05:30`));

const from = (d: BotDraft) => (d.channel === 'whatsapp' ? 'WhatsApp' : 'Telegram');

/**
 * Admin's Home: schedule photos sent to the Telegram bot or WhatsApp. One still waiting for details opens in the
 * bulk form (same as uploading the image here); one already scheduled from the chat opens its matches.
 */
export function BotDraftsCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['matches', 'bot-drafts'], queryFn: () => api.botDrafts().then((r) => r.drafts), refetchInterval: 30_000 });
  const drafts = q.data ?? [];
  if (!drafts.length) return null;

  async function dismiss(id: string) {
    qc.setQueryData<BotDraft[]>(['matches', 'bot-drafts'], (old) => (old ?? []).filter((d) => d.id !== id));
    await api.dismissBotDraft(id).catch(() => undefined);
  }

  return (
    <motion.div variants={item} className="space-y-2">
      <AnimatePresence initial={false}>
        {drafts.map((d) => {
          const waiting = d.step === 'review' || d.step === 'squad';
          const to = waiting ? `/matches/bulk?draft=${d.id}` : d.firstMatchId ? `/matches/${d.firstMatchId}` : '/matches';
          return (
            <motion.div key={d.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}
              className="flex items-center gap-2 rounded-xl bg-sky-500/10 p-3 text-sm ring-1 ring-sky-400/25">
              <Send className="h-4 w-4 shrink-0 text-sky-300" aria-hidden />
              <Link to={to} className="group flex min-w-0 flex-1 items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block truncate text-sky-50">
                    {waiting
                      ? <>Schedule from {from(d)}: <b>{d.name}</b> · {d.matchCount} match{d.matchCount === 1 ? '' : 'es'}</>
                      : <>Scheduled from {from(d)}: <b>{d.createdCount}</b> match{d.createdCount === 1 ? '' : 'es'} · <b>{d.name}</b></>}
                  </span>
                  <span className="block truncate text-xs text-sky-200/70">
                    {dayLabel(d.date)} · {waiting ? (d.step === 'squad' ? 'picking the squad in the chat' : 'waiting for details') : d.squadPicked ? 'squad picked' : 'squad not picked yet'} · {ago(d.createdAt)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-0.5 font-semibold text-sky-300 transition-transform group-hover:translate-x-0.5">
                  {waiting ? 'Finish here' : 'View'}<ChevronRight className="h-4 w-4" aria-hidden />
                </span>
              </Link>
              {!waiting && (
                <button type="button" aria-label="Dismiss" className="rounded p-1 text-sky-200/60 hover:text-white" onClick={() => void dismiss(d.id)}>
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </motion.div>
  );
}
