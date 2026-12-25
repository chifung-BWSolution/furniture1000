import {
  companyFooterText,
  EMAIL_FONT_STACK,
  renderBrandedEmail,
  renderCtaButton,
} from "./brandedEmail.ts";
import { escapeHtml } from "./escapeHtml.ts";
import { formatInternalEmailSubject } from "./internalEmailSubject.ts";
import {
  PERFORMANCE_WINDOWS,
  type QuotePerformanceReport,
  type WindowMetrics,
} from "./quotePerformance.ts";

const INK = "#0E1B3A";
const ACCENT = "#2F6BED";
const MUTED = "#64748B";
const LINE = "#E5EAF3";
const SOFT_BG = "#F5F9FF";
const DEFAULT_REPORT_URL =
  "https://www.bwteam-furniture.com/fds/reports/quote-performance";

const fmtCount = (value: number) =>
  new Intl.NumberFormat("zh-HK").format(value);

const fmtRate = (rate: number | null) =>
  rate == null ? "—" : `${(rate * 100).toFixed(1)}%`;

function matrixCell(metrics: WindowMetrics | undefined, isTotal = false): string {
  const rate = metrics?.hit_rate ?? null;
  const won = metrics?.won ?? 0;
  const quoted = metrics?.quoted ?? 0;
  const bg = isTotal ? SOFT_BG : "#FFFFFF";
  const rateColor = quoted > 0 ? ACCENT : MUTED;
  return `<td align="right" style="padding:11px 6px;background-color:${bg};border-top:1px solid #E9EDF5;vertical-align:top;white-space:nowrap;font-family:${EMAIL_FONT_STACK};font-variant-numeric:tabular-nums;">
    <div style="font-size:13px;font-weight:700;color:${rateColor};line-height:1.25;">${fmtRate(rate)}</div>
    <div style="font-size:11px;color:${MUTED};margin-top:3px;">${fmtCount(won)} / ${fmtCount(quoted)}</div>
  </td>`;
}

function summaryCard(label: string, metrics: WindowMetrics | undefined): string {
  return `<td width="33.33%" valign="top" style="padding:0 12px 0 0;font-family:${EMAIL_FONT_STACK};">
    <div style="font-size:12px;color:${MUTED};margin-bottom:6px;">${escapeHtml(label)}</div>
    <div style="font-size:26px;line-height:1.15;font-weight:700;color:${ACCENT};font-variant-numeric:tabular-nums;">${fmtRate(metrics?.hit_rate ?? null)}</div>
    <div style="font-size:12px;color:${MUTED};margin-top:4px;">成交 ${fmtCount(metrics?.won ?? 0)} / 報價 ${fmtCount(metrics?.quoted ?? 0)}</div>
  </td>`;
}

function breakdownTable(
  title: string,
  report: QuotePerformanceReport,
  windowKey: string,
): string {
  const th = `padding:10px 8px;background-color:${SOFT_BG};color:#475569;font-family:${EMAIL_FONT_STACK};font-size:12px;font-weight:700;white-space:nowrap;`;
  const td = `padding:11px 8px;border-top:1px solid #E9EDF5;font-family:${EMAIL_FONT_STACK};font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums;`;
  const rows = report.staff
    .map((person) => {
      const m = person.windows[windowKey];
      return `<tr>
        <th scope="row" align="left" style="${td}font-weight:600;color:${INK};">${escapeHtml(person.name)}</th>
        <td align="right" style="${td}color:${INK};">${fmtCount(m?.quoted ?? 0)}</td>
        <td align="right" style="${td}color:${ACCENT};font-weight:600;">${fmtCount(m?.won ?? 0)}</td>
        <td align="right" style="${td}color:#B45309;">${fmtCount(m?.pending ?? 0)}</td>
        <td align="right" style="${td}color:${MUTED};">${fmtCount(m?.lost ?? 0)}</td>
        <td align="right" style="${td}color:${(m?.quoted ?? 0) > 0 ? ACCENT : MUTED};font-weight:700;">${fmtRate(m?.hit_rate ?? null)}</td>
      </tr>`;
    })
    .join("");
  const total = report.totals[windowKey];
  return `<div style="margin-top:28px;">
    <div style="font-family:${EMAIL_FONT_STACK};font-size:16px;font-weight:700;color:${INK};margin-bottom:10px;">${escapeHtml(title)}</div>
    <table role="table" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:#FFFFFF;border:1px solid ${LINE};border-radius:12px;border-collapse:separate;overflow:hidden;table-layout:fixed;">
      <thead>
        <tr style="background-color:${SOFT_BG};">
          <th scope="col" width="28%" align="left" style="${th}">同事</th>
          <th scope="col" width="14%" align="right" style="${th}">報價</th>
          <th scope="col" width="14%" align="right" style="${th}">成交</th>
          <th scope="col" width="14%" align="right" style="${th}">跟進中</th>
          <th scope="col" width="14%" align="right" style="${th}">未成交</th>
          <th scope="col" width="16%" align="right" style="${th}">Hit Rate</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
        <tr>
          <th scope="row" align="left" style="${td}background-color:${SOFT_BG};font-weight:700;color:${INK};">合計</th>
          <td align="right" style="${td}background-color:${SOFT_BG};font-weight:700;color:${INK};">${fmtCount(total?.quoted ?? 0)}</td>
          <td align="right" style="${td}background-color:${SOFT_BG};font-weight:700;color:${ACCENT};">${fmtCount(total?.won ?? 0)}</td>
          <td align="right" style="${td}background-color:${SOFT_BG};font-weight:700;color:#B45309;">${fmtCount(total?.pending ?? 0)}</td>
          <td align="right" style="${td}background-color:${SOFT_BG};font-weight:700;color:${MUTED};">${fmtCount(total?.lost ?? 0)}</td>
          <td align="right" style="${td}background-color:${SOFT_BG};font-weight:700;color:${ACCENT};">${fmtRate(total?.hit_rate ?? null)}</td>
        </tr>
      </tbody>
    </table>
  </div>`;
}

export function buildQuotePerformanceEmail(
  report: QuotePerformanceReport,
  options: { isTest?: boolean; reportUrl?: string } = {},
): { subject: string; html: string; text: string } {
  const reportUrl = options.reportUrl ?? DEFAULT_REPORT_URL;
  if (!/^https?:\/\//i.test(reportUrl)) {
    throw new Error("invalid_report_url");
  }

  const subject = formatInternalEmailSubject(
    `報價表現週報（${report.as_of_date}）`,
    { isTest: options.isTest },
  );

  const t30 = report.totals["30"];
  const t90 = report.totals["90"];
  const t360 = report.totals["360"];

  const preheader =
    `FDS 現職 ${report.staff.length} 位同事報價表現 · 30 天 ${fmtRate(t30?.hit_rate ?? null)} · 90 天 ${fmtRate(t90?.hit_rate ?? null)} · 360 天 ${fmtRate(t360?.hit_rate ?? null)}`;

  const heading = "FDS 報價表現週報";
  const subheading = `現職 ${report.staff.length} 位 FDS 同事 · 成交 / 報價及 Hit Rate（截至 ${report.as_of_date}）`;

  const thMatrix = `padding:10px 6px;background-color:${SOFT_BG};color:#475569;font-family:${EMAIL_FONT_STACK};font-size:11.5px;font-weight:700;white-space:nowrap;`;
  const matrixHeaders = PERFORMANCE_WINDOWS.map(
    (d) => `<th scope="col" align="right" style="${thMatrix}">${d} 天</th>`,
  ).join("");

  const matrixRows = report.staff
    .map(
      (person) => `<tr>
        <th scope="row" align="left" style="padding:11px 8px;border-top:1px solid #E9EDF5;font-family:${EMAIL_FONT_STACK};font-size:13px;font-weight:600;color:${INK};overflow-wrap:anywhere;">${escapeHtml(person.name)}</th>
        ${PERFORMANCE_WINDOWS.map((d) => matrixCell(person.windows[String(d)])).join("")}
      </tr>`,
    )
    .join("");

  const matrixTotalRow = `<tr>
    <th scope="row" align="left" style="padding:11px 8px;background-color:${SOFT_BG};border-top:1px solid #E9EDF5;font-family:${EMAIL_FONT_STACK};font-size:13px;font-weight:700;color:${INK};">合計</th>
    ${PERFORMANCE_WINDOWS.map((d) => matrixCell(report.totals[String(d)], true)).join("")}
  </tr>`;

  const summaryBoxHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background-color:${SOFT_BG};border:1px solid #E6EEFB;border-radius:14px;border-collapse:separate;margin-top:24px;">
    <tr>
      <td style="padding:20px 24px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;">
          <tr>
            ${summaryCard("30 天整體", t30)}
            ${summaryCard("90 天整體", t90)}
            ${summaryCard("360 天整體", t360)}
          </tr>
        </table>
      </td>
    </tr>
  </table>`;

  const matrixHtml = `<div style="margin-top:28px;">
    <div style="font-family:${EMAIL_FONT_STACK};font-size:16px;font-weight:700;color:${INK};margin-bottom:10px;">各周期報價表現（Hit Rate · 成交 / 報價）</div>
    <div style="overflow-x:auto;">
      <table role="table" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;min-width:520px;background-color:#FFFFFF;border:1px solid ${LINE};border-radius:12px;border-collapse:separate;overflow:hidden;">
        <thead>
          <tr style="background-color:${SOFT_BG};">
            <th scope="col" align="left" style="${thMatrix}width:22%;padding-left:8px;">同事</th>
            ${matrixHeaders}
          </tr>
        </thead>
        <tbody>
          ${matrixRows}
          ${matrixTotalRow}
        </tbody>
      </table>
    </div>
  </div>`;

  const contentHtml = `${summaryBoxHtml}
    ${matrixHtml}
    ${breakdownTable("近 30 天明細", report, "30")}
    ${breakdownTable("近 90 天明細", report, "90")}
    ${renderCtaButton("開啟 FDS 報價表現報表", reportUrl)}`;

  const noteHtml = options.isTest
    ? "此封為測試發送。正式排程於每星期二香港時間 09:00 自動透過 Resend 寄出。"
    : "本報告由 FDS 排程於每星期二香港時間 09:00 自動透過 Resend 發送。";

  const html = renderBrandedEmail({
    locale: "zh-Hant",
    preheader,
    heading,
    subheading,
    contentHtml,
    noteHtml,
  });

  const lines: string[] = [
    subject,
    subheading,
    "",
    "各周期報價表現（Hit Rate · 成交/報價）",
  ];
  for (const person of report.staff) {
    const cells = PERFORMANCE_WINDOWS.map((d) => {
      const m = person.windows[String(d)];
      return `${d}天 ${fmtRate(m?.hit_rate ?? null)} (${m?.won ?? 0}/${m?.quoted ?? 0})`;
    });
    lines.push(`${person.name}：${cells.join("｜")}`);
  }
  const totalCells = PERFORMANCE_WINDOWS.map((d) => {
    const m = report.totals[String(d)];
    return `${d}天 ${fmtRate(m?.hit_rate ?? null)} (${m?.won ?? 0}/${m?.quoted ?? 0})`;
  });
  lines.push(`合計：${totalCells.join("｜")}`);
  lines.push("", `報表連結：${reportUrl}`, "", companyFooterText("zh-Hant"));

  return { subject, html, text: lines.join("\n") };
}
