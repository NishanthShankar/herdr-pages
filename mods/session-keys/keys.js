// Session shortcuts live in keys.json's global section as
//   "cmd-alt-1": { "command": "agent.focus", "args": { "terminal": "t3" } }
// so Herdr itself runs them. These helpers read, change and prune them.
// The same file is copied into spaces-fold (it prunes while the sidebar is up); keep them identical.

import { readTextFile, writeTextFile, appHome, terminals, checking } from "herdr";

const PATH = () => `${appHome()}/keys.json`;

export const isSessionKey = (a) => a && typeof a === "object" && a.command === "agent.focus" && typeof a.args?.terminal === "string";

export async function readKeys() {
  const text = await readTextFile(PATH());
  return { text, json: text ? JSON.parse(text) : {} };
}

// Apply change(json) and write it back; on a stale read (someone else wrote), try again.
export async function editKeys(change) {
  for (let i = 0; i < 3; i++) {
    const { text, json } = await readKeys();
    json.global ??= {};
    if (change(json) === false) return;
    try { await writeTextFile(PATH(), JSON.stringify(json, null, 2) + "\n", text); return; } catch (e) { if (i === 2) throw e; }
  }
}

// { address: keystroke } for every session shortcut.
export function sessionKeys(json) {
  const out = {};
  for (const [k, a] of Object.entries(json.global ?? {})) if (isSessionKey(a)) out[a.args.terminal] = k;
  return out;
}

const machineOf = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");

// Shortcuts whose session has ended. A machine only counts once we can see some of its
// terminals, so a Mac restart or an offline machine never wipes them; and a session has to
// be missing on two checks in a row.
const missing = new Set();
export async function pruneKeys() {
  if (checking()) return;
  const live = terminals().filter((t) => t.state === "live" || t.state == null).map((t) => t.address);
  if (!live.length) return;
  const seen = new Set(live), machines = new Set(live.map(machineOf));
  const { json } = await readKeys();
  const gone = Object.keys(sessionKeys(json)).filter((a) => !seen.has(a) && machines.has(machineOf(a)));
  const drop = gone.filter((a) => missing.has(a));
  missing.clear(); gone.forEach((a) => missing.add(a));
  if (!drop.length) return;
  await editKeys((j) => {
    let n = 0;
    for (const [k, a] of Object.entries(j.global)) if (isSessionKey(a) && drop.includes(a.args.terminal)) { delete j.global[k]; n++; }
    return n > 0;
  });
}
