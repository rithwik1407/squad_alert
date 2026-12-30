import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeftRight, BellRing, Check, KeyRound, Lock, Send, ShieldCheck, Undo2, UserMinus, UserPlus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { SQUAD_SIZE, useSquadSelection } from '@/lib/useSquad';
import { relativeDay, timeIST } from '@/lib/time';
import { mapLabel, type Availability, type Match, type Member } from '@/lib/types';
import { celebrate } from '@/lib/confetti';
import { cn } from '@/lib/utils';
import { Avatar, PageHeader, Skeleton } from '@/components/ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { FlipCountdown } from '@/components/FlipCountdown';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/Toast';
import { BorderBeam, NeonChoice, NumberTicker, ShimmerButton, SpotlightCard } from '@/components/effects';

type BadgeVariant = 'success' | 'warning' | 'destructive' | 'secondary';
const CHECK: Record<Availability | 'none', { label: string; variant: BadgeVariant; ring: string }> = {
  available: { label: "I'm in", variant: 'success', ring: 'ring-emerald-400/70' },
  maybe: { label: 'Maybe', variant: 'warning', ring: 'ring-amber-400/70' },
  unavailable: { label: 'Out', variant: 'destructive', ring: 'ring-red-400/70' },
  none: { label: 'No reply', variant: 'secondary', ring: 'ring-white/15' },
};

/** How the alert reaches this player, in the order the server tries: WhatsApp, then push, then Telegram. */
function channelOf(p: Member) {
  if (p.whatsappLinked) return 'WhatsApp';
  if (p.pushEnabled) return 'Push';
  if (p.telegramLinked) return 'Telegram';
  return 'No alerts set up';
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The squad for the next match on one screen: the match with a live countdown and the alert status,
 * the 4 playing with their check-ins, and the bench. The captain swaps players (with undo) and confirms
 * here; after the alert goes out a swap becomes an emergency sub that alerts only the player coming in.
 */
export default function SquadPage() {
  const { team, user, isCaptain } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['matches', 'upcoming'], queryFn: () => api.matches('upcoming').then((r) => r.matches), refetchInterval: 20_000 });
  const upcoming = useMemo(() => (q.data ?? []).filter((x) => x.status !== 'cancelled' && x.status !== 'done'), [q.data]);
  const m: Match | undefined = upcoming.find((x) => x.id === params.get('match')) ?? upcoming[0];

  const members = useMemo(() => team?.members ?? [], [team]);
  const byId = useMemo(() => new Map(members.map((p) => [p.id, p])), [members]);
  const captainId = team?.captain?.id ?? null;
  const saved = m?.squad?.selectedIds ?? [];
  const sel = useSquadSelection(m?.squad?.selectedIds, `${m?.id}:${m?.squad?.updatedAt}`);
  const [last, setLast] = useState<{ text: string; prev: string[] } | null>(null);
  const [busy, setBusy] = useState<'confirm' | 'draft' | 'send' | 'sub' | 'checkin' | 'join' | null>(null);
  const [pendingSub, setPendingSub] = useState<{ outId: string; inId: string } | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [openSwap, setOpenSwap] = useState<string | null>(null);

  // The undo bar hides on its own after a while, and whenever the match changes.
  useEffect(() => {
    if (!last) return;
    const t = setTimeout(() => setLast(null), 10_000);
    return () => clearTimeout(t);
  }, [last]);
  useEffect(() => setLast(null), [m?.id]);

  if (q.isLoading) {
    return <div className="space-y-4"><Skeleton className="h-12 w-48" /><Skeleton className="h-72" /><Skeleton className="h-20" /><Skeleton className="h-20" /></div>;
  }
  if (!m) {
    return (
      <div>
        <PageHeader eyebrow={team?.name} title="Squad" />
        <EmptyState title="No match coming up" text="The squad shows here once a match is scheduled."
          action={isCaptain ? <Button asChild><Link to="/matches/new">Add a match</Link></Button> : undefined} />
      </div>
    );
  }

  const match = m;
  const locked = Boolean(match.locked);
  const confirmed = Boolean(match.squad?.confirmed);
  const canEdit = isCaptain && !locked && match.status === 'scheduled';
  // Players only see a lineup once the captain confirms it; the captain sees the draft as it changes.
  const playingIds = canEdit ? sel.selected : isCaptain || confirmed ? saved : [];
  const playing = playingIds.map((id) => byId.get(id)).filter((p): p is Member => Boolean(p));
  const bench = members.filter((p) => !playingIds.includes(p.id));
  const dirty = canEdit && !sameSet(sel.selected, saved);
  const joiningCount = playing.filter((p) => match.joining.includes(p.id)).length;
  const checkedIn = playing.filter((p) => match.availability[p.id] === 'available').length;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['matches'] });
    qc.invalidateQueries({ queryKey: ['match', match.id] });
  };

  function swap(outId: string, inId: string) {
    const prev = sel.selected;
    if (locked) {
      setPendingSub({ outId, inId });
      return;
    }
    sel.setSelected(prev.map((id) => (id === outId ? inId : id)));
    setLast({ text: `${byId.get(inId)?.ign ?? 'Player'} is in for ${byId.get(outId)?.ign ?? 'player'}.`, prev });
  }
  function bench1(outId: string) {
    const prev = sel.selected;
    sel.setSelected(prev.filter((id) => id !== outId));
    setLast({ text: `${byId.get(outId)?.ign ?? 'Player'} moved to the bench.`, prev });
  }
  function add(inId: string) {
    const prev = sel.selected;
    if (!sel.toggle(inId)) return toast.error(`The squad is full (${SQUAD_SIZE}/${SQUAD_SIZE}). Swap someone out instead.`);
    setLast({ text: `${byId.get(inId)?.ign ?? 'Player'} added to the squad.`, prev });
  }

  async function save(confirm: boolean) {
    setBusy(confirm ? 'confirm' : 'draft');
    try {
      await api.saveSquad(match.id, sel.selected, confirm);
      setLast(null);
      refresh();
      if (confirm) {
        celebrate();
        toast.success(`Squad confirmed. ${sel.selected.length} player${sel.selected.length === 1 ? '' : 's'} get the alert at ${timeIST(match.notifyAt)}.`);
      } else toast.info('Draft saved');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }
  async function runSub() {
    if (!pendingSub) return;
    setBusy('sub');
    try {
      await api.substitute(match.id, pendingSub.outId, pendingSub.inId);
      toast.success(`${byId.get(pendingSub.inId)?.ign ?? 'The sub'} is in. Alerting them now.`);
      setPendingSub(null);
      refresh();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }
  async function sendNow() {
    setBusy('send');
    try {
      await api.sendNow(match.id);
      toast.success('Sending to the squad now');
      setConfirmSend(false);
      setTimeout(refresh, 2500);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }
  async function checkIn(v: Availability) {
    setBusy('checkin');
    try {
      await api.setAvailability(match.id, v);
      refresh();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }
  async function join() {
    setBusy('join');
    try {
      await api.joining(match.id);
      toast.success('Captain notified: you are joining');
      refresh();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  }

  const alert = locked
    ? { tone: 'text-emerald-300', title: `Alert sent${match.notifiedAt ? ` at ${timeIST(match.notifiedAt)}` : ''}`,
        sub: `${joiningCount} of ${playing.length} tapped I'm joining. The bench got nothing.` }
    : confirmed
      ? { tone: 'text-ember-300', title: `Alert goes out at ${timeIST(match.notifyAt)}`,
          sub: `Only the ${playing.length} playing get it: WhatsApp first, then push, then Telegram.` }
      : { tone: 'text-amber-300', title: isCaptain ? `Pick the squad before ${timeIST(match.notifyAt)}` : 'The squad is not picked yet',
          sub: isCaptain ? 'Nobody gets an alert until you confirm the squad.' : 'Check in below so the captain knows if you can play.' };

  const subOut = pendingSub ? byId.get(pendingSub.outId) : null;
  const subIn = pendingSub ? byId.get(pendingSub.inId) : null;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader eyebrow={team?.name} title="Squad" action={locked ? <Badge variant="secondary"><Lock aria-hidden />Locked</Badge> : undefined}>
        {playing.length} of {members.length} picked{locked ? ' · locked' : ''}
      </PageHeader>

      {upcoming.length > 1 && (
        <nav aria-label="Upcoming matches" className="no-scrollbar -mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
          {upcoming.slice(0, 6).map((x) => {
            const on = x.id === match.id;
            return (
              <button key={x.id} type="button" aria-current={on ? 'true' : undefined}
                onClick={() => setParams(x.id === upcoming[0].id ? {} : { match: x.id }, { replace: true })}
                className={cn('min-h-[44px] shrink-0 rounded-xl px-3 py-1.5 text-left ring-1 transition-colors',
                  on ? 'bg-ember-500/15 text-white ring-ember-400/50' : 'bg-white/[0.03] text-zinc-400 ring-white/10 hover:text-zinc-100')}>
                <span className="block font-display text-sm font-bold uppercase tracking-wide">{x.title}</span>
                <span className="block text-xs text-zinc-500">{relativeDay(x.startAt)} · {timeIST(x.startAt)}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Next match: spotlight card with a running border beam. */}
      <SpotlightCard className="glass rounded-2xl p-4 sm:p-5">
        <BorderBeam duration={7} />
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.2em] text-ember-400">
            <span className="relative h-2 w-2" aria-hidden>
              <span className="absolute inset-0 animate-live-ping rounded-full bg-ember-400" />
              <span className="absolute inset-0 rounded-full bg-ember-400" />
            </span>
            {match.id === upcoming[0].id ? 'Next match' : 'Match'}
          </span>
          <span className="truncate font-mono text-xs text-zinc-400">{match.title}{match.slot ? ` · Slot ${match.slot}` : ''}</span>
        </div>
        <h2 className="mt-3 font-display text-3xl font-bold leading-tight text-white">{mapLabel(match.map)} · {timeIST(match.startAt)}</h2>
        <p className="mt-1 text-sm text-zinc-400">
          {relativeDay(match.startAt)} · {match.type === 'scrim' ? 'Scrim' : match.tournamentName || 'Tournament'}{match.drop ? ` · Drop at ${match.drop}` : ''}
        </p>

        <p className="mt-4 text-xs text-zinc-400">Starts in</p>
        <FlipCountdown target={match.startAt} onZero={refresh} className="-ml-2 mt-1" />

        <div className="mt-4 flex items-start gap-3 rounded-xl bg-ink-850 p-3">
          <BellRing className={cn('mt-0.5 h-5 w-5 shrink-0', alert.tone)} aria-hidden />
          <div className="min-w-0">
            <p className={cn('text-sm font-semibold', alert.tone)}>{alert.title}</p>
            <p className="text-sm text-zinc-400">{alert.sub}</p>
            {isCaptain && match.notifications && match.notifications.failed > 0 && (
              <Link to={`/matches/${match.id}`} className="mt-1 inline-block text-sm text-ember-300 underline">
                {match.notifications.failed} alert{match.notifications.failed === 1 ? '' : 's'} didn't go through. Open the match to resend.
              </Link>
            )}
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
          <div className="min-w-0">
            <p className="text-xs text-zinc-400">Room ID / Pass</p>
            <p className="truncate font-mono text-[15px] tracking-wider text-white">
              {locked && match.roomId ? `${match.roomId} / ${match.roomPassword || '-'}` : '••••••• / •••••'}
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-zinc-400">
            {locked && match.roomId ? <><KeyRound className="h-3.5 w-3.5" aria-hidden />Shared</>
              : locked ? (isCaptain ? <Link className="text-ember-300 underline" to={`/matches/${match.id}/edit`}>Add room details</Link> : 'Not shared with you')
                : <><Lock className="h-3.5 w-3.5" aria-hidden />Unlocks with the alert</>}
          </span>
        </div>
      </SpotlightCard>

      {/* My check-in (players). */}
      {!isCaptain && user && (
        <section className="glass mt-4 rounded-2xl p-4" aria-label="Your check-in">
          {locked ? (
            match.inSquad ? (
              match.myJoining
                ? <p className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-300"><Check className="h-4 w-4" aria-hidden />The captain knows you're joining.</p>
                : <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-zinc-300">You're playing. Let the captain know you're on your way.</p>
                    <ShimmerButton onClick={join} loading={busy === 'join'}><Check aria-hidden />I'm joining</ShimmerButton>
                  </div>
            ) : <p className="text-sm text-zinc-400">You're on the bench this time. Stay ready in case the captain needs a sub.</p>
          ) : (
            <>
              <p className="hud-label mb-3">Your check-in</p>
              <NeonChoice name="checkin" label="Can you play this match?" value={match.myAvailability} disabled={busy === 'checkin'}
                onChange={checkIn}
                options={[{ value: 'available', label: "I'm in", tone: 'mint' }, { value: 'maybe', label: 'Maybe', tone: 'amber' }, { value: 'unavailable', label: 'Out', tone: 'danger' }]} />
            </>
          )}
        </section>
      )}

      {/* Playing */}
      <div className="mb-3 mt-6 flex items-baseline justify-between">
        <h2 className="font-display text-xl font-bold uppercase tracking-wide text-white">Playing</h2>
        <span className="text-sm text-zinc-400" aria-live="polite">
          {locked
            ? <><NumberTicker value={joiningCount} className="font-mono font-bold text-white" /> of {playing.length} joining</>
            : <><NumberTicker value={checkedIn} className="font-mono font-bold text-white" /> of {playing.length} checked in</>}
        </span>
      </div>

      {playing.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/15 p-4 text-sm text-zinc-400">
          {isCaptain ? `Nobody picked yet. Add up to ${SQUAD_SIZE} players from the bench below.` : 'The captain has not confirmed the squad yet.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          <AnimatePresence initial={false}>
            {playing.map((p) => (
              <motion.li key={p.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -16 }}
                transition={{ type: 'spring', stiffness: 420, damping: 34 }}>
                <PlayerRow p={p} captain={p.id === captainId} avail={match.availability[p.id]} note={match.availabilityNotes[p.id]}
                  joining={locked ? match.joining.includes(p.id) : null}
                  action={(canEdit || (isCaptain && locked)) && (bench.length > 0 || canEdit) ? (
                    !locked && bench.length === 1 ? (
                      <IconAction label={`Swap ${p.ign} with ${bench[0].ign}`} onClick={() => swap(p.id, bench[0].id)} />
                    ) : (
                      <Popover open={openSwap === p.id} onOpenChange={(o) => setOpenSwap(o ? p.id : null)}>
                        <PopoverTrigger asChild>
                          <button type="button" aria-label={locked ? `Emergency sub for ${p.ign}` : `Swap ${p.ign}`} className={ICON_BTN}>
                            <ArrowLeftRight className="h-[18px] w-[18px]" aria-hidden />
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-64 p-2">
                          <p className="px-2 pb-2 pt-1 text-xs text-zinc-400">{locked ? `Bring in for ${p.ign}. Only they get alerted.` : `Bring in for ${p.ign}`}</p>
                          {bench.map((b) => (
                            <button key={b.id} type="button" onClick={() => { setOpenSwap(null); swap(p.id, b.id); }}
                              className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-2 text-left text-sm text-zinc-100 hover:bg-white/[0.06]">
                              <Avatar name={b.ign} src={b.avatar} size={28} />
                              <span className="min-w-0 flex-1 truncate">{b.ign}</span>
                              <Badge variant={CHECK[match.availability[b.id] ?? 'none'].variant}>{CHECK[match.availability[b.id] ?? 'none'].label}</Badge>
                            </button>
                          ))}
                          {!locked && (
                            <button type="button" onClick={() => { setOpenSwap(null); bench1(p.id); }}
                              className="mt-1 flex min-h-[44px] w-full items-center gap-3 rounded-lg px-2 text-left text-sm text-zinc-300 hover:bg-white/[0.06]">
                              <UserMinus className="h-4 w-4" aria-hidden />Move to the bench
                            </button>
                          )}
                        </PopoverContent>
                      </Popover>
                    )
                  ) : undefined} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      {/* Bench */}
      {bench.length > 0 && (
        <section className="mt-4 rounded-2xl border border-dashed border-white/[0.18] p-3.5" aria-label="Bench">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-display text-xs font-bold uppercase tracking-[0.2em] text-zinc-400">{playing.length ? 'Bench' : 'Team'}</span>
            <span className="text-xs text-zinc-400">Gets no alert</span>
          </div>
          <ul className="flex flex-col gap-2.5">
            {bench.map((p) => (
              <li key={p.id}>
                <PlayerRow p={p} captain={p.id === captainId} avail={match.availability[p.id]} note={match.availabilityNotes[p.id]} joining={null} dim
                  action={canEdit && !sel.full ? (
                    <button type="button" aria-label={`Add ${p.ign} to the squad`} onClick={() => add(p.id)} className={ICON_BTN}>
                      <UserPlus className="h-[18px] w-[18px]" aria-hidden />
                    </button>
                  ) : undefined} />
              </li>
            ))}
          </ul>
          <p className="mt-2.5 text-sm text-zinc-400">
            {locked ? 'The squad is locked. An emergency swap alerts only the player coming in.'
              : canEdit ? (sel.full ? 'Tap the swap button on a player to bring someone in.' : `Tap + to add a player. You can play with ${SQUAD_SIZE} or fewer.`)
                : 'The captain picks who plays.'}
          </p>
        </section>
      )}

      <AnimatePresence>
        {last && (
          <motion.div role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
            className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-ink-800 px-3 py-1.5">
            <span className="text-sm text-zinc-100">{last.text}</span>
            <Button variant="link" className="min-h-[44px]" onClick={() => { sel.setSelected(last.prev); setLast(null); }}>
              <Undo2 aria-hidden />Undo
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Captain actions */}
      {isCaptain && (
        <div className="sticky bottom-24 z-20 mt-5 lg:bottom-6">
          <div className="glass flex flex-col gap-2.5 rounded-2xl bg-ink-900/95 p-3 sm:flex-row sm:items-center">
            {canEdit ? (
              <>
                <ShimmerButton className="flex-1" onClick={() => save(true)} loading={busy === 'confirm'}
                  done={confirmed && !dirty} disabled={!sel.ready || (confirmed && !dirty)}>
                  <ShieldCheck aria-hidden />{confirmed && !dirty ? 'Squad confirmed' : 'Confirm squad'}
                </ShimmerButton>
                {dirty && <Button variant="secondary" size="lg" className="rounded-xl" onClick={() => save(false)} loading={busy === 'draft'} disabled={!sel.ready}>Save draft</Button>}
                {confirmed && !dirty && (
                  <Button variant="secondary" size="lg" className="rounded-xl" onClick={() => setConfirmSend(true)}><Send aria-hidden />Send alert now</Button>
                )}
              </>
            ) : locked ? (
              <p className="flex-1 text-sm text-zinc-300">The alert went out and the squad is locked. Use the swap button for an emergency sub.</p>
            ) : (
              <p className="flex-1 text-sm text-zinc-300">This match is {match.status}, so the squad can't change here.</p>
            )}
            <Button variant="ghost" asChild className="min-h-[44px]"><Link to={`/matches/${match.id}`}>Match details</Link></Button>
          </div>
        </div>
      )}

      <Dialog open={Boolean(pendingSub)} onOpenChange={(o) => { if (!o) setPendingSub(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Bring {subIn?.ign} in for {subOut?.ign}?</DialogTitle>
            <DialogDescription>The squad is locked, so this is an emergency sub. {subIn?.ign} gets the alert with the room details right away. {subOut?.ign} moves to the bench.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 flex gap-2">
            <Button variant="ghost" onClick={() => setPendingSub(null)}>Cancel</Button>
            <Button onClick={runSub} loading={busy === 'sub'}>Swap and alert</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmSend} onOpenChange={setConfirmSend}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send the alert now?</DialogTitle>
            <DialogDescription>
              The {playing.length} playing get it now instead of at {timeIST(match.notifyAt)}, and the squad locks. After that, changes are emergency subs.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 flex gap-2">
            <Button variant="ghost" onClick={() => setConfirmSend(false)}>Cancel</Button>
            <Button onClick={sendNow} loading={busy === 'send'}><Send aria-hidden />Send now</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const ICON_BTN = 'grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 bg-ink-800 text-zinc-100 transition-colors hover:border-ember-400/50 hover:text-ember-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ember-400';

function IconAction({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={ICON_BTN}>
      <ArrowLeftRight className="h-[18px] w-[18px]" aria-hidden />
    </button>
  );
}

function PlayerRow({ p, captain, avail, note, joining, action, dim }: {
  p: Member; captain: boolean; avail?: Availability; note?: string; joining: boolean | null; action?: ReactNode; dim?: boolean;
}) {
  const c = CHECK[avail ?? 'none'];
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl border border-white/[0.07] p-3', dim ? 'bg-transparent' : 'bg-ink-900')}>
      <span className={cn('shrink-0 rounded-[14px] p-[2px] ring-2', joining ? 'ring-emerald-400' : c.ring)}>
        <Avatar name={p.ign} src={p.avatar} size={40} dim={dim} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[15px] font-semibold text-white">{p.ign}</span>
          {captain && <Badge>Captain</Badge>}
          <span className="truncate text-xs text-zinc-400">{channelOf(p)}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <Badge variant={c.variant}>{c.label}</Badge>
          {joining !== null && <Badge variant={joining ? 'success' : 'secondary'}>{joining ? 'Joining' : 'Not joined yet'}</Badge>}
          {note && <span className="truncate text-xs text-zinc-400">"{note}"</span>}
        </div>
      </div>
      {action}
    </div>
  );
}
