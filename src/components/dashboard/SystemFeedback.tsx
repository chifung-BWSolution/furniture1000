import { useEffect, useRef, useState, type FormEvent } from "react";
import { MessageSquarePlus } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingImage } from "@/components/ui/loading-image";
import { Modal } from "@/components/ui/modal";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { uploadPermanentThumbnail } from "@/lib/imageStorage";

const labels = { 1: "一般", 2: "優先", 3: "緊急" } as const;
const statuses = { new: "待處理", in_progress: "處理中", resolved: "已解決", closed: "已關閉" } as const;
type Urgency = keyof typeof labels;
type Status = keyof typeof statuses;
const feedbackBucket = "fds-system-feedback";
const imageExtensions = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["image/gif", "gif"],
]);
const maxImages = 6;
const pageSize = 15;
type Row = {
  id: string; body: string; urgency: Urgency; status: Status; revision: number;
  page_label: string | null; submitter_email: string | null; created_at: string; rating: number | null;
};

export function SystemFeedbackButton({
  pageLabel,
  compactOnMobile = false,
}: {
  pageLabel: string;
  compactOnMobile?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [urgency, setUrgency] = useState<Urgency>(1);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [images, setImages] = useState<File[]>([]);
  const requestId = useRef<string | null>(null);
  const source = useRef(pageLabel);

  function changeOpen(next: boolean) {
    if (pending) return;
    if (next) {
      source.current = pageLabel.slice(0, 160);
      setBody("");
      setUrgency(1);
      setError("");
      setImages([]);
      requestId.current = null;
    }
    setOpen(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (pending) return;
    if (!text) { setError("請輸入意見。"); return; }
    const id = requestId.current ??= crypto.randomUUID();
    setPending(true);
    setError("");
    try {
      const paths: string[] = [];
      if (images.length > 0) {
        const { data, error: sessionError } = await supabase.auth.getSession();
        const userId = data.session?.user.id;
        if (sessionError || !userId) throw new Error("Feedback session unavailable");
        const storage = supabase.storage.from(feedbackBucket);
        for (const [index, file] of images.entries()) {
          const path = `${userId}/${id}/${index}.${imageExtensions.get(file.type)}`;
          const { error: uploadError } = await storage.upload(path, file, { contentType: file.type });
          // The same request may be retried after a lost response.
          if (uploadError && !/already exists|duplicate/i.test(uploadError.message)) throw uploadError;
          if (!uploadError) await uploadPermanentThumbnail(path, file, feedbackBucket);
          paths.push(path);
        }
      }
      const { error: submitError } = await supabase.rpc("fds_submit_system_feedback", {
        p_request_id: id, p_body: text, p_urgency: urgency, p_page_label: source.current,
        ...(paths.length > 0 ? { p_image_paths: paths } : {}),
      });
      if (submitError) throw submitError;
      setOpen(false);
      toast.success("意見已提交");
    } catch {
      setError("未能提交意見或上載圖片，請再試。");
    } finally {
      setPending(false);
    }
  }

  function addImages(files: File[]) {
    if (images.length + files.length > maxImages) {
      setError("最多可上載 6 張圖片。");
      return;
    }
    if (files.some((file) => !imageExtensions.has(file.type) || file.size < 1 || file.size > 8 * 1024 * 1024)) {
      setError("只接受每張 8 MB 以內的 JPG、PNG、WebP 或 GIF。");
      return;
    }
    requestId.current = null;
    setImages([...images, ...files]);
    setError("");
  }

  return <>
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={
        compactOnMobile
          ? "h-8 gap-1.5 px-2 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground sm:px-3"
          : "h-8 gap-1.5 text-xs text-shell-muted hover:bg-shell-accent hover:text-shell-accent-foreground"
      }
      aria-label="提供意見"
      onClick={() => changeOpen(true)}
    >
      <MessageSquarePlus className="h-3.5 w-3.5" />
      <span className={compactOnMobile ? "hidden sm:inline" : undefined}>提供意見</span>
    </Button>
    <Modal
      open={open}
      onOpenChange={(next) => { if (next === open || (pending && !next)) return; changeOpen(next); }}
      title="提供意見"
      size="lg"
      footer={<>
        <Button type="button" variant="outline" disabled={pending} onClick={() => changeOpen(false)}>取消</Button>
        <Button type="submit" form="fds-feedback-form" disabled={pending}>{pending ? "提交中…" : "提交意見"}</Button>
      </>}
    >
      <form id="fds-feedback-form" className="grid gap-3 text-left" onSubmit={(event) => void submit(event)}>
        <label htmlFor="fds-feedback-urgency" className="text-sm font-semibold">緊急程度</label>
        <Select value={String(urgency)} disabled={pending} onValueChange={(value) => { requestId.current = null; setUrgency(Number(value) as Urgency); }}>
          <SelectTrigger id="fds-feedback-urgency"><SelectValue /></SelectTrigger>
          <SelectContent className="z-[60]">
            {Object.entries(labels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <label htmlFor="fds-feedback-body" className="text-sm font-semibold">意見</label>
        <Textarea id="fds-feedback-body" required maxLength={4000} rows={5} value={body} disabled={pending} onChange={(event) => { requestId.current = null; setBody(event.target.value); setError(""); }} />
        <label htmlFor="fds-feedback-images" className="text-sm font-semibold">圖片（選填）</label>
        <Input id="fds-feedback-images" type="file" multiple accept={[...imageExtensions.keys()].join(",")} disabled={pending}
          aria-describedby="fds-feedback-image-limit" onChange={(event) => {
            addImages(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = "";
          }} />
        <p id="fds-feedback-image-limit" className="text-xs text-muted-foreground">最多 6 張，每張 8 MB。支援 JPG、PNG、WebP、GIF。</p>
        {images.length > 0 && <ul className="space-y-1 text-sm">
          {images.map((file, index) => <li key={index} className="flex items-center justify-between gap-2">
            <span className="truncate">{file.name}</span>
            <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={`移除 ${file.name}`} onClick={() => {
              requestId.current = null;
              setImages(images.filter((_, fileIndex) => fileIndex !== index));
              setError("");
            }}>移除</Button>
          </li>)}
        </ul>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
    </Modal>
  </>;
}

export function FeedbackInbox() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<Row | null>(null);

  useEffect(() => {
    let active = true;
    const start = page * pageSize;
    setRows(null);
    setError(false);
    void supabase.from("fds_system_feedback")
      .select("id,body,urgency,status,revision,page_label,submitter_email,created_at,rating", { count: "exact" })
      .order("urgency", { ascending: false }).order("created_at", { ascending: false }).order("id")
      .range(start, start + pageSize - 1).returns<Row[]>().then(({ data, count, error: loadError }) => {
        if (!active) return;
        if (loadError) { setError(true); return; }
        setTotal(count ?? 0);
        const lastPage = Math.max(0, Math.ceil((count ?? 0) / pageSize) - 1);
        if (page > lastPage) { setPage(lastPage); return; }
        setRows(data ?? []);
      });
    return () => { active = false; };
  }, [page, refresh]);

  return <section className="m-6 rounded-xl border bg-card p-4">
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-base font-bold">反饋列表</h2>
      <Button type="button" variant="outline" size="sm" disabled={!rows && !error} onClick={() => setRefresh((value) => value + 1)}>重新載入</Button>
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-destructive">未能載入反饋</p>}
    {!rows && !error && <p role="status" className="mt-3 text-sm text-muted-foreground">正在載入反饋…</p>}
    {rows?.length === 0 && <p className="mt-3 text-sm text-muted-foreground">未有反饋</p>}
    {rows && rows.length > 0 && <ul className="mt-3 divide-y text-sm">
      {rows.map((item) => <li key={item.id} className="py-2">
        <Button type="button" variant="link" className="block h-auto max-w-full truncate p-0 text-left" onClick={() => setSelected(item)}>{item.rating != null ? `評分 ${item.rating}／5 ${item.body}` : item.body}</Button>
        <p className="text-muted-foreground">{labels[item.urgency]} · {statuses[item.status]} · {item.submitter_email ?? "—"}</p>
      </li>)}
    </ul>}
    {total > pageSize && <div className="mt-4 flex items-center justify-end gap-2">
      <Button type="button" variant="outline" size="sm" disabled={!rows || page === 0} onClick={() => setPage(page - 1)}>上一頁</Button>
      <span className="text-sm text-muted-foreground">{page + 1} / {Math.ceil(total / pageSize)}</span>
      <Button type="button" variant="outline" size="sm" disabled={!rows || (page + 1) * pageSize >= total} onClick={() => setPage(page + 1)}>下一頁</Button>
    </div>}
    {selected && <StatusEditor item={selected} onClose={() => { setSelected(null); setRefresh((value) => value + 1); }} />}
  </section>;
}

function FeedbackImages({ feedbackId }: { feedbackId: string }) {
  const [images, setImages] = useState<{ url: string; thumbnail: string }[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase.from("fds_system_feedback_images")
        .select("object_path").eq("feedback_id", feedbackId).order("sort_order");
      if (error) throw error;
      const paths = (data ?? []).map((image) => image.object_path as string);
      if (paths.length === 0) { if (active) setImages([]); return; }
      const thumbnailPaths = paths.map((path) => `__thumbs/v1/${path}.webp`);
      const { data: links, error: signError } = await supabase.storage.from(feedbackBucket)
        .createSignedUrls([...paths, ...thumbnailPaths], 3600);
      if (signError) throw signError;
      const urls = new Map(links.map((link) => [link.path, link.signedUrl]));
      if (active) setImages(paths.map((path, index) => ({
        url: urls.get(path) ?? "", thumbnail: urls.get(thumbnailPaths[index]) ?? "",
      })));
    }
    void load().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [feedbackId]);

  if (failed) return <p role="alert" className="text-sm text-destructive">未能載入圖片。</p>;
  if (!images) return <p role="status" className="text-sm text-muted-foreground">正在載入圖片…</p>;
  if (images.length === 0) return null;

  return <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
    {images.map(({ url, thumbnail }, index) => <li key={index}>
      {url ? <a href={url} target="_blank" rel="noreferrer">
        <LoadingImage src={thumbnail || url} alt={`開啟附件圖片 ${index + 1}`} className="aspect-[4/3] w-full rounded-md border object-contain"
          fallback={thumbnail ? <LoadingImage src={url} alt={`開啟附件圖片 ${index + 1}`} className="h-full w-full object-contain" /> : undefined} />
      </a> : <p className="text-sm text-destructive">未能開啟圖片 {index + 1}</p>}
    </li>)}
  </ul>;
}

function StatusEditor({ item, onClose }: { item: Row; onClose: () => void }) {
  const [current, setCurrent] = useState(item);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  async function save(status: Status) {
    if (status === current.status || pending) return;
    setPending(true);
    setError("");
    const { data, error: saveError } = await supabase.from("fds_system_feedback").update({ status })
      .eq("id", current.id).eq("revision", current.revision).select("id,status,revision").maybeSingle();
    setPending(false);
    if (saveError) { setError("未能保存狀態，請再試。"); return; }
    if (!data) {
      setStale(true);
      setError("狀態已變更或權限已更新。請關閉並重新開啟。");
      return;
    }
    setCurrent({ ...current, status: data.status as Status, revision: data.revision as number });
    toast.success("狀態已更新");
  }
  return <Modal
    open
    onOpenChange={(next) => { if (!next && !pending) onClose(); }}
    title="反饋詳情"
    size="lg"
    footer={<>
      <Select value={current.status} disabled={pending || stale} onValueChange={(value) => void save(value as Status)}>
        <SelectTrigger aria-label="處理狀態" className="bg-background sm:w-32"><SelectValue /></SelectTrigger>
        <SelectContent className="z-[60]" side="top">
          {Object.entries(statuses).map(([status, label]) => <SelectItem key={status} value={status}>{label}</SelectItem>)}
        </SelectContent>
      </Select>
      <Button type="button" variant="outline" disabled={pending} onClick={onClose}>關閉</Button>
    </>}
  >
    <div className="space-y-2 text-left">
      <p className="text-xs text-muted-foreground">{labels[current.urgency]} · {current.submitter_email ?? "—"}{current.page_label ? ` · ${current.page_label}` : ""}{current.rating != null ? ` · 評分 ${current.rating}／5` : ""}</p>
      {current.body && <p className="whitespace-pre-wrap break-words text-base leading-7">{current.body}</p>}
      <FeedbackImages feedbackId={current.id} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  </Modal>;
}
