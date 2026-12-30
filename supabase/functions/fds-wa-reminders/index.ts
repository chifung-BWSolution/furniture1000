import {createClient} from "npm:@supabase/supabase-js@2.49.8";
import {pmsProjectUrl,pmsServiceRoleKey,FURNITURE_PRODUCTION_REF} from "../_shared/pmsProject.ts";
import {loadNotificationRule,logNotificationEvent} from "../_shared/notificationRules.ts";
import {installSpanDays,isPpProject,piecesForDelivery,prepare,reminderText,send,bridge,type Delivery,type Order,type WaybillLine} from "./reminder.ts";

const env=(name:string)=>Deno.env.get(name)?.trim()??"";
async function waybillLines(pms:ReturnType<typeof createClient>,p2:string|null|undefined):Promise<WaybillLine[]>{
  const code=p2?.trim()??"";
  if(!/^[A-Za-z0-9-]{3,40}$/.test(code)) return [];
  const rows=await pms.from("bwf_statement_lines").select("service_date,description").ilike("project_code",code).limit(50);
  if(rows.error) throw rows.error;
  return rows.data??[];
}
const json=(status:number,state:string)=>Response.json({state},{status});

Deno.serve(async req=>{
  if(req.method!=="POST") return json(405,"method");
  const secret=req.headers.get("x-worker-secret");
  if(!secret) return json(401,"unauthorized");
  const url=env("SUPABASE_URL");
  const db=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"));
  try{
    const auth=await db.rpc("fds_worker_verify_secret",{p_secret:secret});
    if(auth.data!==true || auth.error) return json(401,"unauthorized");
    const body=await req.json().catch(()=>null);
    if(!body || typeof body!=="object" || Array.isArray(body)) return json(400,"invalid");
    const base=env("FDS_WA_BASE_URL"), key=env("FDS_WA_API_KEY");
    if(body.action==="probe"){
      if(!base || !key) return json(503,"config");
      const a=await bridge(base,"",{});
      if(a.http_status!==401) return json(502,"expected_401");
      const b=await bridge(base,key,{});
      return b.http_status===400?json(200,"probe_ok"):json(502,"expected_400");
    }
    const allow=env("FDS_WA_ALLOWLIST").split(",").map(v=>v.trim()).filter(v=>/^[1-9]\d{7,14}$/.test(v));
    if(body.action==="test_sample"){
      const phone=typeof body.phone==="string"?body.phone.trim().replace(/^\+/,"").replace(/[ ()-]/g,""):"";
      if(!/^[1-9]\d{7,14}$/.test(phone)) return json(400,"invalid_phone");
      if(!allow.length || !allow.includes(phone)) return json(403,"not_allowlisted");
      if(!key || !base.startsWith("https://") || !pmsServiceRoleKey()) return json(503,"config");
      const projectCode=typeof body.project_code==="string"?body.project_code.trim():"";
      if(!/^[A-Za-z0-9._/-]{1,64}$/.test(projectCode)) return json(400,"invalid_project_code");
      const pms=createClient(pmsProjectUrl(),pmsServiceRoleKey());
      const project=await pms.from("bwf_projects").select("id,project_code,p2_code,customer:customers!fk_bwf_projects_customer_id(customer_name),main_pm:staff!fk_bwf_projects_main_pm_id(name,work_phone)")
        .eq("project_code",projectCode).maybeSingle();
      if(project.error || !project.data) return json(404,"project");
      if(isPpProject(project.data.project_code ?? "")) return json(200,"pp_skipped");
      const orders=await pms.from("bwf_orders").select("site_arrival_date_est,complete_installation_date_est,installer_needed,o_delivery_target")
        .eq("bwf_project_id",project.data.id).limit(30);
      if(orders.error) return json(502,"orders");
      const client=(orders.data??[]).filter(row=>row.o_delivery_target==="Client" && row.site_arrival_date_est);
      const chosen=client[0]??null;
      if(!chosen?.site_arrival_date_est) return json(404,"delivery");
      const lines=await waybillLines(pms,project.data.p2_code);
      const deliveryDay=chosen.site_arrival_date_est.slice(0,10);
      const install=chosen.installer_needed==null?null:String(chosen.installer_needed)==="true";
      const installerDay=install!==false && chosen.complete_installation_date_est?chosen.complete_installation_date_est.slice(0,10):null;
      const pieces=piecesForDelivery(lines,deliveryDay);
      const customer=project.data.customer as unknown as {customer_name?:string|null}|null;
      const pm=project.data.main_pm as unknown as {name?:string|null;work_phone?:string|null}|null;
      const text=reminderText({
        delivery_day:deliveryDay,delivery_from:null,delivery_to:null,
        installer_day:installerDay,installer_from:null,installer_to:null,
      },install,{contactName:customer?.customer_name,projectCode,pieces,installDays:install!==false?installSpanDays(installerDay,chosen.complete_installation_date_est):null,managerName:pm?.name,managerPhone:pm?.work_phone});
      const result=await send(base,key,phone,text);
      return Response.json({state:result.status,http_status:result.http_status,message_id:result.message_id??null,project_code:projectCode,pieces,delivery_day:deliveryDay},{status:result.status==="sent"?200:502});
    }
    const test=body.action==="test";
    if(!test && Object.keys(body).length) return json(400,"invalid");
    if(!test && env("FDS_WA_ENABLED")!=="true") return json(200,"disabled");
    if(!test){
      const rule=await loadNotificationRule(db,"wa_delivery_reminder");
      if(rule && (!rule.is_active || !rule.send_whatsapp)) return json(200,"rule_disabled");
    }
    const restrict=test || url!=="https://"+FURNITURE_PRODUCTION_REF+".supabase.co" || env("FDS_WA_ALL_CUSTOMERS")!=="true";
    if(restrict && !allow.length) return json(403,"allowlist_required");
    if(!key || !base.startsWith("https://") || !pmsServiceRoleKey()) return json(503,"config");
    const pms=createClient(pmsProjectUrl(),pmsServiceRoleKey());
    const start=Date.now();
    let query=db.from("fds_wa_reminders").select("id,attempts,delivery:fds_wa_deliveries!inner(*)")
      .in("status",["pending","offline"]).lte("planned_at",new Date(start).toISOString())
      .gt("planned_at",new Date(start-8*3600000).toISOString())
      .or("status.eq.pending,started_at.lte."+new Date(start-900000).toISOString())
      .order("planned_at").order("id").limit(30);
    if(test){
      if(typeof body.id!=="string" || !/^[a-f0-9-]{36}$/i.test(body.id)) return json(400,"test_id_required");
      query=query.eq("id",body.id);
    }
    if(restrict){
      const {phoneHash}=await import("./reminder.ts");
      query=query.in("delivery.phone_hash",await Promise.all(allow.map(phoneHash)));
    }
    const jobs=await query.throwOnError();
    let state="no_action";
    for(const job of jobs.data??[]){
      if(Date.now()-start>35000) break;
      const d=job.delivery as unknown as Delivery;
      const order=await pms.from("bwf_orders").select(
        "site_arrival_date_est,site_arrival_date,complete_installation_date,complete_installation_date_est,o_order_status,o_delivery_target,installer_needed,project:bwf_projects!fk_bwf_orders_bwf_project_id(status,project_code,p2_code,customer:customers!fk_bwf_projects_customer_id(id,status,customer_name,phone_display,phone_number_a,phone_number_b),main_pm:staff!fk_bwf_projects_main_pm_id(name,work_phone))"
      ).eq("id",d.order_id).maybeSingle().throwOnError();
      const loaded=order.data as unknown as Order|null;
      const lines=await waybillLines(pms,loaded?.project?.p2_code);
      const pp=Boolean(loaded?.project?.project_code && isPpProject(loaded.project.project_code));
      const message=pp?null:await prepare(d,loaded,lines);
      if(message && restrict && !allow.includes(message.digits)) continue;
      const claimed=await db.rpc("fds_wa_claim",{p_id:job.id,p_revision:d.revision,
        p_mask:message?"***"+message.digits.slice(-4):null}).throwOnError();
      if(!claimed.data) continue;
      const result=message?await send(base,key,message.digits,message.text):
        {status:"closed",http_status:null,reason:pp?"pp_excluded":"pms_mismatch"};
      const exhausted=result.status==="offline" && job.attempts>=2;
      state=exhausted?"blocked":result.status;
      await db.from("fds_wa_reminders").update({...result,status:state,
        ...(exhausted?{reason:"offline_limit"}:{}),sent_at:state==="sent"?new Date().toISOString():null})
        .eq("id",job.id).eq("status","sending").throwOnError();
      if(message && (state==="sent" || state==="failed" || state==="blocked")){
        await logNotificationEvent(db,{
          recipient:"***"+message.digits.slice(-4),
          notification_type:"wa_delivery_reminder",
          related_quote_id:loaded?.project?.project_code??null,
          status:state==="sent"?"success":"failed",
          error_message:state==="sent"?null:String(result.reason??state),
          provider:"whatsapp",
          message_id:result.message_id??null,
          payload:{reminder_id:job.id,order_id:d.order_id,http_status:result.http_status??null,test},
        });
      }
      if([401,403,404].includes(result.http_status??0)){
        console.error("FDS WA paused",result.http_status);
        return json(502,"paused");
      }
      if(state==="offline" || state==="unknown" || exhausted) break;
    }
    return json(200,state);
  }catch{
    console.error("FDS WA worker failed. Review sending/unknown records.");
    return json(500,"worker_error");
  }
});
