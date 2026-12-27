export const groups = [
  ["Czaszka", ["Szerokość", "Głębokość", "Kości policzkowe", "Żuchwa", "Broda"]],
  ["Oczy", ["Rozstaw", "Wysokość", "Otwarcie", "Łuk brwiowy"]],
  ["Nos", ["Długość", "Szerokość", "Wysunięcie"]],
  ["Usta i uszy", ["Położenie ust", "Szerokość ust", "Pełność warg", "Odstawanie uszu"]],
] as const;
export const presets = {
  "Kanciasta": [55,50,62,69,55,50,50,43,65,56,47,63,50,50,40,43],
  "Owalna": [44,48,53,24,29,55,54,69,23,42,37,42,54,49,65,32],
  "Szeroka": [83,69,74,85,80,61,44,35,80,66,79,73,45,68,57,65],
};

// Wspólne dla edytora i postaci Powidok3D. s.shape zawiera cztery wektory parametrów 0…1.
export const headGeometry = /* wgsl */ `
fn bell(x:f32) -> f32 { return exp(-x*x); }
fn spot(x:f32,y:f32) -> f32 { return exp(-x*x-y*y); }
fn eyeX() -> f32 { return 0.21 + s.shape[1].y * 0.165; }
fn eyeY() -> f32 { return -0.095 + s.shape[1].z * 0.19; }
fn mouthY() -> f32 { return -0.69 + s.shape[3].x * 0.21; }
fn noseY() -> f32 { return -0.22 - 0.22*s.shape[2].y; }
fn lipWidth() -> f32 { return 0.17 + s.shape[3].y * 0.16; }
fn face(x:f32,y:f32) -> f32 {
  let e = s.shape[1];
  let n = s.shape[2];
  let l = s.shape[3];
  let dx = x - eyeX();
  let dy = y - eyeY() - 0.10*dx;
  let ny = y - noseY();
  let nw = 0.07 + n.z*0.095;
  let mx = x / lipWidth();
  let my = y-mouthY()+0.014*mx*mx;
  var d = 0.0;
  // Oczodół, powieki, łuk brwiowy i kość jarzmowa.
  d -= 0.122 * spot(dx/0.204,dy/0.133);
  d += 0.105 * spot(dx/0.135,dy/(0.073+0.032*e.w));
  let lid = (0.029+0.055*e.w)*(1.0-dx*dx/0.025);
  let border = max(dy-lid,-dy-0.78*lid);
  d += 0.016*bell((border-0.012)/0.014)*bell(dx/0.19);
  d -= 0.015*bell((border-0.039)/0.014)*bell(dx/0.16);
  d += (0.034+n.x*0.082)*spot(dx/0.22,(dy-0.134-0.036*bell(dx/0.14))/0.072);
  d += 0.086*s.shape[0].z*spot((x-0.384)/0.195,(y+0.18)/0.146);
  d -= 0.038*spot((x-0.431)/0.14,(y+0.43)/0.17);
  // Grzbiet i skrzydełka nosa.
  let h = clamp((0.16-y)/(0.16-noseY()),0.0,1.0);
  d += (0.080+0.145*n.w)*h*bell(x/(nw*0.81)) * smoothstep(-0.108,0.025,ny);
  d += (0.043+0.052*n.w)*spot(x/nw,ny/0.072);
  d += 0.085*spot((x-nw*0.92)/(nw*0.54),(ny+0.022)/0.045);
  d -= 0.033*spot((x-nw*0.66)/(nw*0.32),(ny+0.049)/0.017);
  d += 0.016*spot((x-0.039)/0.022,(ny+0.115)/0.062);
  // Okolica ust i bródka.
  d += 0.055*spot(x/0.26,my/0.17);
  d += (0.024+l.z*0.046)*bell(mx*1.35)*(bell((my-0.027)/0.027)+bell((my+0.037)/0.036));
  d -= 0.018*spot(mx*1.52,my/0.012);
  d -= 0.038*spot(x/0.18,(my+0.117)/0.052);
  d += (0.045+0.095*s.shape[1].x)*spot(x/0.24,(y+0.836)/0.119);
  return d;
}

fn headPoint(part:u32,a:f32,t:f32) -> vec3f {
  let y = 2.0*t-1.0;
  let u = sin(a);
  let v = cos(a);
  let b = s.shape[0];
  let width = 0.57+0.21*b.x;
  let depth = 0.75+0.27*b.y;
  var p:vec3f;
  if(part==0u){
    let skull = sqrt(max(0.0,1.0-pow(max(0.0,(y-0.21)/0.79),2.3)));
    let jaw = mix(0.62+0.39*b.w,1.0,smoothstep(-0.75,-0.14,y));
    let chin = pow(smoothstep(-1.0,-0.54,y),0.21);
    let radius = skull * jaw * chin;
    let x = width*u*radius*(1.0+0.065*b.z*bell((y+0.17)/0.14));
    let front = max(0.0,v);
    let back = 1.0-0.97*pow(max(0.0,-y),1.64);
    let z = mix(0.48,-0.115+depth*skull*select(v*back,0.91*pow(front,0.72),v>0.0),chin);
    let lift = 0.27*pow(1.0-front,1.6)*(1.0-smoothstep(-1.0,0.04,y))*chin;
    p = vec3f(x,y+lift,z+smoothstep(0.0,0.64,v)*face(abs(x),y)*radius);
  } else if(part==1u){
    let flare = 1.0-smoothstep(0.0,0.33,t);
    p = vec3f(u*(0.39+0.54*flare),-1.59+1.36*t,-0.18+v*(0.42+0.13*flare));
  } else {
    let side = select(-1.0,1.0,part==3u);
    let r = sqrt(max(0.0,1.0-y*y));
    let ear = u*r;
    let rim = bell((length(vec2f(ear,y))-0.78)/0.14);
    p = vec3f(side*(width*0.95+0.048+0.042*y)+(0.083+0.104*s.shape[3].w)*ear,
      -0.105+0.255*y,-0.048-0.036*y+0.113*v*r+0.045*rim*max(v,0.0));
  }
  return p;
}
`;

export const columns = 256;
export const rows = 192;
export const parts = 4;
export const count = columns * (rows + 1) * parts;
const preview = /* wgsl */ `
const W = ${columns}u;
const H = ${rows}u;
const N = W * (H + 1u);
struct Settings {
  shape: array<vec4f, 4>,
  camera: vec4f,
  style: vec4f,
}
@group(0) @binding(0) var<uniform> s: Settings;
@group(0) @binding(1) var<storage, read_write> mesh: array<vec4f>;
@group(0) @binding(2) var<storage, read> points: array<vec4f>;

@compute @workgroup_size(64)
fn generate(@builtin(global_invocation_id) id:vec3u) {
  let i = id.x;
  if(i>=${count}u){return;}
  let part = i/N;
  let a = 6.2831853 * (f32(i%W)/f32(W)-0.5);
  let t = f32((i%N)/W)/f32(H);
  mesh[i] = vec4f(headPoint(part,a,t),f32(part));
}

struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec4f,
  @location(1) normal: vec3f,
}
fn rotate(p:vec3f) -> vec3f {
  let c = cos(s.camera.x);
  let a = sin(s.camera.x);
  let v = vec3f(c*p.x-a*p.z,p.y,a*p.x+c*p.z);
  return vec3f(v.x,cos(s.camera.y)*v.y-sin(s.camera.y)*v.z,sin(s.camera.y)*v.y+cos(s.camera.y)*v.z);
}
@vertex fn vertex(@builtin(vertex_index) index:u32) -> Vertex {
  let corner = array<u32,6>(0u,1u,2u,2u,1u,3u)[index%6u];
  let cell = index/6u;
  let row = cell/W + cell/(W*H) + corner/2u;
  let id = row*W + (cell+corner%2u)%W;
  let p = points[id];
  let i = clamp((id%N)/W,1u,H-1u)*W + id%W + id/N*N;
  let dx = points[i-i%W+(i+1u)%W].xyz - points[i-i%W+(i+W-1u)%W].xyz;
  let dy = points[i+W].xyz - points[i-W].xyz;
  let q = rotate(p.xyz);
  var o:Vertex;
  o.pos = p;
  o.normal = rotate(normalize(cross(dx,dy)));
  o.clip = vec4f(q.x/s.camera.z,(q.y+0.08),0.0,1.0);
  o.clip = vec4f(o.clip.xy*s.camera.w,0.5-q.z*0.2,1.0);
  return o;
}

@fragment fn fragment(in:Vertex) -> @location(0) vec4f {
  let n = normalize(in.normal);
  let light = dot(n,normalize(vec3f(-0.56,0.77,0.67)));
  let ramp = 0.73+0.25*light+0.09*smoothstep(-0.03,0.025,light);
  let base = headColor(in.pos.xyz,in.pos.w);
  let edge = pow(1.0-clamp(n.z,0.0,1.0),3.0);
  return vec4f(base*ramp+0.103*edge,1.0);
}
`;

export const headMaterial = /* wgsl */ `
fn ink(d:f32) -> f32 {return 1.0-smoothstep(-0.0025,0.0025,d);}
fn headColor(p:vec3f,part:f32) -> vec3f {
  let x = abs(p.x);
  let y = p.y;
  var base = vec3f(0.93,0.71,0.565);
  let dark = vec3f(0.145,0.094,0.095);
  if(part<0.5){
    let dx = x-eyeX();
    let dy = y-eyeY()-dx*0.1;
    if(p.z>0.17){
      let a = dx/0.158;
      let h = (0.029+0.055*s.shape[1].w)*(1.0-a*a);
      let lid = max(dy-h,-dy-0.78*h);
      let iris = length(vec2f(dx,y-eyeY()-0.009));
      var eye = mix(vec3f(0.97,0.934,0.87),dark,ink(iris-0.061));
      eye = mix(eye,vec3f(0.22,0.39,0.405),ink(iris-0.051));
      eye = mix(eye,dark,ink(iris-0.029));
      eye = mix(eye,vec3f(1.0),ink(length(vec2f(p.x-sign(p.x)*eyeX()+0.018,y-eyeY()-0.025))-0.012));
      base = mix(base,dark,ink(lid-select(0.005,0.014,dy>0.0)));
      base = mix(base,eye,ink(lid));
      let brow = dy-0.123-0.037*bell((dx-0.063)/0.12)-0.23*(s.shape[2].x-0.5)*dx;
      base = mix(base,dark,ink(abs(brow)-0.038*(1.0-pow(abs(dx+0.014)/0.209,4.0))*clamp(0.82-dx*2.7,0.22,1.0)));
      let mx = x/lipWidth();
      let my = y-mouthY()+0.014*mx*mx;
      base = mix(base,vec3f(0.735,0.41,0.335),0.72*ink(abs(my)-0.059*(1.0-mx*mx)*(0.65+s.shape[3].z)));
      base = mix(base,dark,ink(abs(my)-0.008*(1.0-pow(mx,6.0))));
      base *= 1.0-0.58*spot((x-0.68*(0.07+s.shape[2].z*0.095))/0.034,(y-noseY()+0.048)/0.016);
    }
    let line = 0.49-0.022*bell(x/0.12)-0.95*(1.0-smoothstep(-0.38,0.42,p.z))+0.04*x;
    if(s.style.y>0.5 && y>line){
      let strand = sin(95.0*p.x+20.0*y+7.0*p.z);
      base = vec3f(0.215,0.157,0.135)*(1.0+0.058*strand+0.23*bell((y-0.76)/0.14));
    }
  } else if(part<1.5) {
    base *= 0.83;
  }
  if(s.style.x>0.5){base=vec3f(0.82,0.786,0.728);}
  return base;
}
`;
export const shader = preview + headGeometry + headMaterial;
