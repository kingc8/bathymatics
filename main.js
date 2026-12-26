"use strict";
(() => {
  const canvas = document.getElementById("scene");
  const viewport = document.getElementById("viewport");
  const status = document.getElementById("status");
  const hint = document.getElementById("hint");
  const scale = document.getElementById("scale");
  const seaLevel = document.getElementById("sea-level");
  const seaToday = document.getElementById("sea-today");
  const sea15k = document.getElementById("sea-15k");
  const LAST_ICE_AGE_PRESET = -105; // approx. global mean sea level ~15 ka BP
  const EARTH_RADIUS_M = 6371000;
  const zoom = document.getElementById("zoom");
  const relief = document.getElementById("relief");
  const atmosphere = document.getElementById("atmosphere");
  const oceanOpacity = document.getElementById("ocean");
  const reset = document.getElementById("reset");
  const controls = [seaLevel, seaToday, sea15k, scale, zoom, relief, atmosphere, oceanOpacity, reset];
  const defaultOrientation = CameraMath.multiply(
    CameraMath.axisAngle([1,0,0],0.17),
    CameraMath.axisAngle([0,1,0],-0.24)
  );
  const defaultZoom = String(Math.round(CameraMath.zoomFromStandoff(4.5)));
  zoom.value=defaultZoom;
  let orientation = defaultOrientation.slice();

  function showError(message) {
    status.textContent = message;
    status.classList.add("failed");
    status.hidden = false;
    controls.forEach(el => { el.disabled = true; });
    hint.hidden = true;
  }

  function createSphere(longitudes, latitudes) {
    const vertices = new Float32Array((longitudes + 1) * (latitudes + 1) * 8);
    const indices = new Uint32Array(6 * longitudes * (latitudes - 1));
    const stride = longitudes + 1;
    const cosLon = new Float32Array(stride), sinLon = new Float32Array(stride);
    for (let x=0;x<=longitudes;x++) {
      const lon=x/longitudes*2*Math.PI-Math.PI;
      cosLon[x]=Math.cos(lon);sinLon[x]=Math.sin(lon);
    }
    let i=0,j=0;
    for (let y=0;y<=latitudes;y++) {
      const v=y/latitudes,theta=v*Math.PI,st=Math.sin(theta),ct=Math.cos(theta);
      for(let x=0;x<=longitudes;x++) {
        const u=x/longitudes,px=st*sinLon[x],py=ct,pz=st*cosLon[x];
        vertices[i++]=px; vertices[i++]=py; vertices[i++]=pz;
        vertices[i++]=px; vertices[i++]=py; vertices[i++]=pz;
        vertices[i++]=u; vertices[i++]=v;
      }
    }
    for(let y=0;y<latitudes;y++)for(let x=0;x<longitudes;x++){
      const a=y*stride+x,b=a+1,c=a+stride,d=c+1;
      if(y!==0){indices[j++]=a;indices[j++]=c;indices[j++]=b;}
      if(y!==latitudes-1){indices[j++]=b;indices[j++]=c;indices[j++]=d;}
    }
    return {vertices,indices,longitudes,latitudes};
  }

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || "GLSL shader compilation failed.");
    }
    return shader;
  }

  function createProgram(gl, vertexSource, fragmentSource) {
    const vertex = compile(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "GLSL program link failed.");
    }
    return program;
  }

  function uniformLocations(gl, program, names) {
    return Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
  }

  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) / (near - far), -1,
      0, 0, (2 * far * near) / (near - far), 0
    ]);
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not load " + url));
      img.src = url;
    });
  }

  function imageCanvas(image, maximum) {
    const ratio = Math.min(1, maximum / Math.max(image.width, image.height));
    const width = Math.max(1, Math.floor(image.width * ratio));
    const height = Math.max(1, Math.floor(image.height * ratio));
    const tmp = document.createElement("canvas");
    tmp.width = width;
    tmp.height = height;
    const ctx = tmp.getContext("2d", {willReadFrequently: true});
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, width, height);
    return {canvas: tmp, ctx, width, height};
  }

  function uploadHeight(gl, image, maximum) {
    // The NASA images are 8-bit grayscale. Store each as a single linear R8
    // channel (rather than RGBA or sRGB). This retains the source precision.
    const imageData = imageCanvas(image, maximum);
    const {ctx, width, height} = imageData;
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const gray = new Uint8Array(width * height);
    for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4];
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, gray);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return {texture, width, height, gray};
  }

  function uploadCubemap(gl, images) {
    // Files use the WebGL cube-face orientation and top-down pixel rows.
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    const max = gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE);
    for(let i = 0; i < images.length; i++) {
      const image = images[i];
      const src = image.width > max ? imageCanvas(image, max).canvas : image;
      gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    return texture;
  }

  async function init() {
    // The browser controls adapter selection; this is only a preference.
    const gl = canvas.getContext("webgl2", {
      antialias: true, alpha: false, powerPreference: "high-performance"
    });
    if (!gl) {
      showError("WebGL 2 is unavailable. Try a modern browser with hardware acceleration enabled.");
      return;
    }
    controls.forEach(el => {el.disabled = true;});
    try {
      // Diagnostic only; no logging to a server. Some privacy settings hide
      // the real renderer string, in which case do not assume anything.
      let renderer = "";
      try {
        const debug = gl.getExtension("WEBGL_debug_renderer_info");
        renderer = String(gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || "");
      } catch (_) { /* optional debug extension unavailable */ }
      const software = /swiftshader|llvmpipe|softpipe|software rasterizer|software renderer|microsoft basic render/i.test(renderer);
      console.info("Bathymatics WebGL renderer:", renderer || "not disclosed");
      if(software) {
        document.getElementById("gpu-warning").hidden=false;
        console.warn("Software rendering detected; using a smaller backbuffer and mesh.");
      }
      const [topoImage, bathImage, ...starImages] = await Promise.all([
        "./assets/topography.png", "./assets/bathymetry.png",
        ...["px","nx","py","ny","pz","nz"].map(face => "./assets/stars/" + face + ".jpg")
      ].map(loadImage));

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const maximum = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const height = uploadHeight(gl, topoImage, maximum);
      const bathy = uploadHeight(gl, bathImage, maximum);
      const stars = uploadCubemap(gl, starImages);

      const earth = createProgram(gl, earthVertexSource, earthFragmentSource);
      const sky = createProgram(gl, skyVertexSource, skyFragmentSource);
      const ocean = createProgram(gl,oceanVertexSource,oceanFragmentSource);
      const eu = uniformLocations(gl, earth, [
        "uProjection","uScale","uRelief","uViewRotation","uCameraDistance","uHeightTexel",
        "uTopography","uBathymetry","uAtmosphere","uSeaLevel"
      ]);
      const su = uniformLocations(gl, sky, [
        "uStars","uAspect","uCameraDistance","uScale","uAtmosphere","uRelief","uWorldFromView"
      ]);
      const ou = uniformLocations(gl,ocean,[
        "uProjection","uViewRotation","uCameraDistance","uScale","uAtmosphere","uSeaLevel","uRelief",
        "uTopography","uBathymetry","uOceanOpacity"
      ]);

      const compact = software || window.matchMedia("(max-width: 640px)").matches;
      function uploadSphere(longitudes,latitudes) {
        const mesh=createSphere(longitudes,latitudes);
        const vao=gl.createVertexArray();
        gl.bindVertexArray(vao);
        const vbo=gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER,vbo);
        gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STATIC_DRAW);
        const stride=8*Float32Array.BYTES_PER_ELEMENT;
        for(const [loc,size,offset] of [[0,3,0],[1,3,12],[2,2,24]]) {
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc,size,gl.FLOAT,false,stride,offset);
        }
        const ebo=gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ebo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
        return {vao,vbo,ebo,count:mesh.indices.length,longitudes,latitudes};
      }
      // Preserve the original fast orbit mesh, adding a denser mesh on demand
      // for close-ups. Both use exactly the same height sampling and UV layout.
      const orbitMesh=compact?uploadSphere(256,128):uploadSphere(512,256);
      let detailMesh=null;
      const skyVao = gl.createVertexArray();

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, height.texture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, bathy.texture);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, stars);

      gl.useProgram(earth);
      gl.uniform1i(eu.uTopography, 0);
      gl.uniform1i(eu.uBathymetry, 1);
      gl.uniform2f(eu.uHeightTexel, 1 / height.width, 1 / height.height);
      gl.useProgram(sky);
      gl.uniform1i(su.uStars, 2);
      gl.useProgram(ocean);
      gl.uniform1i(ou.uTopography,0);
      gl.uniform1i(ou.uBathymetry,1);

      // No perpetual render loop: hold the last completed canvas frame.
      // User input, resize, or returning to the tab invalidates it once.
      let pending=false;
      let actualAltitude=4.5;
      function render() {
        pending=false;
        if(gl.isContextLost() || document.hidden)return;

        const cssWidth = Math.max(1,viewport.clientWidth);
        const cssHeight = Math.max(1,viewport.clientHeight);
        const dpr = Math.min(window.devicePixelRatio || 1, software ? 1 : 1.7,
          software ? Math.sqrt(900000/(cssWidth*cssHeight)) : Infinity);
        const width = Math.max(1, Math.round(cssWidth * dpr));
        const h = Math.max(1, Math.round(cssHeight * dpr));
        if (canvas.width !== width || canvas.height !== h) {
          canvas.width = width;
          canvas.height = h;
        }
        const aspect = width / h;
        const s = Number(scale.value);
        const e = Number(relief.value);
        const a = Number(atmosphere.value);
        const opacity = Number(oceanOpacity.value);
        const level = Number(seaLevel.value);
        const viewRotation = CameraMath.toMatrix(orientation);
        const worldFromView = CameraMath.transpose(viewRotation);

        // The camera sits on the +Z view axis. Transform it to geographic
        // world space and intersect the exact displaced mesh triangle below it.
        const cameraAbove = [worldFromView[6],worldFromView[7],worldFromView[8]];
        actualAltitude = CameraMath.standoffFromZoom(Number(zoom.value)) / Math.min(1,aspect);
        const useDetail=actualAltitude/s<0.28;
        if(useDetail && !detailMesh) detailMesh=compact?uploadSphere(512,256):uploadSphere(1024,512);
        const sphere=useDetail?detailMesh:orbitMesh;
        const radius = CameraMath.surfaceRadius(cameraAbove,sphere.longitudes,sphere.latitudes,height,bathy,e);
        // With water enabled, keep the camera above the visible sea-level
        // sphere. Drain it to follow the exposed seafloor again.
        const waterRadius=1+level*e/EARTH_RADIUS_M;
        const visibleRadius=opacity>0?Math.max(radius,waterRadius):radius;
        const distance=visibleRadius*s+actualAltitude;
        const near=Math.max(0.00001,Math.min(0.1,actualAltitude*0.08));
        const far=distance+3*s+2;
        const km=Math.round(actualAltitude/s*6371);
        document.getElementById("zoom-value").value=km.toLocaleString("en-US")+" km";

        gl.viewport(0,0,width,h);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.depthFunc(gl.LESS);
        gl.clearColor(0,0,0,1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        // Pass 1: infinite star cubemap and the exterior atmosphere.
        // The inverse of the same camera quaternion rotates sky rays into world space.
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.depthMask(false);
        gl.useProgram(sky);
        gl.bindVertexArray(skyVao);
        gl.uniformMatrix3fv(su.uWorldFromView,false,worldFromView);
        gl.uniform1f(su.uAspect, aspect);
        gl.uniform1f(su.uCameraDistance, distance);
        gl.uniform1f(su.uScale, s);
        gl.uniform1f(su.uRelief, e);
        gl.uniform1f(su.uAtmosphere, a);
        gl.drawArrays(gl.TRIANGLES,0,3);

        // Pass 2: Earth in the same orbital camera, with front-facing light.
        gl.depthMask(true);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.useProgram(earth);
        gl.bindVertexArray(sphere.vao);
        const projection=perspective(40*Math.PI/180,aspect,near,far);
        gl.uniformMatrix4fv(eu.uProjection,false,projection);
        gl.uniformMatrix3fv(eu.uViewRotation,false,viewRotation);
        gl.uniform1f(eu.uScale,s);
        gl.uniform1f(eu.uRelief,e);
        gl.uniform1f(eu.uSeaLevel,level);
        gl.uniform1f(eu.uCameraDistance,distance);
        gl.uniform1f(eu.uAtmosphere,a);
        gl.drawElements(gl.TRIANGLES,sphere.count,gl.UNSIGNED_INT,0);

        // Pass 3: separate sea-level sphere, composited over submerged terrain.
        // No depth writes: alpha reveals the actual bathymetry below it.
        if(opacity>0){
          gl.useProgram(ocean);
          gl.bindVertexArray(sphere.vao);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.depthFunc(gl.LEQUAL);
          gl.uniformMatrix4fv(ou.uProjection,false,projection);
          gl.uniformMatrix3fv(ou.uViewRotation,false,viewRotation);
          gl.uniform1f(ou.uCameraDistance,distance);
          gl.uniform1f(ou.uScale,s);
          gl.uniform1f(ou.uRelief,e);
          gl.uniform1f(ou.uSeaLevel,level);
          gl.uniform1f(ou.uAtmosphere,a);
          gl.uniform1f(ou.uOceanOpacity,opacity);
          gl.drawElements(gl.TRIANGLES,sphere.count,gl.UNSIGNED_INT,0);
          gl.depthMask(true);
          gl.depthFunc(gl.LESS);
          gl.disable(gl.BLEND);
        }
      }

      function schedule() {
        if(pending || document.hidden)return;
        pending=true;
        requestAnimationFrame(render);
      }
      document.addEventListener("visibilitychange",()=>{
        if(!document.hidden)schedule();
      });

      function controlsChanged() {
        const level=Number(seaLevel.value);
        document.getElementById("sea-level-value").value=(level<0?"−"+Math.abs(level):level>0?"+"+level:"0")+" m";
        seaToday.setAttribute("aria-pressed",String(level===0));
        sea15k.setAttribute("aria-pressed",String(level===LAST_ICE_AGE_PRESET));
        document.getElementById("scale-value").value = Number(scale.value).toFixed(2)+"×";
        document.getElementById("relief-value").value = relief.value+"×";
        document.getElementById("atmosphere-value").value = Math.round(Number(atmosphere.value)*100)+"%";
        document.getElementById("ocean-value").value = Math.round(Number(oceanOpacity.value)*100)+"%";
        schedule();
      }
      [seaLevel,scale,zoom,relief,atmosphere,oceanOpacity].forEach(el => el.addEventListener("input",controlsChanged));
      seaToday.addEventListener("click",()=>{seaLevel.value="0";controlsChanged();});
      sea15k.addEventListener("click",()=>{seaLevel.value=String(LAST_ICE_AGE_PRESET);controlsChanged();});
      reset.addEventListener("click",()=>{
        scale.value="1";
        seaLevel.value="0";
        zoom.value=defaultZoom;
        relief.value="20";
        atmosphere.value="1";
        oceanOpacity.value="0.60";
        orientation=defaultOrientation.slice();
        controlsChanged();
      });

      // Logarithmic zoom: a constant wheel/pinch gesture moves a constant
      // percentage of the remaining altitude, allowing precise near-surface use.
      function zoomBy(factor) {
        zoom.value=String(Math.round(CameraMath.zoomFromStandoff(
          CameraMath.standoffFromZoom(Number(zoom.value))*factor
        )));
        schedule();
      }
      canvas.addEventListener("wheel",event=>{
        if(!event.deltaY)return;
        event.preventDefault();
        const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?viewport.clientHeight:1);
        zoomBy(Math.exp(Math.max(-750,Math.min(750,delta))*0.0018));
      },{passive:false});

      const orbitGain=()=>Math.min(1,Math.max(0.0003,actualAltitude/Number(scale.value)*0.40));
      const pointers=new Map();
      const pointerPosition=event=>({x:event.clientX,y:event.clientY});
      const pointerDistance=()=>{
        const [a,b]=Array.from(pointers.values());
        return Math.hypot(a.x-b.x,a.y-b.y);
      };
      canvas.addEventListener("pointerdown",event=>{
        if(event.button!==0 || pointers.size>=2)return;
        pointers.set(event.pointerId,pointerPosition(event));
        canvas.setPointerCapture(event.pointerId);
      });
      canvas.addEventListener("pointermove",event=>{
        if(!pointers.has(event.pointerId))return;
        const previous=pointers.get(event.pointerId);
        if(pointers.size===2){
          const before=pointerDistance();
          pointers.set(event.pointerId,pointerPosition(event));
          const after=pointerDistance();
          if(before>1 && after>1)zoomBy(before/after);
          return;
        }
        const rect=canvas.getBoundingClientRect();
        const from=CameraMath.trackballVector(previous.x,previous.y,rect);
        const to=CameraMath.trackballVector(event.clientX,event.clientY,rect);
        const delta=CameraMath.scaleRotation(CameraMath.fromUnitVectors(from,to),orbitGain());
        orientation=CameraMath.multiply(delta,orientation);
        pointers.set(event.pointerId,pointerPosition(event));
        schedule();
      });
      const release=event=>pointers.delete(event.pointerId);
      canvas.addEventListener("pointerup",release);
      canvas.addEventListener("pointercancel",release);
      canvas.addEventListener("lostpointercapture",release);
      canvas.addEventListener("keydown",event=>{
        const d=0.09*orbitGain();
        let axis,angle;
        if(event.key==="ArrowLeft"){axis=[0,1,0];angle=-d;}
        else if(event.key==="ArrowRight"){axis=[0,1,0];angle=d;}
        else if(event.key==="ArrowUp"){axis=[1,0,0];angle=-d;}
        else if(event.key==="ArrowDown"){axis=[1,0,0];angle=d;}
        else if(event.key.toLowerCase()==="q"){axis=[0,0,1];angle=-0.09;}
        else if(event.key.toLowerCase()==="e"){axis=[0,0,1];angle=0.09;}
        else if(event.key==="+" || event.key==="="){event.preventDefault();zoomBy(0.82);return;}
        else if(event.key==="-" || event.key==="_"){event.preventDefault();zoomBy(1.22);return;}
        else return;
        event.preventDefault();
        orientation=CameraMath.multiply(CameraMath.axisAngle(axis,angle),orientation);
        schedule();
      });

      canvas.addEventListener("webglcontextlost", event => {
        event.preventDefault();
        showError("Graphics context lost. Reload the page to restart.");
      });
      new ResizeObserver(()=>schedule()).observe(viewport);
      controls.forEach(el => {el.disabled=false;});
      status.hidden=true;
      hint.hidden=false;
      controlsChanged();
    } catch (err) {
      console.error(err);
      const local = location.protocol === "file:";
      showError(local
        ? "Serve this folder with a local web server (see README.md) so WebGL can read its texture files."
        : "The scene could not initialize. Verify the assets folder has been uploaded and check the browser console.");
    }
  }
  init();
})();
