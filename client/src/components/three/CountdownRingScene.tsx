import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { AdditiveBlending, Color, Group, ShaderMaterial } from 'three';
import { maxDpr, useRunning } from './shared';
import { useAccent } from './accent3d';

/*
 * A tilted 3D ring around the Home countdown. It fills as the match gets closer (the last hour), burns
 * brighter in the last 10 minutes and pulses in the last 2. Drawn behind the digits, never over them.
 */

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const frag = /* glsl */ `
  uniform float uProgress; uniform float uBright; uniform float uTime; uniform float uPulse;
  uniform vec3 uLit; uniform vec3 uHot; uniform vec3 uDim;
  varying vec2 vUv;
  void main() {
    float a = vUv.x;                          // 0..1 around the ring
    float filled = step(a, uProgress);
    float head = smoothstep(0.035, 0.0, abs(a - uProgress)) * step(0.001, uProgress);
    // a slow light sweep running along the filled part
    float sweep = smoothstep(0.08, 0.0, abs(fract(a - uTime * 0.12) - 0.5) - 0.42) * filled * 0.5;
    float tube = 1.0 - abs(vUv.y - 0.5) * 2.0;           // brighter on the outer face
    float pulse = 1.0 + uPulse * (0.5 + 0.5 * sin(uTime * 7.0));
    // Keep the accent's own hue: shade it, never push it past 1 (that would wash orange out to yellow).
    vec3 base = mix(uLit, uHot, uBright) * (0.78 + 0.22 * tube);
    vec3 col = mix(uDim * 0.5, base, filled);
    col = mix(col, uHot, clamp(head * 0.8 + sweep * 0.5, 0.0, 1.0));
    float alpha = (mix(0.2, 0.95, filled) + head * 0.5) * mix(1.0, pulse, filled);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
    #include <colorspace_fragment>
  }
`;

function Ring({ getProgress, minutesLeft }: { getProgress: () => number; minutesLeft: () => number }) {
  const accent = useAccent();
  const g = useRef<Group>(null);
  const mat = useMemo(() => new ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
    uniforms: {
      uProgress: { value: 0 }, uBright: { value: 0 }, uTime: { value: 0 }, uPulse: { value: 0 },
      uLit: { value: new Color() }, uHot: { value: new Color() }, uDim: { value: new Color(0.25, 0.25, 0.3) },
    },
  }), []);
  useEffect(() => {
    (mat.uniforms.uLit.value as Color).copy(accent.c500);
    (mat.uniforms.uHot.value as Color).copy(accent.c400);
  }, [accent, mat]);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const m = minutesLeft();
    const u = mat.uniforms;
    // Ease the fill toward the real value, so a page that opens mid-countdown sweeps up to it once.
    u.uProgress.value += (getProgress() - u.uProgress.value) * Math.min(1, dt * 3);
    u.uBright.value += ((m <= 10 ? 1 : 0) - u.uBright.value) * Math.min(1, dt * 2);
    u.uPulse.value = m <= 2 ? 0.45 : 0;
    u.uTime.value = t;
    if (g.current) { g.current.rotation.y = Math.sin(t * 0.4) * 0.12; g.current.position.y = Math.sin(t * 0.8) * 0.02; }
  });
  return (
    <group ref={g} rotation={[1.18, 0, 0]}>
      {/* Start the fill at the front-left and run it around (rotation so 0 sits at the front). */}
      <mesh material={mat} rotation={[0, 0, Math.PI * 0.62]} scale={[1.32, 1, 1]}>
        <torusGeometry args={[1, 0.022, 16, 220]} />
      </mesh>
      <mesh rotation={[0, 0, 0]} scale={[1.32, 1, 1]}>
        <torusGeometry args={[1.08, 0.004, 6, 220]} />
        <meshBasicMaterial color={accent.c500} transparent opacity={0.25} blending={AdditiveBlending} depthWrite={false} />
      </mesh>
    </group>
  );
}

export default function CountdownRingScene({ target, windowMin = 60 }: { target: string; windowMin?: number }) {
  const wrap = useRef<HTMLDivElement>(null);
  const running = useRunning(wrap);
  const end = new Date(target).getTime();
  const minutesLeft = () => Math.max(0, (end - Date.now()) / 60_000);
  const getProgress = () => Math.min(1, Math.max(0.02, 1 - minutesLeft() / windowMin));
  return (
    <div ref={wrap} className="absolute inset-0">
      <Canvas dpr={[1, maxDpr()]} frameloop={running ? 'always' : 'never'} camera={{ position: [0, 0, 3.25], fov: 40 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }} aria-hidden>
        <Ring getProgress={getProgress} minutesLeft={minutesLeft} />
      </Canvas>
    </div>
  );
}
