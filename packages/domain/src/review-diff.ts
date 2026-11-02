/** Add citation coordinates to changed lines without altering the stored Git diff. */
export const numberedReviewDiff = (diff: string): string => {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  return diff
    .split('\n')
    .map((line) => {
      if (line.startsWith('diff --git ')) inHunk = false;
      const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (header) {
        oldLine = Number(header[1]);
        newLine = Number(header[2]);
        inHunk = true;
      } else if (inHunk) {
        if (line.startsWith('+')) return `+${newLine++}|${line.slice(1)}`;
        if (line.startsWith('-')) return `-${oldLine++}|${line.slice(1)}`;
        if (line.startsWith(' ')) {
          oldLine++;
          newLine++;
        }
      }
      return line;
    })
    .join('\n');
};
