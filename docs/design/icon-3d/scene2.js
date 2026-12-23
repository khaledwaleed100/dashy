import * as T from 'three';
import {RoundedBoxGeometry as RB} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
window.draw=(c,size,zoom=1)=>{
 const r=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});r.setSize(size,size);r.shadowMap.enabled=true;r.shadowMap.type=T.VSMShadowMap;r.toneMapping=T.NoToneMapping;document.body.replaceChildren(r.domElement);
 const s=new T.Scene();const pm=new T.PMREMGenerator(r);s.environment=pm.fromScene(new RoomEnvironment(),.04).texture;s.environmentIntensity=c.env??.3;
 const cam=new T.OrthographicCamera(-3.85/zoom-.12,3.85/zoom-.12,3.85/zoom+.55,-3.85/zoom+.55,.1,60);cam.position.set(0,9.5,14);cam.lookAt(0,1.05,0);cam.updateMatrixWorld();
 const L=new T.DirectionalLight('#fff1df',1.45);L.position.set(-4,9,7);L.castShadow=true;L.shadow.mapSize.set(2048,2048);Object.assign(L.shadow.camera,{left:-7,right:7,top:7,bottom:-7});L.shadow.radius=16;L.shadow.blurSamples=24;L.shadow.bias=-.0006;s.add(L);
 const L2=new T.DirectionalLight(c.rim||'#5eead4',.7);L2.position.set(7,4,-3);s.add(L2);
 const mat=(k,ro=.62)=>new T.MeshStandardMaterial({color:k,roughness:ro});
 const box=(g,w,h,d,rad,m,x,y,z)=>{const b=new T.Mesh(new RB(w,h,d,6,rad),m);b.position.set(x,y,z);b.castShadow=b.receiveShadow=true;g.add(b);return b};
 const body=mat(c.body),scr=mat(c.screen,.5),key=mat(c.key),faceM=new T.MeshStandardMaterial({color:c.face,roughness:.6,emissive:c.face,emissiveIntensity:c.glow??.25}),cheek=mat(c.cheek);
 const face=(g,k,y,z)=>{ // eyes, smile, cheeks
  for(const sx of[-1,1]){const e=new T.Mesh(new T.CapsuleGeometry(.155*k,.24*k,8,20),faceM);e.position.set(sx*.62*k,y+.18*k,z);e.scale.z=.35;g.add(e);
   const ch=new T.Mesh(new T.SphereGeometry((k<.7?.17:.2)*k,24,16),cheek);ch.position.set(sx*(k<.7?.86:1.1)*k,y-.24*k,z);ch.scale.set(1.15,.72,.2);g.add(ch)}
  const m=new T.Mesh(new T.TorusGeometry(.36*k,.085*k,14,40,Math.PI*.8),faceM);m.position.set(0,y-.08*k,z);m.rotation.z=Math.PI*1.1;m.scale.z=.6;g.add(m);
  for(const sx of[-1,1]){const a=Math.PI*(sx>0?1.9:1.1);const q=new T.Mesh(new T.SphereGeometry(.085*k,14,12),faceM);q.position.set(.36*k*Math.cos(a),y-.08*k+.36*k*Math.sin(a),z);q.scale.z=.6;g.add(q)}};
 const lap=new T.Group();s.add(lap);const acc=mat(c.pad,.45),org=mat(c.phone,.5);
 const put=(g,geo,m,x,y,z)=>{const q=new T.Mesh(geo,m);q.position.set(x,y,z);q.castShadow=true;g.add(q);return q};
 const arc=(g,R,t,a0,len,m,x,y,z)=>{const q=put(g,new T.TorusGeometry(R,t,14,60,len),m,x,y,z);q.rotation.z=a0;q.scale.z=.7;for(const a of[a0,a0+len]){const e=put(g,new T.SphereGeometry(t,14,12),m,x+R*Math.cos(a),y+R*Math.sin(a),z);e.scale.z=.7}return q};
 const ext=(pts,d,m,g,x,y,z,k=1)=>{const h=new T.Shape(pts.map(p=>new T.Vector2(p[0]*k,p[1]*k)));const q=put(g,new T.ExtrudeGeometry(h,{depth:d,bevelEnabled:true,bevelSize:.07*k,bevelThickness:.06,bevelSegments:5}),m,x,y,z);return q};
 box(lap,4.1,.34,2.7,.15,body,0,.17,0);
 for(let j=0;j<3;j++)for(let i=0;i<8;i++)box(lap,.38,.12,.34,.06,key,-1.54+i*.44,.37,-.86+j*.42);
 box(lap,1.25,.06,.62,.03,acc,0,.345,.88);
 const top=new T.Group();top.position.set(0,.3,-1.26);top.rotation.x=-.26;lap.add(top);
 box(top,4.1,2.95,.3,.15,body,0,1.42,0);box(top,3.6,2.45,.08,.04,scr,0,1.45,.14);
 lap.rotation.y=.42;lap.position.set(-.75,0,-.35);
 const ph=new T.Group();s.add(ph);
 box(ph,1.7,3,.36,.2,org,0,1.5,0);box(ph,1.42,2.46,.08,.05,scr,0,1.53,.17);box(ph,.34,.05,.05,.02,org,0,2.6,.22);
 ph.rotation.set(-.12,-.3,0,'YXZ');ph.position.set(2.0,0,1.05);const k=c.kind;
 if(k=='cross'){face(top,1.2,1.52,.2);face(ph,.58,1.5,.23);
  const A=new T.Vector3(.35,3.15,-.5),B=new T.Vector3(1.05,4.55,.2),C=new T.Vector3(2.05,3.42,.95),q=new T.QuadraticBezierCurve3(A,B,C);
  [[.0,.2],[.2,.27],[.42,.35],[.66,.3],[.9,.23]].forEach(([t,w],n)=>{const p=q.getPoint(t);const b=box(s,w*1.25,w*1.25,w*1.25,.05,n%2?org:acc,p.x,p.y,p.z);b.rotation.set(.3+n*.35,.5+n*.5,.15*n)})}
 if(k=='remote'){face(top,1.2,1.52,.2);
  put(ph,new T.CylinderGeometry(.5,.5,.12,48).rotateX(Math.PI/2),acc,0,1.86,.26);ext([[-.13,-.2],[-.13,.2],[.22,0]],.05,mat(c.screen),ph,0,1.86,.32,1);
  box(ph,1.05,.13,.08,.04,mat(c.key),0,1.02,.24);box(ph,.62,.14,.1,.05,faceM,-.215,1.02,.26);put(ph,new T.SphereGeometry(.17,24,18),faceM,.1,1.02,.28);
  for(const x of[-.38,0,.38])put(ph,new T.SphereGeometry(.11,20,16),x?faceM:org,x,.6,.22).scale.z=.5;
  arc(ph,.42,.09,Math.PI*.2,Math.PI*.6,acc,0,3.02,0);arc(ph,.8,.09,Math.PI*.2,Math.PI*.6,acc,0,3.02,0)}
 if(k=='dash'){face(top,1.2,1.52,.2);
  arc(ph,.44,.1,-Math.PI*.2,Math.PI*1.4,mat(c.key),0,1.92,.24);arc(ph,.44,.12,Math.PI*.35,Math.PI*.85,org,0,1.92,.28);put(ph,new T.SphereGeometry(.13,20,16),faceM,0,1.92,.24).scale.z=.5;
  [[-.42,.35],[-.14,.62],[.14,.48],[.42,.86]].forEach(([x,h],n)=>box(ph,.2,h,.12,.05,n==3?org:acc,x,.46+h/2,.24))}
 if(k=='point'){face(top,1.2,1.62,.2);
  const cur=ext([[0,0],[0,-1.5],[.36,-1.18],[.62,-1.72],[.88,-1.6],[.63,-1.08],[1.1,-1.05]],.16,faceM,top,.72,1.5,.75,.95);
  const edge=ext([[0,0],[0,-1.5],[.36,-1.18],[.62,-1.72],[.88,-1.6],[.63,-1.08],[1.1,-1.05]],.1,org,top,.7,1.56,.62,1.09);
  put(ph,new T.CylinderGeometry(.24,.24,.12,40).rotateX(Math.PI/2),org,0,1.62,.25);arc(ph,.4,.055,0,Math.PI*1.999,acc,0,1.62,.23);arc(ph,.58,.045,0,Math.PI*1.999,mat(c.key),0,1.62,.23)}
 const f=new T.Mesh(new T.PlaneGeometry(40,40),new T.ShadowMaterial({opacity:c.sh??.42}));f.rotation.x=-Math.PI/2;f.receiveShadow=true;s.add(f);
 r.render(s,cam);return r.domElement.toDataURL('image/png')};
window.ready=1;
