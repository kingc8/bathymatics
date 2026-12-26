"use strict";

/*
 * Quaternion trackball camera. q rotates world-space vectors into view space.
 * All increments are applied in view space; there is no fixed "up" vector,
 * latitude clamp, Euler pitch limit or pole singularity.
 */
const CameraMath = (() => {
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = (a,b) => [
    a[1]*b[2]-a[2]*b[1],
    a[2]*b[0]-a[0]*b[2],
    a[0]*b[1]-a[1]*b[0]
  ];
  const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const unit = a => {
    const n = Math.hypot(...a);
    return n > 1e-15 ? a.map(x => x/n) : [0,0,1];
  };
  function normalizeQuaternion(q) {
    const n = Math.hypot(...q);
    return n > 1e-15 ? q.map(x => x/n) : [0,0,0,1];
  }
  function multiply(a,b) {
    const [x,y,z,w]=a, [X,Y,Z,W]=b;
    return normalizeQuaternion([
      w*X + x*W + y*Z - z*Y,
      w*Y - x*Z + y*W + z*X,
      w*Z + x*Y - y*X + z*W,
      w*W - x*X - y*Y - z*Z
    ]);
  }
  function axisAngle(axis, angle) {
    const a=unit(axis), half=angle*0.5, s=Math.sin(half);
    return normalizeQuaternion([a[0]*s,a[1]*s,a[2]*s,Math.cos(half)]);
  }
  function fromUnitVectors(a,b) {
    const d=Math.max(-1,Math.min(1,dot(a,b)));
    if (d < -0.999999) {
      const axis=unit(cross(a,Math.abs(a[0])<0.8 ? [1,0,0] : [0,1,0]));
      return axisAngle(axis,Math.PI);
    }
    return normalizeQuaternion([...cross(a,b),1+d]);
  }
  // Scale an incremental rotation (identity-to-delta slerp).
  function scaleRotation(q, factor) {
    q=normalizeQuaternion(q);
    if(q[3]<0)q=q.map(x=>-x);
    const angle=2*Math.acos(Math.max(-1,Math.min(1,q[3])));
    if(angle<1e-10) return [0,0,0,1];
    return axisAngle(q.slice(0,3),angle*factor);
  }
  // Hyperbolic continuation lets the trackball keep moving freely near edges.
  function trackballVector(x,y,rect) {
    const r=Math.max(1,Math.min(rect.width,rect.height)*0.46);
    const sx=(x-(rect.left+rect.width/2))/r;
    const sy=((rect.top+rect.height/2)-y)/r;
    const d=sx*sx+sy*sy;
    const z=d<=0.5 ? Math.sqrt(1-d) : 0.5/Math.sqrt(d);
    return unit([sx,sy,z]);
  }
  function toMatrix(q) {
    const [x,y,z,w]=normalizeQuaternion(q);
    // Column-major mat3, suitable for uniformMatrix3fv(..., false, m).
    return new Float32Array([
      1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y),
      2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x),
      2*(x*z+w*y),2*(y*z-w*x),1-2*(x*x+y*y)
    ]);
  }
  function transpose(m) {
    return new Float32Array([m[0],m[3],m[6],m[1],m[4],m[7],m[2],m[5],m[8]]);
  }
  function directionToUV(d) {
    return [
      ((Math.atan2(d[0],d[2])/(2*Math.PI)+0.5)%1+1)%1,
      Math.acos(Math.max(-1,Math.min(1,d[1])))/Math.PI
    ];
  }
  function directionFromUV(u,v) {
    const theta=v*Math.PI,lon=(u-0.5)*2*Math.PI;
    return [Math.sin(theta)*Math.sin(lon),Math.cos(theta),Math.sin(theta)*Math.cos(lon)];
  }
  // Exactly mimic normalized linear-filtered R8 texture sampling.
  function sampleR8(texture,u,v) {
    if(v<=0.000001 || v>=0.999999)u=0.5;
    u=((u%1)+1)%1;v=Math.max(0,Math.min(1,v));
    const x=u*texture.width-0.5,y=v*texture.height-0.5;
    const ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
    const at=(px,py)=>texture.gray[
      Math.max(0,Math.min(texture.height-1,py))*texture.width+
      ((px%texture.width+texture.width)%texture.width)
    ]/255;
    const a=at(ix,iy)*(1-fx)+at(ix+1,iy)*fx;
    const b=at(ix,iy+1)*(1-fx)+at(ix+1,iy+1)*fx;
    return a*(1-fy)+b*fy;
  }
  function rayTriangleRadius(direction,a,b,c) {
    const e1=sub(b,a),e2=sub(c,a);
    const h=cross(direction,e2),det=dot(e1,h);
    if(Math.abs(det)<1e-14)return null;
    const inv=1/det,s=a.map(x=>-x);
    const u=dot(s,h)*inv;
    const q=cross(s,e1),v=dot(direction,q)*inv;
    const t=dot(e2,q)*inv;
    return u>=-1e-5 && v>=-1e-5 && u+v<=1+1e-5 && t>0 ? t : null;
  }
  // Intersect the center-to-camera ray with the actual displaced mesh triangle.
  // This avoids zooming through land or seafloor when relief is exaggerated.
  function surfaceRadius(direction,longitudeSegments,latitudeSegments,topo,bathy,exaggeration) {
    direction=unit(direction);
    const [u,v]=directionToUV(direction);
    const ix=Math.max(0,Math.min(longitudeSegments-1,Math.floor(u*longitudeSegments)));
    const iy=Math.max(0,Math.min(latitudeSegments-1,Math.floor(v*latitudeSegments)));
    const vertex=(x,y)=>{
      const U=x/longitudeSegments,V=y/latitudeSegments;
      const meters=sampleR8(topo,U,V)*6400+(sampleR8(bathy,U,V)-1)*8000;
      const radius=1+meters*exaggeration/6371000;
      return directionFromUV(U,V).map(n=>n*radius);
    };
    const a=vertex(ix,iy),b=vertex(ix+1,iy),c=vertex(ix,iy+1),d=vertex(ix+1,iy+1);
    const hits=[];
    if(iy!==0)hits.push(rayTriangleRadius(direction,a,c,b));
    if(iy!==latitudeSegments-1)hits.push(rayTriangleRadius(direction,b,c,d));
    const valid=hits.filter(x=>x!==null);
    if(valid.length)return Math.max(...valid);
    // Numerical fallback at exact seams and poles: conservative local bound.
    return Math.max(...[a,b,c,d].map(p=>Math.hypot(...p)));
  }
  const MAX_STANDOFF=12, MIN_STANDOFF=0.0015, ZOOM_MAX=1000;
  const LOG_RANGE=Math.log(MAX_STANDOFF/MIN_STANDOFF);
  const standoffFromZoom=z=>MAX_STANDOFF*Math.exp(-Math.max(0,Math.min(ZOOM_MAX,z))/ZOOM_MAX*LOG_RANGE);
  const zoomFromStandoff=d=>Math.max(0,Math.min(ZOOM_MAX,ZOOM_MAX*Math.log(MAX_STANDOFF/Math.max(MIN_STANDOFF,d))/LOG_RANGE));
  return {dot,cross,unit,multiply,axisAngle,fromUnitVectors,scaleRotation,trackballVector,toMatrix,transpose,directionToUV,directionFromUV,sampleR8,surfaceRadius,standoffFromZoom,zoomFromStandoff,MAX_STANDOFF,MIN_STANDOFF,ZOOM_MAX};
})();
