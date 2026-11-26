import * as THREE from 'three';

/** Soft luminous temperate overcast-sunny horizon color (shared between sky & fog) */
export const HORIZON_COLOR = new THREE.Color('#dde4e0');
export const SUN_DIRECTION = new THREE.Vector3(0.46, 0.54, -0.70).normalize();

export interface SkySystem {
  mesh: THREE.Mesh;
  update: (elapsedSec: number, cameraPos: THREE.Vector3, cloudOctaves: number) => void;
  dispose: () => void;
}

export function createSkyAndAtmosphere(): SkySystem {
  // Radius 420 stays well inside camera.far (1400) on all quality tiers so the sky dome never clips
  const geometry = new THREE.SphereGeometry(420, 48, 32);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uHorizonColor: { value: HORIZON_COLOR.clone() },
      uZenithColor: { value: new THREE.Color('#6f95b8') },
      uMidSkyColor: { value: new THREE.Color('#b6cad7') },
      uCloudLightColor: { value: new THREE.Color('#f8f9f7') },
      uCloudShadowColor: { value: new THREE.Color('#747f8b') },
      uCloudOctaves: { value: 4 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uCloudLightColor;
      uniform vec3 uCloudShadowColor;
      uniform float uCloudOctaves;

      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbmClouds(vec2 p) {
        float val = 0.0;
        float amp = 0.5;
        float freq = 1.0;
        mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
        for (int i = 0; i < 5; i++) {
          if (float(i) >= uCloudOctaves) break;
          val += amp * noise2(p * freq);
          p = rot * p;
          freq *= 2.04;
          amp *= 0.5;
        }
        return val;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, 0.0, 1.0);

        // Smooth atmospheric gradient matching prairie reference skies
        vec3 sky = mix(uHorizonColor, uMidSkyColor, pow(elev, 0.38));
        sky = mix(sky, uZenithColor, smoothstep(0.16, 0.88, elev));

        // Gentle Mie solar haze
        float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
        sky += vec3(1.0, 0.96, 0.88) * pow(sunCos, 5.0) * 0.14;
        sky += vec3(1.0, 0.98, 0.93) * smoothstep(0.9965, 0.9998, sunCos) * 0.55;

        // Soft layered cumulus & stratocumulus clouds
        if (dir.y > 0.008) {
          vec2 cloudUv = dir.xz / (dir.y + 0.18);
          vec2 drift = vec2(uTime * 0.007, uTime * 0.0025);
          float c1 = fbmClouds(cloudUv * 0.48 + drift);
          float c2 = fbmClouds(cloudUv * 1.12 - drift * 0.5 + vec2(5.1, 2.3));
          float cloudDensity = smoothstep(0.47, 0.77, c1 * 0.72 + c2 * 0.36);

          float sunSample = fbmClouds(cloudUv * 0.48 + drift + uSunDir.xz * 0.09);
          float shade = smoothstep(0.32, 0.74, sunSample);
          vec3 cloudCol = mix(uCloudShadowColor, uCloudLightColor, shade * 0.70 + 0.28);

          float horizonFade = smoothstep(0.01, 0.19, dir.y);
          sky = mix(sky, cloudCol, cloudDensity * horizonFade * 0.86);
        }

        if (dir.y < 0.0) {
          sky = uHorizonColor;
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;

  return {
    mesh,
    update: (elapsedSec, cameraPos, cloudOctaves) => {
      material.uniforms.uTime.value = elapsedSec;
      material.uniforms.uCloudOctaves.value = cloudOctaves;
      mesh.position.set(cameraPos.x, 0, cameraPos.z);
    },
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
