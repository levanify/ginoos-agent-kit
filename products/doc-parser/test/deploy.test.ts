import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse, parseAllDocuments } from "yaml";

/**
 * There are two ways to run the service, and a file from a stranger must meet the same limits and the same closed
 * network in both.
 */
interface Service {
  image: string;
  environment: Record<string, unknown>;
  networks: string[];
  ports?: string[];
  cap_drop?: string[];
  security_opt?: string[];
}
interface Container {
  image: string;
  securityContext: { allowPrivilegeEscalation: boolean; capabilities: { drop: string[] } };
}
interface Resource {
  kind: string;
  metadata: { name: string };
  spec: {
    template: { spec: { securityContext: Record<string, unknown>; containers: Container[] } };
    podSelector: unknown;
    policyTypes: string[];
    egress?: { to: Record<string, unknown>[] }[];
  };
}
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
/** `${NAME:-default}` as it is without a setting. */
const defaults = (text: string) => text.replace(/\$\{\w+:-([^}]*)\}/g, "$1");
const compose = parse(defaults(read("compose.yaml")), { merge: true }) as {
  services: Record<"api" | "worker" | "queue", Service>;
  networks: Record<string, { internal?: boolean } | null>;
};
const { api, worker, queue } = compose.services;
const kustomization = parse(read("deploy/kubernetes/kustomization.yaml")) as {
  images: { name: string; newTag: string }[];
  configMapGenerator: { literals: string[] }[];
};
const resources = readdirSync(new URL("../deploy/kubernetes", import.meta.url))
  .filter((name) => name !== "kustomization.yaml")
  .flatMap((name) => parseAllDocuments(read(`deploy/kubernetes/${name}`)))
  .map((document) => document.toJS() as Resource);
const deployments = resources.filter((r) => r.kind === "Deployment");
const containers = deployments.flatMap((d) => d.spec.template.spec.containers);
const texts = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, String(value)]));
const settings = new Map(
  (kustomization.configMapGenerator[0]?.literals ?? []).map((line) => {
    const at = line.indexOf("=");
    return [line.slice(0, at), line.slice(at + 1)];
  }),
);

describe("on one machine and on Kubernetes", () => {
  it("the same exact versions run", () => {
    const [docling] = kustomization.images;
    const tag = `${docling?.name}:${docling?.newTag}`;
    expect([api.image, worker.image]).toEqual([tag, tag]);
    const images = containers.map(({ image }) => (image === docling?.name ? tag : image));
    expect(new Set(images)).toEqual(new Set([api.image, queue.image]));
    for (const image of images) expect(image).toMatch(/:v?\d+\.\d+\.\d+(-alpine)?$/);
  });

  it("files are taken from the request only, with the same limits", () => {
    expect(Object.fromEntries(settings)).toMatchObject({
      DOCLING_SERVE_ENABLE_CALLBACKS: "false",
      DOCLING_SERVE_ALLOWED_SOURCE_TYPES: "file",
      DOCLING_SERVE_ALLOWED_TARGET_TYPES: "inbody",
      DOCLING_SERVE_ENABLE_API_DOCS: "false",
    });
    // How logs look is up to the place where they are read.
    const { DOCLING_SERVE_LOG_FORMAT, ...shared } = Object.fromEntries(settings);
    const { DOCLING_SERVE_API_KEY, ...ofApi } = texts(api.environment);
    expect(ofApi).toEqual(shared);
    // What only the API uses.
    const { DOCLING_SERVE_ENABLE_API_DOCS, DOCLING_SERVE_ENG_RQ_JOB_TIMEOUT, ...ofWorker } = shared;
    expect(texts(worker.environment)).toEqual(ofWorker);
  });

  it("nothing has more rights than it needs", () => {
    for (const service of [api, worker, queue])
      expect(service).toMatchObject({
        cap_drop: ["ALL"],
        security_opt: ["no-new-privileges:true"],
      });
    expect(deployments).toHaveLength(3);
    for (const { spec } of deployments)
      expect(spec.template.spec).toMatchObject({
        automountServiceAccountToken: false,
        securityContext: { runAsNonRoot: true },
      });
    for (const { securityContext } of containers)
      expect(securityContext).toMatchObject({
        allowPrivilegeEscalation: false,
        capabilities: { drop: ["ALL"] },
      });
  });
});

describe("a worker that a file has taken over", () => {
  it("reaches only the queue on one machine", () => {
    expect(worker.networks).toEqual(["inside"]);
    expect(queue.networks).toEqual(["inside"]);
    expect(compose.networks.inside).toEqual({ internal: true });
    expect([worker.ports, queue.ports]).toEqual([undefined, undefined]);
    expect(api.ports).toEqual(["127.0.0.1:5001:5001"]);
  });

  it("reaches only the queue and names on Kubernetes", () => {
    const policy = resources.find(
      (r) => r.kind === "NetworkPolicy" && r.metadata.name === "worker",
    );
    expect(policy?.spec).toEqual({
      podSelector: { matchLabels: { app: "worker" } },
      policyTypes: ["Ingress", "Egress"],
      egress: [
        { to: [{ podSelector: { matchLabels: { app: "queue" } } }], ports: [{ port: 6379 }] },
        {
          to: [
            {
              namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } },
            },
          ],
          ports: [
            { port: 53, protocol: "UDP" },
            { port: 53, protocol: "TCP" },
          ],
        },
      ],
    });
  });
});
