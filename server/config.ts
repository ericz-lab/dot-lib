// The values space.yaml's service.env sets for the git deployment. An installed package gets no
// service.env, so the server falls back to these; a machine overrides one in
// <workspace>/data/dot-lib/.env. server/release.test.ts keeps them equal to space.yaml.
// NODE_ENV=production is not here: the server never reads it.
export const DEFAULTS = {
  HOST: "127.0.0.1",
} as const;
