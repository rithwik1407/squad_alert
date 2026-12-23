import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group,
  LineBasicMaterial, Mesh, PerspectiveCamera, Quaternion, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, SRGBColorSpace, TextureLoader,
} from 'three';
import { CREST_SRC } from '../Crest';
import { maxDpr, useRunning, type Quality } from './shared';
import { useAccent, type Accent } from './accent3d';

/*
 * Landing hero: the RARE crest (the real image, untouched) floating on its own above a light platform.
 * Two orbit rings cross behind and in front of it, embers rise, and five player nodes circle it: four lit and
 * joined by light beams, the fifth dim on the bench ("Pick your four. Ping only them."). Leans with the mouse.
 * Every light and glow reads the --ember-* accent.
 */

let glowTex: CanvasTexture | null = null;
/** A soft round glow, white, tinted by each material's colour. */
function glow() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.25, 'rgba(255,255,255,.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  glowTex = new CanvasTexture(c);
  return glowTex;
}

/** The RARE crest on its own (the real image, untouched): floating, swaying, with a breathing glow behind it. */
function CrestLogo({ accent, entrance }: { accent: Accent; entrance?: boolean }) {
  const crest = useLoader(TextureLoader, CREST_SRC);
  crest.colorSpace = SRGBColorSpace;
  crest.anisotropy = 8;
  const halo = useMemo(() => new MeshBasicMaterial({ map: glow(), transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.95 }), []);
  const flare = useMemo(() => new MeshBasicMaterial({ map: glow(), transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0 }), []);
  useEffect(() => { halo.color.copy(accent.c500); flare.color.copy(accent.c300); }, [accent, halo, flare]);
  const logo = useRef<Group>(null);
  const haloRef = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (logo.current) {
      // Opening screen: the crest spins in and lands, then settles into the slow sway.
      const e = entrance ? Math.min(1, t / 1.1) : 1;
      const ease = 1 - Math.pow(1 - e, 3);
      logo.current.rotation.y = Math.sin(t * 0.7) * 0.32 + (1 - ease) * Math.PI * 2;
      logo.current.position.y = 0.15 + Math.sin(t * 1.1) * 0.08;
      const sc = 0.55 + 0.45 * ease + (entrance && e < 1 ? Math.sin(e * Math.PI) * 0.08 : 0);
      logo.current.scale.setScalar(sc);
    }
    if (haloRef.current) { const k = 1 + Math.sin(t * 1.6) * 0.07; haloRef.current.scale.set(k, k, 1); }
    // A short light flare every few seconds.
    const f = (t % 4.5) / 4.5;
    flare.opacity = f < 0.12 ? Math.sin((f / 0.12) * Math.PI) * 0.9 : 0;
  });
  return (
    <group>
      <mesh ref={haloRef} position={[0, 0.15, -0.5]} material={halo}><planeGeometry args={[5.6, 5.6]} /></mesh>
      <group ref={logo}>
        <mesh>
          <planeGeometry args={[2.9, 2.9]} />
          <meshBasicMaterial map={crest} transparent alphaTest={0.02} toneMapped={false} side={DoubleSide} depthWrite={false} />
        </mesh>
        <mesh position={[0.35, 0.55, 0.05]} material={flare}><planeGeometry args={[1.6, 1.6]} /></mesh>
      </group>
    </group>
  );
}

function Platform({ accent }: { accent: Accent }) {
  const pad = useMemo(() => new MeshStandardMaterial({ color: 0x101018, metalness: 0.8, roughness: 0.35 }), []);
  const ring = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false }), []);
  const pool = useMemo(() => new MeshBasicMaterial({ map: glow(), transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.85 }), []);
  useEffect(() => { ring.color.copy(accent.c400); pool.color.copy(accent.c600); }, [accent, ring, pool]);
  const ringRef = useRef<Mesh>(null);
  useFrame(({ clock }) => { if (ringRef.current) (ringRef.current.material as MeshBasicMaterial).opacity = 0.65 + Math.sin(clock.elapsedTime * 2) * 0.25; });
  return (
    <group position={[0, -2.15, 0]}>
      <mesh material={pad}><cylinderGeometry args={[1.9, 2.05, 0.12, 64]} /></mesh>
      <mesh ref={ringRef} material={ring} position={[0, 0.065, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[1.72, 1.8, 96]} /></mesh>
      <mesh material={ring} position={[0, 0.066, 0]} rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[1.1, 1.13, 96]} /></mesh>
      <mesh material={pool} position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[5.4, 5.4]} /></mesh>
    </group>
  );
}

function OrbitRings({ accent }: { accent: Accent }) {
  const mat = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.75 }), []);
  const mat2 = useMemo(() => new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.45 }), []);
  useEffect(() => { mat.color.copy(accent.c400); mat2.color.copy(accent.c300); }, [accent, mat, mat2]);
  const a = useRef<Group>(null);
  const b = useRef<Group>(null);
  useFrame((_, dt) => {
    if (a.current) a.current.rotation.y += dt * 0.35;
    if (b.current) b.current.rotation.y -= dt * 0.22;
  });
  return (
    <>
      <group rotation={[1.22, 0, 0.32]}><group ref={a}>
        <mesh material={mat}><torusGeometry args={[2.35, 0.014, 8, 160]} /></mesh>
        <mesh material={mat} position={[2.35, 0, 0]}><sphereGeometry args={[0.055, 12, 12]} /></mesh>
      </group></group>
      <group rotation={[1.36, 0, -0.42]}><group ref={b}>
        <mesh material={mat2}><torusGeometry args={[2.7, 0.01, 8, 180]} /></mesh>
        <mesh material={mat2} position={[-2.7, 0, 0]}><sphereGeometry args={[0.045, 12, 12]} /></mesh>
      </group></group>
    </>
  );
}

function Embers({ accent, count }: { accent: Accent; count: number }) {
  const ref = useRef<Points>(null);
  const { geo, speed } = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const r = 0.4 + Math.random() * 2.4; const th = Math.random() * Math.PI * 2;
      pos[i * 3] = Math.cos(th) * r; pos[i * 3 + 1] = -2 + Math.random() * 4.8; pos[i * 3 + 2] = Math.sin(th) * r * 0.8;
      speed[i] = 0.25 + Math.random() * 0.55;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    return { geo: g, speed };
  }, [count]);
  const mat = useMemo(() => new PointsMaterial({ size: 0.075, map: glow(), transparent: true, depthWrite: false, blending: AdditiveBlending, sizeAttenuation: true }), []);
  useEffect(() => { mat.color.copy(accent.c400); }, [accent, mat]);
  useFrame((_, dt) => {
    const p = geo.attributes.position as BufferAttribute;
    const arr = p.array as Float32Array;
    for (let i = 0; i < count; i++) {
      arr[i * 3 + 1] += speed[i] * dt;
      arr[i * 3] += Math.sin(arr[i * 3 + 1] * 2 + i) * dt * 0.06;
      if (arr[i * 3 + 1] > 2.9) arr[i * 3 + 1] = -2.05;
    }
    p.needsUpdate = true;
  });
  return <points ref={ref} geometry={geo} material={mat} />;
}

/** Five player nodes on an orbit: four lit and beamed together and to the crest, one dim on the bench. */
function Squad({ accent }: { accent: Accent }) {
  const group = useRef<Group>(null);
  const nodes = useRef<(Mesh | null)[]>([]);
  const halos = useRef<(Mesh | null)[]>([]);
  const q = useMemo(() => new Quaternion(), []);
  const lit = useMemo(() => new MeshStandardMaterial({ color: 0xffffff, metalness: 0.2, roughness: 0.3, emissiveIntensity: 1.6 }), []);
  const dim = useMemo(() => new MeshStandardMaterial({ color: 0x2a2a33, metalness: 0.4, roughness: 0.6 }), []);
  const halo = useMemo(() => new MeshBasicMaterial({ map: glow(), transparent: true, blending: AdditiveBlending, depthWrite: false }), []);
  const beamMat = useMemo(() => new LineBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.85 }), []);
  const spokeMat = useMemo(() => new LineBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.4 }), []);
  useEffect(() => { lit.emissive.copy(accent.c500); halo.color.copy(accent.c400); beamMat.color.copy(accent.c300); spokeMat.color.copy(accent.c500); }, [accent, lit, halo, beamMat, spokeMat]);
  // Ring of the four (closed loop) + spokes to the crest.
  const ringGeo = useMemo(() => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(5 * 3), 3)); return g; }, []);
  const spokeGeo = useMemo(() => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(8 * 3), 3)); return g; }, []);
  const R = 2.9;
  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    if (group.current) group.current.rotation.y = t * 0.18;
    // Halos always face the camera (billboards): undo the parents' rotation, then take the camera's.
    for (const hm of halos.current) {
      if (!hm?.parent) continue;
      hm.parent.getWorldQuaternion(q);
      hm.quaternion.copy(q.invert().multiply(camera.quaternion));
    }
    const ring = ringGeo.attributes.position.array as Float32Array;
    const spokes = spokeGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < 5; i++) {
      const th = (i / 5) * Math.PI * 2;
      const y = -0.35 + Math.sin(t * 1.3 + i * 1.7) * 0.12;
      const n = nodes.current[i];
      if (n) n.position.set(Math.cos(th) * R, y, Math.sin(th) * R * 0.75);
      if (i < 4 && n) {
        ring.set([n.position.x, n.position.y, n.position.z], i * 3);
        spokes.set([n.position.x, n.position.y, n.position.z, 0, 0.05, 0], i * 6);
      }
    }
    ring.set(ring.slice(0, 3), 12);
    ringGeo.attributes.position.needsUpdate = true;
    spokeGeo.attributes.position.needsUpdate = true;
    beamMat.opacity = 0.6 + Math.sin(t * 3) * 0.25;
  });
  return (
    <group ref={group}>
      <line>
        <primitive object={ringGeo} attach="geometry" />
        <primitive object={beamMat} attach="material" />
      </line>
      <lineSegments geometry={spokeGeo} material={spokeMat} />
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} ref={(m) => { nodes.current[i] = m; }} material={i < 4 ? lit : dim}>
          <icosahedronGeometry args={[i < 4 ? 0.16 : 0.13, 1]} />
          {i < 4 && <mesh ref={(m) => { halos.current[i] = m; }} material={halo}><planeGeometry args={[1, 1]} /></mesh>}
        </mesh>
      ))}
    </group>
  );
}

/** Leans the whole scene toward the pointer, with a slow idle sway. Halos face the camera. */
function Rig({ children }: { children: ReactNode }) {
  const g = useRef<Group>(null);
  const target = useRef({ x: 0, y: 0 });
  const { camera, size } = useThree();
  useEffect(() => {
    const on = (e: PointerEvent) => { target.current = { x: e.clientX / window.innerWidth - 0.5, y: e.clientY / window.innerHeight - 0.5 }; };
    window.addEventListener('pointermove', on, { passive: true });
    return () => window.removeEventListener('pointermove', on);
  }, []);
  useEffect(() => {
    // Frame the whole scene (rings ±3.3 wide, platform to crest tip about ±2.7 tall) at any aspect ratio.
    const cam = camera as PerspectiveCamera;
    const t = Math.tan((cam.fov * Math.PI) / 360);
    const aspect = size.width / size.height;
    cam.position.z = Math.max(2.75 / t, 3.35 / (t * aspect)) + 0.6;
    cam.updateProjectionMatrix();
  }, [camera, size]);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (!g.current) return;
    const k = 1 - Math.pow(0.002, dt);
    g.current.rotation.y += (target.current.x * 0.5 + Math.sin(t * 0.3) * 0.08 - g.current.rotation.y) * k;
    g.current.rotation.x += (target.current.y * 0.25 - g.current.rotation.x) * k;
    g.current.position.y = Math.sin(t * 0.9) * 0.06;
  });
  return <group ref={g}>{children}</group>;
}

/**
 * variant 'hero': the full landing scene. variant 'logo': the crest alone with its rings and embers (the opening
 * screen, where the crest spins in).
 */
export default function HeroScene({ quality, onReady, variant = 'hero' }: { quality: Exclude<Quality, 'still'>; onReady?: () => void; variant?: 'hero' | 'logo' }) {
  const logoOnly = variant === 'logo';
  const wrap = useRef<HTMLDivElement>(null);
  const running = useRunning(wrap);
  const accent = useAccent();
  return (
    <div ref={wrap} className="absolute inset-0 [mask-image:radial-gradient(ellipse_70%_72%_at_50%_50%,#000_62%,transparent_100%)]">
      <Canvas
        dpr={[1, maxDpr()]}
        frameloop={running ? 'always' : 'never'}
        camera={{ position: [0, 0.35, 7.6], fov: 40 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        onCreated={() => onReady?.()}
        aria-hidden
      >
        <ambientLight intensity={0.35} />
        <pointLight position={[0, 1.5, 4]} intensity={18} color={accent.c400} />
        <directionalLight position={[-4, 5, 3]} intensity={1.4} />
        <Rig>
          <CrestLogo accent={accent} entrance={logoOnly} />
          {!logoOnly && <Platform accent={accent} />}
          <OrbitRings accent={accent} />
          {!logoOnly && <Squad accent={accent} />}
          <Embers accent={accent} count={(quality === 'full' ? 260 : 90) / (logoOnly ? 2 : 1)} />
        </Rig>
      </Canvas>
    </div>
  );
}

