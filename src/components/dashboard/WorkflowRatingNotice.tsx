import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Star, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const cooldown = 14 * 24 * 60 * 60 * 1000;
const inviteEvent = "fds:rate-quote-workflow";

export function inviteWorkflowRating(actorId: string | undefined) {
  if (!actorId) return;
  try {
    const key = `fds-workflow-rating:${actorId}`;
    const now = Date.now();
    if (now - Number(localStorage.getItem(key)) < cooldown || Math.random() >= 0.2) return;
    localStorage.setItem(key, String(now));
  } catch {
    return;
  }
  window.dispatchEvent(new Event(inviteEvent));
}

export function WorkflowRatingNotice() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(inviteEvent, show);
    return () => window.removeEventListener(inviteEvent, show);
  }, []);
  return open ? <RatingForm dismiss={() => setOpen(false)} /> : null;
}

function RatingForm({ dismiss }: { dismiss: () => void }) {
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const requestId = useRef<string | null>(null);

  useEffect(() => {
    if (rating) return;
    const timer = window.setTimeout(dismiss, 18000);
    return () => window.clearTimeout(timer);
  }, [dismiss, rating]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating || pending) return;
    requestId.current ??= crypto.randomUUID();
    setPending(true);
    setError(false);
    const { error: submitError } = await supabase.rpc("fds_submit_system_feedback", {
      p_request_id: requestId.current,
      p_body: body.trim(),
      p_urgency: 1,
      p_page_label: "建立報價單",
      p_rating: rating,
    });
    setPending(false);
    if (submitError) {
      setError(true);
      return;
    }
    dismiss();
    toast.success("評分已送出");
  }

  return createPortal(<form onSubmit={submit} className="fixed bottom-4 right-4 z-[80] max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-sm overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-lg">
    <div className="flex items-center justify-between gap-2">
      <p className="text-sm font-semibold" role="status">建立報價單的體驗如何？</p>
      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label="略過評分" onClick={dismiss} disabled={pending}><X size={16} /></Button>
    </div>
    <div className="mt-1 flex gap-1" role="group" aria-label="評分">
      {[1, 2, 3, 4, 5].map((value) => <Button key={value} type="button" size="icon" variant="ghost"
        aria-label={`${value} 分`} aria-pressed={rating === value} disabled={pending}
        onClick={() => { if (rating !== value) requestId.current = null; setRating(value); }}>
        <Star size={19} aria-hidden="true" className={value <= rating ? "fill-amber-400 text-amber-700" : "text-slate-500"} />
      </Button>)}
    </div>
    {rating > 0 && <div className="mt-2 grid gap-2">
      <label htmlFor="fds-workflow-rating-comment" className="text-sm font-medium">評語（選填）</label>
      <Textarea id="fds-workflow-rating-comment" value={body} rows={2} maxLength={4000} disabled={pending}
        onChange={(event) => { requestId.current = null; setBody(event.target.value); }} />
      {error && <p role="alert" className="text-sm text-rose-700">未能送出評分，請再試。</p>}
      <Button type="submit" className="justify-self-end" disabled={pending}>送出評分</Button>
    </div>}
  </form>, document.body);
}
