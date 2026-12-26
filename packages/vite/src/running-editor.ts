import { exec } from 'node:child_process';

/** What each editor runs as, by the name that its links start with. */
const editors = {
  vscode: 'visual studio code|code',
  cursor: 'cursor',
  zed: 'zed|zed-editor',
  windsurf: 'windsurf',
  antigravity: 'antigravity',
  webstorm: 'webstorm',
  idea: 'intellij idea|idea',
};

/** The first editor of the list that is open on this computer. */
export function findRunningEditor(): Promise<string | undefined> {
  // One program on each line, as a path on macOS and as a quoted name on Windows.
  const list = process.platform === 'win32' ? 'tasklist /fo csv /nh' : 'ps x -o comm=';
  return new Promise((resolve) => {
    exec(list, (_, programs) => {
      const isOpen = ([, name]: [string, string]) =>
        new RegExp(`(^|[/"])(${name})(\\.app/|(64)?\\.exe"|\\.sh$|$)`, 'im').test(programs);
      resolve(Object.entries(editors).find(isOpen)?.[0]);
    });
  });
}
