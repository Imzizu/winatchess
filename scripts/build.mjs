import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
const root=path.resolve(import.meta.dirname,"..");
const payload=path.join(root,"payload"), dist=path.join(root,"dist");
const hash=data=>createHash("sha256").update(data).digest("hex");
const manifest=JSON.parse(fs.readFileSync(path.join(payload,"manifest.json"),"utf8"));
if(manifest.version!==1)throw new Error("Unsupported payload version");
const compressed=Buffer.concat(manifest.parts.map(part=>{
  if(!/^part-\d{3}\.bin$/.test(part.name))throw new Error("Invalid chunk name");
  const data=fs.readFileSync(path.join(payload,part.name));
  if(data.length!==part.size||hash(data)!==part.sha256)throw new Error("Corrupt chunk: "+part.name);
  return data;
}));
if(hash(compressed)!==manifest.sha256)throw new Error("Corrupt asset bundle");
const unpacked=gunzipSync(compressed);
for(const file of manifest.files){
  const target=path.resolve(dist,file.path);
  if(!target.startsWith(dist+path.sep))throw new Error("Invalid asset path");
  const data=unpacked.subarray(file.offset,file.offset+file.size);
  if(data.length!==file.size||hash(data)!==file.sha256)throw new Error("Corrupt asset: "+file.path);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  fs.writeFileSync(target,data);
}
console.log("Verified and unpacked "+manifest.files.length+" chess assets.");
// Small source overrides can be redeployed without re-uploading the unchanged
// compressed Stockfish and vision binaries. These are the editable client files.
for(const file of ["index.html","style.css","play.css","auth.css","auth.js","auth-config.js","coach.js","admin.html","admin.css","admin.js"]){
  fs.copyFileSync(path.join(root,"client",file),path.join(dist,file));
}
console.log("Applied editable UI source files.");
