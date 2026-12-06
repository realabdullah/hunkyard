/** "src/auth/" and "session.ts": the folder is set quieter than the file name. */
export const splitPath = (path: string) => {
	const cut = path.lastIndexOf("/");
	return { dir: cut < 0 ? "" : path.slice(0, cut + 1), name: path.slice(cut + 1) };
};

export const fileName = (path: string) => splitPath(path).name;
