import {
  PERFORMANCE_WINDOWS,
  type QuotePerformanceReport,
  type WindowMetrics,
} from "./quotePerformance.ts";

const FONT =
  "'Microsoft JhengHei','PingFang TC','Noto Sans TC',Arial,sans-serif";
const INK = "#0b1d2e";
const TEAL = "#0f766e";
const MUTED = "#52657a";
const LINE = "#e2e8f0";
const DEFAULT_REPORT_URL =
  "https://www.bwteam-furniture.com/fds/reports/quote-performance";

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );

const fmtCount = (value: number) =>
  new Intl.NumberFormat("zh-HK").format(value);

const fmtRate = (rate: number | null) =>
  rate == null ? "—" : `${(rate * 100).toFixed(1)}%`;

function matrixCell(metrics: WindowMetrics | undefined, isTotal = false): string {
  const rate = metrics?.hit_rate ?? null;
  const won = metrics?.won ?? 0;
  const quoted = metrics?.quoted ?? 0;
  const bg = isTotal ? "#f4f7fa" : "#ffffff";
  const rateColor = quoted > 0 ? TEAL : MUTED;
  return `<td align="right" style="padding:12px 6px;background:${bg};border-bottom:1px solid ${LINE};vertical-align:top;white-space:nowrap;font-variant-numeric:tabular-nums">
    <div style="font-size:13px;font-weight:700;color:${rateColor};line-height:1.25">${fmtRate(rate)}</div>
    <div style="font-size:11px;color:${MUTED};margin-top:3px">${fmtCount(won)} / ${fmtCount(quoted)}</div>
  </td>`;
}

function summaryCard(label: string, metrics: WindowMetrics | undefined): string {
  return `<td width="33.33%" valign="top" style="padding:0 12px 0 0">
    <p style="margin:0 0 6px;font-size:12px;color:${MUTED}">${escapeHtml(label)}</p>
    <p style="margin:0;font-size:28px;line-height:1.1;font-weight:700;color:${TEAL};font-variant-numeric:tabular-nums">${fmtRate(metrics?.hit_rate ?? null)}</p>
    <p style="margin:5px 0 0;font-size:12px;color:${MUTED}">成交 ${fmtCount(metrics?.won ?? 0)} / 報價 ${fmtCount(metrics?.quoted ?? 0)}</p>
  </td>`;
}

function breakdownTable(
  title: string,
  report: QuotePerformanceReport,
  windowKey: string,
): string {
  const th = `padding:9px 8px;background:#f4f7fa;color:${MUTED};font-size:12px;font-weight:600;border-bottom:1px solid ${LINE};white-space:nowrap`;
  const td = `padding:11px 8px;border-bottom:1px solid #edf1f5;font-size:13px;line-height:1.4;font-variant-numeric:tabular-nums`;
  const rows = report.staff
    .map((person) => {
      const m = person.windows[windowKey];
      return `<tr>
        <th scope="row" align="left" style="${td};font-weight:600;color:${INK}">${escapeHtml(person.name)}</th>
        <td align="right" style="${td};color:${INK}">${fmtCount(m?.quoted ?? 0)}</td>
        <td align="right" style="${td};color:${TEAL};font-weight:600">${fmtCount(m?.won ?? 0)}</td>
        <td align="right" style="${td};color:#b45309">${fmtCount(m?.pending ?? 0)}</td>
        <td align="right" style="${td};color:${MUTED}">${fmtCount(m?.lost ?? 0)}</td>
        <td align="right" style="${td};color:${(m?.quoted ?? 0) > 0 ? TEAL : MUTED};font-weight:700">${fmtRate(m?.hit_rate ?? null)}</td>
      </tr>`;
    })
    .join("");
  const total = report.totals[windowKey];
  return `<h2 style="margin:26px 0 10px;font-size:16px;font-weight:700;color:${INK}">${escapeHtml(title)}</h2>
    <table role="table" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;table-layout:fixed">
      <thead>
        <tr>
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
          <th scope="row" align="left" style="${td};background:#f4f7fa;font-weight:700;color:${INK}">合計</th>
          <td align="right" style="${td};background:#f4f7fa;font-weight:700;color:${INK}">${fmtCount(total?.quoted ?? 0)}</td>
          <td align="right" style="${td};background:#f4f7fa;font-weight:700;color:${TEAL}">${fmtCount(total?.won ?? 0)}</td>
          <td align="right" style="${td};background:#f4f7fa;font-weight:700;color:#b45309">${fmtCount(total?.pending ?? 0)}</td>
          <td align="right" style="${td};background:#f4f7fa;font-weight:700;color:${MUTED}">${fmtCount(total?.lost ?? 0)}</td>
          <td align="right" style="${td};background:#f4f7fa;font-weight:700;color:${TEAL}">${fmtRate(total?.hit_rate ?? null)}</td>
        </tr>
      </tbody>
    </table>`;
}

export function buildQuotePerformanceEmail(
  report: QuotePerformanceReport,
  options: { isTest?: boolean; reportUrl?: string } = {},
): { subject: string; html: string; text: string } {
  const reportUrl = options.reportUrl ?? DEFAULT_REPORT_URL;
  if (!/^https?:\/\//i.test(reportUrl)) {
    throw new Error("invalid_report_url");
  }

  const subject =
    `${options.isTest ? "[測試] " : ""}[FDS] 報價表現週報 · ${report.as_of_date}`;

  const thMatrix = `padding:9px 6px;background:#f4f7fa;color:${MUTED};font-size:11px;font-weight:600;border-bottom:1px solid ${LINE};white-space:nowrap`;

  const matrixHeaders = PERFORMANCE_WINDOWS.map(
    (d) => `<th scope="col" align="right" style="${thMatrix}">${d} 天</th>`,
  ).join("");

  const matrixRows = report.staff
    .map(
      (person) => `<tr>
        <th scope="row" align="left" style="padding:12px 6px;border-bottom:1px solid ${LINE};font-size:13px;font-weight:600;color:${INK};overflow-wrap:anywhere">${escapeHtml(person.name)}</th>
        ${PERFORMANCE_WINDOWS.map((d) => matrixCell(person.windows[String(d)])).join("")}
      </tr>`,
    )
    .join("");

  const matrixTotalRow = `<tr>
    <th scope="row" align="left" style="padding:12px 6px;background:#f4f7fa;border-bottom:1px solid ${LINE};font-size:13px;font-weight:700;color:${INK}">合計</th>
    ${PERFORMANCE_WINDOWS.map((d) => matrixCell(report.totals[String(d)], true)).join("")}
  </tr>`;

  const t30 = report.totals["30"];
  const t90 = report.totals["90"];
  const t360 = report.totals["360"];

  const html = `<!doctype html>
<html lang="zh-HK"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title>
<style>@media only screen and (max-width:600px){.outer-pad{padding:12px 0!important}.content-pad{padding:20px 14px!important}.brand-pad{padding:18px 14px!important}.email-shell{border-radius:0!important}}</style></head>
<body style="margin:0;padding:0;background:#f4f7fa;color:${INK};font-family:${FONT};font-size:14px;line-height:1.6;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">FDS 現職 ${report.staff.length} 位同事報價表現 · 30 天 ${fmtRate(t30?.hit_rate ?? null)} · 90 天 ${fmtRate(t90?.hit_rate ?? null)} · 360 天 ${fmtRate(t360?.hit_rate ?? null)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7fa"><tr><td class="outer-pad" align="center" style="padding:28px 16px">
<!--[if mso]><table role="presentation" width="680" align="center"><tr><td><![endif]-->
<table role="presentation" class="email-shell" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border:1px solid ${LINE};border-radius:14px;overflow:hidden">
  <tr><td class="brand-pad" style="background:${INK};padding:22px 28px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="color:#ffffff;font-size:22px;font-weight:700;letter-spacing:-0.4px">FDS<span style="font-size:12px;font-weight:400;color:#b7cbd8;letter-spacing:0;padding-left:10px">Furniture Design System</span></td>
      <td align="right" style="color:#b7cbd8;font-size:13px;white-space:nowrap">${escapeHtml(report.as_of_date)}</td>
    </tr></table>
  </td></tr>
  ${options.isTest ? `<tr><td><div style="background:#fffbeb;color:#92400e;padding:10px 20px;font-size:13px;text-align:center;border-bottom:1px solid #fde68a">測試發送 · 每週二香港時間 09:00 自動匯報</div></td></tr>` : ""}
  <tr><td class="content-pad" style="padding:28px 28px 26px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="top">
        <h1 style="margin:0;font-size:24px;line-height:1.35;font-weight:700;color:${INK}">報價表現週報</h1>
        <p style="margin:4px 0 0;color:${MUTED};font-size:13px">現職 ${report.staff.length} 位 FDS 同事 · 成交 / 報價及 Hit Rate（截至 ${escapeHtml(report.as_of_date)}）</p>
      </td>
      <td align="right" valign="top" style="font-size:12px;font-weight:600;color:${TEAL};padding-top:4px;white-space:nowrap">Hit Rate</td>
    </tr></table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;padding:16px 0;border-top:1px solid ${LINE};border-bottom:1px solid ${LINE}">
      <tr>
        ${summaryCard("30 天整體", t30)}
        ${summaryCard("90 天整體", t90)}
        ${summaryCard("360 天整體", t360)}
      </tr>
    </table>

    <h2 style="margin:26px 0 10px;font-size:16px;font-weight:700;color:${INK}">各周期報價表現（Hit Rate · 成交 / 報價）</h2>
    <div style="overflow-x:auto">
      <table role="table" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;min-width:540px">
        <thead>
          <tr>
            <th scope="col" align="left" style="${thMatrix};width:20%">同事</th>
            ${matrixHeaders}
          </tr>
        </thead>
        <tbody>
          ${matrixRows}
          ${matrixTotalRow}
        </tbody>
      </table>
    </div>

    ${breakdownTable("近 30 天明細", report, "30")}
    ${breakdownTable("近 90 天明細", report, "90")}

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:28px">
      <tr><td align="center" style="padding:14px 20px;border-radius:8px;background:${TEAL}">
        <a href="${escapeHtml(reportUrl)}" style="display:block;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700">開啟 FDS 報價表現報表</a>
      </td></tr>
    </table>
  </td></tr>
  <tr><td class="brand-pad" style="padding:18px 28px;background:#f8fafc;border-top:1px solid ${LINE}">
    <p style="margin:0;font-size:12px;color:${MUTED}">FDS · 每星期二香港時間 09:00 自動透過 Resend 發送</p>
  </td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;

  const lines: string[] = [
    subject,
    `現職 ${report.staff.length} 位 FDS 同事 · 截至 ${report.as_of_date}`,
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
  lines.push("", `報表連結：${reportUrl}`);

  return { subject, html, text: lines.join("\n") };
}
