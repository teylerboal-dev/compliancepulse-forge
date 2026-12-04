import type { FrameworkId } from '../engine/compliance.ts';

export interface ComplianceTools {
  evaluateReleaseReadiness(input: { issueKey: string; frameworks?: FrameworkId[] }): Promise<unknown>;
  checkSegregationOfDuties(input: { issueKey: string }): Promise<unknown>;
  generateAuditPacket(input: { issueKey: string; spaceKey: string; frameworks?: FrameworkId[] }): Promise<unknown>;
}

type ToolName = 'evaluate_release_readiness' | 'verify_sod' | 'export_audit_packet';

export interface McpToolDefinition {
  name: ToolName;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, { type: 'string'; description: string }>; required: string[] };
}

const commonInput = { issueKey: { type: 'string' as const, description: 'Jira issue key, for example FIN-42' } };

export function createMcpServer(handlers: ComplianceTools) {
  const tools: McpToolDefinition[] = [
    {
      name: 'evaluate_release_readiness',
      description: 'Evaluate evidence completeness, separation of duties, risk, and change windows for a Jira release.',
      inputSchema: { type: 'object', properties: { ...commonInput, frameworks: { type: 'string', description: 'Optional comma-separated framework IDs' } }, required: ['issueKey'] },
    },
    {
      name: 'verify_sod',
      description: 'Check that the Jira change author, approver, and deployer are distinct identities.',
      inputSchema: { type: 'object', properties: commonInput, required: ['issueKey'] },
    },
    {
      name: 'export_audit_packet',
      description: 'Generate and publish a tamper-evident audit packet to a Confluence space.',
      inputSchema: { type: 'object', properties: { ...commonInput, spaceKey: { type: 'string', description: 'Confluence space key' }, frameworks: { type: 'string', description: 'Optional comma-separated framework IDs' } }, required: ['issueKey', 'spaceKey'] },
    },
  ];

  return {
    tools,
    async callTool(name: string, input: Record<string, unknown>) {
      if (!tools.some((tool) => tool.name === name)) throw new Error(`Unknown MCP tool: ${name}`);
      const issueKey = input.issueKey;
      if (typeof issueKey !== 'string' || !issueKey.trim()) throw new Error('issueKey is required');
      const frameworks = typeof input.frameworks === 'string'
        ? input.frameworks.split(',').map((value) => value.trim()).filter(Boolean) as FrameworkId[]
        : undefined;
      if (name === 'evaluate_release_readiness') return handlers.evaluateReleaseReadiness({ issueKey, frameworks });
      if (name === 'verify_sod') return handlers.checkSegregationOfDuties({ issueKey });
      if (name === 'export_audit_packet') {
        if (typeof input.spaceKey !== 'string' || !input.spaceKey.trim()) throw new Error('spaceKey is required');
        return handlers.generateAuditPacket({ issueKey, spaceKey: input.spaceKey, frameworks });
      }
      throw new Error(`Unknown MCP tool: ${name}`);
    },
  };
}
