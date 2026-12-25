export const PERFORMANCE_WINDOWS = [30, 60, 90, 120, 180, 360] as const;
export type PerformanceWindow = (typeof PERFORMANCE_WINDOWS)[number];

const DAY_MS = 86_400_000;
const CLOSED_STAGE_RE = /^(case\s*closed|closed|lost|結案|失敗|不成功)$/i;

export type FdsStaffMember = {
  id: string;
  name: string;
  full_name?: string | null;
  email?: string | null;
};

export type RawPitchingRow = {
  id: string;
  pitching_code?: string | null;
  pitching_name?: string | null;
  customer_name?: string | null;
  main_pm_id: string | null;
  pitching_stages?: string | null;
  enquiry_date?: string | null;
  created_date?: string | null;
  estimated_income?: number | string | null;
};

export type RawProjectRow = {
  id: string;
  bwf_pitching_id: string | null;
  created_date?: string | null;
  project_name?: string | null;
};

export type QuotePerformanceOutcome = "won" | "pending" | "lost";

export type QuotePerformanceDetailItem = {
  id: string;
  pitching_code: string | null;
  pitching_name: string | null;
  customer_name: string | null;
  pm_id: string;
  pm_name: string;
  quoted_on: string;
  age_days: number;
  outcome: QuotePerformanceOutcome;
  converted_at: string | null;
  estimated_income: number | null;
  pitching_stages: string | null;
  quote_id: string | null;
};

export type WindowMetrics = {
  days: PerformanceWindow;
  quoted: number;
  won: number;
  pending: number;
  lost: number;
  hit_rate: number | null;
};

export type StaffPerformanceRow = {
  id: string;
  name: string;
  full_name: string | null;
  windows: Record<string, WindowMetrics>;
};

export type QuotePerformanceReport = {
  as_of: string;
  as_of_date: string;
  windows: number[];
  staff: StaffPerformanceRow[];
  totals: Record<string, WindowMetrics>;
  details: QuotePerformanceDetailItem[];
};

/** Format a Date as a Hong Kong business date (`YYYY-MM-DD`). */
export function hkDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Shift a `YYYY-MM-DD` date string backwards by `days`. */
export function minusDays(dateStr: string, days: number): string {
  return new Date(Date.parse(`${dateStr}T00:00:00Z`) - days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function emptyWindow(days: PerformanceWindow): WindowMetrics {
  return { days, quoted: 0, won: 0, pending: 0, lost: 0, hit_rate: null };
}

function finalizeWindow(m: WindowMetrics): WindowMetrics {
  return {
    ...m,
    hit_rate: m.quoted > 0 ? m.won / m.quoted : null,
  };
}

function toHkDateString(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return hkDate(new Date(parsed));
}

function parseIncome(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function computeQuotePerformanceReport(input: {
  staff: FdsStaffMember[];
  pitchings: RawPitchingRow[];
  projects: RawProjectRow[];
  quoteIdByPitchingId?: Map<string, string> | Record<string, string>;
  asOf?: Date;
}): QuotePerformanceReport {
  const now = input.asOf ?? new Date();
  const asOfDate = hkDate(now);
  const todayHkMidnight = Date.parse(`${asOfDate}T00:00:00+08:00`);

  const staffById = new Map<string, FdsStaffMember>();
  for (const s of input.staff) {
    if (!s.id) continue;
    const name = String(s.name ?? "").trim();
    if (!name) continue;
    staffById.set(s.id, {
      id: s.id,
      name,
      full_name: s.full_name?.trim() || null,
      email: s.email?.trim() || null,
    });
  }

  // Earliest project created_date and fallback project_name per pitching_id.
  const convertedAtByPitchingId = new Map<string, string>();
  const projectNameByPitchingId = new Map<string, string>();
  const convertedPitchingIds = new Set<string>();
  for (const proj of input.projects) {
    const pid = proj.bwf_pitching_id?.trim();
    if (!pid) continue;
    convertedPitchingIds.add(pid);
    const projectName = proj.project_name?.trim();
    if (projectName && !projectNameByPitchingId.has(pid)) {
      projectNameByPitchingId.set(pid, projectName);
    }
    const created = proj.created_date ? String(proj.created_date).trim() : "";
    if (!created) continue;
    const existing = convertedAtByPitchingId.get(pid);
    if (!existing) {
      convertedAtByPitchingId.set(pid, created);
    } else {
      const a = Date.parse(created);
      const b = Date.parse(existing);
      if (Number.isFinite(a) && Number.isFinite(b) && a < b) {
        convertedAtByPitchingId.set(pid, created);
      }
    }
  }

  const getQuoteId = (pitchingId: string): string | null => {
    const map = input.quoteIdByPitchingId;
    if (!map) return null;
    if (map instanceof Map) return map.get(pitchingId) ?? null;
    return map[pitchingId] ?? null;
  };

  const maxWindow = PERFORMANCE_WINDOWS[PERFORMANCE_WINDOWS.length - 1];
  const staffWindows = new Map<string, Record<string, WindowMetrics>>();
  const totals: Record<string, WindowMetrics> = {};
  for (const days of PERFORMANCE_WINDOWS) {
    totals[String(days)] = emptyWindow(days);
  }
  for (const [id] of staffById) {
    const map: Record<string, WindowMetrics> = {};
    for (const days of PERFORMANCE_WINDOWS) {
      map[String(days)] = emptyWindow(days);
    }
    staffWindows.set(id, map);
  }

  const seenPitchings = new Set<string>();
  const details: QuotePerformanceDetailItem[] = [];

  for (const p of input.pitchings) {
    if (!p.id || seenPitchings.has(p.id)) continue;
    const pmId = p.main_pm_id?.trim() ?? "";
    const pm = staffById.get(pmId);
    if (!pm) continue;

    const quotedOn = toHkDateString(p.enquiry_date) ?? toHkDateString(p.created_date);
    if (!quotedOn) continue;

    const quotedMidnight = Date.parse(`${quotedOn}T00:00:00+08:00`);
    if (!Number.isFinite(quotedMidnight)) continue;
    const ageDays = Math.round((todayHkMidnight - quotedMidnight) / DAY_MS);
    if (ageDays < 0 || ageDays >= maxWindow) continue;

    seenPitchings.add(p.id);

    const isWon = convertedPitchingIds.has(p.id);
    const stage = p.pitching_stages?.trim() || null;
    const isClosed = !isWon && Boolean(stage && CLOSED_STAGE_RE.test(stage));
    const outcome: QuotePerformanceOutcome = isWon
      ? "won"
      : isClosed
        ? "lost"
        : "pending";

    const rowMap = staffWindows.get(pmId)!;
    for (const days of PERFORMANCE_WINDOWS) {
      if (ageDays < days) {
        const key = String(days);
        const sm = rowMap[key];
        const tm = totals[key];
        sm.quoted += 1;
        tm.quoted += 1;
        if (outcome === "won") {
          sm.won += 1;
          tm.won += 1;
        } else if (outcome === "lost") {
          sm.lost += 1;
          tm.lost += 1;
        } else {
          sm.pending += 1;
          tm.pending += 1;
        }
      }
    }

    const customerName = p.customer_name?.trim() || null;
    details.push({
      id: p.id,
      pitching_code: p.pitching_code?.trim() || null,
      pitching_name:
        p.pitching_name?.trim() ||
        projectNameByPitchingId.get(p.id) ||
        customerName ||
        null,
      customer_name: customerName,
      pm_id: pm.id,
      pm_name: pm.name,
      quoted_on: quotedOn,
      age_days: ageDays,
      outcome,
      converted_at: convertedAtByPitchingId.get(p.id) ?? null,
      estimated_income: parseIncome(p.estimated_income),
      pitching_stages: stage,
      quote_id: getQuoteId(p.id),
    });
  }

  details.sort(
    (a, b) =>
      b.quoted_on.localeCompare(a.quoted_on) ||
      a.pm_name.localeCompare(b.pm_name, "zh-HK") ||
      (a.pitching_code ?? a.id).localeCompare(b.pitching_code ?? b.id),
  );

  const finalizedTotals: Record<string, WindowMetrics> = {};
  for (const days of PERFORMANCE_WINDOWS) {
    const key = String(days);
    finalizedTotals[key] = finalizeWindow(totals[key]);
  }

  const staffRows: StaffPerformanceRow[] = [...staffById.values()]
    .map((s) => {
      const raw = staffWindows.get(s.id)!;
      const windows: Record<string, WindowMetrics> = {};
      for (const days of PERFORMANCE_WINDOWS) {
        const key = String(days);
        windows[key] = finalizeWindow(raw[key]);
      }
      return {
        id: s.id,
        name: s.name,
        full_name: s.full_name ?? null,
        windows,
      };
    })
    .sort((a, b) => {
      const aw = a.windows["360"];
      const bw = b.windows["360"];
      const ar = aw?.hit_rate ?? -1;
      const br = bw?.hit_rate ?? -1;
      return (
        br - ar ||
        (bw?.quoted ?? 0) - (aw?.quoted ?? 0) ||
        a.name.localeCompare(b.name, "zh-HK")
      );
    });

  return {
    as_of: now.toISOString(),
    as_of_date: asOfDate,
    windows: [...PERFORMANCE_WINDOWS],
    staff: staffRows,
    totals: finalizedTotals,
    details,
  };
}
