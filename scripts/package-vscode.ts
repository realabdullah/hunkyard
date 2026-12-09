import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const root = resolve("dist/vscode");
await rm(root, { recursive: true, force: true });
await mkdir(`${root}/extension/dist`, { recursive: true });
await mkdir(`${root}/extension/media`, { recursive: true });
await cp(
	"apps/web/node_modules/@fontsource-variable/hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2",
	`${root}/extension/media/hanken-grotesk-latin-wght-normal.woff2`,
);
await cp(
	"apps/web/node_modules/@fontsource-variable/red-hat-mono/files/red-hat-mono-latin-wght-normal.woff2",
	`${root}/extension/media/red-hat-mono-latin-wght-normal.woff2`,
);
await build({
	entryPoints: ["apps/vscode/src/extension.ts"],
	outfile: `${root}/extension/dist/extension.cjs`,
	bundle: true,
	platform: "node",
	format: "cjs",
	target: "node20",
	external: ["vscode"],
});
const manifest = JSON.parse(await readFile("apps/vscode/package.json", "utf8")) as Record<string, unknown>;
if (typeof manifest.version !== "string") throw new Error("Missing version in apps/vscode/package.json.");
const version = manifest.version;
delete manifest.dependencies;
delete manifest.devDependencies;
await writeFile(`${root}/extension/package.json`, JSON.stringify(manifest, null, 2));
await cp("apps/vscode/README.md", `${root}/extension/README.md`);
await writeFile(
	`${root}/[Content_Types].xml`,
	'<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="cjs" ContentType="application/javascript"/><Default Extension="md" ContentType="text/markdown"/><Default Extension="woff2" ContentType="font/woff2"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>',
);
await writeFile(
	`${root}/extension.vsixmanifest`,
	`<?xml version="1.0"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="hunkyard-vscode" Version="${version}" Publisher="hunkyard"/><DisplayName>Hunkyard</DisplayName><Description xml:space="preserve">Local-first explicit Git reviews</Description><Tags>review</Tags><Categories>Other</Categories><GalleryFlags>Public</GalleryFlags><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.95.0"/><Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`,
);
const archive = resolve(`dist/hunkyard-vscode-${version}.zip`);
await rm(archive, { force: true });
if (process.platform === "win32") {
	execFileSync(
		"powershell.exe",
		[
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			"Compress-Archive -LiteralPath @((Join-Path $env:HUNKYARD_VSIX_ROOT 'extension'),(Join-Path $env:HUNKYARD_VSIX_ROOT '[Content_Types].xml'),(Join-Path $env:HUNKYARD_VSIX_ROOT 'extension.vsixmanifest')) -DestinationPath $env:HUNKYARD_VSIX_ARCHIVE",
		],
		{ env: { ...process.env, HUNKYARD_VSIX_ROOT: root, HUNKYARD_VSIX_ARCHIVE: archive } },
	);
} else execFileSync("zip", ["-q", "-r", archive, "extension", "[Content_Types].xml", "extension.vsixmanifest"], { cwd: root });
const destination = resolve(`dist/hunkyard-vscode-${version}.vsix`);
await rm(destination, { force: true });
await rename(archive, destination);
console.log(`Prepared ${destination}. Install explicitly with code --install-extension PATH. No publication performed.`);
