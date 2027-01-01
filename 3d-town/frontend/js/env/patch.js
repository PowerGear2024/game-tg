/**
 * Global shader-chunk patches: every built-in lit/fogged material gets, without knowing about it,
 *  - the lamp map (top-down irradiance of all outdoor lamps that have no real PointLight),
 *  - soft drifting cloud shadows on the directional light,
 *  - fog that is thicker near the ground and glows towards the sun,
 *  - analytic sky reflections when there is no environment map (low/medium: a quarter of the PMREM price),
 *  - a cheaper smooth shadow filter for PCFShadowMap (4 or 9 taps instead of 17),
 *  - the town tone curve (CustomToneMapping) for the direct-to-screen (low) path.
 * Uniform values are shared objects whose clone() returns themselves, so UniformsUtils.clone keeps the reference.
 */
import * as THREE from 'three';

class SharedVec4 extends THREE.Vector4 { clone() { return this; } }
// cloneUniforms nulls render-target textures; hiding isTexture makes it pass them by reference instead
export const shareTexture = (t) => { t.isTexture = false; return t; };
const blank = () => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); t.needsUpdate = true; return shareTexture(t); };

/** Written by the Environment only. Texture uniforms are swapped through setGlobalTexture. */
export const E = {
  lampRect: new SharedVec4(0, 0, 0, 0),  // minX, minZ, 1/size, strength
  cloudSh: new SharedVec4(0, 0, 0, 0),   // offX, offZ, scale, strength
  cloudCov: new SharedVec4(0.5, 0.3, 0, 0), // threshold, softness
  fogSun: new SharedVec4(0, 1, 0, 0),    // sun dir, glow amount
  fogGlow: new SharedVec4(1, 0.8, 0.5, 0), // glow colour, ground fog amount
  skyZ: new SharedVec4(), skyH: new SharedVec4(), skyB: new SharedVec4(), // zenith (w = strength), horizon, ground bounce
  skyS: new SharedVec4(0, 1, 0, 0), skyG: new SharedVec4(),               // sun dir, glow colour
};
const SKYU = { eSkyZ: { value: E.skyZ }, eSkyH: { value: E.skyH }, eSkyB: { value: E.skyB }, eSkyS: { value: E.skyS }, eSkyG: { value: E.skyG } };
const U = {
  eLampTex: { value: blank() }, eLampRect: { value: E.lampRect },
  eCloudTex: { value: blank() }, eCloudSh: { value: E.cloudSh }, eCloudCov: { value: E.cloudCov },
  eFogSun: { value: E.fogSun }, eFogGlow: { value: E.fogGlow }, ...SKYU,
};
const LIBS = ['standard', 'physical', 'lambert', 'phong', 'toon', 'basic', 'matcap', 'points', 'dashed', 'sprite', 'shadow'];

export const TONE_GLSL = /* glsl */`
vec3 townTone(vec3 x) {
  // filmic per channel with a soft toe (shadows stay open), a little luminance-preserving to keep lamp hues
  x = max(x, vec3(0.0)) * 0.80;
  vec3 a = (x * (2.51 * x + 0.10)) / (x * (2.43 * x + 0.66) + 0.14);
  float l = dot(x, vec3(0.2126, 0.7152, 0.0722));
  float t = (l * (2.51 * l + 0.10)) / (l * (2.43 * l + 0.66) + 0.14);
  vec3 c = mix(a, min(x * (t / max(l, 1e-4)), vec3(1.0)), 0.30);
  float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(g), c, 1.0), 0.0, 1.0);
}`;

let done = false;
export function patchChunks(lampTex, cloudTex) {
  U.eLampTex.value = shareTexture(lampTex);
  U.eCloudTex.value = shareTexture(cloudTex);
  for (const k of LIBS) if (THREE.ShaderLib[k]) Object.assign(THREE.ShaderLib[k].uniforms, U);
  Object.assign(THREE.UniformsLib.lights, { eLampTex: U.eLampTex, eLampRect: U.eLampRect, eCloudTex: U.eCloudTex, eCloudSh: U.eCloudSh, eCloudCov: U.eCloudCov, ...SKYU });
  Object.assign(THREE.UniformsLib.fog, { eFogSun: U.eFogSun, eFogGlow: U.eFogGlow });
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk;

  C.lights_pars_begin += /* glsl */`
    uniform sampler2D eLampTex; uniform vec4 eLampRect;
    uniform sampler2D eCloudTex; uniform vec4 eCloudSh; uniform vec4 eCloudCov;
    float eCloudShade(vec3 wp) {
      if (eCloudSh.w < 0.01) return 1.0;
      float d = texture2D(eCloudTex, wp.xz * eCloudSh.z + eCloudSh.xy).r;
      return 1.0 - eCloudSh.w * smoothstep(eCloudCov.x - 0.06, eCloudCov.x + 0.16, d);
    }
    uniform vec4 eSkyZ; uniform vec4 eSkyH; uniform vec4 eSkyB; uniform vec4 eSkyS; uniform vec4 eSkyG;
    vec3 eSkyLight(vec3 d, float r) {
      float b = 0.05 + 0.75 * r * r, s = max(dot(d, eSkyS.xyz), 0.0);
      vec3 c = mix(eSkyH.rgb, eSkyZ.rgb, smoothstep(-0.1, 0.75 + 0.35 * r, d.y));
      c = mix(eSkyB.rgb, c, smoothstep(-b, b, d.y));
      c += eSkyG.rgb * pow(s, mix(60.0, 2.0, sqrt(r))) * (0.6 - 0.35 * r);
      return c * eSkyZ.w;
    }
    vec3 eLampLight(vec3 wp, vec3 wn) {
      vec2 uv = (wp.xz + wn.xz * 0.6 - eLampRect.xy) * eLampRect.z; // sampled a little in front of walls, clear of the footprint mask
      vec2 e = abs(uv - 0.5);
      if (eLampRect.w < 0.004 || max(e.x, e.y) > 0.495) return vec3(0.0);
      vec4 s = texture2D(eLampTex, uv);
      float l = s.r + s.g + s.b;
      if (l < 0.002) return vec3(0.0);
      float h = s.a / l, st = eLampRect.z;
      vec2 g = vec2(dot(texture2D(eLampTex, uv + vec2(st, 0.0)).rgb, vec3(1.0)), dot(texture2D(eLampTex, uv + vec2(0.0, st)).rgb, vec3(1.0))) - l;
      vec2 toL = g / l * 7.2;
      float dy = h - wp.y;
      vec3 L = normalize(vec3(toL.x, clamp(dy, -3.0, 4.0) + 0.001, toL.y));
      float up = smoothstep(-3.5, 0.0, dy);
      return s.rgb * (0.12 + 0.88 * max(0.0, (dot(wn, L) + 0.2) / 1.2)) * up * eLampRect.w * smoothstep(0.495, 0.42, max(e.x, e.y));
    }`;
  C.lights_fragment_begin = C.lights_fragment_begin
    .replace(/(getPointLightInfo\( pointLight[^;]*;[\s\S]*?)(RE_Direct\()/, '$1if ( directLight.visible ) $2') // most pixels lie outside the reach of every lamp
    .replace('IncidentLight directLight;', `IncidentLight directLight;
      vec3 eWp = cameraPosition - vViewPosition * mat3( viewMatrix );`)
    .replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
      directLight.color *= eCloudShade( eWp );`)
    + /* glsl */`
    #if defined( RE_IndirectDiffuse )
      irradiance += eLampLight( eWp, normalize( geometryNormal * mat3( viewMatrix ) ) );
    #endif
    #if defined( STANDARD ) && defined( RE_IndirectSpecular ) && ! defined( USE_ENVMAP )
      if ( eSkyZ.w > 0.0 ) {
        iblIrradiance += PI * eSkyLight( normalize( geometryNormal * mat3( viewMatrix ) ), 1.0 );
        vec3 eRf = reflect( - geometryViewDir, geometryNormal );
        eRf = normalize( mix( eRf, geometryNormal, material.roughness * material.roughness ) );
        radiance += eSkyLight( eRf * mat3( viewMatrix ), material.roughness );
        #ifdef USE_CLEARCOAT
          clearcoatRadiance += eSkyLight( reflect( - geometryViewDir, geometryClearcoatNormal ) * mat3( viewMatrix ), material.clearcoatRoughness );
        #endif
      }
    #endif`;

  const sm = C.shadowmap_pars_fragment, i0 = sm.indexOf('#if defined( SHADOWMAP_TYPE_PCF )'), i1 = sm.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )');
  if (i0 > 0 && i1 > i0) C.shadowmap_pars_fragment = sm.slice(0, i0) + /* glsl */`#if defined( SHADOWMAP_TYPE_PCF )
      #define eS(ox, oy) texture2DCompare( shadowMap, ( eI + vec2( ox, oy ) ) / shadowMapSize, shadowCoord.z )
      if ( shadowRadius < 0.5 ) {
        vec2 eP = shadowCoord.xy * shadowMapSize - 0.5, eI = floor( eP ) + 0.5, eF = eP + 0.5 - eI;
        shadow = mix( mix( eS( 0.0, 0.0 ), eS( 1.0, 0.0 ), eF.x ), mix( eS( 0.0, 1.0 ), eS( 1.0, 1.0 ), eF.x ), eF.y );
      } else {
        vec2 eP = shadowCoord.xy * shadowMapSize, eI = floor( eP ) + 0.5, eF = eP + 0.5 - eI;
        vec3 eW = vec3( 1.0 - eF.x, 1.0, eF.x );
        shadow = 0.25 * ( ( 1.0 - eF.y ) * dot( eW, vec3( eS( -1.0, -1.0 ), eS( 0.0, -1.0 ), eS( 1.0, -1.0 ) ) )
          + dot( eW, vec3( eS( -1.0, 0.0 ), eS( 0.0, 0.0 ), eS( 1.0, 0.0 ) ) )
          + eF.y * dot( eW, vec3( eS( -1.0, 1.0 ), eS( 0.0, 1.0 ), eS( 1.0, 1.0 ) ) ) );
      }
    `+ sm.slice(i1);

  C.fog_pars_vertex = /* glsl */`
    #ifdef USE_FOG
      varying float vFogDepth; varying vec3 vFogV;
    #endif`;
  C.fog_vertex = /* glsl */`
    #ifdef USE_FOG
      vFogDepth = - mvPosition.z; vFogV = mvPosition.xyz * mat3( viewMatrix );
    #endif`;
  C.fog_pars_fragment = /* glsl */`
    #ifdef USE_FOG
      uniform vec3 fogColor; varying float vFogDepth; varying vec3 vFogV;
      uniform vec4 eFogSun; uniform vec4 eFogGlow;
      #ifdef FOG_EXP2
        uniform float fogDensity;
      #else
        uniform float fogNear; uniform float fogFar;
      #endif
    #endif`;
  C.fog_fragment = /* glsl */`
    #ifdef USE_FOG
      float eFd = length( vFogV );
      vec3 eFdir = vFogV / max( eFd, 0.001 );
      #ifdef FOG_EXP2
        float eDen = fogDensity * ( 1.0 + eFogGlow.w * exp( - max( cameraPosition.y + vFogV.y, 0.0 ) * 0.22 ) );
        float fogFactor = 1.0 - exp( - eDen * eDen * vFogDepth * vFogDepth );
      #else
        float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
      #endif
      float eFs = max( dot( eFdir, eFogSun.xyz ), 0.0 );
      vec3 eFc = fogColor + eFogGlow.rgb * ( eFogSun.w * ( 0.35 * eFs * eFs + 0.65 * pow( eFs, 10.0 ) ) );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, eFc, fogFactor );
    #endif`;
  C.tonemapping_pars_fragment = C.tonemapping_pars_fragment
    .replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `${TONE_GLSL}
      vec3 CustomToneMapping( vec3 color ) { return townTone( color * toneMappingExposure ); }`);
}
