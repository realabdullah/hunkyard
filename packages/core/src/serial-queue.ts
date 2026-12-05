/** Runs operations one at a time, in call order; a failed operation does not block the next. */
export const createSerialQueue = () => {
	let tail: Promise<unknown> = Promise.resolve();
	return <T>(operation: () => Promise<T>): Promise<T> => {
		const result = tail.then(operation);
		tail = result.catch(() => {});
		return result;
	};
};
