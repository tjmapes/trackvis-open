import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

function mergeTemplateCatalogs(diskTemplates, dbRows) {
  const dbById = new Map(dbRows.map(r => [r.id, r]));
  const dbTemplates = dbRows.map(r => ({
    id: r.id, name: r.name, description: '', poster: r.poster_url || '', source: 'db',
  }));
  const diskOnly = diskTemplates.filter(t => !dbById.has(t.id));
  return [...dbTemplates, ...diskOnly];
}

describe('template catalog dedup', () => {
  const diskTemplates = [
    { id: 'edm', name: 'EDM', poster: '/templates/assets/edm.jpg' },
    { id: 'hiphop', name: 'Hip Hop', poster: '/templates/assets/hiphop.jpg' },
  ];

  test('DB-only template appears in list', () => {
    const dbRows = [{ id: 'new-wave', name: 'New Wave', poster_url: 'https://cdn.example.com/new-wave.jpg' }];
    const result = mergeTemplateCatalogs(diskTemplates, dbRows);
    assert.ok(result.some(t => t.id === 'new-wave'));
    assert.ok(result.some(t => t.id === 'edm'), 'disk templates without DB row still appear');
  });

  test('disk-only template appears in list', () => {
    const dbRows = [{ id: 'new-wave', name: 'New Wave', poster_url: '' }];
    const result = mergeTemplateCatalogs(diskTemplates, dbRows);
    assert.ok(result.some(t => t.id === 'edm'));
    assert.ok(result.some(t => t.id === 'hiphop'));
  });

  test('template in both DB and disk — DB wins, disk suppressed, only one entry', () => {
    const dbRows = [{ id: 'edm', name: 'EDM (updated)', poster_url: 'https://cdn.example.com/edm.jpg' }];
    const result = mergeTemplateCatalogs(diskTemplates, dbRows);
    const matches = result.filter(t => t.id === 'edm');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].name, 'EDM (updated)');
    assert.equal(matches[0].source, 'db');
  });

  test('DB templates appear before disk-only templates', () => {
    const dbRows = [{ id: 'new-wave', name: 'New Wave', poster_url: '' }];
    const result = mergeTemplateCatalogs(diskTemplates, dbRows);
    const dbIdx = result.findIndex(t => t.id === 'new-wave');
    const diskIdx = result.findIndex(t => t.id === 'edm');
    assert.ok(dbIdx < diskIdx);
  });

  test('DB row matching disk template — total count is disk.length (no duplicates)', () => {
    const dbRows = [{ id: 'edm', name: 'EDM v2', poster_url: '' }];
    const result = mergeTemplateCatalogs(diskTemplates, dbRows);
    assert.equal(result.length, diskTemplates.length);
  });
});
