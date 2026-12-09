// BẢO MẬT: đặt ALLOW_ORIGIN (địa chỉ trang), ACCESS_CODE (mã truy cập, bí mật), RATE_LIMIT (số lần/phút/IP, mặc định 60).
// Cloudflare Worker: dán vào Worker, thêm secret OPENAI_KEY, DEEPSEEK_KEY, GEMINI_KEY, GROQ_KEY, PI_KEY, MISTRAL_KEY, (Họa dùng Workers AI: thêm binding tên AI) (Settings > Variables and Secrets).
// Biến thường ALLOW_ORIGIN = địa chỉ trang của bạn (ví dụ https://ten.github.io) để người khác không dùng ké.
const P={
 openai:{u:"https://api.openai.com/v1/chat/completions",m:"gpt-4o-mini",k:"OPENAI_KEY"},
 deepseek:{u:"https://api.deepseek.com/chat/completions",m:"deepseek-chat",k:"DEEPSEEK_KEY"},
 mistral:{u:"https://api.mistral.ai/v1/chat/completions",m:"mistral-small-latest",k:"MISTRAL_KEY"},
 pi:{u:"https://api.inflection.ai/v1/chat/completions",m:"inflection_3_pi",k:"PI_KEY"},
 groq:{u:"https://api.groq.com/openai/v1/chat/completions",m:"openai/gpt-oss-20b",k:"GROQ_KEY"},
 groq120:{u:"https://api.groq.com/openai/v1/chat/completions",m:"openai/gpt-oss-120b",k:"GROQ_KEY"}
};
const HITS=new Map();
const EX={
 review:r=>`Bạn là agent ${r} đang kiểm tra bài của đồng nghiệp. Nêu lỗi ngắn gọn bằng gạch đầu dòng tiếng Việt. Dòng cuối cùng bắt buộc đúng một trong hai: VERDICT: PASS hoặc VERDICT: REVISE.`,
 revise:r=>`Bạn là agent ${r}. Sửa lại bài theo nhận xét, giữ nguyên định dạng (code giữ trong khung code). Chỉ trả về bài đã sửa, không giải thích.`,
 note:()=>"Bạn là quản lý dự án. Tóm tắt kết quả dự án thành tối đa 3 câu tiếng Việt, nêu quyết định chính và việc còn lại. Không dùng gạch đầu dòng."
};
export default {async fetch(req,env){
 const cors={"Access-Control-Allow-Origin":env.ALLOW_ORIGIN||"*","Access-Control-Allow-Headers":"Content-Type,x-access-code"};
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 const J=(o,s)=>new Response(JSON.stringify(o),{status:s||200,headers:{...cors,"Content-Type":"application/json"}});
 const origin=req.headers.get("Origin");
 if(env.ALLOW_ORIGIN&&origin&&origin!==env.ALLOW_ORIGIN)return new Response("forbidden",{status:403,headers:cors});
 if(env.ACCESS_CODE&&req.headers.get("x-access-code")!==env.ACCESS_CODE)return J({text:"Lỗi: sai mã truy cập"},401);
 const ip=req.headers.get("CF-Connecting-IP")||"x",now=Date.now(),hits=(HITS.get(ip)||[]).filter(t=>now-t<60000);
 if(hits.length>=(+env.RATE_LIMIT||60))return J({text:"Lỗi: gọi quá nhanh, chờ một phút"},200);
 hits.push(now);HITS.set(ip,hits);if(HITS.size>500)HITS.clear();
 const mp=new URL(req.url).searchParams.get("models");
 if(mp){
  let list=[];
  try{
   if(mp==="gemini"){const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100",{headers:{"x-goog-api-key":env.GEMINI_KEY}});list=((await r.json()).models||[]).map(m=>m.name.replace("models/",""));}
   else if(P[mp]){const r=await fetch(P[mp].u.replace("/chat/completions","/models"),{headers:{Authorization:"Bearer "+env[P[mp].k]}});list=((await r.json()).data||[]).map(m=>m.id);}
  }catch(e){}
  return new Response(JSON.stringify({models:list.slice(0,80)}),{headers:{...cors,"Content-Type":"application/json"}});
 }
 let text="Lỗi";
 try{
  const {provider,role,task,mode}=await req.json();
  let t=String(task||"").slice(0,mode==="edit"?8000:mode==="review"?4500:3500),sys=mode==="edit"?`Bạn là agent ${role}. Làm đúng yêu cầu và chỉ trả về nội dung tệp sau khi chỉnh, không giải thích, không dùng khung code.`:mode==="ask"?`Bạn là agent ${role}. Bạn chuẩn bị làm phần việc của mình. Chỉ nêu tối đa 2 câu hỏi làm rõ quan trọng nhất để tránh làm sai, mỗi câu một dòng bắt đầu bằng "- ", ngắn gọn tiếng Việt. Nếu đã đủ thông tin thì chỉ trả lời đúng một dòng: KHÔNG CÓ.`:mode==="sum"?`Bạn là quản lý dự án. Gộp các câu hỏi của nhóm: bỏ câu trùng lặp, bỏ câu không cần thiết, giữ tối đa 6 câu quan trọng nhất, mỗi câu một dòng bắt đầu bằng "- ", tiếng Việt, không giải thích thêm.`:`Bạn là agent ${role} trong văn phòng ảo. Trả lời bằng tiếng Việt, đầy đủ và có cấu trúc (có thể dùng gạch đầu dòng), khoảng 150 đến 250 từ.`;
  if(EX[mode])sys=EX[mode](role);
  if(provider==="cfimg"){
   if(!env.AI)throw new Error("thiếu binding AI");
   let pr=t;
   try{const tr=await env.AI.run(env.CF_MODEL||"@cf/meta/llama-3.2-3b-instruct",{messages:[{role:"system",content:"Rewrite the user request as one short vivid English prompt for an image generator. Output only the prompt."},{role:"user",content:t}],max_tokens:100});pr=(tr.response||t).trim()}catch(e){}
   const r=await env.AI.run(env.CF_IMG_MODEL||"@cf/black-forest-labs/flux-1-schnell",{prompt:pr,steps:4});
   if(!r.image)throw new Error("không tạo được ảnh");
   return new Response(JSON.stringify({text:"",image:r.image}),{headers:{...cors,"Content-Type":"application/json"}});
  }else if(provider==="cf"){
   if(!env.AI)throw new Error("thiếu binding AI (Settings > Bindings > Workers AI, tên AI)");
   const r=await env.AI.run(env.CF_MODEL||"@cf/meta/llama-3.2-3b-instruct",{messages:[{role:"system",content:sys},{role:"user",content:t}],max_tokens:(mode==="edit"||mode==="revise")?2500:1000});
   text=r.response||r.result?.response||"Lỗi cf: không có nội dung";
  }else if(provider==="gemini"){if(!env.GEMINI_KEY)throw new Error("thiếu secret GEMINI_KEY");
   const r=await fetch("https://generativelanguage.googleapis.com/v1beta/models/"+(env.GEMINI_MODEL||"gemini-3.5-flash-lite")+":generateContent",{method:"POST",headers:{"x-goog-api-key":env.GEMINI_KEY,"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:sys+"\nViệc: "+t}]}]})});
   const d=await r.json();text=d.candidates?.[0]?.content?.parts?.[0]?.text||("Lỗi gemini ("+r.status+"): "+(d.error?.status||d.error?.code||"không có nội dung"));
  }else if(P[provider]){
   const c=P[provider];if(!env[c.k])throw new Error("thiếu secret "+c.k);
   const r=await fetch(c.u,{method:"POST",headers:{Authorization:"Bearer "+env[c.k],"Content-Type":"application/json"},body:JSON.stringify({model:c.m,max_tokens:(mode==="edit"||mode==="revise")?3000:1400,messages:[{role:"system",content:sys},{role:"user",content:t}]})});
   const d=await r.json();text=d.choices?.[0]?.message?.content||("Lỗi "+provider+" ("+r.status+"): "+(d.error?.code||d.error?.type||"không có nội dung"));
  }
 }catch(e){text="Lỗi: "+String(e.message||e).slice(0,100)}
 return new Response(JSON.stringify({text}),{headers:{...cors,"Content-Type":"application/json"}});
}}
