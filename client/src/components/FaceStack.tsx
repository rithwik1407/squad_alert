import type { Member } from '@/lib/types';
import { Avatar, cx } from './ui';

type Face = Pick<Member, 'id' | 'ign' | 'avatar'>;

/** Overlapping player photos with their names beside them, for any list of players (challenges, invites...). */
export function FaceStack({ people, size = 22, names = true, className }: { people: Face[]; size?: number; names?: boolean; className?: string }) {
  const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');
  return (
    <span className={cx('flex min-w-0 items-center gap-2', className)}>
      <span className="flex shrink-0 -space-x-1.5">
        {people.slice(0, 5).map((p) => <span key={p.id} className="rounded-lg ring-2 ring-ink-900"><Avatar name={p.ign} src={p.avatar} size={size} /></span>)}
      </span>
      {names && <span className="truncate">{people.map((p) => short(p.ign)).join(', ')}</span>}
    </span>
  );
}
