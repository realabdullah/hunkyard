import { buildHandoff, effectiveStatus } from "@hunkyard/core";
import {
	type FindingStatus,
	type Interaction,
	McpGetFindingDetailArgsSchema,
	McpGetHandoffArgsSchema,
	McpListFindingsArgsSchema,
	McpListSessionsArgsSchema,
	type ReviewSession,
	redactSecrets,
} from "@hunkyard/domain";

export type McpStore = {
	listSessions: () => Promise<ReviewSession[]>;
	getSession: (id: string) => Promise<ReviewSession | null>;
	readInteraction: (id: string) => Promise<Interaction>;
};

export type McpToolResult = {
	isError?: true;
	content: { type: "text"; text: string }[];
};

export type McpTool = {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	call: (args: Record<string, unknown>) => Promise<McpToolResult>;
};

const gatedStatuses = new Set<string>(["open", "investigating", "reintroduced", "all"]);
const activeOpenStatuses = new Set<FindingStatus>(["open", "investigating", "reintroduced"]);
const openGateMessage =
	"Open (unaccepted) findings are blocked without --include-open. Accept findings in Hunkyard or run hunkyard mcp --include-open.";

const jsonResult = (value: unknown): McpToolResult => ({
	content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
});

const parseArgs = <T>(
	schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } },
	raw: unknown,
): T => {
	const result = schema.safeParse(raw);
	if (!result.success) {
		const message = result.error.issues.map((issue) => issue.message).join("; ") || "Invalid tool arguments.";
		throw new Error(message);
	}
	return result.data;
};

const resolveSession = async (store: McpStore, ref: string): Promise<ReviewSession> => {
	if (ref === "latest") {
		const [latest] = await store.listSessions();
		if (!latest) throw new Error("No review sessions found.");
		return latest;
	}
	const session = await store.getSession(ref);
	if (!session) throw new Error("Session not found.");
	return session;
};

const countDispositions = (session: ReviewSession, interaction: Interaction) => {
	const runId = session.runId ?? session.id;
	let accepted = 0;
	let open = 0;
	let fixed = 0;
	let dismissed = 0;
	for (const finding of session.findings) {
		const status = effectiveStatus(interaction, runId, finding);
		if (status === "accepted") accepted += 1;
		else if (activeOpenStatuses.has(status)) open += 1;
		else if (status === "fixed") fixed += 1;
		else if (status === "dismissed") dismissed += 1;
	}
	return { accepted, open, fixed, dismissed };
};

const sessionMetadata = (session: ReviewSession, interaction: Interaction) => {
	const counts = countDispositions(session, interaction);
	const notesCount = interaction.walkthrough.notes.filter((note) => note.snapshotId === session.snapshot.id).length;
	return {
		sessionId: session.id,
		runId: session.runId ?? session.id,
		status: session.status,
		createdAt: session.createdAt,
		completedAt: session.completedAt ?? null,
		scope: session.snapshot.scope,
		...(session.snapshot.pullRequest
			? { pullRequest: { number: session.snapshot.pullRequest.number, title: redactSecrets(session.snapshot.pullRequest.title) } }
			: {}),
		fileCount: session.snapshot.files.length,
		provider: session.target.provider,
		model: session.target.model,
		findings: { total: session.findings.length, ...counts },
		notesCount,
	};
};

const matchesFile = (file: string, filter: string | undefined) => !filter || file === filter || file.startsWith(`${filter}/`);

const listSessionsTool = (store: McpStore): McpTool => ({
	name: "list_sessions",
	description: "List recent Hunkyard review sessions with scope, status, and finding counts (metadata only, no raw source).",
	inputSchema: {
		type: "object",
		additionalProperties: false,
		properties: {
			limit: { type: "integer", minimum: 1, maximum: 100, description: "Maximum number of sessions to return (default 20)." },
		},
	},
	call: async (raw) => {
		const { limit } = parseArgs(McpListSessionsArgsSchema, raw);
		const sessions = (await store.listSessions()).slice(0, limit);
		const summaries = await Promise.all(sessions.map(async (session) => sessionMetadata(session, await store.readInteraction(session.id))));
		return jsonResult({ sessions: summaries });
	},
});

const getHandoffTool = (store: McpStore, includeOpen: boolean): McpTool => ({
	name: "get_handoff",
	description:
		"Return Markdown agent-prompt and structured handoff payload for a review session. Defaults to accepted, unfixed findings and review notes unless --include-open is enabled.",
	inputSchema: {
		type: "object",
		additionalProperties: false,
		properties: {
			sessionId: { type: "string", description: 'Session UUID or "latest" (default "latest").' },
			status: { type: "string", enum: ["accepted", "open", "all"], description: "Finding status filter (fixed and dismissed are always excluded)." },
		},
	},
	call: async (raw) => {
		const args = parseArgs(McpGetHandoffArgsSchema, raw);
		const status = args.status ?? (includeOpen ? "all" : "accepted");
		if (!includeOpen && status !== "accepted") throw new Error(openGateMessage);
		const session = await resolveSession(store, args.sessionId);
		const interaction = await store.readInteraction(session.id);
		const payload = buildHandoff({ session, interaction, status });
		return {
			content: [
				{ type: "text", text: payload.prompt },
				{ type: "text", text: JSON.stringify(payload, null, 2) },
			],
		};
	},
});

const listFindingsTool = (store: McpStore, includeOpen: boolean): McpTool => ({
	name: "list_findings",
	description:
		"Filter findings by sessionId, status, severity, and file path. Defaults to accepted findings and rejects open findings unless --include-open is enabled.",
	inputSchema: {
		type: "object",
		additionalProperties: false,
		properties: {
			sessionId: { type: "string", description: 'Session UUID or "latest" (default "latest").' },
			status: {
				type: "string",
				enum: ["accepted", "open", "investigating", "reintroduced", "fixed", "dismissed", "stale", "all"],
				description: 'Finding disposition filter (default "accepted").',
			},
			severity: { type: "string", enum: ["critical", "high", "major", "medium", "minor", "low", "info"], description: "Optional severity filter." },
			file: { type: "string", description: "Optional repository-relative file path or folder prefix." },
		},
	},
	call: async (raw) => {
		const args = parseArgs(McpListFindingsArgsSchema, raw);
		if (!includeOpen && gatedStatuses.has(args.status)) throw new Error(openGateMessage);
		const session = await resolveSession(store, args.sessionId);
		const interaction = await store.readInteraction(session.id);
		const runId = session.runId ?? session.id;
		const findings = session.findings
			.map((finding) => ({ finding, status: effectiveStatus(interaction, runId, finding) }))
			.filter(({ finding, status }) => {
				if (args.status !== "all" && status !== args.status) return false;
				if (args.severity && finding.severity !== args.severity) return false;
				return matchesFile(finding.file, args.file);
			})
			.map(({ finding, status }) => ({
				id: finding.id,
				sessionId: session.id,
				runId,
				file: finding.file,
				line: finding.line,
				side: finding.side,
				severity: finding.severity,
				status,
				title: redactSecrets(finding.title),
				evidence: redactSecrets(finding.evidence),
				recommendation: redactSecrets(finding.recommendation),
				...(finding.confidenceScore !== undefined ? { confidenceScore: finding.confidenceScore } : {}),
				...(finding.verified !== undefined ? { verified: finding.verified } : {}),
			}));
		return jsonResult({ sessionId: session.id, runId, statusFilter: args.status, findings });
	},
});

const findingThread = (interaction: Interaction, findingId: string) =>
	interaction.messages
		.filter((message) => message.findingId === findingId)
		.map((message) => ({
			id: message.id,
			runId: message.runId,
			actor: message.actor,
			kind: message.kind,
			text: redactSecrets(message.text),
			parentId: message.parentId ?? null,
			citations: message.citations,
			reactions: message.reactions,
			createdAt: message.createdAt,
		}));

const findingDisposition = (interaction: Interaction, runId: string, findingId: string, status: FindingStatus) => {
	const history = interaction.transitions
		.filter((entry) => entry.runId === runId && entry.findingId === findingId)
		.map((entry) => ({
			id: entry.id,
			from: entry.from,
			to: entry.to,
			actor: entry.actor,
			reason: entry.reason ?? null,
			note: redactSecrets(entry.note),
			createdAt: entry.createdAt,
		}));
	const latest = history.at(-1);
	return {
		status,
		reason: latest?.reason ?? null,
		note: latest?.note ?? null,
		actor: latest?.actor ?? null,
		updatedAt: latest?.createdAt ?? null,
		history,
	};
};

const getFindingDetailTool = (store: McpStore, includeOpen: boolean): McpTool => ({
	name: "get_finding_detail",
	description:
		"Get full secret-redacted finding explanation, evidence, recommendation, citations, disposition, and discussion thread. Enforces the --include-open status gate.",
	inputSchema: {
		type: "object",
		additionalProperties: false,
		required: ["findingId"],
		properties: {
			sessionId: { type: "string", description: 'Session UUID or "latest" (default "latest").' },
			findingId: { type: "string", description: "Finding UUID." },
		},
	},
	call: async (raw) => {
		const args = parseArgs(McpGetFindingDetailArgsSchema, raw);
		const session = await resolveSession(store, args.sessionId);
		const finding = session.findings.find((entry) => entry.id === args.findingId);
		if (!finding) throw new Error("Finding not found in this session.");
		const interaction = await store.readInteraction(session.id);
		const runId = session.runId ?? session.id;
		const status = effectiveStatus(interaction, runId, finding);
		if (!includeOpen && gatedStatuses.has(status)) throw new Error(openGateMessage);
		return jsonResult({
			id: finding.id,
			sessionId: session.id,
			runId,
			snapshotId: finding.snapshotId,
			file: finding.file,
			line: finding.line,
			side: finding.side,
			severity: finding.severity,
			confidence: finding.confidence ?? null,
			confidenceScore: finding.confidenceScore ?? null,
			status,
			title: redactSecrets(finding.title),
			explanation: redactSecrets(finding.explanation),
			evidence: redactSecrets(finding.evidence),
			recommendation: redactSecrets(finding.recommendation),
			citations: {
				attributions: finding.attributions?.map((entry) => ({
					agent: entry.agent,
					provider: entry.target.provider,
					model: entry.target.model,
				})),
				citationCorrection: finding.citationCorrection ?? null,
				ruleRefs: finding.ruleRefs ?? [],
				verified: finding.verified ?? null,
				votes: finding.votes ?? null,
				carriedFrom: finding.carriedFrom ?? null,
			},
			disposition: findingDisposition(interaction, runId, finding.id, status),
			thread: findingThread(interaction, finding.id),
		});
	},
});

/** builds the 4 read-only outbound MCP tools for coding agents. */
export const createMcpTools = (store: McpStore, { includeOpen = false }: { includeOpen?: boolean | undefined } = {}): McpTool[] => [
	listSessionsTool(store),
	getHandoffTool(store, includeOpen),
	listFindingsTool(store, includeOpen),
	getFindingDetailTool(store, includeOpen),
];
