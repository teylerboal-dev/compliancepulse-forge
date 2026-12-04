import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@forge/bridge';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Lozenge,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import type { FrameworkId } from '../engine/compliance.ts';

interface Readiness {
  issueKey: string;
  score: number;
  ready: boolean;
  sod: { passed: boolean; violations: string[] };
  windowAllowed: boolean;
  windowViolations: string[];
  missingEvidence: string[];
  frameworks: Array<{ id: FrameworkId; name: string; controls: string[] }>;
  linkedReleaseMetadata: Array<{ title: string; url: string; status: string; provider: string; lastUpdatedAt: string }>;
  integrationWarnings: string[];
}

interface PageResult {
  pageUrl: string;
  sha256: string;
}

const FRAMEWORK_OPTIONS = [
  { label: 'SOX ITGC', value: 'SOX_ITGC' },
  { label: 'ISO/IEC 27001 Annex A.8', value: 'ISO_27001_A8' },
  { label: 'FDA 21 CFR Part 11', value: 'FDA_21_CFR_PART_11' },
];

const EVIDENCE_LABELS: Record<string, string> = {
  sopUrl: 'Linked Confluence SOP',
  testPlanUrl: 'Linked Confluence test plan',
  rollbackPlan: 'Rollback plan',
  securitySignoff: 'Security sign-off',
};

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [frameworks, setFrameworks] = useState<FrameworkId[]>(['SOX_ITGC', 'ISO_27001_A8', 'FDA_21_CFR_PART_11']);
  const [spaceKey, setSpaceKey] = useState('');
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<PageResult | null>(null);

  const selectedFrameworks = useMemo(
    () => FRAMEWORK_OPTIONS.filter((option) => frameworks.includes(option.value as FrameworkId)),
    [frameworks],
  );

  const refresh = useCallback(async () => {
    if (!issueKey) return;
    setLoading(true);
    setError('');
    try {
      const result = await invoke<Readiness>('getReadiness', { issueKey, frameworks });
      setReadiness(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to evaluate this Jira issue.');
    } finally {
      setLoading(false);
    }
  }, [issueKey, frameworks]);

  useEffect(() => { void refresh(); }, [refresh]);

  const createPacket = async () => {
    if (!issueKey || !spaceKey.trim()) return;
    setPublishing(true);
    setError('');
    setPage(null);
    try {
      const result = await invoke<PageResult>('generatePacket', {
        issueKey,
        spaceKey: spaceKey.trim(),
        frameworks,
      });
      setPage(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to publish the audit packet.');
    } finally {
      setPublishing(false);
    }
  };

  if (!issueKey) {
    return <SectionMessage appearance="warning"><Text>Open this panel from a Jira issue to evaluate change readiness.</Text></SectionMessage>;
  }

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Inline alignBlock="center" spread="space-between">
          <Heading as="h2">Change readiness</Heading>
          <Button appearance="subtle" onClick={() => void refresh()} isDisabled={loading}>Refresh</Button>
        </Inline>

        <Label labelFor="cp-frameworks">Frameworks</Label>
        <Select
          id="cp-frameworks"
          isMulti
          options={FRAMEWORK_OPTIONS}
          value={selectedFrameworks}
          onChange={(value) => {
            const options = Array.isArray(value) ? value : value ? [value] : [];
            setFrameworks(options.map((option) => option.value as FrameworkId));
          }}
        />

        {loading && !readiness ? <Spinner label="Evaluating compliance evidence" /> : null}
        {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}

        {readiness ? (
          <Stack space="space.150">
            <Inline alignBlock="center" space="space.100">
              <Heading as="h3">{readiness.score}/100</Heading>
              <Lozenge appearance={readiness.ready ? 'success' : 'removed'}>
                {readiness.ready ? 'READY' : 'BLOCKED'}
              </Lozenge>
            </Inline>
            <Text>Issue: {readiness.issueKey}</Text>
            <Inline alignBlock="center" space="space.100">
              <Text>Segregation of duties</Text>
              <Lozenge appearance={readiness.sod.passed ? 'success' : 'removed'}>
                {readiness.sod.passed ? 'PASS' : 'FAIL'}
              </Lozenge>
            </Inline>
            {!readiness.sod.passed ? <Text>{readiness.sod.violations.join(', ')}</Text> : null}

            <Heading as="h4">Evidence checklist</Heading>
            {Object.entries(EVIDENCE_LABELS).map(([key, label]) => {
              const missing = readiness.missingEvidence.includes(key);
              return <Text key={key}>{missing ? '☐' : '☑'} {label}{missing ? ' — missing' : ''}</Text>;
            })}
            <Text>Change window: {readiness.windowAllowed ? 'Allowed' : `Blocked${readiness.windowViolations.length ? ` — ${readiness.windowViolations.join(', ')}` : ''}`}</Text>

            <Heading as="h4">Framework mapping</Heading>
            {readiness.frameworks.map((framework) => (
              <Text key={framework.id}>{framework.name}: {framework.controls.join(' · ')}</Text>
            ))}

            <Heading as="h4">Linked release metadata</Heading>
            {readiness.linkedReleaseMetadata.length
              ? readiness.linkedReleaseMetadata.map((item) => (
                <Text key={item.url}>{item.title} — {item.provider}; {item.status}; updated {item.lastUpdatedAt}</Text>
              ))
              : <Text>No linked Bitbucket pull request metadata was returned by Teamwork Graph.</Text>}
            {readiness.integrationWarnings.map((warning) => (
              <SectionMessage key={warning} appearance="warning"><Text>{warning}</Text></SectionMessage>
            ))}

            <Label labelFor="cp-space-key">Confluence space key</Label>
            <Textfield
              id="cp-space-key"
              value={spaceKey}
              onChange={(event) => setSpaceKey(event.target.value)}
              placeholder="FIN"
            />
            <Button appearance="primary" onClick={() => void createPacket()} isDisabled={!spaceKey.trim() || publishing}>
              {publishing ? 'Generating…' : 'Generate Confluence Audit Packet'}
            </Button>
            {page ? <SectionMessage appearance="success"><Text>Published. SHA-256: {page.sha256} · {page.pageUrl}</Text></SectionMessage> : null}
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(<App />);
