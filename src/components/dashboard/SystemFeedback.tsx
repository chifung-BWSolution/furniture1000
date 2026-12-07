import { useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { MessageSquarePlus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Textarea } from "@/components/ui/textarea";
import { usePlatformRole } from "@/hooks/use-platform-role";

const labels = { 1: "一般", 2: "優先", 3: "緊急" } as const;
const statuses = { new: "待處理", in_progress: "處理中", resolved: "已解決", closed: "已關閉" } as const;
type Urgency = keyof typeof labels;
type Status = keyof typeof statuses;
type Row = {
  id: string; body: string; urgency: Urgency; status: Status; revision: number;
  page_label: string | null; submitter_email: string | null; created_at: string; rating: number | null;
};

export function SystemFeedbackButton({ pageLabel }: { pageLabel: string }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [urgency, setUrgency] = useState<Urgency>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const requestId = useRef<string | null>(null);
  const source = useRef(pageLabel);

  function changeOpen(next: boolean) {
    if (pending) return;
    if (next) {
      source.current = pageLabel.slice(0, 160);
      setBody("");
      setUrgency(1);
      setError(false);
      requestId.current = null;
    }
    setOpen(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (!text || pending) return;
    requestId.current ??= crypto.randomUUID();
    setPending(true);
    const { error: submitError } = await supabase.rpc("fds_submit_system_feedback", {
      p_request_id: requestId.current, p_body: text, p_urgency: urgency, p_page_label: source.current,
    });
    setPending(false);
    if (submitError) { setError(true); return; }
    setOpen(false);
    toast.success("意見已提交");
  }

  return <>
    <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground" aria-label="提供意見" onClick={() => changeOpen(true)}>
      <MessageSquarePlus className="h-3.5 w-3.5" />提供意見
    </Button>
    <Modal
      open={open}
      onOpenChange={(next) => { if (next === open || (pending && !next)) return; changeOpen(next); }}
      onPointerDownOutside={(event) => {
        const target = event.target;
        if (target instanceof Element && target.closest("[role='menu']")) event.preventDefault();
      }}
      title="提供意見"
      size="lg"
      footer={<>
        <Button type="button" variant="outline" disabled={pending} onClick={() => changeOpen(false)}>取消</Button>
        <Button type="submit" form="fds-feedback-form" disabled={!body.trim() || pending}>提交意見</Button>
      </>}
    >
      <form id="fds-feedback-form" className="grid gap-3 text-left" onSubmit={(event) => void submit(event)}>
        <label htmlFor="fds-feedback-urgency" className="text-sm font-semibold">緊急程度</label>
        <select id="fds-feedback-urgency" className="h-10 w-full rounded-md border px-3" value={urgency} disabled={pending} onChange={(event) => { requestId.current = null; setUrgency(Number(event.target.value) as Urgency); }}>
          {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label htmlFor="fds-feedback-body" className="text-sm font-semibold">意見</label>
        <Textarea id="fds-feedback-body" required maxLength={4000} rows={5} value={body} disabled={pending} onChange={(event) => { requestId.current = null; setBody(event.target.value); }} />
        {error && <p role="alert" className="text-sm text-rose-700">未能提交意見，請再試。</p>}
      </form>
    </Modal>
  </>;
}

export function FeedbackInbox() {
  const { profileRole } = usePlatformRole();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);
  const admin = (profileRole ?? "").toLowerCase() === "admin";

  async function load() {
    setError(false);
    const { data, error: loadError } = await supabase.from("fds_system_feedback")
      .select("id,body,urgency,status,revision,page_label,submitter_email,created_at,rating")
      .order("urgency", { ascending: false }).order("created_at", { ascending: false }).limit(15).returns<Row[]>();
    if (loadError) { setError(true); setRows([]); return; }
    setRows(data ?? []);
  }

  if (!admin) return null;
  return <section className="rounded-xl border bg-white p-4">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-base font-bold">意見反饋</h3>
      <Button type="button" variant="outline" size="sm" onClick={() => void load()}>{rows ? "重新載入" : "查看反饋"}</Button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-rose-700">未能載入反饋</p>}
    {rows?.length === 0 && <p className="mt-3 text-sm text-muted-foreground">未有反饋</p>}
    {rows && rows.length > 0 && <ul className="mt-3 divide-y text-sm">
      {rows.map((item) => <li key={item.id} className="py-2">
        <button type="button" className="text-left font-semibold" onClick={() => setSelected(item)}>{item.rating != null ? `評分 ${item.rating}／5 ${item.body}` : item.body}</button>
        <p className="text-muted-foreground">{labels[item.urgency]} · {statuses[item.status]} · {item.submitter_email ?? "—"}</p>
      </li>)}
    </ul>}
    {selected && <StatusEditor item={selected} onClose={() => { setSelected(null); void load(); }} />}
  </section>;
}

function StatusMenu({ label, pending, onPick }: { label: string; pending: boolean; onPick: (status: Status) => void }) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null);
  return <>
    <button
      ref={buttonRef}
      type="button"
      className="inline-flex h-9 items-center rounded-md bg-teal-700 px-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
      aria-haspopup="menu"
      aria-expanded={menu !== null}
      aria-label="處理狀態"
      disabled={pending}
      onClick={() => {
        const rect = buttonRef.current?.getBoundingClientRect();
        if (!rect) return;
        setMenu((current) => current ? null : { top: rect.top - 4, left: rect.right });
      }}
    >{label}</button>
    {menu && createPortal(
      <div role="menu" className="fixed z-[80] grid min-w-32 rounded-md border bg-white p-1 text-sm shadow-lg" style={{ top: menu.top, left: menu.left, transform: "translate(-100%, -100%)" }}>
        {(Object.entries(statuses) as [Status, string][]).map(([value, text]) => (
          <button key={value} type="button" role="menuitem" className="rounded px-2 py-1.5 text-left hover:bg-slate-100" onClick={() => { setMenu(null); onPick(value); }}>{text}</button>
        ))}
      </div>,
      document.body,
    )}
  </>;
}

function StatusEditor({ item, onClose }: { item: Row; onClose: () => void }) {
  const [current, setCurrent] = useState(item);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function save(status: Status) {
    if (status === current.status || pending) return;
    setPending(true);
    setError("");
    const { data, error: saveError } = await supabase.from("fds_system_feedback").update({ status })
      .eq("id", current.id).eq("revision", current.revision).select("id,status,revision").maybeSingle();
    setPending(false);
    if (saveError || !data) { setError(saveError ? "未能保存狀態，請再試。" : "狀態已變更或權限已更新。請關閉並重新開啟。"); return; }
    setCurrent({ ...current, status: data.status as Status, revision: data.revision as number });
    toast.success("狀態已更新");
  }
  return <Modal
    open
    onOpenChange={(next) => { if (!next && !pending) onClose(); }}
    onPointerDownOutside={(event) => {
      const target = event.target;
      if (target instanceof Element && target.closest("[role='menu']")) event.preventDefault();
    }}
    title="反饋詳情"
    size="lg"
    footer={<>
      <StatusMenu label={statuses[current.status]} pending={pending || Boolean(error && error.includes("權限"))} onPick={(status) => void save(status)} />
      <Button type="button" variant="outline" disabled={pending} onClick={onClose}>關閉</Button>
    </>}
  >
    <div className="space-y-2 text-left">
      <p className="text-xs text-muted-foreground">{labels[current.urgency]} · {current.submitter_email ?? "—"}{current.page_label ? ` · ${current.page_label}` : ""}{current.rating != null ? ` · 評分 ${current.rating}／5` : ""}</p>
      <p className="whitespace-pre-wrap text-base leading-7">{current.body}</p>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </div>
  </Modal>;
}
