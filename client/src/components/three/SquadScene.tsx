import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Group, LineBasicMaterial, Mesh, MeshBasicMaterial, PerspectiveCamera,
  SRGBColorSpace, Shape, ShapeGeometry, Vector3,
} from 'three';
import type { Member } from '@/lib/types';
import { normalizeAvatarUrl } from '@/lib/avatar';
import { maxDpr, useRunning } from './shared';
import { useAccent, type Accent } from './accent3d';

/*
 * The squad picker stage: one 3D card per player with their real photo. Picked cards lift and send a beam to the
 * centre core; once the squad is full the bench card sinks and dims; locking the squad snaps the picked cards
 * together with a shockwave. Cards tilt toward the pointer and can be tapped (the list below stays the
 * accessible way to pick).
 */

export type StagePlayer = Pick<Member, 'id' | 'ign' | 'avatar'>;

const W = 1.25; const H = 1.72;
const short = (ign: string) => ign.replace(/^RARE\s*[|丨]\s*/i, '');

function roundedRect(w: number, h: number, r: number, cut: number) {
  // Rounded card with one cut corner (top-right), the app's HUD style.
  const s = new Shape();
  const x = -w / 2; const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - cut); s.lineTo(x + w - cut, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** Loads a player photo (data URL or link). Resolves null if it can't be drawn (blocked or broken link). */
function loadPhoto(src: string): Promise<HTMLImageElement | null> {
  return new Promise((res) => {
    if (!src) { res(null); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => res(img);
    img.onerror = () => res(null);
    img.src = normalizeAvatarUrl(src);
  });
}

function rgb(c: { r: number; g: number; b: number }) {
  const s = (v: number) => Math.round(Math.min(1, Math.max(0, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)) * 255);
  return `rgb(${s(c.r)},${s(c.g)},${s(c.b)})`;
}

/** Draws the card face (photo, name, slot badge) at 2x for crisp text. */
function drawCard(canvas: HTMLCanvasElement, p: StagePlayer, photo: HTMLImageElement | null, slot: number | null, accent: Accent) {
  const cw = 300; const ch = 412; const k = 2;
  canvas.width = cw * k; canvas.height = ch * k;
  const g = canvas.getContext('2d')!;
  g.scale(k, k);
  const bg = g.createLinearGradient(0, 0, 0, ch);
  bg.addColorStop(0, '#16161f'); bg.addColorStop(1, '#07070a');
  g.fillStyle = bg; g.fillRect(0, 0, cw, ch);
  // Photo (cover) in the top part, initials on an accent gradient if there's none.
  const ph = 300;
  if (photo) {
    const r = Math.max(cw / photo.width, ph / photo.height);
    const w = photo.width * r; const h = photo.height * r;
    g.drawImage(photo, (cw - w) / 2, (ph - h) / 2, w, h);
  } else {
    const ig = g.createLinearGradient(0, 0, cw, ph);
    ig.addColorStop(0, rgb(accent.c400)); ig.addColorStop(1, rgb(accent.c700));
    g.fillStyle = ig; g.fillRect(0, 0, cw, ph);
    g.fillStyle = 'rgba(7,7,10,.85)';
    g.font = '700 120px Rajdhani, system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(short(p.ign).slice(0, 2).toUpperCase(), cw / 2, ph / 2 + 6);
  }
  const fade = g.createLinearGradient(0, ph - 120, 0, ph + 10);
  fade.addColorStop(0, 'rgba(7,7,10,0)'); fade.addColorStop(1, 'rgba(7,7,10,1)');
  g.fillStyle = fade; g.fillRect(0, ph - 120, cw, 140);
  // Name
  g.fillStyle = '#fff';
  g.font = '700 40px Rajdhani, system-ui, sans-serif';
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  let name = short(p.ign).toUpperCase();
  while (g.measureText(name).width > cw - 36 && name.length > 3) name = name.slice(0, -2) + '…';
  g.fillText(name, 18, ch - 52);
  g.fillStyle = slot ? rgb(accent.c400) : '#71717a';
  g.font = '700 18px Rajdhani, system-ui, sans-serif';
  g.fillText(slot ? `PLAYER ${slot}` : 'TAP TO PICK', 18, ch - 22);
  // Slot badge
  if (slot) {
    g.fillStyle = rgb(accent.c500);
    g.beginPath(); g.moveTo(cw - 70, 14); g.lineTo(cw - 14, 14); g.lineTo(cw - 14, 50); g.lineTo(cw - 26, 62); g.lineTo(cw - 70, 62); g.closePath(); g.fill();
    g.fillStyle = '#07070a'; g.font = '700 32px Rajdhani, system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText(`P${slot}`, cw - 42, 50);
  }
}

type CardState = 'idle' | 'picked' | 'bench';

/** ShapeGeometry gives UVs in shape units; map them to 0..1 across the card so the face texture fills it. */
function fitUv(g: ShapeGeometry, w: number, h: number) {
  const pos = g.attributes.position; const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  uv.needsUpdate = true;
  return g;
}

function Card({ p, index, count, slot, picked, state, locked, snap, accent, onPick }: {
  p: StagePlayer; index: number; count: number; slot: number | null; picked: number; state: CardState; locked: boolean; snap: number;
  accent: Accent; onPick: (id: string) => void;
}) {
  const group = useRef<Group>(null);
  const face = useRef<Mesh>(null);
  const [hover, setHover] = useState(false);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const canvas = useMemo(() => document.createElement('canvas'), []);
  const tex = useMemo(() => { const t = new CanvasTexture(canvas); t.colorSpace = SRGBColorSpace; t.anisotropy = 8; return t; }, [canvas]);
  const shape = useMemo(() => fitUv(new ShapeGeometry(roundedRect(W, H, 0.08, 0.18), 6), W, H), []);
  const frame = useMemo(() => new ShapeGeometry(roundedRect(W + 0.06, H + 0.06, 0.1, 0.2), 6), []);
  const frameMat = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false }), []);
  const faceMat = useMemo(() => new MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }), [tex]);
  useEffect(() => { let live = true; void loadPhoto(p.avatar).then((img) => { if (live) setPhoto(img); }); return () => { live = false; }; }, [p.avatar]);
  useEffect(() => {
    void document.fonts?.ready.then(() => { drawCard(canvas, p, photo, slot, accent); tex.needsUpdate = true; });
    drawCard(canvas, p, photo, slot, accent); tex.needsUpdate = true;
  }, [canvas, tex, p, photo, slot, accent]);
  useEffect(() => { frameMat.color.copy(accent.c400); }, [accent, frameMat]);

  // Home spot on a shallow arc; when locked the picked cards gather in the middle.
  const spread = count <= 1 ? 0 : (index - (count - 1) / 2);
  const home = useMemo(() => new Vector3(spread * (W + 0.28), 0, -Math.abs(spread) * 0.35), [spread]);
  const tmp = useMemo(() => new Vector3(), []);
  useFrame(({ clock, pointer }, dt) => {
    const gp = group.current; if (!gp) return;
    const t = clock.elapsedTime;
    const k = 1 - Math.pow(0.0008, dt);
    tmp.copy(home);
    if (state === 'picked') { tmp.y += 0.32; tmp.z += 0.25; }
    if (state === 'bench') { tmp.y -= 0.42; tmp.z -= 0.5; }
    if (locked && slot) tmp.x = (slot - 1 - (picked - 1) / 2) * (W + 0.06); // snap together, shoulder to shoulder
    if (locked && !slot) { tmp.y -= 0.2; tmp.z -= 0.6; }
    tmp.y += Math.sin(t * 1.4 + index) * 0.035;
    gp.position.lerp(tmp, k);
    // Tilt toward the pointer (strong when hovered), lean back on the bench.
    const tx = (hover ? -pointer.y * 0.5 : -pointer.y * 0.12) + (state === 'bench' ? -0.35 : 0);
    const ty = (hover ? pointer.x * 0.6 : pointer.x * 0.15) - spread * 0.12;
    gp.rotation.x += (tx - gp.rotation.x) * k;
    gp.rotation.y += (ty - gp.rotation.y) * k;
    const sc = hover && !locked ? 1.06 : state === 'picked' ? 1.03 : state === 'bench' ? 0.9 : 1;
    gp.scale.lerp(tmp.set(sc, sc, sc), k);
    // Bench dims, picked glows.
    const dim = state === 'bench' || (locked && !slot) ? 0.32 : 1;
    faceMat.color.setScalar(faceMat.color.r + (dim - faceMat.color.r) * k);
    frameMat.opacity = state === 'picked' || (locked && slot) ? 0.75 + Math.sin(t * 3 + index) * 0.2 : hover ? 0.4 : 0.08;
    void snap;
  });
  return (
    <group ref={group}>
      <mesh geometry={frame} material={frameMat} position={[0, 0, -0.01]} />
      <mesh ref={face} geometry={shape} material={faceMat}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); document.body.style.cursor = locked ? '' : 'var(--cursor-pointer, pointer)'; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = ''; }}
        onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); if (!locked) onPick(p.id); }} />
    </group>
  );
}

/** Glowing core above the cards; beams run to it from every picked card. */
function Core({ accent, anchors, shock }: { accent: Accent; anchors: () => Vector3[]; shock: number }) {
  const core = useRef<Mesh>(null);
  const wave = useRef<Mesh>(null);
  const waveAt = useRef(-10);
  const coreMat = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false }), []);
  const waveMat = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0 }), []);
  const beamMat = useMemo(() => new LineBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false }), []);
  const beams = useMemo(() => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(4 * 2 * 3), 3)); g.setDrawRange(0, 0); return g; }, []);
  useEffect(() => { coreMat.color.copy(accent.c400); waveMat.color.copy(accent.c300); beamMat.color.copy(accent.c300); }, [accent, coreMat, waveMat, beamMat]);
  const { clock } = useThree();
  useEffect(() => { if (shock > 0) waveAt.current = clock.elapsedTime; }, [shock, clock]);
  const top = useMemo(() => new Vector3(0, 1.75, -0.8), []);
  useFrame(({ clock: c }) => {
    const t = c.elapsedTime;
    if (core.current) { core.current.rotation.y = t * 0.9; core.current.rotation.x = t * 0.5; const s = 1 + Math.sin(t * 3) * 0.08; core.current.scale.setScalar(s); }
    const pts = anchors();
    const arr = beams.attributes.position.array as Float32Array;
    pts.slice(0, 4).forEach((v, i) => { arr.set([top.x, top.y, top.z, v.x, v.y + H / 2 + 0.02, v.z], i * 6); });
    beams.setDrawRange(0, Math.min(4, pts.length) * 2);
    beams.attributes.position.needsUpdate = true;
    beamMat.opacity = 0.55 + Math.sin(t * 4) * 0.25;
    // Shockwave: a ring racing out from the squad when it locks.
    const dt = t - waveAt.current;
    if (wave.current) {
      const on = dt >= 0 && dt < 1.1;
      wave.current.visible = on;
      if (on) { const s = 0.3 + dt * 6; wave.current.scale.set(s, s, s); waveMat.opacity = (1 - dt / 1.1) * 0.9; }
    }
  });
  return (
    <>
      <mesh ref={core} position={top} material={coreMat}><octahedronGeometry args={[0.2, 0]} /></mesh>
      <lineSegments geometry={beams} material={beamMat} />
      <mesh ref={wave} position={[0, -0.2, 0.2]} rotation={[-Math.PI / 2.3, 0, 0]} material={waveMat} visible={false}>
        <ringGeometry args={[0.95, 1, 96]} />
      </mesh>
    </>
  );
}

function Fit({ count }: { count: number }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as PerspectiveCamera;
    const t = Math.tan((cam.fov * Math.PI) / 360);
    const halfW = (Math.max(count, 4) * (W + 0.28)) / 2 + 0.2;
    cam.position.z = Math.max(1.6 / t, halfW / (t * (size.width / size.height)));
    cam.position.y = 0.35;
    cam.lookAt(0, 0.25, 0);
    cam.updateProjectionMatrix();
  }, [camera, size, count]);
  return null;
}

export default function SquadScene({ players, selected, full, locked, shock, onPick }: {
  players: StagePlayer[]; selected: string[]; full: boolean; locked: boolean; shock: number; onPick: (id: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const running = useRunning(wrap);
  const accent = useAccent();
  const groups = useRef<Map<string, Vector3>>(new Map());
  const list = players.slice(0, 6);
  const anchors = () => selected.map((id) => groups.current.get(id)).filter((v): v is Vector3 => Boolean(v));
  return (
    <div ref={wrap} className="absolute inset-0">
      <Canvas dpr={[1, maxDpr()]} frameloop={running ? 'always' : 'never'} camera={{ position: [0, 0.35, 6], fov: 38 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }} aria-hidden>
        <Fit count={list.length} />
        <Core accent={accent} anchors={anchors} shock={shock} />
        {list.map((p, i) => {
          const idx = selected.indexOf(p.id);
          const state: CardState = idx >= 0 ? 'picked' : full ? 'bench' : 'idle';
          return (
            <Tracked key={p.id} id={p.id} store={groups.current}>
              <Card p={p} index={i} count={list.length} slot={idx >= 0 ? idx + 1 : null} picked={selected.length} state={state} locked={locked} snap={shock} accent={accent} onPick={onPick} />
            </Tracked>
          );
        })}
      </Canvas>
    </div>
  );
}

/** Keeps each card's live world position so the beams can follow it. */
function Tracked({ id, store, children }: { id: string; store: Map<string, Vector3>; children: React.ReactNode }) {
  const g = useRef<Group>(null);
  const v = useMemo(() => new Vector3(), []);
  useEffect(() => { store.set(id, v); return () => { store.delete(id); }; }, [id, store, v]);
  useFrame(() => { const c = g.current?.children[0]; if (c) c.getWorldPosition(v); });
  return <group ref={g}>{children}</group>;
}
