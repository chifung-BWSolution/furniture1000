export type Schedule = {
  delivery_day: string;
  delivery_from: string | null;
  delivery_to: string | null;
  installer_day: string | null;
  installer_from: string | null;
  installer_to: string | null;
};
export type Delivery = Schedule & {
  order_id: string;
  customer_id: string;
  phone_field: "phone_display" | "phone_number_a" | "phone_number_b";
  phone_hash: string;
  country_code: string;
  revision: string;
};
export type Order = {
  site_arrival_date_est: string | null;
  site_arrival_date: string | null;
  complete_installation_date: string | null;
  complete_installation_date_est: string | null;
  o_order_status: string;
  o_delivery_target: string;
  installer_needed: string | boolean | null;
  project: {
    status: string;
    project_code: string;
    p2_code: string | null;
    customer: {
      id: string;
      status: string;
      customer_name?: string | null;
      phone_display?: string;
      phone_number_a?: string;
      phone_number_b?: string;
    };
  };
};
export type WaybillLine = { service_date: string; description: string };

function monthDay(day: string) {
  const [, m, d] = day.split("-");
  return Number(m)+" 月 "+Number(d)+" 日";
}

function minutes(clock: string) {
  const [h, m] = clock.split(":");
  const hour = Number(h);
  const minute = Number(m ?? 0);
  return Number.isInteger(hour) && Number.isInteger(minute) ? hour * 60 + minute : NaN;
}

/** 上午／下午 follows the delivery window. A window crossing noon stays 上午/下午. */
export function dayPeriod(start: string | null, end: string | null) {
  if (!start || !end) return "";
  const from = minutes(start);
  const to = minutes(end);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return "";
  if (from < 12 * 60 && to <= 12 * 60) return "上午";
  if (from >= 12 * 60) return "下午";
  return "上午/下午";
}

export function hkTomorrow(day: string, now: Date) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Hong_Kong", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const next = new Date(today + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10) === day;
}

function whenLabel(day: string, start: string | null, end: string | null, now: Date) {
  const period = dayPeriod(start, end);
  const date = monthDay(day) + (period ? " " + period : "");
  return hkTomorrow(day, now) ? "明天（" + date + "）" : date;
}

export function contactSalutation(name: string | null | undefined) {
  const value = name?.trim().replace(/\s+/g, " ") ?? "";
  if (!value) return "客戶 先生／小姐";
  if (/小姐|女士|Ms\.?|Mrs\.?/i.test(value) || /先生|Mr\.?/i.test(value)) return value;
  if (/^[\u3400-\u9fff]{1,3}生$/.test(value)) return value;
  return value + " 先生／小姐";
}

/** The logistics sheet stores 數量 as the trailing integer on the description. */
export function waybillPieces(description: string) {
  const match = description.trim().match(/(?:^|\s)(\d{1,4})$/);
  if (!match) return null;
  const count = Number(match[1]);
  return count > 0 ? count : null;
}

function dayGap(a: string, b: string) {
  const left = Date.parse(a.slice(0, 10) + "T00:00:00Z");
  const right = Date.parse(b.slice(0, 10) + "T00:00:00Z");
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return Math.round((left - right) / 86400000);
}

/**
 * Piece count comes only from the logistics waybill for this delivery.
 * Order quantity is a different unit and must not fill this number.
 * One shipment date matching the delivery is used; several unrelated dates are left blank.
 */
export function piecesForDelivery(lines: WaybillLine[], deliveryDay: string) {
  const parsed = lines.flatMap(line => {
    const count = waybillPieces(line.description);
    const day = line.service_date?.slice(0, 10) ?? "";
    return count && /^\d{4}-\d{2}-\d{2}$/.test(day) ? [{ day, count }] : [];
  });
  const sum = (rows: { count: number }[]) => rows.reduce((total, row) => total + row.count, 0);
  const sameDay = parsed.filter(row => row.day === deliveryDay);
  if (sameDay.length) return sum(sameDay);
  const days = [...new Set(parsed.map(row => row.day))];
  if (days.length === 1) {
    const gap = dayGap(days[0], deliveryDay);
    return gap != null && Math.abs(gap) <= 21 ? sum(parsed) : null;
  }
  const near = days.filter(day => {
    const gap = dayGap(day, deliveryDay);
    return gap != null && Math.abs(gap) <= 7;
  });
  if (near.length !== 1) return null;
  return sum(parsed.filter(row => row.day === near[0]));
}

export function installSpanDays(start: string | null, end: string | null) {
  if (!start || !end) return null;
  const gap = dayGap(end.slice(0, 10), start.slice(0, 10));
  if (gap == null || gap < 0 || gap > 30) return null;
  return gap + 1;
}

export function reminderText(s: Schedule, install: boolean | null, copy: { contactName?: string | null; projectCode?: string | null; pieces: number | null; installDays: number | null }, now = new Date()) {
  const withInstall = install !== false;
  const delivery = whenLabel(s.delivery_day, s.delivery_from, s.delivery_to, now);
  const pieces = copy.pieces != null ? "，約 " + copy.pieces + " 件" : "";
  const project = copy.projectCode && /^[A-Za-z0-9._/-]{1,64}$/.test(copy.projectCode) ? "（" + copy.projectCode + "）" : "";
  const deliveryLine = "送貨安排： " + delivery + "送達" + pieces + "。請安排人員簽收並預留搬運通道，收貨時核對件數及檢查外箱（如有缺損請即場告知送貨員並拍照回覆）。" +
    (withInstall ? "貨品請保留原包裝並放於接近安裝的位置，留待師傅拆箱。" : "");
  const lines = [
    contactSalutation(copy.contactName) + "，您好！這是 BW 的" + (withInstall ? "送貨及安裝" : "送貨") + "提醒" + project + "，詳情如下：",
    deliveryLine,
  ];
  if (withInstall) {
    const visit = s.installer_day ? whenLabel(s.installer_day, s.installer_from, s.installer_to, now) + "到場" : "到場日期稍後確認";
    const duration = copy.installDays != null ? "，預計需時約 " + copy.installDays + " 日" : "";
    lines.push("安裝安排： " + visit + duration + "。煩請預先清空安裝位置，完工後我哋會安排清理並帶走所有包裝垃圾。");
  }
  lines.push("如需更改安排或有任何疑問，歡迎隨時回覆此訊息。謝謝支持！\n了解更多或瀏覽最新產品目錄，歡迎訪問：www.bwoffice.asia");
  return lines.join("\n\n");
}

export async function phoneHash(digits: string) {
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(digits));
  return Array.from(new Uint8Array(hash), b=>b.toString(16).padStart(2,"0")).join("");
}

export async function prepare(d: Delivery, o: Order | null, lines: WaybillLine[] = []) {
  const p = o?.project;
  const c = p?.customer;
  if (!o || !p || !c || p.status !== "Work In Progress" || c.status !== "Active" ||
    c.id !== d.customer_id || !/^[A-Za-z0-9._/-]{1,64}$/.test(p.project_code ?? "") ||
    o.o_order_status !== "Upcoming Deliveries" || o.o_delivery_target !== "Client" ||
    o.site_arrival_date || o.complete_installation_date ||
    o.site_arrival_date_est?.slice(0,10) !== d.delivery_day) return null;
  const install = o.installer_needed == null ? null : String(o.installer_needed)==="true";
  if (install===false && d.installer_day) return null;
  const raw = c[d.phone_field]?.trim().replace(/[ ()-]/g,"") ?? "";
  if (!/^\+?[1-9]\d{4,14}$/.test(raw)) return null;
  // Only the explicitly verified international number may match, even for local PMS entries.
  for (const digits of raw.startsWith("+") ? [raw.slice(1)] : [raw,d.country_code+raw]) {
    if (/^[1-9]\d{7,14}$/.test(digits) && digits.startsWith(d.country_code) &&
        await phoneHash(digits)===d.phone_hash) {
      const withInstall = install !== false;
      return {digits,text:reminderText(d,install,{
        contactName:c.customer_name,
        projectCode:p.project_code,
        pieces:piecesForDelivery(lines,d.delivery_day),
        installDays:withInstall ? installSpanDays(d.installer_day,o.complete_installation_date_est) : null,
      })};
    }
  }
  return null;
}

type Result = {status:"blocked"|"offline"|"unknown"|"sent";http_status:number|null;message_id?:string};

export async function bridge(base:string,key:string,payload:Record<string,string>,request=fetch):Promise<Result>{
  try {
    const url=new URL("/v1/accounts/fds/send",base);
    if (url.protocol!=="https:" || url.username || url.password) return {status:"blocked",http_status:null};
    const res=await request(url,{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),
      headers:{"Content-Type":"application/json",...(key?{"x-api-key":key}:{})},body:JSON.stringify(payload)});
    const data=await res.json().catch(()=>null);
    const http_status=res.status;
    if (http_status===200 && data?.ok===true && typeof data.messageId==="string" && data.messageId.trim())
      return {status:"sent",http_status,message_id:data.messageId.trim()};
    if (http_status===503 && data?.error==="WhatsApp not connected") return {status:"offline",http_status};
    return {status:[400,401,403,404].includes(http_status)?"blocked":"unknown",http_status};
  } catch { return {status:"unknown",http_status:null}; }
}

export function send(base:string,key:string,digits:string,text:string,request=fetch):Promise<Result>{
  if (!key.trim() || !/^[1-9]\d{7,14}$/.test(digits) || !text.trim() || text.length>4000)
    return Promise.resolve({status:"blocked",http_status:null});
  return bridge(base,key,{groupJid:digits+"@s.whatsapp.net",text:text.trim()},request);
}
