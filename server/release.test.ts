import { expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULTS } from "./config.js";

// The package's declaration (space.release.yaml, spec 2) and the git deployment's (space.yaml,
// spec 1) describe the same app until the deployment moves to the package: they must not drift.

const root = join(import.meta.dir, "..");
const read = async (file: string) => Bun.YAML.parse(await Bun.file(join(root, file)).text()) as Record<string, unknown>;

test("space.release.yaml carries space.yaml's components", async () => {
  const source = await read("space.yaml");
  const release = await read("space.release.yaml");
  const { spec: _s, service: _sv, url: _u, deploy: _d, ...components } = source;
  const { spec, version, requires, offline, launch, build, ...releaseComponents } = release;
  expect(releaseComponents).toEqual(components);
  expect(spec).toBe(2);
  expect(version).toBe((await Bun.file(join(root, "package.json")).json()).version);
  expect(requires).toMatchObject({ spaceApi: 1, bun: "1.3.0" });
  expect(offline).toBeDefined();
  expect(launch).toMatchObject({ kind: "process", runtime: "bun", entry: "dist/server/index.js", health: (source.service as { health: string }).health });
  expect(build).toMatchObject({ run: "bun run bundle" });
  // The bundle serves the page from dist/client beside it (server/index.ts chdirs to the app root).
  expect((build as { include: string[] }).include).toEqual(expect.arrayContaining(["dist/client", "dist/server"]));
});

// A package process gets no service.env: the service's own defaults must be what the git deployment sets.
test("the service defaults equal space.yaml's service.env", async () => {
  const env = ((await read("space.yaml")).service as { env: Record<string, string> }).env;
  const { NODE_ENV, ...fixed } = env;
  expect(NODE_ENV).toBe("production"); // the server never reads NODE_ENV (server/config.ts)
  expect(fixed).toEqual({ ...DEFAULTS });
});

// A Space before ai-space PR 190 validates a package by writing its components out with Bun.YAML.stringify
// and reading them back; Bun 1.3.0 cannot read " ... " in a quoted string, so such a package fails to install there.
test("space.release.yaml survives Bun's YAML round trip", async () => {
  const release = await read("space.release.yaml");
  expect(Bun.YAML.parse(Bun.YAML.stringify(release))).toEqual(release);
});

test("the package carries the program, never a library", async () => {
  const { build } = (await read("space.release.yaml")) as { build: { include: string[]; source: string[] } };
  for (const path of [...build.include, ...build.source]) {
    expect(path).not.toMatch(/^(data|books|blobs|\.env$)/);
  }
});

// The package with source carries the checkout without the git deployment's own tools (the systemd
// unit template, deploy.sh, the Docker files). A new top-level file must be placed on one side.
test("the source package leaves the deployment files out and names everything else", async () => {
  const build = (await read("space.release.yaml")).build as { include: string[]; source: string[] };
  const left = ["deploy", "deploy.sh", "Dockerfile", "docker-compose.yml", ".dockerignore"];
  // What `space app release` never packs, and space.yaml, which it always does; dist is built.
  const never = [".git", ".github", "node_modules", ".env", ".DS_Store", "data", "dist", "space.yaml"];
  const entries = (await readdir(root)).filter((n) => !never.includes(n) && !left.includes(n)).sort();
  const top = [...build.include, ...build.source].map((p) => p.split("/")[0]!);
  expect([...new Set(top)].filter((n) => n !== "dist").sort()).toEqual(entries);
  for (const name of left) expect(build.source).not.toContain(name);
});
