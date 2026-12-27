import {authenticate} from '../server/auth.mjs';

export async function GET(request){
 const {status,...data}=await authenticate(request);
 return Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
}
