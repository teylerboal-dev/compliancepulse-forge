import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateCompliance,
  generateAuditPacket,
  verifySegregationOfDuties,
} from '../src/engine/compliance.ts';
import { createResolverHandlers } from '../src/resolvers/handlers.ts';
import { createMcpServer } from '../src/mcp/server.ts';

const completeChange = {
  issueKey: 'FIN-42',
  summary: 'Quarterly ledger migration',
  authorId: 'author-1',
  approverId: 'approver-2',
  deployerId: 'deployer-3',
  riskTier: 'high' as const,
  evidence: {
    sopUrl: 'https://example.atlassian.net/wiki/spaces/FIN/pages/123',
    testPlanUrl: 'https://example.atlassian.net/wiki/spaces/FIN/pages/456',
    rollbackPlan: 'Restore snapshot and replay journal',
    securitySignoff: true,
  },
  window: {
    changeAt: '2026-12-12T10:00:00.000Z',
    freezeWindows: [{ start: '2026-12-10T00:00:00.000Z', end: '2026-12-11T00:00:00.000Z' }],
    regulatedWindows: [],
  },
};

test('SoD detects every pairwise role collision and missing identities', () => {
  assert.deepEqual(verifySegregationOfDuties({ authorId: 'a', approverId: 'a', deployerId: 'a' }), {
    passed: false,
    violations: ['author_approver_conflict', 'author_deployer_conflict', 'approver_deployer_conflict'],
  });
  assert.equal(verifySegregationOfDuties({ authorId: 'a', approverId: '', deployerId: 'c' }).passed, false);
});

test('readiness includes evidence, risk tier, freeze checks, and selected framework mapping', () => {
  const result = evaluateCompliance(completeChange, ['SOX_ITGC', 'ISO_27001_A8', 'FDA_21_CFR_PART_11']);
  assert.equal(result.score, 100);
  assert.equal(result.ready, true);
  assert.deepEqual(result.missingEvidence, []);
  assert.equal(result.frameworks.length, 3);
  assert.ok(result.frameworks.every((framework) => framework.controls.length > 0));

  const incomplete = evaluateCompliance({
    ...completeChange,
    riskTier: 'critical',
    evidence: { sopUrl: '', testPlanUrl: '', rollbackPlan: '', securitySignoff: false },
  }, ['FDA_21_CFR_PART_11']);
  assert.equal(incomplete.ready, false);
  assert.ok(incomplete.score < 100);
  assert.ok(incomplete.missingEvidence.includes('securitySignoff'));
});

test('change freeze and regulated windows reject blocked changes including boundary time', () => {
  const result = evaluateCompliance({
    ...completeChange,
    window: {
      changeAt: '2026-12-10T00:00:00.000Z',
      freezeWindows: [{ start: '2026-12-10T00:00:00.000Z', end: '2026-12-11T00:00:00.000Z' }],
      regulatedWindows: [],
    },
  });
  assert.equal(result.windowAllowed, false);
  assert.equal(result.ready, false);
});

test('audit packet is deterministic and its SHA-256 covers canonical JSON manifest', () => {
  const first = generateAuditPacket(completeChange, ['SOX_ITGC']);
  const second = generateAuditPacket(completeChange, ['SOX_ITGC']);
  assert.equal(first.sha256, second.sha256);
  assert.equal(first.markdown, second.markdown);
  assert.match(first.sha256, /^[a-f0-9]{64}$/);
  assert.equal(first.manifest.sha256, first.sha256);
  assert.equal(first.manifest.issueKey, 'FIN-42');
});

test('Rovo handlers use injected Jira, Confluence, and storage APIs to assess and publish packets', async () => {
  const calls: string[] = [];
  const handlers = createResolverHandlers({
    getChange: async (issueKey) => { calls.push(`jira:${issueKey}`); return completeChange; },
    createConfluencePage: async (_spaceKey, title, body) => {
      assert.match(body, /<h1>/);
      assert.doesNotMatch(body, /^# Compliance/m);
      calls.push(`confluence:${title}:${body.includes('FIN-42')}`);
      return { id: '789', url: 'https://example.atlassian.net/wiki/pages/789' };
    },
    saveSnapshot: async (key, snapshot) => { calls.push(`storage:${key}:${Boolean(snapshot.sha256)}`); },
  });
  const evaluated = await handlers.evaluateReleaseReadiness({ issueKey: 'FIN-42' });
  assert.equal(evaluated.ready, true);
  const packet = await handlers.generateAuditPacket({ issueKey: 'FIN-42', spaceKey: 'FIN' });
  assert.equal(packet.pageId, '789');
  const sod = await handlers.checkSegregationOfDuties({ issueKey: 'FIN-42' });
  assert.equal(sod.passed, true);
  assert.deepEqual(calls, [
    'jira:FIN-42', 'jira:FIN-42', 'confluence:Compliance Audit Packet - FIN-42:true', 'storage:FIN-42:true', 'jira:FIN-42',
  ]);
});

test('MCP tool definitions invoke readiness, SoD, and audit export handlers', async () => {
  const invoked: string[] = [];
  const handlers = {
    evaluateReleaseReadiness: async () => { invoked.push('readiness'); return { ready: true }; },
    checkSegregationOfDuties: async () => { invoked.push('sod'); return { passed: true }; },
    generateAuditPacket: async () => { invoked.push('export'); return { sha256: 'a'.repeat(64) }; },
  };
  const server = createMcpServer(handlers);
  assert.deepEqual(server.tools.map((tool) => tool.name), [
    'evaluate_release_readiness', 'verify_sod', 'export_audit_packet',
  ]);
  await server.callTool('evaluate_release_readiness', { issueKey: 'FIN-42' });
  await server.callTool('verify_sod', { issueKey: 'FIN-42' });
  await server.callTool('export_audit_packet', { issueKey: 'FIN-42', spaceKey: 'FIN' });
  assert.deepEqual(invoked, ['readiness', 'sod', 'export']);
  await assert.rejects(server.callTool('missing_tool', {}), /Unknown MCP tool/);
});
