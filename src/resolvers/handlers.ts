import {
  evaluateCompliance,
  generateAuditPacket,
  verifySegregationOfDuties,
  type ChangeRecord,
  type FrameworkId,
} from '../engine/compliance.ts';

function markdownToConfluenceStorage(markdown: string): string {
  const escapeHtml = (value: string) => value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
  const inline = (value: string) => escapeHtml(value)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

  const output: string[] = [];
  let inList = false;
  let inCode = false;
  let codeLines: string[] = [];
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) {
      if (inCode) {
        output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
      }
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    if (inList && !line.startsWith('- ')) {
      output.push('</ul>');
      inList = false;
    }
    if (!line.trim()) continue;
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      output.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (line.startsWith('- ')) {
      if (!inList) {
        output.push('<ul>');
        inList = true;
      }
      output.push(`<li>${inline(line.slice(2))}</li>`);
    } else if (line.startsWith('> ')) {
      output.push(`<blockquote><p>${inline(line.slice(2))}</p></blockquote>`);
    } else {
      output.push(`<p>${inline(line)}</p>`);
    }
  }
  if (inList) output.push('</ul>');
  if (inCode) output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  return output.join('\n');
}

export interface ResolverDependencies {
  getChange(issueKey: string, cloudId?: string): Promise<ChangeRecord>;
  createConfluencePage(spaceKey: string, title: string, body: string): Promise<{ id: string; url: string }>;
  saveSnapshot(issueKey: string, snapshot: ReturnType<typeof generateAuditPacket>): Promise<void>;
}

export function createResolverHandlers(deps: ResolverDependencies) {
  return {
    async evaluateReleaseReadiness(input: { issueKey: string; frameworks?: FrameworkId[] }, cloudId?: string) {
      const change = await deps.getChange(input.issueKey, cloudId);
      return evaluateCompliance(change, input.frameworks);
    },
    async checkSegregationOfDuties(input: { issueKey: string }, cloudId?: string) {
      const change = await deps.getChange(input.issueKey, cloudId);
      return verifySegregationOfDuties(change);
    },
    async generateAuditPacket(input: { issueKey: string; spaceKey: string; frameworks?: FrameworkId[] }, cloudId?: string) {
      const change = await deps.getChange(input.issueKey, cloudId);
      const packet = generateAuditPacket(change, input.frameworks);
      const page = await deps.createConfluencePage(
        input.spaceKey,
        `Compliance Audit Packet - ${input.issueKey}`,
        markdownToConfluenceStorage(`${packet.markdown}\n\n## Machine-readable manifest\n\n\`\`\`json\n${JSON.stringify(packet.manifest, null, 2)}\n\`\`\``),
      );
      await deps.saveSnapshot(input.issueKey, packet);
      return { ...packet, pageId: page.id, pageUrl: page.url };
    },
  };
}
