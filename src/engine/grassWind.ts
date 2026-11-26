/**
 * Shared 3-scale coherent GPU wind field GLSL snippet used across all vegetation layers:
 *   1. Macro traveling gust waves sweeping broadly across hills (~45-65m)
 *   2. Domain-warped meso curl-inspired local gusts (~8-16m)
 *   3. Individual blade harmonic flutter modulated by stiffness and height^2
 */
export const GRASS_WIND_GLSL = /* glsl */ `
  uniform float uWindStrength;
  uniform float uWindSpeed;

  float wHash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.53);
    return fract(p.x * p.y);
  }

  float wNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x),
      mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  // Returns vec3(windDisplacementX, windDisplacementZ, gustIntensity[0..1])
  vec3 evalGrassWind(vec2 worldXZ, float time, float seed, float heightT, float stiffness) {
    float t = time * uWindSpeed;
    // Prevailing afternoon breeze blowing gently from WSW toward ENE
    vec2 windDir = normalize(vec2(0.86, 0.51));
    vec2 perpDir = vec2(-windDir.y, windDir.x);

    // 1. Macro rolling wind waves
    vec2 macroCoord = worldXZ * 0.022 - windDir * t * 0.42;
    float macroWave = wNoise(macroCoord) * 0.65 + wNoise(macroCoord * 1.9 + vec2(3.1, -1.7)) * 0.35;
    float macroSurge = smoothstep(0.22, 0.88, macroWave);

    // 2. Domain-warped meso gusts & curl-like cross-breeze deflection
    vec2 mesoCoord = worldXZ * 0.095 - windDir * t * 0.85 + vec2(macroWave * 0.65);
    float mesoA = wNoise(mesoCoord);
    float mesoB = wNoise(mesoCoord + vec2(4.7, 2.9));
    float crossGust = (mesoB - 0.5) * 0.55;

    // 3. Individual blade micro-flutter
    float micro = sin(t * 2.6 + seed * 18.85 + worldXZ.x * 0.55 + worldXZ.y * 0.45) * 0.14
                + cos(t * 4.1 + seed * 9.42) * 0.06;

    float baseLean = 0.08 + macroSurge * 0.28 + mesoA * 0.14;
    float totalPush = (baseLean + micro * (0.4 + macroSurge * 0.6)) * uWindStrength * stiffness;
    float bendProfile = heightT * heightT;

    vec2 pushXZ = (windDir * totalPush + perpDir * crossGust * uWindStrength * stiffness) * bendProfile;
    return vec3(pushXZ.x, pushXZ.y, clamp(macroSurge * 0.7 + mesoA * 0.3, 0.0, 1.0));
  }
`;
