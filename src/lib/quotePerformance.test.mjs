import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PERFORMANCE_WINDOWS,
  computeQuotePerformanceReport,
} from '../../supabase/functions/_shared/quotePerformance.ts';
import { buildQuotePerformanceEmail } from '../../supabase/functions/_shared/quotePerformanceEmail.ts';

const STAFF = [
  { id: 'pm-1', name: 'Luca Shen', full_name: 'Luca Shen' },
  { id: 'pm-2', name: 'Mark Jiao', full_name: 'Mark Jiao' },
  { id: 'pm-3', name: 'Michael Lee', full_name: '李杰華' },
  { id: 'pm-4', name: 'Rachel Zhu', full_name: '朱紫君' },
  { id: 'pm-5', name: 'Winnie Zhu', full_name: 'Winnie Zhu' },
];

test('computes 30/60/90/120/180/360 day windows accurately for active staff only', () => {
  const asOf = new Date('2026-12-25T02:00:00Z'); // 2026-12-25 10:00 HKT
  const report = computeQuotePerformanceReport({
    staff: STAFF,
    asOf,
    pitchings: [
      // age = 0 (today) -> won, falls into all 6 windows
      { id: 'p-0', main_pm_id: 'pm-1', enquiry_date: '2026-12-25T00:00:00+08:00', pitching_stages: 'Confirmed Project' },
      // age = 29 -> lost, falls into 30..360
      { id: 'p-29', main_pm_id: 'pm-1', enquiry_date: '2026-11-26T00:00:00+08:00', pitching_stages: 'Case Closed' },
      // age = 30 -> pending, falls into 60..360 (NOT 30)
      { id: 'p-30', main_pm_id: 'pm-1', enquiry_date: '2026-11-25T00:00:00+08:00', pitching_stages: 'Enquiry' },
      // age = 100 -> won, falls into 120..360
      { id: 'p-100', main_pm_id: 'pm-2', enquiry_date: '2026-09-16T00:00:00+08:00', pitching_stages: 'Confirmed Project' },
      // age = 359 -> lost, falls into 360 only
      { id: 'p-359', main_pm_id: 'pm-2', enquiry_date: '2025-12-31T00:00:00+08:00', pitching_stages: 'Case Closed' },
      // age = 360 -> excluded from 360 window
      { id: 'p-360', main_pm_id: 'pm-2', enquiry_date: '2025-12-30T00:00:00+08:00', pitching_stages: 'Confirmed Project' },
      // inactive PM -> excluded completely
      { id: 'p-inactive', main_pm_id: 'pm-old', enquiry_date: '2026-12-20T00:00:00+08:00', pitching_stages: 'Confirmed Project' },
    ],
    projects: [
      { id: 'pr-0', bwf_pitching_id: 'p-0', created_date: '2026-12-25T01:00:00Z' },
      { id: 'pr-100', bwf_pitching_id: 'p-100', created_date: '2026-10-01T00:00:00Z' },
      { id: 'pr-360', bwf_pitching_id: 'p-360', created_date: '2026-01-10T00:00:00Z' },
      { id: 'pr-inactive', bwf_pitching_id: 'p-inactive', created_date: '2026-12-21T00:00:00Z' },
    ],
    quoteIdByPitchingId: { 'p-0': 'BWF-26-001' },
  });

  assert.deepEqual(report.windows, [...PERFORMANCE_WINDOWS]);
  assert.equal(report.staff.length, 5);

  const luca = report.staff.find((s) => s.id === 'pm-1');
  assert.ok(luca);
  assert.equal(luca.windows['30'].quoted, 2);
  assert.equal(luca.windows['30'].won, 1);
  assert.equal(luca.windows['30'].lost, 1);
  assert.equal(luca.windows['30'].hit_rate, 0.5);
  assert.equal(luca.windows['60'].quoted, 3);
  assert.equal(luca.windows['60'].pending, 1);
  assert.equal(luca.windows['360'].quoted, 3);

  const mark = report.staff.find((s) => s.id === 'pm-2');
  assert.ok(mark);
  assert.equal(mark.windows['30'].quoted, 0);
  assert.equal(mark.windows['30'].hit_rate, null);
  assert.equal(mark.windows['120'].quoted, 1);
  assert.equal(mark.windows['120'].won, 1);
  assert.equal(mark.windows['120'].hit_rate, 1);
  assert.equal(mark.windows['360'].quoted, 2);
  assert.equal(mark.windows['360'].won, 1);
  assert.equal(mark.windows['360'].lost, 1);

  const winnie = report.staff.find((s) => s.id === 'pm-5');
  assert.ok(winnie);
  assert.equal(winnie.windows['360'].quoted, 0);
  assert.equal(winnie.windows['360'].hit_rate, null);

  assert.equal(report.totals['30'].quoted, 2);
  assert.equal(report.totals['360'].quoted, 5);
  assert.equal(report.totals['360'].won, 2);
  assert.equal(report.details.find((d) => d.id === 'p-0')?.quote_id, 'BWF-26-001');
});

test('email builder renders all 5 staff and all 6 windows', () => {
  const report = computeQuotePerformanceReport({
    staff: STAFF,
    asOf: new Date('2026-12-25T02:00:00Z'),
    pitchings: [
      { id: 'p-1', main_pm_id: 'pm-1', enquiry_date: '2026-12-20T00:00:00+08:00', pitching_stages: 'Confirmed Project' },
    ],
    projects: [{ id: 'pr-1', bwf_pitching_id: 'p-1', created_date: '2026-12-21T00:00:00Z' }],
  });

  const email = buildQuotePerformanceEmail(report, { isTest: true });
  assert.equal(email.subject, '【FDS 測試】報價表現週報（2026-12-25）');
  assert.ok(email.html.includes('BW Furniture'), 'HTML missing brand name');
  assert.ok(email.html.includes('bwf-logo.png'), 'HTML missing brand logo');
  assert.ok(email.text.includes('BW Furniture'), 'Text missing footer');
  for (const s of STAFF) {
    assert.ok(email.html.includes(s.name), `HTML missing ${s.name}`);
    assert.ok(email.text.includes(s.name), `Text missing ${s.name}`);
  }
  for (const d of PERFORMANCE_WINDOWS) {
    assert.ok(email.html.includes(`${d} 天`), `HTML missing ${d} 天`);
    assert.ok(email.text.includes(`${d}天`), `Text missing ${d}天`);
  }
  assert.ok(email.html.includes('100.0%'));
  assert.ok(email.html.includes('1 / 1'));
});

test('detail item name falls back to project_name then customer_name when pitching_name is null', () => {
  const report = computeQuotePerformanceReport({
    staff: STAFF,
    asOf: new Date('2026-12-25T02:00:00Z'),
    pitchings: [
      {
        id: 'p-proj',
        pitching_code: 'BWF-OB26-270',
        pitching_name: null,
        customer_name: 'BT Digital Solutions Sam',
        main_pm_id: 'pm-2',
        enquiry_date: '2026-12-16T00:00:00+08:00',
        pitching_stages: 'Confirmed Project',
      },
      {
        id: 'p-cust',
        pitching_code: 'BWF-PP26-056',
        pitching_name: null,
        customer_name: 'Muse Office - 歐小姐',
        main_pm_id: 'pm-2',
        enquiry_date: '2026-11-30T00:00:00+08:00',
        pitching_stages: 'Enquiry',
      },
    ],
    projects: [
      {
        id: 'pr-1',
        bwf_pitching_id: 'p-proj',
        created_date: '2026-12-23T00:00:00Z',
        project_name: 'BT Digital Solutions 項目名稱',
      },
    ],
  });

  const projItem = report.details.find((d) => d.id === 'p-proj');
  const custItem = report.details.find((d) => d.id === 'p-cust');
  assert.equal(projItem?.pitching_name, 'BT Digital Solutions 項目名稱');
  assert.equal(custItem?.pitching_name, 'Muse Office - 歐小姐');
});
