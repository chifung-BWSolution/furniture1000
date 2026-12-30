import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'changelog.json');
const CACHE_FILE = path.join(ROOT, 'src', 'data', 'changelog-zh-cache.json');

const MODULE_RULES = [
  { module: 'RFQ 採購', patterns: [/rfq/i, /procurement/i, /supplierportal/i, /invite-supplier/i] },
  { module: '3D 與 SKP 建模', patterns: [/skp/i, /tripo/i, /furniture[-_]?model/i, /glb/i, /orthographic/i, /dimension/i, /workers\/skp/i] },
  { module: '供應商文件與解析', patterns: [/process-jobs/i, /pdf-split/i, /catalog-thumb/i, /extraction/i, /supplier[-_]?doc/i, /asana/i, /ocr/i, /parse_pdf/i] },
  { module: '通知與排程', patterns: [/email/i, /notification/i, /digest/i, /wa[-_]reminder/i, /whatsapp/i, /resend/i, /cron/i, /auto[-_]?flow/i] },
  { module: 'PM 報價', patterns: [/pmbudget/i, /pmquick/i, /package[-_]?pricing/i, /presentation/i, /canva/i, /gamma/i, /fds2-pm/i] },
  { module: '傢俬報價', patterns: [/quote/i, /quotation/i, /bwf_quote/i, /quick[-_]?quote/i, /pitching/i, /reference/i] },
  { module: '設計師選傢俬', patterns: [/designer/i, /furnituresearch/i, /search-by-image/i, /embed-products/i, /visual-match/i, /common/i, /category[-_]?demand/i] },
  { module: '成功案例', patterns: [/case[-_]?showcase/i, /caseorders/i, /casephotos/i, /caseclients/i, /fetch-bwa-works/i, /completion/i] },
  { module: '分析報表', patterns: [/report/i, /performance/i, /upload[-_]?log/i, /sales/i, /usage[-_]?stat/i] },
  { module: '網上發布', patterns: [/shopify/i, /publish/i, /copywriting/i, /abnormal/i, /similar/i, /furnituregroupcheck/i, /rts/i, /delist/i] },
  { module: '廠家目錄', patterns: [/factor/i, /manufacturer/i, /supplier[-_]?company/i] },
  { module: '產品管理', patterns: [/product/i, /category/i, /image[-_]?storage/i, /thumbnail/i, /catalog/i] },
  { module: '客戶專區', patterns: [/customer/i, /portal/i, /share/i, /qr/i, /inquiry/i] },
  { module: '權限與登入', patterns: [/auth/i, /login/i, /sso/i, /session/i, /user[-_]?management/i, /role/i, /rls/i] },
  { module: '系統設定', patterns: [/settings/i, /prd/i, /feedback/i, /changelog/i, /api[-_]?mcp/i, /command[-_]?log/i, /dev[-_]?cost/i] },
  { module: '介面與導覽', patterns: [/nav/i, /sidebar/i, /topbar/i, /mobile/i, /modal/i, /ui\//i, /theme/i, /layout/i, /appshell/i, /tailwind/i, /\.css$/i] },
  { module: '系統架構', patterns: [/vite\.config/i, /vercel\.json/i, /package\.json/i, /supabase\/migrations/i, /scripts\//i, /docs\//i, /claude\.md/i, /agents\.md/i, /\.github/i] },
];

const ACTION_VERBS = [
  [/^(?:feat|add|create|implement|init|new)\b/i, '新增'],
  [/^(?:fix|bugfix|hotfix|patch|repair|resolve|prevent|avoid)\b/i, '修復'],
  [/^(?:perf|optimize|speed|improve|enhance|polish|refine|tune)\b/i, '優化'],
  [/^(?:refactor|clean|cleanup|simplify|streamline|restructure|reorg|rename|move)\b/i, '調整'],
  [/^(?:remove|delete|drop|deprecate|hide|disable)\b/i, '移除'],
  [/^(?:sync|migrate|backfill|import|export|deploy|release|bump|update|upgrade)\b/i, '更新'],
  [/^(?:docs?|readme|note)\b/i, '補充文檔'],
  [/^(?:test|spec|audit|verify|check)\b/i, '驗證'],
  [/^(?:revert|rollback)\b/i, '還原'],
  [/^(?:merge|chore|ci|build|style|wip)\b/i, '維護'],
];

const TOPIC_LEXICON = [
  [/whatsapp|wa\b|reminder/i, 'WhatsApp 送貨提醒'],
  [/resend|smtp|mailer|email\s*template|email\s*setting|email/i, '電郵通知與模版'],
  [/quote\s*performance|performance\s*report/i, '報價表現報表'],
  [/quote\s*share|share\s*link|short\s*code|qr/i, '報價分享連結'],
  [/quote\s*reference|reference\s*image|visual\s*match|image\s*search/i, '以圖搜尋與參考分析'],
  [/quote\s*item|copy\s*quote|line\s*item/i, '報價明細項目'],
  [/quote\s*list|quotation\s*list/i, '報價一覽'],
  [/quick\s*quote/i, '快速報價流程'],
  [/quote\s*trash|recycle/i, '報價回收桶'],
  [/quote\s*format|pdf\s*layout|quotation\s*pdf/i, '報價單 PDF 排版'],
  [/quote|quotation/i, '報價功能'],
  [/pitching|pms\s*sso|sso/i, 'PMS 單一登入與提案銜接'],
  [/pm\s*filter|main\s*pm/i, '項目經理篩選'],
  [/budget|package\s*pricing/i, '報價預算與套裝定價'],
  [/canva|gamma|presentation/i, '簡報生成'],
  [/completion\s*photo|case\s*showcase|case\s*order|brand/i, '成功案例展示'],
  [/shopify\s*token|refresh\s*token/i, 'Shopify 授權刷新'],
  [/shopify|publish|delist|variant/i, 'Shopify 上架同步'],
  [/copywriting|abnormal\s*price|similar\s*product/i, '文案與價錢審核'],
  [/rfq|procurement|award/i, 'RFQ 採購流程'],
  [/supplier\s*link|factory\s*login|invite\s*supplier/i, '廠家邀請與登入連結'],
  [/manufacturer|factory|factories/i, '廠家目錄'],
  [/asana/i, 'Asana 同步'],
  [/pdf\s*split|large\s*pdf/i, '大檔 PDF 拆分'],
  [/catalog\s*thumb|thumbnail|permanent\s*thumb/i, '永久縮圖'],
  [/parse\s*pdf|ocr|extraction|supplier\s*document|catalog/i, '供應商文件解析'],
  [/skp\s*worker|sketchup|skp|codex/i, 'SKP 建模背景工作器'],
  [/furniture\s*model|tripo|glb|parametric|dimension/i, '尺寸驅動傢俬建模'],
  [/category\s*demand|common\s*furniture/i, '常用傢俬排行'],
  [/product\s*search|product\s*detail|product\s*list/i, '產品搜尋與列表'],
  [/category|categories/i, '分類管理'],
  [/login\s*log|session|concurrent\s*ip|trusted\s*network/i, '登入紀錄與連線管控'],
  [/user\s*management|role|permission|rls/i, '用戶角色與權限'],
  [/feedback/i, '意見反饋'],
  [/prd|sitemap|documentation|docs?/i, '說明文檔'],
  [/command\s*log|usage\s*stat|dev\s*cost/i, '運維與用量統計'],
  [/nav|sidebar|topbar|header|menu|mobile|drawer/i, '導覽列與版面'],
  [/modal|dialog|select|switch|checkbox|button|ui|style|theme/i, '共用介面元件'],
  [/migration|schema|sql|rpc|database|postgres/i, '資料庫結構與函式'],
  [/edge\s*function|deploy|cron|schedule|worker/i, '背景函式與排程'],
  [/cache|timeout|retry|health|loading|storm/i, '查詢效能與穩定性'],
  [/image|storage|base64|upload/i, '圖片上傳與儲存'],
  [/build|vite|vercel|typescript|lint|script|env/i, '建置設定與腳本'],
  [/error|crash|bug|race|null|overflow|scroll/i, '異常與邊界條件'],
  [/pms/i, 'PMS 系統整合'],
];

function hasChinese(text) {
  return /[\u4e00-\u9fff]/.test(text);
}

function countLongEnglishRuns(text) {
  return (text.match(/[A-Za-z]{2,}(?:\s+[A-Za-z]{2,}){2,}/g) || []).length;
}

function stripCommitPrefix(subject) {
  return String(subject || '')
    .trim()
    .replace(/^(?:feat|fix|chore|refactor|perf|docs|style|test|build|ci|revert)(?:\([^)]*\))?!?:\s*/i, '')
    .replace(/^Merge\s+(?:pull request|branch|remote-tracking branch)\b.*$/i, '合併分支變更')
    .trim();
}

function classifyModule(subject, files) {
  const hay = [subject, ...(files || [])].join(' ');
  for (const rule of MODULE_RULES) {
    if (rule.patterns.some((p) => p.test(hay))) {
      return rule.module;
    }
  }
  return '系統架構';
}

function offlineZhSummaryForCommit(subject, moduleName, files) {
  const raw = String(subject || '').trim();
  const stripped = stripCommitPrefix(raw);

  // 已有中文且不含連續 3 個以上英文單字 → 直接保留中文
  if (hasChinese(stripped) && countLongEnglishRuns(stripped) === 0) {
    return sanitizeSummary(stripped);
  }

  // 有中文但混雜長英文片語 → 保留中文片段或交由規則彙整
  if (hasChinese(stripped)) {
    const cleaned = stripped
      .replace(/[A-Za-z][A-Za-z0-9_.\-/]*(?:\s+[A-Za-z][A-Za-z0-9_.\-/]*){2,}/g, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/[()（）\[\]]\s*/g, '')
      .trim();
    if (hasChinese(cleaned) && cleaned.length >= 4 && countLongEnglishRuns(cleaned) === 0) {
      return sanitizeSummary(cleaned);
    }
  }

  // 純英文或平台自動提交 → 動作詞 + 領域詞庫
  let action = '調整';
  for (const [re, zh] of ACTION_VERBS) {
    if (re.test(raw)) {
      action = zh;
      break;
    }
  }
  const combined = `${raw} ${(files || []).join(' ')}`;
  const topics = [];
  for (const [re, zh] of TOPIC_LEXICON) {
    if (re.test(combined) && !topics.includes(zh)) {
      topics.push(zh);
      if (topics.length >= 2) break;
    }
  }
  if (topics.length === 0) {
    topics.push(`${moduleName}相關功能`);
  }
  return sanitizeSummary(`${action}${topics.join('與')}`);
}

function sanitizeSummary(text) {
  return String(text || '')
    .replace(/`+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[。；;，,]+$/, '')
    .trim();
}

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    }
  } catch {
    // ignore corrupt cache
  }
  return {};
}

function saveCache(cache) {
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 2) + '\n', 'utf8');
}

function parseGitLog() {
  const raw = execSync(
    'git log --date=short --pretty=format:"===COMMIT===%ad%x1f%h%x1f%an%x1f%s" --name-only',
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 80 * 1024 * 1024 },
  );
  const blocks = raw.split('===COMMIT===').slice(1);
  const commits = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const header = lines.shift() || '';
    const [date, hash, author, subject] = header.split('\x1f');
    if (!date || !hash) continue;
    const files = lines.map((l) => l.trim()).filter(Boolean);
    const subj = (subject || '').trim();
    const isAutoNoise = /^file changes$|^auto[- ]?commit$|^wip$/i.test(subj);
    const moduleName = classifyModule(isAutoNoise ? '' : subj, files);
    commits.push({
      date: date.trim(),
      hash: hash.trim(),
      author: (author || '').trim(),
      subject: subj,
      files,
      module: moduleName,
    });
  }
  return commits;
}

async function summarizeWithGemini(moduleName, subjects, apiKey) {
  const prompt = [
    '請將以下同一天、同一模塊的 Git 提交訊息彙整成一句簡潔自然的繁體中文功能更新摘要（最多 55 字）。',
    '嚴格規則：100% 繁體中文，不要出現連續 3 個以上英文單字，不要加「【模塊】」前綴，不要用反引號或引號。',
    `模塊：${moduleName}`,
    '提交訊息：',
    ...subjects.map((s) => `- ${s}`),
  ].join('\n');

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 120 },
      }),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return null;
  const cleaned = sanitizeSummary(String(text).replace(/^【[^】]+】\s*/, ''));
  if (!hasChinese(cleaned) || countLongEnglishRuns(cleaned) > 0) return null;
  return cleaned;
}

async function main() {
  const commits = parseGitLog();
  const cache = loadCache();
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  let geminiUsed = 0;

  const byDate = new Map();
  for (const c of commits) {
    if (!byDate.has(c.date)) byDate.set(c.date, new Map());
    const modMap = byDate.get(c.date);
    if (!modMap.has(c.module)) modMap.set(c.module, []);
    modMap.get(c.module).push(c);
  }

  const dates = Array.from(byDate.keys()).sort((a, b) => (a < b ? 1 : -1));
  const days = [];
  let englishWarnings = 0;

  for (const date of dates) {
    const modMap = byDate.get(date);
    const items = [];
    for (const [moduleName, list] of modMap.entries()) {
      const hashes = list.map((c) => c.hash).sort().join(',');
      const key = `${date}::${moduleName}::${crypto.createHash('sha1').update(hashes).digest('hex').slice(0, 12)}`;

      let summary = cache[key];
      const allNeedEnglishFallback = list.every(
        (c) => !hasChinese(stripCommitPrefix(c.subject)) || countLongEnglishRuns(stripCommitPrefix(c.subject)) > 0,
      );

      if (!summary || !hasChinese(summary) || countLongEnglishRuns(summary) > 0) {
        if (apiKey && allNeedEnglishFallback && geminiUsed < 80) {
          try {
            const ai = await summarizeWithGemini(
              moduleName,
              list.slice(0, 15).map((c) => c.subject),
              apiKey,
            );
            if (ai) {
              summary = ai;
              cache[key] = ai;
              geminiUsed += 1;
            }
          } catch {
            // fall through to offline rules
          }
        }
      }

      if (!summary || !hasChinese(summary) || countLongEnglishRuns(summary) > 0) {
        const parts = [];
        for (const c of list) {
          const s = offlineZhSummaryForCommit(c.subject, moduleName, c.files);
          if (s && !parts.includes(s)) parts.push(s);
          if (parts.length >= 3) break;
        }
        summary = sanitizeSummary(parts.join('；'));
        if (list.length > 3 && parts.length === 3) {
          summary += `（共 ${list.length} 項變更）`;
        }
        cache[key] = summary;
      }

      if (countLongEnglishRuns(summary) > 0) {
        englishWarnings += 1;
        console.warn(`[WARN] long English run in ${date} 【${moduleName}】: ${summary}`);
      }

      items.push({
        module: moduleName,
        summary,
        commitCount: list.length,
        commits: list.map((c) => ({
          hash: c.hash,
          author: c.author,
          subject: c.subject,
        })),
      });
    }

    items.sort((a, b) => b.commitCount - a.commitCount || a.module.localeCompare(b.module, 'zh-Hant'));
    days.push({
      date,
      totalCommits: Array.from(modMap.values()).reduce((sum, arr) => sum + arr.length, 0),
      items,
    });
  }

  const output = {
    generatedAt: new Date().toISOString(),
    totalCommits: commits.length,
    totalDays: days.length,
    days,
  };

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(output, null, 2) + '\n', 'utf8');
  saveCache(cache);

  console.log(
    `Generated changelog: totalCommits=${commits.length}, totalDays=${days.length}, geminiUsed=${geminiUsed}, englishWarnings=${englishWarnings}`,
  );
  if (englishWarnings > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
