// Shared with the current UI so one connection serves both until C7 removes it.
const tokenKey = "hunkyard.token";
const sessionPattern = /^[0-9a-f-]{36}$/i;
const pullRequestPattern = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+\/?$/;

const readStored = () => {
	try {
		return sessionStorage.getItem(tokenKey) ?? "";
	} catch {
		return "";
	}
};

const writeStored = (value: string) => {
	try {
		if (value) sessionStorage.setItem(tokenKey, value);
		else sessionStorage.removeItem(tokenKey);
	} catch {
		// Storage blocked: the token still works for this page load.
	}
};

const launch = new URLSearchParams(window.location.hash.slice(1));
const matching = (value: string | null, pattern: RegExp) => (value && pattern.test(value) ? value : null);

/** What the CLI asked this page to open, read once from the URL fragment and then removed from the address bar. */
export const launchRequest = {
	session: matching(launch.get("session"), sessionPattern),
	pullRequest: matching(launch.get("pr"), pullRequestPattern),
};

let token = launch.get("token") ?? readStored();
writeStored(token);
if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);

export const currentToken = () => token;

export const setToken = (value: string) => {
	token = value.trim();
	writeStored(token);
};
