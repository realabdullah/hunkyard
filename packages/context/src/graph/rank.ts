export type Edge = { from: string; to: string; weight: number };

const damping = 0.85;
const iterations = 20;

const adjacency = (nodes: string[], edges: Edge[]) => {
	const neighbours = new Map<string, Map<string, number>>(nodes.map((node) => [node, new Map<string, number>()]));
	const link = (from: string, to: string, weight: number) => {
		const row = neighbours.get(from);
		row?.set(to, (row.get(to) ?? 0) + weight);
	};
	for (const edge of edges) {
		link(edge.from, edge.to, edge.weight);
		link(edge.to, edge.from, edge.weight);
	}
	return neighbours;
};

const step = (neighbours: Map<string, Map<string, number>>, rank: Map<string, number>, seeds: Set<string>) => {
	const next = new Map([...rank.keys()].map((node) => [node, seeds.has(node) ? (1 - damping) / seeds.size : 0]));
	const give = (node: string, amount: number) => next.set(node, (next.get(node) ?? 0) + amount);
	for (const [node, mass] of rank) {
		const row = neighbours.get(node) ?? new Map<string, number>();
		const total = [...row.values()].reduce((sum, weight) => sum + weight, 0);
		if (!total) {
			for (const seed of seeds) give(seed, (damping * mass) / seeds.size);
			continue;
		}
		for (const [other, weight] of row) give(other, (damping * mass * weight) / total);
	}
	return next;
};

/** personalized PageRank over an undirected weighted graph; mass restarts only at the seeds. */
export const personalizedRank = (nodes: string[], edges: Edge[], seedNodes: string[]) => {
	const seeds = new Set(seedNodes.filter((node) => nodes.includes(node)));
	if (!seeds.size) return new Map(nodes.map((node) => [node, 0]));
	const neighbours = adjacency(nodes, edges);
	let rank = new Map(nodes.map((node) => [node, seeds.has(node) ? 1 / seeds.size : 0]));
	for (let round = 0; round < iterations; round += 1) rank = step(neighbours, rank, seeds);
	return rank;
};
