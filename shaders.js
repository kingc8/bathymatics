"use strict";

/*
 * WebGL 2 / GLSL ES 3.00.
 * Elevation is signed in meters: topography 0..6400,
 * bathymetry -8000..0. Both textures store linear, normalized gray.
 */
const earthCommon = `
const float PI = 3.141592653589793;
const float EARTH_RADIUS = 6371000.0;
uniform sampler2D uTopography;
uniform sampler2D uBathymetry;
uniform vec2 uHeightTexel;
uniform float uScale;
uniform float uRelief;
uniform float uSeaLevel; // metres relative to present-day mean sea level
uniform mat3 uViewRotation;
uniform float uCameraDistance;
uniform float uAtmosphere;

vec2 heightUV(vec2 uv) {
    // The seam wraps in longitude. Choose a common height at each pole.
    if (uv.y <= 0.000001 || uv.y >= 0.999999) uv.x = 0.5;
    return vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0));
}

float elevationMeters(vec2 uv) {
    vec2 p = heightUV(uv);
    float land = textureLod(uTopography, p, 0.0).r * 6400.0;
    float sea = (textureLod(uBathymetry, p, 0.0).r - 1.0) * 8000.0;
    return land + sea;
}

float relativeElevation(vec2 uv) {
    // The source DEM remains fixed; only its relation to the water changes.
    return elevationMeters(uv) - uSeaLevel;
}

float seaRadius() {
    // Apply the SAME exaggeration as the terrain so coastlines agree.
    return 1.0 + uSeaLevel * uRelief / EARTH_RADIUS;
}

vec3 directionFromUV(vec2 uv) {
    float theta = clamp(uv.y, 0.0, 1.0) * PI;
    float longitude = uv.x * 2.0 * PI - PI;
    return vec3(sin(theta)*sin(longitude),cos(theta),sin(theta)*cos(longitude));
}

vec3 terrainPosition(vec2 uv) {
    float height = elevationMeters(uv);
    float r = 1.0 + height * uRelief / EARTH_RADIUS;
    return directionFromUV(uv) * r;
}

vec3 rotateGlobe(vec3 p) {
    return uViewRotation * p;
}

vec3 sunDirection() {
    // Camera-relative key: stays in front as the view orbits.
    return normalize(vec3(-0.26, 0.34, 1.0));
}
`;

const earthVertexSource = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
uniform mat4 uProjection;
${earthCommon}
out vec2 vUV;
out vec3 vViewPosition;
out vec3 vRadial;
void main() {
    vUV = aUV;
    // Vertex shader samples both elevation maps for real radial displacement.
    float elevation = elevationMeters(aUV);
    vec3 displaced = aPosition + normalize(aNormal) * (elevation * uRelief / EARTH_RADIUS);
    vec3 viewPos = rotateGlobe(displaced * uScale) - vec3(0.0,0.0,uCameraDistance);
    vViewPosition = viewPos;
    vRadial = rotateGlobe(aNormal);
    gl_Position = uProjection * vec4(viewPos,1.0);
}
`;

const earthFragmentSource = `#version 300 es
precision highp float;
${earthCommon}
in vec2 vUV;
in vec3 vViewPosition;
in vec3 vRadial;
out vec4 fragColor;

vec3 terrainNormal(vec2 uv) {
    // Four neighboring displaced positions yield tangents and a terrain normal.
    // Wider than one texel to soften quantization in the 8-bit source maps.
    vec2 d = uHeightTexel * 2.5;
    vec3 east = terrainPosition(uv + vec2(d.x, 0.0));
    vec3 west = terrainPosition(uv - vec2(d.x, 0.0));
    vec3 south = terrainPosition(uv + vec2(0.0, d.y));
    vec3 north = terrainPosition(uv - vec2(0.0, d.y));
    vec3 n = cross(south - north, east - west);
    vec3 radial = directionFromUV(uv);
    if (dot(n,n) < 1e-15) return rotateGlobe(radial);
    n = normalize(n);
    if (dot(n,radial) < 0.0) n = -n;
    return normalize(rotateGlobe(n));
}

// Authoring colors are display RGB; lighting is evaluated in linear RGB.
vec3 linearColor(vec3 srgb) {
    return pow(srgb,vec3(2.2));
}

// Hypsometric material: real elevation selects the surface fragment color.
// This is a shader palette, not a photographic albedo/colormap texture.
vec3 elevationColor(float height,vec3 worldDirection) {
    float depth=max(0.0,-height);
    vec3 abyss=linearColor(vec3(0.055,0.14,0.24));
    vec3 deep=linearColor(vec3(0.11,0.25,0.36));
    vec3 shelf=linearColor(vec3(0.18,0.48,0.51));
    vec3 sand=linearColor(vec3(0.83,0.70,0.47));
    vec3 sea=mix(abyss,deep,1.0-smoothstep(2800.0,8000.0,depth));
    sea=mix(sea,shelf,1.0-smoothstep(250.0,3000.0,depth));
    // Keep the shallow shelf visibly aquatic, even when water is hidden.
    sea=mix(sea,linearColor(vec3(0.26,0.60,0.59)),1.0-smoothstep(0.0,220.0,depth));

    float h=max(0.0,height);
    vec3 lowGreen=linearColor(vec3(0.33,0.55,0.25));
    vec3 hillGreen=linearColor(vec3(0.23,0.42,0.19));
    vec3 rock=linearColor(vec3(0.55,0.48,0.36));
    vec3 snow=linearColor(vec3(0.94,0.97,1.0));
    vec3 land=mix(sand,lowGreen,smoothstep(15.0,135.0,h));
    land=mix(land,hillGreen,smoothstep(350.0,1500.0,h));
    land=mix(land,rock,smoothstep(1750.0,3200.0,h));

    // Illustrative latitude-dependent snowline, lower toward the poles.
    float latitude=abs(worldDirection.y);
    float snowline=mix(4000.0,250.0,smoothstep(0.52,0.97,latitude));
    float snowAmount=smoothstep(max(0.0,snowline-200.0),snowline+700.0,h);
    // At an exact zero-height coastline, retain sand.
    land=mix(land,snow,snowAmount*smoothstep(0.0,100.0,h));
    return mix(sea,land,smoothstep(-8.0,8.0,height));
}

void main() {
    float elevation = relativeElevation(vUV);
    vec3 radial = normalize(vRadial);
    vec3 n = terrainNormal(vUV);
    n = normalize(mix(n,radial,0.10));
    vec3 base = elevationColor(elevation,directionFromUV(vUV));
    vec3 v = normalize(-vViewPosition);
    vec3 l = sunDirection();
    float diff = max(dot(n,l),0.0);
    float sunlit = smoothstep(-0.25,0.40,dot(radial,l));
    float halfDot = max(dot(n,normalize(l+v)),0.0);
    float spec = pow(halfDot,40.0) * sunlit * (elevation < 0.0 ? 0.08 : 0.015);
    vec3 color = base * (0.32 + diff * 0.83) + vec3(0.14,0.25,0.38)*spec;

    // FIRST-PASS ATMOSPHERIC RIM: a blue view-angle/Fresnel approximation.
    // Use the radial normal so relief bumps do not create false atmosphere.
    float fresnel = pow(1.0 - clamp(dot(radial,v),0.0,1.0),3.8);
    float daylight = 0.64 + 0.36 * sunlit;
    color += vec3(0.021,0.20,0.67) * fresnel * daylight * uAtmosphere;
    fragColor = vec4(pow(clamp(color,0.0,1.0),vec3(1.0/2.2)),1.0);
}
`;

/*
 * Separate sea-level sphere. It has its own vertex/fragment shaders and
 * uses the same camera, geographic UVs, and elevation samplers as the land.
 */
const oceanVertexSource = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
uniform mat4 uProjection;
${earthCommon}
out vec2 vUV;
out vec3 vWorldDirection;
out vec3 vViewPosition;

void main() {
    vUV=aUV;
    vWorldDirection=aNormal;
    // Lower or raise the water sphere in the same height space as the DEM.
    vec3 viewPos=rotateGlobe(aPosition*(seaRadius()*uScale))-vec3(0.0,0.0,uCameraDistance);
    vViewPosition=viewPos;
    gl_Position=uProjection*vec4(viewPos,1.0);
}
`;

const oceanFragmentSource = `#version 300 es
precision highp float;
${earthCommon}
uniform float uOceanOpacity;
in vec2 vUV;
in vec3 vWorldDirection;
in vec3 vViewPosition;
out vec4 fragColor;

void main() {
    float elevation=relativeElevation(vUV);
    // Never cover terrain above the selected sea level. Re-evaluate
    // every fragment as the user moves the slider.
    if(elevation>=-0.5) discard;
    float depth=-elevation;
    float coverage=smoothstep(0.0,12.0,depth);
    vec3 p=normalize(vWorldDirection);
    // Smooth ocean: the analytic radial normal has no texture tiling,
    // artificial wave gradients, or longitude seam.
    vec3 radial=normalize(rotateGlobe(p));
    vec3 n=radial;
    vec3 v=normalize(-vViewPosition);
    vec3 l=sunDirection();
    float diff=max(dot(n,l),0.0);
    float fresnel=pow(1.0-clamp(dot(n,v),0.0,1.0),5.0);
    float halfDot=max(dot(n,normalize(l+v)),0.0);
    float sunGlint=pow(halfDot,24.0)*0.055; // subtle, broad highlight

    // Sea color varies with the actual seafloor depth, not the mesh relief.
    vec3 deep=vec3(0.007,0.05,0.13);
    vec3 shallow=vec3(0.018,0.31,0.35);
    vec3 color=mix(deep,shallow,exp(-depth/700.0))*(0.63+0.65*diff);
    color=mix(color,vec3(0.055,0.22,0.40),fresnel*0.58);
    color+=vec3(0.67,0.82,1.0)*sunGlint;

    // Continue the same blue horizon atmosphere over the ocean.
    float rim=pow(1.0-clamp(dot(radial,v),0.0,1.0),3.8);
    color+=vec3(0.021,0.20,0.67)*rim*uAtmosphere*0.85;
    fragColor=vec4(pow(clamp(color,0.0,1.0),vec3(1.0/2.2)),
                   clamp(uOceanOpacity*coverage,0.0,1.0));
}
`;

// Full-screen background triangle, no vertex buffers.
const skyVertexSource = `#version 300 es
precision highp float;
out vec2 vNDC;
void main() {
    vec2 p=vec2((gl_VertexID << 1) & 2, gl_VertexID & 2)*2.0-1.0;
    vNDC=p;
    gl_Position=vec4(p,0.0,1.0);
}
`;

const skyFragmentSource = `#version 300 es
precision highp float;
in vec2 vNDC;
out vec4 fragColor;
uniform samplerCube uStars;
uniform mat3 uWorldFromView;
uniform float uAspect;
uniform float uCameraDistance;
uniform float uScale;
uniform float uAtmosphere;
uniform float uRelief;

void main() {
    vec3 ray = normalize(vec3(vNDC.x*uAspect, vNDC.y, -1.0/tan(radians(20.0))));
    // Rotate the view ray into the same world frame as Earth.
    // The infinite-distance cubemap now responds to every camera rotation.
    vec3 worldRay = uWorldFromView * ray;
    vec3 color = pow(texture(uStars,worldRay).rgb,vec3(2.2)) * 0.85;

    // Analytic, thin exponential haze outside the sea-level sphere.
    // This is an artistic atmosphere prototype, not Rayleigh/Mie integration.
    vec3 origin=vec3(0.0,0.0,uCameraDistance);
    float t=max(0.0,-dot(origin,ray));
    vec3 closest=origin+ray*t;
    float r=length(closest)/uScale;
    float outerRelief=uRelief*0.00038;
    float altitude=max(0.0,r-1.0-outerRelief);
    float edge=exp(-altitude*104.0) * (1.0-smoothstep(0.028,0.067,altitude));
    // Restrict the analytic glow to a thin ring, rather than filling the disc.
    edge *= smoothstep(0.975,1.0,r);
    vec3 tangent=closest/max(length(closest),0.00001);
    float day=0.64+0.36*smoothstep(-0.25,0.40,dot(tangent,normalize(vec3(-0.26,0.34,1.0))));
    color+=vec3(0.012,0.105,0.43)*edge*day*uAtmosphere*0.7;
    fragColor=vec4(pow(clamp(color,0.0,1.0),vec3(1.0/2.2)),1.0);
}
`;
