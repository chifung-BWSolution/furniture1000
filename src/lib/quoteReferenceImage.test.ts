import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isLowVisualConfidence,
  mergeImageHits,
  MIN_VISUAL_SIMILARITY,
  parseImageHits,
  visualPercent,
  type ImageQuoteHit,
} from './quoteReferenceImage.ts';
import {
  matchQuoteReferences,
  type QuoteReferenceCandidate,
  type QuoteReferenceQuery,
} from './quoteReferenceMatch.ts';

function candidate(patch: Partial<QuoteReferenceCandidate> = {}): QuoteReferenceCandidate {
  return {
    id: 'q1',
    quoteId: 'BWF-1',
    version: 'v1',
    totalAmount: 30_000,
    totalHkdCost: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    pitchingId: 'p1',
    industries: ['金融服務業 - Financial Services'],
    scopes: ['辦公枱'],
    grades: ['基本傢俬'],
    workPeriod: '7-14天內',
    itemCount: 4,
    sizedItemCount: 4,
    sizeLt1200: 0,
    size1200: 4,
    size1600: 0,
    sizeGe2000: 0,
    customerType: '企業客戶',
    ...patch,
  };
}

function query(patch: Partial<QuoteReferenceQuery> = {}): QuoteReferenceQuery {
  return {
    furnitureGroups: [],
    amountBandId: '',
    sizeBandId: null,
    industries: [],
    industryHard: false,
    customerType: null,
    grade: null,
    workPeriod: null,
    ...patch,
  };
}

function hit(quoteUuid: string, similarity: number, itemId = 'line-1'): ImageQuoteHit {
  return {
    quoteUuid,
    similarity,
    matches: [{
      itemId,
      name: '單椅',
      role: 'primary',
      imageUrl: `https://cdn.shopify.com/${itemId}.jpg`,
      similarity,
    }],
  };
}

test('image hits sort by similarity, then newer quote, then id', () => {
  const rows = mergeImageHits(
    [
      candidate({ id: 'low', createdAt: '2026-03-01T00:00:00.000Z' }),
      candidate({ id: 'b', createdAt: '2026-01-01T00:00:00.000Z' }),
      candidate({ id: 'a', createdAt: '2026-02-01T00:00:00.000Z' }),
    ],
    [hit('low', 0.5), hit('b', 0.8), hit('a', 0.8)],
    query(),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(rows.map((row) => row.candidate.id), ['a', 'b', 'low']);
});

test('an amount outside the selected band is left out', () => {
  const rows = mergeImageHits(
    [candidate({ id: 'inside', totalAmount: 30_000 }), candidate({ id: 'outside', totalAmount: 8_000 })],
    [hit('inside', 0.9), hit('outside', 0.95)],
    query({ amountBandId: '20to50' }),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(rows.map((row) => row.candidate.id), ['inside']);
});

test('a hard industry filter drops a different industry and keeps an empty selection', () => {
  const rows = mergeImageHits(
    [
      candidate({ id: 'finance' }),
      candidate({ id: 'school', industries: ['教育 - Education'] }),
    ],
    [hit('finance', 0.7), hit('school', 0.9)],
    query({ industries: ['金融服務業 - Financial Services'], industryHard: true }),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(rows.map((row) => row.candidate.id), ['finance']);

  const open = mergeImageHits(
    [candidate({ id: 'school', industries: ['教育 - Education'] })],
    [hit('school', 0.9)],
    query({ industries: [], industryHard: true }),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(open.map((row) => row.candidate.id), ['school']);
});

test('selected categories intersect image hits, and an empty category match clears the list', () => {
  const rows = [
    candidate({ id: 'desk', scopes: ['辦公枱'] }),
    candidate({ id: 'school', scopes: ['學校家具'] }),
  ];
  const hits = [hit('desk', 0.6), hit('school', 0.99)];
  const matched = mergeImageHits(rows, hits, query({
    furnitureGroups: [{ scope: '辦公枱', classification: '', colors: [], materials: [] }],
  }), { minSimilarity: MIN_VISUAL_SIMILARITY });
  assert.deepEqual(matched.map((row) => row.candidate.id), ['desk']);
  assert.equal(matched[0].categoryMatch?.complete, 1);

  const none = mergeImageHits(rows, hits, query({
    furnitureGroups: [{ scope: '沙發', classification: '', colors: [], materials: [] }],
  }), { minSimilarity: MIN_VISUAL_SIMILARITY });
  assert.deepEqual(none, []);
});

test('hits below the similarity floor are dropped', () => {
  const rows = mergeImageHits(
    [candidate()],
    [hit('q1', 0.44)],
    query(),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(rows, []);
});

test('several hits for one quote keep the highest score', () => {
  const rows = mergeImageHits(
    [candidate()],
    [
      hit('q1', 0.55, 'line-a'),
      {
        quoteUuid: 'q1',
        similarity: 0.91,
        matches: [{
          itemId: 'line-b',
          name: '邊几',
          role: 'reference',
          imageUrl: 'https://cdn.shopify.com/line-b.jpg',
          similarity: 0.91,
        }],
      },
    ],
    query(),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].visualSimilarity, 0.91);
  assert.deepEqual(rows[0].matchedItems.map((match) => match.itemId), ['line-b', 'line-a']);
});

test('the quote being edited and a quote with no lines are left out', () => {
  const rows = mergeImageHits(
    [candidate({ id: 'editing' }), candidate({ id: 'empty', itemCount: 0 })],
    [hit('editing', 0.9), hit('empty', 0.9)],
    query({ excludeQuoteId: 'editing' }),
    { minSimilarity: MIN_VISUAL_SIMILARITY },
  );
  assert.deepEqual(rows, []);
});

test('category search without a picture still uses the original score', () => {
  const rows = [
    candidate(),
    candidate({ id: 'other', scopes: ['學校家具'] }),
  ];
  const matches = matchQuoteReferences(rows, query({
    furnitureGroups: [{ scope: '辦公枱', classification: '', colors: [], materials: [] }],
    amountBandId: '20to50',
  }));
  assert.deepEqual(matches.map((row) => row.candidate.id), ['q1']);
  assert.equal(matches[0].score, 100);
  assert.equal(matches[0].completeGroups, 1);
});

test('visual percent caps a perfect cosine at 99', () => {
  assert.equal(visualPercent(1), 99);
  assert.equal(visualPercent(0.873), 87);
  assert.equal(visualPercent(Number.NaN), 0);
});

test('low confidence is a weak top hit or a flat top of the list', () => {
  assert.equal(isLowVisualConfidence([]), true);
  assert.equal(isLowVisualConfidence([0.3, 0.2]), true);
  assert.equal(isLowVisualConfidence([0.92]), false);
  assert.equal(isLowVisualConfidence([0.9, 0.4]), false);
  assert.equal(isLowVisualConfidence([0.62, 0.61, 0.6, 0.6, 0.59]), true);
});

test('parser keeps only complete quote hits', () => {
  const hits = parseImageHits([
    {
      quote_uuid: 'q1',
      similarity: 0.8,
      matches: [
        { item_id: 'a', name: '椅', role: 'primary', image_url: 'https://cdn.shopify.com/a.jpg', similarity: 0.8 },
        { item_id: '', role: 'primary', image_url: 'https://cdn.shopify.com/b.jpg', similarity: 0.7 },
      ],
    },
    { quote_uuid: '', similarity: 0.9, matches: [] },
  ]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].matches.length, 1);
});
