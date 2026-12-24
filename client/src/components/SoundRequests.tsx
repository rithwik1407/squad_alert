import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, VolumeX, X } from 'lucide-react';
import { api } from '@/lib/api';
import { ago } from '@/lib/time';
import { useAuth } from '@/context/AuthContext';
import { Avatar } from './ui';
import { useToast } from './Toast';

const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

/** Admin's Home: players asking to turn the app sounds off, with Approve / Deny. Hidden when there are none. */
export function SoundRequestsCard() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['sound-requests'], queryFn: () => api.soundRequests().then((r) => r.requests), enabled: Boolean(user?.isAdmin) });
  const list = q.data ?? [];
  if (!user?.isAdmin || list.length === 0) return null;

  const answer = async (id: string, ign: string, approve: boolean) => {
    setBusy(id);
    try {
      await api.answerSoundRequest(id, approve);
      toast.success(approve ? `Sounds off for ${short(ign)}` : `Kept sounds on for ${short(ign)}`);
      await qc.invalidateQueries({ queryKey: ['sound-requests'] });
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  };

  return (
    <section aria-labelledby="soundreq-h" className="glass gborder p-4 sm:p-5">
      <h2 id="soundreq-h" className="mb-3 flex items-center gap-2 text-xl font-bold uppercase text-white">
        <VolumeX className="h-5 w-5 text-amber-300" aria-hidden />Sound off requests
        <span className="ml-1 rounded-md bg-amber-400/15 px-1.5 font-mono text-sm text-amber-300">{list.length}</span>
      </h2>
      <ul className="space-y-2">
        <AnimatePresence initial={false}>
          {list.map((r) => (
            <motion.li key={r.userId} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }}
              className="flex items-center gap-3 rounded-xl border border-white/[0.07] bg-black/30 p-2.5">
              <Avatar name={r.ign} src={r.avatar} size={40} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-base font-bold uppercase text-white">{short(r.ign)}</p>
                <p className="text-xs text-zinc-400">wants to turn off the app sounds · {ago(r.requestedAt)}</p>
              </div>
              <button type="button" disabled={busy === r.userId} onClick={() => void answer(r.userId, r.ign, false)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-white/10 text-zinc-300 hover:bg-white/5 disabled:opacity-50" aria-label={`Deny ${short(r.ign)}`}>
                <X className="h-4 w-4" aria-hidden />
              </button>
              <button type="button" disabled={busy === r.userId} onClick={() => void answer(r.userId, r.ign, true)}
                className="btn-primary h-11 shrink-0 px-4" aria-label={`Approve ${short(r.ign)}`}>
                <Check className="h-4 w-4" aria-hidden />Approve
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </section>
  );
}
