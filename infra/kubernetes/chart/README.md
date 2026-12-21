# Viberglass

An open-source, self-hosted internal tool builder where coding agents write the apps and Viberglass runs them.

Documentation: https://viberglass.io/docs. Source: https://github.com/Ilities/viberglass.

## Resources the chart creates

In the release namespace:

- The backend Deployment, Service and ServiceAccount. An init container holds the backend until every migration in its image has run. Keep `backend.replicas: 1`.
- The frontend Deployment and Service. The frontend serves the app and proxies `/api` to the backend.
- A migration Job for each Helm revision, named `<release>-migrate-<revision>`.
- ConfigMaps with the backend's configuration.
- An Ingress when `ingress.enabled` is true. It sends `ingress.host` to the frontend, the host of `preview.publicUrl` to backend port 8890 and `*.<apps.domain>` to backend port 8891.
- NetworkPolicies, unless `networkPolicy.enabled` is false.
- PostgreSQL and MinIO StatefulSets when `database.enabled` or `storage.enabled` is true, for local or disposable installs.

Each agent run is a Job in the worker namespace, `workers.namespace`, or `<release namespace>-<release>-workers` when that is empty. The chart creates that namespace with a Role and RoleBinding that let the backend manage Jobs and run Secrets in it, and a ResourceQuota from `workers.quota`.

When `apps.domain` is set, the apps and previews of App spaces run in the apps namespace, `apps.namespace`, or `<release namespace>-<release>-apps` when that is empty. The chart creates it with the `restricted` Pod Security level, a Role and RoleBinding for the backend and a ResourceQuota from `apps.quota`.

The chart does not provision the cluster, database, external bucket, ingress controller, DNS or certificates.

## Prerequisites

- A Kubernetes cluster with Linux nodes, working cluster DNS and capacity for the application plus agent Jobs. A default worker requests and limits 1 CPU, 4 GiB of memory and 2 GiB of ephemeral storage.
- Helm 3.8 or later, for charts from OCI registries.
- Permission to create namespaces, Deployments, Services, ServiceAccounts, Jobs, ConfigMaps, Secrets, Roles, RoleBindings, ResourceQuotas, NetworkPolicies and Ingresses.
- A PostgreSQL database and a login that can create and alter its schema, reachable from the app Pods.
- A private S3-compatible bucket and credentials that can read, write, list and delete its objects. Backend and worker Pods must reach `storage.endpoint`, and browsers must reach `storage.publicEndpoint`.
- An ingress controller, a DNS name pointing at it and a TLS Secret for that name in the release namespace. Sign-in cookies need HTTPS in production. Artifact previews need a second hostname, and App spaces need DNS and a wildcard certificate for `*.<apps.domain>`.
- A CNI that enforces NetworkPolicies, for the chart's policies to take effect.

### Secrets

Create these Secrets in the release namespace before installing. The chart reads them and does not create them.

| Secret | Named by | Keys |
| --- | --- | --- |
| `viberglass-app` | `appSecret` | `DB_PASSWORD`, `SECRETS_ENCRYPTION_KEY`, `WEBHOOK_SECRET_ENCRYPTION_KEY` |
| `viberglass-storage` | `storageSecret` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_SESSION_TOKEN` if your provider requires one |

Generate the two encryption keys once, for example with `openssl rand -hex 32`, and keep them with your backups. Regenerating them makes the credentials stored in the database unreadable. The bundled PostgreSQL and MinIO take their passwords from these Secrets too.

### Namespaces

Create the release namespace before the Secrets. The chart creates the worker namespace. To create it yourself, for example to put a pull Secret in it before installing, give it Helm's ownership metadata so the release can adopt it. For release `viberglass` in namespace `viberglass` with `workers.namespace: viberglass-workers`:

```bash
kubectl create namespace viberglass-workers
kubectl label namespace viberglass-workers app.kubernetes.io/managed-by=Helm
kubectl annotate namespace viberglass-workers meta.helm.sh/release-name=viberglass meta.helm.sh/release-namespace=viberglass
```

Use dedicated namespaces. Uninstalling the release deletes the worker and apps namespaces.

## Values

Start from [values-production.example.yaml](https://github.com/Ilities/viberglass/blob/main/infra/kubernetes/chart/values-production.example.yaml), and delete its `backend.image`, `frontend.image` and `workers.imageTag` lines to use the images of the chart's release. `helm show values oci://ghcr.io/ilities/charts/viberglass --version <version>` prints every default.

### Required values

The chart fails to render without `database.host` unless `database.enabled` is true, and without `storage.endpoint` unless `storage.enabled` is true. `publicUrl` and `ingress.host` default to placeholders that an install has to replace.

| Value | Use |
| --- | --- |
| `publicUrl` | The HTTPS address people open, without a trailing slash. |
| `database.host`, `database.port`, `database.name`, `database.user`, `database.ssl` | The PostgreSQL connection. The password is `DB_PASSWORD` in the app Secret. |
| `storage.endpoint`, `storage.publicEndpoint`, `storage.region`, `storage.bucket`, `storage.forcePathStyle` | The S3-compatible storage. `storage.publicEndpoint` defaults to `storage.endpoint`. Use an endpoint without embedded credentials. |
| `ingress.enabled`, `ingress.className`, `ingress.host`, `ingress.tls` | The Ingress for the host of `publicUrl`, and its TLS Secret. |

### Images

`backend.image` and `frontend.image` default to `ghcr.io/ilities/viberglass-backend` and `ghcr.io/ilities/viberglass-frontend` tagged with the chart's appVersion, the Viberglass release tag such as `v1.3.0`. Worker images and the App space runtime and builder images come from `workers.registry`, `ghcr.io/ilities` by default, with `workers.imageTag`, which also defaults to the appVersion.

Set them only for your own builds or a mirror, and keep the backend and worker images from the same revision. For a private registry, list pull Secrets in `imagePullSecrets` for the release namespace, `workers.imagePullSecrets` for the worker namespace and `apps.imagePullSecrets` for the apps namespace.

### Optional values

| Value | Use |
| --- | --- |
| `preview.publicUrl` | The HTTPS address of the artifact preview host, on a hostname of its own. Empty turns HTML, image and PDF previews off. The chart refuses an address on the app's host. |
| `apps.domain` | The wildcard domain App spaces' apps are served under, such as `apps.viberglass.example.com`. Empty means no App spaces. `apps.namespace`, `apps.storageClass` and `apps.quota` configure the apps namespace. |
| `workers.namespace`, `workers.quota` | The worker namespace and its ResourceQuota. |
| `workers.envSecret` | A Secret in the worker namespace whose `OTEL_EXPORTER_OTLP_HEADERS` key is passed to worker Pods. |
| `storage.workerEndpoint` | The storage address worker Pods use for the files of Files spaces, when it differs from `storage.endpoint`. |
| `backend.env` | Extra backend environment variables, such as `EMAIL_FROM`. Put secrets such as `SMTP_URL` in the app Secret instead. |
| `networkPolicy.workerExtraEgress`, `apps.extraEgress` | Extra egress rules. By default workers reach cluster DNS, the backend, bundled MinIO and public IPv4 addresses on ports 80, 443 and 22. Apps reach cluster DNS, bundled MinIO and public IPv4 addresses on ports 80 and 443. |
| `database.enabled`, `storage.enabled` | Run PostgreSQL and MinIO in the release namespace instead of external services. |

## Install

```bash
helm install viberglass oci://ghcr.io/ilities/charts/viberglass --version <version> -n viberglass -f values.yaml
```

`<version>` is a [Viberglass release](https://github.com/Ilities/viberglass/releases) without its leading `v`: chart `1.3.0` installs release `v1.3.0`. Add `--wait --wait-for-jobs --timeout 10m` to wait for the migration Job and both Deployments.

Then open `publicUrl` and create the first administrator. First-run setup connects a model, a repository and the first space.

## Upgrades and removal

Upgrade with `helm upgrade` and the new `--version`. Each revision runs a new migration Job. Helm rollback does not reverse database migrations, so back up PostgreSQL, the bucket and both encryption keys before upgrading.

`helm uninstall` deletes the worker namespace with its Jobs, and the apps namespace with every app and its volumes. Apps' data stays in object storage. The release namespace, the Secrets you created, and external PostgreSQL and storage remain.

## Documentation

- [Install on Kubernetes](https://viberglass.io/docs/admin/install-kubernetes): the full procedure, with DNS, TLS, registry access, verification and troubleshooting.
- [Install on OVHcloud](https://viberglass.io/docs/admin/install-ovhcloud)
- [Apps](https://viberglass.io/docs/admin/apps)
- [Upgrades and backups](https://viberglass.io/docs/admin/upgrades-and-backups)
- [All documentation](https://viberglass.io/docs)
