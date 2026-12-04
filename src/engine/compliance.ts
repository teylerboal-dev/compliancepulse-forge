import { createHash } from 'node:crypto';

export type RiskTier = 'low' | 'medium' | 'high' | 'critical';
export type FrameworkId = 'SOX_ITGC' | 'ISO_27001_A8' | 'FDA_21_CFR_PART_11';

export interface ChangeRecord {
  issueKey: string;
  summary: string;
  authorId: string;
  approverId: string;
  deployerId: string;
  riskTier: RiskTier;
  evidence: {
    sopUrl: string;
    testPlanUrl: string;
    rollbackPlan: string;
    securitySignoff: boolean;
  };
  window: {
    changeAt: string;
    freezeWindows: Array<{ start: string; end: string }>;
    regulatedWindows: Array<{ start: string; end: string }>;
  };
  linkedReleaseMetadata?: Array<{
    title: string;
    url: string;
    status: string;
    provider: string;
    lastUpdatedAt: string;
  }>;
  integrationWarnings?: string[];
}

export interface SoDResult {
  passed: boolean;
  violations: string[];
}

export interface FrameworkMapping {
  id: FrameworkId;
  name: string;
  controls: string[];
}

export interface ComplianceResult {
  issueKey: string;
  score: number;
  ready: boolean;
  sod: SoDResult;
  windowAllowed: boolean;
  windowViolations: string[];
  missingEvidence: string[];
  frameworks: FrameworkMapping[];
  linkedReleaseMetadata: NonNullable<ChangeRecord['linkedReleaseMetadata']>;
  integrationWarnings: string[];
}

export interface AuditPacket {
  markdown: string;
  manifest: Record<string, unknown> & { issueKey: string; sha256: string };
  sha256: string;
}

const FRAMEWORKS: Record<FrameworkId, Omit<FrameworkMapping, 'id'>> = {
  SOX_ITGC: {
    name: 'SOX IT General Controls',
    controls: ['Access and change authorization', 'Segregation of duties', 'Change evidence and traceability'],
  },
  ISO_27001_A8: {
    name: 'ISO/IEC 27001:2022 Annex A.8',
    controls: ['A.8.32 Change management', 'A.8.9 Configuration management', 'A.8.15 Logging'],
  },
  FDA_21_CFR_PART_11: {
    name: 'FDA 21 CFR Part 11 support mapping',
    controls: ['§11.10(e) audit trails', '§11.10(k) documentation controls', '§11.50 / §11.70 attribution and record linkage'],
  },
};

const EVIDENCE_WEIGHTS = {
  sopUrl: 15,
  testPlanUrl: 15,
  rollbackPlan: 15,
  securitySignoff: 15,
} as const;

export function verifySegregationOfDuties(roles: {
  authorId: string;
  approverId: string;
  deployerId: string;
}): SoDResult {
  const violations: string[] = [];
  const authorId = roles.authorId?.trim() ?? '';
  const approverId = roles.approverId?.trim() ?? '';
  const deployerId = roles.deployerId?.trim() ?? '';
  if (!authorId || !approverId || !deployerId) {
    violations.push('missing_identity');
  }
  if (authorId && authorId === approverId) violations.push('author_approver_conflict');
  if (authorId && authorId === deployerId) violations.push('author_deployer_conflict');
  if (approverId && approverId === deployerId) violations.push('approver_deployer_conflict');
  return { passed: violations.length === 0, violations };
}

function isValidDate(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function isInsideWindow(at: number, start: string, end: string): boolean {
  const from = isValidDate(start);
  const to = isValidDate(end);
  return from !== null && to !== null && from < to && at >= from && at < to;
}

export function validateChangeWindow(change: ChangeRecord['window']): {
  allowed: boolean;
  violations: string[];
} {
  const at = isValidDate(change.changeAt);
  const violations: string[] = [];
  if (at === null) return { allowed: false, violations: ['invalid_change_time'] };

  const windows = [...change.freezeWindows, ...change.regulatedWindows];
  if (windows.some((window) => isValidDate(window.start) === null || isValidDate(window.end) === null || Date.parse(window.start) >= Date.parse(window.end))) {
    violations.push('invalid_window_configuration');
  }
  if (change.freezeWindows.some((window) => isInsideWindow(at, window.start, window.end))) {
    violations.push('change_freeze');
  }
  if (change.regulatedWindows.length && !change.regulatedWindows.some((window) => isInsideWindow(at, window.start, window.end))) {
    violations.push('outside_regulated_window');
  }
  return { allowed: violations.length === 0, violations };
}

export function evaluateCompliance(
  change: ChangeRecord,
  selectedFrameworks: FrameworkId[] = ['SOX_ITGC', 'ISO_27001_A8', 'FDA_21_CFR_PART_11'],
): ComplianceResult {
  const missingEvidence = (Object.keys(EVIDENCE_WEIGHTS) as Array<keyof typeof EVIDENCE_WEIGHTS>)
    .filter((key) => typeof change.evidence[key] === 'boolean' ? !change.evidence[key] : !change.evidence[key]?.trim());
  const riskValid = ['low', 'medium', 'high', 'critical'].includes(change.riskTier);
  const sod = verifySegregationOfDuties(change);
  const window = validateChangeWindow(change.window);
  const score = Math.max(0, Math.round(
    (60 - missingEvidence.reduce((total, key) => total + EVIDENCE_WEIGHTS[key], 0)) +
    (riskValid ? 10 : 0) + (sod.passed ? 20 : 0) + (window.allowed ? 10 : 0),
  ));
  const frameworks = selectedFrameworks.map((id) => {
    if (!Object.hasOwn(FRAMEWORKS, id)) throw new Error(`Unsupported compliance framework: ${id}`);
    return { id, ...FRAMEWORKS[id] };
  });
  return {
    issueKey: change.issueKey,
    score,
    ready: score === 100,
    sod,
    windowAllowed: window.allowed,
    windowViolations: window.violations,
    missingEvidence,
    frameworks,
    linkedReleaseMetadata: change.linkedReleaseMetadata ?? [],
    integrationWarnings: change.integrationWarnings ?? [],
  };
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function generateAuditPacket(
  change: ChangeRecord,
  selectedFrameworks: FrameworkId[] = ['SOX_ITGC', 'ISO_27001_A8', 'FDA_21_CFR_PART_11'],
): AuditPacket {
  const result = evaluateCompliance(change, selectedFrameworks);
  const unsignedManifest = {
    schemaVersion: 1,
    generatedAt: change.window.changeAt,
    issueKey: change.issueKey,
    change,
    result,
  };
  const sha256 = createHash('sha256').update(stableStringify(unsignedManifest), 'utf8').digest('hex');
  const manifest = { ...unsignedManifest, sha256 };
  const markdown = [
    `# Compliance audit packet — ${change.issueKey}`,
    '',
    `**Change:** ${change.summary}`,
    `**Risk tier:** ${change.riskTier}`,
    `**Readiness:** ${result.score}/100 (${result.ready ? 'READY' : 'NOT READY'})`,
    `**SoD:** ${result.sod.passed ? 'PASS' : `FAIL — ${result.sod.violations.join(', ')}`}`,
    `**Change window:** ${result.windowAllowed ? 'PASS' : `FAIL — ${result.windowViolations.join(', ')}`}`,
    '',
    '## Evidence',
    `- SOP: ${change.evidence.sopUrl || 'MISSING'}`,
    `- Test plan: ${change.evidence.testPlanUrl || 'MISSING'}`,
    `- Rollback plan: ${change.evidence.rollbackPlan || 'MISSING'}`,
    `- Security sign-off: ${change.evidence.securitySignoff ? 'Recorded' : 'MISSING'}`,
    '',
    '## Linked release metadata (Teamwork Graph)',
    ...(change.linkedReleaseMetadata?.length
      ? change.linkedReleaseMetadata.map((item) => `- [${item.title}](${item.url}) — ${item.provider}; ${item.status}; updated ${item.lastUpdatedAt}`)
      : ['- No linked pull request metadata was returned.']),
    ...(change.integrationWarnings?.map((warning) => `- Integration warning: ${warning}`) ?? []),
    '',
    '## Framework mapping',
    ...result.frameworks.flatMap((framework) => [`### ${framework.name}`, ...framework.controls.map((control) => `- ${control}`)]),
    '',
    `**SHA-256 (canonical JSON manifest):** ${sha256}`,
    '',
    '> This packet records evidence and control checks. It does not certify compliance or replace validated QMS, e-signature, or audit-trail controls.',
  ].join('\n');
  return { markdown, manifest, sha256 };
}
