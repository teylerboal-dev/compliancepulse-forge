import api, { route, storage } from '@forge/api';
import Resolver from '@forge/resolver';
import type { ChangeRecord } from '../engine/compliance.ts';
import { createResolverHandlers } from './handlers.ts';

const CHANGE_RECORD_PROPERTY = 'compliancepulse-change-record';

interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    reporter?: { accountId?: string };
    priority?: { name?: string };
  };
}

interface JiraRemoteLink {
  object?: { title?: string; url?: string };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

interface ForgeJsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

async function jsonOrThrow<T>(response: ForgeJsonResponse, service: string): Promise<T> {
  if (!response.ok) throw new Error(`${service} request failed (${response.status})`);
  return response.json() as Promise<T>;
}

async function getChange(issueKey: string, cloudId?: string): Promise<ChangeRecord> {
  const jira = api.asUser();
  const issue = await jsonOrThrow<JiraIssue>(
    await jira.requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary,reporter,priority`),
    'Jira issue lookup',
  );

  let configured: Record<string, unknown> = {};
  const propertyResponse = await jira.requestJira(route`/rest/api/3/issue/${issue.id}/properties/${CHANGE_RECORD_PROPERTY}`);
  if (propertyResponse.ok) {
    const property = asRecord(await propertyResponse.json());
    configured = asRecord(property.value);
  } else if (propertyResponse.status !== 404) {
    throw new Error(`Jira change-control property lookup failed (${propertyResponse.status})`);
  }

  const linksResponse = await jsonOrThrow<JiraRemoteLink[]>(
    await jira.requestJira(route`/rest/api/3/issue/${issue.id}/remotelink`),
    'Jira linked evidence lookup',
  );
  const links = linksResponse.flatMap((link) => {
    const title = link.object?.title?.trim();
    const url = link.object?.url?.trim();
    return title && url ? [{ title, url }] : [];
  });
  const evidence = asRecord(configured.evidence);
  const identity = (value: unknown) => typeof value === 'string' ? value : '';
  const byName = (needle: string) => links.find((link) => link.title.toLowerCase().includes(needle));
  const readLinkedPage = async (link: { title: string; url: string } | undefined) => {
    if (!link) return '';
    const pageId = link.url.match(/\/pages\/(\d+)|pageId=(\d+)/)?.slice(1).find(Boolean);
    if (!pageId) return '';
    const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${pageId}?expand=title,space`);
    if (!response.ok) return '';
    await response.json(); // Confirm the linked evidence page is readable to the invoking user.
    return link.url;
  };
  const [sopUrl, testPlanUrl] = await Promise.all([
    readLinkedPage(identity(evidence.sopUrl) ? { title: 'Configured SOP', url: identity(evidence.sopUrl) } : byName('sop')),
    readLinkedPage(identity(evidence.testPlanUrl) ? { title: 'Configured test plan', url: identity(evidence.testPlanUrl) } : byName('test plan')),
  ]);

  const window = asRecord(configured.window);
  const priority = issue.fields.priority?.name?.toLowerCase() ?? '';
  const configuredRisk = configured.riskTier;
  const riskTier = ['low', 'medium', 'high', 'critical'].includes(String(configuredRisk))
    ? configuredRisk as ChangeRecord['riskTier']
    : priority.includes('highest') || priority.includes('critical') ? 'critical'
      : priority.includes('high') || priority.includes('blocker') ? 'high'
        : priority.includes('medium') ? 'medium' : priority ? 'low' : 'high';

  let linkedReleaseMetadata: NonNullable<ChangeRecord['linkedReleaseMetadata']> = [];
  const integrationWarnings: string[] = [];
  if (cloudId) {
    const workItemId = `ari:cloud:jira:${cloudId}:issue/${issue.id}`;
    try {
      const graphRes = await jira.requestTeamworkGraph(`
      query CompliancePulseLinkedPullRequests($id: ID!) {
        jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
          edges {
            node {
              ... on ExternalPullRequest {
                title
                url
                status
                lastUpdatedAt
                provider { name }
              }
            }
          }
        }
      }
      `, { id: workItemId });
      const graph = await jsonOrThrow<{ errors?: unknown[]; data?: Record<string, unknown> }>(graphRes, 'Teamwork Graph');
      if (graph.errors?.length) integrationWarnings.push('Teamwork Graph returned errors; verify linked pull-request metadata manually.');
      linkedReleaseMetadata = (((graph.data?.jiraWorkItemLinkedExternalPullRequests as { edges?: Array<{ node?: Record<string, unknown> }> } | undefined)?.edges) ?? [])
        .flatMap(({ node }) => {
          if (!node) return [];
          const provider = asRecord(node.provider);
          const title = identity(node.title);
          const url = identity(node.url);
          if (!title || !url) return [];
          return [{
            title,
            url,
            status: identity(node.status) || 'UNKNOWN',
            provider: identity(provider.name) || 'External source',
            lastUpdatedAt: identity(node.lastUpdatedAt) || 'unknown',
          }];
        });
    } catch {
      integrationWarnings.push('Teamwork Graph metadata is unavailable; verify linked pull requests manually.');
    }
  }

  return {
    issueKey: issue.key,
    summary: issue.fields.summary,
    authorId: identity(configured.authorId) || identity(issue.fields.reporter?.accountId),
    approverId: identity(configured.approverId),
    deployerId: identity(configured.deployerId),
    riskTier,
    evidence: {
      sopUrl: identity(evidence.sopUrl) || sopUrl,
      testPlanUrl: identity(evidence.testPlanUrl) || testPlanUrl,
      rollbackPlan: identity(evidence.rollbackPlan),
      securitySignoff: evidence.securitySignoff === true,
    },
    window: {
      changeAt: identity(window.changeAt),
      freezeWindows: Array.isArray(window.freezeWindows) ? window.freezeWindows as ChangeRecord['window']['freezeWindows'] : [],
      regulatedWindows: Array.isArray(window.regulatedWindows) ? window.regulatedWindows as ChangeRecord['window']['regulatedWindows'] : [],
    },
    linkedReleaseMetadata,
    integrationWarnings,
  };
}

async function createConfluencePage(spaceKey: string, title: string, body: string) {
  const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      type: 'page',
      title,
      space: { key: spaceKey },
      body: { storage: { value: body, representation: 'storage' } },
    }),
  });
  const page = await jsonOrThrow<{ id: string; _links?: { webui?: string; base?: string } }>(response, 'Confluence page creation');
  return {
    id: page.id,
    url: `${page._links?.base ?? ''}${page._links?.webui ?? ''}` || page.id,
  };
}

const actions = createResolverHandlers({
  getChange,
  createConfluencePage,
  async saveSnapshot(issueKey, snapshot) {
    await storage.set(`audit:${issueKey}:${snapshot.sha256}`, snapshot);
    await storage.set(`audit:${issueKey}:latest`, snapshot);
  },
});

function cloudIdFrom(context: unknown): string | undefined {
  const contextRecord = asRecord(context);
  return typeof contextRecord.cloudId === 'string' ? contextRecord.cloudId : undefined;
}

const resolver = new Resolver();
resolver.define('getReadiness', async ({ payload, context }) =>
  actions.evaluateReleaseReadiness(payload as { issueKey: string }, cloudIdFrom(context)));
resolver.define('generatePacket', async ({ payload, context }) =>
  actions.generateAuditPacket(payload as { issueKey: string; spaceKey: string }, cloudIdFrom(context)));
resolver.define('getSod', async ({ payload, context }) =>
  actions.checkSegregationOfDuties(payload as { issueKey: string }, cloudIdFrom(context)));

export const handler = resolver.getDefinitions();

export const evaluateReleaseReadiness = (payload: { issueKey: string }, context: unknown) =>
  actions.evaluateReleaseReadiness(payload, cloudIdFrom(context));
export const generateAuditPacket = (payload: { issueKey: string; spaceKey: string }, context: unknown) =>
  actions.generateAuditPacket(payload, cloudIdFrom(context));
export const checkSegregationOfDuties = (payload: { issueKey: string }, context: unknown) =>
  actions.checkSegregationOfDuties(payload, cloudIdFrom(context));
