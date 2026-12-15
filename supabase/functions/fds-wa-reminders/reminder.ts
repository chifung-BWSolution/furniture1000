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
    main_pm?: { name?: string | null; work_phone?: string | null } | null;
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

/** Morning, afternoon, or a window that crosses noon. */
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
  return hkTomorrow(day, now) ? "聽日（" + date + "）" : date;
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
 * Piece count comes only from the logistics waybill on the same delivery day.
 * A sheet from another date is a different shipment. Order quantity is not a substitute.
 */
export function piecesForDelivery(lines: WaybillLine[], deliveryDay: string) {
  const parsed = lines.flatMap(line => {
    const count = waybillPieces(line.description);
    const day = line.service_date?.slice(0, 10) ?? "";
    return count && /^\d{4}-\d{2}-\d{2}$/.test(day) ? [{ day, count }] : [];
  });
  const sameDay = parsed.filter(row => row.day === deliveryDay);
  if (!sameDay.length) return null;
  return sameDay.reduce((total, row) => total + row.count, 0);
}

export function isPpProject(code: string) {
  return /^BWF-PP\d/i.test(code);
}

export function managerLine(name?: string | null, phone?: string | null) {
  const person = name?.trim().replace(/\s+/g, " ") ?? "";
  if (!/^[\p{L}\p{M} .'-]{2,40}$/u.test(person)) return "";
  const tel = (phone ?? "").trim().replace(/[^\d+\s()-]/g, "").replace(/\s+/g, " ");
  const shown = /^[+\d][\d\s()-]{5,22}$/.test(tel) ? " " + tel : "";
  return "專責項目經理：" + person + shown;
}

export function installSpanDays(start: string | null, end: string | null) {
  if (!start || !end) return null;
  const gap = dayGap(end.slice(0, 10), start.slice(0, 10));
  if (gap == null || gap <= 0 || gap > 30) return null;
  return gap + 1;
}

export function reminderText(s: Schedule, install: boolean | null, copy: { contactName?: string | null; projectCode?: string | null; pieces: number | null; installDays: number | null; managerName?: string | null; managerPhone?: string | null }, now = new Date()) {
  const withInstall = install !== false;
  const delivery = whenLabel(s.delivery_day, s.delivery_from, s.delivery_to, now);
  const pieces = copy.pieces != null ? "，大約 " + copy.pieces + " 件" : "";
  const project = copy.projectCode && /^[A-Za-z0-9._/-]{1,64}$/.test(copy.projectCode) ? "（" + copy.projectCode + "）" : "";
  const deliveryLine = "送貨：" + delivery + "送到" + pieces + "。麻煩安排人收貨，預留搬運通道。收貨時對一對件數同檢查外箱，如果有缺件或者損壞，請即場同送貨員講，並影相回覆我哋。" +
    (withInstall ? "貨請保留原包裝，放近安裝位置，等安裝師傅嚟到先拆箱。" : "");
  const lines = [
    contactSalutation(copy.contactName) + "，你好！我哋係 BW，提提你" + (withInstall ? "送貨同安裝" : "送貨") + project + "：",
    deliveryLine,
  ];
  if (withInstall) {
    const visit = s.installer_day ? "安裝師傅 " + whenLabel(s.installer_day, s.installer_from, s.installer_to, now) + "到" : "安裝師傅幾時到，稍後再同你確認";
    const duration = copy.installDays != null ? "，預計大約要 " + copy.installDays + " 日" : "";
    lines.push("安裝：" + visit + duration + "。麻煩預先清空安裝位置。做完之後，我哋會執拾並帶走所有包裝垃圾。");
  }
  const manager = managerLine(copy.managerName, copy.managerPhone);
  if (manager) lines.push(manager);
  lines.push("如果要改安排或者有問題，回覆呢個訊息就得。多謝！");
  lines.push("想睇多啲或者最新產品目錄，歡迎瀏覽：");
  lines.push("www.bwoffice.asia");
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
    o.site_arrival_date_est?.slice(0,10) !== d.delivery_day || isPpProject(p.project_code)) return null;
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
        managerName:p.main_pm?.name,
        managerPhone:p.main_pm?.work_phone,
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
