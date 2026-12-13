// Unified Single-Theme WebGL GLSL 3D Sculptural Violet Backdrop (OffPossible-inspired)
export function initBackdrop(canvas, getAudioEnergy) {
  const gl = canvas.getContext('webgl');
  let mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
  let viewOffset = 0;
  let targetViewOffset = 0;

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

  if (!gl) return { setView: () => {} };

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

    mat2 rot(float a) {
      float s = sin(a), c = cos(a);
      return mat2(c, -s, s, c);
    }

    float smin(float a, float b, float k) {
      float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
      return mix(b, a, h) - k * h * (1.0 - h);
    }

    float sdTorus(vec3 p, vec2 t) {
      vec2 q = vec2(length(p.xz) - t.x, p.y);
      return length(q) - t.y;
    }

    float map(vec3 p) {
      vec3 q = p;
      q.x -= u_view * 0.7;
      q.xy *= rot(u_time * 0.13 + (u_mouse.x - 0.5) * 0.7);
      q.yz *= rot(u_time * 0.10 + (u_mouse.y - 0.5) * 0.6);

      float d1 = sdTorus(q, vec2(1.18 + u_audio * 0.22, 0.32));
      vec3 s1 = q - vec3(sin(u_time * 0.48) * 1.12, cos(u_time * 0.38) * 0.62, 0.28);
      float d2 = length(s1) - (0.56 + u_audio * 0.16);
      vec3 s2 = q + vec3(cos(u_time * 0.34) * 1.18, sin(u_time * 0.42) * 0.68, -0.38);
      float d3 = length(s2) - 0.46;

      return smin(smin(d1, d2, 0.78), d3, 0.78);
    }

    vec3 calcNormal(vec3 p) {
      vec2 e = vec2(0.002, 0.0);
      return normalize(vec3(
        map(p + e.xyy) - map(p - e.xyy),
        map(p + e.yxy) - map(p - e.yxy),
        map(p + e.yyx) - map(p - e.yyx)
      ));
    }

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
      vec3 ro = vec3(0.0, 0.0, 3.65);
      vec3 rd = normalize(vec3(uv, -1.35));

      float t = 0.0;
      bool hit = false;
      for (int i = 0; i < 64; i++) {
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

      // Subtle analog studio grain
      float grain = (hash(gl_FragCoord.xy + fract(u_time)) - 0.5) * 0.025;
      gl_FragColor = vec4(col + grain, 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  }

  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(prog, 'u_res');
  const uTime = gl.getUniformLocation(prog, 'u_time');
  const uMouse = gl.getUniformLocation(prog, 'u_mouse');
  const uAudio = gl.getUniformLocation(prog, 'u_audio');
  const uView = gl.getUniformLocation(prog, 'u_view');

  const start = performance.now();
  function frame(now) {
    mouse.x += (mouse.tx - mouse.x) * 0.06;
    mouse.y += (mouse.ty - mouse.y) * 0.06;
    viewOffset += (targetViewOffset - viewOffset) * 0.065;

    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, (now - start) * 0.001);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    gl.uniform1f(uAudio, getAudioEnergy());
    gl.uniform1f(uView, viewOffset);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    setView: (v) => { targetViewOffset = v; },
  };
}
