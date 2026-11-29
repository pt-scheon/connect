import { defineRailway, github, project, service, volume } from "railway/iac";

// Replaces railway.json: Railway stops reading Config as Code files on 2026-12-01. Without this, the `connect` service
// would build with Railpack instead of our Dockerfile, with no health check. This repository manages only the
// `connect` service and its volume; the old `website` backup service is left as it is.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "connect";

export default defineRailway(() => {
  // The SQLite database and uploads live here (DATABASE_PATH). Never drop or detach it.
  const data = volume("connect-volume", {
    region: "iad",
    sizeMB: 500,
    allowOnlineResize: true,
    alerts: { usage: { "80": {}, "95": {}, "100": {} } },
  });

  const connect = service("connect", {
    source: github("pt-scheon/connectors"),
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    healthcheck: "/api/health",
    healthcheckTimeout: 120,
    deploy: { restartPolicyType: "ON_FAILURE", restartPolicyMaxRetries: 5 },
    replicas: { "iad": 1 },
    volumeMounts: { "/data": data },
  });

  return project("connect", {
    variables: { managed: false },
    resources: [connect, data],
  });
});
