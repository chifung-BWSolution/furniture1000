#!/usr/bin/env node
/**
 * Offline eval for quote-reference image search.
 *
 * Sample (needs embeddings already stored):
 *   node scripts/quote-image-eval.mjs --sample eval/quote-image-eval.csv
 *
 * Score a labelled CSV (label column: 0 irrelevant, 1 somewhat similar, 2 useful):
 *   node scripts/quote-image-eval.mjs --score eval/quote-image-eval.csv
 *
 * The query quote is excluded, so a row cannot count as a hit against itself.
 * Human labels are required before the similarity floor is treated as calibrated.
 */
import fs from 'node:fs';
import path from 'node:path';

const PROD_REF = 'riaubhtruisbwdlwjzur';
const ROOT = path.resolve(import.meta.dirname, '..');

function readToken() {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN.trim();
  const envPath = path.join(ROOT, '.env.local');
  if (fs.existsSync(envPath)) {
    const match = fs.readFileSync(envPath, 'utf8').match(/^SUPABASE_ACCESS_TOKEN=(.+)$/m);
    if (match) return match[1].trim();
  }
  throw new Error('SUPABASE_ACCESS_TOKEN not found');
}

async function query(token, sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${PROD_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : [];
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') cell += char;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((line) => line.some((value) => value.trim() && !value.trim().startsWith('#')));
}

async function sample(outPath) {
  const token = readToken();
  const ready = await query(token, `
    select count(*)::int as ready
    from public.fds_quote_image_index
    where status = 'ready' and embedding is not null
  `);
  const readyCount = ready?.[0]?.ready ?? 0;
  if (readyCount < 20) {
    console.log(`Index is not ready for eval (${readyCount} embedded pictures). Run again after the worker finishes.`);
    process.exitCode = 2;
    return;
  }

  const picked = await query(token, `
    with latest as (
      select id from public.fds_latest_quote_versions
    ),
    lines as (
      select
        i.id,
        i.quote_uuid,
        i.image,
        coalesce(nullif(btrim(i.product_category_id::text), ''), 'none') as category
      from public.bwf_quote_item i
      join latest l on l.id = i.quote_uuid
      join public.fds_quote_image_index x on x.image_url = i.image and x.status = 'ready'
      where i.image like 'http%'
        and not coalesce(i.is_section_title, false)
        and not coalesce(i.is_custom_term, false)
    ),
    ranked as (
      select *, row_number() over (partition by category order by id) as n
      from lines
    )
    select id::text as query_id, quote_uuid::text as quote_uuid, image as query_url
    from ranked
    where n <= 4
    order by category, n
    limit 40
  `);
  if (!picked?.length) {
    console.log('No labelled-ready query rows.');
    process.exitCode = 2;
    return;
  }

  const lines = [[
    'query_id', 'query_url', 'rank', 'quote_uuid', 'similarity', 'matched_image_url', 'label',
  ]];
  for (const item of picked) {
    const id = String(item.query_id).replace(/'/g, '');
    const quote = String(item.quote_uuid).replace(/'/g, '');
    const hits = await query(token, `
      with query as (
        select embedding as vec
        from public.fds_quote_image_index
        where image_url = ${sqlLiteral(item.query_url)}
          and status = 'ready'
        limit 1
      ),
      nearest as (
        select image_url, 1 - (embedding operator(extensions.<=>) (select vec from query)) as similarity
        from public.fds_quote_image_index
        where status = 'ready' and embedding is not null
      ),
      hits as (
        select i.quote_uuid::text as quote_uuid, n.image_url, n.similarity
        from nearest n
        join public.bwf_quote_item i on i.image = n.image_url
        join public.fds_latest_quote_versions l on l.id = i.quote_uuid
        where i.quote_uuid <> '${quote}'::uuid
          and not coalesce(i.is_section_title, false)
          and not coalesce(i.is_custom_term, false)
          and n.similarity = n.similarity
        union all
        select i.quote_uuid::text, n.image_url, n.similarity
        from nearest n
        join public.bwf_quote_item i on i.reference_image = n.image_url
        join public.fds_latest_quote_versions l on l.id = i.quote_uuid
        where i.quote_uuid <> '${quote}'::uuid
          and not coalesce(i.is_section_title, false)
          and not coalesce(i.is_custom_term, false)
          and n.similarity = n.similarity
      ),
      ranked as (
        select quote_uuid, max(similarity) as similarity,
          (array_agg(image_url order by similarity desc))[1] as matched_image_url
        from hits
        group by quote_uuid
        order by max(similarity) desc
        limit 5
      )
      select quote_uuid, round(similarity::numeric, 4) as similarity, matched_image_url
      from ranked
    `);
    (hits ?? []).forEach((hit, index) => {
      lines.push([
        id,
        item.query_url,
        String(index + 1),
        hit.quote_uuid,
        String(hit.similarity),
        hit.matched_image_url,
        '',
      ]);
    });
    console.log(`sampled ${id} → ${hits?.length ?? 0} neighbours`);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const header = '# label: 0 irrelevant, 1 somewhat similar, 2 useful reference. Leave blank until a person has looked at the pictures.\n';
  fs.writeFileSync(outPath, header + lines.map((line) => line.map(csvCell).join(',')).join('\n') + '\n');
  console.log(`Wrote ${lines.length - 1} rows to ${outPath}`);
}

function sqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function scoreFile(filePath) {
  const table = parseCsv(fs.readFileSync(filePath, 'utf8'));
  const [header, ...records] = table;
  const index = Object.fromEntries(header.map((name, at) => [name.trim(), at]));
  const need = ['query_id', 'rank', 'similarity', 'label'];
  for (const name of need) {
    if (index[name] == null) throw new Error(`CSV is missing ${name}`);
  }
  const byQuery = new Map();
  let labelled = 0;
  for (const record of records) {
    const labelText = (record[index.label] ?? '').trim();
    if (!labelText) continue;
    labelled += 1;
    const queryId = record[index.query_id];
    const rank = Number(record[index.rank]);
    const similarity = Number(record[index.similarity]);
    const label = Number(labelText);
    if (!queryId || !Number.isFinite(rank) || !Number.isFinite(similarity) || !Number.isFinite(label)) continue;
    const rows = byQuery.get(queryId) ?? [];
    rows.push({ rank, similarity, label });
    byQuery.set(queryId, rows);
  }
  if (byQuery.size === 0) {
    console.log('No labels yet. Fill the label column (0, 1 or 2) before scoring.');
    process.exitCode = 2;
    return;
  }

  const queries = [...byQuery.values()].map((rows) => rows.sort((a, b) => a.rank - b.rank));
  const top1 = queries.filter((rows) => (rows.find((row) => row.rank === 1)?.label ?? 0) >= 1).length / queries.length;
  const precision = queries.reduce((sum, rows) => {
    const judged = rows.filter((row) => row.rank <= 5);
    if (!judged.length) return sum;
    return sum + judged.filter((row) => row.label >= 1).length / judged.length;
  }, 0) / queries.length;
  const ndcg = queries.reduce((sum, rows) => sum + ndcgAt(rows, 5), 0) / queries.length;
  console.log(`queries ${queries.length}  labelled_rows ${labelled}`);
  console.log(`top1_acceptable ${(top1 * 100).toFixed(1)}%`);
  console.log(`P@5 ${(precision * 100).toFixed(1)}%`);
  console.log(`nDCG@5 ${ndcg.toFixed(3)}`);

  for (const floor of [0.4, 0.45, 0.5, 0.55]) {
    const kept = queries.map((rows) => rows.filter((row) => row.similarity >= floor).sort((a, b) => a.rank - b.rank));
    const withHit = kept.filter((rows) => rows.length > 0);
    const accepted = withHit.filter((rows) => rows[0].label >= 1).length;
    console.log(`floor ${floor.toFixed(2)}  queries_with_hit ${withHit.length}/${queries.length}  top1_acceptable ${withHit.length ? ((accepted / withHit.length) * 100).toFixed(1) : 'n/a'}%`);
  }
}

function ndcgAt(rows, k) {
  const gain = (label) => (label <= 0 ? 0 : label);
  const dcg = rows
    .filter((row) => row.rank <= k)
    .slice(0, k)
    .reduce((sum, row, index) => sum + gain(row.label) / Math.log2(index + 2), 0);
  const ideal = [...rows]
    .sort((a, b) => b.label - a.label)
    .slice(0, k)
    .reduce((sum, row, index) => sum + gain(row.label) / Math.log2(index + 2), 0);
  return ideal === 0 ? 0 : dcg / ideal;
}

const args = process.argv.slice(2);
const sampleAt = args.indexOf('--sample');
const scoreAt = args.indexOf('--score');
if (sampleAt >= 0) {
  const outPath = path.resolve(args[sampleAt + 1] || 'eval/quote-image-eval.csv');
  await sample(outPath);
} else if (scoreAt >= 0) {
  const filePath = path.resolve(args[scoreAt + 1] || 'eval/quote-image-eval.csv');
  scoreFile(filePath);
} else {
  console.log('Use --sample <csv> or --score <csv>');
  process.exitCode = 1;
}
