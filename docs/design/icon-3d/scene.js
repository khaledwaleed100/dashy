import * as T from 'three';
import {RoundedBoxGeometry as RB} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
window.draw=(c,size,zoom=1)=>{
 const r=new T.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true});r.setSize(size,size);r.shadowMap.enabled=true;r.shadowMap.type=T.VSMShadowMap;r.toneMapping=T.NoToneMapping;document.body.replaceChildren(r.domElement);
 const s=new T.Scene();const pm=new T.PMREMGenerator(r);s.environment=pm.fromScene(new RoomEnvironment(),.04).texture;s.environmentIntensity=c.env??.3;
 const cam=new T.OrthographicCamera(-3.7/zoom-.32,3.7/zoom-.32,3.7/zoom+.5,-3.7/zoom+.5,.1,60);cam.position.set(0,9.5,14);cam.lookAt(0,1.05,0);cam.updateMatrixWorld();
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
 const lap=new T.Group();s.add(lap);
 box(lap,4.1,.34,2.9,.15,body,0,.17,0);
 for(let j=0;j<4;j++)for(let i=0;i<9;i++)if(j<3||(i<2||i>6))box(lap,.32,.12,.27,.05,key,-1.56+i*.39,.37,-.98+j*.36);
 box(lap,1.82,.12,.27,.05,key,0,.37,.1);
 box(lap,1.25,.06,.72,.03,mat(c.pad),0,.345,.86);
 const top=new T.Group();top.position.set(0,.3,-1.36);top.rotation.x=-.3;lap.add(top);
 box(top,4.1,2.95,.3,.15,body,0,1.42,0);box(top,3.6,2.45,.08,.04,scr,0,1.45,.14);face(top,1.3,1.52,.2);
 lap.rotation.y=.52;lap.position.set(-.72,0,.35);
 const ph=new T.Group();s.add(ph);
 box(ph,1.42,2.6,.34,.16,mat(c.phone),0,1.3,0);box(ph,1.18,2.1,.08,.04,scr,0,1.33,.16);box(ph,.3,.05,.05,.02,mat(c.phone),0,2.24,.21);face(ph,.52,1.4,.215);
 ph.rotation.set(-.1,-.38,0,'YXZ');ph.scale.setScalar(1.16);ph.position.set(2.05,.0,-.5);
 const f=new T.Mesh(new T.PlaneGeometry(40,40),new T.ShadowMaterial({opacity:c.sh??.42}));f.rotation.x=-Math.PI/2;f.receiveShadow=true;s.add(f);
 r.render(s,cam);return r.domElement.toDataURL('image/png')};
window.ready=1;
