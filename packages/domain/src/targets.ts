import type { ModelTarget } from "./model-config";
import { hostedProviderOrigins, isAgentCliProvider, isHostedProvider, type Provider } from "./providers";

const openAiOrigin = "https://api.openai.com";
const localApiPaths = ["/", "/v1", "/v1/"];
const openRouterApiPaths = ["/api/v1", "/api/v1/"];

const hostedApiPaths = (provider: Provider) => {
	if (provider === "openrouter") return openRouterApiPaths;
	if (provider === "openai" || provider === "deepseek" || isAgentCliProvider(provider)) return ["/"];
	return localApiPaths;
};

const assertLocalEndpoint = (url: URL) => {
	if (!["127.0.0.1", "[::1]"].includes(url.hostname) || !localApiPaths.includes(url.pathname))
		throw new Error("Local runtimes require a literal loopback origin; DNS names and remote endpoints are forbidden.");
};

const assertHostedEndpoint = (target: ModelTarget, url: URL) => {
	if (target.privacy === "local-only") throw new Error("Local-only mode forbids hosted inference.");
	if (!target.cloudConsent) throw new Error("Explicit cloud consent is required for this repository.");
	if (!hostedProviderOrigins[target.provider]?.includes(url.origin) || !hostedApiPaths(target.provider).includes(url.pathname))
		throw new Error("Only the named provider HTTPS origins are allowed.");
	const approved = target.approvedHostedOrigins ?? (target.provider === "openai" ? [openAiOrigin] : []);
	if (!approved.includes(url.origin)) throw new Error("Explicit consent for this hosted destination is required.");
};

export const validateTarget = (target: ModelTarget): URL => {
	const url = new URL(target.endpoint);
	if (target.privacy === "local-only" && /(?:^|[:_-])cloud(?:$|[:_-])/i.test(target.model))
		throw new Error("Cloud-backed model names are forbidden in local-only mode.");
	if (url.username || url.password || url.search || url.hash || !["http:", "https:"].includes(url.protocol))
		throw new Error("Unsafe model endpoint.");
	if (isHostedProvider(target.provider)) assertHostedEndpoint(target, url);
	else assertLocalEndpoint(url);
	return url;
};

export const assertCurrentAuthorization = (target: ModelTarget, current: ModelTarget) => {
	if (!isHostedProvider(target.provider)) return;
	if (current.privacy === "local-only" || !current.cloudConsent) throw new Error("Repository cloud access was revoked.");
	const approved = current.approvedHostedOrigins ?? [openAiOrigin];
	if (!approved.includes(new URL(target.endpoint).origin)) throw new Error("Repository consent for this hosted destination was revoked.");
};
