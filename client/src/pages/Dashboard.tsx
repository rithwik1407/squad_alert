import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, CalendarPlus, Check, ChevronRight, Inbox, Send, Swords, Target, Trophy } from 'lucide-react';
import { useInbox } from '@/lib/useInbox';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { isTodayIST, timeIST, ago } from '@/lib/time';
import { item, spring } from '@/lib/motion';
import { PickChip } from '@/components/PickChip';
import { useSquadSelection, SQUAD_SIZE } from '@/lib/useSquad';
import { useJoinRequests } from '@/lib/useJoinRequests';
import { celebrate } from '@/lib/confetti';
import type { Match, Member } from '@/lib/types';
import { Avatar, Button, Card, Skeleton, cx } from '@/components/ui';
import { StatTile } from '@/components/StatsCharts';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/Toast';
import { CheckinBoard } from '@/components/CheckinBoard';
import { WHATSAPP_ENABLED } from '@/lib/features';
import { PlayClassicCard, useHasLiveInvite } from '@/components/ClassicInvite';
import { DayAvailabilityCard, useAnsweredToday, useAvailGuard } from '@/components/DayAvailability';
import { GreetingBar, MatchRail, NextDrop, TeamReadiness } from '@/components/lobby';
import { CrestBanner } from '@/components/CrestBanner';
import { SoundRequestsCard } from '@/components/SoundRequests';
import { TdmCard, TdmPaymentsCard } from '@/components/Tdm';
import { ChallengeHomeCard } from '@/components/Challenges';
import { BotDraftsCard } from '@/components/BotDraftsCard';

export default function Dashboard() {
  const { isCaptain } = useAuth();
  return isCaptain ? <CaptainDashboard /> : <PlayerDashboard />;
}

function useUpcoming() {
  return useQuery({ queryKey: ['matches', 'upcoming'], queryFn: () => api.matches('upcoming').then((r) => r.matches), refetchInterval: 20_000 });
}

function HeroActions({ m, captain }: { m: Match; captain?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  if (!captain) {
    return (
      <>
        <JoinButton m={m} inline />
        <Link to={`/matches/${m.id}`} className="btn-ghost">Details<ChevronRight className="h-4 w-4" aria-hidden /></Link>
      </>
    );
  }
  return (
    <>
      {!m.locked && <Link to={`/matches/${m.id}/squad`} className="btn-primary"><Swords className="h-4 w-4" aria-hidden />{m.squad?.confirmed ? 'Change squad' : 'Pick squad'}</Link>}
      {m.squad?.confirmed && !m.locked && (
        <Button variant="ghost" icon={<Send className="h-4 w-4" />} onClick={async () => {
          try { await api.sendNow(m.id); toast.success('Sending to the squad now'); setTimeout(() => qc.invalidateQueries({ queryKey: ['matches'] }), 2500); }
          catch (e) { toast.error(e); }
        }}>Send now</Button>
      )}
      <Link to={`/matches/${m.id}`} className="btn-ghost">Details<ChevronRight className="h-4 w-4" aria-hidden /></Link>
    </>
  );
}

function PlayerStatus({ m }: { m: Match }) {
  const tone = m.inSquad ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200' : 'border-white/10 bg-white/[0.04] text-zinc-300';
  const text = m.inSquad ? (m.myJoining ? "You're in and the captain knows you're joining" : "You're in the squad for this one")
    : m.squad?.confirmed ? 'Not picked this time. Stay ready as a sub.' : 'Squad not picked yet. Check in so the captain knows.';
  return <p className={cx('mb-4 rounded-xl border px-3.5 py-2.5 text-sm font-medium', tone)}>{text}</p>;
}

function CaptainDashboard() {
  const { team, user } = useAuth();
  const qc = useQueryClient();
  const { requests } = useJoinRequests();
  const q = useUpcoming();
  const matches = (q.data ?? []).filter((m) => m.status !== 'cancelled');
  const next = matches[0];
  const today = matches.filter((m) => isTodayIST(m.startAt) && m.id !== next?.id);
  const later = matches.filter((m) => !isTodayIST(m.startAt) && m.id !== next?.id);
  const members = team?.members ?? [];

  return (
    <div>
      <CrestBanner team={team?.name} />
      <GreetingBar name={user?.ign ?? 'Admin'} avatar={user?.avatar} action={
        <Link to="/matches/new" className="btn-primary hidden sm:inline-flex"><CalendarPlus className="h-4 w-4" aria-hidden />Schedule</Link>
      } />
      <div className="space-y-7">
        <BotDraftsCard />
        <SoundRequestsCard />
        <TdmPaymentsCard />
        {requests.length > 0 && (
          <Link to="/team" className="group flex items-center justify-between gap-3 rounded-2xl bg-ember-500/10 p-3.5 text-sm ring-1 ring-ember-400/30 hover:bg-ember-500/15">
            <span className="flex items-center gap-2 text-ember-100">
              <span className="relative flex h-2 w-2" aria-hidden><span className="absolute inset-0 animate-ping rounded-full bg-ember-400/60" /><span className="relative h-2 w-2 rounded-full bg-ember-400" /></span>
              <span><span className="font-bold">{requests.length}</span> new {requests.length === 1 ? 'player is' : 'players are'} waiting for approval</span>
            </span>
            <span className="font-semibold text-ember-300 transition-transform group-hover:translate-x-0.5">Review</span>
          </Link>
        )}
        {q.isLoading ? <Skeleton className="h-[26rem] rounded-[1.4rem]" /> : next ? (
          <NextDrop m={next} members={members} onZero={() => qc.invalidateQueries({ queryKey: ['matches'] })}>
            <HeroActions m={next} captain />
          </NextDrop>
        ) : (
          <Card><EmptyState title="No matches lined up" text="Schedule a scrim and SquadSync pings your squad right before it starts."
            action={<Link to="/matches/new" className="btn-primary">Schedule a match</Link>} /></Card>
        )}

        {next && !next.locked && team && <QuickPicker m={next} members={members} />}

        <DayAvailabilityCard canAnswer={false} />
        <TdmCard />

        <MatchRail title="Tonight" matches={today} empty="Nothing else today. Rest those thumbs."
          action={<Link to="/matches" className="text-xs font-semibold text-ember-400 hover:text-ember-300">All matches</Link>} />
        {later.length > 0 && <MatchRail title="Coming up" matches={later.slice(0, 8)} empty="" />}

        <TeamReadiness members={members} />
        <Link to="/matches/new" className="btn-primary w-full justify-center sm:hidden"><CalendarPlus className="h-4 w-4" aria-hidden />Schedule a match</Link>
      </div>
    </div>
  );
}

export function RosterCard({ p }: { p: Member }) {
  return (
    <motion.li variants={item} whileHover={{ x: 3 }} transition={spring} className="glass flex items-center gap-3 p-3">
      <Avatar name={p.ign} src={p.avatar} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-white">{p.ign}</p>
        <p className="font-mono text-xs text-zinc-500">UID {p.bgmiId || '-'}</p>
      </div>
      <div className="flex gap-1" aria-label="Notification channels">
        {WHATSAPP_ENABLED && <span title={p.whatsappLinked ? 'WhatsApp on' : 'No WhatsApp number'} className={cx('grid h-7 w-7 place-items-center rounded-lg text-[10px] font-bold', p.whatsappLinked ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/5 text-zinc-600')}>
          WA<span className="sr-only">{p.whatsappLinked ? ' enabled' : ' not set'}</span>
        </span>}
        <span title={p.pushEnabled ? 'Push on' : 'Push off'} className={cx('grid h-7 w-7 place-items-center rounded-lg', p.pushEnabled ? 'bg-emerald-400/10 text-emerald-300' : 'bg-white/5 text-zinc-600')}>
          <BellRing className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">{p.pushEnabled ? 'Push enabled' : 'Push not enabled'}</span>
        </span>
        <span title={p.telegramLinked ? 'Telegram linked' : 'Telegram not linked'} className={cx('grid h-7 w-7 place-items-center rounded-lg text-[11px] font-bold', p.telegramLinked ? 'bg-sky-400/10 text-sky-300' : 'bg-white/5 text-zinc-600')}>
          TG<span className="sr-only">{p.telegramLinked ? ' linked' : ' not linked'}</span>
        </span>
      </div>
    </motion.li>
  );
}

function QuickPicker({ m, members }: { m: Match; members: Member[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const sel = useSquadSelection(m.squad?.selectedIds, `${m.id}:${m.squad?.updatedAt}`);
  const availGuard = useAvailGuard(m.startAt);
  const dirty = useMemo(() => JSON.stringify([...sel.selected].sort()) !== JSON.stringify([...(m.squad?.selectedIds ?? [])].sort()), [sel.selected, m.squad]);

  async function confirm() {
    try {
      await api.saveSquad(m.id, sel.selected, true);
      celebrate();
      toast.success(`Squad locked in. Ping goes out at ${timeIST(m.notifyAt)}.`);
      qc.invalidateQueries({ queryKey: ['matches'] });
    } catch (e) { toast.error(e); }
  }

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold text-white">Quick squad · {m.title}</h2>
        <span className="text-xs text-zinc-400">{sel.selected.length}/{SQUAD_SIZE} picked {m.squad?.confirmed && !dirty && <Check className="inline h-3.5 w-3.5 text-emerald-400" aria-label="confirmed" />}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {members.map((p) => {
          const idx = sel.selected.indexOf(p.id);
          const on = idx >= 0;
          const benched = sel.full && !on;
          return (
            <PickChip key={p.id} p={p} on={on} benched={benched} slot={on ? idx + 1 : undefined}
              dayOff={availGuard.byUser.get(p.id)?.choice === 'off'}
              onToggle={() => { const ok = availGuard.guard(p.id, on, () => sel.toggle(p.id)); if (!ok) toast.error('Only 4 can play. Unpick someone first.'); return ok; }} />
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={confirm} disabled={!sel.ready || (!dirty && m.squad?.confirmed)}>Confirm squad</Button>
        <p className="text-xs text-zinc-400">Notification at <span className="font-semibold text-ember-300">{timeIST(m.notifyAt)}</span> to these {sel.selected.length || SQUAD_SIZE} only.</p>
      </div>
    </Card>
  );
}

function PlayerDashboard() {
  const { user, team } = useAuth();
  const qc = useQueryClient();
  const q = useUpcoming();
  const inboxQ = useInbox();
  const inbox = { isLoading: inboxQ.isLoading, data: inboxQ.data?.items };
  const stats = useQuery({ queryKey: ['mystats'], queryFn: api.myStats });
  // A live classic invite jumps to the top of Home until it runs out.
  const invitesLive = useHasLiveInvite();
  const answeredToday = useAnsweredToday();
  const matches = (q.data ?? []).filter((m) => m.status !== 'cancelled');
  // Hero: the next match I'm playing in, otherwise the team's next match.
  const next = matches.find((m) => m.inSquad) ?? matches[0];
  const others = matches.filter((m) => m.id !== next?.id);

  return (
    <div>
      <CrestBanner team={team?.name} />
      <GreetingBar name={user?.ign ?? ''} avatar={user?.avatar} />
      <div className="flex flex-col gap-7">
        <TdmPaymentsCard />
        {!user?.pushEnabled && !user?.telegramLinked && !(WHATSAPP_ENABLED && user?.whatsappLinked) && (
          <Link to="/settings" className="group flex items-center gap-3 rounded-2xl border border-ember-400/30 bg-ember-500/10 p-3.5 text-sm text-ember-100">
            <BellRing className="h-4 w-4 shrink-0 text-ember-400" aria-hidden />
            <span className="flex-1">Turn on alerts so you never miss the lobby.</span>
            <span className="font-semibold text-ember-300 transition-transform group-hover:translate-x-0.5">Enable</span>
          </Link>
        )}
        {/* Classic invites sit up here only when no scrims are scheduled (a live invite jumps to the top); with scrims they go to the bottom. */}
        {!matches.length && <motion.div layout className={invitesLive ? 'order-first' : undefined}><PlayClassicCard /></motion.div>}
        {/* Daily scrim availability: right at the top until today is answered, then below the stats. */}
        {!answeredToday && <DayAvailabilityCard />}
        <TdmCard />

        {q.isLoading ? <Skeleton className="h-[26rem] rounded-[1.4rem]" /> : next ? (
          <NextDrop m={next} members={team?.members ?? []} onZero={() => qc.invalidateQueries({ queryKey: ['matches'] })}>
            <div className="w-full"><PlayerStatus m={next} /><div className="flex flex-wrap gap-2"><HeroActions m={next} /></div></div>
          </NextDrop>
        ) : (
          <Card><EmptyState title="No matches scheduled" text="When the admin schedules a scrim it shows up here. If you're picked, you'll get pinged before it starts." /></Card>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Link to="/stats?show=played" aria-label="Matches you played: open the list" className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember-400/70">
            <StatTile label="Matches" value={stats.data?.totals.matches ?? null} hint={<span className="inline-flex items-center gap-0.5 text-ember-300">View played<ChevronRight className="h-3 w-3" aria-hidden /></span>} icon={<Swords className="h-3.5 w-3.5" aria-hidden />} />
          </Link>
          <StatTile label="Kills" value={stats.data?.totals.kills ?? null} icon={<Target className="h-3.5 w-3.5" aria-hidden />} />
          <StatTile label="MVPs" value={stats.data?.totals.mvps ?? null} icon={<Trophy className="h-3.5 w-3.5" aria-hidden />} />
          <StatTile label="Attendance" value={stats.data?.totals.attendanceOf ? stats.data.totals.attended ?? 0 : null} of={stats.data?.totals.attendanceOf} icon={<Check className="h-3.5 w-3.5" aria-hidden />} />
        </div>

        {answeredToday && <DayAvailabilityCard />}
        {matches.length === 0 && <CheckinBoard />}
        <MatchRail title="Upcoming" matches={others} empty="No other matches yet." />
        <ChallengeHomeCard />

        <section aria-labelledby="inbox-h" className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="inbox-h" className="text-xl font-bold uppercase text-white">Inbox</h2>
            <Link to="/notifications" className="text-xs font-semibold text-ember-400 hover:text-ember-300">See all</Link>
          </div>
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-ink-900/70">
            {inbox.isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div> :
              inbox.data?.length ? (
                <ul className="divide-y divide-white/5">
                  <AnimatePresence initial={false}>
                    {inbox.data.slice(0, 5).map((n, i) => (
                      <motion.li key={n.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0, transition: { delay: i * 0.04, duration: 0.3, ease: [0.22, 1, 0.36, 1] } }}
                        exit={{ opacity: 0, height: 0, transition: { duration: 0.2 } }}>
                        <Link to={n.url} className="flex gap-3 p-4 hover:bg-white/[0.03]">
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ember-500/10"><Inbox className="h-4 w-4 text-ember-400" aria-hidden /></span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white">{n.title}</p>
                            <p className="truncate text-xs text-zinc-400">{n.body}</p>
                          </div>
                          <span className="shrink-0 text-[11px] text-zinc-500">{ago(n.createdAt)}</span>
                        </Link>
                      </motion.li>
                    ))}
                  </AnimatePresence>
                </ul>
              ) : <p className="p-4 text-sm text-zinc-400">No alerts yet.</p>}
          </div>
        </section>
        {matches.length > 0 && <PlayClassicCard />}
      </div>
    </div>
  );
}


export function JoinButton({ m, inline }: { m: Match; inline?: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  if (m.myJoining) {
    return <p className={cx('inline-flex items-center gap-2 text-sm font-semibold text-emerald-300', !inline && 'mt-4')}><Check className="h-4 w-4" aria-hidden />Captain knows you're joining</p>;
  }
  if (!m.locked) return null;
  return (
    <div className={inline ? undefined : 'mt-4'}>
      <Button icon={<Check className="h-4 w-4" aria-hidden />} onClick={async () => {
        try {
          await api.joining(m.id);
          toast.success('Captain notified: you are joining');
          qc.invalidateQueries({ queryKey: ['matches'] });
          qc.invalidateQueries({ queryKey: ['match', m.id] });
        } catch (e) { toast.error(e); }
      }}>I'm joining</Button>
    </div>
  );
}
