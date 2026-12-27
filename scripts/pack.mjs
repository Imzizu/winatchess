import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {gzipSync} from "node:zlib";

const root=path.resolve(import.meta.dirname,"..");
const client=path.join(root,"client"), payload=path.join(root,"payload");
const hash=data=>createHash("sha256").update(data).digest("hex");
function walk(dir){
  return fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).flatMap(entry=>{
    const p=path.join(dir,entry.name);
    if(entry.isDirectory())return walk(p);
    if(!entry.isFile())throw new Error("Unexpected non-file in client assets");
    return [p];
  });
}
let offset=0;const files=[], buffers=[];
for(const file of walk(client)){
  const data=fs.readFileSync(file);
  files.push({path:path.relative(client,file).split(path.sep).join("/"),offset,size:data.length,sha256:hash(data)});
  buffers.push(data);offset+=data.length;
}
const bundle=gzipSync(Buffer.concat(buffers),{level:9});
fs.mkdirSync(payload,{recursive:true});
const parts=[],chunkSize=256*1024;
for(let i=0;i<bundle.length;i+=chunkSize){
  const name="part-"+String(parts.length).padStart(3,"0")+".bin";
  const chunk=bundle.subarray(i,i+chunkSize);
  fs.writeFileSync(path.join(payload,name),chunk);
  parts.push({name,size:chunk.length,sha256:hash(chunk)});
}
fs.writeFileSync(path.join(payload,"manifest.json"),JSON.stringify({version:1,files,parts,sha256:hash(bundle)},null,2)+"\n");
console.log("Packed "+files.length+" static files ("+offset+" bytes) into "+parts.length+" chunks ("+bundle.length+" bytes).");
