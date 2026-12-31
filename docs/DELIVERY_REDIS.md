# EC2 Redis for campaign delivery

Redis runs exclusively on the existing EC2 host, including development. The local Express producer and separate BullMQ worker connect through AWS Systems Manager Session Manager. Next.js connects to Express. Closing the browser leaves execution running while the local runtime and tunnel are available. Stopping the computer, backend, worker or tunnel interrupts execution. PostgreSQL retains recoverable work.

## Deployed instance

The existing Sydney `t3.micro` runs Ubuntu 24.04 x86-64, Docker 29.10.2, Compose 5.8.1 and SSM Agent 3.3.4793.0. Preflight measured 909 MiB RAM, 513 MiB available and 13 GiB free on the encrypted 20 GiB gp3 root volume. The existing Relay backend and Caddy containers remained running. Some other regions were outside the operator's EC2 inventory permissions.

The dedicated `bulkmailer-redis` Compose project at `/opt/bulkmailer-redis` uses Redis 7.4.11 Alpine and persists data in `/var/lib/bulkmailer-redis` on EBS. The initial container used about 3.1 MiB. Its 80 MiB dataset limit uses no eviction and a 256 MiB container ceiling leaves room for allocator and persistence overhead. Redis uses every-second AOF synchronization, 32 max clients, 32 max PIDs, bounded logs, authenticated health probes and a 30-second shutdown grace period. A test key survived a container restart. Redis reported host memory overcommit disabled. Sustained AOF rewrites at scale remain unverified. [Redis persistence](https://redis.io/docs/latest/manual/persistence/) · [Redis 7.4 release notes](https://redis.io/docs/latest/operate/oss_and_stack/stack-with-enterprise/release-notes/redisce/redisce-7.4-release-notes/)

The deployment reused the running host, disk, security group and instance profile. No additional AWS resource was provisioned. Cost Explorer reported US$10.65 in applied December credits at inspection. Remaining credit balance was unavailable. The service shares the instance's CPU credits, disk and network.

## Network and deployment

Docker publishes TCP 6379 only on EC2 loopback. The security group allows TCP 80 and 443 and had no Redis or SSH ingress. A direct public IPv4 connection probe to 6379 failed. Windows showed `127.0.0.1:16379` as the local listener. Redis denied anonymous PING and denied the development user access outside the development key pattern. The health identity can only ping. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/) · [BullMQ connections](https://docs.bullmq.io/guide/connections)

Use the [versioned EC2 Compose project](../infra/redis/compose.yaml) on the authorized instance. Put SHA-256 hashes of independently generated application and health secrets in the ACL file created from the example. Store the health secret in `healthcheck.secret` with root-only access. On the pinned Alpine image Redis uses UID 999 and GID 1000. Give the ACL file root ownership, group 1000 and mode 0440. Give the EBS data directory to UID 999 and GID 1000 with mode 0700. Set `BULKMAILER_REDIS_DATA_DIR=/var/lib/bulkmailer-redis` in the remote Compose environment. Keep all secret files out of Git. Run `docker compose --project-name bulkmailer-redis up -d --wait` and check the host listener, authenticated health and anonymous denial.

## Windows development

Put the official signed Session Manager plugin on the PowerShell session PATH. Run the following command in a dedicated terminal. Scope ordinary developer IAM access to the intended managed instance and the port-forwarding document. [Windows plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/install-plugin-windows.html) · [SSM port forwarding](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html)

```powershell
aws ssm start-session --profile relay --region ap-southeast-2 --target i-044dc9891a45c4179 --document-name AWS-StartPortForwardingSession --parameters 'portNumber=6379,localPortNumber=16379'
```

Run each application from the repository root in a separate terminal after installing with `npm ci` in each directory.

| Terminal | Commands from the repository root |
| --- | --- |
| Next.js | `Set-Location frontend` then `npm run dev -- --hostname 127.0.0.1 --port 3000` |
| Express | `Set-Location backend` then `npm run dev` |
| BullMQ worker | `Set-Location worker` then `npm run dev` |

Configure [Express](../backend/.env.example) in `backend/.env` and [the worker](../worker/.env.example) in `worker/.env.local`. Match the Redis password, namespace and dedicated internal secret. If migrating an existing worker configuration, copy only those settings and the other variables listed in the worker example. Preserve the verified Supabase CA in `NODE_EXTRA_CA_CERTS` before starting Express. Use synthetic mode only after the delivery migration is present. Run `npm run build` and `npm start` in `worker/` for compiled startup. [Opt-in integration test](TESTING.md#phase-10-delivery)

## Phase 11 quota continuation

The Phase 11 quota checkpoint keeps continuation times in PostgreSQL. The publisher skips quota-waiting work until the earliest recorded charge can expire, and Express rechecks the whole envelope before submission. The same root-level worker receives opaque IDs. [Phase 11 evidence](phases/phase-11-progress.md)

## Phase 12 transition

When separately authorized, put Express, the worker and Redis on the same private Docker network and use Redis's internal service hostname. Use separate production credentials and remove the development loopback publication unless continuing development access is separately authorized. Phase 10 moves only Redis hosting forward from Phase 12. Production workers, proxy changes and release deployment remain deferred.

Renew an expired `relay` CLI login with `aws login --profile relay` in the existing signed-in browser. Then reopen the same SSM tunnel. Verify an authenticated Redis connection and run the isolated namespace delivery probe before recording worker acceptance.

Phase 12 preflight confirmed the same Redis container, key configuration mounts and EBS persistence path. The separate deployment model leaves the existing Redis project untouched while hosted delivery is disabled. See [delivery isolation and integration gates](DEPLOYMENT.md#delivery-and-redis).
