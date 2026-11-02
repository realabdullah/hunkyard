import { createCorrectnessReviewer, type RejectedReviewOutput } from '@hunkyard/agents';
import { ModelTargetSchema, type ReviewSnapshot, validateFindings } from '@hunkyard/domain';
import { expect, test } from 'vitest';
import { fixtureSnapshot } from './replay';

const oldText = 'before\nconst first = 1;\nbetween\nconst second = 1;\nafter\n';
const newText = oldText.replaceAll('= 1', '= 2');
const diff = [
  'diff --git a/example.ts b/example.ts',
  '--- a/example.ts',
  '+++ b/example.ts',
  '@@ -1,3 +1,3 @@',
  ' before',
  '-const first = 1;',
  '+const first = 2;',
  ' between',
  '@@ -4,2 +4,2 @@',
  '-const second = 1;',
  '+const second = 2;',
  ' after',
  '',
].join('\n');
const snapshotFor = (scope: 'staged' | 'unstaged' | 'pull-request'): ReviewSnapshot => ({
  ...fixtureSnapshot(diff),
  scope: scope === 'pull-request' ? 'branch' : scope,
  ...(scope === 'pull-request'
    ? {
        pullRequest: {
          repository: 'fixture/hunkyard',
          number: 1,
          url: 'https://github.com/fixture/hunkyard/pull/1',
          title: 'Offline citation fixture',
          body: '',
          state: 'open' as const,
          baseSha: 'a'.repeat(40),
          headSha: 'b'.repeat(40),
          mergeBaseSha: 'a'.repeat(40),
          fetchedAt: '2026-10-23T00:00:00.000Z',
          comments: [],
          checks: [],
          diagnostics: [],
        },
      }
    : {}),
  changes: [
    {
      status: 'M',
      oldPath: 'example.ts',
      newPath: 'example.ts',
      oldMode: '100644',
      newMode: '100644',
      oldOid: 'a'.repeat(40),
      newOid: 'b'.repeat(40),
      binary: false,
    },
  ],
  sources: [
    { oid: 'a'.repeat(40), text: oldText, bytes: Buffer.from(oldText).toString('base64') },
    { oid: 'b'.repeat(40), text: newText, bytes: Buffer.from(newText).toString('base64') },
  ],
});

test.each(['staged', 'unstaged', 'pull-request'] as const)(
  '%s review repairs a citation without losing the already valid finding',
  async (scope) => {
    const snapshot = snapshotFor(scope);
    const original = structuredClone(snapshot);
    const findings = [
      {
        file: 'example.ts',
        side: 'new' as const,
        line: 2,
        severity: 'high' as const,
        title: 'First fixture defect',
        explanation: 'Synthetic regression finding.',
        evidence: 'const first = 2;',
        recommendation: 'Restore the intended value.',
      },
      {
        file: 'example.ts',
        side: 'old' as const,
        line: 4,
        severity: 'high' as const,
        title: 'Second fixture defect',
        explanation: 'Synthetic deletion regression finding.',
        evidence: 'const second = 1;',
        recommendation: 'Retain the intended value.',
      },
    ];
    let calls = 0;
    const rejections: RejectedReviewOutput[] = [];
    const reviewer = createCorrectnessReviewer(
      async (_url, body) => {
        const messages = (body as { messages: { role: string; content: string }[] }).messages;
        expect(messages[1]?.content).toContain('+2|const first = 2;');
        expect(messages[1]?.content).toContain('-4|const second = 1;');
        calls++;
        const canRepair =
          messages.some((message) => message.role === 'assistant') &&
          messages.at(-1)?.content.includes('"exactSourceLine":"const first = 2;"');
        return {
          message: {
            content: JSON.stringify({
              findings: canRepair
                ? findings
                : [{ ...findings[0], evidence: '+const first = 2;' }, findings[1]],
            }),
          },
        };
      },
      undefined,
      async (output) => {
        rejections.push(output);
      },
    );
    const result = await reviewer.review({
      snapshot,
      target: ModelTargetSchema.parse({
        repository: 'fixture',
        model: 'fixture',
        cloudConsent: false,
      }),
      instructions: [],
      exclusions: [],
      agentId: 'correctness',
      signal: new AbortController().signal,
    });
    expect(result).toEqual(findings);
    expect(validateFindings(snapshot, result)).toEqual(findings);
    expect(snapshot).toEqual(original);
    expect(calls).toBe(2);
    expect(rejections).toHaveLength(1);
    expect(rejections[0]).toMatchObject({
      snapshotId: snapshot.id,
      attempt: 1,
      category: 'evidence-mismatch',
    });
    expect(rejections[0]?.feedback).toContain('const first = 2;');
    expect(rejections[0]?.response).toContain('+const first = 2;');
  },
);

test.each(['staged', 'unstaged', 'pull-request'] as const)(
  '%s corrects a uniquely quoted changed line without a model repair and retains the reported coordinate',
  async (scope) => {
    const snapshot = snapshotFor(scope);
    const reported = {
      file: 'example.ts',
      side: 'new' as const,
      line: 2,
      severity: 'high' as const,
      title: 'Exact quote, incorrect changed-line coordinate',
      explanation: 'Regression reproduced from the live Hunkyard diagnostic.',
      evidence: 'const second = 2;',
      recommendation: 'Retain the intended value.',
    };
    let calls = 0;
    const reviewer = createCorrectnessReviewer(async () => {
      calls++;
      return { message: { content: JSON.stringify({ findings: [reported] }) } };
    });
    const findings = await reviewer.review({
      snapshot,
      target: ModelTargetSchema.parse({ repository: 'fixture', cloudConsent: false }),
      instructions: [],
      exclusions: [],
      signal: new AbortController().signal,
    });
    expect(findings).toEqual([
      {
        ...reported,
        line: 4,
        citationCorrection: { reportedLine: 2, method: 'unique-exact-changed-line' },
      },
    ]);
    expect(validateFindings(snapshot, findings)).toEqual(findings);
    expect(calls).toBe(1);
  },
);

test.each(['ambiguous', 'multiline', 'context-only', 'wrong-side'] as const)(
  'citation correction rejects %s evidence after bounded repair',
  async (kind) => {
    const snapshot = snapshotFor('staged');
    if (kind === 'ambiguous') {
      snapshot.diff += '@@ -5,0 +6 @@\n+const second = 2;\n';
      const source = snapshot.sources.find((entry) => entry.oid === 'b'.repeat(40));
      if (!source) throw new Error('Missing fixture source');
      source.text += 'const second = 2;\n';
    }
    const evidence =
      kind === 'context-only'
        ? 'before'
        : kind === 'multiline'
          ? 'const second = 2;\nafter'
          : 'const second = 2;';
    let calls = 0;
    const reviewer = createCorrectnessReviewer(async () => {
      calls++;
      return {
        message: {
          content: JSON.stringify({
            findings: [
              {
                file: 'example.ts',
                side: kind === 'wrong-side' ? 'old' : 'new',
                line: 2,
                severity: 'high',
                title: 'Invalid citation',
                explanation: 'Unsupported citation must not become a finding.',
                evidence,
                recommendation: 'Synthetic contract.',
              },
            ],
          }),
        },
      };
    });
    await expect(
      reviewer.review({
        snapshot,
        target: ModelTargetSchema.parse({ repository: 'fixture', cloudConsent: false }),
        instructions: [],
        exclusions: [],
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('after one repair');
    expect(calls).toBe(2);
  },
);
