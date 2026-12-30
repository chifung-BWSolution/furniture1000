/**
 * 傳統標準 SVG 流程圖元件（移植自 OTC2 規範）：
 * - 起點 / 終點：圓角膠囊
 * - 讀取資料：平行四邊形
 * - 處理動作：矩形
 * - 條件判斷：菱形，清楚分出「是」向下分支與「否」右側分支（結束膠囊或虛線折線匯合回主線）
 * - 固定 1:1 比例：style={{ maxWidth: `${viewW}px` }}
 * - 英文詞不斷行：以中文單字或連續英數識別字切詞
 */

export type FlowStepKind = 'trigger' | 'fetch' | 'action' | 'decision' | 'output';

export type FlowStepSub = {
  title: string;
  detail?: string;
};

export type FlowStep = {
  id: string;
  kind: FlowStepKind;
  title: string;
  detail?: string;
  yesLabel?: string;
  yesStep?: FlowStepSub;
  noLabel?: string;
  noStep?: FlowStepSub;
  noOutcome?: 'end' | 'merge';
};

export type FlowChartInput = {
  name: string;
  steps: FlowStep[];
};

function wrapText(text: string | undefined, maxUnits = 16): string[] {
  const s = String(text || '').trim();
  if (!s) return [];
  const tokens = s.match(/[A-Za-z0-9_.\-/]+|\s+|./g) || [];
  const lines: string[] = [];
  let current = '';
  let units = 0;

  const tokenUnits = (tok: string) => {
    let sum = 0;
    for (const ch of tok) {
      sum += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? 1 : 0.56;
    }
    return sum;
  };

  for (const tok of tokens) {
    const u = tokenUnits(tok);
    if (units + u > maxUnits && current.trim().length > 0) {
      lines.push(current.trim());
      current = tok.trimStart();
      units = tokenUnits(current);
    } else {
      current += tok;
      units += u;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines.slice(0, 3);
}

const MAIN_X = 240;
const RIGHT_X = 635;
const SVG_W = 840;
const BOX_W = 300;
const BOX_H = 66;
const SIDE_W = 240;
const SIDE_H = 62;
const DIAMOND_W = 280;
const DIAMOND_H = 104;
const GAP = 44;

type LayoutNode = {
  key: string;
  type: FlowStepKind | 'end-branch' | 'side-action' | 'yes-action';
  cx: number;
  cy: number;
  w: number;
  h: number;
  title: string;
  detail: string;
};

type LayoutEdge = {
  key: string;
  d: string;
  color: string;
  marker: string;
  label?: string;
  labelX?: number;
  labelY?: number;
  labelColor?: string;
  dashed?: boolean;
};

function layoutSteps(steps: FlowStep[]) {
  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];
  let y = 26;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const isLast = i === steps.length - 1;

    if (step.kind === 'decision') {
      const cy = y + DIAMOND_H / 2;
      nodes.push({
        key: `n-${i}`,
        type: 'decision',
        cx: MAIN_X,
        cy,
        w: DIAMOND_W,
        h: DIAMOND_H,
        title: step.title,
        detail: step.detail || '',
      });

      const hasNo = Boolean(step.noStep?.title);
      let noNode: LayoutNode | null = null;
      if (hasNo && step.noStep) {
        const isEnd = step.noOutcome === 'end';
        noNode = {
          key: `no-${i}`,
          type: isEnd ? 'end-branch' : 'side-action',
          cx: RIGHT_X,
          cy,
          w: SIDE_W,
          h: isEnd ? 54 : SIDE_H,
          title: step.noStep.title,
          detail: step.noStep.detail || '',
        };
        nodes.push(noNode);
        edges.push({
          key: `e-no-${i}`,
          d: `M ${MAIN_X + DIAMOND_W / 2} ${cy} L ${RIGHT_X - noNode.w / 2} ${cy}`,
          color: isEnd ? '#64748b' : '#d97706',
          marker: isEnd ? 'arrow-slate' : 'arrow-amber',
          label: step.noLabel || '否',
          labelX: (MAIN_X + DIAMOND_W / 2 + RIGHT_X - noNode.w / 2) / 2,
          labelY: cy - 8,
          labelColor: isEnd ? '#475569' : '#b45309',
        });
      }

      y += DIAMOND_H;

      let mergeSourceBottom = y;
      if (step.yesStep?.title) {
        const yesGap = 36;
        const yesTop = y + yesGap;
        const yesCy = yesTop + SIDE_H / 2;
        nodes.push({
          key: `yes-${i}`,
          type: 'yes-action',
          cx: MAIN_X,
          cy: yesCy,
          w: BOX_W,
          h: SIDE_H,
          title: step.yesStep.title,
          detail: step.yesStep.detail || '',
        });
        edges.push({
          key: `e-yes-${i}`,
          d: `M ${MAIN_X} ${y} L ${MAIN_X} ${yesTop}`,
          color: '#059669',
          marker: 'arrow-emerald',
          label: step.yesLabel || '是',
          labelX: MAIN_X + 18,
          labelY: y + yesGap / 2 + 4,
          labelColor: '#047857',
        });
        y = yesTop + SIDE_H;
        mergeSourceBottom = y;
      }

      if (!isLast) {
        const nextTop = y + GAP;
        const nextKind = steps[i + 1].kind;
        const nextCenterY = nextTop + (nextKind === 'decision' ? DIAMOND_H / 2 : BOX_H / 2);
        edges.push({
          key: `e-next-${i}`,
          d: `M ${MAIN_X} ${mergeSourceBottom} L ${MAIN_X} ${nextTop}`,
          color: step.yesStep?.title ? '#059669' : '#64748b',
          marker: step.yesStep?.title ? 'arrow-emerald' : 'arrow-slate',
          label: step.yesStep?.title ? '' : step.yesLabel || '是',
          labelX: MAIN_X + 18,
          labelY: mergeSourceBottom + GAP / 2 + 4,
          labelColor: '#047857',
        });

        if (noNode && step.noOutcome === 'merge') {
          const mergeTargetX =
            nextKind === 'decision' ? MAIN_X + DIAMOND_W / 2 : MAIN_X + BOX_W / 2;
          edges.push({
            key: `e-merge-${i}`,
            d: `M ${RIGHT_X} ${noNode.cy + noNode.h / 2} L ${RIGHT_X} ${nextCenterY} L ${mergeTargetX} ${nextCenterY}`,
            color: '#d97706',
            marker: 'arrow-amber',
            dashed: true,
          });
        }
        y = nextTop;
      }
    } else {
      const cy = y + BOX_H / 2;
      nodes.push({
        key: `n-${i}`,
        type: step.kind,
        cx: MAIN_X,
        cy,
        w: BOX_W,
        h: BOX_H,
        title: step.title,
        detail: step.detail || '',
      });
      y += BOX_H;

      if (!isLast) {
        const nextTop = y + GAP;
        edges.push({
          key: `e-next-${i}`,
          d: `M ${MAIN_X} ${y} L ${MAIN_X} ${nextTop}`,
          color: '#64748b',
          marker: 'arrow-slate',
        });
        y = nextTop;
      }
    }
  }

  return { nodes, edges, height: y + 28 };
}

function TextLines({
  cx,
  cy,
  title,
  detail,
  maxUnits = 15,
  titleColor = '#0f172a',
  detailColor = '#475569',
}: {
  cx: number;
  cy: number;
  title: string;
  detail: string;
  maxUnits?: number;
  titleColor?: string;
  detailColor?: string;
}) {
  const titleLines = wrapText(title, maxUnits);
  const detailLines = wrapText(detail, maxUnits + 4).slice(0, 2);
  const totalLines = titleLines.length + detailLines.length;
  const lineH = 14.5;
  const startY = cy - ((totalLines - 1) * lineH) / 2;

  return (
    <text textAnchor="middle" dominantBaseline="central" className="select-none">
      {titleLines.map((ln, idx) => (
        <tspan
          key={`t-${idx}`}
          x={cx}
          y={startY + idx * lineH}
          fontSize="12.5"
          fontWeight="700"
          fill={titleColor}
        >
          {ln}
        </tspan>
      ))}
      {detailLines.map((ln, idx) => (
        <tspan
          key={`d-${idx}`}
          x={cx}
          y={startY + (titleLines.length + idx) * lineH}
          fontSize="10.5"
          fontWeight="500"
          fill={detailColor}
        >
          {ln}
        </tspan>
      ))}
    </text>
  );
}

export function TraditionalFlowchart({ flow }: { flow: FlowChartInput }) {
  const steps = Array.isArray(flow?.steps) ? flow.steps : [];
  if (steps.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-muted/30 px-6 py-12 text-center text-sm text-muted-foreground">
        此流程尚未建立步驟圖
      </div>
    );
  }

  const { nodes, edges, height } = layoutSteps(steps);
  const hasRightBranch = nodes.some((n) => n.cx > MAIN_X);
  const viewW = hasRightBranch ? SVG_W : 480;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${viewW} ${height}`}
        className="mx-auto block w-full"
        style={{ maxWidth: `${viewW}px` }}
        role="img"
        aria-label={`${flow.name} 流程圖`}
      >
        <defs>
          <marker
            id="arrow-slate"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
          </marker>
          <marker
            id="arrow-emerald"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#059669" />
          </marker>
          <marker
            id="arrow-amber"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#d97706" />
          </marker>
        </defs>

        {edges.map((e) => (
          <g key={e.key}>
            <path
              d={e.d}
              fill="none"
              stroke={e.color}
              strokeWidth="2"
              strokeDasharray={e.dashed ? '5 4' : undefined}
              markerEnd={`url(#${e.marker})`}
            />
            {e.label && e.labelX !== undefined && e.labelY !== undefined && (
              <text
                x={e.labelX}
                y={e.labelY}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="800"
                fill={e.labelColor}
              >
                {e.label}
              </text>
            )}
          </g>
        ))}

        {nodes.map((n) => {
          const x = n.cx - n.w / 2;
          const y = n.cy - n.h / 2;

          if (n.type === 'trigger') {
            return (
              <g key={n.key}>
                <rect x={x} y={y} width={n.w} height={n.h} rx={n.h / 2} fill="#eef2ff" stroke="#4f46e5" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} titleColor="#312e81" detailColor="#4338ca" />
              </g>
            );
          }

          if (n.type === 'output') {
            return (
              <g key={n.key}>
                <rect x={x} y={y} width={n.w} height={n.h} rx={n.h / 2} fill="#ecfdf5" stroke="#059669" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} titleColor="#064e3b" detailColor="#047857" />
              </g>
            );
          }

          if (n.type === 'fetch') {
            const skew = 18;
            const pts = `${x + skew},${y} ${x + n.w},${y} ${x + n.w - skew},${y + n.h} ${x},${y + n.h}`;
            return (
              <g key={n.key}>
                <polygon points={pts} fill="#f0f9ff" stroke="#0284c7" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} maxUnits={14} titleColor="#0c4a6e" detailColor="#0369a1" />
              </g>
            );
          }

          if (n.type === 'decision') {
            const pts = `${n.cx},${y} ${x + n.w},${n.cy} ${n.cx},${y + n.h} ${x},${n.cy}`;
            return (
              <g key={n.key}>
                <polygon points={pts} fill="#fffbeb" stroke="#d97706" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} maxUnits={11} titleColor="#78350f" detailColor="#92400e" />
              </g>
            );
          }

          if (n.type === 'yes-action') {
            return (
              <g key={n.key}>
                <rect x={x} y={y} width={n.w} height={n.h} rx="10" fill="#f0fdf4" stroke="#16a34a" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} titleColor="#14532d" detailColor="#15803d" />
              </g>
            );
          }

          if (n.type === 'side-action') {
            return (
              <g key={n.key}>
                <rect x={x} y={y} width={n.w} height={n.h} rx="10" fill="#fff7ed" stroke="#ea580c" strokeWidth="2" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} maxUnits={13} titleColor="#7c2d12" detailColor="#c2410c" />
              </g>
            );
          }

          if (n.type === 'end-branch') {
            return (
              <g key={n.key}>
                <rect x={x} y={y} width={n.w} height={n.h} rx={n.h / 2} fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.8" />
                <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} maxUnits={13} titleColor="#334155" detailColor="#64748b" />
              </g>
            );
          }

          return (
            <g key={n.key}>
              <rect x={x} y={y} width={n.w} height={n.h} rx="10" fill="#ffffff" stroke="#475569" strokeWidth="2" />
              <TextLines cx={n.cx} cy={n.cy} title={n.title} detail={n.detail} titleColor="#0f172a" detailColor="#475569" />
            </g>
          );
        })}
      </svg>
    </div>
  );
}
