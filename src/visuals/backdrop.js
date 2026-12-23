// Daily-seeded WebGL slime: each battle day gets its own irregular sculpture.
export function initBackdrop(canvas, getAudioEnergy) {
  const gl = canvas.getContext('webgl');
  let mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
  let viewOffset = 0;
  let targetViewOffset = 0;
  let seed = 1;
  let targetSeed = 1;

  window.addEventListener('mousemove', (e) => {
    mouse.tx = e.clientX / window.innerWidth;
    mouse.ty = 1.0 - e.clientY / window.innerHeight;
  });

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    if (gl) gl.viewport(0, 0, canvas.width, canvas.height);
  }
  window.addEventListener('resize', resize);
  resize();

  if (!gl) return { setView: () => {}, setSeed: () => {} };

  const vs = `
    attribute vec2 p;
    void main() { gl_Position = vec4(p, 0.0, 1.0); }
  `;

  const fs = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec2 u_mouse;
    uniform float u_audio;
    uniform float u_view;
    uniform float u_seed;

    mat2 rot(float a) {
      float s = sin(a), c = cos(a);
      return mat2(c, -s, s, c);
    }

    float hash(float n) {
      return fract(sin(n) * 43758.5453123);
    }

    float hash2(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    float noise(vec3 p) {
      vec3 i = floor(p);
      vec3 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n = i.x + i.y * 57.0 + i.z * 113.0;
      return mix(
        mix(mix(hash(n), hash(n + 1.0), f.x), mix(hash(n + 57.0), hash(n + 58.0), f.x), f.y),
        mix(mix(hash(n + 113.0), hash(n + 114.0), f.x), mix(hash(n + 170.0), hash(n + 171.0), f.x), f.y),
        f.z
      );
    }

    float fbm(vec3 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * noise(p);
        p = p * 2.07 + vec3(1.7, 9.2, 3.1);
        a *= 0.5;
      }
      return v;
    }

    float smin(float a, float b, float k) {
      float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
      return mix(b, a, h) - k * h * (1.0 - h);
    }

    float sdSphere(vec3 p, float r) {
      return length(p) - r;
    }

    float map(vec3 p) {
      float seed = u_seed;
      vec3 q = p;
      q.x -= u_view * 0.7;
      q.xy *= rot(u_time * 0.11 + (u_mouse.x - 0.5) * 0.65 + hash(seed + 1.2) * 6.28);
      q.yz *= rot(u_time * 0.08 + (u_mouse.y - 0.5) * 0.55 + hash(seed + 4.8) * 6.28);

      float t = u_time;
      vec3 c1 = vec3(
        sin(t * 0.37 + seed) * (0.42 + hash(seed + 2.0) * 0.55),
        cos(t * 0.29 + seed * 0.7) * (0.28 + hash(seed + 3.0) * 0.42),
        sin(t * 0.23 + seed * 1.3) * 0.34
      );
      vec3 c2 = vec3(
        cos(t * 0.31 + seed * 1.7) * (0.62 + hash(seed + 5.0) * 0.48),
        sin(t * 0.27 + seed * 0.4) * (0.46 + hash(seed + 6.0) * 0.38),
        cos(t * 0.19 + seed) * 0.42
      );
      vec3 c3 = vec3(
        sin(t * 0.21 + seed * 2.2) * (0.78 + hash(seed + 8.0) * 0.36),
        cos(t * 0.33 + seed * 1.1) * (0.52 + hash(seed + 9.0) * 0.3),
        sin(t * 0.26 + seed * 0.8) * 0.5
      );
      vec3 c4 = vec3(
        cos(t * 0.18 + seed * 0.5) * (0.34 + hash(seed + 11.0) * 0.7),
        sin(t * 0.24 + seed * 1.9) * (0.7 + hash(seed + 12.0) * 0.25),
        cos(t * 0.29 + seed * 1.4) * 0.38
      );

      float r1 = 0.52 + hash(seed + 13.0) * 0.22 + u_audio * 0.12;
      float r2 = 0.32 + hash(seed + 14.0) * 0.2 + u_audio * 0.08;
      float r3 = 0.28 + hash(seed + 15.0) * 0.22;
      float r4 = 0.22 + hash(seed + 16.0) * 0.18;

      float d = sdSphere(q - c1, r1);
      d = smin(d, sdSphere(q - c2, r2), 0.52 + hash(seed + 17.0) * 0.28);
      d = smin(d, sdSphere(q - c3, r3), 0.48 + hash(seed + 18.0) * 0.26);
      if (hash(seed + 19.0) > 0.28) {
        d = smin(d, sdSphere(q - c4, r4), 0.44);
      }

      float warp = fbm(q * (1.15 + hash(seed + 20.0) * 0.7) + vec3(seed * 0.17, t * 0.12, seed));
      d -= (warp - 0.48) * (0.18 + hash(seed + 21.0) * 0.14);
      return d;
    }

    vec3 calcNormal(vec3 p) {
      vec2 e = vec2(0.002, 0.0);
      return normalize(vec3(
        map(p + e.xyy) - map(p - e.xyy),
        map(p + e.yxy) - map(p - e.yxy),
        map(p + e.yyx) - map(p - e.yyx)
      ));
    }

    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
      vec3 ro = vec3(0.0, 0.0, 4.15);
      vec3 rd = normalize(vec3(uv, -1.32));

      float t = 0.0;
      bool hit = false;
      for (int i = 0; i < 72; i++) {
        vec3 p = ro + rd * t;
        float d = map(p);
        if (d < 0.002) { hit = true; break; }
        if (t > 10.0) break;
        t += d;
      }

      vec3 bg = mix(vec3(0.032, 0.022, 0.052), vec3(0.068, 0.036, 0.118), uv.y + 0.5);
      vec3 col = bg;

      if (hit) {
        vec3 p = ro + rd * t;
        vec3 n = calcNormal(p);
        vec3 l1 = normalize(vec3(1.6, 2.2, 2.4));
        vec3 l2 = normalize(vec3(-2.0, -1.2, 1.0));
        float diff = max(dot(n, l1), 0.0);
        float back = max(dot(n, l2), 0.0) * 0.35;
        float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.1);

        vec3 baseCol = vec3(0.22, 0.09, 0.42);
        vec3 rimCol = vec3(0.78, 0.56, 0.99);
        col = baseCol * (0.32 + diff * 0.85 + back) + rimCol * fres * (1.15 + u_audio * 0.95);
      }

      float grain = (hash2(gl_FragCoord.xy + fract(u_time)) - 0.5) * 0.025;
      gl_FragColor = vec4(col + grain, 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn(gl.getShaderInfoLog(s));
    }
    return s;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'u_res');
  const uTime = gl.getUniformLocation(prog, 'u_time');
  const uMouse = gl.getUniformLocation(prog, 'u_mouse');
  const uAudio = gl.getUniformLocation(prog, 'u_audio');
  const uView = gl.getUniformLocation(prog, 'u_view');
  const uSeed = gl.getUniformLocation(prog, 'u_seed');

  const start = performance.now();
  function frame(now) {
    mouse.x += (mouse.tx - mouse.x) * 0.06;
    mouse.y += (mouse.ty - mouse.y) * 0.06;
    viewOffset += (targetViewOffset - viewOffset) * 0.065;
    seed += (targetSeed - seed) * 0.04;

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, (now - start) * 0.001);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    gl.uniform1f(uAudio, getAudioEnergy());
    gl.uniform1f(uView, viewOffset);
    gl.uniform1f(uSeed, seed);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setView: (v) => { targetViewOffset = v; },
    setSeed: (v) => { targetSeed = Number(v) || 0; },
  };
}
