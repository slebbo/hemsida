const fs=require('fs'),topo=require('topojson-client');
const [,,res,tol,min,out]=process.argv,Q=1000,R=6371,rad=Math.PI/180;
const w=JSON.parse(fs.readFileSync(`node_modules/world-atlas/land-${res}.json`));
const lines=topo.mesh(w,w.objects.land).coordinates;
const xyz=([lo,la])=>[R*Math.cos(la*rad)*Math.cos(lo*rad),R*Math.cos(la*rad)*Math.sin(lo*rad),R*Math.sin(la*rad)];
const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
// datakanter som inte är kust: datumlinjen och sydpolen
const edge=(a,b)=>(Math.abs(a[0])>179.98&&Math.abs(b[0])>179.98)||(a[1]<-89.9&&b[1]<-89.9)||Math.abs(a[0]-b[0])>180;
const parts=[];for(const l of lines){let c=[l[0]];for(let i=1;i<l.length;i++){if(edge(l[i-1],l[i])){if(c.length>1)parts.push(c);c=[]}c.push(l[i])}if(c.length>1)parts.push(c)}
function segd(p,a,b){const ab=b.map((v,i)=>v-a[i]),ap=p.map((v,i)=>v-a[i]),L=ab.reduce((s,v)=>s+v*v,0);const t=L?Math.max(0,Math.min(1,ab.reduce((s,v,i)=>s+v*ap[i],0)/L)):0;return d(p,a.map((v,i)=>v+t*ab[i]))}
function dp(l){const X=l.map(xyz),keep=new Uint8Array(l.length);keep[0]=keep[l.length-1]=1;const st=[[0,l.length-1]];
 while(st.length){const [a,b]=st.pop();let m=0,k=-1;for(let i=a+1;i<b;i++){const e=segd(X[i],X[a],X[b]);if(e>m){m=e;k=i}}if(k>0&&m>+tol){keep[k]=1;st.push([a,k],[k,b])}}return l.filter((_,i)=>keep[i])}
let n=0,bytes=[],x=0,y=0,cnt=0;const vi=v=>{while(v>127){bytes.push(v&127|128);v>>>=7}bytes.push(v)},zz=v=>vi(v<0?-2*v-1:2*v);
for(const l of parts){const X=l.map(xyz);let len=0;for(let i=1;i<X.length;i++)len+=d(X[i-1],X[i]);if(len<+min)continue;
 const q=dp(l).map(([a,b])=>[Math.round(a*Q),Math.round(b*Q)]).filter((p,i,a)=>!i||p[0]!=a[i-1][0]||p[1]!=a[i-1][1]);if(q.length<2)continue;
 vi(q.length);for(const [a,b] of q){zz(a-x);zz(b-y);x=a;y=b}n+=q.length;cnt++}
console.log(res,'tol',tol,'min',min,'linjer',cnt,'punkter',n,'kB',(bytes.length/1000).toFixed(0));if(out)fs.writeFileSync(out,Buffer.from(bytes));
