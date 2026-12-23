import { execFileSync } from "node:child_process";

function git(root, ...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 20 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).trim();
}

export function fileDate(root, file) {
  try {
    return git(root, "log", "-1", "--format=%cs", "--", file) || undefined;
  } catch {
    return undefined;
  }
}

function snapshot(directory, id) {
  const categories = id === "crest" ? ["crest", "crest-youth"] : [id];
  return JSON.stringify({
    categories: directory.categories.filter(category => categories.includes(category.id)),
    services: directory.services.filter(service => service.cats.some(category => categories.includes(category))),
  });
}

export function directoryDates(root, pages, directory) {
  const file = "public/services.json";
  const dates = new Map();
  const remaining = new Map(pages.map(page => [page.id, snapshot(directory, page.id)]));
  try {
    const history = git(root, "log", "--format=%H %cs", "--", file);
    let newerDate;
    for (const revision of history.split("\n").filter(Boolean)) {
      const [hash, date] = revision.split(" ");
      const previous = JSON.parse(git(root, "show", `${hash}:${file}`));
      for (const [id, current] of remaining) {
        if (snapshot(previous, id) === current) continue;
        dates.set(id, newerDate || directory.updated);
        remaining.delete(id);
      }
      if (!remaining.size) break;
      newerDate = date;
    }
    if (remaining.size && newerDate && git(root, "rev-parse", "--is-shallow-repository") === "false") {
      for (const id of remaining.keys()) dates.set(id, newerDate);
    }
  } catch {
    // Source snapshots without full Git history use the directory's published date.
  }
  return dates;
}
